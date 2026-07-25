using Microsoft.Win32;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace UsbControl.Client;

public sealed class UsbStoragePolicyService(UsbVolumeDiscovery volumes, ILogger<UsbStoragePolicyService> logger)
{
    private const string UsbStorKey = @"SYSTEM\CurrentControlSet\Services\USBSTOR";
    private const string RemovableDisksPolicyKey = @"SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices\{53f5630d-b6bf-11d0-94f2-00a0c91efb8b}";
    private const int MaximumDetailLength = 1000;
    private const int CrSuccess = 0;
    private const int CmDisableUiNotOk = 0x00000002;
    private DateTimeOffset? _temporaryWriteAccessUntil;

    public PolicyApplyResult Apply(bool enabled, bool writeProtected)
    {
        try
        {
            if (!enabled)
            {
                _temporaryWriteAccessUntil = null;
                SetWriteProtection(false);
                SetUsbStorStartValue(4); // Prevent future USB mass-storage driver starts first.
                var busy = new List<string>();
                foreach (var driveName in volumes.GetMountedUsbVolumeNames())
                {
                    var eject = VolumeEjector.TrySafelyDismount(driveName);
                    if (!eject.Success) busy.Add($"{driveName}: {eject.Error}");
                }
                if (busy.Count > 0) return new PolicyApplyResult("disable_pending_busy", LimitDetail(string.Join("; ", busy)));
                return new PolicyApplyResult("disabled", null);
            }
            SetUsbStorStartValue(3); // Manual start: Windows can enumerate USB storage again.
            if (!HasTemporaryWriteAccess())
            {
                SetWriteProtection(writeProtected);
                if (!RestartMountedUsbStorageDevices(out _))
                    return new PolicyApplyResult("enabled", "策略已应用；已插入的 USB 存储设备无法自动刷新，请重新插入后生效。");
            }
            return new PolicyApplyResult("enabled", null);
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Failed to apply USB storage policy.");
            return new PolicyApplyResult(enabled ? "enable_failed" : "disable_pending_busy", LimitDetail(exception.Message));
        }
    }

    public PolicyApplyResult GrantTemporaryWriteAccess(TimeSpan duration)
    {
        try
        {
            SetWriteProtection(false);
            var refreshed = RestartMountedUsbStorageDevices(out var refreshFailure);
            _temporaryWriteAccessUntil = DateTimeOffset.UtcNow.Add(duration);
            var detail = refreshed
                ? $"USB 写入已临时开放 {Math.Ceiling(duration.TotalMinutes)} 分钟，已刷新已插入的 USB 存储设备。"
                : $"USB 写入已临时开放 {Math.Ceiling(duration.TotalMinutes)} 分钟；USB 存储设备无法自动刷新，请重新插入后生效。{refreshFailure}";
            return new PolicyApplyResult("enabled", detail);
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Failed to temporarily allow USB writes.");
            return new PolicyApplyResult("enable_failed", LimitDetail(exception.Message));
        }
    }

    public bool RestoreWriteProtectionIfDue(bool storageEnabled, bool writeProtected)
    {
        if (!storageEnabled || !writeProtected || _temporaryWriteAccessUntil is null || _temporaryWriteAccessUntil > DateTimeOffset.UtcNow) return false;
        SetWriteProtection(true);
        RestartMountedUsbStorageDevices(out _);
        _temporaryWriteAccessUntil = null;
        logger.LogInformation("Temporary USB write access expired; write protection was restored.");
        return true;
    }

    private bool HasTemporaryWriteAccess() => _temporaryWriteAccessUntil is not null && _temporaryWriteAccessUntil > DateTimeOffset.UtcNow;

    private static string LimitDetail(string detail) =>
        detail.Length <= MaximumDetailLength ? detail : $"{detail[..(MaximumDetailLength - 3)]}...";

    private static void SetUsbStorStartValue(int value)
    {
        using var key = Registry.LocalMachine.OpenSubKey(UsbStorKey, writable: true)
            ?? throw new InvalidOperationException("USBSTOR registry key was not found.");
        key.SetValue("Start", value, RegistryValueKind.DWord);
    }

    private static void SetWriteProtection(bool blocked)
    {
        using var key = Registry.LocalMachine.CreateSubKey(RemovableDisksPolicyKey, writable: true)
            ?? throw new InvalidOperationException("USB removable-disk policy registry key could not be created.");
        if (blocked) key.SetValue("Deny_Write", 1, RegistryValueKind.DWord);
        else key.DeleteValue("Deny_Write", throwOnMissingValue: false);
    }

    private bool RestartMountedUsbStorageDevices(out string refreshFailure)
    {
        var refreshed = true;
        var failures = new List<string>();
        var deviceIds = volumes.GetUsbStorageDeviceInstanceIds();
        if (deviceIds.Count == 0)
        {
            refreshFailure = string.Empty;
            return true;
        }
        foreach (var instanceId in deviceIds)
        {
            try
            {
                var result = RestartDevice(instanceId);
                if (!result.Success)
                {
                    Thread.Sleep(TimeSpan.FromSeconds(1));
                    result = RestartDevice(instanceId);
                }
                if (!result.Success) throw new InvalidOperationException(result.Detail);
                logger.LogInformation("Restarted USB storage device {InstanceId} after policy change.", instanceId);
            }
            catch (Exception exception)
            {
                refreshed = false;
                failures.Add($"{instanceId}: {exception.Message}");
                logger.LogWarning(exception, "Unable to refresh USB storage device {InstanceId} after policy change.", instanceId);
            }
        }
        refreshFailure = failures.Count == 0 ? string.Empty : LimitDetail($" 详细信息：{string.Join("; ", failures)}");
        return refreshed;
    }

    private static (bool Success, string Detail) RestartDevice(string instanceId)
    {
        var pnPUtil = RunPnPUtil($"/restart-device \"{instanceId}\"");
        if (pnPUtil.Success) return pnPUtil;

        var configurationManager = RestartDeviceWithConfigurationManager(instanceId);
        if (configurationManager.Success) return configurationManager;
        return (false, $"PnPUtil: {pnPUtil.Detail} Configuration Manager fallback: {configurationManager.Detail}");
    }

    private static (bool Success, string Detail) RestartDeviceWithConfigurationManager(string instanceId)
    {
        var locate = CM_Locate_DevNode(out var deviceInstance, instanceId, 0);
        if (locate != CrSuccess) return (false, $"Could not locate device (Configuration Manager code {locate}).");
        var disable = CM_Disable_DevNode(deviceInstance, CmDisableUiNotOk);
        if (disable != CrSuccess) return (false, $"Could not disable device (Configuration Manager code {disable}).");
        Thread.Sleep(TimeSpan.FromMilliseconds(500));
        var enable = CM_Enable_DevNode(deviceInstance, 0);
        if (enable != CrSuccess) return (false, $"Could not enable device (Configuration Manager code {enable}).");
        var reenumerate = CM_Reenumerate_DevNode(deviceInstance, 0);
        return reenumerate == CrSuccess
            ? (true, "Restarted with Configuration Manager fallback.")
            : (false, $"Could not re-enumerate device (Configuration Manager code {reenumerate}).");
    }

    private static (bool Success, string Detail) RunPnPUtil(string arguments)
    {
        var startInfo = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "pnputil.exe"))
        {
            Arguments = arguments,
            CreateNoWindow = true,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        using var process = Process.Start(startInfo)
            ?? throw new InvalidOperationException("PnPUtil process could not be started.");
        var standardOutput = process.StandardOutput.ReadToEnd();
        var standardError = process.StandardError.ReadToEnd();
        if (!process.WaitForExit(15_000))
        {
            process.Kill(entireProcessTree: true);
            return (false, "PnPUtil timed out after 15 seconds.");
        }
        if (process.ExitCode == 0) return (true, "completed");
        var detail = string.Join(" ", new[] { standardError, standardOutput }
            .Where(value => !string.IsNullOrWhiteSpace(value)))
            .Replace(Environment.NewLine, " ").Trim();
        return (false, string.IsNullOrWhiteSpace(detail)
            ? $"PnPUtil exited with code {process.ExitCode}."
            : $"PnPUtil exited with code {process.ExitCode}: {detail}");
    }

    [DllImport("cfgmgr32.dll", CharSet = CharSet.Unicode, EntryPoint = "CM_Locate_DevNodeW")]
    private static extern int CM_Locate_DevNode(out uint deviceInstance, string deviceId, uint flags);

    [DllImport("cfgmgr32.dll")]
    private static extern int CM_Disable_DevNode(uint deviceInstance, uint flags);

    [DllImport("cfgmgr32.dll")]
    private static extern int CM_Enable_DevNode(uint deviceInstance, uint flags);

    [DllImport("cfgmgr32.dll")]
    private static extern int CM_Reenumerate_DevNode(uint deviceInstance, uint flags);
}

public sealed record PolicyApplyResult(string State, string? Detail);

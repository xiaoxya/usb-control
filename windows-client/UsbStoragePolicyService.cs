using Microsoft.Win32;
using System.Diagnostics;

namespace UsbControl.Client;

public sealed class UsbStoragePolicyService(UsbVolumeDiscovery volumes, ILogger<UsbStoragePolicyService> logger)
{
    private const string UsbStorKey = @"SYSTEM\CurrentControlSet\Services\USBSTOR";
    private const string RemovableDisksPolicyKey = @"SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices\{53f5630d-b6bf-11d0-94f2-00a0c91efb8b}";
    private const int MaximumDetailLength = 1000;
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
                if (!RestartMountedUsbStorageDevices())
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
            var refreshed = RestartMountedUsbStorageDevices();
            _temporaryWriteAccessUntil = DateTimeOffset.UtcNow.Add(duration);
            var detail = refreshed
                ? $"USB 写入已临时开放 {Math.Ceiling(duration.TotalMinutes)} 分钟，已刷新已插入的 USB 存储设备。"
                : $"USB 写入已临时开放 {Math.Ceiling(duration.TotalMinutes)} 分钟；USB 存储设备无法自动刷新，请重新插入后生效。";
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
        RestartMountedUsbStorageDevices();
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

    private bool RestartMountedUsbStorageDevices()
    {
        var refreshed = true;
        foreach (var instanceId in volumes.GetUsbStorageDeviceInstanceIds())
        {
            try
            {
                var startInfo = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "pnputil.exe"))
                {
                    Arguments = $"/restart-device \"{instanceId}\"",
                    CreateNoWindow = true,
                    UseShellExecute = false,
                };
                using var process = Process.Start(startInfo)
                    ?? throw new InvalidOperationException("Process could not be started.");
                if (!process.WaitForExit(15_000) || process.ExitCode != 0)
                    throw new InvalidOperationException("PnPUtil did not complete successfully.");
                logger.LogInformation("Restarted USB storage device {InstanceId} after policy change.", instanceId);
            }
            catch (Exception exception)
            {
                refreshed = false;
                logger.LogWarning(exception, "Unable to refresh USB storage device {InstanceId} after policy change.", instanceId);
            }
        }
        return refreshed;
    }
}

public sealed record PolicyApplyResult(string State, string? Detail);

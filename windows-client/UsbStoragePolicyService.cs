using Microsoft.Win32;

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
            if (!HasTemporaryWriteAccess()) SetWriteProtection(writeProtected);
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
            _temporaryWriteAccessUntil = DateTimeOffset.UtcNow.Add(duration);
            return new PolicyApplyResult("enabled", $"USB 写入已临时开放 {Math.Ceiling(duration.TotalMinutes)} 分钟。");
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
}

public sealed record PolicyApplyResult(string State, string? Detail);

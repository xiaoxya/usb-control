using Microsoft.Win32;

namespace UsbControl.Client;

public sealed class UsbStoragePolicyService(UsbVolumeDiscovery volumes, ILogger<UsbStoragePolicyService> logger)
{
    private const string UsbStorKey = @"SYSTEM\CurrentControlSet\Services\USBSTOR";
    private const int MaximumDetailLength = 1000;

    public PolicyApplyResult Apply(bool enabled)
    {
        try
        {
            if (!enabled)
            {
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
            return new PolicyApplyResult("enabled", null);
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Failed to apply USB storage policy.");
            return new PolicyApplyResult(enabled ? "enable_failed" : "disable_pending_busy", LimitDetail(exception.Message));
        }
    }

    private static string LimitDetail(string detail) =>
        detail.Length <= MaximumDetailLength ? detail : $"{detail[..(MaximumDetailLength - 3)]}...";

    private static void SetUsbStorStartValue(int value)
    {
        using var key = Registry.LocalMachine.OpenSubKey(UsbStorKey, writable: true)
            ?? throw new InvalidOperationException("USBSTOR registry key was not found.");
        key.SetValue("Start", value, RegistryValueKind.DWord);
    }
}

public sealed record PolicyApplyResult(string State, string? Detail);

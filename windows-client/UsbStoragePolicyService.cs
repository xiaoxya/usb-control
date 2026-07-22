using Microsoft.Win32;

namespace UsbControl.Client;

public sealed class UsbStoragePolicyService(ILogger<UsbStoragePolicyService> logger)
{
    private const string UsbStorKey = @"SYSTEM\CurrentControlSet\Services\USBSTOR";

    public async Task<PolicyApplyResult> ApplyAsync(bool enabled, CancellationToken cancellationToken)
    {
        try
        {
            if (!enabled)
            {
                var busy = new List<string>();
                foreach (var drive in DriveInfo.GetDrives().Where(d => d.DriveType == DriveType.Removable && d.IsReady))
                {
                    var eject = VolumeEjector.TrySafelyDismount(drive.Name);
                    if (!eject.Success) busy.Add($"{drive.Name}: {eject.Error}");
                }
                SetUsbStorStartValue(4); // Disabled: prevents future USB mass-storage driver starts.
                if (busy.Count > 0) return new PolicyApplyResult("disable_pending_busy", string.Join("; ", busy));
                return new PolicyApplyResult("disabled", null);
            }
            SetUsbStorStartValue(3); // Manual start: Windows can enumerate USB storage again.
            return new PolicyApplyResult("enabled", null);
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Failed to apply USB storage policy.");
            return new PolicyApplyResult(enabled ? "enable_failed" : "disable_pending_busy", exception.Message);
        }
    }

    private static void SetUsbStorStartValue(int value)
    {
        using var key = Registry.LocalMachine.OpenSubKey(UsbStorKey, writable: true)
            ?? throw new InvalidOperationException("USBSTOR registry key was not found.");
        key.SetValue("Start", value, RegistryValueKind.DWord);
    }
}

public sealed record PolicyApplyResult(string State, string? Detail);

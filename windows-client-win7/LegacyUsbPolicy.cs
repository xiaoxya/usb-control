using Microsoft.Win32;
using System;

namespace UsbControl.Client.Win7
{
    internal sealed class LegacyUsbPolicy
    {
        private const string UsbStorKey = @"SYSTEM\CurrentControlSet\Services\USBSTOR";
        private const string RemovableDisksPolicyKey = @"SOFTWARE\Policies\Microsoft\Windows\RemovableStorageDevices\{53f5630d-b6bf-11d0-94f2-00a0c91efb8b}";
        private DateTime _temporaryWriteAccessUntil = DateTime.MinValue;

        public string Apply(bool enabled, bool writeProtected)
        {
            if (!enabled)
            {
                _temporaryWriteAccessUntil = DateTime.MinValue;
                SetWriteProtection(false);
                SetUsbStorStartValue(4);
                return "disabled";
            }
            SetUsbStorStartValue(3);
            if (_temporaryWriteAccessUntil <= DateTime.UtcNow) SetWriteProtection(writeProtected);
            return "enabled";
        }

        public string GrantTemporaryWriteAccess()
        {
            SetWriteProtection(false);
            _temporaryWriteAccessUntil = DateTime.UtcNow.AddMinutes(10);
            return "USB write access is enabled for 10 minutes. On Windows 7, reinsert an already-mounted USB drive if it remains read-only.";
        }

        public void RestoreIfDue(bool enabled, bool writeProtected)
        {
            if (enabled && writeProtected && _temporaryWriteAccessUntil != DateTime.MinValue && _temporaryWriteAccessUntil <= DateTime.UtcNow)
            {
                SetWriteProtection(true);
                _temporaryWriteAccessUntil = DateTime.MinValue;
            }
        }

        private static void SetUsbStorStartValue(int value)
        {
            using (var key = Registry.LocalMachine.OpenSubKey(UsbStorKey, true))
            {
                if (key == null) throw new InvalidOperationException("USBSTOR registry key was not found.");
                key.SetValue("Start", value, RegistryValueKind.DWord);
            }
        }

        private static void SetWriteProtection(bool blocked)
        {
            using (var key = Registry.LocalMachine.CreateSubKey(RemovableDisksPolicyKey))
            {
                if (blocked) key.SetValue("Deny_Write", 1, RegistryValueKind.DWord);
                else key.DeleteValue("Deny_Write", false);
            }
        }
    }
}

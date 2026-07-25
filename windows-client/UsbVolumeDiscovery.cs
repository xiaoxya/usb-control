using System.Management;

namespace UsbControl.Client;

public sealed class UsbVolumeDiscovery(ILogger<UsbVolumeDiscovery> logger)
{
    public IReadOnlyList<string> GetMountedUsbVolumeNames()
    {
        var volumeNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        AddRemovableVolumes(volumeNames);

        try
        {
            using var searcher = new ManagementObjectSearcher(
                "SELECT InterfaceType, PNPDeviceID FROM Win32_DiskDrive");
            using var disks = searcher.Get();
            foreach (ManagementObject disk in disks)
            {
                using (disk)
                {
                    if (!IsUsbDisk(disk)) continue;
                    try
                    {
                        AddLogicalVolumes(disk, volumeNames);
                    }
                    catch (ManagementException exception)
                    {
                        logger.LogDebug(exception, "Unable to resolve logical volumes for USB storage device {DeviceId}; using removable-drive detection.", disk["PNPDeviceID"]);
                    }
                    catch (InvalidOperationException exception)
                    {
                        // WMI can invalidate a relationship object while a USB device is being enumerated.
                        logger.LogDebug(exception, "USB storage device {DeviceId} changed during WMI volume discovery; using removable-drive detection.", disk["PNPDeviceID"]);
                    }
                }
            }
        }
        catch (Exception exception)
        {
            // DriveInfo still covers ordinary removable USB media if WMI is unavailable.
            logger.LogWarning(exception, "Unable to query WMI for USB storage volumes; using removable-drive detection only.");
        }

        return volumeNames.OrderBy(name => name, StringComparer.OrdinalIgnoreCase).ToArray();
    }

    public IReadOnlyList<string> GetUsbStorageDeviceInstanceIds()
    {
        var instanceIds = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        try
        {
            using var searcher = new ManagementObjectSearcher(
                "SELECT InterfaceType, PNPDeviceID FROM Win32_DiskDrive");
            using var disks = searcher.Get();
            foreach (ManagementObject disk in disks)
            {
                using (disk)
                {
                    if (IsUsbDisk(disk) && disk["PNPDeviceID"] is string deviceId && !string.IsNullOrWhiteSpace(deviceId))
                        instanceIds.Add(deviceId);
                }
            }
        }
        catch (Exception exception)
        {
            logger.LogWarning(exception, "Unable to query USB storage device instance IDs.");
        }
        return instanceIds.OrderBy(id => id, StringComparer.OrdinalIgnoreCase).ToArray();
    }

    private static void AddRemovableVolumes(ISet<string> volumeNames)
    {
        foreach (var drive in DriveInfo.GetDrives())
        {
            try
            {
                if (drive.DriveType == DriveType.Removable && drive.IsReady) volumeNames.Add(drive.Name);
            }
            catch (IOException)
            {
                // A drive can disappear while the system is enumerating it.
            }
        }
    }

    private static bool IsUsbDisk(ManagementBaseObject disk)
    {
        var interfaceType = disk["InterfaceType"] as string;
        var pnpDeviceId = disk["PNPDeviceID"] as string;
        return string.Equals(interfaceType, "USB", StringComparison.OrdinalIgnoreCase)
            || pnpDeviceId?.StartsWith("USBSTOR\\", StringComparison.OrdinalIgnoreCase) == true;
    }

    private static void AddLogicalVolumes(ManagementObject disk, ISet<string> volumeNames)
    {
        using var partitions = disk.GetRelated("Win32_DiskPartition");
        foreach (ManagementObject partition in partitions)
        {
            using (partition)
            using (var logicalDisks = partition.GetRelated("Win32_LogicalDisk"))
            {
                foreach (ManagementObject logicalDisk in logicalDisks)
                {
                    using (logicalDisk)
                    {
                        if (logicalDisk["DeviceID"] is string deviceId)
                        {
                            volumeNames.Add($"{deviceId.TrimEnd('\\')}\\");
                        }
                    }
                }
            }
        }
    }
}

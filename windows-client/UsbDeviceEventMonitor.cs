using System.Management;

namespace UsbControl.Client;

public sealed class UsbDeviceEventMonitor(ControlApi api, UsbVolumeDiscovery volumes, ILogger<UsbDeviceEventMonitor> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            using var inserted = CreateWatcher("__InstanceCreationEvent");
            using var removed = CreateWatcher("__InstanceDeletionEvent");
            inserted.EventArrived += (_, eventArgs) => QueueReport("inserted", eventArgs, stoppingToken);
            removed.EventArrived += (_, eventArgs) => QueueReport("removed", eventArgs, stoppingToken);
            inserted.Start();
            removed.Start();
            logger.LogInformation("USB storage insertion and removal monitoring started.");
            await Task.Delay(Timeout.InfiniteTimeSpan, stoppingToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Normal service shutdown.
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Unable to start USB storage event monitoring.");
        }
    }

    private static ManagementEventWatcher CreateWatcher(string eventClass) => new(new WqlEventQuery(
        $"SELECT * FROM {eventClass} WITHIN 2 WHERE TargetInstance ISA 'Win32_DiskDrive'"));

    private void QueueReport(string eventType, EventArrivedEventArgs eventArgs, CancellationToken stoppingToken)
    {
        if (eventArgs.NewEvent["TargetInstance"] is not ManagementBaseObject disk || !IsUsbDisk(disk)) return;
        var deviceName = disk["Model"] as string ?? disk["Caption"] as string ?? "USB storage device";
        var deviceId = disk["PNPDeviceID"] as string;
        var mountedVolumes = eventType == "inserted" ? volumes.GetMountedUsbVolumeNames() : Array.Empty<string>();
        _ = Task.Run(async () =>
        {
            try
            {
                await api.ReportUsbEventAsync(eventType, deviceName, deviceId, mountedVolumes, stoppingToken);
            }
            catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning(exception, "Unable to report USB {EventType} event for {DeviceName}.", eventType, deviceName);
            }
        }, CancellationToken.None);
    }

    private static bool IsUsbDisk(ManagementBaseObject disk)
    {
        var interfaceType = disk["InterfaceType"] as string;
        var pnpDeviceId = disk["PNPDeviceID"] as string;
        return string.Equals(interfaceType, "USB", StringComparison.OrdinalIgnoreCase)
            || pnpDeviceId?.StartsWith("USBSTOR\\", StringComparison.OrdinalIgnoreCase) == true;
    }
}

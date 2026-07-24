using System.Collections.Concurrent;

namespace UsbControl.Client;

public sealed class UsbWriteAuditMonitor(ControlApi api, UsbVolumeDiscovery volumes, ILogger<UsbWriteAuditMonitor> logger) : BackgroundService
{
    private static readonly TimeSpan RefreshInterval = TimeSpan.FromSeconds(2);
    private static readonly TimeSpan DebounceInterval = TimeSpan.FromSeconds(3);
    private readonly Dictionary<string, FileSystemWatcher> _watchers = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, DateTimeOffset> _recentEvents = new(StringComparer.OrdinalIgnoreCase);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                RefreshWatchers();
                CleanupRecentEvents();
                await Task.Delay(RefreshInterval, stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Normal service shutdown.
        }
        finally
        {
            foreach (var watcher in _watchers.Values) watcher.Dispose();
            _watchers.Clear();
        }
    }

    private void RefreshWatchers()
    {
        var mountedVolumes = new HashSet<string>(volumes.GetMountedUsbVolumeNames(), StringComparer.OrdinalIgnoreCase);
        foreach (var volume in _watchers.Keys.Where(volume => !mountedVolumes.Contains(volume)).ToArray())
        {
            _watchers[volume].Dispose();
            _watchers.Remove(volume);
        }

        foreach (var volume in mountedVolumes.Where(volume => !_watchers.ContainsKey(volume)))
        {
            try
            {
                var watcher = new FileSystemWatcher(volume)
                {
                    IncludeSubdirectories = true,
                    NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite | NotifyFilters.Size,
                };
                watcher.Created += (_, eventArgs) => QueueReport("created", volume, eventArgs.FullPath);
                watcher.Changed += (_, eventArgs) => QueueReport("updated", volume, eventArgs.FullPath);
                watcher.Renamed += (_, eventArgs) => QueueReport("renamed", volume, eventArgs.FullPath);
                watcher.Error += (_, eventArgs) => logger.LogWarning(eventArgs.GetException(), "USB file-write monitoring overflowed for {Volume}.", volume);
                watcher.EnableRaisingEvents = true;
                _watchers.Add(volume, watcher);
                logger.LogInformation("USB file-write monitoring started for {Volume}.", volume);
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "Unable to monitor USB file writes for {Volume}.", volume);
            }
        }
    }

    private void QueueReport(string action, string volumeRoot, string fullPath)
    {
        if (string.IsNullOrWhiteSpace(fullPath)) return;
        var key = $"{volumeRoot}|{fullPath}";
        var now = DateTimeOffset.UtcNow;
        if (_recentEvents.TryGetValue(key, out var previous) && now - previous < DebounceInterval) return;
        _recentEvents[key] = now;
        _ = Task.Run(() => ReportAsync(action, volumeRoot, fullPath));
    }

    private async Task ReportAsync(string action, string volumeRoot, string fullPath)
    {
        try
        {
            await Task.Delay(TimeSpan.FromMilliseconds(750));
            if (!File.Exists(fullPath)) return;
            var relativePath = Path.GetRelativePath(volumeRoot, fullPath);
            if (relativePath.StartsWith("..", StringComparison.Ordinal)) return;
            var fileName = Path.GetFileName(fullPath);
            if (string.IsNullOrWhiteSpace(fileName)) return;
            await api.ReportUsbFileWriteAsync(action, volumeRoot, fileName, Path.GetExtension(fileName), relativePath, CancellationToken.None);
        }
        catch (Exception exception)
        {
            logger.LogWarning(exception, "Unable to report USB file write for {Path}.", fullPath);
        }
    }

    private void CleanupRecentEvents()
    {
        var cutoff = DateTimeOffset.UtcNow - DebounceInterval;
        foreach (var entry in _recentEvents.Where(entry => entry.Value < cutoff)) _recentEvents.TryRemove(entry.Key, out _);
    }
}

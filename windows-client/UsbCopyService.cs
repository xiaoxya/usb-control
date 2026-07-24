namespace UsbControl.Client;

public sealed class UsbCopyService(UsbVolumeDiscovery volumes)
{
    public async Task<string> CopyAsync(RemoteTask task, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(task.SourcePath) || string.IsNullOrWhiteSpace(task.DestinationPath))
            throw new InvalidOperationException("Copy task did not include source and destination paths.");

        var sourcePath = Path.GetFullPath(task.SourcePath);
        var destinationDirectory = Path.GetFullPath(task.DestinationPath);
        var destinationRoot = Path.GetPathRoot(destinationDirectory);
        if (string.IsNullOrWhiteSpace(destinationRoot) || !volumes.GetMountedUsbVolumeNames().Contains(destinationRoot, StringComparer.OrdinalIgnoreCase))
            throw new InvalidOperationException("The approved destination is not on a mounted USB storage volume.");
        if (!File.Exists(sourcePath)) throw new FileNotFoundException("The requested computer source file no longer exists.", sourcePath);
        if (!Directory.Exists(destinationDirectory)) throw new DirectoryNotFoundException("The approved destination folder no longer exists.");

        var destinationPath = Path.Combine(destinationDirectory, Path.GetFileName(sourcePath));
        await using var source = new FileStream(sourcePath, FileMode.Open, FileAccess.Read, FileShare.Read, 1024 * 1024, useAsync: true);
        await using var destination = new FileStream(destinationPath, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1024 * 1024, useAsync: true);
        await source.CopyToAsync(destination, cancellationToken);
        return destinationPath;
    }
}

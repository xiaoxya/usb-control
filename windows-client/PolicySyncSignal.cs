namespace UsbControl.Client;

public sealed class PolicySyncSignal : IDisposable
{
    private readonly SemaphoreSlim _signal = new(0, 1);

    public void RequestSync()
    {
        if (_signal.CurrentCount == 0) _signal.Release();
    }

    public async Task WaitAsync(TimeSpan timeout, CancellationToken cancellationToken)
    {
        await _signal.WaitAsync(timeout, cancellationToken);
    }

    public void Dispose() => _signal.Dispose();
}

using Microsoft.Extensions.Options;

namespace UsbControl.Client;

public sealed class PolicyWorker(ControlApi api, UsbStoragePolicyService policy, IOptions<ClientOptions> options, ILogger<PolicyWorker> logger) : BackgroundService
{
    private int? _appliedVersion;
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var interval = TimeSpan.FromSeconds(Math.Max(10, options.Value.PolicyPollSeconds));
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var remote = await api.GetPolicyAsync(stoppingToken);
                if (_appliedVersion != remote.Version)
                {
                    var result = policy.Apply(remote.Enabled);
                    await api.ReportPolicyStatusAsync(result.State, result.Detail, stoppingToken);
                    if (result.State is "enabled" or "disabled")
                    {
                        _appliedVersion = remote.Version;
                        logger.LogInformation("Applied USB storage policy version {Version}: {State}.", remote.Version, result.State);
                    }
                }
            }
            catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogError(exception, "Unable to synchronize USB storage policy; retaining last applied policy.");
            }
            await Task.Delay(interval, stoppingToken);
        }
    }
}

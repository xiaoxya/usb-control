using Microsoft.Extensions.Options;

namespace UsbControl.Client;

public sealed class PolicyWorker(ControlApi api, UsbStoragePolicyService policy, UsbCopyService copyService, PolicySyncSignal signal, IOptions<ClientOptions> options, ILogger<PolicyWorker> logger) : BackgroundService
{
    private int? _appliedVersion;
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var interval = TimeSpan.FromSeconds(Math.Max(10, options.Value.PolicyPollSeconds));
        while (!stoppingToken.IsCancellationRequested)
        {
            var nextSync = interval;
            try
            {
                var remote = await api.GetPolicyAsync(stoppingToken);
                if (_appliedVersion != remote.Version)
                {
                    var result = policy.Apply(remote.Enabled, remote.WriteProtected);
                    await api.ReportPolicyStatusAsync(result.State, result.Detail, stoppingToken);
                    if (result.State is "enabled" or "disabled")
                    {
                        _appliedVersion = remote.Version;
                        logger.LogInformation("Applied USB storage policy version {Version}: {State}.", remote.Version, result.State);
                    }
                    else
                    {
                        nextSync = TimeSpan.FromSeconds(5);
                    }
                }
                policy.RestoreWriteProtectionIfDue(remote.Enabled, remote.WriteProtected);
                await ProcessApprovedCopyTasksAsync(stoppingToken);
            }
            catch (Exception exception) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogError(exception, "Unable to synchronize USB storage policy; retaining last applied policy.");
            }
            await signal.WaitAsync(nextSync, stoppingToken);
        }
    }

    private async Task ProcessApprovedCopyTasksAsync(CancellationToken cancellationToken)
    {
        foreach (var task in await api.GetCopyTasksAsync(cancellationToken))
        {
            try
            {
                if (task.Kind == "usb_write_access")
                {
                    var result = policy.GrantTemporaryWriteAccess(TimeSpan.FromMinutes(10));
                    if (result.State != "enabled") throw new InvalidOperationException(result.Detail ?? "Unable to grant temporary USB write access.");
                    await api.CompleteTaskAsync(task.Id, "succeeded", result.Detail, cancellationToken);
                    logger.LogInformation("Granted temporary USB write access for task {TaskId}.", task.Id);
                    continue;
                }
                var copiedTo = await copyService.CopyAsync(task, cancellationToken);
                await api.CompleteTaskAsync(task.Id, "succeeded", $"Copied to {copiedTo}", cancellationToken);
                logger.LogInformation("Completed approved USB copy task {TaskId}.", task.Id);
            }
            catch (Exception exception) when (!cancellationToken.IsCancellationRequested)
            {
                logger.LogWarning(exception, "USB copy task {TaskId} failed.", task.Id);
                try
                {
                    await api.CompleteTaskAsync(task.Id, "failed", LimitDetail(exception.Message), cancellationToken);
                }
                catch (Exception reportException) when (!cancellationToken.IsCancellationRequested)
                {
                    logger.LogError(reportException, "Unable to report failure for USB copy task {TaskId}.", task.Id);
                }
            }
        }
    }

    private static string LimitDetail(string detail) => detail.Length <= 1000 ? detail : $"{detail[..997]}...";
}

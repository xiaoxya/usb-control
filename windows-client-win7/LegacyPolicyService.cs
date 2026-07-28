using System;
using System.Diagnostics;
using System.ServiceProcess;
using System.Threading;
using System.Threading.Tasks;

namespace UsbControl.Client.Win7
{
    internal sealed class LegacyPolicyService : ServiceBase
    {
        private CancellationTokenSource _cancellation;
        private Task _worker;
        public LegacyPolicyService() { ServiceName = "UsbControlClientWin7"; CanStop = true; AutoLog = true; }

        protected override void OnStart(string[] args)
        {
            _cancellation = new CancellationTokenSource();
            _worker = Task.Run(() => RunAsync(_cancellation.Token));
        }

        protected override void OnStop()
        {
            if (_cancellation != null) _cancellation.Cancel();
            if (_worker != null) _worker.Wait(TimeSpan.FromSeconds(10));
        }

        private async Task RunAsync(CancellationToken token)
        {
            LegacySettings settings;
            try { settings = LegacySettings.LoadServiceSettings(); }
            catch (Exception exception) { EventLog.WriteEntry(ServiceName, exception.ToString(), EventLogEntryType.Error); return; }
            var policy = new LegacyUsbPolicy();
            var appliedVersion = -1;
            using (var api = new LegacyControlApi(settings))
            {
                while (!token.IsCancellationRequested)
                {
                    try
                    {
                        var remote = await api.GetPolicyAsync().ConfigureAwait(false);
                        if (remote.Version != appliedVersion)
                        {
                            var state = policy.Apply(remote.Enabled, remote.WriteProtected);
                            await api.ReportPolicyStatusAsync(state, null).ConfigureAwait(false);
                            appliedVersion = remote.Version;
                        }
                        policy.RestoreIfDue(remote.Enabled, remote.WriteProtected);
                        foreach (var task in await api.GetTasksAsync().ConfigureAwait(false))
                        {
                            if (task.Kind != "usb_write_access") continue;
                            try
                            {
                                var detail = policy.GrantTemporaryWriteAccess();
                                await api.CompleteTaskAsync(task.Id, "succeeded", detail).ConfigureAwait(false);
                            }
                            catch (Exception exception)
                            {
                                await api.CompleteTaskAsync(task.Id, "failed", exception.Message).ConfigureAwait(false);
                            }
                        }
                    }
                    catch (Exception exception)
                    {
                        EventLog.WriteEntry(ServiceName, "Policy synchronization failed: " + exception, EventLogEntryType.Warning);
                    }
                    try { await Task.Delay(TimeSpan.FromSeconds(Math.Max(10, settings.PolicyPollSeconds)), token).ConfigureAwait(false); }
                    catch (TaskCanceledException) { break; }
                }
            }
        }
    }
}

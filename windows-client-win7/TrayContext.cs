using System;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace UsbControl.Client.Win7
{
    internal sealed class TrayContext : ApplicationContext
    {
        private readonly NotifyIcon _icon;
        private readonly ToolStripMenuItem _request;
        private readonly Timer _timer;
        private string _requestId;
        private bool _checking;

        public TrayContext()
        {
            var menu = new ContextMenuStrip();
            _request = new ToolStripMenuItem("申请临时 USB 写入");
            _request.Click += async (sender, args) => await RequestAsync();
            menu.Items.Add(_request);
            _icon = new NotifyIcon { Icon = SystemIcons.Shield, Text = "USB Control (Windows 7)", Visible = true, ContextMenuStrip = menu };
            _timer = new Timer { Interval = 3000 };
            _timer.Tick += async (sender, args) => await CheckAsync();
        }

        private async Task RequestAsync()
        {
            try
            {
                var settings = LegacySettings.LoadTraySettings();
                using (var api = new LegacyControlApi(settings)) _requestId = await api.RequestWriteAccessAsync();
                if (string.IsNullOrWhiteSpace(_requestId)) throw new InvalidOperationException("The server did not return an approval request.");
                _timer.Start();
                _icon.ShowBalloonTip(8000, "USB Control", "临时 USB 写入申请已提交，等待审批。", ToolTipIcon.Info);
            }
            catch (Exception exception)
            {
                _icon.ShowBalloonTip(10000, "USB Control", "写入申请失败：" + exception.Message, ToolTipIcon.Error);
            }
        }

        private async Task CheckAsync()
        {
            if (_checking || string.IsNullOrWhiteSpace(_requestId)) return;
            _checking = true;
            try
            {
                var settings = LegacySettings.LoadTraySettings();
                string state;
                using (var api = new LegacyControlApi(settings)) state = await api.GetWriteRequestStateAsync(_requestId);
                if (state == "pending_approval" || state == "queued" || state == "running") return;
                _timer.Stop();
                _requestId = null;
                if (state == "succeeded") _icon.ShowBalloonTip(10000, "USB Control", "写入申请已批准，临时开放 10 分钟。若 U 盘仍只读，请重新插入。", ToolTipIcon.Info);
                else _icon.ShowBalloonTip(10000, "USB Control", "写入申请未获批准。", ToolTipIcon.Warning);
            }
            catch { }
            finally { _checking = false; }
        }

        protected override void ExitThreadCore()
        {
            _timer.Dispose(); _icon.Visible = false; _icon.Dispose(); base.ExitThreadCore();
        }
    }
}

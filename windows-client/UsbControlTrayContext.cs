using System.Net.Http.Json;
using System.Text.Json;
using System.Windows.Forms;

namespace UsbControl.Client;

public sealed class UsbControlTrayContext : ApplicationContext
{
    private const string TraySettingsName = "tray-settings.json";
    private static readonly Icon AppIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Shield;
    private readonly NotifyIcon _icon;
    private TraySettings? _settings;
    private readonly ToolStripMenuItem _requestItem;
    private readonly System.Windows.Forms.Timer _approvalStatusTimer;
    private string? _pendingRequestId;
    private bool _requestInProgress;
    private bool _approvalStatusCheckInProgress;

    public UsbControlTrayContext()
    {
        _settings = LoadSettings();
        var menu = new ContextMenuStrip();
        _requestItem = new ToolStripMenuItem("申请临时 USB 写入");
        _requestItem.Click += async (_, _) => await RequestWriteAccessAsync();
        menu.Items.Add(_requestItem);
        _approvalStatusTimer = new System.Windows.Forms.Timer { Interval = 3000 };
        _approvalStatusTimer.Tick += async (_, _) => await CheckWriteRequestStatusAsync();

        _icon = new NotifyIcon
        {
            Icon = AppIcon,
            Text = "USB Control",
            ContextMenuStrip = menu,
            Visible = true,
        };
        _icon.DoubleClick += async (_, _) => await RequestWriteAccessAsync();
    }

    private static TraySettings? LoadSettings()
    {
        var paths = new[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "USB Control Client", TraySettingsName),
            Path.Combine(AppContext.BaseDirectory, TraySettingsName),
        };
        foreach (var path in paths.Where(File.Exists))
        {
            try
            {
                var settings = JsonSerializer.Deserialize<TraySettings>(File.ReadAllText(path));
                if (settings is not null && Uri.TryCreate(settings.ServerUrl, UriKind.Absolute, out _) &&
                    Guid.TryParse(settings.ClientId, out _) && !string.IsNullOrWhiteSpace(settings.RequestToken)) return settings;
            }
            catch (JsonException)
            {
                // Try the fallback path, then expose a concise notification.
            }
        }
        return null;
    }

    private async Task RequestWriteAccessAsync()
    {
        var settings = _settings ??= LoadSettings();
        if (settings is null)
        {
            _icon.ShowBalloonTip(8000, "USB Control", "托盘配置正在初始化，请等待服务启动后重试。", ToolTipIcon.Info);
            return;
        }
        if (_requestInProgress) return;
        _requestInProgress = true;
        _requestItem.Enabled = false;
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri(settings.ServerUrl.TrimEnd('/') + "/"), Timeout = TimeSpan.FromSeconds(15) };
            using var response = await client.PostAsJsonAsync("api/client/write-requests", new
            {
                clientId = settings.ClientId,
                clientName = settings.ClientName,
                requestToken = settings.RequestToken,
            });
            if (!response.IsSuccessStatusCode)
            {
                var detail = await response.Content.ReadAsStringAsync();
                if (response.StatusCode == System.Net.HttpStatusCode.Conflict && detail.Contains("read-only control is not enabled", StringComparison.OrdinalIgnoreCase))
                {
                    _icon.ShowBalloonTip(10000, "USB Control", "申请条件未满足：请先在管理台开启此客户端的“只读”控制，待策略显示已同步后再申请写入。", ToolTipIcon.Warning);
                    return;
                }
                if (response.StatusCode == System.Net.HttpStatusCode.Conflict && detail.Contains("already pending", StringComparison.OrdinalIgnoreCase))
                {
                    _icon.ShowBalloonTip(8000, "USB Control", "已有一项 USB 写入申请等待管理员审批，无需重复提交。", ToolTipIcon.Info);
                    return;
                }
                throw new HttpRequestException($"USB 写入申请被服务器拒绝（{(int)response.StatusCode}）：{detail}");
            }
            var submitted = await response.Content.ReadFromJsonAsync<WriteRequestResponse>();
            if (submitted is null || !Guid.TryParse(submitted.Id, out _)) throw new HttpRequestException("Server did not return a valid write request ID.");
            _pendingRequestId = submitted.Id;
            _approvalStatusTimer.Start();
            _icon.ShowBalloonTip(8000, "USB Control", "写入申请已提交，等待管理员批准。", ToolTipIcon.Info);
        }
        catch (Exception exception)
        {
            _icon.ShowBalloonTip(10000, "USB Control", $"USB 写入申请失败：{exception.Message}", ToolTipIcon.Error);
        }
        finally
        {
            _requestInProgress = false;
            _requestItem.Enabled = true;
        }
    }

    private async Task CheckWriteRequestStatusAsync()
    {
        var settings = _settings;
        var requestId = _pendingRequestId;
        if (settings is null || requestId is null || _approvalStatusCheckInProgress) return;
        _approvalStatusCheckInProgress = true;
        try
        {
            using var client = new HttpClient { BaseAddress = new Uri(settings.ServerUrl.TrimEnd('/') + "/"), Timeout = TimeSpan.FromSeconds(15) };
            var url = $"api/client/write-requests/{Uri.EscapeDataString(requestId)}/status?clientId={Uri.EscapeDataString(settings.ClientId)}&requestToken={Uri.EscapeDataString(settings.RequestToken)}";
            using var response = await client.GetAsync(url);
            if (!response.IsSuccessStatusCode) return;
            var status = await response.Content.ReadFromJsonAsync<WriteRequestStatus>();
            if (status is null || status.State is "pending_approval" or "queued" or "running") return;

            _approvalStatusTimer.Stop();
            _pendingRequestId = null;
            if (status.State == "succeeded")
            {
                _icon.ShowBalloonTip(10000, "USB Control", "USB 写入申请已获批准，临时写入权限已启用，有效期 10 分钟。", ToolTipIcon.Info);
                return;
            }
            if (status.State == "rejected")
            {
                _icon.ShowBalloonTip(10000, "USB Control", $"USB 写入申请被拒绝。{status.Detail ?? ""}", ToolTipIcon.Warning);
                return;
            }
            _icon.ShowBalloonTip(10000, "USB Control", $"USB 写入申请未能完成。{status.Detail ?? "请联系管理员。"}", ToolTipIcon.Error);
        }
        catch
        {
            // Keep polling until the server can be reached or a terminal state is returned.
        }
        finally
        {
            _approvalStatusCheckInProgress = false;
        }
    }

    protected override void ExitThreadCore()
    {
        _icon.Visible = false;
        _approvalStatusTimer.Dispose();
        _icon.Dispose();
        base.ExitThreadCore();
    }

    private sealed record TraySettings(string ServerUrl, string ClientId, string RequestToken, string? ClientName = null);
    private sealed record WriteRequestResponse(string Id, string State);
    private sealed record WriteRequestStatus(string State, string? Detail);
}

internal sealed class UsbCopyRequestForm : Form
{
    private readonly TextBox _source = new() { ReadOnly = true };
    private readonly TextBox _destination = new() { ReadOnly = true };
    private readonly Button _submit = new() { Text = "提交审批请求", DialogResult = DialogResult.OK, Enabled = false };

    public string SourcePath => _source.Text;
    public string DestinationPath => _destination.Text;

    public UsbCopyRequestForm()
    {
        Text = "请求复制到 USB";
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        MinimizeBox = false;
        ClientSize = new Size(550, 195);

        var help = new Label { AutoSize = true, Left = 20, Top = 16, Text = "选择电脑中的文件和 USB 目标目录。管理员批准后才会开始复制。" };
        var sourceLabel = new Label { AutoSize = true, Left = 20, Top = 52, Text = "电脑文件" };
        _source.SetBounds(20, 75, 410, 25);
        var chooseSource = new Button { Text = "选择…", Left = 440, Top = 74, Width = 90 };
        chooseSource.Click += (_, _) => ChooseSource();
        var destinationLabel = new Label { AutoSize = true, Left = 20, Top = 110, Text = "USB 目标目录" };
        _destination.SetBounds(20, 133, 410, 25);
        var chooseDestination = new Button { Text = "选择…", Left = 440, Top = 132, Width = 90 };
        chooseDestination.Click += (_, _) => ChooseDestination();
        _submit.SetBounds(330, 166, 120, 26);
        var cancel = new Button { Text = "取消", Left = 460, Top = 166, Width = 70, DialogResult = DialogResult.Cancel };
        Controls.AddRange([help, sourceLabel, _source, chooseSource, destinationLabel, _destination, chooseDestination, _submit, cancel]);
        AcceptButton = _submit;
        CancelButton = cancel;
    }

    private void ChooseSource()
    {
        using var dialog = new OpenFileDialog { Title = "选择电脑中的文件", CheckFileExists = true };
        if (dialog.ShowDialog() != DialogResult.OK) return;
        var root = Path.GetPathRoot(dialog.FileName);
        if (string.IsNullOrWhiteSpace(root)) return;
        _source.Text = dialog.FileName;
        UpdateSubmitState();
    }

    private void ChooseDestination()
    {
        using var dialog = new FolderBrowserDialog { Description = "选择批准后写入文件的 USB 目标目录", UseDescriptionForTitle = true };
        if (dialog.ShowDialog() != DialogResult.OK) return;
        _destination.Text = dialog.SelectedPath;
        UpdateSubmitState();
    }

    private void UpdateSubmitState() => _submit.Enabled = _source.TextLength > 0 && _destination.TextLength > 0;
}

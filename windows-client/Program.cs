using Microsoft.Extensions.Options;
using UsbControl.Client;
using System.Windows.Forms;

if (args.Any(argument => string.Equals(argument, "--tray", StringComparison.OrdinalIgnoreCase)))
{
    ApplicationConfiguration.Initialize();
    Application.Run(new UsbControlTrayContext());
    return;
}

var builder = Host.CreateApplicationBuilder(args);
builder.Services
    .AddOptions<ClientOptions>()
    .Bind(builder.Configuration.GetSection("UsbControl"))
    .Validate(options =>
        Uri.TryCreate(options.ServerUrl, UriKind.Absolute, out var uri)
        && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps),
        "UsbControl:ServerUrl must be an absolute HTTP or HTTPS URL.")
    .Validate(options => Guid.TryParse(options.ClientId, out _),
        "UsbControl:ClientId must be the UUID returned by client enrollment.")
    .Validate(options => !string.IsNullOrWhiteSpace(options.ApiKey) && options.ApiKey.Length >= 32,
        "UsbControl:ApiKey must be the key returned by client enrollment.")
    .Validate(options => !string.IsNullOrWhiteSpace(options.RequestToken) && options.RequestToken.Length >= 20,
        "UsbControl:RequestToken must be the token returned by client enrollment.")
    .Validate(options => options.PolicyPollSeconds is >= 10 and <= 3600,
        "UsbControl:PolicyPollSeconds must be between 10 and 3600.")
    .ValidateOnStart();
builder.Services.AddHttpClient<ControlApi>(http => http.Timeout = TimeSpan.FromSeconds(30));
builder.Services.AddSingleton<UsbVolumeDiscovery>();
builder.Services.AddSingleton<UsbStoragePolicyService>();
builder.Services.AddSingleton<UsbCopyService>();
builder.Services.AddSingleton<PolicySyncSignal>();
builder.Services.AddHostedService<TraySettingsProvisioner>();
builder.Services.AddHostedService<PolicyWorker>();
builder.Services.AddHostedService<ClientNotificationWorker>();
builder.Services.AddHostedService<UsbDeviceEventMonitor>();
builder.Services.AddHostedService<UsbWriteAuditMonitor>();
builder.Services.AddWindowsService(options => options.ServiceName = "UsbControlClient");
await builder.Build().RunAsync();

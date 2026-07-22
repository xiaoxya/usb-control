using Microsoft.Extensions.Options;
using UsbControl.Client;

var builder = Host.CreateApplicationBuilder(args);
builder.Services.Configure<ClientOptions>(builder.Configuration.GetSection("UsbControl"));
builder.Services.AddHttpClient<ControlApi>();
builder.Services.AddSingleton<UsbStoragePolicyService>();
builder.Services.AddHostedService<PolicyWorker>();
builder.Services.AddWindowsService(options => options.ServiceName = "UsbControlClient");
await builder.Build().RunAsync();

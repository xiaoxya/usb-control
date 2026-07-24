using System.Security.AccessControl;
using System.Security.Principal;
using System.Text.Json;
using Microsoft.Extensions.Options;

namespace UsbControl.Client;

public sealed class TraySettingsProvisioner(IOptions<ClientOptions> options, ILogger<TraySettingsProvisioner> logger) : IHostedService
{
    private const string FileName = "tray-settings.json";

    public Task StartAsync(CancellationToken cancellationToken)
    {
        try
        {
            var directory = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
                "USB Control Client");
            Directory.CreateDirectory(directory);
            var path = Path.Combine(directory, FileName);
            var settings = new TraySettings(options.Value.ServerUrl, options.Value.ClientId, options.Value.RequestToken, options.Value.ClientName);
            var temporaryPath = path + ".tmp";
            File.WriteAllText(temporaryPath, JsonSerializer.Serialize(settings));
            File.Move(temporaryPath, path, true);
            ProtectForTray(path);
            logger.LogInformation("Provisioned tray configuration.");
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Unable to provision tray configuration.");
        }
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;

    private static void ProtectForTray(string path)
    {
        var security = new FileSecurity();
        security.SetAccessRuleProtection(true, false);
        security.AddAccessRule(new FileSystemAccessRule(
            new SecurityIdentifier(WellKnownSidType.LocalSystemSid, null),
            FileSystemRights.FullControl,
            AccessControlType.Allow));
        security.AddAccessRule(new FileSystemAccessRule(
            new SecurityIdentifier(WellKnownSidType.BuiltinAdministratorsSid, null),
            FileSystemRights.FullControl,
            AccessControlType.Allow));
        security.AddAccessRule(new FileSystemAccessRule(
            new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null),
            FileSystemRights.ReadAndExecute,
            AccessControlType.Allow));
        new FileInfo(path).SetAccessControl(security);
    }

    private sealed record TraySettings(string ServerUrl, string ClientId, string RequestToken, string? ClientName);
}

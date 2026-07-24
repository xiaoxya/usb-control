using System.Net.WebSockets;
using Microsoft.Extensions.Options;

namespace UsbControl.Client;

public sealed class ClientNotificationWorker(IOptions<ClientOptions> options, PolicySyncSignal signal, ILogger<ClientNotificationWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                using var socket = new ClientWebSocket();
                socket.Options.SetRequestHeader("x-client-id", options.Value.ClientId);
                socket.Options.SetRequestHeader("x-client-key", options.Value.ApiKey);
                await socket.ConnectAsync(BuildWebSocketUri(options.Value.ServerUrl), stoppingToken);
                signal.RequestSync();
                logger.LogInformation("Connected to the policy notification channel.");
                var buffer = new byte[1024];
                while (socket.State == WebSocketState.Open && !stoppingToken.IsCancellationRequested)
                {
                    var message = await socket.ReceiveAsync(buffer, stoppingToken);
                    if (message.MessageType == WebSocketMessageType.Close) break;
                    if (message.MessageType == WebSocketMessageType.Text) signal.RequestSync();
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "Policy notification channel disconnected; retrying shortly.");
            }
            await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
        }
    }

    private static Uri BuildWebSocketUri(string serverUrl)
    {
        var source = new Uri(serverUrl);
        var builder = new UriBuilder(source)
        {
            Scheme = source.Scheme == Uri.UriSchemeHttps ? "wss" : "ws",
            Port = source.IsDefaultPort ? -1 : source.Port,
            Path = "/api/client/connect",
        };
        return builder.Uri;
    }
}

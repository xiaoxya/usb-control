using System.Net.Http.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;

namespace UsbControl.Client;

public sealed class ControlApi(HttpClient http, IOptions<ClientOptions> options)
{
    private readonly ClientOptions _options = options.Value;
    private const int MaximumTaskDetailLength = 1000;

    public async Task<RemotePolicy> GetPolicyAsync(CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(new Uri(_options.ServerUrl), "/api/client/policy"));
        AddClientHeaders(request);
        using var response = await http.SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<RemotePolicy>(cancellationToken: cancellationToken)
            ?? throw new InvalidOperationException("Policy response was empty.");
    }

    public async Task ReportPolicyStatusAsync(string state, string? detail, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(new Uri(_options.ServerUrl), "/api/client/policy/status"))
        {
            Content = JsonContent.Create(new PolicyStatusRequest(_options.ClientId, _options.ApiKey, state, detail)),
        };
        AddClientHeaders(request);
        using var response = await http.SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
    }

    public async Task<IReadOnlyList<RemoteTask>> GetCopyTasksAsync(CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(new Uri(_options.ServerUrl), "/api/client/tasks"));
        AddClientHeaders(request);
        using var response = await http.SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<RemoteTask[]>(cancellationToken: cancellationToken) ?? [];
    }

    public async Task CompleteTaskAsync(string id, string state, string? errorMessage, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(new Uri(_options.ServerUrl), $"/api/client/tasks/{id}/complete"))
        {
            Content = JsonContent.Create(new { state, errorMessage = LimitTaskDetail(errorMessage) }),
        };
        AddClientHeaders(request);
        using var response = await http.SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
    }

    public async Task ReportUsbEventAsync(string eventType, string deviceName, string? deviceId, IReadOnlyList<string> volumes, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(new Uri(_options.ServerUrl), "/api/client/usb-events"))
        {
            Content = JsonContent.Create(new { eventType, deviceName, deviceId, volumes }),
        };
        AddClientHeaders(request);
        using var response = await http.SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
    }

    public async Task ReportUsbFileWriteAsync(string action, string volumeRoot, string fileName, string extension, string relativePath, CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, new Uri(new Uri(_options.ServerUrl), "/api/client/usb-write-events"))
        {
            Content = JsonContent.Create(new { action, volumeRoot, fileName, extension, relativePath }),
        };
        AddClientHeaders(request);
        using var response = await http.SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
    }

    private void AddClientHeaders(HttpRequestMessage request)
    {
        request.Headers.Add("x-client-id", _options.ClientId);
        request.Headers.Add("x-client-key", _options.ApiKey);
        if (LocalNetworkAddress.TryGetIpv4Address(out var address)) request.Headers.Add("x-client-ip", address);
    }

    private static string? LimitTaskDetail(string? detail) => detail is null || detail.Length <= MaximumTaskDetailLength
        ? detail
        : $"{detail[..(MaximumTaskDetailLength - 3)]}...";

    private sealed record PolicyStatusRequest(
        string ClientId,
        string ApiKey,
        string State,
        [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Detail);
}

public sealed record RemotePolicy(bool Enabled, bool WriteProtected, int Version, string State);
public sealed record RemoteTask(string Id, string Kind, string VolumeRoot, string? SourcePath, string? DestinationPath);

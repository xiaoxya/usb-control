using System.Net.Http.Json;
using Microsoft.Extensions.Options;

namespace UsbControl.Client;

public sealed class ControlApi(HttpClient http, IOptions<ClientOptions> options)
{
    private readonly ClientOptions _options = options.Value;

    public async Task<RemotePolicy> GetPolicyAsync(CancellationToken cancellationToken)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(new Uri(_options.ServerUrl), "/api/client/policy"));
        request.Headers.Add("x-client-id", _options.ClientId);
        request.Headers.Add("x-client-key", _options.ApiKey);
        using var response = await http.SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<RemotePolicy>(cancellationToken: cancellationToken)
            ?? throw new InvalidOperationException("Policy response was empty.");
    }

    public async Task ReportPolicyStatusAsync(string state, string? detail, CancellationToken cancellationToken)
    {
        using var response = await http.PostAsJsonAsync(new Uri(new Uri(_options.ServerUrl), "/api/client/policy/status"),
            new { clientId = _options.ClientId, apiKey = _options.ApiKey, state, detail }, cancellationToken);
        response.EnsureSuccessStatusCode();
    }
}

public sealed record RemotePolicy(bool Enabled, int Version, string State);

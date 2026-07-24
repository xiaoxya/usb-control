namespace UsbControl.Client;

public sealed class ClientOptions
{
    public required string ServerUrl { get; init; }
    public required string ClientId { get; init; }
    public required string ApiKey { get; init; }
    public required string RequestToken { get; init; }
    public string? ClientName { get; init; }
    public int PolicyPollSeconds { get; init; } = 30;
}

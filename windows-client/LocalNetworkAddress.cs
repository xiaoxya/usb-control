using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace UsbControl.Client;

public static class LocalNetworkAddress
{
    public static bool TryGetIpv4Address(out string address)
    {
        foreach (var adapter in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (adapter.OperationalStatus != OperationalStatus.Up || adapter.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
            var candidate = adapter.GetIPProperties().UnicastAddresses
                .Select(item => item.Address)
                .FirstOrDefault(item => item.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(item) && !item.ToString().StartsWith("169.254.", StringComparison.Ordinal));
            if (candidate is not null)
            {
                address = candidate.ToString();
                return true;
            }
        }
        address = string.Empty;
        return false;
    }
}

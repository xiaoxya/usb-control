using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace UsbControl.Client.Win7
{
    internal sealed class LegacyControlApi : IDisposable
    {
        private readonly LegacySettings _settings;
        private readonly HttpClient _http;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();

        public LegacyControlApi(LegacySettings settings)
        {
            _settings = settings;
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            _http = new HttpClient { BaseAddress = new Uri(settings.ServerUrl.TrimEnd('/') + "/"), Timeout = TimeSpan.FromSeconds(30) };
        }

        public async Task<RemotePolicy> GetPolicyAsync()
        {
            using (var request = NewRequest(HttpMethod.Get, "api/client/policy"))
            using (var response = await _http.SendAsync(request).ConfigureAwait(false))
            {
                response.EnsureSuccessStatusCode();
                return ParsePolicy(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
            }
        }

        public async Task ReportPolicyStatusAsync(string state, string detail)
        {
            var body = new Dictionary<string, object> { { "clientId", _settings.ClientId }, { "apiKey", _settings.ApiKey }, { "state", state }, { "detail", Limit(detail) } };
            await SendJsonAsync("api/client/policy/status", body).ConfigureAwait(false);
        }

        public async Task<List<RemoteTask>> GetTasksAsync()
        {
            using (var request = NewRequest(HttpMethod.Get, "api/client/tasks"))
            using (var response = await _http.SendAsync(request).ConfigureAwait(false))
            {
                response.EnsureSuccessStatusCode();
                var items = _json.DeserializeObject(await response.Content.ReadAsStringAsync().ConfigureAwait(false)) as object[];
                var result = new List<RemoteTask>();
                if (items == null) return result;
                foreach (var item in items)
                {
                    var values = item as Dictionary<string, object>;
                    if (values != null) result.Add(new RemoteTask(Read(values, "id"), Read(values, "kind")));
                }
                return result;
            }
        }

        public async Task CompleteTaskAsync(string id, string state, string detail)
        {
            await SendJsonAsync("api/client/tasks/" + Uri.EscapeDataString(id) + "/complete", new Dictionary<string, object> { { "state", state }, { "errorMessage", Limit(detail) } }).ConfigureAwait(false);
        }

        public async Task<string> RequestWriteAccessAsync()
        {
            var result = await SendJsonAsync("api/client/write-requests", new Dictionary<string, object> { { "clientId", _settings.ClientId }, { "clientName", _settings.ClientName }, { "requestToken", _settings.RequestToken } }).ConfigureAwait(false);
            var values = _json.DeserializeObject(result) as Dictionary<string, object>;
            return values == null ? string.Empty : Read(values, "id");
        }

        public async Task<string> GetWriteRequestStateAsync(string id)
        {
            var url = "api/client/write-requests/" + Uri.EscapeDataString(id) + "/status?clientId=" + Uri.EscapeDataString(_settings.ClientId) + "&requestToken=" + Uri.EscapeDataString(_settings.RequestToken);
            using (var request = NewRequest(HttpMethod.Get, url))
            using (var response = await _http.SendAsync(request).ConfigureAwait(false))
            {
                response.EnsureSuccessStatusCode();
                var values = _json.DeserializeObject(await response.Content.ReadAsStringAsync().ConfigureAwait(false)) as Dictionary<string, object>;
                return values == null ? string.Empty : Read(values, "state");
            }
        }

        private async Task<string> SendJsonAsync(string path, object body)
        {
            using (var request = NewRequest(HttpMethod.Post, path))
            {
                request.Content = new StringContent(_json.Serialize(body), Encoding.UTF8, "application/json");
                using (var response = await _http.SendAsync(request).ConfigureAwait(false))
                {
                    response.EnsureSuccessStatusCode();
                    return await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                }
            }
        }

        private HttpRequestMessage NewRequest(HttpMethod method, string path)
        {
            var request = new HttpRequestMessage(method, path);
            request.Headers.Add("x-client-id", _settings.ClientId);
            request.Headers.Add("x-client-key", _settings.ApiKey);
            return request;
        }

        private static RemotePolicy ParsePolicy(string raw)
        {
            var serializer = new JavaScriptSerializer();
            var values = serializer.DeserializeObject(raw) as Dictionary<string, object>;
            if (values == null) throw new InvalidOperationException("Policy response was invalid.");
            return new RemotePolicy(ReadBool(values, "enabled"), ReadBool(values, "writeProtected"), ReadInt(values, "version"));
        }

        private static string Read(IDictionary<string, object> values, string name) { return values.ContainsKey(name) && values[name] != null ? Convert.ToString(values[name]) : string.Empty; }
        private static int ReadInt(IDictionary<string, object> values, string name) { int value; return values.ContainsKey(name) && int.TryParse(Convert.ToString(values[name]), out value) ? value : 0; }
        private static bool ReadBool(IDictionary<string, object> values, string name) { bool value; return values.ContainsKey(name) && bool.TryParse(Convert.ToString(values[name]), out value) && value; }
        private static string Limit(string value) { return value == null || value.Length <= 1000 ? value : value.Substring(0, 997) + "..."; }
        public void Dispose() { _http.Dispose(); }
    }

    internal sealed class RemotePolicy { public RemotePolicy(bool enabled, bool writeProtected, int version) { Enabled = enabled; WriteProtected = writeProtected; Version = version; } public bool Enabled; public bool WriteProtected; public int Version; }
    internal sealed class RemoteTask { public RemoteTask(string id, string kind) { Id = id; Kind = kind; } public string Id; public string Kind; }
}

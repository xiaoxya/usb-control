using System;
using System.Collections.Generic;
using System.IO;
using System.Web.Script.Serialization;

namespace UsbControl.Client.Win7
{
    internal sealed class LegacySettings
    {
        public string ServerUrl { get; private set; }
        public string ClientId { get; private set; }
        public string ApiKey { get; private set; }
        public string RequestToken { get; private set; }
        public string ClientName { get; private set; }
        public int PolicyPollSeconds { get; private set; }

        public static LegacySettings LoadServiceSettings()
        {
            return FromFile(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "appsettings.json"));
        }

        public static LegacySettings LoadTraySettings()
        {
            var path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "USB Control Client Win7", "tray-settings.json");
            return FromFile(path);
        }

        private static LegacySettings FromFile(string path)
        {
            if (!File.Exists(path)) throw new InvalidOperationException("Client configuration file was not found: " + path);
            var serializer = new JavaScriptSerializer();
            var root = serializer.DeserializeObject(File.ReadAllText(path)) as Dictionary<string, object>;
            if (root == null) throw new InvalidOperationException("Client configuration is invalid.");
            var values = root.ContainsKey("UsbControl") ? root["UsbControl"] as Dictionary<string, object> : root;
            if (values == null) throw new InvalidOperationException("UsbControl configuration section is missing.");
            var settings = new LegacySettings
            {
                ServerUrl = Read(values, "ServerUrl"),
                ClientId = Read(values, "ClientId"),
                ApiKey = Read(values, "ApiKey"),
                RequestToken = Read(values, "RequestToken"),
                ClientName = Read(values, "ClientName"),
                PolicyPollSeconds = ReadInt(values, "PolicyPollSeconds", 30),
            };
            if (string.IsNullOrWhiteSpace(settings.ServerUrl) || string.IsNullOrWhiteSpace(settings.ClientId) || string.IsNullOrWhiteSpace(settings.ApiKey))
                throw new InvalidOperationException("Client configuration is incomplete.");
            return settings;
        }

        private static string Read(IDictionary<string, object> values, string name)
        {
            return values.ContainsKey(name) && values[name] != null ? Convert.ToString(values[name]) : string.Empty;
        }

        private static int ReadInt(IDictionary<string, object> values, string name, int fallback)
        {
            int value;
            return values.ContainsKey(name) && int.TryParse(Convert.ToString(values[name]), out value) ? value : fallback;
        }
    }
}

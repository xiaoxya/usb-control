using System;
using System.Linq;
using System.ServiceProcess;
using System.Windows.Forms;

namespace UsbControl.Client.Win7
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            if (args.Any(argument => string.Equals(argument, "--tray", StringComparison.OrdinalIgnoreCase)))
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new TrayContext());
                return;
            }
            ServiceBase.Run(new ServiceBase[] { new LegacyPolicyService() });
        }
    }
}

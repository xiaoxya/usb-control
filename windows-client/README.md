# Windows 客户端

以管理员 PowerShell 在 Windows 安装 .NET 8 SDK 后运行：

```powershell
dotnet publish -c Release -r win-x64 --self-contained false
sc.exe create UsbControlClient binPath= "C:\\UsbControl\\UsbControl.Client.exe" start= auto
sc.exe start UsbControlClient
```

在安装前，用一次性注册令牌调用服务端 `POST /api/clients/enroll`，将返回的 `clientId` 和 `apiKey` 写入已受 ACL 保护的 `appsettings.json`。服务必须以 LocalSystem 或具备修改 `USBSTOR` 注册表及卸载卷权限的账户运行。

禁用仅设置 `USBSTOR` 驱动策略；不会禁用通用 USB 控制器，因此不会影响键盘、鼠标等非存储 USB 设备。对于被占用的卷，服务只报告待完成状态，不会强制卸载。

# USB Control Client for Windows 7 x64

这是独立维护的 Windows 7 x64 客户端，目标框架为 .NET Framework 4.8。它与 `windows-client/` 的 .NET 8 客户端使用不同的服务名、安装目录和安装包，因此不会覆盖现有客户端。

## 功能与限制

- 支持 USB 存储启用/禁用、USB 只读和 10 分钟临时写入审批；
- 支持任务栏托盘申请写入及审批结果通知；
- 通过轮询获取策略和审批任务，不使用 WebSocket；
- Windows 7 无法保证在线重载已插入的 U 盘。策略或审批变更后，如 U 盘仍保持旧状态，请重新拔插；
- 不包含新版客户端的 USB 拔插和文件写入审计监控。

## 安装

1. 在管理台注册客户端并下载对应的 `appsettings.json`；
2. 将该文件和 `UsbControl.Client.Win7.Setup-1.0.0-win7-x64.exe` 放在同一目录；
3. 以管理员身份运行安装程序并选择该配置文件；
4. 安装程序会创建独立的 `UsbControlClientWin7` 服务和托盘启动项，同时从该配置自动生成托盘配置；无需手工创建或下载 `tray-settings.json`。

不要与 .NET 8 安装包装在同一套客户端上重复安装；两者虽然可共存，但同一台设备应只保留一个实际执行 USB 策略的客户端。

## 构建

需要 Windows 上的 .NET Framework 4.8 Developer Pack、.NET SDK 和 Inno Setup 7：

```powershell
dotnet build windows-client-win7\UsbControl.Client.Win7.csproj --configuration Release
& "$env:LOCALAPPDATA\Programs\Inno Setup 7\ISCC.exe" "windows-client-win7\installer\UsbControl.Client.Win7.iss"
```

生成的安装包位于 `windows-client-win7/artifacts/installer/UsbControl.Client.Win7.Setup-1.0.0-win7-x64.exe`。

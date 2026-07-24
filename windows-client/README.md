# Windows 客户端

以管理员 PowerShell 在 Windows 安装 .NET 8 SDK 后运行：

```powershell
dotnet publish -c Release -r win-x64 --self-contained false
sc.exe create UsbControlClient binPath= "C:\\UsbControl\\UsbControl.Client.exe" start= auto
sc.exe start UsbControlClient
```

在安装前，用一次性注册令牌调用服务端 `POST /api/clients/enroll`，将返回的 `clientId` 和 `apiKey` 写入已受 ACL 保护的 `appsettings.json`。服务必须以 LocalSystem 或具备修改 `USBSTOR` 注册表及卸载卷权限的账户运行。

禁用仅设置 `USBSTOR` 驱动策略；不会禁用通用 USB 控制器，因此不会影响键盘、鼠标等非存储 USB 设备。对于被占用的卷，服务只报告待完成状态，不会强制卸载。

## EXE 安装包

管理员在管理后台注册客户端并下载 `appsettings.json` 后，将该文件放在安装程序旁边并运行安装程序。安装向导也允许手动选择该配置文件。安装程序会：

- 安装自包含的 win-x64 客户端，无需目标电脑预装 .NET；
- 将程序安装到 `C:\Program Files\USB Control Client`；
- 将配置文件 ACL 限制为仅 SYSTEM 和管理员访问；
- 从 `appsettings.json` 自动生成只含复制请求令牌的受限托盘配置，并放入 `C:\ProgramData\USB Control Client`；
- 创建并启动自动启动的 `UsbControlClient` Windows 服务；
- 在每位用户登录时启动任务栏中的 **USB Control** 图标；
- 在卸载前向管理服务器验证一次性授权码，通过后才停止并删除服务。

构建安装包：

```powershell
dotnet publish UsbControl.Client.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=false -o artifacts/win-x64-self-contained
iscc.exe installer/UsbControl.Client.iss
```

静默安装时必须通过 `/CONFIG` 指定后台下载的配置文件：

```powershell
UsbControl.Client.Setup-1.4.1-win-x64.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CONFIG="C:\Install\appsettings.json"
```

## USB 文件复制审批

登录用户在任务栏的 **USB Control** 图标中选择“请求复制到 USB”，选择电脑内的源文件和 USB 目标目录后，服务端会创建待审批请求。管理员或审批员在 Dashboard 的“USB 复制审批”区域核对两条路径后批准或拒绝；只有批准的请求才会由 Windows 服务执行。复制完成、失败和审批动作都会写入 USB 操作日志。

托盘配置由安装程序从 `appsettings.json` 自动生成，不需要人工下载或保管。它不包含服务 API Key，仅能为该客户端提交待审批请求。审批前请核对源路径、目标路径和客户端名称，避免批准非预期复制。

## 受控卸载

管理员需要先在管理后台的客户端列表中点击“卸载授权”，生成与该客户端绑定的一次性授权码。授权码有效期为 10 分钟，验证成功后立即失效。交互卸载时，卸载程序会自动提示输入授权码。

自动化卸载可通过命令行传入授权码：

```powershell
& "C:\Program Files\USB Control Client\unins000.exe" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /UNINSTALLTOKEN="后台生成的一次性授权码"
```

服务器不可访问、授权码过期、已使用或与客户端不匹配时，标准卸载流程会被阻止。此机制可以限制普通用户和常规卸载操作；拥有本机管理员或 SYSTEM 权限的人仍可直接删除服务或文件，Windows 无法对本机最高权限实现绝对防卸载。生产环境还应使用 HTTPS，避免客户端凭据和卸载授权在传输中暴露。

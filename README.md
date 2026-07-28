# USB Control

USB Control 是一套面向 Windows 终端的 USB 大容量存储集中管理系统。管理员可在 Web 管理台注册客户端、下发 USB 存储启停策略、查看策略状态，并通过一次性授权码控制客户端卸载。

## 功能

- Windows 客户端注册及 `appsettings.json` 配置下载；
- USB 大容量存储启用、禁用、只读控制与策略状态上报；
- 客户端托盘一键申请临时 USB 写入，管理员审批后限时开放写入；
- USB 设备拔插、文件写入、策略和审批操作日志；
- 客户端在线状态、合规状态和策略版本展示；
- 基于角色的管理权限（管理员、操作员、审批员）；
- HttpOnly Cookie 登录，刷新页面自动恢复会话；
- 修改密码后使其他旧会话立即失效；
- 与客户端绑定、10 分钟过期且只能使用一次的卸载授权码；
- 自包含的 win-x64 EXE 安装包，目标电脑无需预装 .NET；
- PostgreSQL 持久化、Redis 服务和 Docker Compose 部署。

## 系统组成

| 目录 | 技术 | 用途 |
| --- | --- | --- |
| `server/` | Fastify、TypeScript、PostgreSQL | 身份认证、客户端与策略 API、审计记录 |
| `web/` | React、Vite、Nginx | Web 管理台及 API 反向代理 |
| `windows-client/` | .NET 8 Windows Worker Service | 执行 USBSTOR 策略、上报状态 |
| `windows-client/installer/` | Inno Setup | 构建 EXE 安装程序和受控卸载程序 |
| `windows-client-win7/` | .NET Framework 4.8 Windows Service | 独立维护的 Windows 7 x64 兼容客户端 |

默认 Docker 网络关系：

```text
Browser / Windows Client
          |
          v
      Web :8080  --->  Server :3000  ---> PostgreSQL
                            |
                            +--------> Redis
```

Server 的 3000 端口默认只绑定到宿主机 `127.0.0.1`，外部请求统一经过 Web 容器。

## 快速启动

要求：Docker Engine 及 Docker Compose v2。

```bash
cp .env.example .env
```

编辑 `.env`，至少替换以下值：

```dotenv
POSTGRES_PASSWORD=使用强随机密码
JWT_SECRET=至少32字符的强随机密钥
BOOTSTRAP_ADMIN_PASSWORD=至少8字符的初始管理员密码
CORS_ORIGIN=http://localhost:8080
COOKIE_SECURE=false
```

启动：

```bash
docker compose up -d --build
docker compose ps
```

访问 <http://localhost:8080>，使用用户名 `admin` 和首次启动时配置的 `BOOTSTRAP_ADMIN_PASSWORD` 登录。健康检查地址为 <http://localhost:8080/health>。

> `BOOTSTRAP_ADMIN_PASSWORD` 只用于首次创建管理员。管理员已经存在时，修改 `.env` 不会重置当前密码。

## 数据库备份与迁移

服务端使用 PostgreSQL，支持通过 `pg_dump` 和 `pg_restore` 进行完整备份、恢复和服务器迁移。以下命令在包含 `docker-compose.yml` 的项目目录执行。

导出备份：

```bash
docker compose exec -T postgres \
  pg_dump -U usb_control -d usb_control -Fc > usb-control-$(date +%F).dump
```

在新服务器启动同版本服务后，恢复备份：

```bash
docker compose exec -T postgres \
  pg_restore -U usb_control -d usb_control --clean --if-exists < usb-control-YYYY-MM-DD.dump
```

恢复会替换目标数据库中的现有数据。迁移前应停止管理操作、保留旧服务器和备份文件，并将 `.env` 中的 `JWT_SECRET`、数据库密码等安全配置安全迁移到新服务器。服务器地址变化时，还需要为 Windows 客户端重新生成并部署指向新地址的 `appsettings.json`。

更多备份、升级和恢复细节见 [部署文档](DEPLOYMENT.md#9-备份与恢复)。

## Windows 客户端

1. 以管理员身份登录 Web 管理台。
2. 在“添加客户端”中填写客户端名称、服务端地址和轮询间隔。
3. 生成并下载 `appsettings.json`；API Key 只显示一次。
4. 将配置文件放在 EXE 安装程序旁边，运行安装程序。
5. 安装完成后刷新管理台，确认客户端在线并且策略状态合规。

安装程序会把客户端安装到 `C:\Program Files\USB Control Client`，以 LocalSystem 创建自动启动的 `UsbControlClient` 服务，并限制配置文件 ACL。

构建 EXE 安装包需要 Windows、.NET 8 SDK 和 Inno Setup：

```powershell
dotnet publish windows-client/UsbControl.Client.csproj `
  -c Release -r win-x64 --self-contained true `
  -p:PublishSingleFile=false `
  -o windows-client/artifacts/win-x64-self-contained

& "$env:LOCALAPPDATA\Programs\Inno Setup 7\ISCC.exe" `
  "windows-client\installer\UsbControl.Client.iss"
```

输出文件：

```text
windows-client/artifacts/installer/UsbControl.Client.Setup-1.4.4-win-x64.exe
```

客户端构建、静默安装和受控卸载的更多说明见 [Windows 客户端文档](windows-client/README.md)。

### Windows 7 x64 独立客户端

`windows-client-win7/` 是与当前 .NET 8 客户端完全隔离的兼容版本：服务名为 `UsbControlClientWin7`，安装目录为 `USB Control Client Win7`，不会覆盖现有客户端。目标机器需为 Windows 7 SP1 x64 并预装 .NET Framework 4.8；它通过轮询同步策略，策略或写入审批变更后可能需要重新拔插已挂载的 U 盘。

构建与使用说明见 [Windows 7 客户端文档](windows-client-win7/README.md)。

## 本地开发

要求：Node.js 22、npm 和 .NET 8 SDK。

```bash
npm install
npm run dev:server
npm run dev:web
```

测试与构建：

```bash
npm test
npm run build
dotnet build windows-client/UsbControl.Client.csproj -c Release
```

## 安全说明

- Web 会话存放在 `HttpOnly`、`SameSite=Strict` Cookie 中，前端 JavaScript 无法读取 JWT。
- HTTP 测试环境使用 `COOKIE_SECURE=false`；生产 HTTPS 环境必须设置 `COOKIE_SECURE=true`。
- `CORS_ORIGIN` 必须是管理台的精确来源地址，多个来源用英文逗号分隔。
- 配置文件包含客户端 API Key，不应通过聊天、邮件或公共仓库传递。
- 一次性卸载授权码与客户端绑定、10 分钟过期、验证成功后立即失效。
- 受控卸载能限制普通用户和标准卸载流程，但无法绝对阻止拥有本机管理员或 SYSTEM 权限的人直接删除服务和文件。
- 当前安装包未进行 Authenticode 签名，正式分发前建议使用组织代码签名证书签名。
- Windows 服务不能直接显示用户任务栏图标；安装包会在登录用户会话中启动独立的 **USB Control** 托盘界面。该界面可提交临时 USB 写入申请，服务 API Key 仍受 SYSTEM/管理员 ACL 保护。
- 启用“只读控制”后，管理员或审批员在 Dashboard 批准写入申请才会临时开放 USB 写入；请求、审批和结果都会写入操作日志。

## 部署文档

生产部署、HTTPS、备份恢复、升级和故障排查见 [DEPLOYMENT.md](DEPLOYMENT.md)。

## 使用手册

面向管理员、审批员和客户端用户的日常操作说明见 [用户使用手册](docs/用户使用手册.md)。

## 许可证

当前仓库尚未声明开源许可证。对外分发或开放贡献前，请先添加合适的 `LICENSE` 文件。

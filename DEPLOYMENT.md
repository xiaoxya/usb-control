# USB Control 部署指南

本文档说明如何部署服务端、Web 管理台和 Windows 客户端。示例中的域名、密码和路径都需要按实际环境替换。

## 1. 服务器要求

- Linux x86-64；
- Docker Engine 24 或更高版本；
- Docker Compose v2；
- 至少 2 CPU、2 GB 内存和 10 GB 可用磁盘；
- Windows 客户端可以访问管理台的 80/443 端口；
- 生产环境准备域名和有效 TLS 证书。

只需要临时内网测试时可以直接开放 8080 端口。生产环境应通过 HTTPS 反向代理访问，并限制数据库、Redis 和 Server API 的直接网络暴露。

## 2. 获取代码

```bash
git clone https://github.com/xiaoxya/usb-control.git
cd usb-control
cp .env.example .env
```

## 3. 配置环境变量

推荐使用密码管理器或 OpenSSL 生成随机值：

```bash
openssl rand -base64 36
```

HTTP 内网测试示例：

```dotenv
POSTGRES_PASSWORD=替换为强随机密码
JWT_SECRET=替换为至少32字符的强随机密钥
BOOTSTRAP_ADMIN_PASSWORD=替换为至少12字符的初始管理员密码
CORS_ORIGIN=http://server.example.internal:8080
COOKIE_SECURE=false
```

生产 HTTPS 示例：

```dotenv
POSTGRES_PASSWORD=替换为强随机密码
JWT_SECRET=替换为至少32字符的强随机密钥
BOOTSTRAP_ADMIN_PASSWORD=替换为至少12字符的初始管理员密码
CORS_ORIGIN=https://usb.example.com
COOKIE_SECURE=true
```

注意：

- 不要在值的末尾添加多余空格或斜杠；
- `.env` 已被 Git 忽略，禁止提交到仓库；
- `JWT_SECRET` 变更后，所有现有 Web 登录会话都会失效；
- `BOOTSTRAP_ADMIN_PASSWORD` 只在数据库中不存在 `admin` 用户时生效；
- 多个允许来源可写成 `https://a.example.com,https://b.example.com`。

## 4. 启动服务

```bash
docker compose up -d --build
docker compose ps
```

预期运行四个容器：

- `postgres`：业务数据库；
- `redis`：缓存与后续队列能力；
- `server`：Fastify API；
- `web`：静态管理台和 Nginx API 代理。

验证：

```bash
curl http://127.0.0.1:8080/health
```

预期返回：

```json
{"status":"ok"}
```

查看日志：

```bash
docker compose logs -f --tail=100 server web
```

## 5. 配置生产 HTTPS

可以在宿主机或独立网关部署 Nginx。下面的示例假设 Web 容器发布在宿主机 8080 端口：

```nginx
server {
    listen 80;
    server_name usb.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name usb.example.com;

    ssl_certificate     /etc/letsencrypt/live/usb.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/usb.example.com/privkey.pem;

    client_max_body_size 10m;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }
}
```

确认 `.env` 同时满足：

```dotenv
CORS_ORIGIN=https://usb.example.com
COOKIE_SECURE=true
```

应用配置：

```bash
docker compose up -d --force-recreate server web
```

生产防火墙只应允许可信网络访问 443。Compose 中的 PostgreSQL 和 Redis 没有发布宿主机端口；Server 的 3000 端口只绑定 `127.0.0.1`。

## 6. 初始化与日常管理

首次访问管理台时使用：

- 用户名：`admin`；
- 密码：首次启动时 `.env` 中的 `BOOTSTRAP_ADMIN_PASSWORD`。

登录后应立即在右上角修改密码。修改密码会刷新当前 HttpOnly Cookie，并使其他设备上的旧会话失效。

如果忘记密码，不要直接修改 `.env` 并期望重置；已有管理员不会被 bootstrap 逻辑覆盖。应通过受控的数据库维护流程重置密码，并记录审计和变更审批。

## 7. 部署 Windows 客户端

### 7.1 从管理台生成配置

1. 登录管理台；
2. 输入客户端名称；
3. 服务端地址填写客户端实际可访问的地址，例如 `https://usb.example.com`；
4. 生成客户端配置并下载 `appsettings.json`；
5. 将配置和安装程序复制到目标 Windows 电脑。

### 7.2 图形化安装

以管理员身份运行：

```text
UsbControl.Client.Setup-1.1.0-win-x64.exe
```

安装向导会选择并校验 `appsettings.json`、安装自包含运行时、创建 `UsbControlClient` 服务并启动服务。

验证：

```powershell
Get-Service UsbControlClient
Get-Content "C:\Program Files\USB Control Client\appsettings.json"
```

不要在工单或日志中输出完整 `ApiKey`。

### 7.3 静默安装

```powershell
UsbControl.Client.Setup-1.1.0-win-x64.exe `
  /VERYSILENT /SUPPRESSMSGBOXES /NORESTART `
  /CONFIG="C:\Install\appsettings.json"
```

### 7.4 受控卸载

先在管理台对应客户端行点击“卸载授权”，保存只显示一次的授权码。交互卸载会提示输入授权码。

静默卸载：

```powershell
& "C:\Program Files\USB Control Client\unins000.exe" `
  /VERYSILENT /SUPPRESSMSGBOXES /NORESTART `
  /UNINSTALLTOKEN="一次性授权码"
```

服务器不可访问、授权码错误、过期、已使用或属于其他客户端时，标准卸载流程会终止。客户端必须能访问服务端 `/api/client/uninstall/authorize`。

## 8. 构建 Windows EXE 安装包

在安装 .NET 8 SDK 和 Inno Setup 7 的 Windows 构建机上执行：

```powershell
dotnet publish windows-client/UsbControl.Client.csproj `
  -c Release -r win-x64 --self-contained true `
  -p:PublishSingleFile=false `
  -o windows-client/artifacts/win-x64-self-contained

& "$env:LOCALAPPDATA\Programs\Inno Setup 7\ISCC.exe" `
  "windows-client\installer\UsbControl.Client.iss"
```

构建产物位于 `windows-client/artifacts/installer/`，该目录被 Git 忽略。正式分发前建议执行 Authenticode 签名并公布 SHA256。

## 9. 备份与恢复

### 9.1 PostgreSQL 备份

```bash
docker compose exec -T postgres \
  pg_dump -U usb_control -d usb_control -Fc > usb-control-$(date +%F).dump
```

备份文件应加密并保存到独立存储，不要只保存在同一服务器。

### 9.2 恢复

恢复会覆盖或合并目标数据库内容，执行前先停止写入并确认备份：

```bash
docker compose exec -T postgres \
  pg_restore -U usb_control -d usb_control --clean --if-exists < usb-control.dump
```

Docker 命名卷还包括 `postgres-data`、`redis-data` 和 `file-data`。生产环境应将它们纳入宿主机或存储平台的快照策略。

## 10. 升级与回滚

升级前先备份数据库：

```bash
git fetch origin
git pull --ff-only
docker compose up -d --build
docker compose ps
curl http://127.0.0.1:8080/health
```

数据库结构在 Server 启动时使用兼容的 `CREATE TABLE IF NOT EXISTS` 和 `ALTER TABLE ... IF NOT EXISTS` 更新。仍建议在每次升级前完成数据库备份。

回滚代码时不要删除 Docker 卷。先切换到已验证的 Git 提交，再重新构建容器；如果新版本包含不兼容的数据变更，应使用对应备份恢复。

## 11. 常见问题

### 刷新后要求重新登录

确认浏览器已接受 `usb_control_session` Cookie，并检查：

- HTTP 环境必须是 `COOKIE_SECURE=false`；
- HTTPS 环境必须是 `COOKIE_SECURE=true`；
- `CORS_ORIGIN` 与浏览器地址的协议、域名和端口完全一致；
- 修改 `JWT_SECRET` 会使旧 Cookie 失效。

### 客户端一直离线

```powershell
Get-Service UsbControlClient
Test-NetConnection usb.example.com -Port 443
```

同时检查配置中的 `ServerUrl`、`ClientId`、`ApiKey`，以及服务端日志。

### 无法卸载客户端

- 重新生成卸载授权码，旧码会被作废；
- 确认授权码没有超过 10 分钟；
- 确认目标客户端能够访问服务端；
- 自动化卸载必须传入 `/UNINSTALLTOKEN`。

### 查看容器状态

```bash
docker compose ps
docker compose logs --tail=200 server web postgres redis
docker compose restart server web
```

## 12. 上线检查清单

- [ ] `.env` 中所有占位值均已替换；
- [ ] 使用唯一的强数据库密码和 JWT 密钥；
- [ ] 已启用 HTTPS 和 `COOKIE_SECURE=true`；
- [ ] `CORS_ORIGIN` 只包含可信管理台来源；
- [ ] 防火墙限制管理台访问范围；
- [ ] 管理员首次登录后已修改密码；
- [ ] 已验证数据库备份与恢复；
- [ ] Windows 安装包已签名并记录 SHA256；
- [ ] 已验证客户端安装、策略变更和受控卸载；
- [ ] 已配置容器日志、磁盘和服务健康监控。

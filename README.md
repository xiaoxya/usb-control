# USB Control

用于集中管理 Windows 客户端的 USB 大容量存储访问及受控文件传输。

## 快速启动

1. `cp .env.example .env` 并替换所有值。
2. 运行 `docker compose up --build`。
3. 访问 `http://localhost:8080`，使用 `admin` 和 `BOOTSTRAP_ADMIN_PASSWORD` 登录。

服务端 API 在 `http://localhost:3000`。Windows 客户端源码位于 `windows-client/`，需在装有 .NET 8 SDK 的 Windows 管理员终端中发布并以服务身份安装。

> 首版只面向受信任内网。生产部署必须通过反向代理启用 HTTPS，并使用强随机密钥和受限网络访问策略。

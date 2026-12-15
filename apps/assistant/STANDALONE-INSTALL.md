# PC 端独立安装、首次启动与升级说明（`apps/assistant`）

## 1. 两种构建形态与边界
- **隔离预览版（`private-preview`）**：由 `Build-PrivatePreview.ps1` 构建，固定标识 `core.zerox.hermes.assistant.dev`，仅允许连接本机 `127.0.0.1:18800` / `localhost:18800` 或私有局域网隔离测试 Hub，禁止连接生产 Hub。
- **独立安装版（`standalone`）**：在 `apps/assistant` 运行 `pnpm build` 后执行 `pnpm tauri:build`，通过 Tauri 2 产出 Windows NSIS/MSI 安装包（`bundle.active = true`），应用标识 `core.zerox.hermes.assistant`，正式版强制仅允许 HTTPS Hub 地址。

## 2. 首次启动路径
1. 启动后通过 `get_standalone_readiness` 检查当前版本、Hub 登录状态与本机 Hermes 运行时是否存在。
2. **云端优先可用**：即使电脑未安装本机 Hermes / Python，也可直接填写 HTTPS Hub 地址与本人 Bearer Token，经 `/healthz` + `/identity/me` 校验后立即收发消息、查看跨端收藏与每日清单。
3. **本机工作台按需启用**：安装本机 Hermes 后在设置中指定 `HERMES_HOME` 与 `hermes.exe` 启动器，即可启用本机网关、项目笔记、工作动态与 Bot 档案核验。

## 3. 升级与数据保留
- 用户配置存放在 Tauri `app_data_dir`（`hub-connection.json`、`gateway-config.json`），私人每日清单与项目笔记存放在 `HERMES_HOME`，覆盖安装或升级不删除用户数据目录。
- 后续发布正式版时接入 Tauri 2 签名更新清单（SHA-256 + 公钥验签），并将 `hub-connection.json` 中的 Bearer Token 迁移至 Windows 凭据管理器 / DPAPI。

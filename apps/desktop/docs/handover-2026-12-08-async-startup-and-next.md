# Hermes 项目接手交接文档（给 Gemini）

> 交接时间：2026-12-08 01:42  
> 仓库路径：`F:\hermes\hermes-agent`（运行数据目录：`F:\hermes`）  
> 当前分支：`dev-zerox`（HEAD：`b16582350f fix(desktop): raise Windows probe timeout and log early single-instance exits`）  
> 前序交接参考：`apps/desktop/docs/handover-2026-12-05-frontend-landing.md`

---

## 1. 一句话现状

- **UI 架构（Plan A + Horizons）** 已合入 `dev-zerox`（`c9f33b61c3`、`7617d6faa1`）。
- **本轮已完成两项启动异步化改造**（当前在工作区未提交，已通过单测与 `tsc`）：
  1. 桌面端拉起本地网关时，飞书等外部 IM 平台首连已改为后台异步，不再阻塞网关 `ready`（实测消除 30 秒阻塞，网关内部 **3.3 秒**即进入 `running`）。
  2. `resolveSourceInstallationBackend` 验活改用 `hermes --version --no-update-check`，移除了同步联网更新检查。
- **当前待接手解决的三大现实问题**：
  1. **启动二次探活仍慢 & WS 票据超时**：实测日志中仍出现 `Installed launcher version probe completed in 66841ms`，以及 `TimeoutError: Timed out minting the gateway WebSocket URL`。
  2. **本地 / 云端双端切换“半接通”**：主进程租约状态机与单测完备，但渲染器尚未真正接入 `sendChat()` 路由分流与 `DualEndReadOnlyBanner` 只读横幅。
  3. **工作区未提交改动**：13 个已修改文件待 review/提交，另有 2 个 Codex 沙盒留下的临时目录待清理。

---

## 2. 仓库与工作区状态

```text
分支：dev-zerox（HEAD: b16582350f）
已修改文件（13 个，尚未 commit）：
  M apps/desktop/electron/backend-probes.ts
  M apps/desktop/electron/backend-spawn-env.test.ts
  M apps/desktop/electron/backend-spawn-env.ts
  M apps/desktop/electron/source-backend.test.ts
  M apps/desktop/electron/source-backend.ts
  M gateway/run_adapters.py
  M gateway/run_shutdown.py
  M gateway/run_startup.py
  M hermes_cli/_parser.py
  M hermes_cli/_startup_fast.py
  M hermes_cli/main.py
  M tests/gateway/test_startup_connect_parallel.py
  M tests/hermes_cli/test_startup_fast_guards.py

未跟踪临时目录（Codex 沙盒运行 Node 产生，确认无用后可删除）：
  ?? _mz3-UVxRI8CYfI4BhZk3/
  ?? node-compile-cache/
```

> 注意：仓库按户主约定只保留 `origin`（`zerox-core`），**不要擅自加回 `upstream` 远端**。

---

## 3. 本轮已完成的工作与验证基线

### 3.1 网关异步首连（`GATEWAY_ASYNC_PLATFORM_CONNECT=1`）
- `apps/desktop/electron/backend-spawn-env.ts`：桌面端拉起本地网关默认注入 `GATEWAY_ASYNC_PLATFORM_CONNECT=1`。
- `gateway/run_startup.py`、`gateway/run_adapters.py`、`gateway/run_shutdown.py`：主配置外部 IM（如飞书 WebSocket）首连移至后台任务，平台状态正常流转 `connecting -> connected / retrying / fatal`，退出时取消未完成任务；普通 CLI 与 systemd 行为不变。
- 实测 `F:\hermes\logs\gateway.log`（`01:40:51` 启动）：
  - `01:40:51,702` Starting Hermes Gateway...
  - `01:40:54,900` Turn machinery warmed in 3.0s
  - `01:40:55,007` Press Ctrl+C to stop（**3.3 秒即 ready**）
  - `01:40:55,017` Connecting to feishu...（**后台异步连接，0 秒阻塞**）
  - `01:40:58,566` 桌面端收到 `Hermes gateway is ready`

### 3.2 启动器验活去除被动更新检查
- `apps/desktop/electron/source-backend.ts`、`backend-probes.ts`：改用 `--version --no-update-check`（旧版返回 exit 2 时自动回退 `--version`），并记录耗时日志 `Installed launcher version probe completed in …ms`。
- `hermes_cli/_startup_fast.py`、`hermes_cli/_parser.py`、`hermes_cli/main.py`：支持 `--no-update-check`。

### 3.3 实测验证结果
- **Python 网关 pytest**（`scripts/run_tests.sh` 跑 8 个网关测试文件）：**159 passed / 3 skipped**，`ruff check` 通过。
- **TypeScript 类型检查**：`pnpm exec tsc -p . --noEmit` 与 `pnpm exec tsc -p tsconfig.electron.json --noEmit` 均为 0 错误。
- **桌面端 Vitest 回归**（10 个文件）：**82 passed / 9 skipped（共 91 项）**，涵盖 `backend-resolution`、`backend-spawn-env`、`local-gateway`、`local-gateway-deadline`、`dual-end-switch`、`dual-end-switch-ipc` 及 `src/app/hermes-layout/`。

---

## 4. 新发现的待解决问题（接手后优先处理）

### 问题 A：冷启动二次探活仍耗时 10.9s ~ 66.8s & WS 票据超时
实测 `F:\hermes\logs\desktop.log`（`01:40` ~ `01:42`）暴露两个问题：
1. `01:40:14` 首次 `Installed launcher version probe completed in 10898ms`（约 10.9s）；紧接着 `01:42:05` 再次触发时竟然耗时 **66841ms（66.8 秒）**。
   - 根因：Windows 上通过 launcher（shim / Python 冷导入）重复跑 `--version` 子进程依然昂贵，且目前没有对已验证的 launcher 结果做短周期/指纹缓存 + 后台验活。
2. `01:41:18,641 [renderer error:main] Hermes couldn't start: TimeoutError: Timed out minting the gateway WebSocket URL`（`src/lib/with-timeout.ts:59`）。
   - 需排查 `TicketBridge`（`apps/desktop/electron/local-gateway-python.ts`）或 `getGatewayWsUrl` 在网关刚启动/二次探测并发时的超时原因。

### 问题 B：本地 / 云端双端切换（`dual-end`）接线断点
已完成全仓排查，**底层状态机（§2）完备，但端到端未完全打通**：
1. **静默吞错**：`apps/desktop/src/app/hermes-layout/workspace-mount.tsx` 中 `handleSwitchEndpoint` 写了 `void action().catch(() => undefined)`，未配置 Hub 或租约失败时 UI 不报错且本地 `$endpoint` 已被改写。
2. **发送路径未分流**：`apps/desktop/src/api/dual-end.ts` 导出的 `sendChat()` 在渲染器业务代码中**未被任何聊天发送组件调用**，切到云端后发消息仍走本地链路。
3. **只读横幅未挂载**：`apps/desktop/src/components/dual-end-switch.tsx` 中的 `DualEndReadOnlyBanner` 尚未挂到对话区顶部。
4. **Hub 配置前置**：当前本地无 Hub 配置，启动日志输出 `[dual-end] failed to start: Hub is not configured: set the Hub base URL and owner token first (hub-config)`；且据 `apps/desktop/docs/dual-end-switching.md`，Hub 侧 `/chat` 需放行 `desktop` 渠道并部署 `/api/lease`。

---

## 5. 环境与技术选型备注

- **已就绪工具链**：Node 26.12.1、pnpm 12.15.0、Electron 44.10.2、Rust `rustc 1.95.0` / `cargo 1.95.0`。
- **关于 Tauri（Rust 外壳 + Web UI）**：户主对后续迁往 Tauri 有明确兴趣，但本轮已拍板**暂缓迁移**——先把当前桌面端启动速度和核心功能验证跑通，后续再评估以 `src-tauri/` 渐进式双壳并行（复用 `apps/desktop/src/` 前端）。
- **打包版 vs 开发版**：`F:\hermes\hermes-agent\apps\desktop\release\win-unpacked\Hermes.exe` 是旧打包产物（`app.asar`），不会包含工作区改动；验证改动请用开发版，且启动开发版前**必须先退出 `Hermes.exe`**，否则会被单实例锁直接退出。

### 开发版启动命令（必须在用户交互桌面终端执行，勿从无界面后台 daemon 拉起）
```powershell
# 前提：确认 Vite 已在 127.0.0.1:5174 运行（若未运行，先执行 pnpm exec vite --host 127.0.0.1 --port 5174）
cd F:\hermes\hermes-agent\apps\desktop
Remove-Item Env:\ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$env:HERMES_DESKTOP_DEV_SERVER="http://127.0.0.1:5174"
$env:XCURSOR_SIZE="24"
.\node_modules\electron\dist\electron.exe .
```

---

## 6. 建议接手顺序

1. **清理与提交本轮改动**：确认 `_mz3-UVxRI8CYfI4BhZk3/` 和 `node-compile-cache/` 可删除后清理，将本轮 13 个文件的异步启动优化测试确认并提交。
2. **根治 66.8s 探活与 `Timed out minting the gateway WebSocket URL`**：对 `resolveSourceInstallationBackend` 引入带文件指纹/mtime 的短缓存（或后台验活），并排查 `TicketBridge` / `getGatewayWsUrl` 超时。
3. **验证开发版 UI & 打通双端切换**：用开发模式实机检查 Plan A + Horizons 界面，然后按需补齐 `sendChat()` 路由分流、`DualEndReadOnlyBanner` 挂载及切换失败提示。

# Hermes 配置同步 Phase 2 — 桌面端接入

> 这里的 Hub 是 Johnson 的 Hermes Hub 服务器（FastAPI，`/api/config`），
> 不是 Skills Hub，也不是 Nous 托管站点。桌面只和 Hub 说话，Hub 是唯一权威。

## 状态

Phase 2 桌面线：Hub 客户端、SSE、缓存/水印、双写/双读、渠道覆盖已实现，
走 `codex/hermes-config-sync-phase2` 分支。**上线前必须先做下面两件 Hub 侧的事，
否则桌面连不上（会明确报未配置 / 401 / 403，不会静默失败）：**

1. **给桌面一个 owner token**：Hub 的 `HUB_TOKENS` 里现在只有
   `dev-android-token` / `dev-web-token` / `dev-feishu-internal` /
   `dev-diary-events` / `dev-hermes-token`，**没有 desktop token**。
   在生产 Hub 的 `HUB_TOKENS` 里加一条
   `{"channel": "desktop", "channel_user": "zhuxice"}` 的 token，
   并把该 token 交给桌面用户在设置里粘贴一次（只粘贴一次，见下）。
2. **登记 desktop 户主身份**：Hub 的 `identity_registry` 里需要有一行
   `identity_id = desktop:zhuxice`、`role = owner`，否则 `/api/config`
   一律 403（Phase 1 的户主闸门）。`OWNER_PROFILE.bindings` 也建议补上
   `{channel: desktop, platform_user_id: zhuxice}`。

桌面不知道生产 Hub 的公网地址（服务器是 `/home/ubuntu/hub`、端口 8800，
但公网入口地址不在任何仓库配置里），所以**地址也是设置里填的**，
默认未配置、服务停用，不影响启动。

## 用户操作（设置里，一次性）

1. 填 Hub 地址（如 `https://hub.example.com`）和上面第 1 步的 owner token；
2. 桌面把 token 经 `safeStorage` 加密存到 userData 下的
   `hub-config-token.json`（0600），渲染器、localStorage、日志里都见不到它；
3. 启动即全量拉取，之后 SSE 在线收推；改配置自动推 Hub。

设置入口对应 IPC：`hermes:hub-config:set-connection` /
`hermes:hub-config:clear-connection`，渲染器 API 在
`src/api/hub-config.ts`（`setHubConnection` / `clearHubConnection`）。

## 同步什么

Hub 键 → gateway 落点见 `src/api/hub-config.ts` 的 `HUB_TO_GATEWAY_MAPPING`
（代码即表，单测锁定）。摘要：

| Hub 键 | gateway 落点 | 覆盖 |
| --- | --- | --- |
| `model.provider` / `model.name` | `POST /api/model/set`（成对写） | 允许 |
| `model.fallback` / `model.endpoint_id` | `PUT /api/config`（gateway 记录） | 允许 |
| `endpoint.base_url` / `endpoint.timeout` | 自定义端点或 gateway 配置记录 | 允许 |
| `generation.temperature` / `max_tokens` / `top_p` | gateway 配置记录 | 允许 |
| `tools.<tool_id>.enabled` | gateway 配置记录 | 允许 |
| `skills.enabled` | `PUT /api/skills/toggle`（逐项） | 允许 |
| `persona.name` / `persona.prompt` / `system_prompt` | gateway 配置记录 | 原则上不覆盖 |
| `memory.enabled` / `memory.cross_channel` | gateway 配置记录 | 全局独占，不覆盖 |
| `runtime.default_mode` | gateway 配置记录 | 允许 |
| `secret.<provider>.api_key` | 只走 Hub `/api/config/secrets` 加密通道 | 不覆盖、不走 gateway `/api/env` |

**明确不同步**：`desktop.*`、`terminal.cwd`、`hermes.desktop.*` 本机 UI 键、
gateway 连接配置与各类授权、会话内容与记忆正文、当次会话临时状态。

## 双写 / 双读（本轮不切断旧路径）

- 写：先写 Hub，再写 gateway 旧接口；Hub 成功、gateway 失败时如实返回
  两边结果，不谎报已同步。模型走 `setHubModelDual`（默认全局）。
- 读：Hub 生效值优先，某键查不到再回退 gateway 旧读
  （`readHubConfigValueDual`）。
- 冲突：写前先增量拉取对齐对应行（全局行/覆盖行）的版本号；真并发时 Hub
  返回 409，桌面不静默覆盖，由界面提示二选一。§4 的助手侧栏实现了该二选一
  （`docs/assistant-sidebar.md`，`parseHubConfigConflict` + IPC 的
  `HUB_CONFIG_CONFLICT:` 序列化）；离线队列与历史回滚见“未做 / 后续”。

## 模块

| 文件 | 职责 |
| --- | --- |
| `electron/hub-config-sync.ts` | Hub REST 客户端、SSE 解析、缓存/水印、重连服务（不 import electron，可单测） |
| `electron/hub-config-token-store.ts` | owner token 的 safeStorage 加密落盘（native-token-store 同款注入模式） |
| `electron/hub-config-sync-ipc.ts` | `hermes:hub-config:*` 注册 + 向全部窗口广播 `hermes:hub-config:changed` |
| `electron/entry.ts` | 接线点（bundle 真正入口；main.ts 约 690KB 且 MCP 无 patch 接口，后续可把接线原样搬进 main.ts） |
| `electron/preload.ts` | `window.hermesDesktop.hubConfigSync` 桥 |
| `src/api/hub-config.ts` | 渲染器 API、映射表、双写/双读、SSE 落 gateway |

缓存文件（userData 下，0600）：`hub-config-cache.json`（生效快照 + `since`
水印 + `lastHistoryId`，绝不含 `secret.*`）、`hub-config-token.json`（加密
blob）、`hub-config.json`（Hub 地址）。

## 测试

```bash
# 桌面目录下（需按仓库 CONTRIBUTING 先装依赖；沙盒里不跑，见 PR 说明）
pnpm vitest run electron/hub-config-sync.test.ts electron/hub-config-token-store.test.ts \
  electron/hub-config-sync-ipc.test.ts electron/preload-hub-config-sync.test.ts
pnpm vitest run --project ui src/api/hub-config.test.ts
pnpm typecheck && pnpm lint
```

覆盖：字段校验、409 冲突、SSE 解析与重连补齐、水印推进、缓存去密钥、
token 加密落盘与拒写、IPC 通道与状态不泄 token、映射表完整性与双写/双读。

## 未做 / 后续

- ~~设置页 UI（填地址/token、同步状态、“仅本端”标记与“恢复全局”按钮）~~
  已做（§5，`codex/hermes-config-sync-leftovers`）：设置页
  `advanced/desktop` 子页挂 `HubConfigSyncSettings`
 （`src/app/settings/hub-config-sync-settings.tsx`），用已有的
  `setHubConnection` / `getStatus` / `putOverride` / `deleteOverride`；
  token 仍只在主进程经 safeStorage 落盘，渲染器不保存。
- ~~409 冲突的界面二选一提示、离线待同步队列、历史回滚~~ 已做（§5，同分支）：
  409 横幅文案与网页 `ConfigSettings.tsx` 完全一致（“用我的覆盖”再写一次，
  主进程写前拉增量以服务端版本为 base；“放弃我的修改”重拉全量）；
  离线队列在主进程（`electron/hub-config-pending-queue.ts`，userData 下
  `hub-config-pending.json`），409 不进队、只有网络异常进队、按
  task_id（范围:键）去重，与双端切换的执行写队列分开；
  历史查看 + 回滚在同一设置页（`GET /api/config/history`，回滚是把旧值
  再写一次，走正常 409 流程；历史本身不可删）。
- `src/global.d.ts` 的 `hubConfigSync` 完整类型声明：仍未做。本轮继续用
  `src/api/hub-config.ts` 里的局部窄类型 `HubConfigBridge` 承接（新增的
  getHistory / getPendingWrites / replayPendingWrites / clearPendingWrite
  也只补在窄类型里），`global.d.ts`（85KB）与 `electron/main.ts`（约
  690KB）都未动——后续单独小 PR 补类型。
- 接线从 `entry.ts` 搬进 `main.ts`（见上表）：等有 patch 手段或本地开发时做。
- i18n：新设置页文案暂用中文硬编码，未进多语言目录（桌面 i18n 有完整性
  测试，新增键需全语言补齐，留待后续单独处理）。
- 部署验证（不在沙盒做，见 zerox-core/zeroxcore-archive 的
  `docs/hermes-config-sync-leftovers.md`）：桌面 owner token、identity 登记、
  Hub 部署、飞书桥接验证、Android 真机验证。

# Hermes 云/本地双端切换 §2 — 桌面端接入

> 这里的 Hub 是 Johnson 的 Hermes Hub 服务器（FastAPI，`/api/lease` 租约服务
> + `/api/config` 配置同步），不是 Skills Hub，也不是 Nous 托管站点。
> 桌面只和 Hub 说话，Hub 是唯一权威；本地缓存/队列只用于离线可用。

## 状态

§2 桌面线：租约状态机、心跳续租、过期处理、顶栏开关与只读横幅、
执行路由（本地/云端/离线队列）、持久化离线队列已实现，走
`codex/hermes-dual-end-switching` 分支。**上线前必须先做 Hub 侧的
两件事，否则桌面连不上租约（会明确报未配置 / 401 / 403，不会静默失败）：**

1. **Hub 部署 §2 代码**：`zeroxcore-archive` 的 `codex/hermes-dual-end-switching`
   分支（`hub/lease.py` + `hub/db.py` 的 `session_leases` 表 +
   `main.py` 挂载行）合进 main 并部署，否则 `/api/lease` 不存在。
2. **每台桌面一个身份**：Hub 的 `HUB_TOKENS` 里给每台桌面各加一条
   `{"channel": "desktop", "channel_user": "<设备标识>"}` 的 token，
   并在 `identity_registry` 里各登记一行
   `identity_id = desktop:<设备标识>`、`role = owner`（复用
   `/identity/challenge` + `/identity/verify` 一次性验证码绑定），
   否则 `/api/lease` 一律 403。**不要沿用 Phase 2 的单一
   `desktop:zhuxice` token 跑两台桌面**：租约的设备标识从已鉴权身份派生，
   共享身份的两台桌面会被视为同一持有者，无法互斥（见 hub/lease.py 的
   `device_id_for` 注释）。

桌面不知道生产 Hub 的公网地址，地址与 token 沿用 Phase 2 的设置
（`hub-config.json` + `hub-config-token.json`，safeStorage 加密），
本模块不另存一份。

## 5 个前置决定（用户未定，按建议默认值实现，等他确认）

| # | 决定 | 默认值（本轮实现） |
| --- | --- | --- |
| 1 | 设备标识 | 机器 UUID 的本机等价实现：首次启动生成并持久化在 userData `dual-end-device.json` 的 install UUID；`device_name` 可配置（展示用，不参与租约身份）。若坚持 OS 机器 UUID，需引 `node-machine-id`，改 `resolveDeviceId` 一行。 |
| 2 | 租约时长/心跳 | 租约 60 秒、心跳 15 秒（Hub 返回 `ttl_seconds` / `heartbeat_seconds` 为准）。 |
| 3 | 切换时进行中任务 | 暂停后由新持有端接续——诚实边界：已发到 Hub 的 turn 在 Hub 侧后台跑完落库，新持有端从 Hub 历史直接看到回复；还没发出的进行中任务暂停后进**本机**离线队列（`task_id` 去重），只在本机恢复持有后重放，**不跨设备接续**（Hub 没有待办任务表，真跨设备接续需另立决定）。 |
| 4 | 切换范围 | 按会话切：只有 `thread_id='main'` 走切换；本地项目会话永远本地，不经过状态机。 |
| 5 | 桌面首次打开默认端 | 跟随已同步的 `runtime.default_mode`（从 hub-config 缓存读，只在 `start()` 读一次；未同步过默认 local）。切换本身**不写** `default_mode`，它是全局键，改它会同步到其他端。 |

## 行为

- **顶栏开关**（`src/components/dual-end-switch.tsx` 的 `DualEndSwitch`）：
  本地 / 云端两段切换 + 状态点（云端持有绿、只读琥珀、离线灰）+ 待发数。
  挂载点：顶栏双端开关处（与模型选择器同一行）。本轮交付组件与状态机
  接线，挂载进顶栏需本地确认顶栏所在文件后加一行引入（见“未做 / 后续”）。
- **只读横幅**（同文件的 `DualEndReadOnlyBanner`）：main 会话只读时出现在
  聊天区顶部，带“请求交接”入口；持有端收到交接请求时显示“另一端请求
  交接”，带“交接”与“忽略”；断网时横幅说明“新消息进离线队列”。
- **执行路由**（`hermes:dual-end:send-chat`，主进程裁决）：
  项目 thread 或本地端 → `{ target: 'local', handled: false }`，渲染器继续
  走既有本地 harness 路径；云端持有 → 主进程直接 POST Hub `/chat`
  （`client_msg_id = task_id`）；云端未持有/断网/发送失败 → 进离线队列，
  恢复持有后 `replay-queue` 按入队顺序重放。
- **离线队列**（`electron/dual-end-queue.ts`，主进程，userData
  `dual-end-queue.json`，0600）：按 `task_id` 去重；409/403/断网时停住
  不丢；`base_revision` 随条目保存（`/chat` 接入租约守卫后才有意义，
  当前不随请求发出）。绝不放渲染器/localStorage。
- **状态码**：401 未带/无效 token；403 非户主或非持有者；
  409 租约冲突（他人持有/已过期/版本冲突）；404 租约不存在。

## 模块

| 文件 | 职责 |
| --- | --- |
| `electron/dual-end-switch.ts` | 租约客户端（`/api/lease`）、状态机、心跳续租、过期处理、设备标识解析（不 import electron，可单测） |
| `electron/dual-end-queue.ts` | 持久化离线队列：`task_id` 去重、FIFO 重放、409/403/离线停住不丢 |
| `electron/dual-end-switch-ipc.ts` | `hermes:dual-end:*` 注册 + 向全部窗口广播 `hermes:dual-end:changed`；复用 hub-config 的 token store 与缓存 |
| `electron/entry.ts` | 接线点（bundle 真正入口；main.ts 约 690KB 且 MCP 无 patch 接口，后续可把接线原样搬进 main.ts） |
| `electron/preload.ts` | `window.hermesDesktop.dualEnd` 桥 |
| `src/api/dual-end.ts` | 渲染器 API、纯决策函数 `resolveSendTarget`（只用于界面展示，主进程才是最终裁决） |
| `src/components/dual-end-switch.tsx` | 顶栏开关 + 只读横幅（纯展示组件，props 驱动） |

缓存/状态文件（userData 下，0600）：`dual-end-device.json`（设备标识 +
展示名）、`dual-end-queue.json`（离线队列）。Hub 地址与 token 复用
Phase 2 的 `hub-config.json` / `hub-config-token.json`。

## 测试

```bash
# 桌面目录下（需按仓库 CONTRIBUTING 先装依赖；沙盒里只跑了转译与
# Node 侧逻辑复核，见 PR 说明）
pnpm vitest run --project electron electron/dual-end-switch.test.ts electron/dual-end-queue.test.ts electron/dual-end-switch-ipc.test.ts electron/preload-dual-end.test.ts
pnpm vitest run --project ui src/api/dual-end.test.ts src/components/dual-end-switch.test.tsx
pnpm typecheck && pnpm lint
```

覆盖：设备标识生成与改名不换 id、默认端跟随、409 只读非错误、
心跳续租版本递增、过期重取、切本地释放租约、请求/接受/忽略交接、
断网只读、进行中任务暂停入队去重、队列 FIFO/去重/409-403-离线停住不丢、
损坏队列文件当空队、IPC 未配置报错、执行路由三路分流、重放 403 保留条目、
preload 通道映射、渲染器路由决策、顶栏与横幅渲染及回调。

## 未做 / 后续（D 联调与跟进项，留待本地）

- **顶栏挂载**：`DualEndSwitch` 已挂进顶栏（收尾，2026-12-04）——新
  `src/components/dual-end-titlebar.tsx`（状态接 `src/api/dual-end.ts`，
  无桥时显示“双端状态未知”不崩）+ `src/main.tsx` 调
  `registerDualEndTitlebar()`（`titleBar.center`，沿用 §1 已验证的
  registry 模式）。顶栏文件已核对：`app/shell/titlebar-controls.tsx`
  渲染 `<Slot area="titleBar.center" />`，该文件本身无需改动。
  `DualEndReadOnlyBanner` 仍未挂（要进 `app/chat/index.tsx` 的
  ChatView 顶部，不是顶栏一行接线，留待后续）。另注意：§1 的
  `EndpointSwitch` 与本开关同槽位，两分支合流时应由本开关取代，
  不要并存两个双端开关。
- **Hub `/chat` 接入 desktop**：`/chat` 目前 `require_channel` 只放行
  android/web，桌面 POST 会收 403（本轮如实返回，不谎报已发送；队列条目
  保留待重放）。跟进：Hub 把 desktop 纳入 `/chat` 渠道，并在写路径调
  `lease.require_lease_for_write`（守卫已就绪，见 hub/lease.py）。
  在此之前，真机联调的云端发送路径跑不通——这是 D 联调的第一阻塞点。
- **真机/生产 Hub 联调**：部署 §2 Hub 代码 → 两台设备各绑
  `desktop:<设备标识>` → A 持 main 发消息、B 只读横幅 → B 请求交接、
  A 交接 → B 接管发消息 → 断网发消息进队、恢复后重放 → 切本地释放租约。
- **`src/global.d.ts` 的 `dualEnd` 完整类型声明**：本轮用局部窄类型承接
  （与 Phase 2 的 `hubConfigSync` 同款做法），后续单独小 PR 补。
- **接线从 `entry.ts` 搬进 `main.ts`**：等有 patch 手段或本地开发时做。
- **进行中任务真跨设备接续**：需 Hub 增加待办任务表（决定 3 的后续决定），
  本轮只做到本机队列恢复 + Hub 侧 turn 落库后新持有端从历史接续。
- **设备标识改 OS 机器 UUID**：若用户确认要 OS 级 UUID，引
  `node-machine-id` 并改 `resolveDeviceId` 一行（决定 1 的后续决定）。
```

## 测试

```bash
# 桌面目录下（需按仓库 CONTRIBUTING 先装依赖；沙盒里只跑了转译与
# Node 侧逻辑复核，见 PR 说明）
pnpm vitest run --project electron electron/dual-end-switch.test.ts electron/dual-end-queue.test.ts electron/dual-end-switch-ipc.test.ts electron/preload-dual-end.test.ts
pnpm vitest run --project ui src/api/dual-end.test.ts src/components/dual-end-switch.test.tsx
pnpm typecheck && pnpm lint
```

覆盖：设备标识生成与改名不换 id、默认端跟随、409 只读非错误、
心跳续租版本递增、过期重取、切本地释放租约、请求/接受/忽略交接、
断网只读、进行中任务暂停入队去重、队列 FIFO/去重/409-403-离线停住不丢、
损坏队列文件当空队、IPC 未配置报错、执行路由三路分流、重放 403 保留条目、
preload 通道映射、渲染器路由决策、顶栏与横幅渲染及回调。

## 未做 / 后续（D 联调与跟进项，留待本地）

- **顶栏挂载**：`DualEndSwitch` 已挂进顶栏（收尾，2026-12-04）——新
  `src/components/dual-end-titlebar.tsx`（状态接 `src/api/dual-end.ts`，
  无桥时显示“双端状态未知”不崩）+ `src/main.tsx` 调
  `registerDualEndTitlebar()`（`titleBar.center`，沿用 §1 已验证的
  registry 模式）。顶栏文件已核对：`app/shell/titlebar-controls.tsx`
  渲染 `<Slot area="titleBar.center" />`，该文件本身无需改动。
  `DualEndReadOnlyBanner` 仍未挂（要进 `app/chat/index.tsx` 的
  ChatView 顶部，不是顶栏一行接线，留待后续）。另注意：§1 的
  `EndpointSwitch` 与本开关同槽位，两分支合流时应由本开关取代，
  不要并存两个双端开关。
- **Hub `/chat` 接入 desktop**：`/chat` 目前 `require_channel` 只放行
  android/web，桌面 POST 会收 403（本轮如实返回，不谎报已发送；队列条目
  保留待重放）。跟进：Hub 把 desktop 纳入 `/chat` 渠道，并在写路径调
  `lease.require_lease_for_write`（守卫已就绪，见 hub/lease.py）。
  在此之前，真机联调的云端发送路径跑不通——这是 D 联调的第一阻塞点。
- **真机/生产 Hub 联调**：部署 §2 Hub 代码 → 两台设备各绑
  `desktop:<设备标识>` → A 持 main 发消息、B 只读横幅 → B 请求交接、
  A 交接 → B 接管发消息 → 断网发消息进队、恢复后重放 → 切本地释放租约。
- **`src/global.d.ts` 的 `dualEnd` 完整类型声明**：本轮用局部窄类型承接
  （与 Phase 2 的 `hubConfigSync` 同款做法），后续单独提一个小 PR 补。
- **接线从 `entry.ts` 搬进 `main.ts`**：等有 patch 手段或本地开发时做。
- **进行中任务真跨设备接续**：需 Hub 增加待办任务表（决定 3 的后续决定），
  本轮只做到本机队列恢复 + Hub 侧 turn 落库后新持有端从历史接续。
- **设备标识改 OS 机器 UUID**：若用户确认要 OS 级 UUID，引
  `node-machine-id` 并改 `resolveDeviceId` 一行（决定 1 的后续决定）。

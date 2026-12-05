# 助手侧栏 — Muse 式个人助理界面（§4）

> 右侧栏“助手”模式的 React 实现：原型（`docs/frontend-design-prototype/index.html`
> 的 `#inspector.persona-on`）落到主界面，与“工作台”（文件树）二选一。
> 人设卡、记忆卡、连接状态、Token 用量摘要四张卡齐全；改人设走配置同步，
> 409 有二选一。

## 入口

右侧栏顶部的模式切换（`src/app/right-sidebar/index.tsx` 的 `RightSidebarPane`）：

- **助手**（默认）：`src/app/right-sidebar/assistant.tsx` 的 `AssistantSidebar`。
- **工作台**：原来的文件树（`FilesystemTab`），行为不变。

模式存在本机 `localStorage`（`hermes.desktop.rightSidebarMode`，见
`src/app/right-sidebar/store.ts` 的 `$rightSidebarMode`），是纯本机界面偏好，
不进 Hub 配置同步（`HUB_NOT_SYNCED` 里的 `hermes.desktop.*` 一类）。

## 四张卡与数据源

| 卡 | 内容 | 数据源 |
| --- | --- | --- |
| 人设卡 | 当前人设名 + 一句话摘要；点开改名与提示词 | Hub 生效配置 `persona.name` / `persona.prompt` / `system_prompt`（`src/api/assistant.ts` 的 `getAssistantPersona`）；Hub 优先，缺失回退 gateway（键名按映射表换算：`display.personality` / `agent.personalities` / `system_prompt`，因为 gateway 记录里没有 `persona.*` 键）；整体 `source` 以 `persona.name` 的来源为准（人名是身份标识键），即使 `prompt` / `system_prompt` 来自 Hub，只要 name 来自 gateway，整体仍为 gateway |
| 记忆卡 | 最近记忆条目（来源端 + 时间），点开看详情；只读 | §3 的 Hub 记忆检索共用接口（`AssistantMemoryDeps.recent`，默认读 preload 的 `hubMemory` 桥）；记忆的编辑与删除不做 |
| 连接状态卡 | 头像、端点（本地/云端）、持有/只读、Hub 配置与同步时间 | 端点取 Hub 生效的 `runtime.default_mode`；持有/只读是当前会话在本桌面的写状态（`isStoredTranscriptReadOnly` 的结论），不是 §2 的 Hub 租约 |
| Token 用量卡 | 当前会话用量摘要（总量、输入/输出、调用、花费）；详情展开上下文占用与每日热力图 | 当前会话用量取聚焦会话 `ClientSessionState.usage`（状态栏同款来源）；每日用量复用 §1.2.6 热力图的数据形状（`TokenUsageSummary.days`，53×7） |

## 改人设与 409 二选一

1. 编辑框改名 / 提示词，保存只写全局（人设 `overridable: false`，不允许
   desktop 覆盖），先写 `persona.name` 再写 `persona.prompt`，没变的键不写
   （`saveAssistantPersona`）。
2. 写时主进程先增量拉取对齐版本号再带 `base_version` 写
   （`electron/hub-config-sync.ts` 的 `putValue`）；真并发时 Hub 返回 409。
3. **409 过 IPC 的关键**：Electron 的 `ipcRenderer.invoke` 只把 handler 抛出的
   Error 的 `message` 带回渲染器，`HubConfigConflictError.detail` 会丢。所以
   `electron/hub-config-sync-ipc.ts` 在 409 时改抛 message 为
   `HUB_CONFIG_CONFLICT:` + detail JSON 的普通 Error，渲染器
   `src/api/hub-config.ts` 的 `parseHubConfigConflict` 还原（字面量两侧各一份，
   两侧单测共同锁定）。`preload.ts` 是纯透传，不用改。
4. 界面弹出冲突 panel，摆出 Hub 上的值、版本与更新人，二选一：
   - **保留我的修改**：对 Hub 最新版本重写一次（主进程写前重新拉取，用新版本
     号当 `base_version`）；若期间又有人写，会再次 409。
   - **用 Hub 的值**：丢弃本地编辑，按 Hub 生效值重读。
5. 若名已写成功、提示词写时才 409，panel 会说明冲突的键；已写成功的键不重写。

人设的生成与推荐不做；`system_prompt` 只读展示，本轮不改。

**映射表补丁（本轮顺带修的 main 既有问题）**：`HUB_TO_GATEWAY_MAPPING` 的
`target` 是给人看的说明文字，不是机器可读的键名；但双读
（`readHubConfigValueDual`）、双写（`writeHubConfigValueDual`）与落盘
（`applyHubEffectiveToGateway`）三处在 `gateway-config` 分支里都直接用 hub
键读写网关记录。对 `persona.name` / `persona.prompt` 这两个 hub 键与网关键
不同的项（`display.personality` / `agent.personalities`），main 的写法会在
网关记录里写下谁也不读的 `persona.*` 键、也读不到已有的网关值。本轮给映射表
加了可选字段 `gatewayKey`（缺省等于 hub 键，只在人设两项上填），三处读写都
改用 `mapping.gatewayKey ?? key`。`assistant.ts` 的人设回退
（`PERSONA_GATEWAY_FALLBACK_KEYS`）仍保留，作为第二道防线。

## 诚实状态（不编数据）

- **记忆**：Hub 在 main 里没有记忆检索路由（`apps/hub` 的 `models.py` /
  `db.py` 里没有记忆表，记忆只是按身份/线程存的聊天记录），`hubMemory` 桥不
  存在时卡片显示“记忆检索未接入”，不拿空列表假装没有记忆。§3 落地 Hub 路由
  （建议：`GET /api/memory/recent?identity_id=<身份>&limit=<n>`，返回
  `{ id, summary, channel, created_at, identity_id }`）+ 主进程代理 +
  preload 桥后，卡片直接可用 —— 桌面侧的条目类型
  （`AssistantMemoryEntry`）与取数函数（`getRecentAssistantMemories`）就是共用接口。
- **每日用量**：§1.2.6 热力图只有原型演示数据（写死的 `USAGE` 总量与
  `Math.sin` 生成的热力格），main 里没有真实的每日用量来源。`getTokenUsageSummary`
  默认返回 `unavailable`，详情里如实说明；`DailyUsageHeatmap` 只在每日用量就绪时渲染。
- **持有/只读**：§2 的 Hub 租约服务未落地（双端切换计划还是草案，等 Johnson 定
  5 件事与配置同步部署验证），桌面没有“持有租约”的概念。卡片的“持有”只表示
  当前会话可写，“只读”只表示当前会话已被标为只读转录；租约落地后在这里换数据源。
- **端点**：`runtime.default_mode` 是 Hub 全局键，改它会同步到其它端；当次手动
  切换不回写 Hub（配置同步已定规则）。

## 文案

界面文案目前为中文常量（集中在 `assistant.tsx` 的 `STR`，与原型和 Johnson 的
语言一致）。多语言词条是后续项：`src/i18n` 是按功能分文件的多语言词典
（en/zh/ar 等），新功能要补全套词条，不宜在本轮顺带改。

## 模块

| 文件 | 职责 |
| --- | --- |
| `src/api/assistant.ts` | 助手侧栏数据层：人设读写/摘要、记忆取数、连接状态、Token 用量（当日会话用量 + 每日用量契约） |
| `src/app/right-sidebar/assistant.tsx` | 助手侧栏组件：四张卡、人设编辑、记忆详情、409 二选一 panel、Token 详情与热力图 |
| `src/app/right-sidebar/index.tsx` | 右侧栏模式切换（助手 / 工作台） |
| `src/app/right-sidebar/store.ts` | `$rightSidebarMode`（本机偏好） |
| `src/api/hub-config.ts` | 新增 `HUB_CONFIG_CONFLICT_PREFIX` / `HubConfigConflict` / `parseHubConfigConflict` |
| `electron/hub-config-sync.ts` | 新增同名前缀与 `formatHubConfigConflictMessage` |
| `electron/hub-config-sync-ipc.ts` | `put-global` / `put-override` 的 409 以 `HUB_CONFIG_CONFLICT:` 形式抛回渲染器 |

## 测试

```bash
# 桌面目录下（沙盒里不跑，见 PR 说明）
pnpm vitest run --project ui src/api/assistant.test.ts src/api/hub-config.test.ts
pnpm vitest run --project ui src/app/right-sidebar/assistant.test.tsx src/app/right-sidebar/index.test.tsx
pnpm vitest run electron/hub-config-sync-ipc.test.ts
pnpm typecheck && pnpm lint
```

覆盖：人设摘要、Hub 优先 + gateway 键名换算回退、只写变化的键、409 还原与
二选一、记忆未接入态、连接状态（持有/只读/无会话）、用量分档与空用量、
IPC 的 409 message 序列化、模式切换。

## 未做 / 后续

- §3 的 Hub 记忆检索路由 + 主进程代理 + preload `hubMemory` 桥（见上“诚实状态”）。
- 每日用量统计后端（§1.2.6 热力图的真实数据源）；接上后 `getTokenUsageSummary`
  的 `getSummary` 注入点即为入口，`DailyUsageHeatmap` 不用改。
- §2 的 Hub 租约服务落地后，连接状态卡的持有态换成租约数据源。
- 多语言词条（`STR` 抽进 `src/i18n` 的 en/zh/ar 等）。
- 设置页 UI（填 Hub 地址/token）仍是 Phase 2 的遗留项，不在本轮。

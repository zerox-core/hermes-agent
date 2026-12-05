# Hermes 桌面 §1 前端 UI 布局落地

分支：`codex/hermes-ui-layout`（从 main `d575f189` 开出；本 PR 不合 main）。
原型：`apps/desktop/docs/frontend-design-prototype/index.html`
（分支 `codex/hermes-desktop-frontend-prototype`，`c5ef2f8a`）。
模块：`apps/desktop/src/app/hermes-layout/`（新增，与上游同构的
nanostores + React；样式用独立的 `theme.css` 的 `.hl-*` class，
不改上游 `styles.css`）。

## §1.2 逐项对照

| 项 | 落地 | 位置 |
|---|---|---|
| 1.1 顶栏双端切换 + 连接状态 + 模型选择器 | `TopBar.tsx`（EndpointSwitch / ConnectionStatus / ModelSelector + `useHubModel`）；`register.ts` 把切换与状态注册进已验证的 `titleBar.center` 槽位，任务中心进 `titleBar.right` | `TopBar.tsx`、`register.ts`、`main.tsx` 接线 |
| 1.2 左侧会话 | `SessionSidebar.tsx` + `session-state.ts`（分组/状态推导）；“今天”最上、可折叠、会话数徽标；运行中脉冲点+进度环、待审批橙点、暂停灰色、非当前“已挂起”；点开加载、离开挂起；跨端 main 与本地独立 thread 用“跨端/本地”徽标区分 | `SessionSidebar.tsx`、`session-state.ts`、`layout-store.ts` |
| 1.3 中间聊天 | `ChatSurface.tsx`：助手全宽无气泡、用户右侧气泡、无边框工具调用行、大纲 Artifact 卡片；无厚蓝进度条、无 pill 芯片 | `ChatSurface.tsx`、`theme.css` |
| 1.4 右侧面板 | `RightPanel.tsx`：助手/工作台分段切换（滑动选择块）；目录/权限/身份切换 + “当前：X”行；工作台文件/预览/终端三页签，内容由调用方传入上游组件，未激活页签不渲染（隐藏挂起）。只做骨架与切换，**不填人设卡、记忆卡数据**（留空态占位） | `RightPanel.tsx` |
| 1.5 命令面板 ⌘K | `CommandPaletteEntry.tsx`：只改入口样式，点开上游面板（`store/command-palette.ts` 的 `openCommandPalette()`，全局 ⌘K 绑定已在上游）；六入口复用上游路由（单测覆盖） | `CommandPaletteEntry.tsx`、`commands.test.ts` |
| 1.6 Token 热力图 | `TokenUsagePanel.tsx` + `TokenHeatmap.tsx` + `usage-source.ts`：53×7 SVG（viewBox `0 0 634 82`，width:100% 按比例缩放，不固定大格子）；只在新空白会话挂载，发第一条消息后卸载；下方无上下文/配额/同步行 | 见下“用量口径” |
| 1.7 多任务中心 | `TaskCenter.tsx`：顶栏入口带徽标（运行中+待审批计数，已暂停不计）；行可切换、可暂停/恢复；暂停标记与左栏读同一份 `$pausedSessionIds`，两边同步 | `TaskCenter.tsx`、`layout-store.ts` |
| 1.8 性能基线 | 壳只挂载当前激活会话的内容（`HermesLayoutShell` 的 children 按 `activeSessionId` 传）；预览/终端隐藏不渲染；模糊只小面积浮层；动效只 transform/opacity；`prefers-reduced-motion` 全关 | `HermesLayoutShell.tsx`、`theme.css` |

风格：无背景图，暖象牙底色 `#faf9f5` + 陶土橙 `#c75f3d`，
苹果式圆角、柔和阴影、按压反馈（`button:active{transform:scale(.96)}`），
信息用图形动效表达。注意：**原型顶栏仍是蓝 accent（`#0071e3`），
本层按 §1 风格要求统一为陶土橙，不保留蓝 accent**；像素马已移除，
用陶土橙星爆占位（`RightPanel.StarburstMark`，正式形象待 Johnson 设计）。

## 模型选择器：Hub 双读/双写（Phase 2 已验证的 API）

- 读：`readHubConfigValueDual('model.name' / 'model.provider')`——
  Hub 生效值优先，查不到回退 gateway `getGlobalModelInfo`；
  来源在 UI 上标出（Hub / Gateway）。
- 写：`setHubModelDual(provider, model)`——先写 Hub 再写 gateway
  `POST /api/model/set`；Hub 写失败即抛错，gateway 不写。
- 变化刷新：`onHubConfigChanged`（SSE）后重读。
- 模型选择器**不另注册进 `titleBar.right`**：上游顶栏已有模型菜单
  （`model-menu-panel`），再注册一个会造成两个模型入口；
  它放在 `HermesLayoutShell` 的顶栏里，值同样走双读/双写。

## 用量口径核对结论（§1.6，不编数据）

2026-12-04 核对（main `d575f189` / zeroxcore-archive main `8e337e06`）：

- Hub **没有**每日用量端点：`apps/hub/hub/endpoints.py` 只有端点分组
  管理（`/endpoints/api/*`），`config_sync.py` 只有配置同步。
- 桌面也**没有**日总量：`app/shell/context-usage-panel.tsx` 的
  `UsageStats` 是 `context_used / context_max`（当前上下文窗口占用），
  不是日累计；`store/desktop-metrics.ts` 是产品埋点，不是 token 账本。
- 所以原型里的 `1,284,930` / `8,642,180` 是演示假数，本层不用：
  无记录时面板显示“暂无用量记录”，热力格只画真实有数据的天，
  其余 0 级；原型用 `Math.sin` 伪随机填格的做法明确禁止。

本地计数先行：`LocalTokenUsageSource`（`usage-source.ts`）把每次
turn 的真实 input/output/cached 按本地日汇总进 localStorage
（`hermes:layout:token-usage:v1`）。**拿不到真实 token 数就别调
`recordTurn`**——面板宁可空着也不估算、不编数。
Hub 口径留口：`HubTokenUsageSource` 现阶段返回空；Hub 提供
`GET /api/usage/daily?from=&to=`（`{ days: [{ date, input, output, cached }] }`，
owner token 鉴权，与 `/api/config` 同源）后，把它换成真正的 Hub
客户端即可，面板与热力图不用改。

## 两个已知坑的重测（已写进单测）

- **坑 #1（旧演示对话曾用 CSS 藏、发送后可能再出现）**：
  原型用 `#chatScroll:not(.home) .usage{display:none}` 藏面板。
  修复：条件渲染——`shouldShowUsage({selectedSessionId, messageCount})`
  只在“无选中会话且消息数为 0”时为真，调用方用
  `{visible && <TokenUsagePanel/>}` 挂载/卸载；组件本身在
  `visible=false` 时返回 `null`（双保险）。单测：
  `session-state.test.ts` 的 `shouldShowUsage` 三条。
- **坑 #2（新会话消息曾标草稿、切会话可能被删）**：
  原型 `addMsg()` 在 draftMode 下给消息加 `.draft` 类，
  `leaveDraft()` 再把它们删掉。
  修复：本层永不给已发消息打 draft 标记；`layout-store` 的
  `activateSession / newSession / markFirstMessageSent` 只改布局
  atoms，不增删任何消息。单测：`layout-store.test.ts` 的
  “草稿回归坑”用见证数组断言切换前后消息原样不动。
  另：上游草稿 stash（`store/composer-draft-stash.ts`）是按键存的、
  带 cleared 标记的多窗口 stash，**未动**；切会话删草稿若在
  上游复现，修在 stash 层，不在本 PR。

## 接线（已做 + 待本地做）

已做（本 PR）：

- `src/main.tsx`：加两行——`import './app/hermes-layout/theme.css'`，
  主窗口分支里调 `registerHermesLayout()`（overlay/quick/wake
  窗口不调）。顶栏双端切换、连接状态、多任务中心入口因此上线。
- 不动 `electron/main.ts`（约 690KB，无 patch 接口）；本 PR 没有
  新增主进程 IPC（Hub 配置 IPC 已在 Phase 2 接好），所以
  `electron/entry.ts` 也无需改动。

已做（收尾挂载，2026-12-04）：`src/app/hermes-layout/workspace-mount.tsx`
（新）+ `src/app/contrib/surfaces.tsx` 只改两处（import 一行、
`chatView` 包一层 `HermesLayoutWorkspace`）。上游 workspace 经核对
是 `ChatRoutesSurface`（没有独立的 workspace.tsx），顶栏是
`app/shell/titlebar-controls.tsx` 的 `titleBar.center/right` Slot。

字段核对（main `d575f189`，逐一对过源码）：
- `$sessionTiles` 是 `SessionTile[]`，只有 `storedSessionId` /
  `runtimeId?` / `workspaceTabTitle?` 等，**没有** `title` /
  `project` / `threadId` / `updatedAt`——挂载不读这些字段。
- 标题取 `$sessions`（`SessionInfo`）的 `title`，取不到用
  `workspaceTabTitle`，再取不到由 `toLayoutSession` 用 id 短尾兜底。
- 项目取 `SessionInfo.cwd` 经 `projectNameForCwd()` 的命名项目名；
  `updatedAt` 取 `SessionInfo.last_active`。
- `threadId`：桌面侧 `SessionInfo` / `SessionTile` /
  `ClientSessionState` 里都没有该字段，跨端 main 暂无法区分，
  挂载不传 `threadId`，会话一律判本地项目；等桌面携带
  `threadId` 后再接。
- `models` 暂传 `[]`（网关模型目录没有 plain-list 的 store，
  `ModelSelector` 如实显示空态，不编模型清单）；
  `workbenchBodies` / `assistantBody` 暂不传（上游组件未核对到
  可直接复用的导出，`RightPanel` 有空态占位）。
- 切走挂起已连 `releaseSessionTranscript`（只收回 evictable 会话）；
  上游选中会话同步进布局层 `activateSession`；挂起会话点开后
  runtime 状态一到即调 `finishSessionLoading`。
- 已知并存（后续拆上游 pane 时处理，不在本轮改）：上游侧栏与
  右栏仍在，与壳的左栏/右栏并存；`registerHermesLayout()` 的
  `EndpointSwitch` 与壳顶栏的开关并存。

待本地做（一步挂载壳，见 `HermesLayoutShell` 的 props）：

```tsx
import { HermesLayoutShell } from '@/app/hermes-layout'
import { groupSessionsByProject } from '@/app/hermes-layout/session-state'
import { LocalTokenUsageSource } from '@/app/hermes-layout/usage-source'
import { connectSuspendToUpstream, toLayoutSession } from '@/app/hermes-layout/adapters'
import { $sessionStates, $sessionTiles, releaseSessionTranscript } from '@/store/session-states'

// 切走挂起连到上游收回（只收回 evictable 的会话，不误杀运行中）：
connectSuspendToUpstream({
  releaseTranscript: (runtimeId) => releaseSessionTranscript(runtimeId),
  runtimeIdBySessionId: (id) => /* 从 $sessionTiles / $sessionStates 取 runtimeId，未知返回 null */
})
```

- `groups`：用 `toLayoutSession` 把 `$sessionTiles` 行 + `$sessionStates`
  的 flags 翻译后，过 `groupSessionsByProject()`；
  `paused/suspended` 标记读布局层 `$pausedSessionIds / $suspendedSessionIds`；
  挂起会话点开后数据就绪时调 `finishSessionLoading(id)`。
- `children`：只传当前 `activeSessionId` 会话的上游 transcript
  渲染结果（一次只活一个）；`messageCount` 传当前会话消息数。
- `workbenchBodies`：`{ files, preview, terminal }` 传上游
  file-browser / preview-pane / terminal 的已有组件。
- `models`：从 gateway 模型目录取 `{ provider, model, label }[]`。
- `tasks`：从 `$workingSessionIds` + `$attentionSessionIds`
  （`store/session-states.ts`）取运行中/待审批会话。
- `usageSource`：`new LocalTokenUsageSource()`；turn 结算时有真实
  token 数再调 `recordTurn`。
- 连接状态：租约/连接状态机把状态推到 `reportConnectionStatus()`
 （本层只展示，不做租约逻辑）。

## 测试

沙盒不能跑 `pnpm vitest / typecheck / lint`（preinstall 钩子等限制），
以下留待本地/CI 跑；本 PR 的单测只覆盖纯逻辑与 store，不依赖渲染器：

```bash
pnpm exec vitest run src/app/hermes-layout
pnpm exec tsc --noEmit -p tsconfig.json        # 渲染器类型检查
pnpm exec eslint src/app/hermes-layout          # 如仓库配有该命令
```

单测文件：`session-state.test.ts`（状态推导/分组/用量判定）、
`usage-source.test.ts`（本地计数/热力格/Hub 留口）、
`layout-store.test.ts`（一次只活一个/暂停同步/草稿回归）、
`commands.test.ts`（六入口路由复用上游 + 模型双读回退 gateway）。

## 未完成 / 阻塞

- `HermesLayoutShell` 已挂进上游 workspace（见上节“已做（收尾挂载）”；
  字段名已逐一核对，见该节；遗留：`threadId` 未接、`models=[]`、
  `workbenchBodies` 未接、上游侧栏/右栏与壳并存，见上节）。
- `pnpm vitest / typecheck / lint` 未在沙盒跑过（见上），以本地/CI
  为准；若类型检查报 `@/api/hub-config` 等别名问题，按仓库
  `tsconfig.json` 的 paths 核对（上游同类文件均用 `@/` 别名）。
- 用量 Hub 口径：等 Hub 提供 `GET /api/usage/daily`（见上），
  在此之前面板在无本地记录时显示空态。
- 人设卡、记忆卡数据填充不在 §1 范围（右栏留空态），待记忆互通阶段接。
- 顶栏模型选择器在壳挂载前只在 `HermesLayoutShell` 内，`titleBar`
  槽位里暂不上第二个模型入口（避免与上游模型菜单重复）。

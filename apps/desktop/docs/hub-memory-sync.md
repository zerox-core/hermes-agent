# Hermes 记忆互通 §3 — 桌面端接入

> 这里的 Hub 是 Johnson 的 Hermes Hub 服务器（FastAPI，`/api/memory`），
> 不是 Skills Hub，也不是 Nous 托管站。
> 分支：`codex/hermes-memory-sync`（base `main`，PR 待合，不合 main）。

## 已确认的决定（执行依据，不重开讨论）

- Hub 是记忆权威，桌面只缓存（`hub-memory-cache.json`，userData 下），
  打开时拉取，有缓存先秒开；未拉取过则现拉。
- 与配置同步共用同一份 Hub 连接：设置文件 `hub-config.json`
  （`{baseUrl}`）与 token 文件 `hub-config-token.json`（safeStorage
  加密 blob）——记忆不同步、也不新建一份 token；token 只活在主进程，
  渲染器永远拿不到它。
- 未绑定（没填 Hub 地址或 token）时服务保持停用：读返回缓存、写直接
  抛错，不阻塞启动。
- 记忆卡组件留给 §4：本阶段只把接口打通（拉取 / 写 / 归档 + 来源标注
  格式），不做卡片 UI。

## 一次性设置

在桌面设置里填好 Hub 地址 + owner token（与配置同步同一处，
`hermes:hub-config:set-connection`；token 须是已绑定户主的 desktop
令牌，Hub 侧需有 `desktop:zhuxice` 的 owner 行与 HUB_TOKENS 登记，
见 `docs/hub-config-sync.md` 的 Hub 侧前置条件）。填好后记忆服务
自动启用；不填则保持停用，桌面其余功能不受影响。

## 模块地图

| 文件 | 作用 |
| --- | --- |
| `electron/hub-memory-sync.ts` | 主进程客户端 + 缓存 + 服务（复用 `hub-config-sync.ts` 的 REST/缓存模式：`fetchFn`/`getToken` 注入点、缓存读写、服务拉取；无 SSE，见未完成项） |
| `electron/hub-memory-sync-ipc.ts` | IPC 接线：`hermes:hub-memory:*`（get-status / list / refresh / post / archive）；未绑定时写直接抛错 |
| `electron/hub-memory-sync.test.ts` | 主进程单测（假 fetch + 内存缓存 io） |
| `electron/preload.ts` | `window.hermesDesktop.hubMemorySync` 桥 |
| `electron/entry.ts` | 注册记忆 IPC + `whenReady` 后启动拉取（与配置同步并列） |
| `src/api/hub-memory.ts` | 渲染器 API：状态 / 列表 / 刷新 / 写 / 归档 + `formatMemorySourceLabel`（`[Android · 2026-12-04 20:12]`）+ `formatMemoryContextBlock`（§4 注入钩子） |
| `docs/hub-memory-sync.md` | 本文档 |

## 接口（渲染器侧，`src/api/hub-memory.ts`）

```ts
getHubMemoryStatus()   // { configured, hasToken, lastSyncAt, count, ... }（绝不含 token）
listHubMemories()      // { entries, fetchedAt }（缓存，未拉取过则现拉）
refreshHubMemories()   // 强制全量拉取一次
postHubMemory({ content, kind?, title?, threadId?, source?, clientId? })
                       // 未绑定时渲染器侧先拦，主进程同样会拦
archiveHubMemory(id)   // 归档（Hub 侧不物理删）
```

记忆条目字段：`id / identityId / personId / channel / threadId / kind /
title / content / source / sourceRef / clientId / status /
createdAt / updatedAt`（unix 秒）。`kind` 为 `idea` / `project` /
`fact` / `note`。

## 未决事项（按默认值做，等户主确认）

1. **记忆沉淀默认聊完自动沉淀**：桌面本阶段不自动写记忆（写入口已通，
   `postHubMemory` 可调；自动触发的调用点与确认流程留给 §4 决定）。
2. **记忆粒度与保留期默认按想法/项目粒度，保留期不设硬删除**：只有
   归档（`archiveHubMemory`），没有删除接口；删除规则留待确认。
3. **跨端引用展示默认记忆卡显示来源端与时间**：每条记忆都带 `channel`
   与 `createdAt`，§4 卡片用 `formatMemorySourceLabel` 渲染为
   `[Android · 2026-12-04 20:12]`。

## 测试

```bash
cd apps/desktop && npx vitest run electron/hub-memory-sync.test.ts
```

覆盖：条目/列表解析、列表与写入的请求形态（路径 / Bearer 头 /
JSON 体）、401/403 → 认证错、400 → 校验错、无 token 时零网络、
缓存往返、服务拉取 + 写进缓存、未绑定启动不抛错。
沙盒实测：16/16 通过（`vitest 5.1.2`，干净目录单装 vitest 后拷
`hub-memory-sync.ts` + `hub-memory-sync.test.ts` 单跑；另用
`tsc --strict` 校验 `hub-memory-sync.ts` /
`hub-memory-sync-ipc.ts` / `src/api/hub-memory.ts` 零新增报错——
仅有的 3 处 strict 报错在既有 `hub-config-sync.ts`）。

## 未完成项与阻塞点

1. **没有记忆 SSE**：Hub 没有 `memory_history` 表，桌面按打开时拉取 +
   手动刷新；需要实时推送时 Hub 加 `/api/memory/stream`（与
   `/api/config/stream` 同款），桌面再按 `hub-config-sync.ts` 的
   `streamEvents` + `parseHubSseBuffer` 模式接流。
2. **整仓测试未在沙盒里跑过**：沙盒有 Node 24 但未装桌面依赖
   （`node_modules` 不在仓内）；本分支的单测文件只依赖 `vitest` 与
   被测模块本身，已在干净目录单跑通过（见上），但 `apps/desktop`
   整仓的 `vitest` / `tsc` / `eslint` 仍需在开发机按仓内命令跑一遍。
   合 main 前必须先跑通。
3. **聊天上下文注入的调用点留给 §4**：`formatMemoryContextBlock`
   已提供（与 Hub `webchat.build_messages` 的注入块同格式），但桌面
   聊天走 gateway 规范协议，往发送处拼 system 块需动 §4 的聊天发送
   路径，本阶段不碰；渲染器记忆卡组件同样留给 §4。
4. **未做真机验证**：桌面打开拉取、手动刷新、未绑定写拒绝、缓存离线读
   都需要在开发机上对生产 Hub 走一遍。
5. 不碰飞书 / 网关 / 双端切换 / WinMCP；不改生产配置；未提交任何密钥明文。

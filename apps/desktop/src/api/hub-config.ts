/**
 * hub-config.ts — Hermes 配置同步 Phase 2（桌面线，渲染器侧）。
 *
 * 渲染器从不直接发 HTTP：所有 Hub 请求都走 preload 的
 * `window.hermesDesktop.hubConfigSync`（IPC `hermes:hub-config:*`），
 * 再由主进程的 Hub 客户端发出；owner token 只活在主进程，渲染器
 * 永远拿不到它（set-connection 是唯一的例外：用户在设置页粘贴一次，
 * 主进程当场加密落盘，渲染器不保存）。
 *
 * 这里的 "Hub" 是 Johnson 的 Hermes Hub 服务器（`/api/config`），
 * 不是 Skills Hub / Nous 站点；"config" 在这里是 Hub 配置，不是
 * gateway 自己的 `/api/config`（那是 gateway 配置，见 ./config.ts）。
 *
 * 双写 / 双读（Phase 2 已定决策，这次不切断旧读路径）：
 * - 写：先写 Hub（全局或 desktop 覆盖），再写 gateway 旧接口
 *   （POST /api/model/set、PUT /api/config(gateway)、PUT /api/skills/toggle）；
 *   Hub 成功、gateway 失败时如实返回两边的结果，不谎报已同步。
 * - 读：先读 Hub 生效配置，某个键查不到再回退 gateway 旧读
 *   （getGlobalModelInfo / getHermesConfigRecord / getSkills）。
 * - desktop 渠道固定对应默认 gateway profile，不跟随设置页的 profile 切换。
 *
 * 密钥：以 Hub config_secret 为准，不走 gateway /api/env。取到的明文只放
 * 内存，绝不进 localStorage、绝不写日志。
 */

import type { HermesConfigRecord } from '@/types/hermes'

import { getHermesConfigRecord, saveHermesConfig } from './config'
import { getGlobalModelInfo, setGlobalModel } from './models'
import { getSkills, setSkillEnabled } from './skills'

// ---------------------------------------------------------------------------
// 桥接类型
//
// preload.ts 在 window.hermesDesktop 上挂 hubConfigSync；其完整类型声明
// 应补进 src/global.d.ts（85KB 大文件，GitHub MCP 没有 patch 接口，
// 本轮不整文件重写——后续单独提一个小 PR 补类型）。这里先用局部窄类型
// 承接，行为与 preload 的实现一一对应，见 electron/preload-hub-config-sync.test.ts。
// ---------------------------------------------------------------------------

export interface HubConfigBridge {
  clearConnection: () => Promise<HubConfigStatus>
  clearPendingWrite: (payload: { taskId: string }) => Promise<{ cleared: string; remaining: number }>
  deleteOverride: (payload: { key: string }) => Promise<{ deleted: boolean; key: string; version: number }>
  getChanges: (payload: { since: number }) => Promise<{ changes: HubChangeItem[]; server_now: number }>
  getEffective: () => Promise<HubEffectiveConfig>
  getHistory: (payload: { key: string }) => Promise<{ history: HubConfigHistoryEntry[]; key: string }>
  getPendingWrites: () => Promise<{ writes: HubPendingWrite[] }>
  getSecret: (payload: { provider: string }) => Promise<{ api_key: string; key_hint: string; provider: string; version: number }>
  getStatus: () => Promise<HubConfigStatus>
  listSecrets: () => Promise<{ secrets: HubSecretInfo[] }>
  onChanged: (listener: (payload: HubConfigChangedPayload) => void) => () => void
  putGlobal: (payload: { key: string; value: HubConfigValue }) => Promise<HubPutResult>
  putOverride: (payload: { key: string; value: HubConfigValue }) => Promise<HubPutResult>
  putSecret: (payload: { api_key: string; provider: string }) => Promise<HubSecretInfo>
  replayPendingWrites: () => Promise<HubPendingReplayResult>
  setConnection: (payload: { baseUrl: string; token: string }) => Promise<HubConfigStatus>
  syncNow: () => Promise<HubEffectiveConfig>
}

export type HubConfigValue = boolean | number | string | string[] | null

export interface HubEffectiveConfig {
  account: string
  channel: string
  config: Record<string, HubConfigValue>
  versions: Record<string, number>
  updated_at: Record<string, number>
  /** 每键生效值来源（主进程从缓存的 scopes 补上；缺省 = 未知，按全局展示）。 */
  scopes?: Record<string, 'global' | 'channel'>
}

export interface HubChangeItem {
  key: string
  scope: string
  updated_at: number
  value: HubConfigValue
  version: number
}

export interface HubSecretInfo {
  key_hint: string
  provider: string
  updated_at: number
  version: number
}

export interface HubPutResult {
  key: string
  scope: string
  updated_by: string
  value: HubConfigValue
  version: number
  channel?: string
  /** 主进程网络异常时写进了离线队列、尚未真正写上 Hub（version 是本地缓存版本）。 */
  queued?: boolean
  taskId?: string
}

export interface HubConfigHistoryEntry {
  id: number
  scope: string
  channel: string
  key: string
  /** Hub 存的是 JSON 字符串；密钥变更只记 {"changed": true, "key_hint": "…末4位"}。 */
  old_value: string
  new_value: string
  version: number
  updated_by: string
  updated_at: number
}

export interface HubPendingWrite {
  taskId: string
  key: string
  value: HubConfigValue
  scope: 'channel' | 'global'
  baseVersion: number | null
  retryCount: number
  status: 'pending' | 'conflict' | 'failed'
  lastError: string | null
  createdAt: number
  updatedAt: number
}

export interface HubPendingReplayResult {
  replayed: number
  conflicted: number
  failed: number
  remaining: number
  stoppedOnNetwork: boolean
  pending: HubPendingWrite[]
}

export interface HubConfigChangedPayload {
  changedKeys: string[]
  updated_at: Record<string, number>
  versions: Record<string, number>
}

// ---------------------------------------------------------------------------
// 409 冲突：主进程 → 渲染器的序列化形式
//
// Electron 的 `ipcRenderer.invoke` 只把 handler 抛出的 Error 的 message
// （及 name/stack）带回渲染器，`HubConfigConflictError.detail` 这类自定
// 义属性会丢。所以主进程的 IPC 层（`electron/hub-config-sync-ipc.ts`）
// 在 409 时改抛 message 为
//   `HUB_CONFIG_CONFLICT:` + JSON.stringify(detail)
// 的普通 Error，`detail` 是 Hub 的 409 响应体（见
// `electron/hub-config-sync.ts` 的 `HubConflictDetail`），渲染器用
// `parseHubConfigConflict` 还原。`HUB_CONFIG_CONFLICT_PREFIX` 的字面量
// 两边各一份（渲染器不 import 主进程模块），主进程侧在
// `electron/hub-config-sync.ts` 里有同名导出，两侧单测共同锁定该字面量。
// ---------------------------------------------------------------------------

export const HUB_CONFIG_CONFLICT_PREFIX = 'HUB_CONFIG_CONFLICT:'

/** 一次 409 冲突里界面二选一需要的信息（服务端值、版本、更新人）。 */
export interface HubConfigConflict {
  key: string
  serverValue: HubConfigValue
  serverVersion: number
  updatedAt: number
  updatedBy: string
}

function asHubConflictDetail(value: unknown): HubConfigConflict | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }

  const detail = value as Record<string, unknown>

  if (typeof detail.key !== 'string' || typeof detail.server_version !== 'number') {
    return null
  }

  const serverValue = detail.server_value as HubConfigValue

  if (
    serverValue !== null &&
    typeof serverValue !== 'boolean' &&
    typeof serverValue !== 'number' &&
    typeof serverValue !== 'string' &&
    !Array.isArray(serverValue)
  ) {
    return null
  }

  return {
    key: detail.key,
    serverValue,
    serverVersion: detail.server_version,
    updatedAt: typeof detail.updated_at === 'number' ? detail.updated_at : 0,
    updatedBy: typeof detail.updated_by === 'string' ? detail.updated_by : ''
  }
}

/**
 * 从一次写失败里还原 409 冲突。接受三种形态（按主进程版本与调用路径不同）：
 * 1. 带 `detail` 的错误对象（主进程内直接抛出的 `HubConfigConflictError`）；
 * 2. message 为 `HUB_CONFIG_CONFLICT:` + detail JSON 的 Error（IPC 序列化后的形态）；
 * 3. `{ code: 'HUB_CONFIG_CONFLICT', detail }`（某些 Electron 版本会保留附加属性）。
 * 不是冲突时返回 `null`，调用方按原错误处理。
 */
export function parseHubConfigConflict(error: unknown): HubConfigConflict | null {
  if (!error || typeof error !== 'object') {
    return null
  }

  const record = error as Record<string, unknown>

  const direct = asHubConflictDetail(record.detail)

  if (direct) {
    return direct
  }

  if (record.code === 'HUB_CONFIG_CONFLICT') {
    const coded = asHubConflictDetail(record.detail)

    if (coded) {
      return coded
    }
  }

  if (typeof record.message === 'string' && record.message.startsWith(HUB_CONFIG_CONFLICT_PREFIX)) {
    try {
      return asHubConflictDetail(JSON.parse(record.message.slice(HUB_CONFIG_CONFLICT_PREFIX.length)))
    } catch {
      return null
    }
  }

  return null
}

export interface HubConfigStatus {
  baseUrl: string | null
  channel: string
  configured: boolean
  hasToken: boolean
  lastError: string | null
  lastHistoryId: number
  lastSyncAt: number
  since: number
  /** 离线队列里待发送的配置写条数。 */
  pendingCount: number
}

type WindowWithHubBridge = typeof window & {
  hermesDesktop?: {
    hubConfigSync?: HubConfigBridge
  }
}

export function getHubConfigBridge(): HubConfigBridge | null {
  const bridge = (window as WindowWithHubBridge).hermesDesktop?.hubConfigSync

  return bridge || null
}

function requireHubBridge(): HubConfigBridge {
  const bridge = getHubConfigBridge()

  if (!bridge) {
    throw new Error('Hub config sync is unavailable: this desktop build has no hubConfigSync bridge')
  }

  return bridge
}

// ---------------------------------------------------------------------------
// 映射表：Hub 键 ↔ gateway 接口 / 字段
//
// gateway 侧的“配置”有两套旧接口：POST /api/model/set（模型主槽）与
// PUT /api/config（gateway 配置记录，profile 的 config.yaml），以及
// PUT /api/skills/toggle（单个 Skill 开关）。Hub 键按下表落到其中之一；
// 标 unmapped 的键 Hub 照常同步、桌面暂不自动落 gateway（界面仍可读到
// Hub 值，见 getHubEffectiveConfig），由后续版本补 gateway 侧字段。
// ---------------------------------------------------------------------------

export type HubGatewayKind =
  | 'model-set'
  | 'gateway-config'
  | 'skills-toggle'
  | 'secret-channel'
  | 'unmapped'

export interface HubGatewayMapping {
  hubKey: string
  /** 落到 gateway 的方式。 */
  kind: HubGatewayKind
  /** gateway 接口或记录字段。 */
  target: string
  /** 是否允许 desktop 渠道覆盖（只影响本端生效值）。 */
  overridable: boolean
  notes: string
  /**
   * gateway 配置记录里的实际键名；缺省等于 hubKey。
   * 只有 hub 键与 gateway 键不同的项才填（目前仅人设两项：
   * `persona.name` → `display.personality`、`persona.prompt` →
   * `agent.personalities`）。`target` 是给人看的说明文字，不能当键用；
   * 双读/双写/落盘三处都必须用这个字段换算，否则会在网关记录里
   * 写下谁也不读的 `persona.*` 键、也读不到已有的网关值。
   */
  gatewayKey?: string
}

export const HUB_TO_GATEWAY_MAPPING: readonly HubGatewayMapping[] = [
  {
    hubKey: 'model.provider',
    kind: 'model-set',
    target: 'POST /api/model/set { scope: "main", provider, model }（与 model.name 成对写）',
    overridable: true,
    notes: '最典型的覆盖场景：桌面用大模型，不影响其它端。'
  },
  {
    hubKey: 'model.name',
    kind: 'model-set',
    target: 'POST /api/model/set { scope: "main", provider, model }',
    overridable: true,
    notes: '读：Hub 生效值优先，查不到回退 GET /api/model/info。'
  },
  {
    hubKey: 'model.fallback',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 model.fallback；读经 GET /api/model/auxiliary',
    overridable: true,
    notes: '桌面没有独立的 fallback 设置接口，走 gateway 配置记录透传。'
  },
  {
    hubKey: 'model.endpoint_id',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 model.endpoint_id',
    overridable: true,
    notes: 'Hub 写前校验 endpoint 分组真实存在（未软删），否则 400。'
  },
  {
    hubKey: 'endpoint.base_url',
    kind: 'gateway-config',
    target: 'POST /api/providers/custom-endpoints（自定义端点）或 PUT /api/config (gateway) 记录',
    overridable: true,
    notes: '自定义端点的 base_url 走 custom-endpoints；其余走 gateway 配置记录。'
  },
  {
    hubKey: 'endpoint.timeout',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 endpoint.timeout',
    overridable: true,
    notes: '桌面没有独立的超时设置入口，走 gateway 配置记录透传。'
  },
  {
    hubKey: 'generation.temperature',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 generation.temperature',
    overridable: true,
    notes: '按字段覆盖，不必整组复制；合法区间 [0, 2]。'
  },
  {
    hubKey: 'generation.max_tokens',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 generation.max_tokens',
    overridable: true,
    notes: '合法区间 [1, 200000] 的整数。'
  },
  {
    hubKey: 'generation.top_p',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 generation.top_p',
    overridable: true,
    notes: '合法区间 [0, 1]。'
  },
  {
    hubKey: 'tools.<tool_id>.enabled',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 tools.<tool_id>.enabled',
    overridable: true,
    notes: '某端缺某项能力时可单端关闭，不拖累全局；<tool_id> 按实际工具名替换。'
  },
  {
    hubKey: 'skills.enabled',
    kind: 'skills-toggle',
    target: 'PUT /api/skills/toggle { name, enabled }（逐个 Skill 写）',
    overridable: true,
    notes: '同步的是选择清单，不是 Skill 本体文件；落 gateway 时按新旧清单逐项 toggle。'
  },
  {
    hubKey: 'persona.name',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 display.personality',
    gatewayKey: 'display.personality',
    overridable: false,
    notes: '人设是身份，应四端一致；分端语气如需覆盖应另走覆盖并标明（本轮不做）。'
  },
  {
    hubKey: 'persona.prompt',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 agent.personalities',
    gatewayKey: 'agent.personalities',
    overridable: false,
    notes: '人设原则上不覆盖。'
  },
  {
    hubKey: 'system_prompt',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 system_prompt',
    overridable: false,
    notes: '人设原则上不覆盖。'
  },
  {
    hubKey: 'memory.enabled',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 memory.enabled',
    overridable: false,
    notes: '全局独占：关记忆必须全局生效，避免一端关了另一端还在记；Hub 同样拒绝覆盖。'
  },
  {
    hubKey: 'memory.cross_channel',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 memory.cross_channel',
    overridable: false,
    notes: '全局独占，同上。'
  },
  {
    hubKey: 'runtime.default_mode',
    kind: 'gateway-config',
    target: 'PUT /api/config (gateway) 记录 runtime.default_mode',
    overridable: true,
    notes: '只是默认值，不是强制值；当次手动切换（local/cloud）不回写 Hub。'
  },
  {
    hubKey: 'secret.<provider>.api_key',
    kind: 'secret-channel',
    target: 'PUT /api/config/secrets { provider, api_key } / GET /api/config/secrets/<provider>',
    overridable: false,
    notes: '密钥以 Hub config_secret 为准，不走 gateway /api/env；界面只显示尾号，明文只放内存。'
  }
]

/** 明确不同步的东西：纯本机状态与会话临时状态，绝不进 Hub。 */
export const HUB_NOT_SYNCED: readonly string[] = [
  'desktop.*（gateway 配置记录里的桌面本机项，如 desktop.font_family、desktop.repo_scan_*）',
  'terminal.cwd（本机终端工作目录）',
  'hermes.desktop.* localStorage UI 键（主题、字号、侧栏分组、tips/导览等本机界面偏好，见 src/lib/ui-preferences/keys.ts）',
  'gateway 连接配置、插件授权、预览授权等凭据与授权（各归其主，不进配置同步）',
  '会话内容、记忆正文、当前打开的会话、滚动位置、正在运行的任务（属于记忆联通 / 临时状态，不在本方案内）'
]

export function hubMappingForKey(key: string): HubGatewayMapping | undefined {
  if (key.startsWith('tools.') && key.endsWith('.enabled')) {
    return HUB_TO_GATEWAY_MAPPING.find(entry => entry.hubKey === 'tools.<tool_id>.enabled')
  }

  if (key.startsWith('secret.') && key.endsWith('.api_key')) {
    return HUB_TO_GATEWAY_MAPPING.find(entry => entry.hubKey === 'secret.<provider>.api_key')
  }

  return HUB_TO_GATEWAY_MAPPING.find(entry => entry.hubKey === key)
}

/** 该键是否允许 desktop 渠道覆盖；未知键一律不允许（先拒绝，再补映射）。 */
export function isHubKeyOverridable(key: string): boolean {
  return hubMappingForKey(key)?.overridable || false
}

// ---------------------------------------------------------------------------
// Hub 直通操作（经主进程，不含 gateway 双写）
// ---------------------------------------------------------------------------

export function getHubConfigStatus(): Promise<HubConfigStatus> {
  return requireHubBridge().getStatus()
}

export function getHubEffectiveConfig(): Promise<HubEffectiveConfig> {
  return requireHubBridge().getEffective()
}

export function syncHubConfigNow(): Promise<HubEffectiveConfig> {
  return requireHubBridge().syncNow()
}

export function getHubConfigChanges(since: number): Promise<{ changes: HubChangeItem[]; server_now: number }> {
  return requireHubBridge().getChanges({ since })
}

export function putHubConfigValue(
  key: string,
  value: HubConfigValue,
  scope: 'channel' | 'global' = 'global'
): Promise<HubPutResult> {
  const mapping = hubMappingForKey(key)

  if (!mapping) {
    return Promise.reject(new Error(`unknown Hub config key (no mapping): ${key}`))
  }

  if (scope === 'channel' && !mapping.overridable) {
    return Promise.reject(new Error(`${key} cannot be overridden per channel`))
  }

  const bridge = requireHubBridge()

  return scope === 'channel' ? bridge.putOverride({ key, value }) : bridge.putGlobal({ key, value })
}

export function deleteHubConfigOverride(key: string): Promise<{ deleted: boolean; key: string; version: number }> {
  return requireHubBridge().deleteOverride({ key })
}

/** 取某键的修改历史（Hub config_history，最新在前；只追加、无删除）。 */
export function getHubConfigHistory(key: string): Promise<{ history: HubConfigHistoryEntry[]; key: string }> {
  return requireHubBridge().getHistory({ key })
}

/** 解析一条历史里的 JSON 字符串值（Hub 存的 old_value / new_value）。 */
export function parseHubHistoryValue(raw: string): HubConfigValue {
  return JSON.parse(raw) as HubConfigValue
}

/**
 * 回滚到某条历史的旧值：把 old_value 再写一次，走正常 put 流程
 * （主进程写前先拉增量对齐 base_version；期间有人改过即 409，界面二选一）。
 * old_value 为 null = 该键此前不存在，无旧值可回滚；secret.* 历史只有
 * {"changed": true} 占位，没有可恢复的值，同样拒绝。
 */
export function rollbackHubConfigToHistory(entry: HubConfigHistoryEntry): Promise<HubPutResult> {
  if (entry.key.startsWith('secret.')) {
    return Promise.reject(new Error('secret history has no value to roll back to'))
  }

  const value = parseHubHistoryValue(entry.old_value)

  if (value === null) {
    return Promise.reject(new Error('no previous value to roll back to (this was the first write)'))
  }

  return putHubConfigValue(entry.key, value, entry.scope === 'channel' ? 'channel' : 'global')
}

/** 离线队列内容（主进程文件，渲染器只读）。 */
export function getHubPendingWrites(): Promise<{ writes: HubPendingWrite[] }> {
  return requireHubBridge().getPendingWrites()
}

/** 手动重放离线队列（立即同步时也会尽力重放一次）。 */
export function replayHubPendingWrites(): Promise<HubPendingReplayResult> {
  return requireHubBridge().replayPendingWrites()
}

/** 从离线队列里删一条（冲突已二选一收口后手动清除用）。 */
export function clearHubPendingWrite(taskId: string): Promise<{ cleared: string; remaining: number }> {
  return requireHubBridge().clearPendingWrite({ taskId })
}

/** 写失败是不是 409 冲突（主进程把 HubConfigConflictError 的 message 原样抛回）。 */
export function isHubConfigConflictError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)

  return /409|version conflict|conflict on/i.test(message)
}

/**
 * 409 二选一之“用我的覆盖”：再写一次。主进程 putValue 写前先拉增量，
 * 以服务端当前版本为 base 重写——与网页 config-store.ts 的
 * resolveConflictUseMine(key, value, scope) 同款语义（base = serverVersion）。
 */
export function resolveHubConfigConflictUseMine(
  key: string,
  value: HubConfigValue,
  scope: 'channel' | 'global' = 'global'
): Promise<HubPutResult> {
  return putHubConfigValue(key, value, scope)
}

/** 409 二选一之“放弃我的修改”：重新拉全量，以服务端值为准。 */
export function discardHubConfigConflict(): Promise<HubEffectiveConfig> {
  return getHubEffectiveConfig()
}

export function listHubSecrets(): Promise<{ secrets: HubSecretInfo[] }> {
  return requireHubBridge().listSecrets()
}

/** 写密钥：只走 Hub 加密通道。apiKey 只在本次调用内存里出现。 */
export function putHubSecret(provider: string, apiKey: string): Promise<HubSecretInfo> {
  return requireHubBridge().putSecret({ provider, api_key: apiKey })
}

/**
 * 取单个密钥明文：只放内存用，调用方绝不能落盘、进 localStorage 或写日志。
 * 桌面拿到后应直接交给当次请求使用，不经过 gateway /api/env。
 */
export function getHubSecret(provider: string): Promise<{ api_key: string; key_hint: string; provider: string; version: number }> {
  return requireHubBridge().getSecret({ provider })
}

export function setHubConnection(baseUrl: string, token: string): Promise<HubConfigStatus> {
  return requireHubBridge().setConnection({ baseUrl, token })
}

export function clearHubConnection(): Promise<HubConfigStatus> {
  return requireHubBridge().clearConnection()
}

/** 订阅 Hub 变化广播（主进程 SSE 收到后转发）；返回取消订阅函数。 */
export function onHubConfigChanged(listener: (payload: HubConfigChangedPayload) => void): () => void {
  const bridge = getHubConfigBridge()

  if (!bridge) {
    return () => undefined
  }

  return bridge.onChanged(listener)
}

// ---------------------------------------------------------------------------
// 双写 / 双读（gateway 旧路径保留，本轮不切断）
// ---------------------------------------------------------------------------

export interface HubGatewayWriteDeps {
  setModel?: (provider: string, model: string) => Promise<unknown>
  saveGatewayConfig?: (record: HermesConfigRecord) => Promise<unknown>
  setSkill?: (name: string, enabled: boolean) => Promise<unknown>
  getGatewaySkills?: () => Promise<{ enabled?: boolean; name: string }[]>
}

export interface HubDualWriteResult {
  gateway: { applied: boolean; error?: string }
  hub: HubPutResult
}

/**
 * 双写一个 Hub 键：先写 Hub，再按映射表写 gateway。
 * `deps` 注入点供单测换假实现；默认用真实 gateway 接口。
 * Hub 成功、gateway 失败时 hub 结果照常返回，gateway.error 说明原因。
 */
export async function writeHubConfigValueDual(
  key: string,
  value: HubConfigValue,
  scope: 'channel' | 'global' = 'global',
  deps: HubGatewayWriteDeps = {}
): Promise<HubDualWriteResult> {
  const hub = await putHubConfigValue(key, value, scope)
  const mapping = hubMappingForKey(key)
  const gateway: HubDualWriteResult['gateway'] = { applied: false }

  if (!mapping) {
    return { gateway: { applied: false, error: `no gateway mapping for ${key}` }, hub }
  }

  try {
    switch (mapping.kind) {
      case 'model-set': {
        // model.provider 与 model.name 成对：读 Hub 生效值凑齐一对再写。
        const effective = await getHubEffectiveConfig()
        const provider = typeof effective.config['model.provider'] === 'string' ? effective.config['model.provider'] : ''
        const model = typeof effective.config['model.name'] === 'string' ? effective.config['model.name'] : ''

        if (!provider || !model) {
          gateway.error = 'model.provider/model.name incomplete in Hub effective config; gateway model not changed'

          break
        }

        const setModel = deps.setModel || setGlobalModel

        await setModel(provider, model)
        gateway.applied = true

        break
      }

      case 'skills-toggle': {
        if (!Array.isArray(value)) {
          gateway.error = 'skills.enabled must be a list'

          break
        }

        const wanted = new Set(value)
        const getSkillsFn = deps.getGatewaySkills || (async () => getSkills())
        const setSkillFn = deps.setSkill || setSkillEnabled
        const current = await getSkillsFn()

        for (const skill of current) {
          const shouldEnable = wanted.has(skill.name)

          if (Boolean(skill.enabled) !== shouldEnable) {
            await setSkillFn(skill.name, shouldEnable)
          }
        }

        gateway.applied = true

        break
      }

      case 'gateway-config': {
        const saveFn = deps.saveGatewayConfig || (async (record: HermesConfigRecord) => saveHermesConfig(record))
        const record: HermesConfigRecord = { [mapping.gatewayKey ?? key]: value }

        await saveFn(record)
        gateway.applied = true

        break
      }

      case 'secret-channel':

      case 'unmapped':
        // 密钥不落 gateway；unmapped 的键桌面暂不自动落 gateway。
        gateway.error = mapping.kind === 'secret-channel' ? 'secrets are Hub-only and are never written to the gateway' : `no gateway target for ${key}`

        break

      default:
        gateway.error = `unsupported mapping kind for ${key}`

        break
    }
  } catch (error) {
    gateway.error = error instanceof Error ? error.message : String(error)
  }

  return { gateway, hub }
}

/**
 * 双写模型（顶栏模型选择器的 Hub 化入口，默认写全局）：
 * Hub 写 model.provider + model.name，再写 gateway POST /api/model/set。
 * 两个 Hub 写中任何一个失败即抛错，gateway 不写，避免两边不一致。
 */
export async function setHubModelDual(
  provider: string,
  model: string,
  scope: 'channel' | 'global' = 'global',
  deps: HubGatewayWriteDeps = {}
): Promise<{ gateway: { applied: boolean; error?: string }; hub: HubPutResult[] }> {
  const hubProvider = await putHubConfigValue('model.provider', provider, scope)
  const hubModel = await putHubConfigValue('model.name', model, scope)
  const gateway: { applied: boolean; error?: string } = { applied: false }

  try {
    const setModel = deps.setModel || setGlobalModel

    await setModel(provider, model)
    gateway.applied = true
  } catch (error) {
    gateway.error = error instanceof Error ? error.message : String(error)
  }

  return { gateway, hub: [hubProvider, hubModel] }
}

export interface HubDualReadDeps {
  getGatewayModelInfo?: () => Promise<{ model?: string; provider?: string }>
  getGatewayConfigRecord?: () => Promise<HermesConfigRecord>
  getGatewaySkills?: () => Promise<{ enabled?: boolean; name: string }[]>
}

/**
 * 双读一个键：Hub 生效值优先；Hub 里没有，再回退 gateway 旧读。
 * 旧读路径本轮保留；只有 Hub 明确返回了该键时才以 Hub 为准。
 */
export async function readHubConfigValueDual(
  key: string,
  deps: HubDualReadDeps = {}
): Promise<{ source: 'gateway' | 'hub'; value: HubConfigValue | undefined }> {
  const bridge = getHubConfigBridge()

  if (bridge) {
    try {
      const effective = await bridge.getEffective()
      const value = effective.config[key]

      if (value !== undefined) {
        return { source: 'hub', value }
      }
    } catch {
      // Hub 不可用（未配置/断网）时静默回退 gateway，不阻塞读取。
    }
  }

  const mapping = hubMappingForKey(key)

  if (!mapping) {
    return { source: 'gateway', value: undefined }
  }

  try {
    switch (mapping.kind) {
      case 'model-set': {
        const getInfo = deps.getGatewayModelInfo || getGlobalModelInfo
        const info = await getInfo()

        return { source: 'gateway', value: key === 'model.provider' ? info.provider || undefined : info.model || undefined }
      }

      case 'skills-toggle': {
        const getSkillsFn = deps.getGatewaySkills || (async () => getSkills())
        const skills = await getSkillsFn()

        return {
          source: 'gateway',
          value: skills.filter(skill => skill.enabled).map(skill => skill.name)
        }
      }

      case 'gateway-config': {
        const getRecord = deps.getGatewayConfigRecord || (async () => getHermesConfigRecord())
        const record = await getRecord()

        return { source: 'gateway', value: (record[mapping.gatewayKey ?? key] as HubConfigValue | undefined) ?? undefined }
      }

      default:
        return { source: 'gateway', value: undefined }
    }
  } catch {
    return { source: 'gateway', value: undefined }
  }
}

/**
 * 把一份 Hub 生效配置应用到 gateway（SSE 收到变化后的落盘入口）。
 * 只处理有确定 gateway 写法的键：模型（成对）、Skills（逐项 diff）、
 * gateway-config（合并进一条 PUT /api/config 记录）；密钥与 unmapped 跳过。
 * 返回实际动了的键；单个键失败不中断其它键，失败原因汇总在 errors 里。
 */
export async function applyHubEffectiveToGateway(
  effective: HubEffectiveConfig,
  deps: HubGatewayWriteDeps = {}
): Promise<{ appliedKeys: string[]; errors: Record<string, string> }> {
  const appliedKeys: string[] = []
  const errors: Record<string, string> = {}
  const config = effective.config

  const provider = config['model.provider']
  const model = config['model.name']

  if (typeof provider === 'string' && provider && typeof model === 'string' && model) {
    try {
      const setModel = deps.setModel || setGlobalModel

      await setModel(provider, model)
      appliedKeys.push('model.provider', 'model.name')
    } catch (error) {
      errors['model.name'] = error instanceof Error ? error.message : String(error)
    }
  }

  if (Array.isArray(config['skills.enabled'])) {
    try {
      const wanted = new Set(config['skills.enabled'] as string[])
      const getSkillsFn = deps.getGatewaySkills || (async () => getSkills())
      const setSkillFn = deps.setSkill || setSkillEnabled
      const current = await getSkillsFn()
      let touched = false

      for (const skill of current) {
        const shouldEnable = wanted.has(skill.name)

        if (Boolean(skill.enabled) !== shouldEnable) {
          await setSkillFn(skill.name, shouldEnable)
          touched = true
        }
      }

      if (touched) {
        appliedKeys.push('skills.enabled')
      }
    } catch (error) {
      errors['skills.enabled'] = error instanceof Error ? error.message : String(error)
    }
  }

  const recordEntries = Object.entries(config).filter(([key, value]) => {
    const mapping = hubMappingForKey(key)

    return mapping?.kind === 'gateway-config' && value !== undefined
  })

  if (recordEntries.length > 0) {
    try {
      const saveFn = deps.saveGatewayConfig || (async (record: HermesConfigRecord) => saveHermesConfig(record))

      // 写网关记录用 gatewayKey（人设两项的 hub 键与网关键不同），
      // appliedKeys/errors 仍按 hub 键记。
      await saveFn(
        Object.fromEntries(recordEntries.map(([key, value]) => [hubMappingForKey(key)?.gatewayKey ?? key, value]))
      )
      appliedKeys.push(...recordEntries.map(([key]) => key))
    } catch (error) {
      for (const [key] of recordEntries) {
        errors[key] = error instanceof Error ? error.message : String(error)
      }
    }
  }

  return { appliedKeys, errors }
}

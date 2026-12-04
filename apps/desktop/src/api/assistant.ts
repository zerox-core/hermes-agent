/**
 * assistant.ts — 助手侧栏（§4）的数据层：人设 / 记忆 / 连接状态 / Token 用量。
 *
 * 只读与写入口的唯一事实来源：
 * - 人设：Hub 生效配置（`persona.name` / `persona.prompt` / `system_prompt`），
 *   经 `src/api/hub-config.ts` 的双读/双写；人设原则上不覆盖（映射表
 *   `HUB_TO_GATEWAY_MAPPING` 里三键 `overridable: false`），所以写一律走
 *   全局 scope。gateway 回退读时键名按映射表换算（`display.personality` /
 *   `agent.personalities` / `system_prompt`），因为 gateway 记录里没有
 *   `persona.*` 键 —— 直接拿 `record['persona.name']` 永远读不到。
 * - 记忆：只读。取数走 §3 的 Hub 记忆检索共用接口（见
 *   `AssistantMemoryDeps.recent` 与 `docs/assistant-sidebar.md` 的契约）；
 *   Hub 侧路由未落地前桥不存在，卡片如实显示“未接入”，不编造条目，
 *   不读本地会话拼凑记忆。
 * - 连接状态：端点取 Hub 生效的 `runtime.default_mode`；持有/只读是
 *   “当前会话在本桌面的写状态”（`isStoredTranscriptReadOnly` 的结论），
 *   不是 §2 的 Hub 租约 —— 租约服务未落地，卡片不得谎称持有租约。
 * - Token 用量：数据形状复用 §1 原型热力图（今日/本周总量、输入/输出/
 *   缓存拆分、53×7 每日用量）；用量统计后端不在 main 里，`getTokenUsageSummary`
 *   默认返回 `unavailable`，不拿原型的演示数字充数。
 *
 * 人设的生成与推荐不做；记忆的编辑与删除不做；用量统计的后端不做。
 */

import { getHermesConfigRecord } from './config'
import {
  getHubConfigStatus,
  getHubEffectiveConfig,
  parseHubConfigConflict,
  readHubConfigValueDual,
  writeHubConfigValueDual,
  type HubConfigConflict,
  type HubDualWriteResult,
  type HubEffectiveConfig
} from './hub-config'

import type { UsageStats } from '@/types/hermes'

// ---------------------------------------------------------------------------
// 人设
// ---------------------------------------------------------------------------

export interface AssistantPersona {
  /** 人设名（Hub `persona.name`；未设时为空串，由界面显示“未设置人设”）。 */
  name: string
  /** 人设提示词全文（Hub `persona.prompt`）。 */
  prompt: string
  /** 系统提示词全文（Hub `system_prompt`，只读展示，本轮不改）。 */
  systemPrompt: string
  /** 一句话摘要（见 `summarizePersona`）。 */
  summary: string
  /** 摘要取自哪一段：人设提示词 / 系统提示词 / 无。 */
  summarySource: 'none' | 'persona.prompt' | 'system_prompt'
  /** 整体来源：以 `persona.name` 的来源为准（人名是身份标识键）；Hub 生效值优先，查不到回退 gateway 旧读。 */
  source: 'gateway' | 'hub'
  /** Hub 里各键的版本号（写回 409 排错与界面展示用；gateway 回退时为空）。 */
  versions: { name?: number; prompt?: number; systemPrompt?: number }
  /** Hub 里各键的更新时间（unix 秒；gateway 回退时为空）。 */
  updatedAt: { name?: number; prompt?: number; systemPrompt?: number }
}

/** gateway 配置记录里的人设落点（映射表 `HUB_TO_GATEWAY_MAPPING` 的 target 列）。 */
export const PERSONA_GATEWAY_FALLBACK_KEYS = {
  name: 'display.personality',
  prompt: 'agent.personalities',
  systemPrompt: 'system_prompt'
} as const

export interface AssistantPersonaDeps {
  getEffective?: () => Promise<HubEffectiveConfig>
  /** 读一个 Hub 键（Hub 优先，gateway 回退）；默认 `readHubConfigValueDual`。 */
  readDual?: (key: string) => Promise<{ source: 'gateway' | 'hub'; value: unknown }>
  getGatewayRecord?: () => Promise<Record<string, unknown>>
  writeDual?: (key: string, value: string) => Promise<HubDualWriteResult>
}

const PERSONA_KEYS = ['persona.name', 'persona.prompt', 'system_prompt'] as const

type PersonaKey = (typeof PERSONA_KEYS)[number]

function asPersonaString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function pickString(record: Record<string, unknown> | undefined, key: string): string | undefined {
  return record ? asPersonaString(record[key]) : undefined
}

/**
 * 人设提示词的一句话摘要：取第一句（按句号/问号/感叹号/换行切），
 * 超 60 字截断。提示词为空时退到系统提示词，再空则为“未设置人设”。
 * 纯函数：不生成、不推荐，只摘要已有文本。
 */
export function summarizePersona(
  prompt: string,
  systemPrompt: string
): { summary: string; summarySource: 'none' | 'persona.prompt' | 'system_prompt' } {
  for (const [text, source] of [
    [prompt, 'persona.prompt'],
    [systemPrompt, 'system_prompt']
  ] as const) {
    const first = text
      .split(/[。！？\n]/)
      .map(part => part.trim())
      .find(part => part.length > 0)

    if (first) {
      const summary = first.length > 60 ? `${first.slice(0, 60)}…` : first

      return { summary, summarySource: source }
    }
  }

  return { summary: '未设置人设', summarySource: 'none' }
}

/**
 * 读当前人设：Hub 生效值优先；某键 Hub 里没有，再按映射表读 gateway
 * 记录的对应字段。Hub 未配置/不可达时整体回退 gateway；两边都读不到
 * 则抛错，由界面显示“人设不可用”，不拿空值假装读到了。
 * 整体 `source` 以 `persona.name` 的来源为准（人名是身份标识键）。
 */
export async function getAssistantPersona(deps: AssistantPersonaDeps = {}): Promise<AssistantPersona> {
  const getEffective = deps.getEffective || getHubEffectiveConfig
  const readDual = deps.readDual || ((key: string) => readHubConfigValueDual(key))
  const getGatewayRecord = deps.getGatewayRecord || (async () => getHermesConfigRecord() as unknown as Record<string, unknown>)

  let hubConfig: Record<string, unknown> | undefined
  let hubVersions: Record<string, number> = {}
  let hubUpdatedAt: Record<string, number> = {}
  let hubReachable = false

  try {
    const effective = await getEffective()

    hubConfig = effective.config as Record<string, unknown>
    hubVersions = effective.versions || {}
    hubUpdatedAt = effective.updated_at || {}
    hubReachable = true
  } catch {
    hubReachable = false
  }

  // Hub 可达但某键缺失：readDual 会再跑一次该键的 gateway 回退。
  // Hub 不可达：直接走 gateway 记录（键名按映射表换算）。
  let gatewayRecord: Record<string, unknown> | undefined

  const readValue = async (key: PersonaKey): Promise<{ source: 'gateway' | 'hub'; value: string | undefined }> => {
    const hubValue = hubConfig ? asPersonaString(hubConfig[key]) : undefined

    if (hubValue !== undefined) {
      return { source: 'hub', value: hubValue }
    }

    if (hubReachable) {
      const dual = await readDual(key)

      if (typeof dual.value === 'string') {
        return { source: dual.source, value: dual.value }
      }
    }

    if (!gatewayRecord) {
      try {
        gatewayRecord = await getGatewayRecord()
      } catch {
        gatewayRecord = {}
      }
    }

    const fallbackKey =
      key === 'persona.name'
        ? PERSONA_GATEWAY_FALLBACK_KEYS.name
        : key === 'persona.prompt'
          ? PERSONA_GATEWAY_FALLBACK_KEYS.prompt
          : PERSONA_GATEWAY_FALLBACK_KEYS.systemPrompt
    const gatewayValue = pickString(gatewayRecord, fallbackKey)

    return { source: 'gateway', value: gatewayValue }
  }

  const nameRead = await readValue('persona.name')
  const promptRead = await readValue('persona.prompt')
  const systemRead = await readValue('system_prompt')

  if (nameRead.value === undefined && promptRead.value === undefined && systemRead.value === undefined) {
    throw new Error('assistant persona unavailable: neither Hub nor gateway returned a persona value')
  }

  const name = nameRead.value ?? ''
  const prompt = promptRead.value ?? ''
  const systemPrompt = systemRead.value ?? ''
  const { summary, summarySource } = summarizePersona(prompt, systemPrompt)
  // 整体 source 以 persona.name 的来源为准：人名是身份标识键；即使
  // prompt / system_prompt 来自 Hub，只要 name 来自 gateway，整体仍为 gateway。
  const source: 'gateway' | 'hub' = nameRead.source

  return {
    name,
    prompt,
    systemPrompt,
    summary,
    summarySource,
    source,
    versions: hubReachable
      ? {
          name: hubVersions['persona.name'],
          prompt: hubVersions['persona.prompt'],
          systemPrompt: hubVersions['system_prompt']
        }
      : {},
    updatedAt: hubReachable
      ? {
          name: hubUpdatedAt['persona.name'],
          prompt: hubUpdatedAt['persona.prompt'],
          systemPrompt: hubUpdatedAt['system_prompt']
        }
      : {}
  }
}

export interface SaveAssistantPersonaInput {
  name: string
  prompt: string
}

export interface SaveAssistantPersonaResult {
  /** 本次实际写了的键（没变的键不写）。 */
  writtenKeys: PersonaKey[]
  versions: { name?: number; prompt?: number }
}

/**
 * 保存人设：只写全局（人设 `overridable: false`，不允许 desktop 覆盖），
 * 先写 `persona.name` 再写 `persona.prompt`，没变的键不写。写时主进程
 * 先增量拉取对齐版本号再带 `base_version` 写（见
 * `electron/hub-config-sync.ts` 的 `putValue`）；真并发时 Hub 返回 409，
 * 这里把 IPC 序列化后的冲突还原成 `HubConfigConflict` 抛给界面二选一，
 * 绝不静默覆盖。
 *
 * 二选一的语义（界面 `ConflictDialog` 用）：
 * - “保留我的修改”：再调一次本函数 —— 服务端已拉到新版本，重带新的
 *   `base_version` 写即为最后写入胜出；若期间又有人写，会再次 409。
 * - “用 Hub 的值”：丢弃本地编辑，调 `getAssistantPersona` 重读。
 */
export async function saveAssistantPersona(
  input: SaveAssistantPersonaInput,
  current: AssistantPersona,
  deps: AssistantPersonaDeps = {}
): Promise<SaveAssistantPersonaResult> {
  const writeDual =
    deps.writeDual || ((key: string, value: string) => writeHubConfigValueDual(key, value, 'global'))

  const writtenKeys: PersonaKey[] = []
  const versions: { name?: number; prompt?: number } = {}

  const writeKey = async (key: PersonaKey, value: string): Promise<void> => {
    try {
      const result = await writeDual(key, value)

      writtenKeys.push(key)

      if (key === 'persona.name') {
        versions.name = result.hub.version
      } else {
        versions.prompt = result.hub.version
      }
    } catch (error) {
      const conflict = parseHubConfigConflict(error)

      if (conflict) {
        // 抛还原后的冲突（含服务端值/版本/更新人），界面据此二选一。
        throw new AssistantPersonaConflictError(conflict)
      }

      throw error
    }
  }

  if (input.name !== current.name) {
    await writeKey('persona.name', input.name)
  }

  if (input.prompt !== current.prompt) {
    await writeKey('persona.prompt', input.prompt)
  }

  return { writtenKeys, versions }
}

export class AssistantPersonaConflictError extends Error {
  conflict: HubConfigConflict

  constructor(conflict: HubConfigConflict) {
    super(`assistant persona conflict on ${conflict.key}: server is at version ${conflict.serverVersion}`)
    this.name = 'AssistantPersonaConflictError'
    this.conflict = conflict
  }
}

// ---------------------------------------------------------------------------
// 记忆（只读，与 §3 共用接口）
// ---------------------------------------------------------------------------

export interface AssistantMemoryEntry {
  /** Hub 记忆条目 id（展示与点开详情用，不用于编辑/删除——本轮不做）。 */
  id: string
  /** 条目摘要（正文过长时 Hub 侧截断，桌面不拼接全文）。 */
  summary: string
  /** 来源端：写下这条记忆的渠道，如 `desktop` / `web` / `android` / `feishu`。 */
  channel: string
  /** 写下时间（unix 毫秒）。 */
  createdAt: number
  /** 记忆所属身份，如 `desktop:zhuxice`（跨端取数时的归属说明）。 */
  identityId?: string
}

export interface AssistantMemoryResult {
  entries: AssistantMemoryEntry[]
  /** 取到条目的来源；目前只有 Hub（`memory.enabled` 关时 Hub 不记新条目）。 */
  source: 'hub'
  fetchedAt: number
}

/**
 * 记忆检索不可用：桥不存在（§3 未落地）或 Hub 明确拒绝。
 * 界面据此显示“未接入/不可用”，不把空列表假装成“没有记忆”。
 */
export class AssistantMemoryUnavailableError extends Error {
  code: 'hub-memory-unavailable'

  constructor(message = 'Hub memory retrieval is not available') {
    super(message)
    this.name = 'AssistantMemoryUnavailableError'
    this.code = 'hub-memory-unavailable'
  }
}

type HubMemoryBridge = {
  recent?: (payload: { limit: number }) => Promise<{ entries: AssistantMemoryEntry[] }>
}

export interface AssistantMemoryDeps {
  /** §3 的 Hub 记忆检索入口（默认读 preload 的 `hubMemory` 桥，未实现时抛不可用）。 */
  recent?: (limit: number) => Promise<{ entries: AssistantMemoryEntry[] }>
}

function defaultMemoryRecent(limit: number): Promise<{ entries: AssistantMemoryEntry[] }> {
  const bridge = (window as unknown as { hermesDesktop?: { hubMemory?: HubMemoryBridge } }).hermesDesktop?.hubMemory

  if (!bridge?.recent) {
    return Promise.reject(
      new AssistantMemoryUnavailableError(
        'Hub memory retrieval bridge is not implemented yet (§3): Hub has no memory-recent route in main'
      )
    )
  }

  return bridge.recent({ limit })
}

/** 最近记忆条目（只读，先不做编辑/删除）。默认取 8 条。 */
export async function getRecentAssistantMemories(
  limit = 8,
  deps: AssistantMemoryDeps = {}
): Promise<AssistantMemoryResult> {
  const recent = deps.recent || defaultMemoryRecent
  const { entries } = await recent(limit)

  return { entries: entries.slice(0, limit), source: 'hub', fetchedAt: Date.now() }
}

// ---------------------------------------------------------------------------
// 连接状态
// ---------------------------------------------------------------------------

export type AssistantEndpoint = 'cloud' | 'local' | 'unknown'

/**
 * 当前会话在本桌面的写状态。注意：这不是 §2 的 Hub 租约——租约服务
 * 未落地，桌面没有“持有租约”的概念；`held` 只表示当前会话可写，
 * `read-only` 表示当前会话已被标为只读转录（如无归属会话的恢复态），
 * `unknown` 表示没有当前会话。
 */
export type AssistantHoldState = 'held' | 'read-only' | 'unknown'

export interface AssistantConnection {
  endpoint: AssistantEndpoint
  /** 端点值的来源：Hub 生效的 `runtime.default_mode`，或未知。 */
  endpointSource: 'hub' | 'unknown'
  holdState: AssistantHoldState
  /** 持有/只读的说明文字（界面直接展示）。 */
  holdDetail: string
  hubConfigured: boolean
  hubLastSyncAt: number | null
  hubLastError: string | null
}

export interface AssistantConnectionDeps {
  readDual?: (key: string) => Promise<{ source: 'gateway' | 'hub'; value: unknown }>
  getStatus?: () => Promise<{ configured: boolean; lastSyncAt: number; lastError: string | null }>
  /** 当前聚焦会话 id；没有时持有态为 unknown。 */
  focusedSessionId?: string | null
  /** 当前聚焦会话是否只读（`isStoredTranscriptReadOnly` 的结论，由调用方传入）。 */
  isFocusedReadOnly?: boolean
}

export async function getAssistantConnection(deps: AssistantConnectionDeps = {}): Promise<AssistantConnection> {
  const readDual = deps.readDual || ((key: string) => readHubConfigValueDual(key))
  const getStatus = deps.getStatus || getHubConfigStatus

  let endpoint: AssistantEndpoint = 'unknown'
  let endpointSource: 'hub' | 'unknown' = 'unknown'

  try {
    const mode = await readDual('runtime.default_mode')

    if (mode.value === 'local' || mode.value === 'cloud') {
      endpoint = mode.value
      endpointSource = 'hub'
    }
  } catch {
    // 读不到就 unknown，不猜。
  }

  let hubConfigured = false
  let hubLastSyncAt: number | null = null
  let hubLastError: string | null = null

  try {
    const status = await getStatus()

    hubConfigured = status.configured
    hubLastSyncAt = status.lastSyncAt || null
    hubLastError = status.lastError
  } catch {
    hubConfigured = false
  }

  const focusedSessionId = deps.focusedSessionId ?? null
  let holdState: AssistantHoldState = 'unknown'
  let holdDetail = '没有当前会话'

  if (focusedSessionId) {
    if (deps.isFocusedReadOnly) {
      holdState = 'read-only'
      holdDetail = '当前会话只读（无归属会话的转录恢复态，不可写入）'
    } else {
      holdState = 'held'
      holdDetail = '当前会话由本端持有，可写入'
    }
  }

  return { endpoint, endpointSource, holdState, holdDetail, hubConfigured, hubLastSyncAt, hubLastError }
}

// ---------------------------------------------------------------------------
// Token 用量摘要（复用 §1.2.6 热力图的数据形状，摘要只放今日/本周）
// ---------------------------------------------------------------------------

export interface TokenUsageDay {
  /** 日期 `YYYY-MM-DD`（热力图一格）。 */
  date: string
  tokens: number
}

/**
 * 用量摘要。`status: 'ready'` 时 `days` 为 53×7 的每日用量（热力图详情
 * 的数据源）；`unavailable` 时不含任何数字 —— 原型里的数字是写死的
 * 演示数据，绝不能当成真实用量展示。
 */
export type TokenUsageSummary =
  | {
      status: 'ready'
      /** 今日总量（tokens）。 */
      todayTokens: number
      /** 本周总量（tokens）。 */
      weekTokens: number
      inputTokens: number
      outputTokens: number
      cachedTokens: number
      /** 范围说明，如 `12月3日 · 较昨日 +12%`（后端给，桌面不算）。 */
      rangeLabel: string
      days: TokenUsageDay[]
      fetchedAt: number
    }
  | { status: 'unavailable'; reason: string }

export interface TokenUsageDeps {
  /** 用量统计后端（§1.2.6 热力图数据源的真实实现；未接入时默认不可用）。 */
  getSummary?: () => Promise<TokenUsageSummary>
}

/** 热力格颜色档位（0–4，颜色越深当天用量越高；与原型 `lv0–lv4` 一致）。 */
export function usageLevel(tokens: number, maxTokens: number): 0 | 1 | 2 | 3 | 4 {
  if (!maxTokens || maxTokens <= 0 || tokens <= 0) {
    return 0
  }

  const ratio = tokens / maxTokens

  if (ratio > 0.8) {
    return 4
  }

  if (ratio > 0.6) {
    return 3
  }

  if (ratio > 0.4) {
    return 2
  }

  if (ratio > 0.2) {
    return 1
  }

  return 0
}

export async function getTokenUsageSummary(deps: TokenUsageDeps = {}): Promise<TokenUsageSummary> {
  if (deps.getSummary) {
    return deps.getSummary()
  }

  return {
    status: 'unavailable',
    reason: '用量统计后端未接入：§1.2.6 热力图只有原型演示数据，main 里没有真实的每日用量来源'
  }
}

// ---------------------------------------------------------------------------
// 当前会话用量（真实来源：聚焦会话 `ClientSessionState.usage`，即 gateway
// `tui_gateway _get_usage` 的当次会话累计统计；与上面的“每日用量”是两回事，
// 助手侧栏的 Token 摘要先展示这一份真实数据，每日热力图等后端落地再接）
// ---------------------------------------------------------------------------

export interface SessionTokenUsage {
  totalTokens: number
  inputTokens: number
  outputTokens: number
  calls: number
  costUsd?: number
  contextUsed?: number
  contextMax?: number
  contextPercent?: number
  cacheHitPct?: number
}

export function sessionTokenUsageFromStats(usage: Partial<UsageStats> | null | undefined): SessionTokenUsage | null {
  if (!usage) {
    return null
  }

  const input = typeof usage.input === 'number' ? usage.input : 0
  const output = typeof usage.output === 'number' ? usage.output : 0
  const total = typeof usage.total === 'number' ? usage.total : input + output

  if (total === 0 && (typeof usage.calls !== 'number' || usage.calls === 0)) {
    return null
  }

  return {
    totalTokens: total,
    inputTokens: input,
    outputTokens: output,
    calls: typeof usage.calls === 'number' ? usage.calls : 0,
    ...(typeof usage.cost_usd === 'number' ? { costUsd: usage.cost_usd } : {}),
    ...(typeof usage.context_used === 'number' ? { contextUsed: usage.context_used } : {}),
    ...(typeof usage.context_max === 'number' ? { contextMax: usage.context_max } : {}),
    ...(typeof usage.context_percent === 'number' ? { contextPercent: usage.context_percent } : {}),
    ...(typeof usage.cache_hit_pct === 'number' ? { cacheHitPct: usage.cache_hit_pct } : {})
  }
}

export interface SessionTokenUsageDeps {
  /** 聚焦会话的累计用量（`ClientSessionState.usage`，由调用方从会话状态里读，见 assistant.tsx）。 */
  getSessionUsage?: () => Partial<UsageStats> | null | undefined
}

/** 当前聚焦会话的用量；没有聚焦会话或后端未报用量时返回 `null`（不编数字）。 */
export function getSessionTokenUsage(deps: SessionTokenUsageDeps = {}): SessionTokenUsage | null {
  if (!deps.getSessionUsage) {
    return null
  }

  return sessionTokenUsageFromStats(deps.getSessionUsage())
}

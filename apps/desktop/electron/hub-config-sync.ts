/**
 * hub-config-sync.ts — Hermes 配置同步 Phase 2（桌面线，主进程侧）。
 *
 * 这里的 "Hub" 是 Johnson 的 Hermes Hub 服务器（FastAPI，`/api/config`，
 * Phase 1 已合进 zerox-core/zeroxcore-archive main），不是桌面代码里常说的
 * Skills Hub，也不是 Nous 托管站点的 "Hub"。桌面只和 Hub 说话，不和其它
 * 端直连；Hub 是唯一权威，本地缓存只用于离线可用与启动加速。
 *
 * 本模块刻意不 `import 'electron'`（与 native-token-store.ts 同一模式），
 * 所以整条同步路径（REST 客户端、SSE 解析、缓存/水印、重连）都能在
 * electron vitest 工程里用注入的 fetch/fs 测，不用启动 Electron。
 * Electron 耦合的一半（ipcMain 注册、safeStorage、userData 路径、向全部
 * 窗口广播）住在 hub-config-sync-ipc.ts；接线点在 electron/entry.ts。
 *
 * 安全红线：
 * - owner token 只活在主进程，经 safeStorage 加密落盘（见
 *   hub-config-token-store.ts），绝不进渲染器、localStorage 或日志。
 * - 密钥明文只走 `/api/config/secrets[/<provider>]` 单独通道，不进
 *   config 缓存、不进 SSE、不进日志；缓存写入前会过滤 `secret.*` 键。
 * - SSE 只推轻通知（key + 新 version），收到方再用 /changes 增量拉取。
 * - 409 冲突不静默覆盖：写失败把服务端值带回给调用方，由界面提示二选一。
 */

// ---------------------------------------------------------------------------
// 常量与类型
// ---------------------------------------------------------------------------

/** 本端在 Hub 里的渠道名。desktop 固定对应默认 gateway profile，不跟随
 *  设置页的 profile 切换（Phase 2 已定决策）。 */
export const HUB_CONFIG_CHANNEL = 'desktop'

/** Hub `/api/config` 的基础路径（不含 host）。 */
export const HUB_CONFIG_API_PREFIX = '/api/config'

/** 记忆开关全局独占：关记忆必须全局生效，不能做渠道覆盖（Hub 同样拒绝）。 */
export const HUB_GLOBAL_ONLY_KEYS: readonly string[] = ['memory.enabled', 'memory.cross_channel']

export type HubConfigValue = boolean | number | string | string[] | null

export interface HubEffectiveConfig {
  account: string
  channel: string
  config: Record<string, HubConfigValue>
  versions: Record<string, number>
  updated_at: Record<string, number>
  /** 每键生效值来源（'global' | 'channel'）；Hub 全量接口本身不带，
   *  由 IPC 层从缓存的 scopes 补上，未知时缺省（界面按全局展示）。 */
  scopes?: Record<string, string>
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
}

export interface HubConflictDetail {
  error: string
  key: string
  server_value: HubConfigValue
  server_version: number
  updated_at: number
  updated_by: string
}

/** SSE `config` 事件的轻通知：只有 key 与新 version，没有配置正文。 */
export interface HubConfigEvent {
  history_id: number
  key: string
  scope: string
  type: 'config'
  updated_at: number
  version: number
}

export type HubStreamEvent = HubConfigEvent | { type: 'close' }

/** 持久化缓存：最近一次拉到的生效快照 + 各键版本 + 水印。 */
export interface HubConfigCache {
  /** max(updated_at)，/changes 的 since 水印（unix 秒）。 */
  since: number
  /** 已见的最大 config_history id，SSE 重连的 after_id。 */
  lastHistoryId: number
  config: Record<string, HubConfigValue>
  versions: Record<string, number>
  updated_at: Record<string, number>
  /**
   * 每键生效值来自哪一行（'global' | 'channel'）。/changes 会带 scope，
   * effective 全量不带。写回时必须用对应行的版本号做 base_version，
   * 否则会拿覆盖行的版本去写全局行（或反过来）而误触发 409。
   */
  scopes: Record<string, string>
  fetchedAt: number
}

export function emptyHubConfigCache(): HubConfigCache {
  return { since: 0, lastHistoryId: 0, config: {}, versions: {}, updated_at: {}, scopes: {}, fetchedAt: 0 }
}

// ---------------------------------------------------------------------------
// 错误
// ---------------------------------------------------------------------------

export class HubConfigError extends Error {
  statusCode: number

  constructor(message: string, statusCode = 0) {
    super(message)
    this.name = 'HubConfigError'
    this.statusCode = statusCode
  }
}

export class HubConfigAuthError extends HubConfigError {
  constructor(message = 'Hub config auth failed (401/403): owner token missing, invalid, or not the bound owner') {
    super(message, 401)
    this.name = 'HubConfigAuthError'
  }
}

export class HubConfigValidationError extends HubConfigError {
  constructor(message: string) {
    super(message, 400)
    this.name = 'HubConfigValidationError'
  }
}

export class HubConfigConflictError extends HubConfigError {
  detail: HubConflictDetail

  constructor(detail: HubConflictDetail) {
    super(`Hub config conflict on ${detail.key}: server is at version ${detail.server_version}`, 409)
    this.name = 'HubConfigConflictError'
    this.detail = detail
  }
}

/**
 * IPC 序列化用的 409 前缀。Electron 的 `ipcRenderer.invoke` 只把 handler
 * 抛出的 Error 的 message 带回渲染器，`HubConfigConflictError.detail`
 * 会丢，所以 IPC 层（`hub-config-sync-ipc.ts`）在 409 时改抛 message 为
 * `HUB_CONFIG_CONFLICT:` + detail JSON 的普通 Error；渲染器
 * `src/api/hub-config.ts` 的 `parseHubConfigConflict` 还原。字面量两侧
 * 各一份（渲染器不 import 主进程模块），两侧单测共同锁定。
 */
export const HUB_CONFIG_CONFLICT_PREFIX = 'HUB_CONFIG_CONFLICT:'

export function formatHubConfigConflictMessage(detail: HubConflictDetail): string {
  return `${HUB_CONFIG_CONFLICT_PREFIX}${JSON.stringify(detail)}`
}

// ---------------------------------------------------------------------------
// 客户端字段级校验（与 Hub hub/config_sync.py 的 validate_config_value
// 保持一致；这只是调用前拦截，Hub 仍是最终校验方，非法值以 Hub 的 400 为准）
// ---------------------------------------------------------------------------

const KNOWN_KEY_PATTERN = /^[A-Za-z0-9_.-]+$/
const TOOL_KEY_PATTERN = /^tools\.([A-Za-z0-9_-]+)\.enabled$/

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && !Number.isNaN(value)
}

/**
 * 校验一个 Hub 配置键值。非法直接抛 HubConfigValidationError，不发请求。
 * 未知键同样拒绝：避免一端写错键、四端跟着错。
 */
export function validateHubConfigValue(key: string, value: unknown): void {
  if (typeof key !== 'string' || !KNOWN_KEY_PATTERN.test(key)) {
    throw new HubConfigValidationError(`invalid key: ${String(key)}`)
  }

  switch (key) {
    case 'model.provider':
      if (typeof value !== 'string' || !value.trim() || value.length > 128) {
        throw new HubConfigValidationError('model.provider must be a non-empty string')
      }

      return

    case 'model.name':
      if (typeof value !== 'string' || !value.trim() || value.length > 256) {
        throw new HubConfigValidationError('model.name must be a non-empty string')
      }

      return

    case 'model.fallback':

    case 'model.endpoint_id':
      if (typeof value !== 'string' || value.length > 256) {
        throw new HubConfigValidationError(`${key} must be a string`)
      }

      return

    case 'endpoint.base_url':
      if (typeof value !== 'string' || !(value.startsWith('http://') || value.startsWith('https://'))) {
        throw new HubConfigValidationError('endpoint.base_url must start with http:// or https://')
      }

      return

    case 'endpoint.timeout':
      if (!isNumber(value) || value < 1 || value > 600) {
        throw new HubConfigValidationError('endpoint.timeout must be a number in [1, 600]')
      }

      return

    case 'generation.temperature':
      if (!isNumber(value) || value < 0 || value > 2) {
        throw new HubConfigValidationError('generation.temperature must be a number in [0, 2]')
      }

      return

    case 'generation.max_tokens':
      if (!isNumber(value) || !Number.isInteger(value) || value < 1 || value > 200000) {
        throw new HubConfigValidationError('generation.max_tokens must be an int in [1, 200000]')
      }

      return

    case 'generation.top_p':
      if (!isNumber(value) || value < 0 || value > 1) {
        throw new HubConfigValidationError('generation.top_p must be a number in [0, 1]')
      }

      return

    case 'skills.enabled':
      if (!Array.isArray(value) || value.some(v => typeof v !== 'string')) {
        throw new HubConfigValidationError('skills.enabled must be a list of strings')
      }

      return

    case 'persona.name':
      if (typeof value !== 'string' || value.length > 128) {
        throw new HubConfigValidationError('persona.name must be a string (<=128 chars)')
      }

      return

    case 'persona.prompt':

    case 'system_prompt':
      if (typeof value !== 'string') {
        throw new HubConfigValidationError(`${key} must be a string`)
      }

      return

    case 'memory.enabled':

    case 'memory.cross_channel':
      if (typeof value !== 'boolean') {
        throw new HubConfigValidationError(`${key} must be a boolean`)
      }

      return

    case 'runtime.default_mode':
      if (value !== 'local' && value !== 'cloud') {
        throw new HubConfigValidationError("runtime.default_mode must be 'local' or 'cloud'")
      }

      return

    default:
      if (TOOL_KEY_PATTERN.test(key)) {
        if (typeof value !== 'boolean') {
          throw new HubConfigValidationError(`${key} must be a boolean`)
        }

        return
      }

      throw new HubConfigValidationError(`unknown_key: ${key}`)
  }
}

// ---------------------------------------------------------------------------
// SSE 解析（纯函数，可单测）
// ---------------------------------------------------------------------------

/**
 * 把一段 SSE 文本流切成事件。注释行（`:` 开头，心跳 ping）与空行忽略；
 * 只有 `event: config` + `data: {...}` 的块才产出 HubConfigEvent，
 * `event: close` 产出关闭事件。data 不是合法 JSON 时整块丢弃，不抛错。
 */
export function parseHubSseBuffer(text: string): HubStreamEvent[] {
  const events: HubStreamEvent[] = []

  for (const block of text.split('\n\n')) {
    if (!block.trim()) {
      continue
    }

    let eventName = ''
    const dataLines: string[] = []

    for (const line of block.split('\n')) {
      if (line.startsWith(':')) {
        continue
      }

      if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice('data:'.length).trim())
      }
    }

    if (eventName === 'close') {
      events.push({ type: 'close' })

      continue
    }

    if (eventName !== 'config' || dataLines.length === 0) {
      continue
    }

    try {
      const payload = JSON.parse(dataLines.join('\n')) as Partial<HubConfigEvent>

      if (typeof payload.key === 'string' && typeof payload.version === 'number') {
        events.push({
          type: 'config',
          key: payload.key,
          version: payload.version,
          scope: typeof payload.scope === 'string' ? payload.scope : '',
          updated_at: typeof payload.updated_at === 'number' ? payload.updated_at : 0,
          history_id: typeof payload.history_id === 'number' ? payload.history_id : 0
        })
      }
    } catch {
      // 破损事件丢弃：增量拉取仍会以水印补齐，不靠单条事件保正确性。
    }
  }

  return events
}

// ---------------------------------------------------------------------------
// REST 客户端
// ---------------------------------------------------------------------------

export interface HubConfigClientDeps {
  /** Hub 根地址，如 `https://hub.example.com`，不带尾部斜杠。 */
  baseUrl: string
  /** 每次请求现取 owner token；token 本身由调用方保管，本模块不存。 */
  getToken: () => string | null
  /** 注入点：默认 global fetch，单测可换假实现。 */
  fetchFn?: typeof fetch
  channel?: string
}

type FetchFn = (url: string, init?: Record<string, unknown>) => Promise<{
  ok: boolean
  status: number
  text: () => Promise<string>
  body?: {
    getReader: () => {
      read: () => Promise<{ done: boolean; value?: Uint8Array }>
      // stop() 的 abort 用它打断挂起的 read()，否则 start() 退不出循环。
      cancel: () => Promise<void>
    }
  } | null
}>

/**
 * 与 Hub `/api/config` 对话的最小客户端。只做 Hub 协议，不懂 gateway：
 * gateway 侧的落盘（POST /api/model/set、PUT /api/config(gateway)、
 * PUT /api/skills/toggle）由渲染器 src/api/hub-config.ts 做双写。
 */
export class HubConfigClient {
  private readonly baseUrl: string
  private readonly channel: string
  private readonly getToken: () => string | null
  private readonly fetchFn: FetchFn

  constructor(deps: HubConfigClientDeps) {
    this.baseUrl = deps.baseUrl.replace(/\/+$/, '')
    this.channel = deps.channel || HUB_CONFIG_CHANNEL
    this.getToken = deps.getToken
    this.fetchFn = (deps.fetchFn || fetch) as unknown as FetchFn

    if (!this.baseUrl) {
      throw new HubConfigError('Hub base URL is not configured')
    }
  }

  private async request<T>(path: string, init: { body?: unknown; method?: string } = {}): Promise<T> {
    const token = this.getToken()

    if (!token) {
      throw new HubConfigAuthError('Hub owner token is not configured')
    }

    const response = await this.fetchFn(`${this.baseUrl}${path}`, {
      method: init.method || 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {})
    })

    const text = await response.text()

    if (response.status === 401 || response.status === 403) {
      throw new HubConfigAuthError()
    }

    if (response.status === 409) {
      try {
        const parsed = JSON.parse(text) as { detail?: HubConflictDetail }

        if (parsed.detail && typeof parsed.detail.server_version === 'number') {
          throw new HubConfigConflictError(parsed.detail)
        }
      } catch (error) {
        if (error instanceof HubConfigConflictError) {
          throw error
        }
      }

      throw new HubConfigError(`Hub version conflict: ${text}`, 409)
    }

    if (!response.ok) {
      throw new HubConfigError(`Hub request failed (${response.status}): ${text.slice(0, 300)}`, response.status)
    }

    try {
      return JSON.parse(text) as T
    } catch {
      throw new HubConfigError(`Hub returned non-JSON for ${path}`)
    }
  }

  getEffective(): Promise<HubEffectiveConfig> {
    return this.request<HubEffectiveConfig>(
      `${HUB_CONFIG_API_PREFIX}/effective?channel=${encodeURIComponent(this.channel)}`
    )
  }

  getChanges(since: number): Promise<{ changes: HubChangeItem[]; server_now: number }> {
    return this.request<{ changes: HubChangeItem[]; server_now: number }>(
      `${HUB_CONFIG_API_PREFIX}/changes?since=${encodeURIComponent(String(since))}&channel=${encodeURIComponent(this.channel)}`
    )
  }

  async putGlobal(key: string, value: HubConfigValue, baseVersion?: number): Promise<HubPutResult> {
    validateHubConfigValue(key, value)

    return this.request<HubPutResult>(`${HUB_CONFIG_API_PREFIX}/global`, {
      method: 'PUT',
      body: { key, value, ...(baseVersion === undefined ? {} : { base_version: baseVersion }) }
    })
  }

  async putOverride(key: string, value: HubConfigValue, baseVersion?: number): Promise<HubPutResult> {
    if ((HUB_GLOBAL_ONLY_KEYS as readonly string[]).includes(key)) {
      throw new HubConfigValidationError(`${key} is global-only and cannot be overridden`)
    }

    validateHubConfigValue(key, value)

    return this.request<HubPutResult>(`${HUB_CONFIG_API_PREFIX}/override`, {
      method: 'PUT',
      body: { key, value, channel: this.channel, ...(baseVersion === undefined ? {} : { base_version: baseVersion }) }
    })
  }

  deleteOverride(key: string, baseVersion?: number): Promise<{ deleted: boolean; key: string; version: number }> {
    const query = new URLSearchParams({ channel: this.channel, key })

    if (baseVersion !== undefined) {
      query.set('base_version', String(baseVersion))
    }

    return this.request<{ deleted: boolean; key: string; version: number }>(
      `${HUB_CONFIG_API_PREFIX}/override?${query.toString()}`,
      { method: 'DELETE' }
    )
  }

  getHistory(key: string): Promise<{ history: unknown[]; key: string }> {
    return this.request<{ history: unknown[]; key: string }>(
      `${HUB_CONFIG_API_PREFIX}/history?key=${encodeURIComponent(key)}`
    )
  }

  listSecrets(): Promise<{ secrets: HubSecretInfo[] }> {
    return this.request<{ secrets: HubSecretInfo[] }>(`${HUB_CONFIG_API_PREFIX}/secrets`)
  }

  /**
   * 写密钥：只走加密通道。调用方传进来的明文只在本次请求内存里出现，
   * 本模块不记日志、不缓存。成功后 Hub 会经 SSE 通知其它端来取。
   */
  putSecret(provider: string, apiKey: string): Promise<HubSecretInfo> {
    if (!/^[A-Za-z0-9_-]+$/.test(provider || '')) {
      throw new HubConfigValidationError(`invalid provider: ${String(provider)}`)
    }

    if (!apiKey || !apiKey.trim()) {
      throw new HubConfigValidationError('api_key required')
    }

    return this.request<HubSecretInfo>(`${HUB_CONFIG_API_PREFIX}/secrets`, {
      method: 'PUT',
      body: { provider, api_key: apiKey }
    })
  }

  /** 取单个密钥明文：仅内存中使用，调用方绝不能落盘或写日志。 */
  getSecret(provider: string): Promise<{ api_key: string; key_hint: string; provider: string; version: number }> {
    return this.request<{ api_key: string; key_hint: string; provider: string; version: number }>(
      `${HUB_CONFIG_API_PREFIX}/secrets/${encodeURIComponent(provider)}`
    )
  }

  /**
   * 打开 SSE 流。Hub 300 秒后会发 `close` 事件主动断开，调用方重连即可；
   * 每次重连都带上 after_id，Hub 会先补发 after_id 之后的事件。
   * 返回一个异步迭代器：产出解析后的事件，流结束即结束。
   */
  async *streamEvents(afterId: number, signal?: AbortSignal): AsyncGenerator<HubStreamEvent> {
    const token = this.getToken()

    if (!token) {
      throw new HubConfigAuthError('Hub owner token is not configured')
    }

    const url =
      `${this.baseUrl}${HUB_CONFIG_API_PREFIX}/stream?channel=${encodeURIComponent(this.channel)}` +
      `&after_id=${encodeURIComponent(String(afterId))}`

    const response = await this.fetchFn(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
      ...(signal ? { signal } : {})
    })

    if (response.status === 401 || response.status === 403) {
      throw new HubConfigAuthError()
    }

    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => '')

      throw new HubConfigError(`Hub SSE stream failed (${response.status}): ${text.slice(0, 200)}`, response.status)
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    // stop() 发出的 abort 必须能打断一次挂起的 read()，否则 start() 退不出。
    if (signal) {
      signal.addEventListener(
        'abort',
        () => {
          reader.cancel().catch(() => undefined)
        },
        { once: true }
      )
    }

    try {
      for (;;) {
        const { done, value } = await reader.read()

        if (done) {
          break
        }

        buffer += decoder.decode(value, { stream: true })

        const boundary = buffer.lastIndexOf('\n\n')

        if (boundary < 0) {
          continue
        }

        const complete = buffer.slice(0, boundary + 2)
        buffer = buffer.slice(boundary + 2)

        for (const event of parseHubSseBuffer(complete)) {
          yield event

          if (event.type === 'close') {
            return
          }
        }
      }
    } finally {
      try {
        await reader.cancel()
      } catch {
        // 流已结束或已取消，无需处理。
      }
    }

    for (const event of parseHubSseBuffer(buffer)) {
      yield event
    }
  }
}

// ---------------------------------------------------------------------------
// 缓存（注入式 IO，单测不用碰磁盘；生产由 ipc 层接 userData 下的文件）
// ---------------------------------------------------------------------------

export interface HubConfigCacheIo {
  readText: () => string | null
  writeText: (text: string) => void
}

function stripSecrets(config: Record<string, HubConfigValue>): Record<string, HubConfigValue> {
  return Object.fromEntries(Object.entries(config).filter(([key]) => !key.startsWith('secret.')))
}

export function readHubConfigCache(io: HubConfigCacheIo): HubConfigCache {
  try {
    const raw = io.readText()

    if (!raw) {
      return emptyHubConfigCache()
    }

    const parsed = JSON.parse(raw) as Partial<HubConfigCache>

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return emptyHubConfigCache()
    }

    return {
      since: typeof parsed.since === 'number' ? parsed.since : 0,
      lastHistoryId: typeof parsed.lastHistoryId === 'number' ? parsed.lastHistoryId : 0,
      config: stripSecrets(parsed.config && typeof parsed.config === 'object' ? parsed.config : {}),
      versions: parsed.versions && typeof parsed.versions === 'object' ? parsed.versions : {},
      updated_at: parsed.updated_at && typeof parsed.updated_at === 'object' ? parsed.updated_at : {},
      scopes: parsed.scopes && typeof parsed.scopes === 'object' ? parsed.scopes : {},
      fetchedAt: typeof parsed.fetchedAt === 'number' ? parsed.fetchedAt : 0
    }
  } catch {
    // 损坏的缓存当作没有：下次拉取会以 Hub 为准重建，不阻塞启动。
    return emptyHubConfigCache()
  }
}

export function writeHubConfigCache(io: HubConfigCacheIo, cache: HubConfigCache): void {
  const safe: HubConfigCache = {
    ...cache,
    // 纵深防御：即使上游某天把 secret 键塞进 effective，也绝不落盘。
    config: stripSecrets(cache.config)
  }

  io.writeText(JSON.stringify(safe))
}

/** 把一次 effective 全量写进缓存（启动拉取 / 全量刷新用）。 */
export function cacheFromEffective(effective: HubEffectiveConfig, nowMs = Date.now()): HubConfigCache {
  const updatedAt = effective.updated_at || {}
  const since = Math.max(0, ...Object.values(updatedAt))

  return {
    since,
    lastHistoryId: 0,
    config: stripSecrets(effective.config || {}),
    versions: effective.versions || {},
    updated_at: updatedAt,
    // 全量接口不带 scope：scopes 保持未知，写回前由 pullChanges 补齐。
    scopes: {},
    fetchedAt: nowMs
  }
}

/** 把 /changes 的增量合并进缓存，并推进 since 水印与 history 游标。 */
export function applyHubChangesToCache(
  cache: HubConfigCache,
  changes: HubChangeItem[],
  lastHistoryId: number
): { cache: HubConfigCache; changedKeys: string[] } {
  const next: HubConfigCache = {
    since: cache.since,
    lastHistoryId: Math.max(cache.lastHistoryId, lastHistoryId),
    config: { ...cache.config },
    versions: { ...cache.versions },
    updated_at: { ...cache.updated_at },
    scopes: { ...cache.scopes },
    fetchedAt: Date.now()
  }

  const changedKeys: string[] = []

  for (const change of changes) {
    if (change.key.startsWith('secret.')) {
      continue
    }

    next.config[change.key] = change.value
    next.versions[change.key] = change.version
    next.updated_at[change.key] = change.updated_at
    next.scopes[change.key] = change.scope
    next.since = Math.max(next.since, change.updated_at)
    changedKeys.push(change.key)
  }

  return { cache: next, changedKeys }
}

// ---------------------------------------------------------------------------
// 服务：启动拉取 + SSE 在线推送 + 断线重连增量补齐
// ---------------------------------------------------------------------------

export interface HubConfigSyncServiceDeps {
  client: HubConfigClient
  cacheIo: HubConfigCacheIo
  /** 有变化时通知调用方（ipc 层广播给全部窗口，渲染器再落 gateway）。 */
  onChange: (changedKeys: string[], cache: HubConfigCache) => void
  onError?: (error: unknown) => void
  /** 注入点：默认 setTimeout，单测可换即时实现。 */
  sleep?: (ms: number) => Promise<void>
  /** 重连退避上限毫秒，默认 30_000。 */
  maxBackoffMs?: number
}

const SSE_RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000, 30000]

// Hub 的正常轮换是 ~300 秒一次 close。流活不到这个下限就结束，说明不是轮换
// 而是异常（代理秒掐、服务端立即 close），必须退避而不是立刻重连。
const SSE_MIN_HEALTHY_STREAM_MS = 5_000

export class HubConfigSyncService {
  private readonly client: HubConfigClient
  private readonly cacheIo: HubConfigCacheIo
  private readonly onChange: (changedKeys: string[], cache: HubConfigCache) => void
  private readonly onError: (error: unknown) => void
  private readonly sleep: (ms: number) => Promise<void>
  private readonly maxBackoffMs: number

  private cache: HubConfigCache
  private running = false
  private streamAbort: AbortController | null = null
  private lastSyncAt = 0
  private lastError: string | null = null

  constructor(deps: HubConfigSyncServiceDeps) {
    this.client = deps.client
    this.cacheIo = deps.cacheIo
    this.onChange = deps.onChange
    this.onError = deps.onError || (() => undefined)
    this.sleep = deps.sleep || (ms => new Promise(resolve => setTimeout(resolve, ms)))
    this.maxBackoffMs = deps.maxBackoffMs ?? 30000
    this.cache = readHubConfigCache(deps.cacheIo)
  }

  getCache(): HubConfigCache {
    return this.cache
  }

  getLastSyncAt(): number {
    return this.lastSyncAt
  }

  getLastError(): string | null {
    return this.lastError
  }

  private persist(): void {
    try {
      writeHubConfigCache(this.cacheIo, this.cache)
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.onError(error)
    }
  }

  /** 启动拉取：先以缓存秒开，再静默全量拉取，有变化就通知一次。 */
  async pullEffective(): Promise<HubEffectiveConfig> {
    const effective = await this.client.getEffective()
    const before = this.cache.config
    // 全量拉取不丢 SSE 游标：history id 只由流事件推进。
    const lastHistoryId = this.cache.lastHistoryId
    const oldVersions = this.cache.versions
    const oldScopes = this.cache.scopes
    this.cache = cacheFromEffective(effective)
    this.cache.lastHistoryId = lastHistoryId

    // 全量接口不带 scope：版本号没变的键沿用旧 scope，变了的等下次
    // pullChanges 补齐；写回前 putValue 也会先拉一次增量对齐。
    for (const [key, scope] of Object.entries(oldScopes)) {
      if (this.cache.versions[key] === oldVersions[key]) {
        this.cache.scopes[key] = scope
      }
    }

    this.lastSyncAt = Date.now()
    this.lastError = null
    this.persist()

    const changedKeys = Object.keys(effective.config || {}).filter(
      key => JSON.stringify(before[key]) !== JSON.stringify(effective.config[key])
    )

    if (changedKeys.length > 0) {
      this.onChange(changedKeys, this.cache)
    }

    return effective
  }

  /** 增量拉取：since 水印之后的变化，合并后推进水印。 */
  async pullChanges(): Promise<string[]> {
    const { changes } = await this.client.getChanges(this.cache.since)
    const { cache, changedKeys } = applyHubChangesToCache(this.cache, changes, this.cache.lastHistoryId)

    this.cache = cache
    this.lastSyncAt = Date.now()
    this.lastError = null
    this.persist()

    if (changedKeys.length > 0) {
      this.onChange(changedKeys, this.cache)
    }

    return changedKeys
  }

  /**
   * 写一个键（全局或本端覆盖），成功后更新本地缓存版本。
   * 写前先增量拉取，把 scope 与对应行的版本号对齐（见 HubConfigCache.scopes）；
   * scope 未知时不带 base_version 写（顺序写入直接生效），409 时原样抛出
   * HubConfigConflictError，调用方提示用户二选一。
   */
  async putValue(
    key: string,
    value: HubConfigValue,
    scope: 'channel' | 'global'
  ): Promise<HubPutResult> {
    try {
      await this.pullChanges()
    } catch (error) {
      // 拉取失败不阻塞写：用缓存里的版本尽力写，Hub 会做最终校验。
      this.onError(error)
    }

    const knownScope = this.cache.scopes[key]

    const baseVersion =
      scope === 'global'
        ? knownScope === 'global'
          ? this.cache.versions[key]
          : undefined
        : knownScope === 'channel'
          ? this.cache.versions[key]
          : 0

    const result =
      scope === 'channel'
        ? await this.client.putOverride(key, value, baseVersion)
        : await this.client.putGlobal(key, value, baseVersion)

    this.cache = {
      ...this.cache,
      config: { ...this.cache.config, [key]: value },
      versions: { ...this.cache.versions, [key]: result.version },
      updated_at: { ...this.cache.updated_at, [key]: Math.floor(Date.now() / 1000) },
      scopes: { ...this.cache.scopes, [key]: scope },
      fetchedAt: Date.now()
    }
    this.lastSyncAt = Date.now()
    this.persist()

    return result
  }

  /** 删除本端覆盖，回到全局值。没有覆盖行时 Hub 返回 404，原样抛出。 */
  async deleteOverride(key: string): Promise<{ deleted: boolean; key: string; version: number }> {
    try {
      await this.pullChanges()
    } catch (error) {
      this.onError(error)
    }

    const result = await this.client.deleteOverride(
      key,
      this.cache.scopes[key] === 'channel' ? this.cache.versions[key] : undefined
    )

    const { [key]: _dropped, ...restConfig } = this.cache.config
    const { [key]: _droppedVersion, ...restVersions } = this.cache.versions
    const { [key]: _droppedAt, ...restUpdatedAt } = this.cache.updated_at
    const { [key]: _droppedScope, ...restScopes } = this.cache.scopes

    this.cache = {
      ...this.cache,
      config: restConfig,
      versions: restVersions,
      updated_at: restUpdatedAt,
      scopes: restScopes,
      fetchedAt: Date.now()
    }
    this.lastSyncAt = Date.now()
    this.persist()

    // 删覆盖后生效值回到全局：重新拉一次全量，把全局值补回缓存。
    try {
      await this.pullEffective()
    } catch (error) {
      this.onError(error)
    }

    return result
  }

  /** 启动 SSE 循环：不断线重连，每次重连先增量补齐。永不抛错，只报 onError。 */
  async start(): Promise<void> {
    if (this.running) {
      return
    }

    this.running = true
    let delayIndex = 0

    try {
      await this.pullEffective()
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.onError(error)
    }

    while (this.running) {
      const streamStartedAt = Date.now()

      try {
        await this.runStreamOnce()

        if (!this.running) {
          break
        }

        // 流正常结束（Hub 300 秒主动 close）：先增量补齐，再重连。
        await this.pullChanges()

        // 只有「活够久」的流才算正常轮换，立刻重连；秒断的流（Hub 端异常、
        // 代理立刻掐、close 事件紧跟着来）若也立即重连就是全速空转——对 Hub
        // 形成自伤式请求风暴，事件循环被 SSE 解析和重试填满。秒断按错误退避。
        if (Date.now() - streamStartedAt >= SSE_MIN_HEALTHY_STREAM_MS) {
          delayIndex = 0

          continue
        }

        const shortDelay = Math.min(
          SSE_RECONNECT_DELAYS_MS[Math.min(delayIndex, SSE_RECONNECT_DELAYS_MS.length - 1)],
          this.maxBackoffMs
        )

        delayIndex += 1
        await this.sleep(shortDelay)

        // sleep 是注入点（单测换成即时实现）。只靠它不住宏任务队列让出时，
        // 秒断的流会让整个循环在微任务里空转：定时器、waitFor、stop() 全排不上，
        // 进程堆被 SSE 解析结果撑爆。这里补一次真实的宏任务让出。
        await new Promise(resolve => setTimeout(resolve, 0))

        if (!this.running) {
          break
        }
      } catch (error) {
        if (!this.running) {
          break
        }

        this.lastError = error instanceof Error ? error.message : String(error)
        this.onError(error)

        // 鉴权失败不空转重试：等下次 syncNow / 重新配置再启动。
        if (error instanceof HubConfigAuthError) {
          break
        }

        const delay = Math.min(
          SSE_RECONNECT_DELAYS_MS[Math.min(delayIndex, SSE_RECONNECT_DELAYS_MS.length - 1)],
          this.maxBackoffMs
        )

        delayIndex += 1
        await this.sleep(delay)

        if (!this.running) {
          break
        }

        // 重连前先增量补齐：推送只是加速，水印才是正确性的来源。
        try {
          await this.pullChanges()
        } catch (catchUpError) {
          this.lastError = catchUpError instanceof Error ? catchUpError.message : String(catchUpError)
          this.onError(catchUpError)
        }
      }
    }
  }

  private async runStreamOnce(): Promise<void> {
    this.streamAbort = new AbortController()
    let maxHistoryId = this.cache.lastHistoryId

    try {
      for await (const event of this.client.streamEvents(this.cache.lastHistoryId, this.streamAbort.signal)) {
        if (!this.running) {
          break
        }

        if (event.type === 'close') {
          break
        }

        maxHistoryId = Math.max(maxHistoryId, event.history_id)
        this.cache = { ...this.cache, lastHistoryId: maxHistoryId }
        this.persist()
        // 收到轻通知就增量拉取正文，不直接信任通知里的版本号。
        await this.pullChanges()
      }
    } finally {
      this.streamAbort = null
    }
  }

  stop(): void {
    this.running = false
    this.streamAbort?.abort()
  }
}

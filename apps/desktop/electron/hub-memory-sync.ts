/**
 * hub-memory-sync.ts — Hermes 记忆互通 §3（桌面线，主进程侧）。
 *
 * 这里的 "Hub" 是 Johnson 的 Hermes Hub 服务器（FastAPI，`/api/memory`，
 * 见 `apps/hub/hub/memory_sync.py`），不是 Skills Hub，也不是 Nous 托管站。
 *
 * 与 hub-config-sync.ts 同款结构、刻意不 `import 'electron'`：
 * - owner token 只活在主进程（与配置同步共用同一份加密存储：
 *   `hub-config.json` + `hub-config-token.json`，见 hub-memory-sync-ipc.ts），
 *   绝不进渲染器、localStorage 或日志；
 * - 客户端只做 Hub 协议：`HubMemoryClient`（fetchFn/getToken 注入点与
 *   `HubConfigClient` 一致，单测可换假实现）；
 * - 缓存只做读加速：`hub-memory-cache.json`（userData 下），Hub 是唯一权威，
 *   打开时拉取，有缓存先秒开；
 * - 未绑定（没填 Hub 地址或 token）时服务保持停用，读返回缓存、写直接抛错，
 *   不阻塞启动。
 *
 * 本阶段没有记忆 SSE：Hub 没有 memory_history 表（见 Hub 文档未完成项），
 * 桌面按打开时拉取 + 手动刷新；需要实时推送时再加
 * `/api/memory/stream`（与 `/api/config/stream` 同款）。
 * 渲染器记忆卡组件留给 §4：本模块只把接口打通（拉取 / 写 / 归档 +
 * 来源标注格式），卡片渲染与聊天上下文注入的调用点在 §4。
 */

export const HUB_MEMORY_CHANNEL = 'desktop'

/** Hub `/api/memory` 的基础路径（不含 host）。 */
export const HUB_MEMORY_API_PREFIX = '/api/memory'

export const MEMORY_KINDS: readonly string[] = ['idea', 'project', 'fact', 'note']

const MAX_TITLE_LEN = 200
const MAX_CONTENT_LEN = 20000
const MAX_CLIENT_ID_LEN = 128

export const MEMORY_CHANNEL_LABELS: Record<string, string> = {
  android: 'Android',
  web: '网页端',
  desktop: '桌面',
  feishu: '飞书',
  hub: 'Hub'
}

/** 一条 Hub 记忆（字段已由 parseHubMemoryEntry 从 Hub 蛇形名转成驼峰）。 */
export interface HubMemoryEntry {
  id: number
  identityId: string
  personId: string
  channel: string
  threadId: string
  kind: string
  title: string
  content: string
  source: string
  sourceRef: string
  clientId: string
  status: string
  /** 服务端更新时间（unix 秒）。 */
  createdAt: number
  updatedAt: number
}

export interface HubMemoryWriteInput {
  content: string
  kind?: string
  title?: string
  threadId?: string
  source?: string
  sourceRef?: string
  clientId?: string
}

export interface HubMemoryListResult {
  entries: HubMemoryEntry[]
  personId: string
  crossChannel: boolean
}

export interface HubMemoryCache {
  entries: HubMemoryEntry[]
  fetchedAt: number
}

export function emptyHubMemoryCache(): HubMemoryCache {
  return { entries: [], fetchedAt: 0 }
}

export class HubMemoryError extends Error {
  readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'HubMemoryError'
    this.status = status
  }
}

export class HubMemoryAuthError extends HubMemoryError {
  constructor(message = 'Hub memory auth failed (401/403): owner token missing, invalid, or not the bound owner') {
    super(message, 401)
    this.name = 'HubMemoryAuthError'
  }
}

export class HubMemoryValidationError extends HubMemoryError {
  constructor(message: string) {
    super(message, 400)
    this.name = 'HubMemoryValidationError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function parseHubMemoryEntry(value: unknown): HubMemoryEntry {
  if (!isRecord(value)) {
    throw new HubMemoryValidationError('memory entry must be an object')
  }

  const id = typeof value.id === 'number' ? value.id : 0

  return {
    id,
    identityId: typeof value.identity_id === 'string' ? value.identity_id : '',
    personId: typeof value.person_id === 'string' ? value.person_id : '',
    channel: typeof value.channel === 'string' ? value.channel : '',
    threadId: typeof value.thread_id === 'string' ? value.thread_id : 'main',
    kind: typeof value.kind === 'string' ? value.kind : 'idea',
    title: typeof value.title === 'string' ? value.title : '',
    content: typeof value.content === 'string' ? value.content : '',
    source: typeof value.source === 'string' ? value.source : '',
    sourceRef: typeof value.source_ref === 'string' ? value.source_ref : '',
    clientId: typeof value.client_id === 'string' ? value.client_id : '',
    status: typeof value.status === 'string' ? value.status : 'active',
    createdAt: typeof value.created_at === 'number' ? value.created_at : 0,
    updatedAt: typeof value.updated_at === 'number' ? value.updated_at : 0
  }
}

export function parseHubMemoryList(value: unknown): HubMemoryEntry[] {
  if (!isRecord(value) || !Array.isArray(value.entries)) {
    return []
  }

  return value.entries.map(entry => parseHubMemoryEntry(entry))
}

export function validateHubMemoryInput(input: HubMemoryWriteInput): void {
  if (!input || typeof input !== 'object') {
    throw new HubMemoryValidationError('memory input must be an object')
  }

  const kind = input.kind === undefined ? 'idea' : input.kind

  if (typeof kind !== 'string' || !(MEMORY_KINDS as readonly string[]).includes(kind)) {
    throw new HubMemoryValidationError(`unknown kind: ${String(kind)}`)
  }

  if (typeof input.content !== 'string' || !input.content.trim()) {
    throw new HubMemoryValidationError('content required')
  }

  if (input.content.length > MAX_CONTENT_LEN) {
    throw new HubMemoryValidationError('content too long')
  }

  if (input.title !== undefined && input.title.length > MAX_TITLE_LEN) {
    throw new HubMemoryValidationError('title too long')
  }

  if (input.clientId !== undefined && input.clientId.length > MAX_CLIENT_ID_LEN) {
    throw new HubMemoryValidationError('client_id too long')
  }
}

/** unix 秒 → 'YYYY-MM-DD HH:MM'（本机时区；与 Hub 注入块的东八区渲染一致）。 */
export function formatMemoryTimestamp(createdAtSeconds: number): string {
  if (!createdAtSeconds) {
    return ''
  }

  const date = new Date(createdAtSeconds * 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 记忆卡 / 注入块的来源标注：'[Android · 2026-12-04 20:12]'。 */
export function formatMemorySource(entry: HubMemoryEntry): string {
  const label = MEMORY_CHANNEL_LABELS[entry.channel] || entry.channel || '未知端'
  const stamp = formatMemoryTimestamp(entry.createdAt)

  return stamp ? `[${label} · ${stamp}]` : `[${label}]`
}

export interface HubMemoryClientDeps {
  /** Hub 根地址，如 `https://hub.example.com`，不带尾部斜杠。 */
  baseUrl: string
  /** 每次请求现取 owner token；token 本身由调用方保管，本模块不存。 */
  getToken: () => string | null
  /** 注入点：默认 global fetch，单测可换假实现。 */
  fetchFn?: typeof fetch
}

type FetchFn = (url: string, init?: Record<string, unknown>) => Promise<{
  ok: boolean
  status: number
  text: () => Promise<string>
}>

/**
 * 与 Hub `/api/memory` 对话的最小客户端。只做 Hub 协议，不懂 gateway。
 * 未绑定（无 token）时请求直接抛 HubMemoryAuthError，不发网络。
 */
export class HubMemoryClient {
  private readonly baseUrl: string
  private readonly getToken: () => string | null
  private readonly fetchFn: FetchFn

  constructor(deps: HubMemoryClientDeps) {
    this.baseUrl = deps.baseUrl.replace(/\/+$/, '')
    this.getToken = deps.getToken
    this.fetchFn = (deps.fetchFn || fetch) as unknown as FetchFn

    if (!this.baseUrl) {
      throw new HubMemoryError('Hub base URL is not configured')
    }
  }

  private async request<T>(path: string, init: { body?: unknown; method?: string } = {}): Promise<T> {
    const token = this.getToken()

    if (!token) {
      throw new HubMemoryAuthError('Hub owner token is not configured')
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
      throw new HubMemoryAuthError()
    }

    if (response.status === 400) {
      let detail = text.slice(0, 200)

      try {
        const parsed = JSON.parse(text) as { detail?: unknown }

        if (typeof parsed.detail === 'string' && parsed.detail) {
          detail = parsed.detail
        }
      } catch {
        // 非 JSON 的 400 正文原样回显（已截断）。
      }

      throw new HubMemoryValidationError(detail || 'invalid memory')
    }

    if (!response.ok) {
      throw new HubMemoryError(`Hub request failed (${response.status}): ${text.slice(0, 300)}`, response.status)
    }

    try {
      return JSON.parse(text) as T
    } catch {
      throw new HubMemoryError(`Hub returned non-JSON for ${path}`)
    }
  }

  async listMemories(limit = 20, kind?: string): Promise<HubMemoryListResult> {
    const query = new URLSearchParams({ limit: String(limit) })

    if (kind) {
      query.set('kind', kind)
    }

    const raw = await this.request<Record<string, unknown>>(
      `${HUB_MEMORY_API_PREFIX}?${query.toString()}`
    )

    return {
      entries: parseHubMemoryList(raw),
      personId: typeof raw.person_id === 'string' ? raw.person_id : '',
      crossChannel: raw.cross_channel !== false
    }
  }

  async postMemory(input: HubMemoryWriteInput): Promise<HubMemoryEntry> {
    validateHubMemoryInput(input)

    const raw = await this.request<{ entry: unknown }>(HUB_MEMORY_API_PREFIX, {
      method: 'POST',
      body: {
        kind: input.kind || 'idea',
        title: input.title || '',
        content: input.content,
        thread_id: input.threadId || 'main',
        source: input.source || 'desktop',
        source_ref: input.sourceRef || '',
        ...(input.clientId ? { client_id: input.clientId } : {})
      }
    })

    return parseHubMemoryEntry(raw.entry)
  }

  async archiveMemory(entryId: number): Promise<{ archived: boolean; id: number }> {
    return this.request<{ archived: boolean; id: number }>(
      `${HUB_MEMORY_API_PREFIX}/${entryId}/archive`,
      { method: 'POST' }
    )
  }
}

export interface HubMemoryCacheIo {
  readText: () => string | null
  writeText: (text: string) => void
}

export function readHubMemoryCache(io: HubMemoryCacheIo): HubMemoryCache {
  try {
    const raw = io.readText()

    if (!raw) {
      return emptyHubMemoryCache()
    }

    const parsed = JSON.parse(raw) as Partial<HubMemoryCache>

    return {
      entries: Array.isArray(parsed.entries)
        ? parsed.entries.map(entry => parseHubMemoryEntry(entry))
        : [],
      fetchedAt: typeof parsed.fetchedAt === 'number' ? parsed.fetchedAt : 0
    }
  } catch {
    return emptyHubMemoryCache()
  }
}

export function writeHubMemoryCache(io: HubMemoryCacheIo, cache: HubMemoryCache): void {
  io.writeText(JSON.stringify(cache))
}

export interface HubMemorySyncServiceDeps {
  client: HubMemoryClient
  cacheIo: HubMemoryCacheIo
  /** 拉取到新记忆时通知调用方（本阶段 IPC 层暂不广播，见 hub-memory-sync-ipc.ts）。 */
  onChange?: (entries: HubMemoryEntry[], cache: HubMemoryCache) => void
  onError?: (error: unknown) => void
}

export class HubMemorySyncService {
  private readonly client: HubMemoryClient
  private readonly cacheIo: HubMemoryCacheIo
  private readonly onChange: (entries: HubMemoryEntry[], cache: HubMemoryCache) => void
  private readonly onError: (error: unknown) => void

  private cache: HubMemoryCache
  private lastSyncAt = 0
  private lastError: string | null = null

  constructor(deps: HubMemorySyncServiceDeps) {
    this.client = deps.client
    this.cacheIo = deps.cacheIo
    this.onChange = deps.onChange || (() => undefined)
    this.onError = deps.onError || (() => undefined)
    this.cache = readHubMemoryCache(deps.cacheIo)
  }

  getCache(): HubMemoryCache {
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
      writeHubMemoryCache(this.cacheIo, this.cache)
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.onError(error)
    }
  }

  /** 全量拉取一次并写缓存（打开时 / 手动刷新时调）。 */
  async pullList(limit = 20): Promise<HubMemoryEntry[]> {
    const result = await this.client.listMemories(limit)

    this.cache = { entries: result.entries, fetchedAt: Date.now() }
    this.lastSyncAt = this.cache.fetchedAt
    this.persist()
    this.onChange(result.entries, this.cache)

    return result.entries
  }

  /** 写一条记忆并插到缓存最前（未绑定时客户端直接抛错，不写缓存）。 */
  async postMemory(input: HubMemoryWriteInput): Promise<HubMemoryEntry> {
    const entry = await this.client.postMemory(input)

    this.cache = {
      entries: [entry, ...this.cache.entries.filter(e => e.id !== entry.id)],
      fetchedAt: this.cache.fetchedAt
    }
    this.persist()

    return entry
  }

  /** 归档一条记忆并从缓存移除（Hub 侧不物理删）。 */
  async archiveMemory(entryId: number): Promise<{ archived: boolean; id: number }> {
    const result = await this.client.archiveMemory(entryId)

    if (result.archived) {
      this.cache = {
        entries: this.cache.entries.filter(e => e.id !== entryId),
        fetchedAt: this.cache.fetchedAt
      }
      this.persist()
    }

    return result
  }

  /**
   * 启动拉取：打开时拉一次，失败只记 lastError、不抛错、不阻塞启动。
   * 没有记忆 SSE，本阶段 start 只做这一次拉取（手动刷新走 pullList）。
   */
  async start(): Promise<void> {
    try {
      await this.pullList()
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.onError(error)
    }
  }
}

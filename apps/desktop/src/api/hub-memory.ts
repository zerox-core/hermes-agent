/**
 * hub-memory.ts — Hermes 记忆互通 §3（桌面线，渲染器侧）。
 *
 * 渲染器从不直接发 HTTP：所有 Hub 请求都走 preload 的
 * `window.hermesDesktop.hubMemorySync`（IPC `hermes:hub-memory:*`），
 * owner token 只活在主进程，渲染器永远拿不到它。
 *
 * 与 src/api/hub-config.ts 同款桥模式。记忆卡组件留给 §4：本文件只把
 * 接口打通（状态 / 列表 / 刷新 / 写 / 归档 + 来源标注格式），
 * §4 的卡片用 `formatMemorySourceLabel` 渲染 `[来源端 · 时间]`，
 * 聊天上下文注入用 `formatMemoryContextBlock`。
 */

export type HubMemoryKind = 'idea' | 'project' | 'fact' | 'note'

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
  /** 服务端创建时间（unix 秒）。 */
  createdAt: number
  updatedAt: number
}

export interface HubMemoryStatus {
  baseUrl: string | null
  channel: string
  configured: boolean
  hasToken: boolean
  lastError: string | null
  lastSyncAt: number
  count: number
}

export interface HubMemoryListResult {
  entries: HubMemoryEntry[]
  fetchedAt: number
}

export interface HubMemoryWriteInput {
  content: string
  kind?: HubMemoryKind
  title?: string
  threadId?: string
  source?: string
  sourceRef?: string
  clientId?: string
}

export interface HubMemoryBridge {
  getStatus: () => Promise<HubMemoryStatus>
  list: () => Promise<HubMemoryListResult>
  refresh: () => Promise<HubMemoryListResult>
  post: (payload: HubMemoryWriteInput) => Promise<HubMemoryEntry>
  archive: (payload: { entryId: number }) => Promise<{ archived: boolean; id: number }>
}

interface WindowWithHubBridge {
  hermesDesktop?: {
    hubMemorySync?: HubMemoryBridge
  }
}

export function getHubMemoryBridge(): HubMemoryBridge | null {
  const bridge = (window as WindowWithHubBridge).hermesDesktop?.hubMemorySync

  return bridge || null
}

function requireHubBridge(): HubMemoryBridge {
  const bridge = getHubMemoryBridge()

  if (!bridge) {
    throw new Error('Hub memory sync is unavailable: this desktop build has no hubMemorySync bridge')
  }

  return bridge
}

export function getHubMemoryStatus(): Promise<HubMemoryStatus> {
  return requireHubBridge().getStatus()
}

export function listHubMemories(): Promise<HubMemoryListResult> {
  return requireHubBridge().list()
}

export function refreshHubMemories(): Promise<HubMemoryListResult> {
  return requireHubBridge().refresh()
}

/**
 * 写一条记忆。未绑定（没填 Hub 地址或 owner token）时直接抛错，
 * 不开放写入——主进程 IPC 层同样会拦，这里是渲染器侧的第一道闸。
 */
export async function postHubMemory(input: HubMemoryWriteInput): Promise<HubMemoryEntry> {
  const bridge = requireHubBridge()
  const status = await bridge.getStatus()

  if (!status.configured || !status.hasToken) {
    throw new Error('Hub memory is not bound: set the Hub base URL and owner token first')
  }

  return bridge.post(input)
}

export function archiveHubMemory(entryId: number): Promise<{ archived: boolean; id: number }> {
  return requireHubBridge().archive({ entryId })
}

export const MEMORY_CHANNEL_LABELS: Record<string, string> = {
  android: 'Android',
  web: '网页端',
  desktop: '桌面',
  feishu: '飞书',
  hub: 'Hub'
}

/** unix 秒 → 'YYYY-MM-DD HH:MM'（本机时区）。 */
export function formatMemoryTimestamp(createdAtSeconds: number): string {
  if (!createdAtSeconds) {
    return ''
  }

  const date = new Date(createdAtSeconds * 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** 记忆卡的来源标注：'[Android · 2026-12-04 20:12]'（§4 卡片用这份）。 */
export function formatMemorySourceLabel(entry: HubMemoryEntry): string {
  const label = MEMORY_CHANNEL_LABELS[entry.channel] || entry.channel || '未知端'
  const stamp = formatMemoryTimestamp(entry.createdAt)

  return stamp ? `[${label} · ${stamp}]` : `[${label}]`
}

/**
 * §4 聊天上下文注入钩子：把记忆拼成一段 system 文本，调用方在发聊天
 * 前拼进上下文（与 Hub `webchat.build_messages` 的注入块同格式）。
 * 本函数只是格式化，不发请求、不读缓存；何时注入由 §4 的聊天发送处决定。
 */
export function formatMemoryContextBlock(entries: HubMemoryEntry[]): string {
  const lines = ['跨端记忆（Hub 记忆库；同一户主跨端、跨 thread 取回，可直接引用）：']

  for (const entry of entries || []) {
    const title = (entry.title || '').trim()
    const content = (entry.content || '').trim()
    const clipped = content.length > 500 ? `${content.slice(0, 500)}…` : content
    const head = title ? `${title}：` : ''

    lines.push(`- ${formatMemorySourceLabel(entry)} ${head}${clipped}`)
  }

  return lines.join('\n')
}

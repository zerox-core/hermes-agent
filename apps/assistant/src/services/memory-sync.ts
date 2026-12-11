export type ActivitySyncStatus = 'synced' | 'pending' | 'local_only'

export interface ActivityCacheEntry {
  id: string
  clientId: string
  hubEntryId: string | null
  projectSlug: string
  projectName: string
  sessionId: string
  title: string
  summary: string
  createdAt: number
  expiresAt: number
  pinned: boolean
  syncStatus: ActivitySyncStatus
}

export const ACTIVITY_TTL_OPTIONS = [
  { hours: 24, label: '24 小时' },
  { hours: 72, label: '72 小时（推荐）' },
  { hours: 168, label: '7 天' },
  { hours: 0, label: '关闭自动上传' }
] as const

export const DEFAULT_ACTIVITY_TTL_HOURS = 72
export const MAX_ACTIVE_ACTIVITY_ENTRIES = 30

const ACTIVITY_CACHE_KEY = 'hermes_assistant_activity_cache_v1'
const ACTIVITY_TTL_KEY = 'hermes_assistant_activity_ttl_hours_v1'

const TRIVIAL_USER_RE =
  /^(好|好的|可以|行|嗯|嗯嗯|收到|明白|了解|谢谢|多谢|推|推送|继续|再试|ok|okay|yes|no|thx|thanks|haha|哈哈+)[！!。.\s]*$/i

/**
 * Redacts API keys, Bearer tokens, private key blocks, and inline secret assignments
 * before any local summary or memory is persisted to cloud Hub.
 */
export function sanitizeForCloudMemory(raw: string): string {
  if (!raw) return ''
  let out = raw
  out = out.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[已脱敏私钥]')
  out = out.replace(/\bBearer\s+[A-Za-z0-9._\-~+/]+=*\b/gi, 'Bearer [已脱敏]')
  out = out.replace(/\b(sk-[A-Za-z0-9_\-]{12,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9\-]{12,}|AIza[0-9A-Za-z\-_]{20,})\b/g, '[已脱敏密钥]')
  out = out.replace(/\b(api[_-]?key|secret|token|password|passwd)\s*[:=]\s*["']?[^\s"'`,;]{6,}["']?/gi, '$1=[已脱敏]')
  return out.trim()
}

function simpleHash(input: string): string {
  let h = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(36)
}

function stripMarkdownNoise(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' [代码片段] ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

export interface DistillTurnInput {
  projectSlug: string
  projectName: string
  sessionId: string
  sessionTitle?: string
  userText: string
  assistantText: string
  toolCount?: number
  nowMs?: number
  ttlHours?: number
}

/**
 * Distills a completed local project turn into a compact Muse-style activity card.
 * Returns null for trivial banter or empty replies so cloud memory stays clean.
 */
export function distillProjectActivity(input: DistillTurnInput): ActivityCacheEntry | null {
  const cleanUser = sanitizeForCloudMemory(input.userText || '').trim()
  const cleanAssistant = sanitizeForCloudMemory(stripMarkdownNoise(input.assistantText || ''))
  const toolCount = input.toolCount ?? 0

  if (!cleanAssistant) return null
  if (TRIVIAL_USER_RE.test(cleanUser) && cleanAssistant.length < 48 && toolCount === 0) {
    return null
  }
  if (cleanAssistant.length < 22 && toolCount === 0) {
    return null
  }

  const rawTitle = (input.sessionTitle || '').trim() || cleanUser
  const title = rawTitle.replace(/\s+/g, ' ').slice(0, 28) || `${input.projectName} 进展`

  const sentences = cleanAssistant
    .split(/(?<=[。！？.!?])\s+/)
    .map(s => s.trim())
    .filter(Boolean)
  let summary = sentences.slice(0, 2).join(' ')
  if (!summary) summary = cleanAssistant
  if (summary.length > 168) {
    summary = `${summary.slice(0, 165)}…`
  }

  const now = input.nowMs ?? Date.now()
  const ttlHours = input.ttlHours ?? DEFAULT_ACTIVITY_TTL_HOURS
  const expiresAt = ttlHours > 0 ? now + ttlHours * 3600 * 1000 : now + DEFAULT_ACTIVITY_TTL_HOURS * 3600 * 1000
  const sig = simpleHash(`${input.projectSlug}|${input.sessionId}|${title}|${summary.slice(0, 80)}`)

  return {
    id: `act_${now}_${sig}`,
    clientId: `desktop:ephemeral:${input.projectSlug}:${sig}`,
    hubEntryId: null,
    projectSlug: input.projectSlug,
    projectName: input.projectName,
    sessionId: input.sessionId,
    title,
    summary,
    createdAt: now,
    expiresAt,
    pinned: false,
    syncStatus: 'pending'
  }
}

export function partitionExpiredAndActive(
  entries: ActivityCacheEntry[],
  nowMs = Date.now(),
  maxActive = MAX_ACTIVE_ACTIVITY_ENTRIES
): { active: ActivityCacheEntry[]; expired: ActivityCacheEntry[] } {
  const sorted = [...entries].sort((a, b) => b.createdAt - a.createdAt)
  const active: ActivityCacheEntry[] = []
  const expired: ActivityCacheEntry[] = []

  for (const item of sorted) {
    if (item.pinned) {
      active.push(item)
      continue
    }
    if (item.expiresAt <= nowMs) {
      expired.push(item)
      continue
    }
    if (active.filter(x => !x.pinned).length >= maxActive) {
      expired.push(item)
      continue
    }
    active.push(item)
  }

  return { active, expired }
}

export function formatRemainingTtl(expiresAt: number, pinned: boolean, nowMs = Date.now()): string {
  if (pinned) return '已固化 · 长期'
  const diffMs = expiresAt - nowMs
  if (diffMs <= 0) return '即将过期'
  const hours = Math.ceil(diffMs / (3600 * 1000))
  if (hours >= 24) {
    const days = Math.floor(hours / 24)
    const remH = hours % 24
    return remH > 0 ? `剩余 ${days}天${remH}小时` : `剩余 ${days} 天`
  }
  return `剩余 ${hours} 小时`
}

export function formatActivityClock(ts: number): string {
  const d = new Date(ts)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (sameDay) return `${hh}:${mm}`
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`
}

export function loadActivityCache(): ActivityCacheEntry[] {
  try {
    const raw = window.localStorage.getItem(ACTIVITY_CACHE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveActivityCache(entries: ActivityCacheEntry[]): void {
  try {
    window.localStorage.setItem(ACTIVITY_CACHE_KEY, JSON.stringify(entries.slice(0, 60)))
  } catch {
    // ignore storage quota errors
  }
}

export function loadActivityTtlHours(): number {
  try {
    const raw = window.localStorage.getItem(ACTIVITY_TTL_KEY)
    if (raw === null) return DEFAULT_ACTIVITY_TTL_HOURS
    const n = Number(raw)
    if (n === 0 || n === 24 || n === 72 || n === 168) return n
    return DEFAULT_ACTIVITY_TTL_HOURS
  } catch {
    return DEFAULT_ACTIVITY_TTL_HOURS
  }
}

export function saveActivityTtlHours(hours: number): void {
  try {
    window.localStorage.setItem(ACTIVITY_TTL_KEY, String(hours))
  } catch {
    // ignore
  }
}

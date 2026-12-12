import type { HubConnectionConfig, HubTestResult, LeaseSnapshot, MemoryItem, PersonaConfig } from '../types/assistant'
import { invokeNative, isTauriRuntime } from './tauri-bridge'

export interface HubChatReply {
  content: string
  channel: string
  status?: string
  threadId?: string
  userRowId?: number
  deduplicated?: boolean
}

export interface HubTimelineMessage {
  id: number
  thread_id: string
  channel: string
  role: 'user' | 'assistant'
  content: string
  created_at?: number
  sender_display_name?: string
  sender_channel?: string
}

interface RawLeaseResponse {
  thread_id?: string
  held?: boolean
  held_by_me?: boolean
  holder_identity_id?: string | null
  device_id?: string | null
  lease_id?: string | null
  version?: number
  expires_at?: number
  heartbeat_seconds?: number
  handover_requested_by?: string | null
}

function mapLease(res: RawLeaseResponse): LeaseSnapshot {
  const held = Boolean(res.held)
  const heldByMe = Boolean(res.held_by_me)
  // Per hub/lease.py: when no live lease exists (held=false), writes are allowed (not read-only).
  // Only when another device holds a live lease (held=true && !held_by_me) is the thread read-only.
  const readOnly = held && !heldByMe
  return {
    online: true,
    heldByMe,
    readOnly,
    holderDeviceId: res.device_id ?? res.holder_identity_id ?? null,
    leaseId: res.lease_id ?? null,
    version: typeof res.version === 'number' ? res.version : 0,
    expiresAt: typeof res.expires_at === 'number' ? res.expires_at : 0,
    heartbeatSeconds: typeof res.heartbeat_seconds === 'number' ? res.heartbeat_seconds : 15,
    handoverRequestedBy: res.handover_requested_by ?? null,
    lastError: null
  }
}

export class HubClient {
  private webBaseUrl: string | null = null

  async getConnection(): Promise<HubConnectionConfig> {
    if (isTauriRuntime()) {
      return invokeNative<HubConnectionConfig>('get_hub_connection')
    }
    return {
      baseUrl: this.webBaseUrl ?? '',
      configured: Boolean(this.webBaseUrl),
      hasToken: false,
      deviceName: 'Web 端'
    }
  }

  async saveConnection(input: { baseUrl: string; token?: string; deviceName?: string }): Promise<HubConnectionConfig> {
    const cleanUrl = input.baseUrl.trim().replace(/\/+$/, '')
    if (isTauriRuntime()) {
      return invokeNative<HubConnectionConfig>('save_hub_connection', {
        baseUrl: cleanUrl,
        token: input.token?.trim() || null,
        deviceName: input.deviceName?.trim() || null
      })
    }
    this.webBaseUrl = cleanUrl || null
    return this.getConnection()
  }

  async testConnection(input?: { baseUrl?: string; token?: string }): Promise<HubTestResult> {
    if (!isTauriRuntime()) {
      return {
        reachable: false,
        authenticated: false,
        leaseHeld: false,
        leaseHeldByMe: false,
        error: '仅 Tauri 桌面端支持直连探测云端 Hub'
      }
    }
    return invokeNative<HubTestResult>('test_hub_connection', {
      baseUrl: input?.baseUrl?.trim() || null,
      token: input?.token?.trim() || null
    })
  }

  async getLeaseStatus(threadId = 'main'): Promise<LeaseSnapshot> {
    if (!isTauriRuntime()) {
      return { online: false, heldByMe: true, readOnly: false, holderDeviceId: null, lastError: null }
    }
    try {
      const res = await invokeNative<RawLeaseResponse>('hub_request', {
        method: 'GET',
        path: `/api/lease/status?thread_id=${encodeURIComponent(threadId)}`,
        body: null
      })
      return mapLease(res)
    } catch (error) {
      return {
        online: false,
        heldByMe: false,
        readOnly: true,
        holderDeviceId: null,
        lastError: error instanceof Error ? error.message : String(error)
      }
    }
  }

  async acquireLease(threadId = 'main'): Promise<LeaseSnapshot> {
    if (!isTauriRuntime()) {
      return { online: false, heldByMe: true, readOnly: false, holderDeviceId: null, lastError: null }
    }
    const res = await invokeNative<RawLeaseResponse>('hub_request', {
      method: 'POST',
      path: '/api/lease/acquire',
      body: { thread_id: threadId }
    })
    return mapLease(res)
  }

  async renewLease(threadId: string, leaseId: string): Promise<LeaseSnapshot> {
    if (!isTauriRuntime()) {
      return { online: false, heldByMe: true, readOnly: false, holderDeviceId: null, lastError: null }
    }
    const res = await invokeNative<RawLeaseResponse>('hub_request', {
      method: 'POST',
      path: '/api/lease/renew',
      body: { thread_id: threadId, lease_id: leaseId }
    })
    return mapLease(res)
  }

  async releaseLease(threadId: string, leaseId: string): Promise<void> {
    if (!isTauriRuntime()) return
    await invokeNative('hub_request', {
      method: 'POST',
      path: '/api/lease/release',
      body: { thread_id: threadId, lease_id: leaseId }
    })
  }

  async requestHandover(threadId = 'main'): Promise<{ acquired: boolean; requested: boolean; lease?: LeaseSnapshot }> {
    if (!isTauriRuntime()) return { acquired: true, requested: false }
    try {
      const lease = await this.acquireLease(threadId)
      return { acquired: true, requested: false, lease }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      // 409 lease_held: another device currently holds a live lease -> submit explicit handover request
      if (msg.includes('409') || msg.includes('lease_held')) {
        const res = await invokeNative<RawLeaseResponse>('hub_request', {
          method: 'POST',
          path: '/api/lease/request-handover',
          body: { thread_id: threadId }
        })
        return { acquired: false, requested: true, lease: mapLease(res) }
      }
      throw err
    }
  }

  async sendChat(payload: {
    threadId: string
    content: string
    taskId: string
    baseRevision?: number | null
  }): Promise<HubChatReply> {
    if (!isTauriRuntime()) {
      return {
        content: `已收到「${payload.content.slice(0, 28)}」。当前处于离线演示模式，配置云端 Hub 地址与 Token 后将自动同步至 Android / 飞书 / Web。`,
        channel: 'desktop'
      }
    }
    const body: Record<string, unknown> = {
      thread_id: payload.threadId,
      content: payload.content,
      content_type: 'text',
      client_msg_id: payload.taskId,
      async_mode: false
    }
    if (typeof payload.baseRevision === 'number' && payload.baseRevision > 0) {
      body.base_revision = payload.baseRevision
    }
    const res = await invokeNative<{
      reply?: string
      content?: string
      status?: string
      thread_id?: string
      user_row_id?: number
      deduplicated?: boolean
    }>('hub_request', {
      method: 'POST',
      path: '/chat',
      body
    })
    return {
      content: res.reply ?? res.content ?? '已发送至云端 Hub。',
      channel: 'desktop',
      status: res.status,
      threadId: res.thread_id,
      userRowId: res.user_row_id,
      deduplicated: res.deduplicated
    }
  }

  async listMessages(threadId = 'main', limit = 40, afterId?: number): Promise<{
    messages: HubTimelineMessage[]
    serverMaxId: number
    typing: boolean
  } | null> {
    if (!isTauriRuntime()) return null
    try {
      const qs = new URLSearchParams({
        thread_id: threadId,
        limit: String(limit)
      })
      if (typeof afterId === 'number' && afterId > 0) {
        qs.set('after_id', String(afterId))
      }
      const res = await invokeNative<{
        messages?: HubTimelineMessage[]
        server_max_id?: number
        typing?: boolean
      }>('hub_request', {
        method: 'GET',
        path: `/messages?${qs.toString()}`,
        body: null
      })
      const rows = Array.isArray(res.messages) ? res.messages : []
      // When afterId is omitted, Hub returns DESC order -> normalize to chronological ASC
      const ordered = typeof afterId === 'number' && afterId > 0 ? rows : [...rows].reverse()
      return {
        messages: ordered,
        serverMaxId: typeof res.server_max_id === 'number' ? res.server_max_id : 0,
        typing: Boolean(res.typing)
      }
    } catch {
      return null
    }
  }

  async savePersona(persona: PersonaConfig): Promise<void> {
    if (!isTauriRuntime()) return
    // Align with hub/config_sync.py: PUT /api/config/global expects { key, value, base_version }
    const eff = await invokeNative<{ items?: Record<string, { version?: number }> }>('hub_request', {
      method: 'GET',
      path: '/api/config/effective?channel=desktop',
      body: null
    }).catch(() => ({ items: {} as Record<string, { version?: number }> }))
    const items = eff.items ?? {}
    const pairs: Array<[string, string]> = [
      ['persona.name', persona.name],
      ['persona.prompt', `${persona.tone}\n${persona.boundary}`]
    ]
    for (const [key, value] of pairs) {
      const baseVersion = items[key]?.version ?? 0
      await invokeNative('hub_request', {
        method: 'PUT',
        path: '/api/config/global',
        body: { key, value, base_version: baseVersion }
      })
    }
  }

  async listMemories(limit = 30): Promise<MemoryItem[] | null> {
    if (!isTauriRuntime()) return null
    try {
      const res = await invokeNative<{
        entries?: Array<{
          id: number | string
          channel?: string
          created_at?: number
          title?: string
          content?: string
        }>
      }>('hub_request', {
        method: 'GET',
        path: `/api/memory?limit=${encodeURIComponent(String(limit))}`,
        body: null
      })
      if (!Array.isArray(res.entries)) return null
      return res.entries.map(item => ({
        id: String(item.id),
        source:
          item.channel === 'android'
            ? 'Android'
            : item.channel === 'feishu'
              ? '飞书'
              : item.channel === 'web'
                ? '网页'
                : '桌面',
        time: item.created_at ? new Date(item.created_at * 1000).toLocaleDateString('zh-CN') : '近期',
        text: item.title ? `${item.title}：${item.content ?? ''}` : (item.content ?? '')
      }))
    } catch {
      return null
    }
  }

  async saveMemory(input: {
    content: string
    scope: 'global' | 'project'
    projectSlug?: string | null
    threadId?: string
    title?: string
    kind?: string
    clientId?: string
    source?: string
  }): Promise<{ ok: boolean; entryId: string | null }> {
    if (!isTauriRuntime()) return { ok: false, entryId: null }
    try {
      const res = await invokeNative<{ entry?: { id?: number | string } }>('hub_request', {
        method: 'POST',
        path: '/api/memory',
        body: {
          kind: input.kind ?? (input.scope === 'project' ? 'note' : 'idea'),
          title:
            input.title ??
            (input.scope === 'project' && input.projectSlug ? `[project:${input.projectSlug}]` : ''),
          content: input.content,
          thread_id: input.threadId ?? 'main',
          source: input.source ?? 'desktop',
          client_id: input.clientId ?? `desktop-${Date.now()}`
        }
      })
      const entryId = res?.entry?.id != null ? String(res.entry.id) : null
      return { ok: !!entryId, entryId }
    } catch {
      return { ok: false, entryId: null }
    }
  }

  async archiveMemory(entryId: string): Promise<boolean> {
    if (!isTauriRuntime()) return false
    try {
      const result = await invokeNative<{ archived?: boolean; id?: number }>('hub_request', {
        method: 'POST',
        path: `/api/memory/${encodeURIComponent(entryId)}/archive`,
        body: {}
      })
      return result.archived === true && String(result.id) === entryId
    } catch {
      return false
    }
  }
}

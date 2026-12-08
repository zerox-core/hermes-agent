import type { HubConnectionConfig, LeaseSnapshot, MemoryItem, PersonaConfig } from '../types/assistant'
import { invokeNative, isTauriRuntime } from './tauri-bridge'

export interface HubChatReply {
  content: string
  channel: string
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

  async getLeaseStatus(threadId = 'main'): Promise<LeaseSnapshot> {
    if (!isTauriRuntime()) {
      return { online: false, heldByMe: true, readOnly: false, holderDeviceId: null, lastError: null }
    }
    try {
      const res = await invokeNative<{ held_by_me?: boolean; holder_device_id?: string | null }>('hub_request', {
        method: 'GET',
        path: `/api/lease/status?thread_id=${encodeURIComponent(threadId)}`,
        body: null
      })
      const heldByMe = Boolean(res.held_by_me)
      return { online: true, heldByMe, readOnly: !heldByMe, holderDeviceId: res.holder_device_id ?? null, lastError: null }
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

  async requestHandover(threadId = 'main'): Promise<boolean> {
    if (!isTauriRuntime()) return true
    await invokeNative('hub_request', { method: 'POST', path: '/api/lease/acquire', body: { thread_id: threadId } })
    return true
  }

  async sendChat(payload: { threadId: string; content: string; taskId: string }): Promise<HubChatReply> {
    if (!isTauriRuntime()) {
      return {
        content: `已收到「${payload.content.slice(0, 28)}」。当前处于离线演示模式，配置生产 Hub 地址与 Token 后将自动同步至 Android / 飞书 / Web。`,
        channel: 'desktop'
      }
    }
    const res = await invokeNative<{ reply?: string; content?: string }>('hub_request', {
      method: 'POST',
      path: '/api/chat',
      body: { thread_id: payload.threadId, content: payload.content, client_msg_id: payload.taskId }
    })
    return { content: res.reply ?? res.content ?? '已发送至云端 Hub。', channel: 'desktop' }
  }

  async savePersona(persona: PersonaConfig): Promise<void> {
    if (!isTauriRuntime()) return
    await invokeNative('hub_request', {
      method: 'PUT',
      path: '/api/config/global',
      body: { entries: { 'persona.name': persona.name, 'persona.prompt': `${persona.tone}\n${persona.boundary}` } }
    })
  }

  async listMemories(): Promise<MemoryItem[] | null> {
    if (!isTauriRuntime()) return null
    try {
      const res = await invokeNative<{ entries?: Array<{ id: string; channel?: string; created_at?: number; content?: string }> }>('hub_request', {
        method: 'GET',
        path: '/api/memory?limit=30',
        body: null
      })
      if (!Array.isArray(res.entries)) return null
      return res.entries.map(item => ({
        id: item.id,
        source: item.channel === 'android' ? 'Android' : item.channel === 'feishu' ? '飞书' : item.channel === 'web' ? '网页' : '桌面',
        time: item.created_at ? new Date(item.created_at * 1000).toLocaleDateString('zh-CN') : '近期',
        text: item.content ?? ''
      }))
    } catch {
      return null
    }
  }

  async saveMemory(input: { content: string; scope: 'global' | 'project'; projectSlug?: string | null }): Promise<boolean> {
    if (!isTauriRuntime()) return false
    try {
      await invokeNative('hub_request', {
        method: 'POST',
        path: '/api/memory',
        body: {
          content: input.scope === 'project' && input.projectSlug
            ? `[project:${input.projectSlug}] ${input.content}`
            : input.content,
          channel: 'desktop',
          scope: input.scope,
          project_slug: input.projectSlug ?? null
        }
      })
      return true
    } catch {
      return false
    }
  }
}

import type { ProjectItem } from '../types/assistant'
import { invokeNative, isTauriRuntime, listenNative } from './tauri-bridge'

export interface HarnessStatus {
  running: boolean
  apiOrigin: string | null
  profileId: string | null
  instanceId: string | null
  launcherPath: string
  probeMs: number
}

export interface NativeSessionSummary {
  id: string
  title?: string | null
  cwd?: string | null
  source?: string | null
  last_active?: number | null
  message_count?: number | null
  pinned?: boolean | null
  archived?: boolean | null
}

export interface NativeStoredMessage {
  id?: string | number
  role: string
  content?: string | Array<{ type?: string; text?: string }> | null
}

export interface LocalGatewayConfig {
  hermesHome: string
  launcherPath: string
  apiOrigin: string | null
  running: boolean
}

export interface NativeModelOptionRow {
  provider?: string
  model?: string
  label?: string
}

export interface NativeModelInfo {
  provider?: string
  model?: string
}

export interface CustomEndpointRecord {
  id: string
  name: string
  base_url: string
  model: string
  api_mode?: string
  models?: string[]
  discover_models?: boolean
  has_api_key?: boolean
  api_key_preview?: string
  is_current?: boolean
  is_default?: boolean
  source?: string
}

export function extractProvidersFromConfig(cfg: Record<string, unknown>): CustomEndpointRecord[] {
  const providers = cfg.providers
  if (!providers || typeof providers !== 'object' || Array.isArray(providers)) return []
  const modelCfg = (cfg.model && typeof cfg.model === 'object' ? cfg.model : {}) as Record<string, unknown>
  const currentProvider = String(modelCfg.provider ?? '').trim().toLowerCase().replace(/^custom:/, '')
  const out: CustomEndpointRecord[] = []

  for (const [key, raw] of Object.entries(providers as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const entry = raw as Record<string, unknown>
    const baseUrl = String(entry.base_url ?? entry.url ?? entry.api ?? '').trim()
    if (!baseUrl) continue
    const name = String(entry.name ?? key).trim() || key
    let models: string[] = []
    if (Array.isArray(entry.models)) {
      models = entry.models.map(m => String(m ?? '').trim()).filter(Boolean)
    } else if (entry.models && typeof entry.models === 'object') {
      models = Object.keys(entry.models as Record<string, unknown>).filter(Boolean)
    }
    const primaryModel = String(entry.model ?? entry.default_model ?? models[0] ?? '').trim()
    const isCurrent = currentProvider === key.toLowerCase() || currentProvider === name.toLowerCase()
    out.push({
      id: key,
      name,
      base_url: baseUrl,
      model: primaryModel,
      api_mode: typeof entry.api_mode === 'string' ? entry.api_mode : '',
      models,
      discover_models: entry.discover_models !== false,
      has_api_key: Boolean(entry.api_key || entry.key_env),
      is_current: isCurrent,
      is_default: isCurrent,
      source: 'providers'
    })
  }
  return out
}

export interface CustomEndpointPayload {
  id?: string
  name: string
  base_url: string
  model: string
  api_key?: string
  api_mode?: '' | 'chat_completions' | 'codex_responses' | 'anthropic_messages'
  discover_models?: boolean
  models?: string[]
  make_default?: boolean
}

export interface NativeCronJob {
  id: string
  name?: string
  schedule?: string
  prompt?: string
  paused?: boolean
  enabled?: boolean
  last_run_at?: string | number | null
  next_run_at?: string | number | null
  last_status?: string | null
}

export interface NativeSkillItem {
  name: string
  description?: string
  enabled?: boolean
  locked?: boolean
  category?: string
}

export interface GatewayStatusInfo {
  version?: string
  gateway_running?: boolean
  gateway_state?: string
  active_sessions?: number
  active_agents?: number
  gateway_platforms?: Record<string, unknown>
  components?: {
    platforms?: { status?: string; configured?: number; connected?: number }
  }
  disk?: { used_percent?: number; free_mb?: number }
}

export interface MessagingPlatformInfo {
  id: string
  label: string
  enabled: boolean
  configured: boolean
  state: string
  detail?: string
}

export interface McpServerInfo {
  name: string
  enabled: boolean
  transport?: string
  command?: string
  url?: string
  source?: string
}

export interface LocalMemoryEntry {
  id: string
  scope: 'global' | 'project'
  title: string
  content: string
  path: string
  updatedAt: number
}

export interface ArchiveDocEntry {
  name: string
  path: string
  updatedAt: number
  size: number
}

export type ReasoningEffort = 'default' | 'none' | 'low' | 'medium' | 'high' | 'xhigh'

export interface HarnessWsEvent {
  type: string
  session_id?: string
  payload?: Record<string, unknown>
}

interface PendingRpc {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export function extractMessageText(content: NativeStoredMessage['content']): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map(part => (typeof part?.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('\n')
  }
  return ''
}

export function parseModelOptionsResponse(res: unknown): NativeModelOptionRow[] {
  if (!res || typeof res !== 'object') return []
  const obj = res as {
    options?: NativeModelOptionRow[]
    models?: NativeModelOptionRow[]
    providers?: Array<{ slug?: string; name?: string; is_current?: boolean; models?: string[]; authenticated?: boolean }>
  }
  if (Array.isArray(obj.providers)) {
    const out: NativeModelOptionRow[] = []
    const sorted = [...obj.providers].sort((a, b) => Number(Boolean(b.is_current)) - Number(Boolean(a.is_current)))
    for (const p of sorted) {
      const provider = p.slug || p.name
      if (!provider || !Array.isArray(p.models)) continue
      for (const m of p.models) {
        if (typeof m === 'string' && m.trim()) {
          out.push({ provider, model: m, label: m })
        }
      }
    }
    return out
  }
  if (Array.isArray(obj.options)) return obj.options
  if (Array.isArray(obj.models)) return obj.models
  return []
}

export function mapNativeSourceToChannel(source?: string | null): '飞书' | 'Android' | '网页' | '本地' | '桌面' {
  const s = (source ?? '').toLowerCase()
  if (s.includes('feishu') || s.includes('lark')) return '飞书'
  if (s.includes('android')) return 'Android'
  if (s.includes('web')) return '网页'
  if (s.includes('cli') || s.includes('tui')) return '本地'
  return '桌面'
}

export class HermesHarnessClient {
  private nativeConnected = false
  private nativeListenersBound = false
  private seq = 0
  private pending = new Map<number, PendingRpc>()
  private listeners = new Set<(event: HarnessWsEvent) => void>()
  private connectFlight: Promise<void> | null = null

  isAvailable(): boolean {
    return isTauriRuntime()
  }

  isConnected(): boolean {
    return this.nativeConnected
  }

  onEvent(listener: (event: HarnessWsEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async ensureGateway(forceRefresh = false): Promise<HarnessStatus> {
    return invokeNative<HarnessStatus>('harness_ensure_gateway', { forceRefresh })
  }

  async getLocalGatewayConfig(): Promise<LocalGatewayConfig> {
    return invokeNative<LocalGatewayConfig>('get_local_gateway_config')
  }

  async saveLocalGatewayConfig(hermesHome: string, launcherPath: string): Promise<HarnessStatus> {
    return invokeNative<HarnessStatus>('save_local_gateway_config', { hermesHome, launcherPath })
  }

  async httpRequest<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
    return invokeNative<T>('harness_http_request', { method, path, body: body ?? null })
  }

  async getModelOptions(refresh = false): Promise<NativeModelOptionRow[]> {
    const query = refresh ? '/api/model/options?explicit_only=1&refresh=1' : '/api/model/options?explicit_only=1'
    const res = await this.httpRequest<unknown>('GET', query)
    return parseModelOptionsResponse(res)
  }

  async listSessions(limit = 100): Promise<NativeSessionSummary[]> {
    const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 100)
    const res = await this.httpRequest<{ sessions?: NativeSessionSummary[] } | NativeSessionSummary[]>(
      'GET',
      `/api/sessions?limit=${safeLimit}&offset=0&min_messages=0&order=recent&include_archived=true`
    )
    if (Array.isArray(res)) return res
    return Array.isArray(res?.sessions) ? res.sessions : []
  }

  async getSessionMessages(sessionId: string): Promise<NativeStoredMessage[]> {
    const res = await this.httpRequest<{ messages?: NativeStoredMessage[] } | NativeStoredMessage[]>(
      'GET',
      `/api/sessions/${encodeURIComponent(sessionId)}/messages`
    )
    if (Array.isArray(res)) return res
    return Array.isArray(res?.messages) ? res.messages : []
  }

  async deleteSession(sessionId: string): Promise<void> {
    const enc = encodeURIComponent(sessionId)
    const requestId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

    let expectedRevision: number | null = null
    let expectedGeneration: number | null = null
    let snapshotRouteMissing = false

    try {
      const snap = await this.httpRequest<{
        exists?: boolean
        runtime_revision?: number
        runtime_generation?: number
      }>('GET', `/api/sessions/${enc}/mutation-snapshot`)
      if (snap && snap.exists === false) return
      if (typeof snap?.runtime_revision === 'number') expectedRevision = snap.runtime_revision
      if (typeof snap?.runtime_generation === 'number') expectedGeneration = snap.runtime_generation
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes('No such API endpoint')) {
        snapshotRouteMissing = true
      } else {
        throw err
      }
    }

    if (snapshotRouteMissing) {
      await this.httpRequest('DELETE', `/api/sessions/${enc}`)
      return
    }

    const params = new URLSearchParams()
    params.set('request_id', requestId)
    if (expectedRevision !== null) params.set('expected_revision', String(expectedRevision))
    if (expectedGeneration !== null) params.set('expected_generation', String(expectedGeneration))
    await this.httpRequest('DELETE', `/api/sessions/${enc}?${params.toString()}`)
  }

  async bulkDeleteSessions(sessionIds: string[]): Promise<{ deleted: number; skipped_active?: string[] }> {
    if (sessionIds.length === 0) return { deleted: 0 }
    const res = await this.httpRequest<{ ok?: boolean; deleted?: number; skipped_active?: string[] }>(
      'POST',
      '/api/sessions/bulk-delete',
      { ids: sessionIds }
    )
    return {
      deleted: typeof res?.deleted === 'number' ? res.deleted : sessionIds.length,
      skipped_active: Array.isArray(res?.skipped_active) ? res.skipped_active : undefined
    }
  }

  private async patchSessionFenced(sessionId: string, fields: Record<string, unknown>): Promise<void> {
    const enc = encodeURIComponent(sessionId)
    const requestId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`

    let expectedRevision: number | null = null
    let expectedGeneration: number | null = null
    let snapshotRouteMissing = false

    try {
      const snap = await this.httpRequest<{
        exists?: boolean
        runtime_revision?: number
        runtime_generation?: number
      }>('GET', `/api/sessions/${enc}/mutation-snapshot`)
      if (snap && snap.exists === false) return
      if (typeof snap?.runtime_revision === 'number') expectedRevision = snap.runtime_revision
      if (typeof snap?.runtime_generation === 'number') expectedGeneration = snap.runtime_generation
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes('No such API endpoint')) {
        snapshotRouteMissing = true
      } else {
        throw err
      }
    }

    const body: Record<string, unknown> = { ...fields }
    if (!snapshotRouteMissing) {
      body.request_id = requestId
      if (expectedRevision !== null) body.expected_revision = expectedRevision
      if (expectedGeneration !== null) body.expected_generation = expectedGeneration
    }
    await this.httpRequest('PATCH', `/api/sessions/${enc}`, body)
  }

  async archiveSession(sessionId: string, archived: boolean): Promise<void> {
    await this.patchSessionFenced(sessionId, archived ? { archived: true, pinned: false } : { archived: false })
  }

  async renameSession(sessionId: string, title: string): Promise<void> {
    const clean = title.trim()
    if (!clean) return
    await this.patchSessionFenced(sessionId, { title: clean })
  }

  async forkSession(sessionId: string, title?: string): Promise<{ id: string; title?: string }> {
    const enc = encodeURIComponent(sessionId)
    const body: Record<string, unknown> = {}
    if (title && title.trim()) body.title = title.trim()
    const res = await this.httpRequest<{
      session?: { id?: string; title?: string }
      id?: string
      title?: string
    }>('POST', `/api/sessions/${enc}/fork`, body)
    const id = res?.session?.id ?? res?.id
    if (!id) throw new Error('网关未返回分支会话 ID')
    return { id, title: res?.session?.title ?? res?.title }
  }

  async getGatewayStatus(): Promise<GatewayStatusInfo> {
    const res = await this.httpRequest<GatewayStatusInfo>('GET', '/api/status')
    return res && typeof res === 'object' ? res : {}
  }

  async listMessagingPlatforms(): Promise<MessagingPlatformInfo[]> {
    const res = await this.httpRequest<{ platforms?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
      'GET',
      '/api/messaging/platforms'
    )
    const rows = Array.isArray(res) ? res : Array.isArray(res?.platforms) ? res.platforms : []
    return rows
      .map(p => ({
        id: String(p.id ?? p.platform ?? '').trim(),
        label: String(p.label ?? p.name ?? p.id ?? '').trim(),
        enabled: Boolean(p.enabled),
        configured: Boolean(p.configured),
        state: String(p.state ?? (p.connected ? 'connected' : p.configured ? 'configured' : 'unconfigured')),
        detail: typeof p.error === 'string' && p.error ? p.error : typeof p.detail === 'string' ? p.detail : undefined
      }))
      .filter(p => p.id)
  }

  async testMessagingPlatform(platformId: string): Promise<{ ok: boolean; message: string }> {
    const res = await this.httpRequest<{ ok?: boolean; state?: string; detail?: string; message?: string; error?: string }>(
      'POST',
      `/api/messaging/platforms/${encodeURIComponent(platformId)}/test`
    )
    const ok = Boolean(res?.ok ?? res?.state === 'connected')
    const message = String(res?.message ?? res?.detail ?? res?.error ?? (ok ? '渠道连通正常' : '渠道未连接'))
    return { ok, message }
  }

  async listMcpServers(): Promise<McpServerInfo[]> {
    const res = await this.httpRequest<{ servers?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>>(
      'GET',
      '/api/mcp/servers'
    )
    const rows = Array.isArray(res) ? res : Array.isArray(res?.servers) ? res.servers : []
    return rows
      .map(s => ({
        name: String(s.name ?? '').trim(),
        enabled: s.enabled !== false,
        transport: typeof s.transport === 'string' ? s.transport : s.url ? 'http' : 'stdio',
        command: typeof s.command === 'string' ? s.command : undefined,
        url: typeof s.url === 'string' ? s.url : undefined,
        source: typeof s.source === 'string' ? s.source : undefined
      }))
      .filter(s => s.name)
  }

  async toggleMcpServer(name: string, enabled: boolean): Promise<void> {
    await this.httpRequest('PUT', `/api/mcp/servers/${encodeURIComponent(name)}/enabled`, { enabled })
  }

  async testMcpServer(name: string): Promise<{ ok: boolean; message: string }> {
    const res = await this.httpRequest<{ ok?: boolean; tools_count?: number; detail?: string; message?: string; error?: string }>(
      'POST',
      `/api/mcp/servers/${encodeURIComponent(name)}/test`
    )
    const ok = Boolean(res?.ok)
    const countHint = typeof res?.tools_count === 'number' ? `（发现 ${res.tools_count} 个工具）` : ''
    const message = String(res?.message ?? res?.detail ?? res?.error ?? (ok ? `连接正常${countHint}` : '测试失败'))
    return { ok, message }
  }

  async getModelInfo(): Promise<NativeModelInfo> {
    return this.httpRequest<NativeModelInfo>('GET', '/api/model/info')
  }

  async setGlobalModel(provider: string, model: string): Promise<void> {
    await this.httpRequest('POST', '/api/model/set', { scope: 'main', provider, model })
  }

  async connect(): Promise<void> {
    if (this.isConnected()) return
    if (this.connectFlight) return this.connectFlight

    this.connectFlight = (async () => {
      if (!this.nativeListenersBound) {
        await listenNative<string>('hermes-ws-message', raw => {
          this.handleFrame(raw)
        })
        await listenNative<string>('hermes-ws-closed', reason => {
          this.nativeConnected = false
          for (const [, waiter] of this.pending) {
            clearTimeout(waiter.timer)
            waiter.reject(new Error(`Hermes gateway WebSocket ${reason || 'closed'}`))
          }
          this.pending.clear()
        })
        this.nativeListenersBound = true
      }
      await invokeNative<void>('harness_ws_connect')
      this.nativeConnected = true
    })().finally(() => {
      this.connectFlight = null
    })

    return this.connectFlight
  }

  private handleFrame(raw: string): void {
    let frame: Record<string, unknown>
    try {
      frame = JSON.parse(raw) as Record<string, unknown>
    } catch {
      return
    }

    if (typeof frame.id === 'number' && this.pending.has(frame.id)) {
      const waiter = this.pending.get(frame.id)!
      this.pending.delete(frame.id)
      clearTimeout(waiter.timer)
      if (frame.error) {
        const errObj = frame.error as { message?: string }
        waiter.reject(new Error(errObj.message || JSON.stringify(frame.error)))
      } else {
        waiter.resolve(frame.result)
      }
      return
    }

    // Handle canonical JSON-RPC event envelope: { jsonrpc: "2.0", method: "event", params: { type, session_id, payload } }
    if (frame.method === 'event' && frame.params && typeof frame.params === 'object') {
      const params = frame.params as Record<string, unknown>
      if (typeof params.type === 'string') {
        const event: HarnessWsEvent = {
          type: params.type,
          session_id: typeof params.session_id === 'string' ? params.session_id : undefined,
          payload: (params.payload && typeof params.payload === 'object' ? params.payload : {}) as Record<string, unknown>
        }
        for (const listener of this.listeners) {
          listener(event)
        }
        return
      }
    }

    if (typeof frame.type === 'string') {
      const event: HarnessWsEvent = {
        type: frame.type,
        session_id: typeof frame.session_id === 'string' ? frame.session_id : undefined,
        payload: (frame.payload && typeof frame.payload === 'object' ? frame.payload : {}) as Record<string, unknown>
      }
      for (const listener of this.listeners) {
        listener(event)
      }
    }
  }

  async request<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    await this.connect()
    if (!this.nativeConnected) {
      throw new Error('Hermes gateway WebSocket is not connected')
    }
    const id = ++this.seq
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`RPC timeout for ${method}`))
      }, 30_000)

      this.pending.set(id, {
        resolve: v => resolve(v as T),
        reject,
        timer
      })
      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params })
      void invokeNative<void>('harness_ws_send', { payload }).catch(err => {
        const waiter = this.pending.get(id)
        if (waiter) {
          this.pending.delete(id)
          clearTimeout(waiter.timer)
          waiter.reject(err instanceof Error ? err : new Error(String(err)))
        }
      })
    })
  }

  async createSession(opts?: {
    cwd?: string
    model?: string
    provider?: string
    reasoningEffort?: ReasoningEffort
  }): Promise<{ sessionId: string; storedSessionId: string }> {
    const reqId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const params: Record<string, unknown> = {
      source: 'gui',
      request_id: reqId
    }
    if (opts?.cwd && opts.cwd.trim()) params.cwd = opts.cwd.trim()
    if (opts?.model) params.model = opts.model
    if (opts?.provider) params.provider = opts.provider
    if (opts?.reasoningEffort && opts.reasoningEffort !== 'default') {
      params.reasoning_effort = opts.reasoningEffort
    }
    const res = await this.request<{ session_id?: string; stored_session_id?: string }>('session.create', params)
    const sessionId = res.session_id ?? res.stored_session_id
    if (!sessionId) throw new Error('Gateway session.create did not return a session_id')
    return { sessionId, storedSessionId: res.stored_session_id ?? sessionId }
  }

  async setSessionYolo(sessionId: string, enabled: boolean): Promise<void> {
    await this.request('config.set', {
      session_id: sessionId,
      key: 'yolo',
      value: enabled ? 'on' : 'off',
      scope: 'session'
    })
  }

  async setSessionModel(sessionId: string, provider: string, model: string): Promise<void> {
    const value = provider ? `${model} --provider ${provider}` : model
    await this.request('config.set', {
      session_id: sessionId,
      key: 'model',
      value,
      confirm_expensive_model: true
    })
  }

  async resetSessionModel(sessionId: string): Promise<void> {
    await this.request('config.set', {
      session_id: sessionId,
      key: 'model',
      value: 'reset'
    })
  }

  async setSessionReasoning(sessionId: string, effort: ReasoningEffort): Promise<void> {
    const value = effort === 'default' ? 'medium' : effort
    await this.request('config.set', {
      session_id: sessionId,
      key: 'reasoning',
      value,
      scope: 'session'
    })
  }

  async setGlobalReasoning(effort: Exclude<ReasoningEffort, 'default'>): Promise<void> {
    await this.request('config.set', {
      key: 'reasoning',
      value: effort,
      scope: 'global'
    })
  }

  async listCustomEndpoints(): Promise<CustomEndpointRecord[]> {
    const res = await this.httpRequest<{ endpoints?: CustomEndpointRecord[] } | CustomEndpointRecord[]>(
      'GET',
      '/api/providers/custom-endpoints'
    )
    const rows = Array.isArray(res) ? res : Array.isArray(res?.endpoints) ? res.endpoints : []
    return rows.map(row => ({
      ...row,
      is_default: Boolean(row.is_default ?? row.is_current)
    }))
  }

  async upsertCustomEndpoint(payload: CustomEndpointPayload): Promise<void> {
    await this.httpRequest('POST', '/api/providers/custom-endpoints', payload)
  }

  async activateCustomEndpoint(endpointId: string): Promise<void> {
    await this.httpRequest('POST', `/api/providers/custom-endpoints/${encodeURIComponent(endpointId)}/activate`)
  }

  async deleteCustomEndpoint(endpointId: string): Promise<void> {
    await this.httpRequest('DELETE', `/api/providers/custom-endpoints/${encodeURIComponent(endpointId)}`)
  }

  async probeCustomEndpointModels(payload: {
    base_url: string
    api_key?: string
    api_mode?: string
    model?: string
    provider_id?: string
  }): Promise<{ ok: boolean; models: string[]; message?: string }> {
    const out = new Set<string>()
    let message = ''
    try {
      const res = await this.httpRequest<{ ok?: boolean; models?: string[]; message?: string }>(
        'POST',
        '/api/providers/custom-endpoints/validate',
        {
          name: payload.provider_id || 'probe',
          base_url: payload.base_url,
          api_key: payload.api_key || '',
          api_mode: payload.api_mode || '',
          model: payload.model || ''
        }
      )
      if (Array.isArray(res?.models)) {
        for (const m of res.models) {
          if (typeof m === 'string' && m.trim()) out.add(m.trim())
        }
      }
      if (res?.message) message = res.message
    } catch (err) {
      message = err instanceof Error ? err.message : String(err)
    }

    // If probing without re-entering API key returned no models (key lives in gateway config.yaml),
    // fall back to the gateway's live /api/models catalog for this provider.
    if (out.size === 0 && payload.provider_id) {
      try {
        const raw = await this.httpRequest<unknown>('GET', '/api/model/options?refresh=1')
        const catalog = parseModelOptionsResponse(raw)
        const target = payload.provider_id.trim().toLowerCase()
        for (const row of catalog) {
          const prov = (row.provider ?? '').trim().toLowerCase()
          const mdl = (row.model ?? '').trim()
          if (prov === target && mdl) {
            out.add(mdl)
          }
        }
      } catch {
        // ignore fallback error
      }
    }

    return {
      ok: out.size > 0,
      models: Array.from(out),
      message: out.size > 0 ? undefined : message || '未扫描到可用模型，可检查 Base URL / API Key 或手动补充'
    }
  }

  async getGatewayConfig(): Promise<Record<string, unknown>> {
    const res = await this.httpRequest<Record<string, unknown>>('GET', '/api/config')
    return res && typeof res === 'object' ? res : {}
  }

  async updateGatewayConfig(config: Record<string, unknown>): Promise<void> {
    await this.httpRequest('PUT', '/api/config', config)
  }

  async listCronJobs(): Promise<NativeCronJob[]> {
    const res = await this.httpRequest<{ jobs?: NativeCronJob[] } | NativeCronJob[]>('GET', '/api/cron/jobs')
    if (Array.isArray(res)) return res
    return Array.isArray(res?.jobs) ? res.jobs : []
  }

  async triggerCronJob(jobId: string): Promise<void> {
    await this.httpRequest('POST', `/api/cron/jobs/${encodeURIComponent(jobId)}/trigger`)
  }

  async setCronJobPaused(jobId: string, paused: boolean): Promise<void> {
    await this.httpRequest('POST', `/api/cron/jobs/${encodeURIComponent(jobId)}/${paused ? 'pause' : 'resume'}`)
  }

  async createCronJob(name: string, schedule: string, prompt: string): Promise<void> {
    await this.httpRequest('POST', '/api/cron/jobs', { name, schedule, prompt })
  }

  async listSkills(): Promise<NativeSkillItem[]> {
    const res = await this.httpRequest<{ skills?: NativeSkillItem[] } | NativeSkillItem[]>('GET', '/api/skills')
    if (Array.isArray(res)) return res
    return Array.isArray(res?.skills) ? res.skills : []
  }

  async toggleSkill(name: string, enabled: boolean): Promise<void> {
    await this.httpRequest('PUT', '/api/skills/toggle', { name, enabled })
  }

  async getSkillContent(name: string): Promise<{ name: string; content: string; path?: string }> {
    return this.httpRequest<{ name: string; content: string; path?: string }>(
      'GET',
      `/api/skills/content?name=${encodeURIComponent(name)}`
    )
  }

  async createSkill(name: string, content: string, category?: string): Promise<void> {
    await this.httpRequest('POST', '/api/skills', {
      name,
      content,
      category: category?.trim() || null
    })
  }

  async updateSkillContent(name: string, content: string): Promise<void> {
    await this.httpRequest('PUT', '/api/skills/content', { name, content })
  }

  async lockSkill(name: string, locked: boolean): Promise<void> {
    await this.httpRequest('PUT', '/api/skills/lock', { name, locked })
  }

  async readSoulMd(): Promise<string> {
    return invokeNative<string>('read_soul_md')
  }

  async writeSoulMd(content: string): Promise<void> {
    await invokeNative<void>('write_soul_md', { content })
  }

  async listLocalMemories(projectSlug?: string | null): Promise<LocalMemoryEntry[]> {
    return invokeNative<LocalMemoryEntry[]>('list_local_memories', { projectSlug: projectSlug ?? null })
  }

  async appendLocalMemory(scope: 'global' | 'project', note: string, projectSlug?: string | null): Promise<LocalMemoryEntry> {
    return invokeNative<LocalMemoryEntry>('append_local_memory', { scope, note, projectSlug: projectSlug ?? null })
  }

  async listArchiveDocs(): Promise<ArchiveDocEntry[]> {
    return invokeNative<ArchiveDocEntry[]>('list_archive_docs')
  }

  async readArchiveDoc(name: string): Promise<string> {
    return invokeNative<string>('read_archive_doc', { name })
  }

  async saveArchiveDoc(name: string, content: string): Promise<ArchiveDocEntry> {
    return invokeNative<ArchiveDocEntry>('save_archive_doc', { name, content })
  }

  async savePastedAttachment(filename: string, base64Data: string): Promise<string> {
    return invokeNative<string>('save_pasted_attachment', { filename, base64Data })
  }

  async setMinimizeToTray(enabled: boolean): Promise<boolean> {
    return invokeNative<boolean>('set_minimize_to_tray', { enabled })
  }

  async listProjects(): Promise<ProjectItem[]> {
    return invokeNative<ProjectItem[]>('list_projects')
  }

  async saveProjects(projects: ProjectItem[]): Promise<ProjectItem[]> {
    return invokeNative<ProjectItem[]>('save_projects', { projects })
  }

  async pickFolder(initialDir?: string | null): Promise<string | null> {
    return invokeNative<string | null>('pick_folder', { initialDir: initialDir ?? null })
  }

  async resumeSession(sessionId: string): Promise<string> {
    const res = await this.request<{ session_id?: string }>('session.resume', { session_id: sessionId })
    return res.session_id ?? sessionId
  }

  async getSessionInfo(sessionId: string): Promise<{ execution_generation?: number; execution_state?: string }> {
    return this.request<{ execution_generation?: number; execution_state?: string }>('session.info', {
      session_id: sessionId
    })
  }

  async submitPrompt(sessionId: string, text: string): Promise<{ admission_id?: string; execution_generation?: number; status?: string }> {
    const submissionId = `sub_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    return this.request<{ admission_id?: string; execution_generation?: number; status?: string }>('prompt.submit', {
      session_id: sessionId,
      text,
      submission_id: submissionId
    })
  }

  async steerSession(
    sessionId: string,
    text: string,
    executionGeneration: number
  ): Promise<{ status?: 'queued' | 'rejected'; delivered?: boolean; execution_generation?: number }> {
    return this.request<{ status?: 'queued' | 'rejected'; delivered?: boolean; execution_generation?: number }>('session.steer', {
      session_id: sessionId,
      text,
      execution_generation: executionGeneration
    })
  }

  async interrupt(sessionId: string): Promise<void> {
    await this.request('session.interrupt', { session_id: sessionId })
  }

  async respondApproval(sessionId: string, promptId: string, choice: 'once' | 'session' | 'always' | 'deny'): Promise<void> {
    await this.request('approval.respond', {
      session_id: sessionId,
      prompt_id: promptId,
      choice
    })
  }
}

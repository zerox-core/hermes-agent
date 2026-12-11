import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  type ArchiveDocEntry,
  type CustomEndpointPayload,
  type CustomEndpointRecord,
  extractMessageText,
  extractProvidersFromConfig,
  type GatewayStatusInfo,
  type HarnessWsEvent,
  HermesHarnessClient,
  type LocalMemoryEntry,
  mapNativeSourceToChannel,
  type McpServerInfo,
  type MessagingPlatformInfo,
  type NativeCronJob,
  type NativeSkillItem,
  type ReasoningEffort
} from '../services/hermes-harness'
import {
  type ActivityCacheEntry,
  distillProjectActivity,
  loadActivityCache,
  loadActivityTtlHours,
  partitionExpiredAndActive,
  sanitizeForCloudMemory,
  saveActivityCache,
  saveActivityTtlHours
} from '../services/memory-sync'
import { AssistantTransport } from '../services/transport'
import type {
  AssistantSession,
  AssistantTab,
  ChatMessage,
  CloudEnvMode,
  DeviceId,
  DeviceInfo,
  EndpointKind,
  HubConnectionConfig,
  HubTestResult,
  LeaseSnapshot,
  MemoryItem,
  ModelOption,
  PersonaConfig,
  ProjectItem,
  QueuedMessageItem,
  RightPanelMode,
  ThemeMode,
  TodayTask,
  WorkbenchTab
} from '../types/assistant'

const INITIAL_MODELS: ModelOption[] = [
  { id: 'Hermes · Large', provider: 'hermes', model: 'hermes-large', desc: '均衡旗舰 · 推荐日常助手' },
  { id: 'Hermes · Fast', provider: 'hermes', model: 'hermes-fast', desc: '极速响应 · 轻量问答与摘要' },
  { id: 'Claude · Sonnet', provider: 'anthropic', model: 'claude-sonnet', desc: '长文写作与细致推理' },
  { id: 'Local · Qwen', provider: 'local', model: 'qwen-local', desc: '本机离线隐私模型' }
]

const INITIAL_TODAY: TodayTask[] = [
  { id: 't1', text: '09:30 简报已发', done: true, sessionId: 'main' },
  { id: 't2', text: '14:00 桌面端评审', done: false, sessionId: 'main' },
  { id: 't3', text: '18:00 提醒 · 备份', done: false, sessionId: 'main' }
]

const INITIAL_MEMORIES: MemoryItem[] = [
  { id: 'm1', source: 'Android', time: '昨晚 22:18', text: '想要一个轻量、低占用的通用个人助手，不拿它做重度编程 IDE。' },
  { id: 'm2', source: '飞书', time: '今天 09:30', text: '每日简报按 08:00 生成草稿，需审批后再推送飞书。' },
  { id: 'm3', source: '桌面', time: '昨天 16:40', text: '仓库只保留 origin（zerox-core），不加回官方 upstream。' }
]

const PINNED_MAIN_SESSION: AssistantSession = {
  id: 'main',
  pinned: true,
  group: '主助手',
  title: '主助手 · 随时问',
  subtitle: '原生 Hermes Harness 已就绪',
  status: 'idle',
  channel: '跨端',
  endpoint: 'local',
  messages: []
}

const DEMO_SESSIONS: AssistantSession[] = [
  PINNED_MAIN_SESSION,
  {
    id: 'demo-1',
    group: 'Hermes 桌面端',
    title: '新项目 · 记忆接续',
    subtitle: '浏览器预览模式',
    status: 'idle',
    channel: '桌面',
    endpoint: 'local',
    messages: [
      { id: 'd1', role: 'user', text: '介绍一下现在的轻量化 Hermes 助手架构' },
      {
        id: 'd2',
        role: 'assistant',
        tools: [{ name: '原生 Harness', detail: '在 Tauri 桌面壳中自动直连本地 Hermes Gateway' }],
        intro: '在原生桌面壳中启动后，将自动加载 F:\\hermes 的真实历史会话、模型目录、工具调用流与实时审批。'
      }
    ]
  }
]

const transport = new AssistantTransport()
const harness = new HermesHarnessClient()
const SESSION_MODELS_STORAGE_KEY = 'hermes_assistant_session_models_v1'
const SESSION_REASONING_STORAGE_KEY = 'hermes_assistant_session_reasoning_v1'
const PROJECT_CLOUD_MEM_KEY = 'hermes_assistant_project_cloud_mem_v1'
const CLOUD_ENV_MODE_KEY = 'hermes_assistant_cloud_env_mode_v1'
const SANDBOX_HUB_KEY = 'hermes_assistant_sandbox_hub_v1'
const PROJECTS_PREVIEW_KEY = 'hermes_assistant_projects_preview_v1'
const AUTO_LOCAL_ROUTE_KEY = 'hermes_assistant_auto_local_route_v1'

function loadAutoLocalRoute(): boolean {
  try {
    const raw = window.localStorage.getItem(AUTO_LOCAL_ROUTE_KEY)
    if (raw === '0' || raw === 'false') return false
  } catch {
    // ignore
  }
  return true
}

function detectLocalIntent(text: string): { matched: boolean; reason?: string } {
  const s = text.trim()
  if (!s) return { matched: false }
  if (/[a-zA-Z]:\\/.test(s)) return { matched: true, reason: '包含本机磁盘路径' }
  if (s.includes('[已附带文件:')) return { matched: true, reason: '包含本机附件' }
  if (/\b(127\.0\.0\.1|localhost|hermes_home)\b/i.test(s)) return { matched: true, reason: '涉及本机服务/目录' }
  if (/(本机|本地文件|本地目录|本地路径|本地环境|本地日志|本地进程|本地端口|本地项目|本地仓库|电脑上|桌面文件|[cdefCDEF]盘|查进程|看进程|查端口|看端口|打开文件夹|本机网关)/.test(s)) {
    return { matched: true, reason: '涉及本机文件或系统查询' }
  }
  return { matched: false }
}

function loadCloudEnvMode(): CloudEnvMode {
  try {
    const raw = window.localStorage.getItem(CLOUD_ENV_MODE_KEY)
    if (raw === 'local_only' || raw === 'sandbox' || raw === 'production') return raw
  } catch {
    // ignore
  }
  return 'local_only'
}

function loadSandboxHub(): { baseUrl: string; namespace: string } {
  try {
    const raw = window.localStorage.getItem(SANDBOX_HUB_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { baseUrl?: string; namespace?: string }
      return {
        baseUrl: typeof parsed.baseUrl === 'string' ? parsed.baseUrl : '',
        namespace: typeof parsed.namespace === 'string' && parsed.namespace.trim() ? parsed.namespace : 'dev-test'
      }
    }
  } catch {
    // ignore
  }
  return { baseUrl: '', namespace: 'dev-test' }
}

function loadPreviewProjects(): ProjectItem[] {
  try {
    const raw = window.localStorage.getItem(PROJECTS_PREVIEW_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as ProjectItem[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function loadProjectCloudMemPrefs(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(PROJECT_CLOUD_MEM_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, boolean>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function saveProjectCloudMemPrefs(map: Record<string, boolean>): void {
  try {
    window.localStorage.setItem(PROJECT_CLOUD_MEM_KEY, JSON.stringify(map))
  } catch {
    // ignore storage errors
  }
}

interface ModelSelection {
  provider: string
  model: string
}

function loadSessionReasoningOverrides(): Record<string, ReasoningEffort> {
  try {
    const raw = window.localStorage.getItem(SESSION_REASONING_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, ReasoningEffort>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function persistSessionReasoningOverrides(map: Record<string, ReasoningEffort>): void {
  try {
    window.localStorage.setItem(SESSION_REASONING_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // ignore storage quota errors
  }
}

function loadSessionModelOverrides(): Record<string, ModelSelection> {
  try {
    const raw = window.localStorage.getItem(SESSION_MODELS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, ModelSelection>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function persistSessionModelOverrides(map: Record<string, ModelSelection>): void {
  try {
    window.localStorage.setItem(SESSION_MODELS_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // ignore storage quota errors
  }
}

export function useAssistantStore() {
  const [theme, setTheme] = useState<ThemeMode>('dark')
  const [draftEndpoint, setDraftEndpoint] = useState<EndpointKind>('local')
  const [models, setModels] = useState<ModelOption[]>(() => (harness.isAvailable() ? [] : INITIAL_MODELS))
  const [modelsLoading, setModelsLoading] = useState<boolean>(() => harness.isAvailable())
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [globalModel, setGlobalModel] = useState<ModelSelection>(() =>
    harness.isAvailable()
      ? { provider: '', model: '' }
      : { provider: INITIAL_MODELS[0].provider, model: INITIAL_MODELS[0].model }
  )
  const [sessionModelOverrides, setSessionModelOverrides] = useState<Record<string, ModelSelection>>(() =>
    loadSessionModelOverrides()
  )
  const [draftModelOverride, setDraftModelOverride] = useState<ModelSelection | null>(null)
  const [globalReasoning, setGlobalReasoning] = useState<ReasoningEffort>('default')
  const [sessionReasoningOverrides, setSessionReasoningOverrides] = useState<Record<string, ReasoningEffort>>(() =>
    loadSessionReasoningOverrides()
  )
  const [draftReasoningOverride, setDraftReasoningOverride] = useState<ReasoningEffort | null>(null)
  const [customEndpoints, setCustomEndpoints] = useState<CustomEndpointRecord[]>([])
  const [rawGatewayConfig, setRawGatewayConfig] = useState<Record<string, unknown>>({})
  const [cronJobs, setCronJobs] = useState<NativeCronJob[]>([])
  const [soulMd, setSoulMd] = useState('')
  const [localMemories, setLocalMemories] = useState<LocalMemoryEntry[]>([])
  const [nativeSkills, setNativeSkills] = useState<NativeSkillItem[]>([])
  const [archiveDocs, setArchiveDocs] = useState<ArchiveDocEntry[]>([])
  const [activeDocName, setActiveDocName] = useState('每日复盘.md')
  const [activeDocContent, setActiveDocContent] = useState('# 每日复盘\n\n在右侧资料库可随时新建、编辑、预览 Markdown 与 HTML 报告。')
  const [minimizeToTray, setMinimizeToTrayState] = useState(true)
  const [projectCloudMemPrefs, setProjectCloudMemPrefs] = useState<Record<string, boolean>>(() =>
    loadProjectCloudMemPrefs()
  )
  const [gatewayConfig, setGatewayConfig] = useState<{
    hermesHome: string
    launcherPath: string
    apiOrigin: string | null
    running: boolean
  }>({
    hermesHome: 'F:\\hermes',
    launcherPath: 'F:\\hermes\\bin\\hermes.exe',
    apiOrigin: null,
    running: false
  })
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [projects, setProjects] = useState<ProjectItem[]>(() => (harness.isAvailable() ? [] : loadPreviewProjects()))
  const [draftProjectId, setDraftProjectId] = useState<string | null>(null)
  const [cloudEnvMode, setCloudEnvModeState] = useState<CloudEnvMode>(() => loadCloudEnvMode())
  const [sandboxHub, setSandboxHubState] = useState<{ baseUrl: string; namespace: string }>(() => loadSandboxHub())
  const [localBridgeEnabled, setLocalBridgeEnabled] = useState(true)
  const [autoLocalRoute, setAutoLocalRouteState] = useState<boolean>(() => loadAutoLocalRoute())
  const [activityCache, setActivityCacheState] = useState<ActivityCacheEntry[]>(() => loadActivityCache())
  const [activityTtlHours, setActivityTtlHoursState] = useState<number>(() => loadActivityTtlHours())
  const activityCacheRef = useRef<ActivityCacheEntry[]>(activityCache)
  const sessionsRef = useRef<AssistantSession[]>([])
  const onLocalTurnCompletedRef = useRef<((uiId: string) => void) | null>(null)
  const [rightMode, setRightMode] = useState<RightPanelMode>('assistant')
  const [assistantTab, setAssistantTab] = useState<AssistantTab>('identity')
  const [workbenchTab, setWorkbenchTab] = useState<WorkbenchTab>('files')
  const [deviceFilter, setDeviceFilter] = useState<DeviceId | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [sessions, setSessions] = useState<AssistantSession[]>(() => (harness.isAvailable() ? [PINNED_MAIN_SESSION] : DEMO_SESSIONS))
  const [todayTasks, setTodayTasks] = useState<TodayTask[]>(() => (harness.isAvailable() ? [] : INITIAL_TODAY))
  const [memories, setMemories] = useState<MemoryItem[]>(() => (harness.isAvailable() ? [] : INITIAL_MEMORIES))
  const [persona, setPersona] = useState<PersonaConfig>({
    name: 'Hermes · 个人助理',
    shortName: 'Hermes',
    tone: '简洁、直接、主动梳理重点，跨端记忆自动衔接',
    boundary: '默认不执行破坏性本机操作，涉及发送与删除先确认'
  })
  const [skills, setSkills] = useState<Record<string, boolean>>({
    dailyBrief: true,
    webDigest: true,
    fileOrganize: true,
    reminder: true
  })
  const [permissions, setPermissions] = useState<Record<string, boolean>>({
    localBridge: true,
    webSearch: true,
    crossMemory: true,
    yoloMode: false
  })
  const [outlineDoc, setOutlineDoc] = useState('# 项目大纲\n\n原生 Hermes Harness 已接通。')
  const [hubConfig, setHubConfig] = useState<HubConnectionConfig>({
    baseUrl: '',
    configured: false,
    hasToken: false,
    deviceName: '桌面端'
  })
  const [lease, setLease] = useState<LeaseSnapshot>({
    online: true,
    heldByMe: true,
    readOnly: false,
    holderDeviceId: null,
    lastError: null
  })
  const [localGatewayWarm, setLocalGatewayWarm] = useState(false)
  const [harnessConnected, setHarnessConnected] = useState(false)
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatusInfo>({})
  const [messagingPlatforms, setMessagingPlatforms] = useState<MessagingPlatformInfo[]>([])
  const [mcpServers, setMcpServers] = useState<McpServerInfo[]>([])
  const [streamingSessionId, setStreamingSessionId] = useState<string | null>(null)
  const [queuedMessages, setQueuedMessages] = useState<Record<string, QueuedMessageItem[]>>({})
  const [toast, setToast] = useState<string | null>(null)

  const runtimeMapRef = useRef<Map<string, string>>(new Map())
  const executionGenRef = useRef<Map<string, number>>(new Map())
  const streamingSessionIdRef = useRef<string | null>(null)
  const queuedMessagesRef = useRef<Record<string, QueuedMessageItem[]>>({})
  const sendDirectRef = useRef<((sessionId: string, text: string) => Promise<void>) | null>(null)

  useEffect(() => {
    streamingSessionIdRef.current = streamingSessionId
  }, [streamingSessionId])

  useEffect(() => {
    queuedMessagesRef.current = queuedMessages
  }, [queuedMessages])

  const notify = useCallback((message: string) => {
    setToast(message)
    window.setTimeout(() => setToast(prev => (prev === message ? null : prev)), 2600)
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

  const refreshNativeSessions = useCallback(async () => {
    if (!harness.isAvailable()) return
    const list = await harness.listSessions(100)
    const mapped: AssistantSession[] = list.map(row => ({
      id: row.id,
      group: row.cwd ? row.cwd.split(/[\\/]/).filter(Boolean).pop() || 'Hermes 会话' : 'Hermes 会话',
      cwd: row.cwd ?? null,
      title: row.title?.trim() || `会话 ${row.id.slice(0, 8)}`,
      subtitle: row.last_active
        ? new Date(row.last_active * 1000).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
        : '近期会话',
      status: 'idle',
      channel: mapNativeSourceToChannel(row.source),
      endpoint: 'local',
      archived: Boolean(row.archived),
      lastActive: row.last_active ?? null,
      messages: []
    }))
    setSessions([PINNED_MAIN_SESSION, ...mapped])
  }, [])

  // Subscribe to real-time native Hermes Gateway WebSocket events
  useEffect(() => {
    if (!harness.isAvailable()) return

    const unsub = harness.onEvent((event: HarnessWsEvent) => {
      const sid = event.session_id
      if (!sid) return
      const payload = event.payload ?? {}

      // Resolve which UI session id maps to this runtime session id
      let uiId = sid
      for (const [k, v] of runtimeMapRef.current.entries()) {
        if (v === sid) {
          uiId = k
          break
        }
      }

      const updateStreamingAssistant = (
        updater: (msg: ChatMessage) => ChatMessage,
        sessionPatch?: Partial<AssistantSession>
      ) => {
        setSessions(prev =>
          prev.map(s => {
            if (s.id !== uiId) return s
            const msgs = [...s.messages]
            const last = msgs[msgs.length - 1]
            if (last && last.role === 'assistant') {
              msgs[msgs.length - 1] = updater(last)
            } else {
              msgs.push(
                updater({
                  id: `stream_${Date.now()}`,
                  role: 'assistant',
                  intro: '',
                  thinking: '',
                  streaming: true,
                  tools: []
                })
              )
            }
            return { ...s, ...(sessionPatch ?? {}), messages: msgs }
          })
        )
      }

      if (event.type === 'turn.started' || event.type === 'message.start') {
        if (typeof payload.execution_generation === 'number') {
          executionGenRef.current.set(uiId, payload.execution_generation)
        }
        setStreamingSessionId(uiId)
        setSessions(prev =>
          prev.map(s => {
            if (s.id !== uiId) return s
            const last = s.messages[s.messages.length - 1]
            if (last && last.role === 'assistant' && last.streaming) {
              const msgs = [...s.messages]
              msgs[msgs.length - 1] = {
                ...last,
                statusBubble: last.statusBubble ?? { phase: 'thinking', label: '思考中…' }
              }
              return { ...s, status: 'running', subtitle: '思考中…', messages: msgs }
            }
            return {
              ...s,
              status: 'running',
              subtitle: '思考中…',
              messages: [
                ...s.messages,
                {
                  id: `stream_${Date.now()}`,
                  role: 'assistant',
                  intro: '',
                  thinking: '',
                  streaming: true,
                  statusBubble: { phase: 'thinking', label: '思考中…' },
                  tools: []
                }
              ]
            }
          })
        )
        return
      }

      if (event.type === 'thinking.delta') {
        const hint = typeof payload.text === 'string' ? payload.text.trim() : ''
        setStreamingSessionId(uiId)
        updateStreamingAssistant(
          last => ({
            ...last,
            streaming: true,
            statusBubble: { phase: 'thinking', label: '思考中…', detail: hint || undefined }
          }),
          { status: 'running', subtitle: '思考中…' }
        )
        return
      }

      if (event.type === 'reasoning.delta' || event.type === 'reasoning.available') {
        const chunk = typeof payload.text === 'string' ? payload.text : ''
        if (!chunk) return
        setStreamingSessionId(uiId)
        updateStreamingAssistant(
          last => ({
            ...last,
            streaming: true,
            thinking: event.type === 'reasoning.available' ? chunk : (last.thinking ?? '') + chunk,
            statusBubble: { phase: 'thinking', label: '深度思考中…' }
          }),
          { status: 'running', subtitle: '深度思考…' }
        )
        return
      }

      if (event.type === 'status.update') {
        const text = String(payload.message ?? payload.text ?? payload.label ?? '').trim()
        const kind = String(payload.kind ?? '').toLowerCase()
        if (!text) return
        updateStreamingAssistant(last => ({
          ...last,
          statusBubble: {
            phase: kind.includes('compact') ? 'compacting' : 'thinking',
            label: text
          }
        }))
        return
      }

      if (event.type === 'message.delta') {
        const delta = typeof payload.text === 'string' ? payload.text : ''
        if (!delta) return
        setStreamingSessionId(uiId)
        updateStreamingAssistant(
          last => ({
            ...last,
            streaming: true,
            intro: (last.intro ?? '') + delta,
            statusBubble: { phase: 'streaming', label: '正在输出…' }
          }),
          { status: 'running', subtitle: '生成中…' }
        )
        return
      }

      if (event.type === 'tool.generating') {
        const name = typeof payload.name === 'string' && payload.name ? payload.name : '工具'
        updateStreamingAssistant(
          last => ({
            ...last,
            streaming: true,
            statusBubble: { phase: 'tool', label: `准备调用 ${name}…` }
          }),
          { status: 'running', subtitle: `调用 ${name}` }
        )
        return
      }

      if (event.type === 'tool.start' || event.type === 'tool.progress' || event.type === 'tool.complete') {
        const name = typeof payload.name === 'string' ? payload.name : 'tool'
        const dur = typeof payload.duration_s === 'number' ? ` (${payload.duration_s.toFixed(1)}s)` : ''
        const detail =
          event.type === 'tool.start'
            ? '执行中…'
            : event.type === 'tool.progress'
              ? String(payload.preview ?? payload.text ?? '处理中…')
              : `已完成${dur}`
        updateStreamingAssistant(
          last => {
            const tools = [...(last.tools ?? [])]
            const idx = tools.findIndex(t => t.name === name && (t.detail === '执行中…' || t.detail.includes('处理中')))
            if (idx >= 0) tools[idx] = { name, detail }
            else tools.push({ name, detail })
            return {
              ...last,
              streaming: true,
              tools,
              statusBubble:
                event.type === 'tool.complete'
                  ? { phase: 'thinking', label: '整理结果中…' }
                  : { phase: 'tool', label: `正在调用 ${name}…`, detail: event.type === 'tool.progress' ? detail : undefined }
            }
          },
          { status: 'running', subtitle: event.type === 'tool.complete' ? '整理中…' : `执行 ${name}` }
        )
        return
      }

      if (event.type === 'approval.request') {
        const promptId = String(payload.prompt_id ?? payload.request_id ?? `apr_${Date.now()}`)
        const cmdText = String(payload.command ?? payload.description ?? '请求执行本机操作')
        setSessions(prev =>
          prev.map(s => {
            if (s.id !== uiId) return s
            const msgs = [...s.messages]
            const last = msgs[msgs.length - 1]
            const approval = {
              id: promptId,
              title: 'Hermes 工具执行审批',
              preview: cmdText,
              status: 'pending' as const
            }
            if (last && last.role === 'assistant') {
              msgs[msgs.length - 1] = {
                ...last,
                approval,
                statusBubble: { phase: 'tool', label: '等待你的确认…' }
              }
            } else {
              msgs.push({
                id: `apr_${Date.now()}`,
                role: 'assistant',
                intro: '需要你的确认：',
                approval,
                statusBubble: { phase: 'tool', label: '等待你的确认…' }
              })
            }
            return { ...s, status: 'waiting', subtitle: '等待审批', messages: msgs }
          })
        )
        return
      }

      if (event.type === 'turn.failed' || event.type === 'turn.cancelled') {
        const errMsg =
          event.type === 'turn.cancelled'
            ? '已停止生成'
            : String(payload.message ?? payload.error ?? '本轮执行失败')
        setStreamingSessionId(prev => (prev === uiId ? null : prev))
        updateStreamingAssistant(
          last => ({
            ...last,
            streaming: false,
            error: event.type === 'turn.failed' ? errMsg : undefined,
            statusBubble: {
              phase: event.type === 'turn.cancelled' ? 'stopped' : 'error',
              label: errMsg
            }
          }),
          { status: 'idle', subtitle: event.type === 'turn.cancelled' ? '已中断' : '执行异常' }
        )
        return
      }

      if (event.type === 'message.complete' || event.type === 'turn.settled') {
        const finalText = typeof payload.text === 'string' ? payload.text : ''
        setStreamingSessionId(prev => (prev === uiId ? null : prev))
        setSessions(prev =>
          prev.map(s => {
            if (s.id !== uiId) return s
            const msgs = [...s.messages]
            const last = msgs[msgs.length - 1]
            if (last && last.role === 'assistant') {
              msgs[msgs.length - 1] = {
                ...last,
                intro: finalText || last.intro,
                streaming: false,
                statusBubble: last.statusBubble?.phase === 'error' || last.statusBubble?.phase === 'stopped'
                  ? last.statusBubble
                  : undefined
              }
            }
            return { ...s, status: 'idle', subtitle: '刚刚', messages: msgs }
          })
        )
        window.setTimeout(() => {
          onLocalTurnCompletedRef.current?.(uiId)
        }, 250)
        // Drain next queued message for this session if any
        const pendingQueue = queuedMessagesRef.current[uiId] ?? []
        if (pendingQueue.length > 0 && sendDirectRef.current) {
          const [nextItem, ...rest] = pendingQueue
          const nextMap = { ...queuedMessagesRef.current, [uiId]: rest }
          queuedMessagesRef.current = nextMap
          setQueuedMessages(nextMap)
          window.setTimeout(() => {
            void sendDirectRef.current?.(uiId, nextItem.text)
          }, 120)
        }
      }
    })

    // Boot native Hermes Gateway harness automatically inside Tauri
    void (async () => {
      try {
        const st = await harness.ensureGateway(false)
        setLocalGatewayWarm(true)
        setGatewayConfig(prev => ({ ...prev, apiOrigin: st.apiOrigin, running: st.running, launcherPath: st.launcherPath }))
        const gwCfg = await harness.getLocalGatewayConfig().catch(() => null)
        if (gwCfg) setGatewayConfig(gwCfg)
        await harness.connect()
        setHarnessConnected(true)
        setModelsLoading(true)
        setModelsError(null)
        const fetchModelsWithRetry = async () => {
          try {
            const opts = await harness.getModelOptions()
            if (Array.isArray(opts) && opts.length > 0) return { opts, err: null as string | null }
          } catch (firstErr) {
            await new Promise(resolve => window.setTimeout(resolve, 1200))
            try {
              const opts = await harness.getModelOptions(true)
              return { opts, err: null as string | null }
            } catch (secondErr) {
              return {
                opts: [] as Awaited<ReturnType<typeof harness.getModelOptions>>,
                err: secondErr instanceof Error ? secondErr.message : String(firstErr)
              }
            }
          }
          await new Promise(resolve => window.setTimeout(resolve, 1200))
          try {
            const opts = await harness.getModelOptions(true)
            return { opts, err: null as string | null }
          } catch (retryErr) {
            return {
              opts: [] as Awaited<ReturnType<typeof harness.getModelOptions>>,
              err: retryErr instanceof Error ? retryErr.message : String(retryErr)
            }
          }
        }
        const [modelInfo, modelFetchRes, loadedSoul, loadedMems, loadedSkills, loadedDocs, loadedCron, loadedProjects, loadedCfg, loadedEps] = await Promise.all([
          harness.getModelInfo().catch(() => null),
          fetchModelsWithRetry(),
          harness.readSoulMd().catch(() => ''),
          harness.listLocalMemories(null).catch(() => []),
          harness.listSkills().catch(() => []),
          harness.listArchiveDocs().catch(() => []),
          harness.listCronJobs().catch(() => []),
          harness.listProjects().catch(() => []),
          harness.getGatewayConfig().catch(() => ({}) as Record<string, unknown>),
          harness.listCustomEndpoints().catch(() => [] as CustomEndpointRecord[]),
          refreshNativeSessions().catch(() => undefined)
        ])
        const modelOpts = modelFetchRes.opts
        if (loadedSoul) setSoulMd(loadedSoul)
        if (Array.isArray(loadedMems)) setLocalMemories(loadedMems)
        if (Array.isArray(loadedSkills)) setNativeSkills(loadedSkills)
        if (Array.isArray(loadedProjects)) setProjects(loadedProjects)
        if (loadedCfg && typeof loadedCfg === 'object') {
          setRawGatewayConfig(loadedCfg)
          const webObj = (loadedCfg.web as Record<string, unknown> | undefined) ?? {}
          setPermissions(prev => ({ ...prev, webSearch: webObj.keyless_rescue !== false }))
        }
        const mergedEndpoints = loadedEps.length > 0 ? loadedEps : extractProvidersFromConfig(loadedCfg ?? {})
        if (mergedEndpoints.length > 0) setCustomEndpoints(mergedEndpoints)
        if (Array.isArray(loadedDocs) && loadedDocs.length > 0) {
          setArchiveDocs(loadedDocs)
          setActiveDocName(loadedDocs[0].name)
          const firstContent = await harness.readArchiveDoc(loadedDocs[0].name).catch(() => '')
          if (firstContent) setActiveDocContent(firstContent)
        }
        if (Array.isArray(loadedCron) && loadedCron.length > 0) {
          setCronJobs(loadedCron)
          setTodayTasks(
            loadedCron.slice(0, 4).map(j => ({
              id: j.id,
              text: `${j.name || j.id} (${j.schedule || '定时'})`,
              done: Boolean(j.last_status === 'ok' || j.last_status === 'completed'),
              sessionId: 'main'
            }))
          )
        }
        if (Array.isArray(modelOpts) && modelOpts.length > 0) {
          const mappedOpts: ModelOption[] = modelOpts
            .filter(o => o.model && o.provider)
            .map(o => ({
              id: `${o.provider}/${o.model}`,
              provider: o.provider!,
              model: o.model!,
              desc: o.provider!
            }))
          if (mappedOpts.length > 0) setModels(mappedOpts)
          setModelsError(null)
        } else if (modelFetchRes.err) {
          setModelsError(modelFetchRes.err)
        }
        if (modelInfo?.model) {
          setGlobalModel({
            provider: modelInfo.provider ?? '',
            model: modelInfo.model
          })
        }
        setModelsLoading(false)
        notify(`原生 Hermes 网关已连接 (${st.apiOrigin ?? 'ready'})`)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        setModelsError(msg)
        setModelsLoading(false)
        notify(`连接本地网关失败：${msg}`)
      }
    })()

    return unsub
  }, [notify, refreshNativeSessions])

  useEffect(() => {
    void transport.hub.getConnection().then(cfg => {
      setHubConfig(cfg)
      if (cfg.configured) {
        void transport.hub.getLeaseStatus('main').then(setLease)
        void transport.hub.listMemories().then(list => {
          if (list && list.length > 0) setMemories(list)
        })
      }
    })
  }, [])

  useEffect(() => {
    if (!hubConfig.configured || cloudEnvMode === 'local_only') return
    void transport.hub.getLeaseStatus('main').then(setLease).catch(() => undefined)
    const intervalMs = Math.max(12_000, (lease.heartbeatSeconds ?? 15) * 1000)
    const timer = window.setInterval(() => {
      if (lease.heldByMe && lease.leaseId) {
        void transport.hub
          .renewLease('main', lease.leaseId)
          .then(setLease)
          .catch(() => transport.hub.getLeaseStatus('main').then(setLease).catch(() => undefined))
      } else {
        void transport.hub.getLeaseStatus('main').then(setLease).catch(() => undefined)
      }
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [hubConfig.configured, cloudEnvMode, lease.heldByMe, lease.leaseId, lease.heartbeatSeconds])

  useEffect(() => {
    sessionsRef.current = sessions
  }, [sessions])

  const updateActivityCache = useCallback((updater: (prev: ActivityCacheEntry[]) => ActivityCacheEntry[]) => {
    setActivityCacheState(prev => {
      const next = updater(prev)
      activityCacheRef.current = next
      saveActivityCache(next)
      return next
    })
  }, [])

  const syncActivityEntryToCloud = useCallback(
    async (entry: ActivityCacheEntry) => {
      const canSync =
        cloudEnvMode !== 'local_only' &&
        hubConfig.configured &&
        permissions.crossMemory !== false &&
        (entry.pinned || activityTtlHours > 0)
      if (!canSync) return false
      const prefix = cloudEnvMode === 'sandbox' ? `[${sandboxHub.namespace}] ` : ''
      const titleTag = entry.pinned
        ? `[project:${entry.projectName}] ${entry.title}`
        : `[项目动态:${entry.projectName}] ${entry.title}`
      const res = await transport.hub.saveMemory({
        scope: 'project',
        projectSlug: entry.projectSlug,
        kind: 'note',
        title: `${prefix}${titleTag}`,
        content: sanitizeForCloudMemory(entry.summary),
        clientId: entry.clientId,
        source: 'desktop'
      })
      if (res.ok) {
        updateActivityCache(prev =>
          prev.map(item =>
            item.id === entry.id
              ? { ...item, hubEntryId: res.entryId ?? item.hubEntryId, syncStatus: 'synced' }
              : item
          )
        )
        return true
      }
      return false
    },
    [activityTtlHours, cloudEnvMode, hubConfig.configured, permissions.crossMemory, sandboxHub.namespace, updateActivityCache]
  )

  const runMemorySyncCycle = useCallback(
    async (silent = true) => {
      // 1. Sweep expired / overflow unpinned temporary activities
      const { active, expired } = partitionExpiredAndActive(activityCacheRef.current)
      if (expired.length > 0) {
        updateActivityCache(() => active)
        if (cloudEnvMode !== 'local_only' && hubConfig.configured) {
          for (const ex of expired) {
            if (ex.hubEntryId) {
              void transport.hub.archiveMemory(ex.hubEntryId).catch(() => undefined)
            }
          }
        }
      }

      if (cloudEnvMode === 'local_only' || !hubConfig.configured) {
        if (!silent) notify('当前为开发隔离或未配置云端 Hub，仅保留本地记忆')
        return
      }

      // 2. Retry pending activity uploads
      if (permissions.crossMemory !== false && activityTtlHours > 0) {
        const pendings = active.filter(item => item.syncStatus === 'pending')
        for (const item of pendings) {
          await syncActivityEntryToCloud(item)
        }
      }

      // 3. Pull latest L1 / cross-device memories from Cloud Hub
      const cloudList = await transport.hub.listMemories(50)
      if (cloudList) {
        setMemories(cloudList)
      }
      if (!silent) {
        notify('已与云端 Hub 完成记忆双向同步与过期清理')
      }
    },
    [activityTtlHours, cloudEnvMode, hubConfig.configured, notify, permissions.crossMemory, syncActivityEntryToCloud, updateActivityCache]
  )

  useEffect(() => {
    void runMemorySyncCycle(true)
    if (cloudEnvMode === 'local_only' || !hubConfig.configured) return
    const timer = window.setInterval(() => {
      void runMemorySyncCycle(true)
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [cloudEnvMode, hubConfig.configured, runMemorySyncCycle])

  useEffect(() => {
    onLocalTurnCompletedRef.current = (uiId: string) => {
      const s = sessionsRef.current.find(item => item.id === uiId)
      if (!s || s.id === 'main') return
      const msgs = s.messages
      const lastAssistant = [...msgs].reverse().find(m => m.role === 'assistant' && !m.error && !m.isSystemNotice)
      const lastUser = [...msgs].reverse().find(m => m.role === 'user')
      if (!lastAssistant) return
      const assistantText = [lastAssistant.text, lastAssistant.intro, lastAssistant.note].filter(Boolean).join('\n')
      const userText = lastUser?.text ?? ''
      const matchedProject = projects.find(
        p => (s.cwd && p.path.toLowerCase() === s.cwd.toLowerCase()) || p.name === s.group
      )
      const projectName = matchedProject?.name ?? s.group ?? '本地项目'
      const projectSlug = matchedProject?.id ?? s.group ?? s.id
      const entry = distillProjectActivity({
        projectSlug,
        projectName,
        sessionId: s.id,
        sessionTitle: s.title,
        userText,
        assistantText,
        toolCount: lastAssistant.tools?.length ?? 0,
        ttlHours: activityTtlHours > 0 ? activityTtlHours : 72
      })
      if (!entry) return
      if (activityCacheRef.current.some(item => item.clientId === entry.clientId)) return

      const canUpload =
        cloudEnvMode !== 'local_only' &&
        hubConfig.configured &&
        permissions.crossMemory !== false &&
        activityTtlHours > 0
      const initialEntry: ActivityCacheEntry = {
        ...entry,
        syncStatus: canUpload ? 'pending' : 'local_only'
      }
      updateActivityCache(prev => {
        const { active } = partitionExpiredAndActive([initialEntry, ...prev])
        return active
      })
      if (canUpload) {
        void syncActivityEntryToCloud(initialEntry)
      }
    }
  }, [activityTtlHours, cloudEnvMode, hubConfig.configured, permissions.crossMemory, projects, syncActivityEntryToCloud, updateActivityCache])

  const setActivityTtlHours = useCallback(
    (hours: number) => {
      setActivityTtlHoursState(hours)
      saveActivityTtlHours(hours)
      notify(hours === 0 ? '已关闭本地项目动态自动上传云端' : `项目动态云端缓存时效已设为 ${hours === 168 ? '7 天' : `${hours} 小时`}`)
    },
    [notify]
  )

  const pinActivityEntry = useCallback(
    async (id: string) => {
      const target = activityCacheRef.current.find(item => item.id === id)
      if (!target) return
      const nextPinned = !target.pinned
      const updated: ActivityCacheEntry = { ...target, pinned: nextPinned }
      updateActivityCache(prev => prev.map(item => (item.id === id ? updated : item)))
      if (nextPinned && target.syncStatus !== 'synced') {
        await syncActivityEntryToCloud(updated)
      }
      notify(nextPinned ? '已固化为长期记忆（不再自动过期）' : '已恢复为临时缓存（到期自动归档）')
    },
    [notify, syncActivityEntryToCloud, updateActivityCache]
  )

  const removeActivityEntry = useCallback(
    async (id: string) => {
      const target = activityCacheRef.current.find(item => item.id === id)
      updateActivityCache(prev => prev.filter(item => item.id !== id))
      if (target?.hubEntryId && cloudEnvMode !== 'local_only' && hubConfig.configured) {
        void transport.hub.archiveMemory(target.hubEntryId).catch(() => undefined)
      }
      notify('已移除该条项目动态缓存')
    },
    [cloudEnvMode, hubConfig.configured, notify, updateActivityCache]
  )

  const activeSession = useMemo(
    () => sessions.find(s => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId]
  )

  useEffect(() => {
    if (!harness.isAvailable()) return
    const slug = activeSession && activeSession.id !== 'main' ? activeSession.group || activeSession.id : null
    void harness.listLocalMemories(slug).then(setLocalMemories).catch(() => undefined)
  }, [activeSession])

  const isProjectBoundSession = useMemo(() => {
    if (!activeSession) return draftProjectId !== null
    if (activeSession.pinned || activeSession.id === 'main') return false
    if (activeSession.cwd && activeSession.cwd.trim()) return true
    const grp = activeSession.group.toLowerCase()
    return projects.some(p => !p.archived && p.name.toLowerCase() === grp)
  }, [activeSession, draftProjectId, projects])

  const activeEndpoint: EndpointKind = isProjectBoundSession
    ? 'local'
    : activeSession
      ? activeSession.endpoint
      : draftEndpoint

  const toggleAutoLocalRoute = useCallback(() => {
    setAutoLocalRouteState(prev => {
      const next = !prev
      try {
        window.localStorage.setItem(AUTO_LOCAL_ROUTE_KEY, next ? '1' : '0')
      } catch {
        // ignore
      }
      notify(next ? '已开启：云端模式下检测到本机需求将自动切回本机执行' : '已关闭：云端模式不再自动切回本机')
      return next
    })
  }, [notify])

  const currentWindowOverride: ModelSelection | null = activeSessionId
    ? sessionModelOverrides[activeSessionId] ?? null
    : draftModelOverride
  const effectiveModel: ModelSelection = currentWindowOverride ?? globalModel
  const isWindowModelOverride = currentWindowOverride !== null

  const currentReasoningOverride: ReasoningEffort | null = activeSessionId
    ? sessionReasoningOverrides[activeSessionId] ?? null
    : draftReasoningOverride
  const effectiveReasoning: ReasoningEffort = currentReasoningOverride ?? globalReasoning
  const isWindowReasoningOverride = currentReasoningOverride !== null && currentReasoningOverride !== 'default'

  const selectSession = useCallback(
    (id: string | null) => {
      setActiveSessionId(id)
      if (!id || id === 'main' || !harness.isAvailable()) return

      void (async () => {
        try {
          const rows = await harness.getSessionMessages(id)
          const parsed: ChatMessage[] = rows
            .filter(r => r.role === 'user' || r.role === 'assistant')
            .map((r, idx) => ({
              id: String(r.id ?? `${id}_${idx}`),
              role: r.role === 'user' ? 'user' : 'assistant',
              text: r.role === 'user' ? extractMessageText(r.content) : undefined,
              intro: r.role === 'assistant' ? extractMessageText(r.content) : undefined
            }))
          setSessions(prev => prev.map(s => (s.id === id ? { ...s, messages: parsed } : s)))
          const rtId = await harness.resumeSession(id)
          runtimeMapRef.current.set(id, rtId)
          const savedOverride = sessionModelOverrides[id]
          if (savedOverride) {
            await harness.setSessionModel(rtId, savedOverride.provider, savedOverride.model).catch(() => undefined)
          }
        } catch (err) {
          notify(`加载会话失败：${err instanceof Error ? err.message : String(err)}`)
        }
      })()
    },
    [notify, sessionModelOverrides]
  )

  const switchEndpointIntent = useCallback(
    (target: EndpointKind) => {
      if (isProjectBoundSession && target === 'cloud') {
        notify('项目工作区已绑定本机目录，固定本地执行（云端记忆可在右侧记忆面板联动）')
        return
      }
      if (!activeSession) {
        setDraftEndpoint(target)
        notify(
          target === 'local'
            ? '执行环境已切为本机网关'
            : cloudEnvMode === 'local_only'
              ? '已切为云端视图（开发隔离中：纯云端不会碰生产，本机需求将自动切回本机）'
              : '执行环境已切为云端 Hub'
        )
        return
      }
      if (activeSession.id === 'main' || activeSession.pinned) {
        setSessions(prev => prev.map(s => (s.id === activeSession.id ? { ...s, endpoint: target } : s)))
        notify(
          target === 'local'
            ? '主助手已切回本机网关'
            : cloudEnvMode === 'local_only'
              ? '主助手已切为云端视图（开发隔离中：本机需求将自动切回本机执行）'
              : '主助手已切为云端 Hub（与飞书 / Android / Web 同步）'
        )
        return
      }
      if (activeSession.endpoint === target) return
      setActiveSessionId(null)
      setDraftEndpoint(target)
      notify(target === 'local' ? '已开启本机网关新会话' : '已开启云端 Hub 新会话')
    },
    [activeSession, cloudEnvMode, isProjectBoundSession, notify]
  )

  const sendDirectToSession = useCallback(
    async (uiSessionId: string, content: string) => {
      if (!harness.isAvailable()) return
      try {
        let runtimeId = runtimeMapRef.current.get(uiSessionId)
        if (!runtimeId) {
          runtimeId = await harness.resumeSession(uiSessionId).catch(() => undefined)
          if (runtimeId) runtimeMapRef.current.set(uiSessionId, runtimeId)
        }
        if (!runtimeId) {
          const created = await harness.createSession({})
          runtimeId = created.sessionId
          runtimeMapRef.current.set(uiSessionId, runtimeId)
        }
        const pendingAssistant: ChatMessage = {
          id: `stream_${Date.now() + 1}`,
          role: 'assistant',
          intro: '',
          thinking: '',
          streaming: true,
          statusBubble: { phase: 'thinking', label: '思考中…' },
          tools: []
        }
        setSessions(prev =>
          prev.map(s =>
            s.id === uiSessionId
              ? { ...s, status: 'running', subtitle: '思考中…', messages: [...s.messages, { id: `u_${Date.now()}`, role: 'user', text: content }, pendingAssistant] }
              : s
          )
        )
        setStreamingSessionId(uiSessionId)
        const receipt = await harness.submitPrompt(runtimeId, content)
        if (typeof receipt?.execution_generation === 'number') {
          executionGenRef.current.set(uiSessionId, receipt.execution_generation)
        }
      } catch (err) {
        setStreamingSessionId(prev => (prev === uiSessionId ? null : prev))
        notify(`发送队列消息失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [notify]
  )

  useEffect(() => {
    sendDirectRef.current = sendDirectToSession
  }, [sendDirectToSession])

  const sendMessage = useCallback(
    async (rawText: string, mode: 'queue' | 'steer' = 'queue') => {
      const content = rawText.trim()
      if (!content) return

      // Smart local-intent auto-route: when user is in Cloud mode but asks a local-PC task
      // (disk path, local file/process/port query, or local attachment), seamlessly route to local gateway.
      let effectiveSendEndpoint: EndpointKind = activeEndpoint
      if (effectiveSendEndpoint === 'cloud' && autoLocalRoute && harness.isAvailable()) {
        const localHint = detectLocalIntent(content)
        if (localHint.matched) {
          effectiveSendEndpoint = 'local'
          notify(`检测到本机需求（${localHint.reason}），已自动切至本机网关执行`)
        }
      }

      // Native Hermes Harness live path (Tauri desktop)
      if (harness.isAvailable() && effectiveSendEndpoint === 'local') {
        // When the active session is currently streaming, honor Queue vs Steer mode
        if (activeSession && streamingSessionId === activeSession.id) {
          if (mode === 'queue') {
            const item: QueuedMessageItem = {
              id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              text: content,
              createdAt: Date.now()
            }
            setQueuedMessages(prev => ({
              ...prev,
              [activeSession.id]: [...(prev[activeSession.id] ?? []), item]
            }))
            notify('已加入等待队列，当前回复完成后自动发送')
            return
          } else {
            // Native mid-turn steering (session.steer): injects user guidance at the next safe point
            // in the active agent loop without discarding completed tool work or causing reply collisions.
            const curRuntime = runtimeMapRef.current.get(activeSession.id)
            if (curRuntime) {
              let execGen = executionGenRef.current.get(activeSession.id)
              if (typeof execGen !== 'number') {
                const info = await harness.getSessionInfo(curRuntime).catch(() => null)
                if (typeof info?.execution_generation === 'number') {
                  execGen = info.execution_generation
                  executionGenRef.current.set(activeSession.id, execGen)
                }
              }
              if (typeof execGen === 'number') {
                try {
                  const steerRes = await harness.steerSession(curRuntime, content, execGen)
                  if (steerRes?.status === 'queued') {
                    setSessions(prev =>
                      prev.map(s => {
                        if (s.id !== activeSession.id) return s
                        const msgs = [...s.messages]
                        const last = msgs[msgs.length - 1]
                        const hasProgress = Boolean(
                          last &&
                          last.role === 'assistant' &&
                          ((last.intro && last.intro.trim()) ||
                            (last.thinking && last.thinking.trim()) ||
                            (last.tools && last.tools.length > 0))
                        )
                        if (last && last.role === 'assistant' && !hasProgress) {
                          msgs.pop()
                        } else if (last && last.role === 'assistant') {
                          msgs[msgs.length - 1] = {
                            ...last,
                            streaming: false,
                            statusBubble: { phase: 'thinking', label: '已收到中途纠偏，保留进度并调整方向' }
                          }
                        }
                        msgs.push(
                          { id: `u_${Date.now()}`, role: 'user', text: content },
                          {
                            id: `stream_${Date.now() + 1}`,
                            role: 'assistant',
                            intro: '',
                            thinking: '',
                            streaming: true,
                            statusBubble: { phase: 'thinking', label: '已注入纠偏指令，正在调整方向…' },
                            tools: []
                          }
                        )
                        return { ...s, status: 'running', subtitle: '纠偏调整中…', messages: msgs }
                      })
                    )
                    notify('已原生注入纠偏指令，将在当前安全点顺势调整方向')
                    return
                  }
                } catch {
                  // Fall through to clean next-turn handoff if steer is unavailable for this turn
                }
              }
            }

            // If the previous turn already settled while steer was in flight, dispatch immediately.
            if (streamingSessionIdRef.current !== activeSession.id) {
              await sendDirectToSession(activeSession.id, content)
              return
            }

            // Otherwise place at the front of the queue so it runs cleanly right after turn.settled with zero collision.
            const frontItem: QueuedMessageItem = {
              id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              text: content,
              createdAt: Date.now()
            }
            setQueuedMessages(prev => ({
              ...prev,
              [activeSession.id]: [frontItem, ...(prev[activeSession.id] ?? [])]
            }))
            notify('上一轮即将结束，已置顶排队并将紧接执行')
            return
          }
        }

        try {
          let uiSessionId = activeSession?.id ?? null
          let runtimeId = uiSessionId ? runtimeMapRef.current.get(uiSessionId) : undefined

          const pendingAssistant: ChatMessage = {
            id: `stream_${Date.now() + 1}`,
            role: 'assistant',
            intro: '',
            thinking: '',
            streaming: true,
            statusBubble: { phase: 'thinking', label: '思考中…' },
            tools: []
          }

          if (!uiSessionId || uiSessionId === 'main' || !runtimeId) {
            const overrideForNew = uiSessionId ? sessionModelOverrides[uiSessionId] : draftModelOverride
            const reasoningForNew = uiSessionId ? sessionReasoningOverrides[uiSessionId] : draftReasoningOverride
            const targetProject = !uiSessionId && draftProjectId ? projects.find(p => p.id === draftProjectId) ?? null : null
            const created = await harness.createSession({
              cwd: targetProject?.path,
              model: overrideForNew?.model,
              provider: overrideForNew?.provider,
              reasoningEffort: reasoningForNew ?? undefined
            })
            runtimeId = created.sessionId
            if (!uiSessionId) {
              uiSessionId = created.storedSessionId
              if (draftModelOverride) {
                const nextOverrides = { ...sessionModelOverrides, [uiSessionId]: draftModelOverride }
                setSessionModelOverrides(nextOverrides)
                persistSessionModelOverrides(nextOverrides)
                setDraftModelOverride(null)
              }
              if (draftReasoningOverride) {
                const nextR = { ...sessionReasoningOverrides, [uiSessionId]: draftReasoningOverride }
                setSessionReasoningOverrides(nextR)
                persistSessionReasoningOverrides(nextR)
                setDraftReasoningOverride(null)
              }
              const newSess: AssistantSession = {
                id: uiSessionId,
                group: targetProject?.name || 'Hermes 会话',
                cwd: targetProject?.path ?? null,
                title: content.slice(0, 16),
                subtitle: '思考中…',
                status: 'running',
                channel: '桌面',
                endpoint: 'local',
                messages: [{ id: `u_${Date.now()}`, role: 'user', text: content }, pendingAssistant]
              }
              runtimeMapRef.current.set(uiSessionId, runtimeId)
              setSessions(prev => [prev[0], newSess, ...prev.slice(1)])
              setActiveSessionId(uiSessionId)
              if (targetProject) {
                setCollapsedGroups(prev => ({ ...prev, [`proj:${targetProject.id}`]: false }))
              }
              setDraftProjectId(null)
            } else {
              runtimeMapRef.current.set(uiSessionId, runtimeId)
              setSessions(prev =>
                prev.map(s =>
                  s.id === uiSessionId
                    ? { ...s, status: 'running', subtitle: '思考中…', messages: [...s.messages, { id: `u_${Date.now()}`, role: 'user', text: content }, pendingAssistant] }
                    : s
                )
              )
            }
          } else {
            setSessions(prev =>
              prev.map(s =>
                s.id === uiSessionId
                  ? { ...s, status: 'running', subtitle: '思考中…', messages: [...s.messages, { id: `u_${Date.now()}`, role: 'user', text: content }, pendingAssistant] }
                  : s
              )
            )
          }

          setStreamingSessionId(uiSessionId)
          const receipt = await harness.submitPrompt(runtimeId, content)
          if (typeof receipt?.execution_generation === 'number') {
            executionGenRef.current.set(uiSessionId, receipt.execution_generation)
          }
          return
        } catch (err) {
          setStreamingSessionId(null)
          notify(`发送失败：${err instanceof Error ? err.message : String(err)}`)
          return
        }
      }

      // Fallback / Cloud Hub path
      if (activeEndpoint === 'cloud' && cloudEnvMode === 'local_only') {
        notify('当前为「开发隔离」模式，已阻止发往云端（请在「双端与网关」切到测试沙盒或生产环境）')
        return
      }
      if (activeEndpoint === 'cloud' && !hubConfig.configured) {
        notify('尚未配置云端 Hub 地址与 Token，请先在「双端与网关」中完成连接配置')
        return
      }
      const targetSessionId = activeSession ? activeSession.id : `s_${Date.now()}`
      const threadId = targetSessionId === 'main' ? 'main' : targetSessionId
      let effectiveLease = lease
      if (activeEndpoint === 'cloud' && !lease.heldByMe && !lease.readOnly) {
        try {
          effectiveLease = await transport.hub.acquireLease(threadId)
          setLease(effectiveLease)
        } catch {
          // Best-effort lease acquire before write; /chat also enforces require_lease_for_write
        }
      }
      const userMsg: ChatMessage = { id: `u_${Date.now()}`, role: 'user', text: content }
      const pendingAssistantId = `a_${Date.now() + 1}`
      const pendingAssistant: ChatMessage = {
        id: pendingAssistantId,
        role: 'assistant',
        streaming: true,
        statusBubble: { phase: 'thinking', label: '云端 Hub 处理中…' }
      }
      if (!activeSession) {
        const created: AssistantSession = {
          id: targetSessionId,
          group: '个人助理',
          title: content.slice(0, 14),
          subtitle: '刚刚',
          status: 'running',
          channel: activeEndpoint === 'cloud' ? '跨端' : '本地',
          endpoint: activeEndpoint,
          messages: [userMsg, pendingAssistant]
        }
        setSessions(prev => [prev[0], created, ...prev.slice(1)])
        setActiveSessionId(targetSessionId)
      } else {
        setSessions(prev =>
          prev.map(s =>
            s.id === activeSession.id
              ? { ...s, status: 'running', messages: [...s.messages, userMsg, pendingAssistant] }
              : s
          )
        )
      }
      setStreamingSessionId(targetSessionId)
      try {
        const result = await transport.sendMessage({
          sessionId: targetSessionId,
          endpoint: activeEndpoint,
          content,
          lease: effectiveLease
        })
        if (!result.ok) {
          throw new Error(result.error ?? '发送失败')
        }
        setSessions(prev =>
          prev.map(s =>
            s.id === targetSessionId
              ? {
                  ...s,
                  status: 'idle',
                  subtitle: '刚刚',
                  messages: s.messages.map(m =>
                    m.id === pendingAssistantId
                      ? { id: pendingAssistantId, role: 'assistant', text: result.reply ?? '已处理。' }
                      : m
                  )
                }
              : s
          )
        )
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err)
        if (errMsg.includes('403') || errMsg.includes('not_lease_holder') || errMsg.includes('409')) {
          void transport.hub.getLeaseStatus('main').then(setLease).catch(() => undefined)
        }
        setSessions(prev =>
          prev.map(s =>
            s.id === targetSessionId
              ? {
                  ...s,
                  status: 'idle',
                  messages: s.messages.map(m =>
                    m.id === pendingAssistantId
                      ? {
                          id: pendingAssistantId,
                          role: 'assistant',
                          error: errMsg,
                          statusBubble: { phase: 'error', label: '云端发送失败', detail: errMsg }
                        }
                      : m
                  )
                }
              : s
          )
        )
        notify(`云端发送失败：${errMsg}`)
      } finally {
        setStreamingSessionId(null)
      }
    },
    [activeSession, activeEndpoint, autoLocalRoute, cloudEnvMode, draftModelOverride, draftProjectId, draftReasoningOverride, hubConfig.configured, lease, notify, projects, sendDirectToSession, sessionModelOverrides, sessionReasoningOverrides, streamingSessionId]
  )

  const removeQueuedMessage = useCallback((sessionId: string, itemId: string) => {
    setQueuedMessages(prev => ({
      ...prev,
      [sessionId]: (prev[sessionId] ?? []).filter(q => q.id !== itemId)
    }))
  }, [])

  const steerQueuedMessage = useCallback(
    async (sessionId: string, itemId: string) => {
      const list = queuedMessagesRef.current[sessionId] ?? []
      const target = list.find(q => q.id === itemId)
      if (!target) return
      setQueuedMessages(prev => ({
        ...prev,
        [sessionId]: (prev[sessionId] ?? []).filter(q => q.id !== itemId)
      }))
      await sendMessage(target.text, 'steer')
    },
    [sendMessage]
  )

  const interruptTurn = useCallback(async () => {
    if (!streamingSessionId) return
    const targetId = streamingSessionId
    const runtimeId = runtimeMapRef.current.get(targetId)
    if (runtimeId && harness.isAvailable()) {
      await harness.interrupt(runtimeId).catch(() => undefined)
    }
    setStreamingSessionId(null)
    setSessions(prev =>
      prev.map(s => {
        if (s.id !== targetId) return s
        const msgs = [...s.messages]
        const last = msgs[msgs.length - 1]
        if (last && last.role === 'assistant' && last.streaming) {
          msgs[msgs.length - 1] = {
            ...last,
            streaming: false,
            statusBubble: { phase: 'stopped', label: '已停止生成' }
          }
        }
        return { ...s, status: 'idle', subtitle: '已中断', messages: msgs }
      })
    )
    notify('已中断当前生成')
  }, [streamingSessionId, notify])

  const retryMessage = useCallback(
    async (messageId: string) => {
      if (!activeSession) return
      const idx = activeSession.messages.findIndex(m => m.id === messageId)
      if (idx < 0) return
      let promptText = ''
      if (activeSession.messages[idx].role === 'user') {
        promptText = (activeSession.messages[idx].text ?? '').trim()
      } else {
        for (let i = idx - 1; i >= 0; i--) {
          if (activeSession.messages[i].role === 'user' && activeSession.messages[i].text?.trim()) {
            promptText = activeSession.messages[i].text!.trim()
            break
          }
        }
      }
      if (!promptText) {
        notify('未找到可重试的用户消息')
        return
      }
      await sendMessage(promptText)
    },
    [activeSession, notify, sendMessage]
  )

  const editAndResend = useCallback(
    async (_messageId: string, newText: string) => {
      const clean = newText.trim()
      if (!clean) return
      await sendMessage(clean)
    },
    [sendMessage]
  )

  const branchSession = useCallback(
    async (fromMessageId?: string) => {
      if (!activeSession) {
        notify('请先进入一个会话再创建分支')
        return
      }
      const msgs = activeSession.messages
      const cutIdx = fromMessageId ? msgs.findIndex(m => m.id === fromMessageId) : msgs.length - 1
      const slicedMsgs = cutIdx >= 0 ? msgs.slice(0, cutIdx + 1) : msgs
      const branchTitle = `${activeSession.title} · 分支`

      const expandGroupForSession = (groupName: string, cwd?: string | null) => {
        const norm = (p?: string | null) => (p ?? '').trim().replace(/[\\/]+$/, '').toLowerCase()
        const sPath = norm(cwd)
        const matchedProj = projects.find(p => {
          const pPath = norm(p.path)
          if (sPath && pPath && (sPath === pPath || sPath.startsWith(`${pPath}\\`) || sPath.startsWith(`${pPath}/`))) return true
          return groupName.toLowerCase() === p.name.toLowerCase()
        })
        if (matchedProj) {
          setCollapsedGroups(prev => ({ ...prev, [`proj:${matchedProj.id}`]: false }))
        } else {
          setCollapsedGroups(prev => ({ ...prev, [groupName]: false }))
        }
      }

      // Prefer native gateway POST /api/sessions/{id}/fork when branching the full persisted session
      const isFullFork = !fromMessageId || cutIdx === msgs.length - 1
      if (harness.isAvailable() && activeSession.id !== 'main' && isFullFork) {
        try {
          const forked = await harness.forkSession(activeSession.id, branchTitle)
          await refreshNativeSessions()
          expandGroupForSession(activeSession.group, activeSession.cwd)
          await selectSession(forked.id)
          notify(`已创建分支会话「${forked.title || branchTitle}」`)
          return
        } catch (err) {
          // Fall through to client-assisted branch creation if gateway fork fails
          console.warn('Native fork failed, falling back:', err)
        }
      }

      // Create a fresh session pre-seeded with the branch point context
      if (harness.isAvailable()) {
        try {
          const override = sessionModelOverrides[activeSession.id]
          const reasoning = sessionReasoningOverrides[activeSession.id]
          const created = await harness.createSession({
            cwd: activeSession.cwd ?? undefined,
            model: override?.model,
            provider: override?.provider,
            reasoningEffort: reasoning ?? undefined
          })
          const newId = created.storedSessionId
          runtimeMapRef.current.set(newId, created.sessionId)
          const branchSess: AssistantSession = {
            id: newId,
            group: activeSession.group,
            cwd: activeSession.cwd ?? null,
            title: branchTitle,
            subtitle: `分支自「${activeSession.title.slice(0, 10)}」`,
            status: 'idle',
            channel: '桌面',
            endpoint: 'local',
            messages: [
              ...slicedMsgs.map((m, i) => ({ ...m, id: `br_${Date.now()}_${i}`, streaming: false, statusBubble: undefined })),
              {
                id: `br_note_${Date.now()}`,
                role: 'assistant',
                isSystemNotice: true,
                intro: `已从第 ${slicedMsgs.length} 条消息创建新分支，接下来将在此独立会话中继续`
              }
            ]
          }
          setSessions(prev => [prev[0], branchSess, ...prev.slice(1)])
          expandGroupForSession(activeSession.group, activeSession.cwd)
          setActiveSessionId(newId)
          notify(`已创建新分支「${branchTitle}」并加入左侧列表`)
          return
        } catch (err) {
          notify(`创建分支失败：${err instanceof Error ? err.message : String(err)}`)
          return
        }
      }

      const localId = `branch_${Date.now()}`
      const localBranch: AssistantSession = {
        ...activeSession,
        id: localId,
        pinned: false,
        title: branchTitle,
        subtitle: '分支会话',
        messages: [
          ...slicedMsgs.map((m, i) => ({ ...m, id: `br_${Date.now()}_${i}`, streaming: false })),
          {
            id: `br_note_${Date.now()}`,
            role: 'assistant',
            isSystemNotice: true,
            intro: `已从第 ${slicedMsgs.length} 条消息创建新分支`
          }
        ]
      }
      setSessions(prev => [prev[0], localBranch, ...prev.slice(1)])
      expandGroupForSession(activeSession.group, activeSession.cwd)
      setActiveSessionId(localId)
      notify(`已创建分支「${branchTitle}」`)
    },
    [activeSession, notify, projects, refreshNativeSessions, selectSession, sessionModelOverrides, sessionReasoningOverrides]
  )

  const approveTask = useCallback(
    (sessionId: string) => {
      const target = sessions.find(s => s.id === sessionId)
      const pendingApr = target?.messages.find(m => m.approval?.status === 'pending')?.approval
      const runtimeId = runtimeMapRef.current.get(sessionId)
      if (pendingApr && runtimeId && harness.isAvailable()) {
        void harness.respondApproval(runtimeId, pendingApr.id, 'once')
      }
      setSessions(prev =>
        prev.map(s =>
          s.id === sessionId
            ? {
                ...s,
                status: 'idle',
                subtitle: '已批准执行',
                messages: s.messages.map(m =>
                  m.approval ? { ...m, approval: { ...m.approval, status: 'approved' } } : m
                )
              }
            : s
        )
      )
      notify('已批准操作')
    },
    [sessions, notify]
  )

  const deferTask = useCallback(
    (sessionId: string) => {
      const target = sessions.find(s => s.id === sessionId)
      const pendingApr = target?.messages.find(m => m.approval?.status === 'pending')?.approval
      const runtimeId = runtimeMapRef.current.get(sessionId)
      if (pendingApr && runtimeId && harness.isAvailable()) {
        void harness.respondApproval(runtimeId, pendingApr.id, 'deny')
      }
      setSessions(prev =>
        prev.map(s =>
          s.id === sessionId
            ? {
                ...s,
                status: 'idle',
                subtitle: '已拒绝/暂缓',
                messages: s.messages.map(m =>
                  m.approval ? { ...m, approval: { ...m.approval, status: 'deferred' } } : m
                )
              }
            : s
        )
      )
      notify('已拒绝该操作')
    },
    [sessions, notify]
  )

  const pauseTask = useCallback(
    (sessionId: string) => {
      setSessions(prev => prev.map(s => (s.id === sessionId ? { ...s, status: 'paused', subtitle: '已暂停' } : s)))
      notify('已暂停该任务')
    },
    [notify]
  )

  const takeoverCloudLease = useCallback(async () => {
    try {
      const res = await transport.hub.requestHandover('main')
      if (res.lease) setLease(res.lease)
      if (res.acquired) {
        notify('已接管云端主助手租约')
      } else if (res.requested) {
        notify('已向当前持有端发送交接请求，对方释放后将自动接管')
      }
    } catch (err) {
      notify(`租约接管失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }, [notify])

  const testHubConnection = useCallback(
    async (input?: { baseUrl?: string; token?: string }): Promise<HubTestResult> => {
      const res = await transport.hub.testConnection(input)
      if (res.authenticated) {
        void transport.hub.getLeaseStatus('main').then(setLease).catch(() => undefined)
        notify(`云端 Hub 已连通（渠道：${res.channel ?? 'unknown'}）`)
      } else if (res.error) {
        notify(`云端 Hub 探测未通过：${res.error}`)
      }
      return res
    },
    [notify]
  )

  const savePersona = useCallback(
    async (next: PersonaConfig) => {
      setPersona(next)
      try {
        await transport.hub.savePersona(next)
        notify('人设已更新并同步至云端 Hub')
      } catch {
        notify('人设已在本地更新')
      }
    },
    [notify]
  )

  const saveHubConnection = useCallback(
    async (input: { baseUrl: string; token?: string; deviceName?: string }) => {
      const saved = await transport.hub.saveConnection(input)
      setHubConfig(saved)
      notify(saved.configured ? 'Hub 连接已保存' : '已清除 Hub 配置')
    },
    [notify]
  )

  const saveLocalGatewayConfig = useCallback(
    async (hermesHome: string, launcherPath: string) => {
      if (!harness.isAvailable()) {
        setGatewayConfig(prev => ({ ...prev, hermesHome, launcherPath }))
        notify('浏览器预览模式下已记录路径（请在桌面窗口中使用真实网关）')
        return
      }
      const st = await harness.saveLocalGatewayConfig(hermesHome, launcherPath)
      setLocalGatewayWarm(st.running)
      setGatewayConfig({
        hermesHome,
        launcherPath: st.launcherPath,
        apiOrigin: st.apiOrigin,
        running: st.running
      })
      await harness.connect()
      setHarnessConnected(true)
      await refreshNativeSessions()
      notify(`本地网关已重连 (${st.apiOrigin ?? 'ready'})`)
    },
    [notify, refreshNativeSessions]
  )

  const applyModelSelection = useCallback(
    async (choice: ModelSelection, scope: 'window' | 'global') => {
      if (scope === 'global') {
        setGlobalModel(choice)
        if (harness.isAvailable()) {
          try {
            await harness.setGlobalModel(choice.provider, choice.model)
            notify(`已设为全局默认模型：${choice.model}`)
            return
          } catch (err) {
            notify(`全局模型切换失败：${err instanceof Error ? err.message : String(err)}`)
            return
          }
        }
        notify(`已设为全局默认模型：${choice.model}`)
        return
      }

      // Window / session-level override
      if (!activeSessionId) {
        setDraftModelOverride(choice)
        notify(`当前新窗口已指定模型：${choice.model}`)
        return
      }

      const nextOverrides = { ...sessionModelOverrides, [activeSessionId]: choice }
      setSessionModelOverrides(nextOverrides)
      persistSessionModelOverrides(nextOverrides)

      const runtimeId = runtimeMapRef.current.get(activeSessionId)
      if (runtimeId && harness.isAvailable()) {
        try {
          await harness.setSessionModel(runtimeId, choice.provider, choice.model)
          notify(`当前窗口已切换为：${choice.model}`)
          return
        } catch (err) {
          notify(`窗口模型切换失败：${err instanceof Error ? err.message : String(err)}`)
          return
        }
      }
      notify(`当前窗口已配置专属模型：${choice.model}`)
    },
    [activeSessionId, notify, sessionModelOverrides]
  )

  const resetWindowModelOverride = useCallback(async () => {
    if (!activeSessionId) {
      setDraftModelOverride(null)
      notify(`已恢复跟随全局默认（${globalModel.model}）`)
      return
    }
    const nextOverrides = { ...sessionModelOverrides }
    delete nextOverrides[activeSessionId]
    setSessionModelOverrides(nextOverrides)
    persistSessionModelOverrides(nextOverrides)

    const runtimeId = runtimeMapRef.current.get(activeSessionId)
    if (runtimeId && harness.isAvailable()) {
      await harness.resetSessionModel(runtimeId).catch(() => undefined)
    }
    notify(`当前窗口已恢复跟随全局默认（${globalModel.model}）`)
  }, [activeSessionId, globalModel.model, notify, sessionModelOverrides])

  const refreshModels = useCallback(async () => {
    if (!harness.isAvailable()) {
      notify('浏览器预览模式使用演示模型列表')
      return
    }
    setModelsLoading(true)
    setModelsError(null)
    try {
      const [info, opts] = await Promise.all([
        harness.getModelInfo().catch(() => null),
        harness.getModelOptions(true)
      ])
      if (Array.isArray(opts) && opts.length > 0) {
        setModels(
          opts
            .filter(o => o.model && o.provider)
            .map(o => ({
              id: `${o.provider}/${o.model}`,
              provider: o.provider!,
              model: o.model!,
              desc: o.provider!
            }))
        )
      }
      if (info?.model) {
        setGlobalModel({ provider: info.provider ?? '', model: info.model })
      }
      setModelsError(null)
      notify(`已刷新模型目录（共 ${opts.length} 个模型）`)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      setModelsError(msg)
      notify(`刷新模型失败：${msg}`)
    } finally {
      setModelsLoading(false)
    }
  }, [notify])

  const applyReasoningSelection = useCallback(
    async (effort: ReasoningEffort, scope: 'window' | 'global') => {
      if (scope === 'global' && effort !== 'default') {
        setGlobalReasoning(effort)
        if (harness.isAvailable()) {
          try {
            await harness.setGlobalReasoning(effort)
            notify(`已设全局默认推理强度：${effort}`)
            return
          } catch (err) {
            notify(`全局推理强度设置失败：${err instanceof Error ? err.message : String(err)}`)
            return
          }
        }
        notify(`已设全局默认推理强度：${effort}`)
        return
      }

      if (!activeSessionId) {
        setDraftReasoningOverride(effort === 'default' ? null : effort)
        notify(effort === 'default' ? '当前新窗口已恢复默认推理强度' : `当前新窗口推理强度：${effort}`)
        return
      }

      const next = { ...sessionReasoningOverrides }
      if (effort === 'default') delete next[activeSessionId]
      else next[activeSessionId] = effort
      setSessionReasoningOverrides(next)
      persistSessionReasoningOverrides(next)

      const runtimeId = runtimeMapRef.current.get(activeSessionId)
      if (runtimeId && harness.isAvailable()) {
        try {
          await harness.setSessionReasoning(runtimeId, effort)
          notify(`当前窗口推理强度已切换为：${effort}`)
          return
        } catch (err) {
          notify(`窗口推理强度切换失败：${err instanceof Error ? err.message : String(err)}`)
          return
        }
      }
      notify(effort === 'default' ? '当前窗口已恢复跟随默认推理强度' : `当前窗口推理强度：${effort}`)
    },
    [activeSessionId, notify, sessionReasoningOverrides]
  )

  const loadControlCenterData = useCallback(async () => {
    if (!harness.isAvailable()) return
    const [eps, cfg, jobs, status, platforms, mcps] = await Promise.all([
      harness.listCustomEndpoints().catch(() => [] as CustomEndpointRecord[]),
      harness.getGatewayConfig().catch(() => ({}) as Record<string, unknown>),
      harness.listCronJobs().catch(() => []),
      harness.getGatewayStatus().catch(() => ({}) as GatewayStatusInfo),
      harness.listMessagingPlatforms().catch(() => [] as MessagingPlatformInfo[]),
      harness.listMcpServers().catch(() => [] as McpServerInfo[])
    ])
    const resolvedEps = eps.length > 0 ? eps : extractProvidersFromConfig(cfg)
    setCustomEndpoints(resolvedEps)
    setRawGatewayConfig(cfg)
    setCronJobs(jobs)
    setGatewayStatus(status)
    setMessagingPlatforms(platforms)
    setMcpServers(mcps)
    const agentCfg = (cfg.agent as Record<string, unknown> | undefined) ?? {}
    const r = typeof agentCfg.reasoning_effort === 'string' ? (agentCfg.reasoning_effort as ReasoningEffort) : null
    if (r) setGlobalReasoning(r)
  }, [])

  const testMessagingPlatform = useCallback(
    async (platformId: string) => {
      if (!harness.isAvailable()) return
      try {
        const res = await harness.testMessagingPlatform(platformId)
        notify(`${platformId}：${res.message}`)
        await loadControlCenterData()
      } catch (err) {
        notify(`测试 ${platformId} 失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [loadControlCenterData, notify]
  )

  const toggleMcpServer = useCallback(
    async (name: string, enabled: boolean) => {
      if (!harness.isAvailable()) return
      setMcpServers(prev => prev.map(s => (s.name === name ? { ...s, enabled } : s)))
      try {
        await harness.toggleMcpServer(name, enabled)
        notify(`MCP 服务「${name}」已${enabled ? '启用' : '停用'}`)
      } catch (err) {
        setMcpServers(prev => prev.map(s => (s.name === name ? { ...s, enabled: !enabled } : s)))
        notify(`切换 MCP 服务失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [notify]
  )

  const testMcpServer = useCallback(
    async (name: string) => {
      if (!harness.isAvailable()) return
      try {
        const res = await harness.testMcpServer(name)
        notify(`MCP「${name}」：${res.message}`)
      } catch (err) {
        notify(`测试 MCP「${name}」失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [notify]
  )

  const saveCustomEndpoint = useCallback(
    async (payload: CustomEndpointPayload) => {
      if (!harness.isAvailable()) {
        notify('浏览器预览模式无法写入本机网关')
        return
      }
      try {
        await harness.upsertCustomEndpoint(payload)
        await Promise.all([loadControlCenterData(), refreshModels()])
        notify(`已保存提供商 ${payload.name} 并刷新模型目录`)
      } catch (err) {
        notify(`保存提供商失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [loadControlCenterData, notify, refreshModels]
  )

  const activateCustomEndpoint = useCallback(
    async (endpointId: string) => {
      if (!harness.isAvailable()) return
      try {
        await harness.activateCustomEndpoint(endpointId)
        await Promise.all([loadControlCenterData(), refreshModels()])
        notify(`已将「${endpointId}」设为默认提供商`)
      } catch (err) {
        notify(`切换默认提供商失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [loadControlCenterData, notify, refreshModels]
  )

  const deleteCustomEndpoint = useCallback(
    async (endpointId: string) => {
      if (!harness.isAvailable()) return
      try {
        await harness.deleteCustomEndpoint(endpointId)
        await Promise.all([loadControlCenterData(), refreshModels()])
        notify('已删除该提供商配置')
      } catch (err) {
        notify(`删除提供商失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [loadControlCenterData, notify, refreshModels]
  )

  const scanProviderModels = useCallback(
    async (payload: {
      base_url: string
      api_key?: string
      api_mode?: string
      model?: string
      provider_id?: string
    }): Promise<{ ok: boolean; models: string[]; message?: string }> => {
      if (!harness.isAvailable()) {
        return { ok: false, models: [], message: '预览模式无法扫描网关模型' }
      }
      const res = await harness.probeCustomEndpointModels(payload)
      const merged = new Set<string>(res.models)
      if (payload.provider_id) {
        const target = payload.provider_id.trim().toLowerCase()
        for (const m of models) {
          if (m.provider.trim().toLowerCase() === target && m.model.trim()) {
            merged.add(m.model.trim())
          }
        }
      }
      const list = Array.from(merged)
      if (list.length > 0) {
        notify(`已扫描到 ${list.length} 个可用模型`)
        return { ok: true, models: list }
      }
      notify(res.message || '未扫描到可用模型')
      return { ok: false, models: [], message: res.message }
    },
    [models, notify]
  )

  const pickProjectFolder = useCallback(
    async (initialDir?: string | null): Promise<string | null> => {
      if (!harness.isAvailable()) {
        notify('仅桌面客户端支持调用系统文件管理器选择目录')
        return null
      }
      try {
        return await harness.pickFolder(initialDir)
      } catch (err) {
        notify(`打开文件管理器失败：${err instanceof Error ? err.message : String(err)}`)
        return null
      }
    },
    [notify]
  )

  const saveCapabilities = useCallback(
    async (patch: {
      webBackend: string
      webKeylessRescue: boolean
      imageModel: string
      ttsProvider: string
      ttsVoice: string
      videoProvider: string
      extraChannels?: Array<{ id: string; name: string; kind: string; endpoint: string; model: string }>
    }) => {
      if (!harness.isAvailable()) {
        notify('浏览器预览模式无法写入本机网关')
        return
      }
      try {
        const current = await harness.getGatewayConfig().catch(() => rawGatewayConfig)
        const nextConfig: Record<string, unknown> = {
          ...current,
          web: {
            ...((current.web as Record<string, unknown> | undefined) ?? {}),
            backend: patch.webBackend.trim() || null,
            keyless_rescue: patch.webKeylessRescue
          },
          tts: {
            ...((current.tts as Record<string, unknown> | undefined) ?? {}),
            provider: patch.ttsProvider.trim() || 'edge',
            voice: patch.ttsVoice.trim() || undefined
          }
        }
        if (patch.imageModel.trim()) {
          nextConfig.image_generation = {
            ...((current.image_generation as Record<string, unknown> | undefined) ?? {}),
            model: patch.imageModel.trim()
          }
        }
        if (patch.videoProvider.trim()) {
          nextConfig.video_generation = {
            ...((current.video_generation as Record<string, unknown> | undefined) ?? {}),
            provider: patch.videoProvider.trim()
          }
        }
        if (patch.extraChannels) {
          nextConfig.assistant_channels = patch.extraChannels
        }
        await harness.updateGatewayConfig(nextConfig)
        setRawGatewayConfig(nextConfig)
        notify('能力与多渠道配置已写入网关 config.yaml')
      } catch (err) {
        notify(`保存能力配置失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [notify, rawGatewayConfig]
  )

  const triggerCronJob = useCallback(
    async (jobId: string) => {
      if (!harness.isAvailable()) return
      try {
        await harness.triggerCronJob(jobId)
        notify('已立即触发该定时任务')
      } catch (err) {
        notify(`触发失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [notify]
  )

  const toggleCronJob = useCallback(
    async (jobId: string, paused: boolean) => {
      if (!harness.isAvailable()) return
      try {
        await harness.setCronJobPaused(jobId, paused)
        await loadControlCenterData()
        notify(paused ? '已暂停定时任务' : '已恢复定时任务')
      } catch (err) {
        notify(`操作失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [loadControlCenterData, notify]
  )

  const createCronJob = useCallback(
    async (name: string, schedule: string, prompt: string) => {
      if (!harness.isAvailable()) {
        notify('浏览器预览模式无法写入定时任务')
        return
      }
      try {
        await harness.createCronJob(name, schedule, prompt)
        await loadControlCenterData()
        notify(`已创建定时任务：${name}`)
      } catch (err) {
        notify(`创建定时任务失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [loadControlCenterData, notify]
  )

  const saveSoulMd = useCallback(
    async (content: string) => {
      setSoulMd(content)
      if (!harness.isAvailable()) {
        notify('已在预览模式更新人设文本')
        return
      }
      try {
        await harness.writeSoulMd(content)
        notify('已写入 F:\\hermes\\SOUL.md')
      } catch (err) {
        notify(`写入 SOUL.md 失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [notify]
  )

  const currentProjectSlug = activeSession && activeSession.id !== 'main'
    ? activeSession.group || activeSession.id
    : 'main'
  const currentProjectCloudMemoryEnabled = projectCloudMemPrefs[currentProjectSlug] !== false

  const toggleProjectCloudMemoryRecall = useCallback(() => {
    const nextVal = !currentProjectCloudMemoryEnabled
    const next = { ...projectCloudMemPrefs, [currentProjectSlug]: nextVal }
    setProjectCloudMemPrefs(next)
    saveProjectCloudMemPrefs(next)
    notify(nextVal ? `项目「${currentProjectSlug}」已开启调用云端记忆` : `项目「${currentProjectSlug}」已关闭调用云端记忆（正常记忆仍自动同步云端）`)
  }, [currentProjectCloudMemoryEnabled, currentProjectSlug, notify, projectCloudMemPrefs])

  const appendLocalMemory = useCallback(
    async (scope: 'global' | 'project', note: string) => {
      const slug = activeSession && activeSession.id !== 'main' ? activeSession.group || activeSession.id : 'main'
      if (!harness.isAvailable()) {
        setMemories(prev => [{ id: `m_${Date.now()}`, source: '桌面', time: '刚刚', text: note }, ...prev])
        notify('已记录记忆')
        return
      }
      try {
        await harness.appendLocalMemory(scope, note, slug)
        const refreshed = await harness.listLocalMemories(slug)
        setLocalMemories(refreshed)
        const allowCloudSync = cloudEnvMode !== 'local_only' && permissions.crossMemory !== false && hubConfig.configured
        const safeNote = sanitizeForCloudMemory(note)
        const saveRes = allowCloudSync
          ? await transport.hub.saveMemory({
              content: cloudEnvMode === 'sandbox' ? `[${sandboxHub.namespace}] ${safeNote}` : safeNote,
              scope,
              projectSlug: scope === 'project' ? slug : null
            })
          : { ok: false, entryId: null }
        const syncedCloud = saveRes.ok
        if (syncedCloud) {
          void transport.hub.listMemories(50).then(list => {
            if (list) setMemories(list)
          })
        }
        notify(
          cloudEnvMode === 'local_only'
            ? `已写入本地 ${scope === 'global' ? 'L1 全局' : 'L2 项目'}记忆（当前为本地开发模式，未触碰生产云端）`
            : scope === 'global'
              ? syncedCloud
                ? `已写入 L1 全局记忆并同步至${cloudEnvMode === 'sandbox' ? '测试沙盒' : '云端 Hub'}`
                : '已写入 L1 全局记忆（配置 Hub 后将自动同步）'
              : syncedCloud
                ? `已写入 L2 项目记忆并备份至${cloudEnvMode === 'sandbox' ? '测试沙盒' : '云端 Hub'}`
                : '已写入 L2 当前项目记忆'
        )
      } catch (err) {
        notify(`写入记忆失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [activeSession, cloudEnvMode, hubConfig.configured, notify, permissions.crossMemory, sandboxHub.namespace]
  )

  const toggleNativeSkill = useCallback(
    async (name: string, enabled: boolean) => {
      setNativeSkills(prev => prev.map(s => (s.name === name ? { ...s, enabled } : s)))
      if (!harness.isAvailable()) return
      try {
        await harness.toggleSkill(name, enabled)
        notify(`${name} 已${enabled ? '启用' : '停用'}`)
      } catch (err) {
        notify(`切换技能失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [notify]
  )

  const getNativeSkillContent = useCallback(async (name: string): Promise<string> => {
    if (!harness.isAvailable()) return ''
    const res = await harness.getSkillContent(name)
    return res.content ?? ''
  }, [])

  const createNativeSkill = useCallback(
    async (name: string, content: string, category?: string) => {
      if (!harness.isAvailable()) {
        notify('浏览器预览模式无法写入本地技能')
        return
      }
      try {
        await harness.createSkill(name, content, category)
        const refreshed = await harness.listSkills().catch(() => nativeSkills)
        setNativeSkills(refreshed)
        notify(`已新建技能：${name}`)
      } catch (err) {
        notify(`新建技能失败：${err instanceof Error ? err.message : String(err)}`)
        throw err
      }
    },
    [nativeSkills, notify]
  )

  const updateNativeSkillContent = useCallback(
    async (name: string, content: string) => {
      if (!harness.isAvailable()) return
      try {
        await harness.updateSkillContent(name, content)
        notify(`已更新技能正文：${name}`)
      } catch (err) {
        notify(`保存技能失败：${err instanceof Error ? err.message : String(err)}`)
        throw err
      }
    },
    [notify]
  )

  const lockNativeSkill = useCallback(
    async (name: string, locked: boolean) => {
      setNativeSkills(prev => prev.map(s => (s.name === name ? { ...s, locked } : s)))
      if (!harness.isAvailable()) return
      try {
        await harness.lockSkill(name, locked)
        notify(locked ? `已锁定技能「${name}」，防止 Agent 自动覆盖` : `已解锁技能「${name}」`)
      } catch (err) {
        setNativeSkills(prev => prev.map(s => (s.name === name ? { ...s, locked: !locked } : s)))
        notify(`锁定操作失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [notify]
  )

  const selectArchiveDoc = useCallback(
    async (name: string) => {
      setActiveDocName(name)
      if (!harness.isAvailable()) return
      const text = await harness.readArchiveDoc(name).catch(() => '')
      setActiveDocContent(text)
    },
    []
  )

  const saveArchiveDoc = useCallback(
    async (name: string, content: string) => {
      setActiveDocName(name)
      setActiveDocContent(content)
      if (!harness.isAvailable()) {
        notify(`已暂存文档 ${name}`)
        return
      }
      try {
        await harness.saveArchiveDoc(name, content)
        const docs = await harness.listArchiveDocs().catch(() => [])
        setArchiveDocs(docs)
        notify(`已保存至工作台资料库：${name}`)
      } catch (err) {
        notify(`保存文档失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [notify]
  )

  const savePastedAttachment = useCallback(
    async (filename: string, base64Data: string): Promise<string> => {
      if (!harness.isAvailable()) return `preview://${filename}`
      const savedPath = await harness.savePastedAttachment(filename, base64Data)
      notify(`已接收附件：${filename}`)
      return savedPath
    },
    [notify]
  )

  const toggleMinimizeToTray = useCallback(async () => {
    const next = !minimizeToTray
    setMinimizeToTrayState(next)
    if (harness.isAvailable()) {
      await harness.setMinimizeToTray(next).catch(() => undefined)
    }
    notify(next ? '已开启关闭最小化到托盘' : '关闭窗口将直接退出应用')
  }, [minimizeToTray, notify])

  const deleteSession = useCallback(
    async (id: string) => {
      if (id === 'main') return
      setSessions(prev => prev.filter(s => s.id !== id))
      if (activeSessionId === id) setActiveSessionId(null)
      runtimeMapRef.current.delete(id)
      if (harness.isAvailable()) {
        try {
          await harness.deleteSession(id)
          notify('已删除该会话记录')
          return
        } catch (err) {
          notify(`删除会话失败：${err instanceof Error ? err.message : String(err)}`)
          await refreshNativeSessions().catch(() => undefined)
          return
        }
      }
      notify('已移除该会话')
    },
    [activeSessionId, notify, refreshNativeSessions]
  )

  const deleteSessionsBulk = useCallback(
    async (ids: string[], groupLabel?: string) => {
      const targetIds = ids.filter(id => id !== 'main')
      if (targetIds.length === 0) return
      const idSet = new Set(targetIds)
      setSessions(prev => prev.filter(s => !idSet.has(s.id)))
      if (activeSessionId && idSet.has(activeSessionId)) setActiveSessionId(null)
      for (const id of targetIds) runtimeMapRef.current.delete(id)
      if (harness.isAvailable()) {
        try {
          const res = await harness.bulkDeleteSessions(targetIds)
          const skipped = res.skipped_active?.length ?? 0
          if (skipped > 0) {
            notify(`已清空「${groupLabel ?? '分组'}」${res.deleted} 条会话（${skipped} 条运行中已跳过）`)
            await refreshNativeSessions().catch(() => undefined)
          } else {
            notify(`已删除「${groupLabel ?? '分组'}」下 ${res.deleted} 条会话`)
          }
          return
        } catch (err) {
          notify(`批量删除失败：${err instanceof Error ? err.message : String(err)}`)
          await refreshNativeSessions().catch(() => undefined)
          return
        }
      }
      notify(`已移除 ${targetIds.length} 条会话`)
    },
    [activeSessionId, notify, refreshNativeSessions]
  )

  const setCloudEnvMode = useCallback(
    (mode: CloudEnvMode) => {
      setCloudEnvModeState(mode)
      try {
        window.localStorage.setItem(CLOUD_ENV_MODE_KEY, mode)
      } catch {
        // ignore
      }
      if (mode === 'local_only') {
        setDraftEndpoint('local')
        notify('已切为「本地仅开发」模式（所有操作仅留本机，绝不触碰生产云端）')
      } else if (mode === 'sandbox') {
        notify(`已切为「云端测试沙盒」（命名空间：${sandboxHub.namespace}）`)
      } else {
        notify('已切为「云端生产环境」模式')
      }
    },
    [notify, sandboxHub.namespace]
  )

  const saveSandboxHub = useCallback(
    (baseUrl: string, namespace: string) => {
      const next = { baseUrl: baseUrl.trim(), namespace: namespace.trim() || 'dev-test' }
      setSandboxHubState(next)
      try {
        window.localStorage.setItem(SANDBOX_HUB_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
      notify(`已保存测试沙盒配置（命名空间：${next.namespace}）`)
    },
    [notify]
  )

  const persistProjects = useCallback(
    async (next: ProjectItem[]) => {
      setProjects(next)
      if (!harness.isAvailable()) {
        try {
          window.localStorage.setItem(PROJECTS_PREVIEW_KEY, JSON.stringify(next))
        } catch {
          // ignore
        }
        return
      }
      await harness.saveProjects(next)
    },
    []
  )

  const upsertProject = useCallback(
    async (input: { id?: string; name: string; path: string; cloudMemoryEnabled: boolean }) => {
      const trimmedName = input.name.trim()
      const trimmedPath = input.path.trim()
      if (!trimmedName || !trimmedPath) return
      const existingIdx = input.id ? projects.findIndex(p => p.id === input.id) : -1
      let next: ProjectItem[]
      if (existingIdx >= 0) {
        next = projects.map((p, idx) =>
          idx === existingIdx
            ? { ...p, name: trimmedName, path: trimmedPath, cloudMemoryEnabled: input.cloudMemoryEnabled }
            : p
        )
      } else {
        const created: ProjectItem = {
          id: `proj_${Date.now()}`,
          name: trimmedName,
          path: trimmedPath,
          cloudMemoryEnabled: input.cloudMemoryEnabled,
          createdAt: Math.floor(Date.now() / 1000)
        }
        next = [created, ...projects]
      }
      try {
        await persistProjects(next)
        notify(existingIdx >= 0 ? `已更新项目「${trimmedName}」` : `已新建项目「${trimmedName}」`)
      } catch (err) {
        notify(`保存项目失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [notify, persistProjects, projects]
  )

  const archiveSession = useCallback(
    async (id: string, archived: boolean) => {
      if (id === 'main') return
      setSessions(prev => prev.map(s => (s.id === id ? { ...s, archived } : s)))
      if (archived && activeSessionId === id) setActiveSessionId(null)
      if (harness.isAvailable()) {
        try {
          await harness.archiveSession(id, archived)
          notify(archived ? '已归档该会话（可在底部「已归档」恢复）' : '已取消归档，恢复到会话列表')
          return
        } catch (err) {
          notify(`${archived ? '归档' : '恢复'}会话失败：${err instanceof Error ? err.message : String(err)}`)
          await refreshNativeSessions().catch(() => undefined)
          return
        }
      }
      notify(archived ? '已归档该会话' : '已恢复该会话')
    },
    [activeSessionId, notify, refreshNativeSessions]
  )

  const renameSession = useCallback(
    async (id: string, title: string) => {
      const clean = title.trim()
      if (!clean || id === 'main') return
      setSessions(prev => prev.map(s => (s.id === id ? { ...s, title: clean } : s)))
      if (harness.isAvailable()) {
        try {
          await harness.renameSession(id, clean)
          notify(`已重命名为「${clean}」`)
          return
        } catch (err) {
          notify(`重命名失败：${err instanceof Error ? err.message : String(err)}`)
          await refreshNativeSessions().catch(() => undefined)
          return
        }
      }
      notify(`已重命名为「${clean}」`)
    },
    [notify, refreshNativeSessions]
  )

  const exportSessionMarkdown = useCallback(
    async (id: string) => {
      const target = sessions.find(s => s.id === id)
      if (!target) return
      let msgs = target.messages
      if (msgs.length === 0 && id !== 'main' && harness.isAvailable()) {
        try {
          const rows = await harness.getSessionMessages(id)
          msgs = rows
            .filter(r => r.role === 'user' || r.role === 'assistant')
            .map((r, idx) => ({
              id: String(r.id ?? `${id}_${idx}`),
              role: r.role === 'user' ? 'user' : 'assistant',
              text: r.role === 'user' ? extractMessageText(r.content) : undefined,
              intro: r.role === 'assistant' ? extractMessageText(r.content) : undefined
            }))
        } catch (err) {
          notify(`读取会话内容失败：${err instanceof Error ? err.message : String(err)}`)
          return
        }
      }

      const safeTitle = target.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 48) || `session_${id.slice(0, 8)}`
      const exportedAt = new Date().toLocaleString('zh-CN')
      const lines: string[] = [
        `# ${target.title}`,
        '',
        `> 会话 ID：\`${target.id}\`  `,
        `> 来源渠道：${target.channel}${target.cwd ? `  \n> 工作目录：\`${target.cwd}\`` : ''}  `,
        `> 导出时间：${exportedAt}`,
        ''
      ]
      for (const m of msgs) {
        if (m.isSystemNotice) continue
        const body = (m.role === 'user' ? (m.text ?? '') : (m.intro ?? m.text ?? '')).trim()
        if (!body) continue
        lines.push(m.role === 'user' ? '## 用户' : '## Hermes', '', body, '')
      }
      const md = lines.join('\n')
      const filename = `${safeTitle}_${new Date().toISOString().slice(0, 10)}.md`

      if (harness.isAvailable()) {
        await saveArchiveDoc(filename, md)
      }
      try {
        const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = filename
        document.body.appendChild(a)
        a.click()
        document.body.removeChild(a)
        URL.revokeObjectURL(url)
      } catch {
        // ignore if webview blocks synthetic download
      }
      notify(`已导出会话至资料库：${filename}`)
    },
    [notify, saveArchiveDoc, sessions]
  )

  const branchSessionById = useCallback(
    async (sessionId: string) => {
      const target = sessions.find(s => s.id === sessionId)
      if (!target || target.id === 'main') return
      const branchTitle = `${target.title} · 分支`
      const norm = (p?: string | null) => (p ?? '').trim().replace(/[\\/]+$/, '').toLowerCase()
      const sPath = norm(target.cwd)
      const matchedProj = projects.find(p => {
        const pPath = norm(p.path)
        if (sPath && pPath && (sPath === pPath || sPath.startsWith(`${pPath}\\`) || sPath.startsWith(`${pPath}/`))) return true
        return target.group.toLowerCase() === p.name.toLowerCase()
      })
      const expandGroup = () => {
        if (matchedProj) setCollapsedGroups(prev => ({ ...prev, [`proj:${matchedProj.id}`]: false }))
        else setCollapsedGroups(prev => ({ ...prev, [target.group]: false }))
      }

      if (harness.isAvailable()) {
        try {
          const forked = await harness.forkSession(target.id, branchTitle)
          await refreshNativeSessions()
          expandGroup()
          selectSession(forked.id)
          notify(`已创建分支会话「${forked.title || branchTitle}」`)
          return
        } catch (err) {
          notify(`创建分支失败：${err instanceof Error ? err.message : String(err)}`)
          return
        }
      }
      const localId = `branch_${Date.now()}`
      const localBranch: AssistantSession = {
        ...target,
        id: localId,
        pinned: false,
        title: branchTitle,
        subtitle: '分支会话'
      }
      setSessions(prev => [prev[0], localBranch, ...prev.slice(1)])
      expandGroup()
      setActiveSessionId(localId)
      notify(`已创建分支「${branchTitle}」`)
    },
    [notify, projects, refreshNativeSessions, selectSession, sessions]
  )

  const archiveProject = useCallback(
    async (projectId: string, archived: boolean) => {
      const target = projects.find(p => p.id === projectId)
      const next = projects.map(p => (p.id === projectId ? { ...p, archived } : p))
      if (archived && draftProjectId === projectId) setDraftProjectId(null)
      try {
        await persistProjects(next)
        notify(archived ? `已归档项目「${target?.name ?? projectId}」（可在底部恢复）` : `已恢复项目「${target?.name ?? projectId}」`)
      } catch (err) {
        notify(`${archived ? '归档' : '恢复'}项目失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [draftProjectId, notify, persistProjects, projects]
  )

  const deleteProject = useCallback(
    async (projectId: string, sessionIdsToDelete?: string[]) => {
      const target = projects.find(p => p.id === projectId)
      const next = projects.filter(p => p.id !== projectId)
      if (draftProjectId === projectId) setDraftProjectId(null)
      try {
        await persistProjects(next)
        if (sessionIdsToDelete && sessionIdsToDelete.length > 0) {
          await deleteSessionsBulk(sessionIdsToDelete, target?.name ?? projectId)
        } else {
          notify(`已删除项目「${target?.name ?? projectId}」（本机磁盘目录不受影响）`)
        }
      } catch (err) {
        notify(`删除项目失败：${err instanceof Error ? err.message : String(err)}`)
      }
    },
    [deleteSessionsBulk, draftProjectId, notify, persistProjects, projects]
  )

  const startSessionInProject = useCallback(
    (projectId: string | null) => {
      setActiveSessionId(null)
      setDraftProjectId(projectId)
      setDraftEndpoint('local')
      if (projectId) {
        const proj = projects.find(p => p.id === projectId)
        if (proj) notify(`新会话已绑定项目「${proj.name}」(${proj.path})`)
      }
    },
    [notify, projects]
  )

  const reconnectLocalGateway = useCallback(async () => {
    if (!harness.isAvailable()) {
      notify('浏览器预览模式无本地网关')
      return
    }
    try {
      const st = await harness.ensureGateway(true)
      setLocalGatewayWarm(st.running)
      setGatewayConfig(prev => ({ ...prev, apiOrigin: st.apiOrigin, running: st.running, launcherPath: st.launcherPath }))
      await harness.connect()
      setHarnessConnected(true)
      await Promise.all([refreshModels(), refreshNativeSessions().catch(() => undefined)])
      notify(`本地网关已重新连接 (${st.apiOrigin ?? 'ready'})`)
    } catch (err) {
      notify(`重连本地网关失败：${err instanceof Error ? err.message : String(err)}`)
    }
  }, [notify, refreshModels, refreshNativeSessions])

  const togglePermission = useCallback(
    async (k: string) => {
      const nextVal = !permissions[k]
      setPermissions(prev => ({ ...prev, [k]: nextVal }))
      if (k === 'localBridge') {
        setLocalBridgeEnabled(nextVal)
        notify(nextVal ? '已挂载云端会话本机桥接（跨端会话可按需调用本机文件/工具）' : '已关闭云端会话本机桥接')
        return
      }
      if (k === 'crossMemory') {
        notify(nextVal ? '已开启正常记忆自动同步云端' : '已暂停记忆自动同步云端（仅存本机）')
        return
      }
      if (k === 'webSearch' && harness.isAvailable()) {
        try {
          const current = await harness.getGatewayConfig().catch(() => rawGatewayConfig)
          const nextCfg = {
            ...current,
            web: {
              ...((current.web as Record<string, unknown> | undefined) ?? {}),
              keyless_rescue: nextVal
            }
          }
          await harness.updateGatewayConfig(nextCfg)
          setRawGatewayConfig(nextCfg)
          notify(nextVal ? '已开启网关免 Key 联网检索兜底' : '已关闭网关免 Key 联网检索兜底')
        } catch (err) {
          setPermissions(prev => ({ ...prev, [k]: !nextVal }))
          notify(`写入联网配置失败：${err instanceof Error ? err.message : String(err)}`)
        }
        return
      }
      if (k === 'yoloMode' && harness.isAvailable()) {
        const runtimeId = activeSessionId ? runtimeMapRef.current.get(activeSessionId) : undefined
        if (runtimeId) {
          try {
            await harness.setSessionYolo(runtimeId, nextVal)
            notify(nextVal ? '当前会话已开启免审批模式 (YOLO)' : '当前会话已恢复工具执行前审批')
          } catch (err) {
            setPermissions(prev => ({ ...prev, [k]: !nextVal }))
            notify(`切换审批策略失败：${err instanceof Error ? err.message : String(err)}`)
          }
        } else {
          notify(nextVal ? '已记录免审批偏好（进入会话后生效）' : '已恢复默认执行前审批')
        }
      }
    },
    [activeSessionId, notify, permissions, rawGatewayConfig]
  )

  const dynamicDevices = useMemo<DeviceInfo[]>(() => {
    const feishuPlat = messagingPlatforms.find(p => p.id.toLowerCase().includes('feishu') || p.id.toLowerCase().includes('lark'))
    const feishuCount = sessions.filter(s => !s.pinned && s.channel === '飞书').length
    const webCount = sessions.filter(s => !s.pinned && s.channel === '网页').length
    const androidCount = sessions.filter(s => !s.pinned && s.channel === 'Android').length
    const desktopCount = sessions.filter(s => !s.pinned && (s.channel === '桌面' || s.channel === '本地')).length

    const feishuDetail = feishuPlat
      ? feishuPlat.state === 'connected'
        ? `飞书已连接 · ${feishuCount} 条会话`
        : feishuPlat.configured
          ? `飞书已配置 (${feishuPlat.state}) · ${feishuCount} 条会话`
          : `飞书未配置 · 可在生态与能力中接入`
      : `飞书生态渠道 · ${feishuCount} 条会话`

    return [
      {
        id: 'desktop',
        label: '桌面',
        channel: '桌面',
        detail: localGatewayWarm || harnessConnected
          ? `本机网关在线 · ${desktopCount} 条本地会话 · ${mcpServers.filter(m => m.enabled).length} 个 MCP`
          : '桌面端待机 · 点击连接网关'
      },
      { id: 'web', label: '网页', channel: '网页', detail: webCount > 0 ? `Web 端联动 · ${webCount} 条会话` : 'Web 端生态 · 开发隔离模式' },
      { id: 'feishu', label: '飞书', channel: '飞书', detail: feishuDetail },
      { id: 'android', label: 'Android', channel: 'Android', detail: androidCount > 0 ? `Android 端联动 · ${androidCount} 条会话` : 'Android 端生态 · 开发隔离模式' }
    ]
  }, [harnessConnected, localGatewayWarm, mcpServers, messagingPlatforms, sessions])

  const visibleModels = useMemo<ModelOption[]>(() => {
    const whitelistByProvider = new Map<string, Set<string>>()
    for (const ep of customEndpoints) {
      if (ep.discover_models === false && Array.isArray(ep.models) && ep.models.length > 0) {
        const allow = new Set<string>(ep.models.map(m => m.trim()).filter(Boolean))
        if (ep.model?.trim()) allow.add(ep.model.trim())
        whitelistByProvider.set(ep.id.trim().toLowerCase(), allow)
        if (ep.name?.trim()) whitelistByProvider.set(ep.name.trim().toLowerCase(), allow)
      }
    }
    if (whitelistByProvider.size === 0) return models
    const filtered = models.filter(m => {
      const allow = whitelistByProvider.get(m.provider.trim().toLowerCase())
      return !allow || allow.has(m.model.trim())
    })
    const seen = new Set(filtered.map(m => `${m.provider.toLowerCase()}::${m.model}`))
    for (const ep of customEndpoints) {
      if (ep.discover_models === false && Array.isArray(ep.models)) {
        for (const modelId of ep.models) {
          const clean = modelId.trim()
          if (!clean) continue
          const key = `${ep.id.toLowerCase()}::${clean}`
          if (!seen.has(key)) {
            seen.add(key)
            filtered.push({
              id: `${ep.id}:${clean}`,
              provider: ep.id,
              model: clean,
              desc: `${ep.name} · 精选模型`
            })
          }
        }
      }
    }
    return filtered
  }, [customEndpoints, models])

  return {
    models: visibleModels,
    modelsLoading,
    modelsError,
    devices: dynamicDevices,
    projects,
    draftProjectId,
    upsertProject,
    archiveProject,
    deleteProject,
    startSessionInProject,
    cloudEnvMode,
    setCloudEnvMode,
    sandboxHub,
    saveSandboxHub,
    localBridgeEnabled,
    setLocalBridgeEnabled,
    autoLocalRoute,
    toggleAutoLocalRoute,
    isProjectBoundSession,
    reconnectLocalGateway,
    gatewayConfig,
    saveLocalGatewayConfig,
    globalModel,
    effectiveModel,
    isWindowModelOverride,
    effectiveReasoning,
    isWindowReasoningOverride,
    applyModelSelection,
    resetWindowModelOverride,
    applyReasoningSelection,
    refreshModels,
    customEndpoints,
    rawGatewayConfig,
    cronJobs,
    loadControlCenterData,
    saveCustomEndpoint,
    activateCustomEndpoint,
    deleteCustomEndpoint,
    scanProviderModels,
    pickProjectFolder,
    saveCapabilities,
    createCronJob,
    triggerCronJob,
    toggleCronJob,
    soulMd,
    saveSoulMd,
    localMemories,
    appendLocalMemory,
    currentProjectCloudMemoryEnabled,
    toggleProjectCloudMemoryRecall,
    nativeSkills,
    toggleNativeSkill,
    getNativeSkillContent,
    createNativeSkill,
    updateNativeSkillContent,
    lockNativeSkill,
    archiveDocs,
    activeDocName,
    activeDocContent,
    setActiveDocContent,
    selectArchiveDoc,
    saveArchiveDoc,
    savePastedAttachment,
    minimizeToTray,
    toggleMinimizeToTray,
    theme,
    setTheme,
    draftEndpoint,
    setDraftEndpoint,
    activeEndpoint,
    sidebarOpen,
    setSidebarOpen,
    inspectorOpen,
    setInspectorOpen,
    rightMode,
    setRightMode,
    assistantTab,
    setAssistantTab,
    workbenchTab,
    setWorkbenchTab,
    deviceFilter,
    setDeviceFilter,
    searchQuery,
    setSearchQuery,
    collapsedGroups,
    toggleGroup: (g: string) => setCollapsedGroups(prev => ({ ...prev, [g]: !prev[g] })),
    activeSessionId,
    activeSession,
    selectSession,
    archiveSession,
    renameSession,
    exportSessionMarkdown,
    branchSessionById,
    deleteSession,
    deleteSessionsBulk,
    switchEndpointIntent,
    sessions,
    todayTasks,
    toggleTodayTask: (id: string) =>
      setTodayTasks(prev => prev.map(t => (t.id === id ? { ...t, done: !t.done } : t))),
    memories,
    activityCache,
    activityTtlHours,
    setActivityTtlHours,
    pinActivityEntry,
    removeActivityEntry,
    syncMemoriesNow: () => runMemorySyncCycle(false),
    archiveMemory: (id: string) => {
      setMemories(prev => prev.filter(m => m.id !== id))
      if (cloudEnvMode !== 'local_only' && hubConfig.configured) {
        void transport.hub.archiveMemory(id).catch(() => undefined)
      }
      notify('已归档该条记忆')
    },
    persona,
    savePersona,
    skills,
    toggleSkill: (k: string) => setSkills(prev => ({ ...prev, [k]: !prev[k] })),
    permissions,
    togglePermission,
    outlineDoc,
    setOutlineDoc,
    hubConfig,
    saveHubConnection,
    lease,
    setLease,
    takeoverCloudLease,
    testHubConnection,
    localGatewayWarm: localGatewayWarm || harnessConnected,
    gatewayStatus,
    messagingPlatforms,
    mcpServers,
    testMessagingPlatform,
    toggleMcpServer,
    testMcpServer,
    streamingSessionId,
    queuedMessages,
    removeQueuedMessage,
    steerQueuedMessage,
    interruptTurn,
    sendMessage,
    retryMessage,
    editAndResend,
    branchSession,
    approveTask,
    deferTask,
    pauseTask,
    toast,
    notify
  }
}

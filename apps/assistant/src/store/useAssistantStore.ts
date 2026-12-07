import { useCallback, useEffect, useMemo, useState } from 'react'

import { AssistantTransport } from '../services/transport'
import type {
  AssistantSession,
  AssistantTab,
  DeviceId,
  DeviceInfo,
  EndpointKind,
  HubConnectionConfig,
  LeaseSnapshot,
  MemoryItem,
  ModelOption,
  PersonaConfig,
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

const INITIAL_DEVICES: DeviceInfo[] = [
  { id: 'desktop', label: '桌面', channel: '桌面', detail: '桌面端在线 · 当前设备' },
  { id: 'web', label: '网页', channel: '网页', detail: 'Web 端在线 · 5 分钟前同步' },
  { id: 'feishu', label: '飞书', channel: '飞书', detail: '飞书异步通道在线 · 09:30 推送' },
  { id: 'android', label: 'Android', channel: 'Android', detail: 'Android 端在线 · 昨晚 22:18 活跃' }
]

const INITIAL_TODAY: TodayTask[] = [
  { id: 't1', text: '09:30 简报已发', done: true, sessionId: 's5' },
  { id: 't2', text: '14:00 桌面端评审', done: false, sessionId: 's2' },
  { id: 't3', text: '18:00 提醒 · 备份', done: false, sessionId: 'main' }
]

const INITIAL_MEMORIES: MemoryItem[] = [
  { id: 'm1', source: 'Android', time: '昨晚 22:18', text: '想要一个轻量、低占用的通用个人助手，不拿它做重度编程 IDE。' },
  { id: 'm2', source: '飞书', time: '今天 09:30', text: '每日简报按 08:00 生成草稿，需审批后再推送飞书。' },
  { id: 'm3', source: '桌面', time: '昨天 16:40', text: '仓库只保留 origin（zerox-core），不加回官方 upstream。' },
  { id: 'm4', source: '网页', time: '12月2日', text: 'Horizons 风景背景只在新空白会话出现，对话时保持纯净阅读面。' }
]

const INITIAL_SESSIONS: AssistantSession[] = [
  {
    id: 'main',
    pinned: true,
    group: '主助手',
    title: '主助手 · 随时问',
    subtitle: '与手机 / 飞书 / 网页实时同步',
    status: 'idle',
    channel: '跨端',
    endpoint: 'cloud',
    messages: [
      { id: 'm-u1', role: 'user', text: '昨晚在 Android 上记的桌面端轻量化想法，今天接着聊' },
      {
        id: 'm-a1',
        role: 'assistant',
        tools: [{ name: '衔接主线记忆', detail: '已同步 Android / 飞书 / 网页最新上下文' }],
        intro: '已经接上了。这是你的跨端主助手线程（main），在手机、飞书或电脑上随时发消息都会连在一起。'
      }
    ]
  },
  {
    id: 's1',
    group: 'Hermes 桌面端',
    title: '新项目 · 记忆接续',
    subtitle: '运行中 · 生成大纲 6...',
    status: 'running',
    channel: 'Android',
    endpoint: 'cloud',
    messages: [
      { id: 's1-u1', role: 'user', text: '就按昨晚那个想法，帮我开一个新项目' },
      {
        id: 's1-a1',
        role: 'assistant',
        tools: [
          { name: '检索记忆', detail: '命中 12 条 · 含昨晚 Android 的对话' },
          { name: '读取文件', detail: '方案大纲.md 等 3 个文件' },
          { name: '生成大纲', detail: '已写入下方文档' }
        ],
        intro: '大纲已经按昨晚的想法生成好了，结构是这样的：',
        bullets: [
          { lead: '需求梳理', text: '已完成，昨晚确认的范围没有遗漏' },
          { lead: '原型', text: '进行到 70%，剩布局评审的反馈待并入' },
          { lead: '开发', text: '25%，等原型定稿后全速推进' }
        ],
        note: '文件在右侧面板，点开就能改；要调整顺序直接告诉我。',
        artifact: {
          title: '项目大纲',
          sub: '文档 · 点开在右侧工作台编辑',
          bars: [
            { label: '需求梳理', pct: 100 },
            { label: '原型', pct: 70 },
            { label: '开发', pct: 25 }
          ]
        }
      }
    ]
  },
  {
    id: 's2',
    group: 'Hermes 桌面端',
    title: '布局评审',
    subtitle: '运行中 · 整理反馈 35%',
    status: 'running',
    channel: '桌面',
    endpoint: 'cloud',
    messages: [
      { id: 's2-u1', role: 'user', text: '把这轮前端布局评审的意见收拢成 3 条优先级最高的问题' },
      {
        id: 's2-a1',
        role: 'assistant',
        tools: [{ name: '整理评审记录', detail: '汇总桌面端 3 条核心改造点' }],
        intro: '已按投入产出比排序，建议优先处理这三项：',
        bullets: [
          { lead: '端点状态与会话一致', text: '顶栏跟随当前会话归属，不再出现云端/本地状态打架' },
          { lead: '按需拉起本地网关', text: '纯云端聊天 0 本地 Python 进程，消除冷启动探活等待' },
          { lead: '压平右栏层级', text: '红蓝卡片直接编辑人设与查记忆，去掉多余重复入口' }
        ]
      }
    ]
  },
  {
    id: 's3',
    group: 'Hermes 桌面端',
    title: '文件整理',
    subtitle: '周一 · 本机隐私会话',
    status: 'idle',
    channel: '本地',
    endpoint: 'local',
    messages: [
      { id: 's3-u1', role: 'user', text: '帮我归档下载目录里上周的 PDF 和设计稿' },
      {
        id: 's3-a1',
        role: 'assistant',
        tools: [{ name: '本地文件扫描', detail: '本地网关执行 · 14 个文件' }],
        intro: '已按类型整理为「设计稿」「文档」「待清理」三个清单，所有扫描均在本机完成，确认后再执行移动。'
      }
    ]
  },
  {
    id: 's4',
    group: '博客 · 小书店',
    title: '博客草稿',
    subtitle: '昨天 · 已休眠，点开恢复',
    status: 'suspended',
    channel: '网页',
    endpoint: 'cloud',
    messages: [
      { id: 's4-u1', role: 'user', text: '帮我润色这篇关于个人 AI 助手工作流的小文开头' },
      { id: 's4-a1', role: 'assistant', intro: '已从云端恢复草稿，建议把开头压缩成两句更有画面感的日常场景切入。' }
    ]
  },
  {
    id: 's5',
    group: '博客 · 小书店',
    title: '每日简报',
    subtitle: '等待审批 · 定时 08:00',
    status: 'waiting',
    channel: '飞书',
    endpoint: 'cloud',
    messages: [
      { id: 's5-u1', role: 'user', text: '明早 08:00 的简报发飞书前先给我过一眼标题' },
      {
        id: 's5-a1',
        role: 'assistant',
        tools: [{ name: '生成飞书简报草稿', detail: '等待你的审批确认' }],
        intro: '明早 08:00 的飞书简报已准备好，确认无误可直接一键批准发出：',
        approval: {
          id: 'apr_brief',
          title: '推送「今日重点简报」到飞书',
          preview: '1. 14:00 桌面端交互评审（含 6 项逻辑优化清单）\n2. Hermes 轻量化前端已定稿\n3. 18:00 提醒执行本地文件备份',
          status: 'pending'
        }
      }
    ]
  },
  {
    id: 's6',
    group: '博客 · 小书店',
    title: '日程整理',
    subtitle: '已暂停',
    status: 'paused',
    channel: '飞书',
    endpoint: 'cloud',
    messages: [
      { id: 's6-u1', role: 'user', text: '把本周零散的飞书会议纪要归成一张待办清单' },
      { id: 's6-a1', role: 'assistant', intro: '该任务当前已暂停，随时发消息即可继续。' }
    ]
  },
  {
    id: 's7',
    group: '个人助理',
    title: '周末旅行备忘',
    subtitle: '昨天 · 已同步',
    status: 'idle',
    channel: 'Android',
    endpoint: 'cloud',
    messages: [
      { id: 's7-u1', role: 'user', text: '记一下周末出发要带的东西：充电宝、护照、降噪耳机' },
      { id: 's7-a1', role: 'assistant', intro: '已写入跨端记忆并同步到手机端，出发前 2 小时提醒你。' }
    ]
  }
]

const transport = new AssistantTransport()

export function useAssistantStore() {
  const [theme, setTheme] = useState<ThemeMode>('dark')
  const [draftEndpoint, setDraftEndpoint] = useState<EndpointKind>('cloud')
  const [model, setModel] = useState<string>(INITIAL_MODELS[0].id)
  const [inspectorOpen, setInspectorOpen] = useState(true)
  const [rightMode, setRightMode] = useState<RightPanelMode>('assistant')
  const [assistantTab, setAssistantTab] = useState<AssistantTab>('identity')
  const [workbenchTab, setWorkbenchTab] = useState<WorkbenchTab>('files')
  const [deviceFilter, setDeviceFilter] = useState<DeviceId | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [activeSessionId, setActiveSessionId] = useState<string | null>('s1')
  const [sessions, setSessions] = useState<AssistantSession[]>(INITIAL_SESSIONS)
  const [todayTasks, setTodayTasks] = useState<TodayTask[]>(INITIAL_TODAY)
  const [memories, setMemories] = useState<MemoryItem[]>(INITIAL_MEMORIES)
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
    localFiles: true,
    webSearch: true,
    crossMemory: true,
    autoBrief: false
  })
  const [outlineDoc, setOutlineDoc] = useState(
    '# 项目大纲\n\n## 1. 需求梳理（100%）\n- 轻量、低占用、通用个人助手定位\n- 四端记忆与配置互通（桌面 / 网页 / 飞书 / Android）\n\n## 2. 原型定稿（70%）\n- 暖炭黑 + 陶土橙 + Apple 蓝色重点\n- 顶栏端点跟随会话真实归属，不状态打架\n\n## 3. 开发推进（25%）\n- 独立前端 + Tauri 2 轻壳，不破坏生产后端'
  )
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
  const [toast, setToast] = useState<string | null>(null)

  const notify = useCallback((message: string) => {
    setToast(message)
    window.setTimeout(() => setToast(prev => (prev === message ? null : prev)), 2400)
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
  }, [theme])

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

  const activeSession = useMemo(
    () => sessions.find(s => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId]
  )

  const activeEndpoint: EndpointKind = activeSession ? activeSession.endpoint : draftEndpoint

  const selectSession = useCallback((id: string | null) => {
    setActiveSessionId(id)
    if (!id) return
    setSessions(prev =>
      prev.map(s => {
        if (s.id !== id) return s
        if (s.endpoint === 'local') {
          setLocalGatewayWarm(true)
          void transport.gateway.ensureReady()
        }
        if (s.status === 'suspended') {
          return { ...s, status: 'idle', subtitle: '已从云端恢复' }
        }
        return s
      })
    )
  }, [])

  const switchEndpointIntent = useCallback(
    (target: EndpointKind) => {
      if (!activeSession) {
        setDraftEndpoint(target)
        if (target === 'local') {
          setLocalGatewayWarm(true)
          void transport.gateway.ensureReady()
        }
        notify(target === 'local' ? '新会话已切为本地隐私模式' : '新会话已切回云端同步模式')
        return
      }
      if (activeSession.endpoint === target) return
      setActiveSessionId(null)
      setDraftEndpoint(target)
      if (target === 'local') {
        setLocalGatewayWarm(true)
        void transport.gateway.ensureReady()
      }
      notify(
        target === 'local'
          ? '已为你开启本地隐私新会话（原云端会话保持不变）'
          : '已为你开启云端同步新会话（原本地会话保持不变）'
      )
    },
    [activeSession, notify]
  )

  const sendMessage = useCallback(
    async (rawText: string) => {
      const content = rawText.trim()
      if (!content) return

      const targetSessionId = activeSession ? activeSession.id : `s_${Date.now()}`
      const targetEndpoint = activeEndpoint

      const result = await transport.sendMessage({
        sessionId: targetSessionId,
        endpoint: targetEndpoint,
        content,
        lease
      })

      if (!result.ok) {
        notify(result.error ?? '发送失败')
        return
      }

      if (targetEndpoint === 'local') {
        setLocalGatewayWarm(true)
      }

      const userMsg = { id: `u_${Date.now()}`, role: 'user' as const, text: content }
      const assistantMsg = {
        id: `a_${Date.now() + 1}`,
        role: 'assistant' as const,
        tools:
          targetEndpoint === 'cloud'
            ? [
                { name: '检索跨端记忆', detail: '已关联云端 Hub 上下文' },
                { name: '生成回复', detail: `${model} · 云端` }
              ]
            : [{ name: '本地网关执行', detail: '本机隐私会话 · 0 云端上传' }],
        intro: result.reply ?? '已处理。'
      }

      if (!activeSession) {
        const created: AssistantSession = {
          id: targetSessionId,
          group: '个人助理',
          title: content.slice(0, 14),
          subtitle: targetEndpoint === 'cloud' ? '刚刚 · 已同步' : '刚刚 · 本机隐私',
          status: 'idle',
          channel: targetEndpoint === 'cloud' ? '桌面' : '本地',
          endpoint: targetEndpoint,
          messages: [userMsg, assistantMsg]
        }
        setSessions(prev => [prev[0], created, ...prev.slice(1)])
        setActiveSessionId(targetSessionId)
      } else {
        setSessions(prev =>
          prev.map(s =>
            s.id === activeSession.id
              ? {
                  ...s,
                  subtitle: targetEndpoint === 'cloud' ? '刚刚 · 已同步' : '刚刚 · 本机隐私',
                  messages: [...s.messages, userMsg, assistantMsg]
                }
              : s
          )
        )
      }
    },
    [activeSession, activeEndpoint, lease, model, notify]
  )

  const approveTask = useCallback(
    (sessionId: string) => {
      setSessions(prev =>
        prev.map(s =>
          s.id === sessionId
            ? {
                ...s,
                status: 'idle',
                subtitle: '已批准 · 明早 08:00 发送',
                messages: s.messages.map(m =>
                  m.approval ? { ...m, approval: { ...m.approval, status: 'approved' } } : m
                )
              }
            : s
        )
      )
      notify('已批准飞书简报，将在 08:00 准时发出')
    },
    [notify]
  )

  const deferTask = useCallback(
    (sessionId: string) => {
      setSessions(prev =>
        prev.map(s =>
          s.id === sessionId
            ? {
                ...s,
                status: 'paused',
                subtitle: '已暂缓发送',
                messages: s.messages.map(m =>
                  m.approval ? { ...m, approval: { ...m.approval, status: 'deferred' } } : m
                )
              }
            : s
        )
      )
      notify('已暂缓本次推送')
    },
    [notify]
  )

  const pauseTask = useCallback(
    (sessionId: string) => {
      setSessions(prev =>
        prev.map(s => (s.id === sessionId ? { ...s, status: 'paused', subtitle: '已暂停' } : s))
      )
      notify('已暂停该后台任务')
    },
    [notify]
  )

  const takeoverCloudLease = useCallback(async () => {
    await transport.hub.requestHandover('main')
    setLease(prev => ({ ...prev, heldByMe: true, readOnly: false, holderDeviceId: 'desktop:self' }))
    notify('已接管云端主助手租约')
  }, [notify])

  const savePersona = useCallback(
    async (next: PersonaConfig) => {
      setPersona(next)
      try {
        await transport.hub.savePersona(next)
        notify('人设已更新并同步至云端 Hub')
      } catch {
        notify('人设已在本地更新（未连接 Hub）')
      }
    },
    [notify]
  )

  const saveHubConnection = useCallback(
    async (input: { baseUrl: string; token?: string; deviceName?: string }) => {
      const saved = await transport.hub.saveConnection(input)
      setHubConfig(saved)
      notify(saved.configured ? 'Hub 连接已保存' : '已切换为演示模式')
    },
    [notify]
  )

  return {
    models: INITIAL_MODELS,
    devices: INITIAL_DEVICES,
    theme,
    setTheme,
    draftEndpoint,
    setDraftEndpoint,
    activeEndpoint,
    model,
    setModel,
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
    switchEndpointIntent,
    sessions,
    todayTasks,
    toggleTodayTask: (id: string) =>
      setTodayTasks(prev => prev.map(t => (t.id === id ? { ...t, done: !t.done } : t))),
    memories,
    archiveMemory: (id: string) => {
      setMemories(prev => prev.filter(m => m.id !== id))
      notify('已归档该条记忆')
    },
    persona,
    savePersona,
    skills,
    toggleSkill: (k: string) => setSkills(prev => ({ ...prev, [k]: !prev[k] })),
    permissions,
    togglePermission: (k: string) => setPermissions(prev => ({ ...prev, [k]: !prev[k] })),
    outlineDoc,
    setOutlineDoc,
    hubConfig,
    saveHubConnection,
    lease,
    setLease,
    takeoverCloudLease,
    localGatewayWarm,
    sendMessage,
    approveTask,
    deferTask,
    pauseTask,
    toast,
    notify
  }
}

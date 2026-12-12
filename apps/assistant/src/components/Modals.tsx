import { useEffect, useState } from 'react'

import type {
  CustomEndpointPayload,
  CustomEndpointRecord,
  GatewayStatusInfo,
  LocalMemoryEntry,
  McpServerInfo,
  MessagingPlatformInfo,
  NativeSkillItem
} from '../services/hermes-harness'
import {
  ACTIVITY_TTL_OPTIONS,
  type ActivityCacheEntry,
  formatActivityClock,
  formatRemainingTtl
} from '../services/memory-sync'
import type {
  CloudEnvMode,
  HubConnectionConfig,
  HubTestResult,
  MemoryItem,
  PersonaConfig,
  ProjectItem
} from '../types/assistant'
import iconMemoryImg from '../assets/icons/icon-memory.webp'
import { IconBlocks, IconClock, IconClose, IconCloud, IconFolder, IconMonitor, IconPlug, IconRefresh, IconSearch, IconSliders, IconSparkle } from './Icons'

export type ActiveModal = 'persona' | 'memory' | 'command' | 'settings' | 'skill' | 'project' | null
export type ControlCenterTab = 'providers' | 'capabilities' | 'advanced'

export interface ExtraChannelItem {
  id: string
  name: string
  kind: string
  endpoint: string
  model: string
}

interface ModalsProps {
  modal: ActiveModal
  initialSettingsTab: ControlCenterTab
  editingSkill: NativeSkillItem | null
  editingProject: ProjectItem | null
  activeSessionTitle: string | null
  persona: PersonaConfig
  soulMd: string
  memories: MemoryItem[]
  localMemories: LocalMemoryEntry[]
  activityCache: ActivityCacheEntry[]
  activityTtlHours: number
  onSetActivityTtlHours: (hours: number) => void
  onPinActivityEntry: (id: string) => Promise<void>
  onRemoveActivityEntry: (id: string) => Promise<void>
  onSyncMemoriesNow: () => Promise<void>
  projectCloudMemoryEnabled: boolean
  onToggleProjectCloudMemory: () => void
  gatewayConfig: {
    hermesHome: string
    launcherPath: string
    apiOrigin: string | null
    running: boolean
  }
  cloudEnvMode: CloudEnvMode
  sandboxHub: { baseUrl: string; namespace: string }
  hubConfig: HubConnectionConfig
  autoLocalRoute: boolean
  localBridgeEnabled: boolean
  onSelectCloudEnvMode: (mode: CloudEnvMode) => void
  onSaveSandboxHub: (baseUrl: string, namespace: string) => void
  onSaveHubConnection: (input: { baseUrl: string; token?: string; deviceName?: string }) => Promise<void>
  onTestHubConnection: (input?: { baseUrl?: string; token?: string }) => Promise<HubTestResult>
  onToggleAutoLocalRoute: () => void
  onToggleLocalBridge: () => void
  gatewayStatus: GatewayStatusInfo
  messagingPlatforms: MessagingPlatformInfo[]
  mcpServers: McpServerInfo[]
  customEndpoints: CustomEndpointRecord[]
  rawGatewayConfig: Record<string, unknown>
  onTestMessagingPlatform: (platformId: string) => Promise<void>
  onToggleMcpServer: (name: string, enabled: boolean) => Promise<void>
  onTestMcpServer: (name: string) => Promise<void>
  onClose: () => void
  onSavePersona: (next: PersonaConfig) => Promise<void>
  onSaveSoulMd: (content: string) => Promise<void>
  onAppendLocalMemory: (scope: 'global' | 'project', note: string) => Promise<void>
  onArchiveMemory: (id: string) => void
  onSaveGatewayConfig: (hermesHome: string, launcherPath: string) => Promise<void>
  onReconnectGateway: () => Promise<void>
  onPickProjectFolder: (initialDir?: string | null) => Promise<string | null>
  onSaveProject: (input: { id?: string; name: string; path: string; cloudMemoryEnabled: boolean }) => Promise<void>
  onLoadControlCenterData: () => Promise<void>
  onSaveCustomEndpoint: (payload: CustomEndpointPayload) => Promise<void>
  onActivateCustomEndpoint: (endpointId: string) => Promise<void>
  onDeleteCustomEndpoint: (endpointId: string) => Promise<void>
  onScanProviderModels: (payload: {
    base_url: string
    api_key?: string
    api_mode?: string
    model?: string
    provider_id?: string
  }) => Promise<{ ok: boolean; models: string[]; message?: string }>
  onSaveCapabilities: (patch: {
    webBackend: string
    webKeylessRescue: boolean
    imageModel: string
    ttsProvider: string
    ttsVoice: string
    videoProvider: string
    extraChannels?: ExtraChannelItem[]
  }) => Promise<void>
  onGetSkillContent: (name: string) => Promise<string>
  onCreateSkill: (name: string, content: string, category?: string) => Promise<void>
  onUpdateSkillContent: (name: string, content: string) => Promise<void>
  onLockSkill: (name: string, locked: boolean) => Promise<void>
  onRunCommand: (cmd: 'main' | 'new-local' | 'toggle-theme' | 'settings-providers' | 'settings-capabilities' | 'open-cron') => void
}

export function Modals(props: ModalsProps) {
  const [tab, setTab] = useState<ControlCenterTab>(props.initialSettingsTab)
  const [memoryScope, setMemoryScope] = useState<'global' | 'project' | 'activity'>('global')

  const [pName, setPName] = useState(props.persona.name)
  const [soulText, setSoulText] = useState(props.soulMd)
  const [newMemoryNote, setNewMemoryNote] = useState('')

  // Project editor state
  const [projName, setProjName] = useState('')
  const [projPath, setProjPath] = useState('')
  const [projCloudMem, setProjCloudMem] = useState(true)
  const [pickingFolder, setPickingFolder] = useState(false)

  useEffect(() => {
    if (props.modal !== 'project') return
    if (props.editingProject) {
      setProjName(props.editingProject.name)
      setProjPath(props.editingProject.path)
      setProjCloudMem(props.editingProject.cloudMemoryEnabled)
    } else {
      setProjName('')
      setProjPath('')
      setProjCloudMem(true)
    }
  }, [props.modal, props.editingProject])

  // Skill editor state
  const [skillName, setSkillName] = useState('')
  const [skillCategory, setSkillCategory] = useState('')
  const [skillContent, setSkillContent] = useState('')
  const [skillLoading, setSkillLoading] = useState(false)
  const [skillSaving, setSkillSaving] = useState(false)

  useEffect(() => {
    if (props.modal !== 'skill') return
    if (props.editingSkill) {
      setSkillName(props.editingSkill.name)
      setSkillCategory(props.editingSkill.category ?? '')
      setSkillLoading(true)
      void props
        .onGetSkillContent(props.editingSkill.name)
        .then(text => setSkillContent(text))
        .catch(() => setSkillContent(''))
        .finally(() => setSkillLoading(false))
    } else {
      setSkillName('')
      setSkillCategory('personal')
      setSkillContent(
        `---\nname: my-custom-skill\ndescription: 描述这个技能在什么场景下触发以及它做什么\n---\n\n# 执行步骤\n\n1. 先读取相关上下文\n2. 按既定格式输出结果\n`
      )
      setSkillLoading(false)
    }
  }, [props.modal, props.editingSkill, props.onGetSkillContent])

  useEffect(() => {
    setSoulText(props.soulMd)
  }, [props.soulMd])

  const [gwHome, setGwHome] = useState(props.gatewayConfig.hermesHome)
  const [gwLauncher, setGwLauncher] = useState(props.gatewayConfig.launcherPath)
  const [gwSaving, setGwSaving] = useState(false)
  const [hubUrl, setHubUrl] = useState(props.hubConfig.baseUrl || props.sandboxHub.baseUrl)
  const [hubToken, setHubToken] = useState('')
  const [hubDevice, setHubDevice] = useState(props.hubConfig.deviceName || '桌面端')
  const [hubNamespace, setHubNamespace] = useState(props.sandboxHub.namespace || 'dev-test')
  const [hubSaving, setHubSaving] = useState(false)
  const [hubTesting, setHubTesting] = useState(false)
  const [hubTestResult, setHubTestResult] = useState<HubTestResult | null>(null)

  // Custom Provider form state
  const [editingEpId, setEditingEpId] = useState<string | undefined>(undefined)
  const [epName, setEpName] = useState('')
  const [epBaseUrl, setEpBaseUrl] = useState('')
  const [epModel, setEpModel] = useState('')
  const [epCandidateModels, setEpCandidateModels] = useState<string[]>([])
  const [epSelectedModels, setEpSelectedModels] = useState<string[]>([])
  const [epModelFilter, setEpModelFilter] = useState('')
  const [epNewModelInput, setEpNewModelInput] = useState('')
  const [epScanning, setEpScanning] = useState(false)
  const [epScanHint, setEpScanHint] = useState<string | null>(null)
  const [epApiKey, setEpApiKey] = useState('')
  const [epApiMode, setEpApiMode] = useState<'' | 'chat_completions' | 'codex_responses' | 'anthropic_messages'>('')
  const [epMakeDefault, setEpMakeDefault] = useState(false)
  const [epSaving, setEpSaving] = useState(false)
  const [confirmDeleteEpId, setConfirmDeleteEpId] = useState<string | null>(null)

  // Capabilities form state (derived from rawGatewayConfig)
  const [webBackend, setWebBackend] = useState('')
  const [webKeylessRescue, setWebKeylessRescue] = useState(true)
  const [imageModel, setImageModel] = useState('')
  const [ttsProvider, setTtsProvider] = useState('edge')
  const [ttsVoice, setTtsVoice] = useState('')
  const [videoProvider, setVideoProvider] = useState('')
  const [extraChannels, setExtraChannels] = useState<ExtraChannelItem[]>([])
  const [capSaving, setCapSaving] = useState(false)
  const [showBuiltinMedia, setShowBuiltinMedia] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)

  useEffect(() => {
    setTab(props.initialSettingsTab)
  }, [props.initialSettingsTab, props.modal])

  useEffect(() => {
    if (props.modal === 'settings') {
      void props.onLoadControlCenterData()
    }
  }, [props.modal, props.onLoadControlCenterData])

  useEffect(() => {
    setGwHome(props.gatewayConfig.hermesHome)
    setGwLauncher(props.gatewayConfig.launcherPath)
  }, [props.gatewayConfig.hermesHome, props.gatewayConfig.launcherPath])

  useEffect(() => {
    const w = (props.rawGatewayConfig.web as Record<string, unknown> | undefined) ?? {}
    const t = (props.rawGatewayConfig.tts as Record<string, unknown> | undefined) ?? {}
    const img = (props.rawGatewayConfig.image_generation as Record<string, unknown> | undefined) ?? {}
    const vid = (props.rawGatewayConfig.video_generation as Record<string, unknown> | undefined) ?? {}
    const rawChannels = props.rawGatewayConfig.assistant_channels
    setWebBackend(String(w.backend ?? ''))
    setWebKeylessRescue(w.keyless_rescue !== false)
    setImageModel(String(img.model ?? img.provider ?? ''))
    setTtsProvider(String(t.provider ?? 'edge'))
    setTtsVoice(String(t.voice ?? ''))
    setVideoProvider(String(vid.provider ?? ''))
    if (Array.isArray(rawChannels)) {
      setExtraChannels(
        rawChannels
          .filter(c => c && typeof c === 'object')
          .map((c, idx) => {
            const obj = c as Record<string, unknown>
            return {
              id: String(obj.id ?? `ch_${idx}`),
              name: String(obj.name ?? ''),
              kind: String(obj.kind ?? '扩展渠道'),
              endpoint: String(obj.endpoint ?? ''),
              model: String(obj.model ?? '')
            }
          })
          .filter(c => c.name)
      )
    } else {
      setExtraChannels([])
    }
  }, [props.rawGatewayConfig])

  if (!props.modal) return null

  const resetEndpointForm = () => {
    setEditingEpId(undefined)
    setEpName('')
    setEpBaseUrl('')
    setEpModel('')
    setEpCandidateModels([])
    setEpSelectedModels([])
    setEpModelFilter('')
    setEpNewModelInput('')
    setEpScanHint(null)
    setEpApiKey('')
    setEpApiMode('')
    setEpMakeDefault(false)
  }

  const startEditEndpoint = (ep: CustomEndpointRecord) => {
    const initialList = Array.from(
      new Set([...(ep.models ?? []), ...(ep.model ? [ep.model] : [])].map(s => s.trim()).filter(Boolean))
    )
    setEditingEpId(ep.id)
    setEpName(ep.name)
    setEpBaseUrl(ep.base_url)
    setEpModel(ep.model)
    setEpCandidateModels(initialList)
    setEpSelectedModels(initialList)
    setEpModelFilter('')
    setEpNewModelInput('')
    setEpScanHint(null)
    setEpApiKey('')
    setEpApiMode((ep.api_mode as typeof epApiMode) || '')
    setEpMakeDefault(Boolean(ep.is_default || ep.is_current))
  }

  const handleScanModels = async () => {
    if (!epBaseUrl.trim()) {
      setEpScanHint('请先填写 Base URL 再扫描')
      return
    }
    setEpScanning(true)
    setEpScanHint(null)
    try {
      const res = await props.onScanProviderModels({
        base_url: epBaseUrl.trim(),
        api_key: epApiKey.trim() || undefined,
        api_mode: epApiMode || undefined,
        model: epModel.trim() || undefined,
        provider_id: editingEpId || epName.trim() || undefined
      })
      if (res.models.length > 0) {
        setEpCandidateModels(prev => Array.from(new Set([...prev, ...res.models])))
        setEpSelectedModels(prev => {
          if (prev.length === 0) return res.models
          return prev
        })
        if (!epModel.trim() && res.models[0]) {
          setEpModel(res.models[0])
        }
        setEpScanHint(`扫描完成：共发现 ${res.models.length} 个模型，勾选需要展示在快捷切换中的模型`)
      } else {
        setEpScanHint(res.message || '未扫描到可用模型')
      }
    } finally {
      setEpScanning(false)
    }
  }

  const toggleCheckedModel = (id: string) => {
    setEpSelectedModels(prev => {
      if (prev.includes(id)) {
        const next = prev.filter(m => m !== id)
        if (epModel === id && next.length > 0) setEpModel(next[0])
        return next
      }
      if (!epModel.trim()) setEpModel(id)
      return [...prev, id]
    })
  }

  const removeModelFromList = (id: string) => {
    setEpCandidateModels(prev => prev.filter(m => m !== id))
    setEpSelectedModels(prev => {
      const next = prev.filter(m => m !== id)
      if (epModel === id) setEpModel(next[0] ?? '')
      return next
    })
  }

  const addSingleModelId = () => {
    const id = epNewModelInput.trim()
    if (!id) return
    setEpCandidateModels(prev => (prev.includes(id) ? prev : [...prev, id]))
    setEpSelectedModels(prev => (prev.includes(id) ? prev : [...prev, id]))
    if (!epModel.trim()) setEpModel(id)
    setEpNewModelInput('')
  }

  const handleSaveEndpoint = async () => {
    const finalModel = epModel.trim() || epSelectedModels[0] || ''
    if (!epName.trim() || !epBaseUrl.trim() || !finalModel) return
    setEpSaving(true)
    try {
      const modelsList = Array.from(new Set([...epSelectedModels, finalModel].map(s => s.trim()).filter(Boolean)))
      await props.onSaveCustomEndpoint({
        id: editingEpId,
        name: epName.trim(),
        base_url: epBaseUrl.trim(),
        model: finalModel,
        api_key: epApiKey.trim() || undefined,
        api_mode: epApiMode,
        discover_models: false,
        models: modelsList,
        make_default: epMakeDefault
      })
      resetEndpointForm()
    } finally {
      setEpSaving(false)
    }
  }

  const handlePickFolder = async () => {
    setPickingFolder(true)
    try {
      const picked = await props.onPickProjectFolder(projPath || null)
      if (picked) {
        setProjPath(picked)
        if (!projName.trim()) {
          const base = picked.split(/[\\/]/).filter(Boolean).pop()
          if (base) setProjName(base)
        }
      }
    } finally {
      setPickingFolder(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={props.onClose}>
      <div
        className={`modal-card ${
          props.modal === 'settings' || props.modal === 'skill'
            ? 'control-center-modal'
            : props.modal === 'memory'
              ? 'memory-modal'
              : ''
        }`}
        onClick={e => e.stopPropagation()}
      >
        {props.modal === 'project' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>{props.editingProject ? `编辑项目 · ${props.editingProject.name}` : '新建本地项目工作区'}</strong>
              <button className="icon-sq-btn" onClick={props.onClose} type="button">×</button>
            </div>
            <div className="folder-picker-row">
              <input
                className="field-input"
                value={projPath}
                onChange={e => setProjPath(e.target.value)}
                placeholder="点击右侧按钮从文件管理器选择文件夹…"
              />
              <button
                className="btn-primary"
                style={{ flexShrink: 0, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 5 }}
                disabled={pickingFolder}
                onClick={() => void handlePickFolder()}
                type="button"
              >
                <IconFolder size={13} />
                <span>{pickingFolder ? '打开中…' : '选择文件夹'}</span>
              </button>
            </div>
            <input
              className="field-input"
              value={projName}
              onChange={e => setProjName(e.target.value)}
              placeholder="项目名称（选完文件夹后自动填充，也可自定义）"
            />
            <div className="perm-row" style={{ padding: '6px 10px', borderRadius: 10, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
              <div>
                <div style={{ fontWeight: 500, fontSize: 12.5 }}>允许该项目调用长期记忆</div>
                <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>关闭后该项目仅读取本机项目记忆，互不干扰</div>
              </div>
              <button className={`switch ${projCloudMem ? 'on' : ''}`} onClick={() => setProjCloudMem(v => !v)} type="button" />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn-secondary" onClick={props.onClose} type="button">取消</button>
              <button
                className="btn-primary"
                disabled={!projName.trim() || !projPath.trim()}
                onClick={() => {
                  void props
                    .onSaveProject({
                      id: props.editingProject?.id,
                      name: projName.trim(),
                      path: projPath.trim(),
                      cloudMemoryEnabled: projCloudMem
                    })
                    .then(() => props.onClose())
                }}
                type="button"
              >
                {props.editingProject ? '保存项目' : '创建项目'}
              </button>
            </div>
          </>
        )}

        {props.modal === 'skill' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <strong style={{ fontSize: 15 }}>
                  {props.editingSkill ? `编辑技能 · ${props.editingSkill.name}` : '新建自定义技能（SKILL.md）'}
                </strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                  底层保持标准 SKILL.md 格式，保存后自动刷新技能列表
                </div>
              </div>
              <button className="icon-sq-btn" onClick={props.onClose} type="button">×</button>
            </div>

            {!props.editingSkill && (
              <div className="form-grid-2">
                <input
                  className="field-input"
                  value={skillName}
                  onChange={e => setSkillName(e.target.value)}
                  placeholder="技能名（英文/短横线，如 daily-review）"
                />
                <input
                  className="field-input"
                  value={skillCategory}
                  onChange={e => setSkillCategory(e.target.value)}
                  placeholder="分类（可选，如 personal / workflow）"
                />
              </div>
            )}

            {props.editingSkill && (
              <div className="perm-row" style={{ padding: '6px 10px', borderRadius: 10, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                <div>
                  <div style={{ fontWeight: 500, fontSize: 12.5 }}>锁定保护（防止 Agent 自动改写）</div>
                  <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>锁住后仍允许你在此手动编辑，但禁止 Agent 后台自动 patch</div>
                </div>
                <button
                  className={`switch ${props.editingSkill.locked ? 'on' : ''}`}
                  onClick={() => void props.onLockSkill(props.editingSkill!.name, !props.editingSkill!.locked)}
                  type="button"
                />
              </div>
            )}

            <textarea
              className="field-textarea"
              style={{ minHeight: 280, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12.5, lineHeight: 1.55 }}
              value={skillLoading ? '正在加载 SKILL.md…' : skillContent}
              disabled={skillLoading}
              onChange={e => setSkillContent(e.target.value)}
              placeholder="编写完整的 SKILL.md 内容（含 YAML frontmatter）…"
            />

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn-secondary" onClick={props.onClose} type="button">取消</button>
              <button
                className="btn-primary"
                disabled={skillLoading || skillSaving || (!props.editingSkill && !skillName.trim()) || !skillContent.trim()}
                onClick={() => {
                  setSkillSaving(true)
                  const work = props.editingSkill
                    ? props.onUpdateSkillContent(props.editingSkill.name, skillContent)
                    : props.onCreateSkill(skillName.trim(), skillContent, skillCategory)
                  void work
                    .then(() => props.onClose())
                    .finally(() => setSkillSaving(false))
                }}
                type="button"
              >
                {skillSaving ? '保存中…' : props.editingSkill ? '保存 SKILL.md' : '创建技能'}
              </button>
            </div>
          </>
        )}

        {props.modal === 'persona' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>编辑人设（直写 SOUL.md）</strong>
              <button className="icon-sq-btn" onClick={props.onClose} type="button">×</button>
            </div>
            <input className="field-input" value={pName} onChange={e => setPName(e.target.value)} placeholder="助手名称" />
            <textarea
              className="field-textarea"
              style={{ minHeight: 180, fontFamily: 'ui-monospace, Consolas, monospace', fontSize: 12.5 }}
              value={soulText}
              onChange={e => setSoulText(e.target.value)}
              placeholder="在此编辑 SOUL.md 完整人设与行为准则…"
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn-secondary" onClick={props.onClose} type="button">取消</button>
              <button
                className="btn-primary"
                onClick={() => {
                  void props.onSaveSoulMd(soulText)
                  void props.onSavePersona({
                    name: pName.trim() || props.persona.name,
                    shortName: (pName.trim().split('·')[0] || 'Hermes').trim(),
                    tone: props.persona.tone,
                    boundary: props.persona.boundary
                  })
                  props.onClose()
                }}
                type="button"
              >
                写入 SOUL.md
              </button>
            </div>
          </>
        )}

        {props.modal === 'memory' && (
          <>
            <div className="mem-header">
              <div className="mem-title-group">
                <img src={iconMemoryImg} alt="" className="mem-title-icon" draggable={false} />
                <span className="mem-title">记忆</span>
                <span className="mem-subtitle">云端跨端共享 · 本机项目隔离</span>
              </div>
              <div className="mem-header-actions">
                <button
                  className="mem-ghost-btn"
                  onClick={() => void props.onSyncMemoriesNow()}
                  data-tooltip="拉取云端全局记忆、补推待同步动态并清理过期临时缓存"
                  type="button"
                >
                  <IconRefresh size={13} />
                  <span>同步</span>
                </button>
                <button className="icon-sq-btn" onClick={props.onClose} type="button" aria-label="关闭">
                  <IconClose size={14} />
                </button>
              </div>
            </div>

            <div className="mem-tabs" role="tablist">
              <button
                className={`mem-tab ${memoryScope === 'global' ? 'active' : ''}`}
                onClick={() => setMemoryScope('global')}
                type="button"
                role="tab"
                aria-selected={memoryScope === 'global'}
              >
                <span>全局记忆</span>
                {props.memories.length > 0 && <span className="mem-tab-count">{props.memories.length}</span>}
              </button>
              <button
                className={`mem-tab ${memoryScope === 'project' ? 'active' : ''}`}
                onClick={() => setMemoryScope('project')}
                type="button"
                role="tab"
                aria-selected={memoryScope === 'project'}
              >
                <span>当前项目</span>
                {props.activeSessionTitle && (
                  <span className="mem-tab-count" style={{ maxWidth: 88, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {props.activeSessionTitle}
                  </span>
                )}
              </button>
              <button
                className={`mem-tab ${memoryScope === 'activity' ? 'active' : ''}`}
                onClick={() => setMemoryScope('activity')}
                type="button"
                role="tab"
                aria-selected={memoryScope === 'activity'}
              >
                <span>项目动态</span>
                {props.activityCache.length > 0 && <span className="mem-tab-count">{props.activityCache.length}</span>}
              </button>
            </div>

            {memoryScope === 'project' && (
              <div className="mem-inline-bar">
                <div>
                  <div style={{ fontWeight: 500, fontSize: 12.5 }}>允许本项目读取全局记忆</div>
                  <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 1 }}>
                    关闭后仅使用本项目独立记忆，互不干扰
                  </div>
                </div>
                <button
                  className={`switch ${props.projectCloudMemoryEnabled ? 'on' : ''}`}
                  onClick={props.onToggleProjectCloudMemory}
                  type="button"
                  aria-label="切换当前项目调用全局记忆"
                />
              </div>
            )}

            {memoryScope !== 'activity' ? (
              <div className="mem-composer">
                <input
                  className="mem-composer-input"
                  value={newMemoryNote}
                  onChange={e => setNewMemoryNote(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && newMemoryNote.trim()) {
                      void props.onAppendLocalMemory(memoryScope, newMemoryNote.trim())
                      setNewMemoryNote('')
                    }
                  }}
                  placeholder={memoryScope === 'global' ? '写下一条长期记忆，自动同步至云端与多端…' : '写下一条仅当前项目可见的记忆…'}
                />
                <button
                  className="mem-composer-submit"
                  disabled={!newMemoryNote.trim()}
                  onClick={() => {
                    void props.onAppendLocalMemory(memoryScope, newMemoryNote.trim())
                    setNewMemoryNote('')
                  }}
                  type="button"
                >
                  记录
                </button>
              </div>
            ) : (
              <div className="mem-inline-bar">
                <div>
                  <div style={{ fontWeight: 500, fontSize: 12.5 }}>自动蒸馏与过期清理</div>
                  <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 1 }}>
                    项目任务完成后自动提炼进展供云端检索，到期归档
                  </div>
                </div>
                <div className="mem-ttl-seg">
                  {ACTIVITY_TTL_OPTIONS.map(opt => (
                    <button
                      key={opt.hours}
                      className={`mem-ttl-btn ${props.activityTtlHours === opt.hours ? 'active' : ''}`}
                      onClick={() => props.onSetActivityTtlHours(opt.hours)}
                      type="button"
                    >
                      {opt.hours === 0 ? '关闭' : opt.hours === 168 ? '7天' : `${opt.hours}h`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mem-feed">
              {memoryScope === 'activity' ? (
                props.activityCache.length === 0 ? (
                  <div className="mem-empty">
                    暂无项目动态。在本地项目工作区完成实质任务后，系统会自动提炼一句进展摘要并同步至云端。
                  </div>
                ) : (
                  <div className="mem-timeline">
                    {props.activityCache.map(item => (
                      <div key={item.id} className="mem-timeline-item">
                        <span
                          className={`mem-timeline-dot ${
                            item.pinned ? 'pinned' : item.syncStatus === 'synced' ? 'synced' : ''
                          }`}
                        />
                        <div className="mem-timeline-head">
                          <div className="mem-timeline-title">
                            <span className="mem-timeline-time">{formatActivityClock(item.createdAt)}</span>
                            <span className="skill-cat-pill">{item.projectName}</span>
                            <span style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {item.title}
                            </span>
                          </div>
                          <div className="mem-entry-actions">
                            <button
                              className="mem-subtle-act"
                              onClick={() => void props.onPinActivityEntry(item.id)}
                              data-tooltip={item.pinned ? '取消固化，恢复到期自动清理' : '固化为长期记忆，不再自动过期'}
                              type="button"
                            >
                              {item.pinned ? '取消固化' : '固化'}
                            </button>
                            <button
                              className="mem-subtle-act danger"
                              onClick={() => void props.onRemoveActivityEntry(item.id)}
                              type="button"
                            >
                              清除
                            </button>
                          </div>
                        </div>
                        <div className="mem-timeline-summary">{item.summary}</div>
                        <div className="mem-entry-meta">
                          <span>{item.syncStatus === 'synced' ? '已同步云端' : item.syncStatus === 'pending' ? '待同步' : '仅本地'}</span>
                          <span>·</span>
                          <span>{formatRemainingTtl(item.expiresAt, item.pinned)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : memoryScope === 'global' ? (
                <>
                  {props.memories.length === 0 && props.localMemories.filter(m => m.scope === 'global').length === 0 ? (
                    <div className="mem-empty">
                      还没有全局记忆。在上方写下偏好或背景，或者在对话中让助手记住你。
                    </div>
                  ) : (
                    <>
                      {props.memories.length > 0 && (
                        <div className="mem-section-label">
                          <span>云端共享</span>
                          <span style={{ fontWeight: 400 }}>{props.memories.length} 条</span>
                        </div>
                      )}
                      {props.memories.map(m => (
                        <div key={`cloud-${m.id}`} className="mem-entry">
                          <div className="mem-entry-body">{m.text}</div>
                          <div className="mem-entry-foot">
                            <span className="mem-entry-meta">
                              <span className="mem-source-dot" />
                              <span>{m.source}</span>
                              <span>·</span>
                              <span>{m.time}</span>
                            </span>
                            <div className="mem-entry-actions">
                              <button className="mem-subtle-act" onClick={() => props.onArchiveMemory(m.id)} type="button">
                                归档
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                      {props.localMemories.filter(m => m.scope === 'global').length > 0 && (
                        <div className="mem-section-label" style={{ marginTop: 8 }}>
                          <span>本机档案 · MEMORY.md</span>
                        </div>
                      )}
                      {props.localMemories
                        .filter(m => m.scope === 'global')
                        .map(m => (
                          <div key={m.id} className="mem-entry">
                            <pre className="mem-entry-body">{m.content}</pre>
                            <div className="mem-entry-foot">
                              <span className="mem-entry-meta">
                                <span className="mem-source-dot local" />
                                <span>{m.title}</span>
                              </span>
                            </div>
                          </div>
                        ))}
                    </>
                  )}
                </>
              ) : props.localMemories.filter(m => m.scope === 'project').length > 0 ? (
                props.localMemories
                  .filter(m => m.scope === 'project')
                  .map(m => (
                    <div key={m.id} className="mem-entry">
                      <pre className="mem-entry-body">{m.content}</pre>
                      <div className="mem-entry-foot">
                        <span className="mem-entry-meta">
                          <span className="mem-source-dot local" />
                          <span>{m.title}</span>
                        </span>
                        <div className="mem-entry-actions">
                          <button
                            className="mem-subtle-act"
                            onClick={() => void props.onAppendLocalMemory('global', `[来自项目 ${props.activeSessionTitle ?? ''}] ${m.content.slice(0, 240)}`)}
                            type="button"
                          >
                            提升到全局
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
              ) : (
                <div className="mem-empty">
                  当前项目还没有独立记忆。在上方记录一条，仅在本项目内生效；日常任务进展会自动沉淀到「项目动态」。
                </div>
              )}
            </div>
          </>
        )}

        {props.modal === 'command' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>快捷命令（⌘K）</strong>
              <button className="icon-sq-btn" onClick={props.onClose} type="button">×</button>
            </div>
            {([
              ['main', '回到「主助手 · 随时问」', <IconSparkle key="m" size={14} />],
              ['new-local', '新建对话窗口', <span key="n" style={{ width: 14, textAlign: 'center', fontWeight: 600 }}>＋</span>],
              ['settings-providers', '打开模型与提供商管理', <IconSliders key="p" size={14} />],
              ['settings-capabilities', '打开能力与多渠道配置', <IconBlocks key="c" size={14} />],
              ['open-cron', '打开右侧定时任务面板', <IconClock key="t" size={14} />],
              ['toggle-theme', '切换深空 / 暖象牙主题', <span key="th" style={{ width: 14, textAlign: 'center' }}>◐</span>]
            ] as const).map(([cmd, label, icon]) => (
              <button key={cmd} className="pop-item" onClick={() => { props.onRunCommand(cmd); props.onClose() }} type="button">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  {icon}
                  <span>{label}</span>
                </span>
              </button>
            ))}
          </>
        )}

        {props.modal === 'settings' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <strong style={{ fontSize: 15 }}>模型与能力配置</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                  直连本地 config.yaml · 当前开发版默认隔离生产环境
                </div>
              </div>
              <button className="icon-sq-btn" onClick={props.onClose} type="button">×</button>
            </div>

            <div className="provider-tabs" role="tablist">
              {([
                ['providers', `模型与提供商 (${props.customEndpoints.length})`],
                ['capabilities', '能力与多渠道'],
                ['advanced', '双端与网关']
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  className={`provider-tab ${tab === id ? 'active' : ''}`}
                  onClick={() => setTab(id)}
                  type="button"
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="control-center-body">
              {tab === 'providers' && (
                <>
                  <div className="panel-card" style={{ gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13 }}>已配置的模型提供商 ({props.customEndpoints.length})</strong>
                      <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => void props.onLoadControlCenterData()} type="button">
                        刷新
                      </button>
                    </div>
                    {props.customEndpoints.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--text-tertiary)', padding: '6px 0' }}>
                        当前未读取到提供商，可点「刷新」或在下方新增并写入 config.yaml
                      </div>
                    ) : (
                      props.customEndpoints.map(ep => {
                        const isDefault = Boolean(ep.is_default || ep.is_current)
                        const isConfirming = confirmDeleteEpId === ep.id
                        return (
                          <div key={ep.id} className="kv-row" style={{ padding: '9px 11px', borderRadius: 11, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)', alignItems: 'flex-start' }}>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 600 }}>{ep.name}</span>
                                {isDefault && <span className="model-tag-pill window">默认</span>}
                                {ep.models && ep.models.length > 0 && (
                                  <span className="model-tag-pill">{ep.models.length} 个模型</span>
                                )}
                              </div>
                              <div style={{ fontSize: 11, color: 'var(--text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 2 }}>
                                {ep.base_url} · 主模型 {ep.model || '未指定'}
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                              {!isDefault && (
                                <button
                                  className="btn-secondary"
                                  style={{ padding: '4px 8px', fontSize: 11 }}
                                  onClick={() => void props.onActivateCustomEndpoint(ep.id)}
                                  type="button"
                                >
                                  设为默认
                                </button>
                              )}
                              <button
                                className="btn-secondary"
                                style={{ padding: '4px 8px', fontSize: 11 }}
                                onClick={() => startEditEndpoint(ep)}
                                type="button"
                              >
                                编辑
                              </button>
                              {isConfirming ? (
                                <>
                                  <button
                                    className="btn-approve"
                                    style={{ padding: '4px 8px', fontSize: 11 }}
                                    onClick={() => {
                                      setConfirmDeleteEpId(null)
                                      void props.onDeleteCustomEndpoint(ep.id)
                                    }}
                                    type="button"
                                  >
                                    确认删除
                                  </button>
                                  <button
                                    className="btn-secondary"
                                    style={{ padding: '4px 7px', fontSize: 11 }}
                                    onClick={() => setConfirmDeleteEpId(null)}
                                    type="button"
                                  >
                                    取消
                                  </button>
                                </>
                              ) : (
                                <button
                                  className="btn-secondary"
                                  style={{ padding: '4px 8px', fontSize: 11, color: '#ff6961' }}
                                  onClick={() => setConfirmDeleteEpId(ep.id)}
                                  type="button"
                                >
                                  删除
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>

                  <div className="panel-card" style={{ gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13 }}>
                        {editingEpId ? `编辑提供商 · ${editingEpId}` : '新增模型提供商（写入 config.yaml）'}
                      </strong>
                      {editingEpId && (
                        <button className="btn-secondary" style={{ padding: '3px 8px', fontSize: 11 }} onClick={resetEndpointForm} type="button">
                          取消编辑
                        </button>
                      )}
                    </div>
                    <div className="form-grid-2">
                      <input className="field-input" value={epName} onChange={e => setEpName(e.target.value)} placeholder="提供商名称（如 zx-gpt / my-relay）" />
                      <select className="field-input" value={epApiMode} onChange={e => setEpApiMode(e.target.value as typeof epApiMode)}>
                        <option value="">API 协议：自动识别</option>
                        <option value="chat_completions">OpenAI Chat Completions</option>
                        <option value="codex_responses">OpenAI Responses</option>
                        <option value="anthropic_messages">Anthropic Messages</option>
                      </select>
                    </div>
                    <input className="field-input" value={epBaseUrl} onChange={e => setEpBaseUrl(e.target.value)} placeholder="Base URL（例如 https://api.example.com/v1）" />
                    <div className="form-grid-2">
                      <input className="field-input" value={epModel} onChange={e => setEpModel(e.target.value)} placeholder="默认模型名（点下方列表「设默认」自动填入）" />
                      <input className="field-input" type="password" value={epApiKey} onChange={e => setEpApiKey(e.target.value)} placeholder="API Key（留空则不覆盖已有 Key）" />
                    </div>

                    <div className="model-check-box">
                      <div className="model-check-head">
                        <span style={{ fontSize: 12, fontWeight: 600 }}>
                          快捷切换可见模型（已选 {epSelectedModels.length} / {epCandidateModels.length}）
                        </span>
                        <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                          <button
                            className="btn-secondary"
                            style={{ padding: '3px 8px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                            disabled={epScanning || !epBaseUrl.trim()}
                            onClick={() => void handleScanModels()}
                            type="button"
                          >
                            <IconSearch size={12} />
                            <span>{epScanning ? '扫描中…' : '扫描可用模型'}</span>
                          </button>
                          {epCandidateModels.length > 0 && (
                            <>
                              <button
                                className="btn-secondary"
                                style={{ padding: '3px 7px', fontSize: 11 }}
                                onClick={() => setEpSelectedModels([...epCandidateModels])}
                                type="button"
                              >
                                全选
                              </button>
                              <button
                                className="btn-secondary"
                                style={{ padding: '3px 7px', fontSize: 11 }}
                                onClick={() => setEpSelectedModels(epModel.trim() ? [epModel.trim()] : [])}
                                type="button"
                              >
                                仅留默认
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {epScanHint && (
                        <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{epScanHint}</div>
                      )}

                      {epCandidateModels.length > 5 && (
                        <input
                          className="field-input"
                          style={{ padding: '5px 9px', fontSize: 11.5 }}
                          value={epModelFilter}
                          onChange={e => setEpModelFilter(e.target.value)}
                          placeholder="筛选扫描到的模型 ID…"
                        />
                      )}

                      {epCandidateModels.length === 0 ? (
                        <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', padding: '6px 2px' }}>
                          暂无候选模型：点击上方「扫描可用模型」自动拉取，或在下方补充单个模型 ID。
                        </div>
                      ) : (
                        <div className="model-check-list">
                          {epCandidateModels
                            .filter(id => !epModelFilter.trim() || id.toLowerCase().includes(epModelFilter.trim().toLowerCase()))
                            .map(id => {
                              const checked = epSelectedModels.includes(id)
                              const isMain = epModel.trim() === id
                              return (
                                <div key={id} className={`model-check-row ${checked ? 'checked' : ''}`}>
                                  <label className="model-check-label">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() => toggleCheckedModel(id)}
                                    />
                                    <span className="model-check-id" title={id}>{id}</span>
                                  </label>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                                    {isMain ? (
                                      <span className="model-tag-pill window">默认</span>
                                    ) : (
                                      <button
                                        className="btn-secondary"
                                        style={{ padding: '2px 6px', fontSize: 10.5 }}
                                        onClick={() => {
                                          setEpModel(id)
                                          if (!checked) setEpSelectedModels(prev => [...prev, id])
                                        }}
                                        type="button"
                                      >
                                        设默认
                                      </button>
                                    )}
                                    <button
                                      className="project-act-btn danger"
                                      title={`移除 ${id}（不出现在快速选择中）`}
                                      onClick={() => removeModelFromList(id)}
                                      type="button"
                                    >
                                      ×
                                    </button>
                                  </div>
                                </div>
                              )
                            })}
                        </div>
                      )}

                      <div className="folder-picker-row">
                        <input
                          className="field-input"
                          style={{ flex: 1, padding: '5px 9px', fontSize: 11.5 }}
                          value={epNewModelInput}
                          onChange={e => setEpNewModelInput(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              addSingleModelId()
                            }
                          }}
                          placeholder="补充单个未扫描到的模型 ID（回车加入并勾选）"
                        />
                        <button
                          className="btn-secondary"
                          style={{ padding: '5px 9px', fontSize: 11.5, flexShrink: 0 }}
                          disabled={!epNewModelInput.trim()}
                          onClick={addSingleModelId}
                          type="button"
                        >
                          ＋ 加入
                        </button>
                      </div>
                    </div>

                    <div className="perm-row">
                      <span style={{ fontSize: 12.5 }}>设为默认提供商</span>
                      <button className={`switch ${epMakeDefault ? 'on' : ''}`} onClick={() => setEpMakeDefault(v => !v)} type="button" />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button className="btn-primary" disabled={epSaving || !epName.trim() || !epBaseUrl.trim() || (!epModel.trim() && epSelectedModels.length === 0)} onClick={() => void handleSaveEndpoint()} type="button">
                        {epSaving ? '写入中…' : editingEpId ? '保存修改' : '保存到网关'}
                      </button>
                    </div>
                  </div>
                </>
              )}

              {tab === 'capabilities' && (
                <>
                  <div className="panel-card" style={{ gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13 }}>生态联动与本机网关状态</strong>
                      <button
                        className="btn-secondary"
                        style={{ padding: '3px 9px', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        onClick={() => void props.onLoadControlCenterData()}
                        type="button"
                      >
                        <IconRefresh size={12} />
                        <span>刷新状态</span>
                      </button>
                    </div>
                    <div className="eco-stat-grid">
                      <div className="eco-stat-card">
                        <div className="eco-stat-label">本机网关</div>
                        <div className="eco-stat-val">
                          <span className={`dot ${props.gatewayConfig.running ? 'dot-green' : 'dot-amber'}`} />
                          <span>{props.gatewayConfig.running ? `v${props.gatewayStatus.version || '运行中'}` : '未连接'}</span>
                        </div>
                      </div>
                      <div className="eco-stat-card">
                        <div className="eco-stat-label">消息渠道</div>
                        <div className="eco-stat-val">
                          {props.messagingPlatforms.filter(p => p.state === 'connected').length} / {props.messagingPlatforms.filter(p => p.configured).length} 已连
                        </div>
                      </div>
                      <div className="eco-stat-card">
                        <div className="eco-stat-label">本机 MCP</div>
                        <div className="eco-stat-val">
                          {props.mcpServers.filter(m => m.enabled).length} / {props.mcpServers.length} 启用
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="panel-card" style={{ gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13 }}>真实消息渠道（飞书 / 多平台，直连网关）</strong>
                      <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>同步读取网关平台状态</span>
                    </div>
                    {props.messagingPlatforms.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--text-tertiary)', padding: '6px 0' }}>
                        未读取到平台列表，请确认本机网关在线后点上方「刷新状态」。
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
                        {[...props.messagingPlatforms]
                          .sort((a, b) => {
                            const score = (p: MessagingPlatformInfo) =>
                              (p.id.toLowerCase().includes('feishu') || p.id.toLowerCase().includes('lark') ? 100 : 0) +
                              (p.state === 'connected' ? 40 : 0) +
                              (p.configured ? 20 : 0) +
                              (p.enabled ? 10 : 0)
                            return score(b) - score(a)
                          })
                          .slice(0, 12)
                          .map(plat => {
                            const connected = plat.state === 'connected'
                            const busy = testingId === `plat:${plat.id}`
                            return (
                              <div key={plat.id} className="kv-row" style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                                <div style={{ minWidth: 0, flex: 1 }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                    <span className={`dot ${connected ? 'dot-green' : plat.configured ? 'dot-amber' : 'dot-muted'}`} />
                                    <span style={{ fontWeight: 600, fontSize: 12.5 }}>{plat.label}</span>
                                    <span className="model-tag-pill">
                                      {connected ? '已连接' : plat.configured ? '已配置' : '未配置'}
                                    </span>
                                  </div>
                                  {plat.detail && (
                                    <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                      {plat.detail}
                                    </div>
                                  )}
                                </div>
                                <button
                                  className="btn-secondary"
                                  style={{ padding: '3px 9px', fontSize: 11 }}
                                  disabled={busy}
                                  onClick={() => {
                                    setTestingId(`plat:${plat.id}`)
                                    void props.onTestMessagingPlatform(plat.id).finally(() => setTestingId(null))
                                  }}
                                  type="button"
                                >
                                  {busy ? '检测中…' : '测试连通'}
                                </button>
                              </div>
                            )
                          })}
                      </div>
                    )}
                  </div>

                  <div className="panel-card" style={{ gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <IconPlug size={14} />
                        <span>本机 MCP 工具服务 ({props.mcpServers.length})</span>
                      </strong>
                      <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>扩展桌面本地能力</span>
                    </div>
                    {props.mcpServers.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--text-tertiary)', padding: '6px 0' }}>
                        当前 `config.yaml` 尚未配置 MCP 服务；接入后可在此直接启停与连通测试。
                      </div>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {props.mcpServers.map(srv => {
                          const busy = testingId === `mcp:${srv.name}`
                          return (
                            <div key={srv.name} className="kv-row" style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                  <span style={{ fontWeight: 600, fontSize: 12.5 }}>{srv.name}</span>
                                  {srv.transport && <span className="model-tag-pill">{srv.transport}</span>}
                                </div>
                                <div style={{ fontSize: 11, color: 'var(--text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 2 }}>
                                  {srv.url || srv.command || srv.source || '已注册 MCP 服务'}
                                </div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                                <button
                                  className="btn-secondary"
                                  style={{ padding: '3px 8px', fontSize: 11 }}
                                  disabled={busy}
                                  onClick={() => {
                                    setTestingId(`mcp:${srv.name}`)
                                    void props.onTestMcpServer(srv.name).finally(() => setTestingId(null))
                                  }}
                                  type="button"
                                >
                                  {busy ? '测试中…' : '测试'}
                                </button>
                                <button
                                  className={`switch ${srv.enabled ? 'on' : ''}`}
                                  onClick={() => void props.onToggleMcpServer(srv.name, !srv.enabled)}
                                  type="button"
                                  aria-label={`切换 MCP ${srv.name}`}
                                />
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>

                  <div className="panel-card" style={{ gap: 8 }}>
                    <button
                      className="tool-trace-toggle"
                      style={{ fontWeight: 600, color: 'var(--text-primary)' }}
                      onClick={() => setShowBuiltinMedia(v => !v)}
                      type="button"
                    >
                      <span>网关内置搜索与多模态参数（config.yaml）</span>
                      <span className="tool-trace-caret">{showBuiltinMedia ? '▴' : '▾'}</span>
                    </button>
                    {showBuiltinMedia && (
                      <>
                        <div className="cap-section">
                          <div className="cap-label">联网搜索后端（web.backend）</div>
                          <input
                            className="field-input"
                            list="web-backend-presets"
                            value={webBackend}
                            onChange={e => setWebBackend(e.target.value)}
                            placeholder="留空自动兜底，或填写 ddgs / tavily / searxng…"
                          />
                          <datalist id="web-backend-presets">
                            <option value="ddgs" />
                            <option value="brave_free" />
                            <option value="tavily" />
                            <option value="firecrawl" />
                            <option value="exa" />
                            <option value="searxng" />
                          </datalist>
                          <div className="perm-row" style={{ marginTop: 4 }}>
                            <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>无 Key 自动兜底检索</span>
                            <button className={`switch ${webKeylessRescue ? 'on' : ''}`} onClick={() => setWebKeylessRescue(v => !v)} type="button" />
                          </div>
                        </div>
                        <div className="form-grid-2">
                          <div className="cap-section">
                            <div className="cap-label">图像生成</div>
                            <input className="field-input" value={imageModel} onChange={e => setImageModel(e.target.value)} placeholder="如 fal / openai / gemini-image" />
                          </div>
                          <div className="cap-section">
                            <div className="cap-label">视频生成</div>
                            <input className="field-input" value={videoProvider} onChange={e => setVideoProvider(e.target.value)} placeholder="如 veo / kling / sora" />
                          </div>
                        </div>
                        <div className="cap-section">
                          <div className="cap-label">语音合成（TTS）</div>
                          <div className="form-grid-2">
                            <input className="field-input" value={ttsProvider} onChange={e => setTtsProvider(e.target.value)} placeholder="edge / openai / cosyvoice" />
                            <input className="field-input" value={ttsVoice} onChange={e => setTtsVoice(e.target.value)} placeholder="默认音色（如 zh-CN-XiaoxiaoNeural）" />
                          </div>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button
                            className="btn-primary"
                            disabled={capSaving}
                            onClick={() => {
                              setCapSaving(true)
                              void props
                                .onSaveCapabilities({
                                  webBackend,
                                  webKeylessRescue,
                                  imageModel,
                                  ttsProvider,
                                  ttsVoice,
                                  videoProvider,
                                  extraChannels
                                })
                                .finally(() => setCapSaving(false))
                            }}
                            type="button"
                          >
                            {capSaving ? '保存中…' : '保存网关参数'}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </>
              )}

              {tab === 'advanced' && (
                <>
                  <div className="panel-card" style={{ gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13 }}>双端运行模式与云端 Hub</strong>
                      <span className="skill-cat-pill">
                        {props.cloudEnvMode === 'local_only' ? '开发隔离' : props.cloudEnvMode === 'sandbox' ? '测试沙盒' : '生产环境'}
                      </span>
                    </div>
                    <div className="env-mode-grid">
                      {([
                        ['local_only', '开发隔离', '仅连本机网关，绝不触碰生产云端', <IconMonitor key="l" size={14} />],
                        ['sandbox', '测试沙盒', '接入独立沙盒 Hub 联调跨端能力', <IconCloud key="s" size={14} />],
                        ['production', '生产环境', '正式接入线上 Hub 与飞书/手机同步', <IconPlug key="p" size={14} />]
                      ] as const).map(([modeId, title, desc, icon]) => (
                        <button
                          key={modeId}
                          className={`env-mode-card ${props.cloudEnvMode === modeId ? 'active' : ''}`}
                          onClick={() => props.onSelectCloudEnvMode(modeId)}
                          type="button"
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12.5 }}>
                            {icon}
                            <span>{title}</span>
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-tertiary)', lineHeight: 1.4 }}>{desc}</div>
                        </button>
                      ))}
                    </div>

                    <div className="perm-row" style={{ paddingTop: 2 }}>
                      <div>
                        <div style={{ fontWeight: 500, fontSize: 12.5 }}>本地需求自动切回本机</div>
                        <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>云端模式下识别到磁盘路径、本地文件、进程或端口查询时自动走本机网关</div>
                      </div>
                      <button className={`switch ${props.autoLocalRoute ? 'on' : ''}`} onClick={props.onToggleAutoLocalRoute} type="button" />
                    </div>
                    <div className="perm-row">
                      <div>
                        <div style={{ fontWeight: 500, fontSize: 12.5 }}>允许云端调度本机（Local Bridge）</div>
                        <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>电脑在线时作为本机执行节点，允许飞书 / Android 远程下发本机任务</div>
                      </div>
                      <button className={`switch ${props.localBridgeEnabled ? 'on' : ''}`} onClick={props.onToggleLocalBridge} type="button" />
                    </div>
                    <div className="perm-row">
                      <div>
                        <div style={{ fontWeight: 500, fontSize: 12.5 }}>项目动态临时缓存时效（自动归档）</div>
                        <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>本地项目实质任务完成后自动提炼一句动态上传云端，超期自动清理</div>
                      </div>
                      <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                        {ACTIVITY_TTL_OPTIONS.map(opt => (
                          <button
                            key={opt.hours}
                            className={`provider-tab ${props.activityTtlHours === opt.hours ? 'active' : ''}`}
                            onClick={() => props.onSetActivityTtlHours(opt.hours)}
                            type="button"
                          >
                            {opt.hours === 0 ? '关闭' : opt.hours === 168 ? '7天' : `${opt.hours}h`}
                          </button>
                        ))}
                      </div>
                    </div>

                    {props.cloudEnvMode !== 'local_only' && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 6, borderTop: '1px solid var(--border-subtle)' }}>
                        <div className="form-grid-2">
                          <div className="cap-section">
                            <div className="cap-label">{props.cloudEnvMode === 'sandbox' ? '沙盒 Hub 地址' : '生产 Hub 地址'}</div>
                            <input
                              className="field-input"
                              value={hubUrl}
                              onChange={e => setHubUrl(e.target.value)}
                              placeholder={props.cloudEnvMode === 'production' ? 'https://hermes.zeroxcore.tech' : 'http://127.0.0.1:8800'}
                            />
                          </div>
                          <div className="cap-section">
                            <div className="cap-label">{props.cloudEnvMode === 'sandbox' ? '沙盒命名空间' : '桌面节点名称'}</div>
                            {props.cloudEnvMode === 'sandbox' ? (
                              <input className="field-input" value={hubNamespace} onChange={e => setHubNamespace(e.target.value)} placeholder="dev-test" />
                            ) : (
                              <input className="field-input" value={hubDevice} onChange={e => setHubDevice(e.target.value)} placeholder="桌面端" />
                            )}
                          </div>
                        </div>
                        <div className="cap-section">
                          <div className="cap-label">访问令牌（Token，留空保持不变）</div>
                          <input
                            className="field-input"
                            type="password"
                            value={hubToken}
                            onChange={e => setHubToken(e.target.value)}
                            placeholder={props.hubConfig.hasToken ? '已配置 Token（留空保持不变）' : '粘贴 Hub Bearer Token'}
                          />
                        </div>
                        {hubTestResult && (
                          <div
                            style={{
                              padding: '7px 10px',
                              borderRadius: 9,
                              fontSize: 11.5,
                              background: hubTestResult.authenticated ? 'rgba(50, 215, 75, 0.10)' : 'rgba(255, 159, 10, 0.12)',
                              border: `1px solid ${hubTestResult.authenticated ? 'rgba(50, 215, 75, 0.32)' : 'rgba(255, 159, 10, 0.35)'}`,
                              color: 'var(--text-primary)'
                            }}
                          >
                            {hubTestResult.authenticated ? (
                              <>
                                连通成功 · 渠道 <strong>{hubTestResult.channel ?? 'desktop'}</strong>
                                {hubTestResult.role ? ` (${hubTestResult.role})` : ''} · 主助手租约：
                                {hubTestResult.leaseHeld
                                  ? hubTestResult.leaseHeldByMe
                                    ? '本机已持有'
                                    : `由 ${hubTestResult.leaseHolder ?? '其他端'} 持有`
                                  : '空闲可写'}
                              </>
                            ) : (
                              <>{hubTestResult.error ?? '探测未通过'}</>
                            )}
                          </div>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                          <button
                            className="btn-secondary"
                            disabled={hubTesting || !hubUrl.trim()}
                            onClick={() => {
                              setHubTesting(true)
                              setHubTestResult(null)
                              void props
                                .onTestHubConnection({
                                  baseUrl: hubUrl,
                                  token: hubToken.trim() || undefined
                                })
                                .then(setHubTestResult)
                                .finally(() => setHubTesting(false))
                            }}
                            type="button"
                          >
                            {hubTesting ? '探测中…' : '测试连接'}
                          </button>
                          <button
                            className="btn-primary"
                            disabled={hubSaving}
                            onClick={() => {
                              setHubSaving(true)
                              if (props.cloudEnvMode === 'sandbox') {
                                props.onSaveSandboxHub(hubUrl, hubNamespace)
                              }
                              void props
                                .onSaveHubConnection({
                                  baseUrl: hubUrl,
                                  token: hubToken.trim() || undefined,
                                  deviceName: hubDevice
                                })
                                .finally(() => {
                                  setHubToken('')
                                  setHubSaving(false)
                                })
                            }}
                            type="button"
                          >
                            {hubSaving ? '保存中…' : '保存云端连接'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="panel-card" style={{ gap: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13 }}>本机 Hermes 网关路径</strong>
                      <span style={{ fontSize: 11.5, color: props.gatewayConfig.running ? 'var(--accent-green)' : 'var(--text-tertiary)' }}>
                        {props.gatewayConfig.running ? `在线 (${props.gatewayConfig.apiOrigin ?? 'ready'})` : '未连接'}
                      </span>
                    </div>
                    <div className="cap-section">
                      <div className="cap-label">数据目录（HERMES_HOME）— 存放 config.yaml、记忆、技能与会话记录</div>
                      <input className="field-input" value={gwHome} onChange={e => setGwHome(e.target.value)} placeholder="例如 F:\hermes" />
                    </div>
                    <div className="cap-section">
                      <div className="cap-label">网关程序入口 — 客户端启动和重连本机网关时调用的可执行文件</div>
                      <input className="field-input" value={gwLauncher} onChange={e => setGwLauncher(e.target.value)} placeholder="例如 F:\hermes\bin\hermes.exe" />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                      <button
                        className="btn-secondary"
                        disabled={gwSaving}
                        onClick={() => {
                          setGwSaving(true)
                          void props.onReconnectGateway().finally(() => setGwSaving(false))
                        }}
                        type="button"
                      >
                        重新连接
                      </button>
                      <button
                        className="btn-primary"
                        disabled={gwSaving}
                        onClick={() => {
                          setGwSaving(true)
                          void props.onSaveGatewayConfig(gwHome, gwLauncher).finally(() => setGwSaving(false))
                        }}
                        type="button"
                      >
                        {gwSaving ? '应用中…' : '保存路径'}
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

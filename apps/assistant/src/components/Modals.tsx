import { useEffect, useState } from 'react'

import type {
  CustomEndpointPayload,
  CustomEndpointRecord,
  LocalMemoryEntry,
  NativeSkillItem
} from '../services/hermes-harness'
import type {
  MemoryItem,
  PersonaConfig,
  ProjectItem
} from '../types/assistant'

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
  projectCloudMemoryEnabled: boolean
  onToggleProjectCloudMemory: () => void
  gatewayConfig: {
    hermesHome: string
    launcherPath: string
    apiOrigin: string | null
    running: boolean
  }
  customEndpoints: CustomEndpointRecord[]
  rawGatewayConfig: Record<string, unknown>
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
  const [memoryScope, setMemoryScope] = useState<'global' | 'project'>('global')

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

  // Custom Provider form state
  const [editingEpId, setEditingEpId] = useState<string | undefined>(undefined)
  const [epName, setEpName] = useState('')
  const [epBaseUrl, setEpBaseUrl] = useState('')
  const [epModel, setEpModel] = useState('')
  const [epModelsText, setEpModelsText] = useState('')
  const [epApiKey, setEpApiKey] = useState('')
  const [epApiMode, setEpApiMode] = useState<'' | 'chat_completions' | 'codex_responses' | 'anthropic_messages'>('')
  const [epManualOnly, setEpManualOnly] = useState(false)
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
  const [newChName, setNewChName] = useState('')
  const [newChKind, setNewChKind] = useState('多模态 / 扩展渠道')
  const [newChEndpoint, setNewChEndpoint] = useState('')
  const [newChModel, setNewChModel] = useState('')
  const [capSaving, setCapSaving] = useState(false)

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
    setEpModelsText('')
    setEpApiKey('')
    setEpApiMode('')
    setEpManualOnly(false)
    setEpMakeDefault(false)
  }

  const startEditEndpoint = (ep: CustomEndpointRecord) => {
    setEditingEpId(ep.id)
    setEpName(ep.name)
    setEpBaseUrl(ep.base_url)
    setEpModel(ep.model)
    setEpModelsText((ep.models ?? []).join(', '))
    setEpApiKey('')
    setEpApiMode((ep.api_mode as typeof epApiMode) || '')
    setEpManualOnly(ep.discover_models === false)
    setEpMakeDefault(Boolean(ep.is_default || ep.is_current))
  }

  const handleSaveEndpoint = async () => {
    if (!epName.trim() || !epBaseUrl.trim() || !epModel.trim()) return
    setEpSaving(true)
    try {
      const modelsList = epModelsText
        .split(/[\n,]/)
        .map(s => s.trim())
        .filter(Boolean)
      await props.onSaveCustomEndpoint({
        id: editingEpId,
        name: epName.trim(),
        base_url: epBaseUrl.trim(),
        model: epModel.trim(),
        api_key: epApiKey.trim() || undefined,
        api_mode: epApiMode,
        discover_models: !epManualOnly,
        models: modelsList.length > 0 ? modelsList : [epModel.trim()],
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

  const handleAddExtraChannel = () => {
    if (!newChName.trim()) return
    setExtraChannels(prev => [
      ...prev,
      {
        id: `ch_${Date.now()}`,
        name: newChName.trim(),
        kind: newChKind.trim() || '扩展渠道',
        endpoint: newChEndpoint.trim(),
        model: newChModel.trim()
      }
    ])
    setNewChName('')
    setNewChEndpoint('')
    setNewChModel('')
  }

  return (
    <div className="modal-backdrop" onClick={props.onClose}>
      <div
        className={`modal-card ${props.modal === 'settings' || props.modal === 'skill' ? 'control-center-modal' : ''}`}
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
                style={{ flexShrink: 0, whiteSpace: 'nowrap' }}
                disabled={pickingFolder}
                onClick={() => void handlePickFolder()}
                type="button"
              >
                {pickingFolder ? '打开中…' : '📁 选择文件夹'}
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>记忆管理（L1 全局 / L2 项目隔离）</strong>
              <button className="icon-sq-btn" onClick={props.onClose} type="button">×</button>
            </div>
            <div className="model-scope-seg" style={{ width: 'fit-content' }}>
              <button
                className={`model-scope-btn ${memoryScope === 'global' ? 'active' : ''}`}
                onClick={() => setMemoryScope('global')}
                type="button"
              >
                L1 全局个人记忆
              </button>
              <button
                className={`model-scope-btn ${memoryScope === 'project' ? 'active' : ''}`}
                onClick={() => setMemoryScope('project')}
                type="button"
              >
                L2 当前项目记忆{props.activeSessionTitle ? ` · ${props.activeSessionTitle.slice(0, 8)}` : ''}
              </button>
            </div>
            {memoryScope === 'project' && (
              <div className="perm-row" style={{ padding: '6px 10px', borderRadius: 10, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                <div>
                  <div style={{ fontWeight: 500, fontSize: 12.5 }}>当前项目调用全局记忆</div>
                  <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                    关闭后本项目仅读取自身项目记忆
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
            <div style={{ display: 'flex', gap: 6 }}>
              <input
                className="field-input"
                value={newMemoryNote}
                onChange={e => setNewMemoryNote(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && newMemoryNote.trim()) {
                    void props.onAppendLocalMemory(memoryScope, newMemoryNote.trim())
                    setNewMemoryNote('')
                  }
                }}
                placeholder={memoryScope === 'global' ? '记录一条长期个人记忆（写入 memories/MEMORY.md）…' : '记录一条仅当前项目可见的记忆…'}
              />
              <button
                className="btn-primary"
                style={{ flexShrink: 0 }}
                disabled={!newMemoryNote.trim()}
                onClick={() => {
                  void props.onAppendLocalMemory(memoryScope, newMemoryNote.trim())
                  setNewMemoryNote('')
                }}
                type="button"
              >
                写入
              </button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 320, overflowY: 'auto' }}>
              {props.localMemories.filter(m => m.scope === memoryScope).length > 0 ? (
                props.localMemories
                  .filter(m => m.scope === memoryScope)
                  .map(m => (
                    <div key={m.id} style={{ padding: '10px 12px', borderRadius: 12, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 4 }}>
                        <span>{m.title}</span>
                        {memoryScope === 'project' && (
                          <button
                            className="btn-secondary"
                            style={{ padding: '2px 8px', fontSize: 10.5 }}
                            onClick={() => void props.onAppendLocalMemory('global', `[来自项目 ${props.activeSessionTitle ?? ''}] ${m.content.slice(0, 240)}`)}
                            type="button"
                          >
                            提升到 L1 全局
                          </button>
                        )}
                      </div>
                      <pre style={{ margin: 0, fontSize: 12.5, whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>{m.content}</pre>
                    </div>
                  ))
              ) : memoryScope === 'global' ? (
                props.memories.map(m => (
                  <div key={m.id} style={{ padding: '10px 12px', borderRadius: 12, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-tertiary)', marginBottom: 4 }}>
                      <span>[{m.source} · {m.time}]</span>
                      <button onClick={() => props.onArchiveMemory(m.id)} type="button">归档</button>
                    </div>
                    <div style={{ fontSize: 13 }}>{m.text}</div>
                  </div>
                ))
              ) : (
                <div style={{ padding: 14, borderRadius: 12, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  当前项目还没有独立记忆，上方输入内容即可写入专属项目记忆文件（与 L1 全局记忆完全隔离）。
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
              ['main', '✦ 回到「主助手 · 随时问」'],
              ['new-local', '＋ 新建对话窗口'],
              ['settings-providers', '⚙ 打开模型与提供商管理'],
              ['settings-capabilities', '🧩 打开能力与多渠道配置'],
              ['open-cron', '⏰ 打开右侧定时任务面板'],
              ['toggle-theme', '◐ 切换深空 / 暖象牙主题']
            ] as const).map(([cmd, label]) => (
              <button key={cmd} className="pop-item" onClick={() => { props.onRunCommand(cmd); props.onClose() }} type="button">
                <span>{label}</span>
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
                ['advanced', '本地目录']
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
                      <input className="field-input" value={epModel} onChange={e => setEpModel(e.target.value)} placeholder="默认模型名（例如 gpt-6-luna）" />
                      <input className="field-input" type="password" value={epApiKey} onChange={e => setEpApiKey(e.target.value)} placeholder="API Key（留空则不覆盖已有 Key）" />
                    </div>
                    <input className="field-input" value={epModelsText} onChange={e => setEpModelsText(e.target.value)} placeholder="白名单模型 ID（英文逗号分隔，留空自动拉取）" />
                    <div className="perm-row">
                      <span style={{ fontSize: 12.5 }}>仅使用上方白名单模型 ID（关闭全量自动发现）</span>
                      <button className={`switch ${epManualOnly ? 'on' : ''}`} onClick={() => setEpManualOnly(v => !v)} type="button" />
                    </div>
                    <div className="perm-row">
                      <span style={{ fontSize: 12.5 }}>保存后同时设为全局默认路由</span>
                      <button className={`switch ${epMakeDefault ? 'on' : ''}`} onClick={() => setEpMakeDefault(v => !v)} type="button" />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button className="btn-primary" disabled={epSaving || !epName.trim() || !epBaseUrl.trim() || !epModel.trim()} onClick={() => void handleSaveEndpoint()} type="button">
                        {epSaving ? '写入中…' : editingEpId ? '保存修改' : '保存到网关'}
                      </button>
                    </div>
                  </div>
                </>
              )}

              {tab === 'capabilities' && (
                <>
                  <div className="panel-card" style={{ gap: 10 }}>
                    <strong style={{ fontSize: 13 }}>内置多模态与搜索能力（支持自由填写任意平台）</strong>
                    <div className="cap-section">
                      <div className="cap-label">网络搜索后端（web.backend，可任选预设或自填）</div>
                      <input
                        className="field-input"
                        list="web-backend-presets"
                        value={webBackend}
                        onChange={e => setWebBackend(e.target.value)}
                        placeholder="留空自动免费兜底，或填写 ddgs / tavily / searxng / 自建名称…"
                      />
                      <datalist id="web-backend-presets">
                        <option value="ddgs" />
                        <option value="brave_free" />
                        <option value="tavily" />
                        <option value="firecrawl" />
                        <option value="exa" />
                        <option value="searxng" />
                        <option value="openai_native" />
                      </datalist>
                      <div className="perm-row" style={{ marginTop: 4 }}>
                        <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>失败时启用无 Key 兜底环（web.keyless_rescue）</span>
                        <button className={`switch ${webKeylessRescue ? 'on' : ''}`} onClick={() => setWebKeylessRescue(v => !v)} type="button" />
                      </div>
                    </div>

                    <div className="cap-section">
                      <div className="cap-label">图像生成（image_generation）</div>
                      <input className="field-input" value={imageModel} onChange={e => setImageModel(e.target.value)} placeholder="任意平台或模型 ID（如 fal / openai / gemini-image / 自建中转）" />
                    </div>

                    <div className="cap-section">
                      <div className="cap-label">音频输出（TTS，可自填任意平台与音色）</div>
                      <div className="form-grid-2">
                        <input
                          className="field-input"
                          list="tts-provider-presets"
                          value={ttsProvider}
                          onChange={e => setTtsProvider(e.target.value)}
                          placeholder="edge / openai / elevenlabs / cosyvoice / 自填…"
                        />
                        <datalist id="tts-provider-presets">
                          <option value="edge" />
                          <option value="openai" />
                          <option value="elevenlabs" />
                          <option value="fish-audio" />
                          <option value="cosyvoice" />
                          <option value="none" />
                        </datalist>
                        <input className="field-input" value={ttsVoice} onChange={e => setTtsVoice(e.target.value)} placeholder="默认音色（如 zh-CN-XiaoxiaoNeural）" />
                      </div>
                    </div>

                    <div className="cap-section">
                      <div className="cap-label">视频生成（video_generation）</div>
                      <input className="field-input" value={videoProvider} onChange={e => setVideoProvider(e.target.value)} placeholder="任意视频平台（如 veo / kling / sora / runway / 自建）" />
                    </div>
                  </div>

                  <div className="panel-card" style={{ gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>自定义平台 / 多渠道能力扩展 ({extraChannels.length})</strong>
                    <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                      不局限于内置类别：可登记任意第三方平台、Webhook、多模态中转或外部通道
                    </div>
                    {extraChannels.map(ch => (
                      <div key={ch.id} className="kv-row" style={{ padding: '7px 10px', borderRadius: 10, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontWeight: 600, fontSize: 12.5 }}>{ch.name}</span>
                            <span className="model-tag-pill">{ch.kind}</span>
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {[ch.endpoint, ch.model].filter(Boolean).join(' · ') || '已登记'}
                          </div>
                        </div>
                        <button
                          className="btn-secondary"
                          style={{ padding: '3px 8px', fontSize: 11, color: '#ff6961' }}
                          onClick={() => setExtraChannels(prev => prev.filter(x => x.id !== ch.id))}
                          type="button"
                        >
                          删除
                        </button>
                      </div>
                    ))}
                    <div className="form-grid-2">
                      <input className="field-input" value={newChName} onChange={e => setNewChName(e.target.value)} placeholder="平台/渠道名（如 飞书机器人 / 可灵生视频）" />
                      <input className="field-input" value={newChKind} onChange={e => setNewChKind(e.target.value)} placeholder="类型（如 渠道 / 生图 / 搜索 / Webhook）" />
                    </div>
                    <div className="form-grid-2">
                      <input className="field-input" value={newChEndpoint} onChange={e => setNewChEndpoint(e.target.value)} placeholder="接口地址或标识（可选）" />
                      <input className="field-input" value={newChModel} onChange={e => setNewChModel(e.target.value)} placeholder="默认模型或备注（可选）" />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 2 }}>
                      <button className="btn-secondary" disabled={!newChName.trim()} onClick={handleAddExtraChannel} type="button">
                        ＋ 添加到列表
                      </button>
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
                        {capSaving ? '保存中…' : '保存全部能力配置'}
                      </button>
                    </div>
                  </div>
                </>
              )}

              {tab === 'advanced' && (
                <div className="panel-card" style={{ gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ fontSize: 13 }}>本地运行目录（开发隔离默认已启用）</strong>
                    <span style={{ fontSize: 11.5, color: props.gatewayConfig.running ? 'var(--accent-green)' : 'var(--text-tertiary)' }}>
                      {props.gatewayConfig.running ? `在线 (${props.gatewayConfig.apiOrigin ?? 'ready'})` : '未连接'}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    当前为开发版本，所有数据默认仅保存在本地目录，不会触碰生产云端环境。
                  </div>
                  <input className="field-input" value={gwHome} onChange={e => setGwHome(e.target.value)} placeholder="HERMES_HOME（例如 F:\hermes）" />
                  <input className="field-input" value={gwLauncher} onChange={e => setGwLauncher(e.target.value)} placeholder="启动器路径（例如 F:\hermes\bin\hermes.exe）" />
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
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

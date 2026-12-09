import { useEffect, useState } from 'react'

import type {
  CustomEndpointPayload,
  CustomEndpointRecord,
  LocalMemoryEntry,
  NativeCronJob,
  NativeSkillItem
} from '../services/hermes-harness'
import type {
  CloudEnvMode,
  DeviceInfo,
  HubConnectionConfig,
  LeaseSnapshot,
  MemoryItem,
  PersonaConfig,
  ProjectItem
} from '../types/assistant'

export type ActiveModal = 'persona' | 'memory' | 'command' | 'settings' | 'skill' | 'project' | null
export type ControlCenterTab = 'gateway' | 'providers' | 'capabilities' | 'cron' | 'devices'

interface ModalsProps {
  modal: ActiveModal
  initialSettingsTab: ControlCenterTab
  editingSkill: NativeSkillItem | null
  editingProject: ProjectItem | null
  activeSessionTitle: string | null
  cloudEnvMode: CloudEnvMode
  sandboxHub: { baseUrl: string; namespace: string }
  persona: PersonaConfig
  soulMd: string
  memories: MemoryItem[]
  localMemories: LocalMemoryEntry[]
  projectCloudMemoryEnabled: boolean
  onToggleProjectCloudMemory: () => void
  devices: DeviceInfo[]
  minimizeToTray: boolean
  hubConfig: HubConnectionConfig
  gatewayConfig: {
    hermesHome: string
    launcherPath: string
    apiOrigin: string | null
    running: boolean
  }
  customEndpoints: CustomEndpointRecord[]
  rawGatewayConfig: Record<string, unknown>
  cronJobs: NativeCronJob[]
  lease: LeaseSnapshot
  onClose: () => void
  onSavePersona: (next: PersonaConfig) => Promise<void>
  onSaveSoulMd: (content: string) => Promise<void>
  onAppendLocalMemory: (scope: 'global' | 'project', note: string) => Promise<void>
  onArchiveMemory: (id: string) => void
  onSaveGatewayConfig: (hermesHome: string, launcherPath: string) => Promise<void>
  onReconnectGateway: () => Promise<void>
  onChangeCloudEnvMode: (mode: CloudEnvMode) => void
  onSaveSandboxHub: (baseUrl: string, namespace: string) => void
  onSaveHubConnection: (input: { baseUrl: string; token?: string; deviceName?: string }) => Promise<void>
  onSaveProject: (input: { id?: string; name: string; path: string; cloudMemoryEnabled: boolean }) => Promise<void>
  onLoadControlCenterData: () => Promise<void>
  onSaveCustomEndpoint: (payload: CustomEndpointPayload) => Promise<void>
  onDeleteCustomEndpoint: (endpointId: string) => Promise<void>
  onSaveCapabilities: (patch: {
    webBackend: string
    webKeylessRescue: boolean
    imageModel: string
    ttsProvider: string
    ttsVoice: string
    videoProvider: string
  }) => Promise<void>
  onCreateCronJob: (name: string, schedule: string, prompt: string) => Promise<void>
  onTriggerCronJob: (jobId: string) => Promise<void>
  onToggleCronJob: (jobId: string, paused: boolean) => Promise<void>
  onToggleMinimizeToTray: () => Promise<void>
  onGetSkillContent: (name: string) => Promise<string>
  onCreateSkill: (name: string, content: string, category?: string) => Promise<void>
  onUpdateSkillContent: (name: string, content: string) => Promise<void>
  onLockSkill: (name: string, locked: boolean) => Promise<void>
  onToggleReadOnlyDemo: () => void
  onRunCommand: (cmd: 'main' | 'new' | 'new-local' | 'toggle-theme' | 'settings-providers' | 'settings-capabilities' | 'settings-cron') => void
}

export function Modals(props: ModalsProps) {
  const [tab, setTab] = useState<ControlCenterTab>(props.initialSettingsTab)
  const [memoryScope, setMemoryScope] = useState<'global' | 'project'>('global')

  const [pName, setPName] = useState(props.persona.name)
  const [soulText, setSoulText] = useState(props.soulMd)
  const [newMemoryNote, setNewMemoryNote] = useState('')
  const [cronName, setCronName] = useState('')
  const [cronSchedule, setCronSchedule] = useState('0 21 * * *')
  const [cronPrompt, setCronPrompt] = useState('')

  // Project editor state
  const [projName, setProjName] = useState('')
  const [projPath, setProjPath] = useState('')
  const [projCloudMem, setProjCloudMem] = useState(true)
  const [sbUrl, setSbUrl] = useState(props.sandboxHub.baseUrl)
  const [sbNs, setSbNs] = useState(props.sandboxHub.namespace)

  useEffect(() => {
    if (props.modal !== 'project') return
    if (props.editingProject) {
      setProjName(props.editingProject.name)
      setProjPath(props.editingProject.path)
      setProjCloudMem(props.editingProject.cloudMemoryEnabled)
    } else {
      setProjName('')
      setProjPath('F:\\hermes\\hermes-agent')
      setProjCloudMem(true)
    }
  }, [props.modal, props.editingProject])

  useEffect(() => {
    setSbUrl(props.sandboxHub.baseUrl)
    setSbNs(props.sandboxHub.namespace)
  }, [props.sandboxHub.baseUrl, props.sandboxHub.namespace])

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

  const [hubUrl, setHubUrl] = useState(props.hubConfig.baseUrl)
  const [hubToken, setHubToken] = useState('')
  const [deviceName, setDeviceName] = useState(props.hubConfig.deviceName)

  // Custom Provider form state
  const [epName, setEpName] = useState('')
  const [epBaseUrl, setEpBaseUrl] = useState('')
  const [epModel, setEpModel] = useState('')
  const [epModelsText, setEpModelsText] = useState('')
  const [epApiKey, setEpApiKey] = useState('')
  const [epApiMode, setEpApiMode] = useState<'' | 'chat_completions' | 'codex_responses' | 'anthropic_messages'>('')
  const [epManualOnly, setEpManualOnly] = useState(true)
  const [epMakeDefault, setEpMakeDefault] = useState(false)
  const [epSaving, setEpSaving] = useState(false)

  // Capabilities form state (derived from rawGatewayConfig)
  const webCfg = (props.rawGatewayConfig.web as Record<string, unknown> | undefined) ?? {}
  const ttsCfg = (props.rawGatewayConfig.tts as Record<string, unknown> | undefined) ?? {}
  const imgCfg = (props.rawGatewayConfig.image_generation as Record<string, unknown> | undefined) ?? {}
  const vidCfg = (props.rawGatewayConfig.video_generation as Record<string, unknown> | undefined) ?? {}

  const [webBackend, setWebBackend] = useState(String(webCfg.backend ?? ''))
  const [webKeylessRescue, setWebKeylessRescue] = useState(webCfg.keyless_rescue !== false)
  const [imageModel, setImageModel] = useState(String(imgCfg.model ?? imgCfg.provider ?? ''))
  const [ttsProvider, setTtsProvider] = useState(String(ttsCfg.provider ?? 'edge'))
  const [ttsVoice, setTtsVoice] = useState(String(ttsCfg.voice ?? ''))
  const [videoProvider, setVideoProvider] = useState(String(vidCfg.provider ?? ''))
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
    setWebBackend(String(w.backend ?? ''))
    setWebKeylessRescue(w.keyless_rescue !== false)
    setImageModel(String(img.model ?? img.provider ?? ''))
    setTtsProvider(String(t.provider ?? 'edge'))
    setTtsVoice(String(t.voice ?? ''))
    setVideoProvider(String(vid.provider ?? ''))
  }, [props.rawGatewayConfig])

  if (!props.modal) return null

  const handleSaveEndpoint = async () => {
    if (!epName.trim() || !epBaseUrl.trim() || !epModel.trim()) return
    setEpSaving(true)
    try {
      const modelsList = epModelsText
        .split(/[\n,]/)
        .map(s => s.trim())
        .filter(Boolean)
      await props.onSaveCustomEndpoint({
        name: epName.trim(),
        base_url: epBaseUrl.trim(),
        model: epModel.trim(),
        api_key: epApiKey.trim() || undefined,
        api_mode: epApiMode,
        discover_models: !epManualOnly,
        models: modelsList.length > 0 ? modelsList : [epModel.trim()],
        make_default: epMakeDefault
      })
      setEpName('')
      setEpBaseUrl('')
      setEpModel('')
      setEpModelsText('')
      setEpApiKey('')
      setEpMakeDefault(false)
    } finally {
      setEpSaving(false)
    }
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
            <input
              className="field-input"
              value={projName}
              onChange={e => setProjName(e.target.value)}
              placeholder="项目名称（如 hermes-agent / 个人博客）"
            />
            <input
              className="field-input"
              value={projPath}
              onChange={e => setProjPath(e.target.value)}
              placeholder="本机工作目录路径（如 F:\hermes\hermes-agent）"
            />
            <div className="perm-row" style={{ padding: '6px 10px', borderRadius: 10, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
              <div>
                <div style={{ fontWeight: 500, fontSize: 12.5 }}>允许该项目调用云端记忆</div>
                <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>关闭后该项目仅读取本机项目记忆；常规记忆仍可按全局设置同步</div>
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
                  {props.editingSkill ? `编辑技能 · ${props.editingSkill.name}` : '新建自定义 Skill（SKILL.md）'}
                </strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                  直连网关 skill_manage 写入路径，保存后自动刷新技能缓存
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
              <strong>编辑人设（直写 F:\hermes\SOUL.md）</strong>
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
            {memoryScope === 'global' ? (
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                正常记忆本地落盘后自动同步至云端 Hub（{props.hubConfig.configured ? '已连云端自动同步' : '配置 Hub 后自动同步'}）
              </div>
            ) : (
              <div className="perm-row" style={{ padding: '6px 10px', borderRadius: 10, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                <div>
                  <div style={{ fontWeight: 500, fontSize: 12.5 }}>当前项目调用云端记忆</div>
                  <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                    关闭后本项目仅读取自身项目记忆；所有正常记忆仍会自动存入云端
                  </div>
                </div>
                <button
                  className={`switch ${props.projectCloudMemoryEnabled ? 'on' : ''}`}
                  onClick={props.onToggleProjectCloudMemory}
                  type="button"
                  aria-label="切换当前项目调用云端记忆"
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
              ['new-local', '🖥 新建本地网关会话'],
              ['new', '☁ 新建云端同步会话'],
              ['settings-providers', '⚙ 打开模型与提供商管理'],
              ['settings-capabilities', '🧩 打开能力中心（搜索 / 生图 / 音视频）'],
              ['settings-cron', '⏰ 打开定时任务（Cron）与心跳'],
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
                <strong style={{ fontSize: 15 }}>Hermes 配置与能力中心</strong>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginTop: 2 }}>
                  桌面端作为网关主配置入口，所有修改直写本地网关标准配置
                </div>
              </div>
              <button className="icon-sq-btn" onClick={props.onClose} type="button">×</button>
            </div>

            <div className="provider-tabs" role="tablist">
              {([
                ['gateway', '连接与网关'],
                ['providers', '模型与提供商'],
                ['capabilities', '能力中心'],
                ['cron', `定时任务 (${props.cronJobs.length})`],
                ['devices', '设备与身份']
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
              {tab === 'gateway' && (
                <>
                  <div className="panel-card" style={{ gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13 }}>1. 本地 Hermes 网关（Harness）</strong>
                      <span style={{ fontSize: 11.5, color: props.gatewayConfig.running ? 'var(--accent-green)' : 'var(--text-tertiary)' }}>
                        {props.gatewayConfig.running ? `已连接 (${props.gatewayConfig.apiOrigin ?? 'ready'})` : '未连接'}
                      </span>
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
                        重连本地网关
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
                        {gwSaving ? '连接中…' : '保存并连接网关'}
                      </button>
                    </div>
                  </div>

                  <div className="panel-card" style={{ gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>2. 云端环境隔离（防污染生产）</strong>
                    <div className="model-scope-seg" style={{ width: 'fit-content' }}>
                      <button
                        className={`model-scope-btn ${props.cloudEnvMode === 'local_only' ? 'active' : ''}`}
                        onClick={() => props.onChangeCloudEnvMode('local_only')}
                        type="button"
                      >
                        本地仅开发
                      </button>
                      <button
                        className={`model-scope-btn ${props.cloudEnvMode === 'sandbox' ? 'active' : ''}`}
                        onClick={() => props.onChangeCloudEnvMode('sandbox')}
                        type="button"
                      >
                        云端测试沙盒
                      </button>
                      <button
                        className={`model-scope-btn ${props.cloudEnvMode === 'production' ? 'active' : ''}`}
                        onClick={() => props.onChangeCloudEnvMode('production')}
                        type="button"
                      >
                        云端生产环境
                      </button>
                    </div>
                    {props.cloudEnvMode === 'local_only' && (
                      <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                        当前已隔离生产云端：所有会话与记忆仅保存在本机 `F:\hermes`，不会向生产服务器写入任何测试数据。
                      </div>
                    )}
                    {props.cloudEnvMode === 'sandbox' && (
                      <>
                        <div className="form-grid-2">
                          <input className="field-input" value={sbUrl} onChange={e => setSbUrl(e.target.value)} placeholder="测试沙盒 Hub 地址（可选）" />
                          <input className="field-input" value={sbNs} onChange={e => setSbNs(e.target.value)} placeholder="隔离命名空间（默认 dev-test）" />
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                          <button className="btn-primary" onClick={() => props.onSaveSandboxHub(sbUrl, sbNs)} type="button">
                            保存沙盒配置
                          </button>
                        </div>
                      </>
                    )}
                    {props.cloudEnvMode === 'production' && (
                      <>
                        <input className="field-input" value={hubUrl} onChange={e => setHubUrl(e.target.value)} placeholder="生产 Hub 地址（例如 https://hub.example.com）" />
                        <input className="field-input" type="password" value={hubToken} onChange={e => setHubToken(e.target.value)} placeholder="Desktop Owner Token（仅存于原生安全层）" />
                        <input className="field-input" value={deviceName} onChange={e => setDeviceName(e.target.value)} placeholder="设备展示名（如 Windows 桌面）" />
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                          <button
                            className="btn-primary"
                            onClick={() => {
                              void props.onSaveHubConnection({ baseUrl: hubUrl, token: hubToken, deviceName })
                              setHubToken('')
                            }}
                            type="button"
                          >
                            保存生产 Hub 配置
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </>
              )}

              {tab === 'providers' && (
                <>
                  <div className="panel-card" style={{ gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13 }}>已配置的自定义提供商 ({props.customEndpoints.length})</strong>
                      <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => void props.onLoadControlCenterData()} type="button">
                        刷新
                      </button>
                    </div>
                    {props.customEndpoints.length === 0 ? (
                      <div style={{ fontSize: 12, color: 'var(--text-tertiary)', padding: '6px 0' }}>
                        当前暂无自定义端点，可在下方新增并写入网关 config.yaml
                      </div>
                    ) : (
                      props.customEndpoints.map(ep => (
                        <div key={ep.id} className="kv-row" style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600 }}>
                              {ep.name} {ep.is_default && <span className="model-tag-pill window">默认</span>}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {ep.base_url} · 主模型 {ep.model}
                            </div>
                          </div>
                          <button
                            className="btn-secondary"
                            style={{ padding: '4px 9px', fontSize: 11 }}
                            onClick={() => void props.onDeleteCustomEndpoint(ep.id)}
                            type="button"
                          >
                            删除
                          </button>
                        </div>
                      ))
                    )}
                  </div>

                  <div className="panel-card" style={{ gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>新增 / 更新模型提供商（写入网关）</strong>
                    <div className="form-grid-2">
                      <input className="field-input" value={epName} onChange={e => setEpName(e.target.value)} placeholder="提供商名称（如 my-openai）" />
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
                    <input className="field-input" value={epModelsText} onChange={e => setEpModelsText(e.target.value)} placeholder="仅导入指定模型 ID（英文逗号分隔，如 gpt-6-luna, gemini-4-hydrogen）" />
                    <div className="perm-row">
                      <span style={{ fontSize: 12.5 }}>仅导入上方指定的模型 ID（关闭全量自动拉取）</span>
                      <button className={`switch ${epManualOnly ? 'on' : ''}`} onClick={() => setEpManualOnly(v => !v)} type="button" />
                    </div>
                    <div className="perm-row">
                      <span style={{ fontSize: 12.5 }}>保存后同时设为全局默认路由</span>
                      <button className={`switch ${epMakeDefault ? 'on' : ''}`} onClick={() => setEpMakeDefault(v => !v)} type="button" />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button className="btn-primary" disabled={epSaving || !epName.trim() || !epBaseUrl.trim() || !epModel.trim()} onClick={() => void handleSaveEndpoint()} type="button">
                        {epSaving ? '写入网关中…' : '保存到网关'}
                      </button>
                    </div>
                  </div>
                </>
              )}

              {tab === 'capabilities' && (
                <div className="panel-card" style={{ gap: 10 }}>
                  <strong style={{ fontSize: 13 }}>搜索 / 生图 / 音频 / 视频能力配置（直写 config.yaml）</strong>
                  <div className="cap-section">
                    <div className="cap-label">网络搜索后端（web.backend）</div>
                    <select className="field-input" value={webBackend} onChange={e => setWebBackend(e.target.value)}>
                      <option value="">自动（内置免 Key 免费搜索与抓取）</option>
                      <option value="ddgs">DuckDuckGo（免 Key）</option>
                      <option value="brave_free">Brave Free（免 Key）</option>
                      <option value="tavily">Tavily</option>
                      <option value="firecrawl">Firecrawl</option>
                      <option value="exa">Exa</option>
                      <option value="searxng">SearXNG（自建）</option>
                      <option value="openai_native">OpenAI Native 搜索</option>
                    </select>
                    <div className="perm-row" style={{ marginTop: 6 }}>
                      <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>失败时启用无 Key 兜底环（web.keyless_rescue）</span>
                      <button className={`switch ${webKeylessRescue ? 'on' : ''}`} onClick={() => setWebKeylessRescue(v => !v)} type="button" />
                    </div>
                  </div>

                  <div className="cap-section">
                    <div className="cap-label">图像生成（image_generation）</div>
                    <input className="field-input" value={imageModel} onChange={e => setImageModel(e.target.value)} placeholder="生图模型或提供商（如 fal / openai / gemini-image）" />
                  </div>

                  <div className="cap-section">
                    <div className="cap-label">音频输出（TTS）</div>
                    <div className="form-grid-2">
                      <select className="field-input" value={ttsProvider} onChange={e => setTtsProvider(e.target.value)}>
                        <option value="edge">Edge TTS（免费）</option>
                        <option value="openai">OpenAI TTS</option>
                        <option value="elevenlabs">ElevenLabs</option>
                        <option value="none">关闭</option>
                      </select>
                      <input className="field-input" value={ttsVoice} onChange={e => setTtsVoice(e.target.value)} placeholder="默认音色（如 zh-CN-XiaoxiaoNeural）" />
                    </div>
                  </div>

                  <div className="cap-section">
                    <div className="cap-label">视频输出（video_generation，预留槽位）</div>
                    <input className="field-input" value={videoProvider} onChange={e => setVideoProvider(e.target.value)} placeholder="视频生成提供商（如 veo / kling / runway）" />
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
                            videoProvider
                          })
                          .finally(() => setCapSaving(false))
                      }}
                      type="button"
                    >
                      {capSaving ? '保存中…' : '保存能力配置'}
                    </button>
                  </div>
                </div>
              )}

              {tab === 'cron' && (
                <>
                  <div className="panel-card" style={{ gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 13 }}>本地定时任务与主动巡检（Cron）</strong>
                      <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => void props.onLoadControlCenterData()} type="button">
                        刷新任务
                      </button>
                    </div>
                    {props.cronJobs.length === 0 ? (
                      <div style={{ fontSize: 12.5, color: 'var(--text-tertiary)', padding: '8px 0' }}>
                        当前网关暂无已注册的定时任务，可在下方快速新建（如每日复盘总结）。
                      </div>
                    ) : (
                      props.cronJobs.map(job => {
                        const isPaused = Boolean(job.paused || job.enabled === false)
                        return (
                          <div key={job.id} className="kv-row" style={{ padding: '9px 11px', borderRadius: 10, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <div style={{ fontWeight: 600 }}>{job.name || job.id}</div>
                              <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>
                                {job.schedule || '定时任务'} · {isPaused ? '已暂停' : '运行中'}
                              </div>
                            </div>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button className="btn-secondary" style={{ padding: '4px 9px', fontSize: 11 }} onClick={() => void props.onTriggerCronJob(job.id)} type="button">
                                立即运行
                              </button>
                              <button className="btn-secondary" style={{ padding: '4px 9px', fontSize: 11 }} onClick={() => void props.onToggleCronJob(job.id, !isPaused)} type="button">
                                {isPaused ? '恢复' : '暂停'}
                              </button>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>

                  <div className="panel-card" style={{ gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>新建定时任务</strong>
                    <div className="form-grid-2">
                      <input className="field-input" value={cronName} onChange={e => setCronName(e.target.value)} placeholder="任务名称（如 每日复盘）" />
                      <input className="field-input" value={cronSchedule} onChange={e => setCronSchedule(e.target.value)} placeholder="Cron 表达式（如 0 21 * * *）" />
                    </div>
                    <textarea className="field-textarea" style={{ minHeight: 62 }} value={cronPrompt} onChange={e => setCronPrompt(e.target.value)} placeholder="定时触发时发给 Hermes 的任务指令…" />
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <button
                        className="btn-primary"
                        disabled={!cronName.trim() || !cronSchedule.trim() || !cronPrompt.trim()}
                        onClick={() => {
                          void props.onCreateCronJob(cronName.trim(), cronSchedule.trim(), cronPrompt.trim()).then(() => {
                            setCronName('')
                            setCronPrompt('')
                          })
                        }}
                        type="button"
                      >
                        创建定时任务
                      </button>
                    </div>
                  </div>
                </>
              )}

              {tab === 'devices' && (
                <div className="panel-card" style={{ gap: 8 }}>
                  <strong style={{ fontSize: 13 }}>单主人多端设备与系统常驻（Owner + Devices）</strong>
                  <div className="perm-row" style={{ padding: '6px 0' }}>
                    <div>
                      <div style={{ fontWeight: 500 }}>关闭窗口时最小化到系统托盘</div>
                      <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>开启后点右上角关闭键仅隐藏到托盘，保持后台通知与定时任务监听</div>
                    </div>
                    <button className={`switch ${props.minimizeToTray ? 'on' : ''}`} onClick={() => void props.onToggleMinimizeToTray()} type="button" />
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    当前模式：单主人信任本机网关；跨端通过 Owner Token 登记各端角色与租约，无需繁琐账号注册。
                  </div>
                  {props.devices.map(d => (
                    <div key={d.id} className="kv-row" style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                      <div>
                        <div style={{ fontWeight: 600 }}>{d.label}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{d.detail}</div>
                      </div>
                      <span className="model-tag-pill">{d.id === 'desktop' ? '主控端' : d.id === 'web' ? '博客后台' : '协同端'}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  )
}

import { useState } from 'react'

import type { ArchiveDocEntry, NativeCronJob, NativeSkillItem } from '../services/hermes-harness'
import type { AssistantTab, CloudEnvMode, DeviceInfo, PersonaConfig, RightPanelMode, WorkbenchTab } from '../types/assistant'
import { formatScheduleZh, localizeSkill } from '../utils/skill-l10n'
import hermesOrbImg from '../assets/icons/hermes-orb.webp'
import iconCapabilitiesImg from '../assets/icons/icon-capabilities.webp'
import iconMemoryImg from '../assets/icons/icon-memory.webp'
import iconModelsImg from '../assets/icons/icon-models.webp'
import iconPersonaImg from '../assets/icons/icon-persona.webp'
import {
  IconBranch,
  IconChevronRight,
  IconClock,
  IconClose,
  IconFile,
  IconLock,
  IconShield,
  IconSparkle,
  IconUnlock,
  IconUser
} from './Icons'
import { MarkdownBody } from './MarkdownBody'

interface InspectorProps {
  rightMode: RightPanelMode
  assistantTab: AssistantTab
  workbenchTab: WorkbenchTab
  localGatewayWarm: boolean
  cloudEnvMode: CloudEnvMode
  localBridgeEnabled: boolean
  activeModelLabel: string
  persona: PersonaConfig
  nativeSkills: NativeSkillItem[]
  skills: Record<string, boolean>
  permissions: Record<string, boolean>
  devices: DeviceInfo[]
  minimizeToTray: boolean
  archiveDocs: ArchiveDocEntry[]
  activeDocName: string
  activeDocContent: string
  cronJobs: NativeCronJob[]
  onChangeRightMode: (m: RightPanelMode) => void
  onChangeAssistantTab: (t: AssistantTab) => void
  onChangeWorkbenchTab: (t: WorkbenchTab) => void
  onOpenPersona: () => void
  onOpenDigest: () => void
  onOpenMemory: () => void
  onOpenModelManager: () => void
  onOpenCapabilities: () => void
  onOpenSkillEditor: (skill: NativeSkillItem | null) => void
  onLockNativeSkill: (name: string, locked: boolean) => Promise<void>
  onToggleNativeSkill: (name: string, enabled: boolean) => Promise<void>
  onToggleSkill: (k: string) => void
  onTogglePermission: (k: string) => void
  onToggleMinimizeToTray: () => Promise<void>
  onSelectArchiveDoc: (name: string) => Promise<void>
  onChangeActiveDocContent: (val: string) => void
  onSaveActiveDoc: (name: string, content: string) => Promise<void>
  onCreateCronJob: (name: string, schedule: string, prompt: string) => Promise<void>
  onTriggerCronJob: (jobId: string) => Promise<void>
  onToggleCronJob: (jobId: string, paused: boolean) => Promise<void>
  onCollapseInspector: () => void
}

export function Inspector(props: InspectorProps) {
  const [skillQuery, setSkillQuery] = useState('')
  const [newDocName, setNewDocName] = useState('')
  const [previewRenderMode, setPreviewRenderMode] = useState<'rendered' | 'edit'>('rendered')
  const [showNewCron, setShowNewCron] = useState(false)
  const [cronName, setCronName] = useState('')
  const [cronSchedule, setCronSchedule] = useState('0 21 * * *')
  const [cronPrompt, setCronPrompt] = useState('')
  const [cronSaving, setCronSaving] = useState(false)

  const localizedSkills = props.nativeSkills.map(s => ({
    raw: s,
    zh: localizeSkill(s)
  }))

  const filteredNativeSkills = localizedSkills.filter(({ raw, zh }) => {
    const q = skillQuery.trim().toLowerCase()
    if (!q) return true
    return (
      zh.titleZh.toLowerCase().includes(q) ||
      zh.summaryZh.toLowerCase().includes(q) ||
      zh.categoryZh.toLowerCase().includes(q) ||
      raw.name.toLowerCase().includes(q) ||
      (raw.description ?? '').toLowerCase().includes(q)
    )
  })

  const isHtmlDoc =
    props.activeDocName.toLowerCase().endsWith('.html') ||
    /^\s*<!doctype html|^\s*<html/i.test(props.activeDocContent)

  const handleCreateDoc = async () => {
    const name = newDocName.trim()
    if (!name) return
    const finalName = name.includes('.') ? name : `${name}.md`
    setNewDocName('')
    await props.onSaveActiveDoc(finalName, `# ${name}\n\n`)
    props.onChangeWorkbenchTab('preview')
    setPreviewRenderMode('edit')
  }

  const handleCreateCron = async () => {
    if (!cronName.trim() || !cronSchedule.trim() || !cronPrompt.trim()) return
    setCronSaving(true)
    try {
      await props.onCreateCronJob(cronName.trim(), cronSchedule.trim(), cronPrompt.trim())
      setCronName('')
      setCronPrompt('')
      setShowNewCron(false)
    } finally {
      setCronSaving(false)
    }
  }

  return (
    <aside className="inspector">
      <div className="inspector-header">
        <div className="mode-seg" role="tablist">
          <button className={`mode-seg-btn ${props.rightMode === 'assistant' ? 'active' : ''}`} onClick={() => props.onChangeRightMode('assistant')} type="button">助手</button>
          <button className={`mode-seg-btn ${props.rightMode === 'workbench' ? 'active' : ''}`} onClick={() => props.onChangeRightMode('workbench')} type="button">工作台</button>
        </div>
        <button
          className="inspector-close-btn"
          onClick={props.onCollapseInspector}
          data-tooltip="收起右侧栏 (Ctrl+\)"
          type="button"
          aria-label="收起右侧栏"
        >
          <IconClose size={15} />
        </button>
      </div>

      <div className="inspector-body">
      {props.rightMode === 'assistant' ? (
        <>
          <div className="assistant-hero">
            <div className="hermes-orb-media">
              <img src={hermesOrbImg} alt="Hermes" className="hermes-orb-img" draggable={false} />
            </div>
            <div style={{ fontSize: 16, fontWeight: 700, letterSpacing: '-0.01em' }}>{props.persona.shortName}</div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: 'var(--text-secondary)' }}>
              <span className={`dot ${props.localGatewayWarm ? 'dot-green' : 'dot-amber'}`} />
              <span>{props.activeModelLabel || '本地网关在线'}</span>
            </div>
          </div>

          <div className="tool-seg tool-seg-4" role="tablist">
            {([
              ['identity', '档案', <IconUser key="u" size={15} />],
              ['skills', '技能', <IconSparkle key="s" size={15} />],
              ['cron', '定时', <IconClock key="c" size={15} />],
              ['permissions', '权限', <IconShield key="p" size={15} />]
            ] as const).map(([id, label, icon]) => (
              <button key={id} className={`tool-seg-btn ${props.assistantTab === id ? 'active' : ''}`} onClick={() => props.onChangeAssistantTab(id)} type="button">
                <span>{icon}</span>
                <span>{label}</span>
              </button>
            ))}
          </div>

          {props.assistantTab === 'identity' && (
            <>
              <div className="widget-grid">
                <button className="bento-card glow-clay" onClick={props.onOpenPersona} type="button">
                  <div className="bento-card-top">
                    <img src={iconPersonaImg} alt="" className="bento-3d-icon" draggable={false} />
                    <span className="bento-meta-right">
                      <IconChevronRight size={13} className="bento-chevron" />
                    </span>
                  </div>
                  <div>
                    <div className="bento-title">人设</div>
                    <div className="bento-sub">SOUL.md · 边界</div>
                  </div>
                </button>
                <button className="bento-card glow-blue" onClick={props.onOpenMemory} type="button">
                  <div className="bento-card-top">
                    <img src={iconMemoryImg} alt="" className="bento-3d-icon" draggable={false} />
                    <span className="bento-meta-right">
                      <IconChevronRight size={13} className="bento-chevron" />
                    </span>
                  </div>
                  <div>
                    <div className="bento-title">记忆</div>
                    <div className="bento-sub">本机 · 项目 · 收藏</div>
                  </div>
                </button>
                <button className="bento-card glow-teal" onClick={props.onOpenModelManager} type="button">
                  <div className="bento-card-top">
                    <img src={iconModelsImg} alt="" className="bento-3d-icon" draggable={false} />
                    <span className="bento-meta-right">
                      <IconChevronRight size={13} className="bento-chevron" />
                    </span>
                  </div>
                  <div>
                    <div className="bento-title">模型与通道</div>
                    <div className="bento-sub">提供商 · 模型列表</div>
                  </div>
                </button>
                <button className="bento-card glow-violet" onClick={props.onOpenCapabilities} type="button">
                  <div className="bento-card-top">
                    <img src={iconCapabilitiesImg} alt="" className="bento-3d-icon" draggable={false} />
                    <span className="bento-meta-right">
                      <IconChevronRight size={13} className="bento-chevron" />
                    </span>
                  </div>
                  <div>
                    <div className="bento-title">能力与扩展</div>
                    <div className="bento-sub">搜索 · 渠道 · MCP</div>
                  </div>
                </button>
              </div>

              <button type="button" className="digest-open" onClick={props.onOpenDigest}>
                <IconBranch />工作动态<span>项目与 Codex</span><IconChevronRight />
              </button>
              <div className="device-panel">
                <div className="device-panel-head">
                  <span style={{ fontSize: 12.5, fontWeight: 600 }}>常驻与设备</span>
                  <span className="device-mode-tag">
                    {props.cloudEnvMode === 'local_only' ? '开发隔离' : props.cloudEnvMode === 'sandbox' ? '测试沙盒' : '生产模式'}
                  </span>
                </div>
                <div className="perm-row">
                  <div>
                    <div style={{ fontWeight: 500, fontSize: 12 }}>关闭时最小化到托盘</div>
                    <div style={{ fontSize: 11, color: 'var(--text-tertiary)', marginTop: 1 }}>保持后台定时任务与通知</div>
                  </div>
                  <button className={`switch ${props.minimizeToTray ? 'on' : ''}`} onClick={() => void props.onToggleMinimizeToTray()} type="button" aria-label="最小化到托盘" />
                </div>
                <div className="device-strip">
                  {props.devices.map(d => {
                    const isDesktop = d.id === 'desktop'
                    const online = isDesktop && props.localGatewayWarm
                    const tip = isDesktop
                      ? online
                        ? props.localBridgeEnabled && props.cloudEnvMode !== 'local_only'
                          ? '本机在线 · 已桥接云端协同'
                          : '本机在线 · 仅本机主控'
                        : '本机网关待机'
                      : `${d.label} · 预留协同槽位`
                    return (
                      <span
                        key={d.id}
                        className={`device-chip ${online ? 'online' : ''}`}
                        data-tooltip={tip}
                      >
                        <span className={`dot ${online ? 'dot-green' : 'dot-muted'}`} style={{ width: 6, height: 6 }} />
                        <span>{d.label}</span>
                        {isDesktop && online && props.localBridgeEnabled && props.cloudEnvMode !== 'local_only' && (
                          <span style={{ fontSize: 10, color: 'var(--accent-green)', fontWeight: 500 }}>已桥接</span>
                        )}
                      </span>
                    )
                  })}
                </div>
              </div>
            </>
          )}

          {props.assistantTab === 'skills' && (
            <div className="panel-card" style={{ gap: 8 }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="search-input"
                  value={skillQuery}
                  onChange={e => setSkillQuery(e.target.value)}
                  placeholder={`搜索技能中文名或用途 (${props.nativeSkills.length})…`}
                />
                <button
                  className="btn-primary"
                  style={{ padding: '4px 10px', flexShrink: 0, fontSize: 12 }}
                  onClick={() => props.onOpenSkillEditor(null)}
                  type="button"
                >
                  ＋ 新建
                </button>
              </div>
              {props.nativeSkills.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 380, overflowY: 'auto' }}>
                  {filteredNativeSkills.slice(0, 60).map(({ raw: sk, zh }) => (
                    <div key={sk.name} className="perm-row skill-item-row" style={{ gap: 6 }}>
                      <button
                        style={{ minWidth: 0, flex: 1, textAlign: 'left' }}
                        onClick={() => props.onOpenSkillEditor(sk)}
                        data-tooltip={`${zh.titleZh} (${sk.name})\n${zh.summaryZh}\n点击查看或编辑 SKILL.md`}
                        type="button"
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                          <span style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {zh.titleZh}
                          </span>
                          <span className="skill-cat-pill">{zh.categoryZh}</span>
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 1 }}>
                          {zh.summaryZh}
                        </div>
                      </button>
                      <button
                        className="icon-sq-btn"
                        style={{ width: 24, height: 24, borderRadius: 7 }}
                        data-tooltip={sk.locked ? '已锁定：防止 Agent 自动改写该技能\n点击解锁' : '未锁定：允许 Agent 按需自动优化该技能\n点击上锁保护'}
                        onClick={() => void props.onLockNativeSkill(sk.name, !sk.locked)}
                        type="button"
                        aria-label={sk.locked ? '解锁技能' : '锁定技能'}
                      >
                        {sk.locked ? <IconLock size={13} /> : <IconUnlock size={13} />}
                      </button>
                      <button
                        className={`switch ${sk.enabled !== false ? 'on' : ''}`}
                        onClick={() => void props.onToggleNativeSkill(sk.name, sk.enabled === false)}
                        data-tooltip={sk.enabled !== false ? '该技能已启用（点击停用）' : '该技能已停用（点击启用）'}
                        type="button"
                        aria-label={zh.titleZh}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                [['dailyBrief', '每日飞书简报', '早 08:00 汇总日程并待审批'], ['webDigest', '网页与长文速读', '自动提炼核心结论与待办'], ['fileOrganize', '本机文件归档', '仅本地会话按需调用'], ['reminder', '跨端定时提醒', '同步推送到桌面与手机']].map(([key, title, desc]) => (
                  <div key={key} className="perm-row">
                    <div><div style={{ fontWeight: 500 }}>{title}</div><div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{desc}</div></div>
                    <button className={`switch ${props.skills[key] ? 'on' : ''}`} onClick={() => props.onToggleSkill(key)} type="button" aria-label={title} />
                  </div>
                ))
              )}
            </div>
          )}

          {props.assistantTab === 'cron' && (
            <div className="panel-card" style={{ gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 12.5 }}>定时任务与巡检 ({props.cronJobs.length})</strong>
                <button
                  className="btn-primary"
                  style={{ padding: '3px 9px', fontSize: 11 }}
                  onClick={() => setShowNewCron(v => !v)}
                  type="button"
                >
                  {showNewCron ? '收起' : '＋ 新建'}
                </button>
              </div>

              {showNewCron && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 9, borderRadius: 12, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)' }}>
                  <input
                    className="field-input"
                    value={cronName}
                    onChange={e => setCronName(e.target.value)}
                    placeholder="任务名称（如 每日复盘）"
                  />
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {[
                      ['每天 09:00', '0 9 * * *'],
                      ['每天 21:00', '0 21 * * *'],
                      ['工作日 09:00', '0 9 * * 1-5'],
                      ['每小时', 'every 1h']
                    ].map(([lbl, expr]) => (
                      <button
                        key={expr}
                        className={`provider-tab ${cronSchedule === expr ? 'active' : ''}`}
                        onClick={() => setCronSchedule(expr)}
                        type="button"
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  <input
                    className="field-input"
                    value={cronSchedule}
                    onChange={e => setCronSchedule(e.target.value)}
                    placeholder="频率（如 0 21 * * * 或 every 60m）"
                  />
                  <div style={{ fontSize: 11, color: 'var(--accent-blue)' }}>
                    触发预览：{formatScheduleZh(cronSchedule)}
                  </div>
                  <textarea
                    className="field-textarea"
                    style={{ minHeight: 54 }}
                    value={cronPrompt}
                    onChange={e => setCronPrompt(e.target.value)}
                    placeholder="到达时间后发给 Hermes 执行的指令…"
                  />
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      className="btn-primary"
                      style={{ padding: '4px 12px', fontSize: 11.5 }}
                      disabled={cronSaving || !cronName.trim() || !cronSchedule.trim() || !cronPrompt.trim()}
                      onClick={() => void handleCreateCron()}
                      type="button"
                    >
                      {cronSaving ? '创建中…' : '创建任务'}
                    </button>
                  </div>
                </div>
              )}

              {props.cronJobs.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text-tertiary)', padding: '6px 0' }}>
                  暂无定时任务，点右上角「＋ 新建」即可创建。
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 7, maxHeight: 340, overflowY: 'auto' }}>
                  {props.cronJobs.map(job => {
                    const paused = Boolean(job.paused || job.enabled === false)
                    return (
                      <div key={job.id} style={{ padding: '8px 10px', borderRadius: 11, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                          <span style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{job.name || job.id}</span>
                          <span className="skill-cat-pill">{formatScheduleZh(job.schedule)}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--text-tertiary)' }}>
                          <span>{paused ? '已暂停' : '运行中'}</span>
                          <div style={{ display: 'flex', gap: 5 }}>
                            <button className="btn-secondary" style={{ padding: '2px 8px', fontSize: 10.5 }} onClick={() => void props.onTriggerCronJob(job.id)} type="button">运行</button>
                            <button className="btn-secondary" style={{ padding: '2px 8px', fontSize: 10.5 }} onClick={() => void props.onToggleCronJob(job.id, !paused)} type="button">{paused ? '恢复' : '暂停'}</button>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {props.assistantTab === 'permissions' && (
            <div className="panel-card">
              {[
                ['localBridge', '允许云端调度本机 (Local Bridge)', '桌面端在线时作为执行节点，响应飞书/手机的本机指令'],
                ['webSearch', '免 Key 联网检索兜底', '直写网关 config.yaml (web.keyless_rescue)'],
                ['yoloMode', '本会话免审批 (YOLO)', '关闭时涉及本机命令/写文件均先弹窗确认'],
              ].map(([key, title, desc]) => (
                <div key={key} className="perm-row">
                  <div><div style={{ fontWeight: 500 }}>{title}</div><div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{desc}</div></div>
                  <button className={`switch ${props.permissions[key] ? 'on' : ''}`} onClick={() => void props.onTogglePermission(key)} type="button" aria-label={title} />
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <button onClick={() => props.onChangeRightMode('assistant')} style={{ alignSelf: 'flex-start', fontSize: 12, color: 'var(--text-secondary)' }} type="button">← 返回助手面板</button>
          <div className="wb-tabs wb-tabs-2">
            {([['files', '资料库'], ['preview', '预览']] as const).map(([id, label]) => (
              <button key={id} className={`wb-tab ${props.workbenchTab === id ? 'active' : ''}`} onClick={() => props.onChangeWorkbenchTab(id)} type="button">{label}</button>
            ))}
          </div>

          {props.workbenchTab === 'files' && (
            <div className="panel-card" style={{ gap: 8 }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="search-input"
                  value={newDocName}
                  onChange={e => setNewDocName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') void handleCreateDoc() }}
                  placeholder="新建资料/复盘文档名…"
                />
                <button className="btn-primary" style={{ padding: '4px 10px', flexShrink: 0 }} onClick={() => void handleCreateDoc()} type="button">
                  新建
                </button>
              </div>
              {props.archiveDocs.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text-tertiary)', padding: '8px 2px' }}>
                  资料库目录（assistant_docs）暂无文档，可上方新建或在对话里粘贴长文/拖入文件归档。
                </div>
              ) : (
                props.archiveDocs.map(doc => (
                  <button
                    key={doc.name}
                    className={`pop-item ${props.activeDocName === doc.name ? 'active' : ''}`}
                    onClick={() => {
                      void props.onSelectArchiveDoc(doc.name).then(() => props.onChangeWorkbenchTab('preview'))
                    }}
                    type="button"
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      <IconFile size={13} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{doc.name}</span>
                    </span>
                    <span style={{ fontSize: 11, color: 'var(--accent-clay)', flexShrink: 0 }}>打开</span>
                  </button>
                ))
              )}
            </div>
          )}

          {props.workbenchTab === 'preview' && (
            <div className="panel-card" style={{ gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <span style={{ fontWeight: 600, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis' }}>{props.activeDocName}</span>
                <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                  <button
                    className="btn-secondary"
                    style={{ padding: '4px 8px', fontSize: 11 }}
                    onClick={() => setPreviewRenderMode(m => (m === 'rendered' ? 'edit' : 'rendered'))}
                    type="button"
                  >
                    {previewRenderMode === 'rendered' ? '编辑' : '预览'}
                  </button>
                  <button
                    className="btn-primary"
                    style={{ padding: '4px 10px', fontSize: 11 }}
                    onClick={() => void props.onSaveActiveDoc(props.activeDocName, props.activeDocContent)}
                    type="button"
                  >
                    保存
                  </button>
                </div>
              </div>
              {previewRenderMode === 'edit' ? (
                <textarea className="wb-editor" value={props.activeDocContent} onChange={e => props.onChangeActiveDocContent(e.target.value)} />
              ) : isHtmlDoc ? (
                <iframe
                  title={props.activeDocName}
                  className="wb-iframe-preview"
                  sandbox="allow-scripts"
                  srcDoc={props.activeDocContent}
                />
              ) : (
                <div className="wb-md-preview">
                  <MarkdownBody content={props.activeDocContent || '（空文档，点击右上角「编辑」开始书写）'} />
                </div>
              )}
            </div>
          )}
        </>
      )}
      </div>
    </aside>
  )
}

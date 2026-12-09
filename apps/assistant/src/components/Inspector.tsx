import { useState } from 'react'

import type { ArchiveDocEntry, NativeCronJob, NativeSkillItem } from '../services/hermes-harness'
import type { AssistantTab, EndpointKind, LeaseSnapshot, PersonaConfig, RightPanelMode, WorkbenchTab } from '../types/assistant'
import { MarkdownBody } from './MarkdownBody'

interface InspectorProps {
  rightMode: RightPanelMode
  assistantTab: AssistantTab
  workbenchTab: WorkbenchTab
  endpoint: EndpointKind
  lease: LeaseSnapshot
  localGatewayWarm: boolean
  persona: PersonaConfig
  memoryCount: number
  nativeSkills: NativeSkillItem[]
  skills: Record<string, boolean>
  permissions: Record<string, boolean>
  archiveDocs: ArchiveDocEntry[]
  activeDocName: string
  activeDocContent: string
  cronJobs: NativeCronJob[]
  onChangeRightMode: (m: RightPanelMode) => void
  onChangeAssistantTab: (t: AssistantTab) => void
  onChangeWorkbenchTab: (t: WorkbenchTab) => void
  onOpenPersona: () => void
  onOpenMemory: () => void
  onOpenSkillEditor: (skill: NativeSkillItem | null) => void
  onLockNativeSkill: (name: string, locked: boolean) => Promise<void>
  onToggleNativeSkill: (name: string, enabled: boolean) => Promise<void>
  onToggleSkill: (k: string) => void
  onTogglePermission: (k: string) => void
  onSelectArchiveDoc: (name: string) => Promise<void>
  onChangeActiveDocContent: (val: string) => void
  onSaveActiveDoc: (name: string, content: string) => Promise<void>
  onTriggerCronJob: (jobId: string) => Promise<void>
  onToggleCronJob: (jobId: string, paused: boolean) => Promise<void>
  onOpenCronModal: () => void
  onCollapseInspector: () => void
}

export function Inspector(props: InspectorProps) {
  const [skillQuery, setSkillQuery] = useState('')
  const [newDocName, setNewDocName] = useState('')
  const [previewRenderMode, setPreviewRenderMode] = useState<'rendered' | 'edit'>('rendered')

  const filteredNativeSkills = props.nativeSkills.filter(s => {
    const q = skillQuery.trim().toLowerCase()
    if (!q) return true
    return s.name.toLowerCase().includes(q) || (s.description ?? '').toLowerCase().includes(q)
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

  return (
    <aside className="inspector">
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <div className="mode-seg" role="tablist" style={{ flex: 1 }}>
          <button className={`mode-seg-btn ${props.rightMode === 'assistant' ? 'active' : ''}`} onClick={() => props.onChangeRightMode('assistant')} type="button">助手</button>
          <button className={`mode-seg-btn ${props.rightMode === 'workbench' ? 'active' : ''}`} onClick={() => props.onChangeRightMode('workbench')} type="button">工作台</button>
        </div>
        <button
          className="icon-sq-btn"
          style={{ width: 28, height: 28, fontSize: 12, flexShrink: 0 }}
          onClick={props.onCollapseInspector}
          title="收起右侧面板 (Ctrl+\)"
          type="button"
          aria-label="收起右侧面板"
        >
          »
        </button>
      </div>

      {props.rightMode === 'assistant' ? (
        <>
          <div className="assistant-hero">
            <div className="hermes-orb"><span style={{ fontSize: 24, color: '#c95b38' }}>✦</span></div>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{props.persona.shortName}</div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-secondary)' }}>
              <span className={`dot ${props.endpoint === 'cloud' && props.lease.readOnly ? 'dot-amber' : 'dot-green'}`} />
              <span>{props.endpoint === 'cloud' ? (props.lease.readOnly ? '云端只读' : '云端 Hub 同步中') : '本地网关模式'}</span>
            </div>
          </div>

          <div className="tool-seg" role="tablist">
            {([['identity', '身份'], ['skills', '技能'], ['permissions', '权限']] as const).map(([id, label]) => (
              <button key={id} className={`tool-seg-btn ${props.assistantTab === id ? 'active' : ''}`} onClick={() => props.onChangeAssistantTab(id)} type="button">
                <span>{id === 'identity' ? '👤' : id === 'skills' ? '✦' : '🛡'}</span>
                <span>{label}</span>
              </button>
            ))}
          </div>

          {props.assistantTab === 'identity' && (
            <>
              <div className="widget-grid">
                <button className="widget-tile widget-persona" onClick={props.onOpenPersona} type="button">
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>人设</div>
                    <div style={{ fontSize: 11, opacity: 0.88, marginTop: 3 }}>SOUL.md · 边界</div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 600 }}><span>点击编辑</span><span>›</span></div>
                </button>
                <button className="widget-tile widget-memory" onClick={props.onOpenMemory} type="button">
                  <div>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>记忆</div>
                    <div style={{ fontSize: 11, opacity: 0.88, marginTop: 3 }}>L1 全局 · L2 项目</div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, fontWeight: 600 }}><span>{props.memoryCount} 份</span><span>›</span></div>
                </button>
              </div>
              <div className="kv-card">
                <div className="kv-row"><span style={{ color: 'var(--text-secondary)' }}>当前人设</span><span style={{ fontWeight: 500 }}>{props.persona.name}</span></div>
                <div className="kv-row"><span style={{ color: 'var(--text-secondary)' }}>本地网关</span><span style={{ color: 'var(--accent-green)', display: 'inline-flex', alignItems: 'center', gap: 6 }}><span className="dot dot-green" />{props.localGatewayWarm ? '实时在线' : '待机中'}</span></div>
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
                  placeholder={`筛选网关技能 (${props.nativeSkills.length})…`}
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
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 340, overflowY: 'auto' }}>
                  {filteredNativeSkills.slice(0, 50).map(sk => (
                    <div key={sk.name} className="perm-row" style={{ gap: 6 }}>
                      <button
                        style={{ minWidth: 0, flex: 1, textAlign: 'left' }}
                        onClick={() => props.onOpenSkillEditor(sk)}
                        title="点击查看或编辑 SKILL.md"
                        type="button"
                      >
                        <div style={{ fontWeight: 500, fontSize: 12.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {sk.name}
                        </div>
                        {sk.description && (
                          <div style={{ fontSize: 11, color: 'var(--text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {sk.description}
                          </div>
                        )}
                      </button>
                      <button
                        className="icon-sq-btn"
                        style={{ width: 24, height: 24, fontSize: 11, borderRadius: 7 }}
                        title={sk.locked ? '已锁定（防止 Agent 自动改写），点击解锁' : '未锁定，点击锁定保护'}
                        onClick={() => void props.onLockNativeSkill(sk.name, !sk.locked)}
                        type="button"
                      >
                        {sk.locked ? '🔒' : '🔓'}
                      </button>
                      <button
                        className={`switch ${sk.enabled !== false ? 'on' : ''}`}
                        onClick={() => void props.onToggleNativeSkill(sk.name, sk.enabled === false)}
                        type="button"
                        aria-label={sk.name}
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

          {props.assistantTab === 'permissions' && (
            <div className="panel-card">
              {[
                ['localBridge', '云端会话本机桥接', '跨端对话时按需调用本机桌面文件与工具'],
                ['webSearch', '免 Key 联网检索兜底', '直写网关 config.yaml (web.keyless_rescue)'],
                ['crossMemory', '正常记忆自动同步', '非本地开发模式下自动写入云端 Hub'],
                ['yoloMode', '本会话免审批 (YOLO)', '关闭时涉及本机命令/写文件均先弹窗确认']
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
          <div className="wb-tabs">
            {([['files', '资料库'], ['preview', '预览'], ['status', '调度']] as const).map(([id, label]) => (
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
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>📄 {doc.name}</span>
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

          {props.workbenchTab === 'status' && (
            <div className="panel-card" style={{ gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 12.5 }}>定时任务与心跳 ({props.cronJobs.length})</strong>
                <button className="btn-secondary" style={{ padding: '3px 8px', fontSize: 11 }} onClick={props.onOpenCronModal} type="button">
                  管理
                </button>
              </div>
              {props.cronJobs.length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>暂无定时任务，可点击右上角「管理」新增。</div>
              ) : (
                props.cronJobs.slice(0, 8).map(job => {
                  const paused = Boolean(job.paused || job.enabled === false)
                  return (
                    <div key={job.id} style={{ padding: '7px 9px', borderRadius: 10, background: 'var(--bg-chat)', border: '1px solid var(--border-subtle)', display: 'flex', flexDirection: 'column', gap: 5 }}>
                      <div style={{ fontWeight: 600, fontSize: 12 }}>{job.name || job.id}</div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--text-tertiary)' }}>
                        <span>{job.schedule || '定时'} · {paused ? '暂停' : '运行中'}</span>
                        <div style={{ display: 'flex', gap: 5 }}>
                          <button className="btn-secondary" style={{ padding: '2px 7px', fontSize: 10.5 }} onClick={() => void props.onTriggerCronJob(job.id)} type="button">运行</button>
                          <button className="btn-secondary" style={{ padding: '2px 7px', fontSize: 10.5 }} onClick={() => void props.onToggleCronJob(job.id, !paused)} type="button">{paused ? '恢复' : '暂停'}</button>
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          )}
        </>
      )}
    </aside>
  )
}

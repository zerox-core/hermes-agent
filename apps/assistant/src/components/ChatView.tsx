import { useState, type ClipboardEvent, type DragEvent } from 'react'

import type { ReasoningEffort } from '../services/hermes-harness'
import type { AssistantSession, CloudEnvMode, EndpointKind, LeaseSnapshot, ProjectItem, ThemeMode, ToolTraceItem } from '../types/assistant'
import { MarkdownBody } from './MarkdownBody'

export interface PendingAttachment {
  id: string
  name: string
  savedPath: string
  kind: 'image' | 'file' | 'article'
  previewUrl?: string
}

const REASONING_OPTIONS: Array<{ value: ReasoningEffort; label: string; desc: string }> = [
  { value: 'default', label: '跟随默认', desc: '使用网关默认推理强度' },
  { value: 'none', label: '关闭', desc: '最快响应，不做深度推理' },
  { value: 'low', label: '低', desc: '轻量思考，适合日常问答' },
  { value: 'medium', label: '中', desc: '均衡推理与速度' },
  { value: 'high', label: '高', desc: '深度分析与复杂计划' },
  { value: 'xhigh', label: '极高', desc: '最长思考预算' }
]

function reasoningLabel(effort: ReasoningEffort): string {
  return REASONING_OPTIONS.find(o => o.value === effort)?.label ?? effort
}

interface ChatViewProps {
  session: AssistantSession | null
  sessions: AssistantSession[]
  theme: ThemeMode
  endpoint: EndpointKind
  draftEndpoint: EndpointKind
  cloudEnvMode: CloudEnvMode
  draftProject: ProjectItem | null
  onClearDraftProject: () => void
  lease: LeaseSnapshot
  isStreaming: boolean
  effectiveModel: { provider: string; model: string }
  isWindowModelOverride: boolean
  effectiveReasoning: ReasoningEffort
  isWindowReasoningOverride: boolean
  onOpenModelPicker: () => void
  onSelectReasoning: (effort: ReasoningEffort, scope: 'window' | 'global') => Promise<void>
  onOpenControlCenter: (tab?: 'gateway' | 'providers' | 'capabilities' | 'cron' | 'devices') => void
  onSavePastedAttachment: (filename: string, base64Data: string) => Promise<string>
  onSaveArchiveDoc: (name: string, content: string) => Promise<void>
  onToggleDraftEndpoint: () => void
  onTakeoverLease: () => void
  onSendMessage: (text: string) => Promise<void>
  onInterrupt: () => Promise<void>
  onOpenArtifact: () => void
  onApproveBrief: (sessionId: string) => void
  onDeferBrief: (sessionId: string) => void
}

function CollapsibleToolTrace({ tools }: { tools: ToolTraceItem[] }) {
  const running = tools.some(t => t.detail.includes('执行中'))
  const [expanded, setExpanded] = useState(running)
  const isOpen = running || expanded

  return (
    <div className="tool-trace-card">
      <button className="tool-trace-toggle" onClick={() => setExpanded(v => !v)} type="button">
        <span className={`tool-check ${running ? 'running' : ''}`}>{running ? '⋯' : '✓'}</span>
        <span>{running ? `正在调用工具 (${tools.length})` : `已调用 ${tools.length} 个工具`}</span>
        <span className="tool-trace-caret">{isOpen ? '▴' : '▾'}</span>
      </button>
      {isOpen && (
        <div className="tool-trace">
          {tools.map((t, idx) => (
            <div key={idx} className="tool-row">
              <span className="tool-name">{t.name}</span>
              <span>{t.detail}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function TokenHeatmap({ theme, sessions }: { theme: ThemeMode; sessions: AssistantSession[] }) {
  const cols = 26
  const rows = 7
  const cell = 12
  const gap = 3.5
  const palette =
    theme === 'dark'
      ? ['#242422', '#4d3227', '#7c4732', '#b5613e', '#e48358']
      : ['#edeade', '#f2d4c6', '#e6ad93', '#d6825c', '#c75f3d']

  const dayCounts = new Map<string, number>()
  for (const s of sessions) {
    if (!s.lastActive || s.pinned) continue
    const d = new Date(s.lastActive * 1000)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1)
  }

  const today = new Date()
  today.setHours(0, 0, 0, 0)
  // Align right-most column bottom to today's weekday
  const totalDays = cols * rows
  const startDate = new Date(today)
  startDate.setDate(today.getDate() - (totalDays - 1))

  const rects: Array<{ x: number; y: number; fill: string; label: string }> = []
  let activeTotal = 0
  for (let i = 0; i < totalDays; i++) {
    const d = new Date(startDate)
    d.setDate(startDate.getDate() + i)
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const count = dayCounts.get(key) ?? 0
    activeTotal += count
    const level = count === 0 ? 0 : count === 1 ? 1 : count <= 3 ? 2 : count <= 6 ? 3 : 4
    const c = Math.floor(i / rows)
    const r = i % rows
    rects.push({
      x: c * (cell + gap),
      y: r * (cell + gap),
      fill: palette[level],
      label: `${key} · ${count} 次会话`
    })
  }

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10, fontSize: 12.5 }}>
        <span style={{ fontWeight: 600 }}>近 26 周真实活跃度（共 {activeTotal} 次会话）</span>
        <span style={{ color: 'var(--text-secondary)' }}>来自本机 state.db 真实记录</span>
      </div>
      <svg viewBox={`0 0 ${cols * (cell + gap) - gap} ${rows * (cell + gap) - gap}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="近期真实活跃热力图">
        {rects.map((item, idx) => (
          <rect key={idx} x={item.x} y={item.y} width={cell} height={cell} rx="2.5" fill={item.fill}>
            <title>{item.label}</title>
          </rect>
        ))}
      </svg>
    </div>
  )
}

export function ChatView(props: ChatViewProps) {
  const [input, setInput] = useState('')
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const [dragOver, setDragOver] = useState(false)
  const [reasoningOpen, setReasoningOpen] = useState(false)
  const [reasoningScope, setReasoningScope] = useState<'window' | 'global'>('window')
  const showReadOnlyBanner = props.endpoint === 'cloud' && props.lease.readOnly && (!props.session || props.session.id === 'main')

  const ingestFile = async (file: File) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result ?? ''))
      reader.onerror = () => reject(new Error('Failed to read file'))
      reader.readAsDataURL(file)
    })
    const savedPath = await props.onSavePastedAttachment(file.name, dataUrl)
    const isImage = file.type.startsWith('image/')
    setAttachments(prev => [
      ...prev,
      {
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: file.name,
        savedPath,
        kind: isImage ? 'image' : 'file',
        previewUrl: isImage ? dataUrl : undefined
      }
    ])
  }

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const items = Array.from(e.clipboardData?.items ?? [])
    const imgItem = items.find(it => it.type.startsWith('image/'))
    if (imgItem) {
      const file = imgItem.getAsFile()
      if (file) {
        e.preventDefault()
        const ext = file.type.split('/')[1] || 'png'
        const named = new File([file], `clipboard_${Date.now()}.${ext}`, { type: file.type })
        void ingestFile(named)
        return
      }
    }
    const pastedText = e.clipboardData?.getData('text/plain') ?? ''
    if (pastedText.length > 600) {
      e.preventDefault()
      const fname = `article_${Date.now()}.md`
      const b64 = btoa(unescape(encodeURIComponent(pastedText)))
      void props.onSavePastedAttachment(fname, b64).then(savedPath => {
        setAttachments(prev => [
          ...prev,
          { id: `art_${Date.now()}`, name: `长文片段 (${pastedText.length} 字)`, savedPath, kind: 'article' }
        ])
      })
    }
  }

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault()
    setDragOver(false)
    const files = Array.from(e.dataTransfer?.files ?? [])
    for (const f of files) {
      void ingestFile(f)
    }
  }

  const handleSend = async (override?: string) => {
    const baseText = (override ?? input).trim()
    if (!baseText && attachments.length === 0) return
    const attLines = attachments.map(a => `[已附带文件: ${a.name} -> ${a.savedPath}]`)
    const finalText = [...attLines, baseText || '请帮我阅读并整理以上内容'].join('\n')
    setInput('')
    setAttachments([])
    await props.onSendMessage(finalText)
  }

  return (
    <main
      className={`chat-main ${dragOver ? 'drag-over' : ''}`}
      onDragOver={e => { e.preventDefault(); setDragOver(true) }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
    >
      {dragOver && (
        <div className="drop-overlay">松开鼠标即可将文件/图片投喂给 Hermes 处理或归档</div>
      )}
      {showReadOnlyBanner && (
        <div className="handover-banner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="dot dot-amber" />
            <span>另一端正在持有云端主会话，当前为只读视图</span>
          </div>
          <button className="btn-takeover" onClick={props.onTakeoverLease} type="button">一键接管</button>
        </div>
      )}

      <div className="chat-scroll">
        <div className="chat-inner">
          {!props.session ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20, paddingTop: 20 }}>
              <div className="horizons-hero">
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--accent-clay)', marginBottom: 8 }}>HORIZONS · {props.theme === 'dark' ? '深空' : '林居'}</div>
                <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>你好，今天想让 Hermes 帮你处理什么？</h1>
                <p style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>日常沟通与长期陪伴推荐进左栏置顶的「主助手」，专题任务、资料整理或本机工作调度可在这里新开窗口。</p>
                <div className="quick-prompts">
                  {['帮我汇总今天飞书和手机端的重点事项', '按昨晚的想法起草一份精简版方案大纲', '提醒我今晚 18:00 备份重要文件'].map(prompt => (
                    <button key={prompt} className="quick-chip" onClick={() => void handleSend(prompt)} type="button">{prompt}</button>
                  ))}
                </div>
              </div>
              <div className="heatmap-card" style={{ padding: '15px 17px' }}>
                <TokenHeatmap theme={props.theme} sessions={props.sessions} />
              </div>
            </div>
          ) : (
            props.session.messages.map(m =>
              m.role === 'user' ? (
                <div key={m.id} className="msg-user-row"><div className="msg-user-bubble">{m.text}</div></div>
              ) : (
                <div key={m.id} className="msg-assistant">
                  {m.tools && m.tools.length > 0 && <CollapsibleToolTrace tools={m.tools} />}
                  <div className="assistant-prose">
                    <MarkdownBody content={m.intro ?? m.text ?? ''} />
                    {m.bullets && <ul>{m.bullets.map((b, idx) => <li key={idx}><strong>{b.lead}</strong> — {b.text}</li>)}</ul>}
                  </div>
                  {(m.intro || m.text) && (m.intro ?? m.text ?? '').length > 80 && (
                    <div className="msg-actions-row">
                      <button
                        className="composer-quick-link"
                        onClick={() => {
                          const title = `复盘_${new Date().toISOString().slice(0, 10)}_${m.id.slice(-4)}.md`
                          void props.onSaveArchiveDoc(title, m.intro ?? m.text ?? '')
                        }}
                        type="button"
                      >
                        存入工作台资料库
                      </button>
                    </div>
                  )}
                  {m.note && <div className="assistant-note">{m.note}</div>}
                  {m.approval && (
                    <div className="approval-card">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600 }}>
                        <span className={`dot ${m.approval.status === 'approved' ? 'dot-green' : 'dot-amber'}`} />
                        <span>{m.approval.status === 'approved' ? '已批准并安排发送' : m.approval.status === 'deferred' ? '已暂缓发送' : m.approval.title}</span>
                      </div>
                      <div className="approval-preview">{m.approval.preview}</div>
                      {m.approval.status === 'pending' && (
                        <div className="approval-actions">
                          <button className="btn-approve" onClick={() => props.onApproveBrief(props.session!.id)} type="button">批准并执行</button>
                          <button className="btn-secondary" onClick={() => setInput('把第 2 条改成：轻量前端已确认落地')} type="button">调整内容</button>
                          <button className="btn-secondary" onClick={() => props.onDeferBrief(props.session!.id)} type="button">暂缓</button>
                        </div>
                      )}
                    </div>
                  )}
                  {m.artifact && (
                    <div className="artifact-card" onClick={props.onOpenArtifact} role="button" tabIndex={0}>
                      <div className="artifact-head">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <div className="artifact-icon">📄</div>
                          <div>
                            <div style={{ fontWeight: 600 }}>{m.artifact.title}</div>
                            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{m.artifact.sub}</div>
                          </div>
                        </div>
                        <span style={{ color: 'var(--text-tertiary)' }}>›</span>
                      </div>
                      <div className="progress-list">
                        {m.artifact.bars.map(bar => (
                          <div key={bar.label}>
                            <div className="progress-meta"><span style={{ color: 'var(--text-secondary)' }}>{bar.label}</span><span style={{ fontWeight: 600 }}>{bar.pct}%</span></div>
                            <div className="progress-track"><div className="progress-fill" style={{ width: `${bar.pct}%` }} /></div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )
            )
          )}
        </div>
      </div>

      <div className="composer-wrap">
        <div className="composer-inner">
          {!props.session && (
            <div className="draft-route-bar">
              {props.draftProject ? (
                <>
                  <span>📁 新会话已绑定项目：{props.draftProject.name}（{props.draftProject.path}）</span>
                  <button className="draft-route-toggle" onClick={props.onClearDraftProject} type="button">
                    取消绑定
                  </button>
                </>
              ) : props.cloudEnvMode === 'local_only' ? (
                <>
                  <span>新会话直连本地 Hermes 网关（本地开发模式 · 不触碰生产云端）</span>
                  <button className="draft-route-toggle" onClick={() => props.onOpenControlCenter('gateway')} type="button">
                    环境设置
                  </button>
                </>
              ) : (
                <>
                  <span>{props.draftEndpoint === 'cloud' ? '新会话发往云端（本机桥接可按需调用桌面文件）' : '新会话直连本地桌面网关（主工作台）'}</span>
                  <button className="draft-route-toggle" onClick={props.onToggleDraftEndpoint} type="button">
                    {props.draftEndpoint === 'cloud' ? '切为本地网关' : '切为云端会话'}
                  </button>
                </>
              )}
            </div>
          )}
          {attachments.length > 0 && (
            <div className="attachment-strip">
              {attachments.map(att => (
                <div key={att.id} className="attachment-chip">
                  {att.previewUrl && <img className="attachment-thumb" src={att.previewUrl} alt={att.name} />}
                  <span>{att.kind === 'article' ? '📝' : att.kind === 'image' ? '🖼' : '📎'} {att.name}</span>
                  <button
                    className="attachment-remove"
                    onClick={() => setAttachments(prev => prev.filter(x => x.id !== att.id))}
                    type="button"
                    aria-label="移除附件"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="composer-meta-row">
            <div className="composer-controls-left">
              <button
                className={`composer-model-pill ${props.isWindowModelOverride ? 'override' : ''}`}
                onClick={props.onOpenModelPicker}
                type="button"
                title="点击为当前窗口配置专属模型或按需导入模型 ID"
              >
                <span className="composer-model-star">✦</span>
                <span className="composer-model-name">{props.effectiveModel.model || '同步模型中…'}</span>
                {props.effectiveModel.provider && (
                  <span className="composer-model-provider">{props.effectiveModel.provider}</span>
                )}
                <span className={`composer-model-scope ${props.isWindowModelOverride ? 'override' : ''}`}>
                  {props.isWindowModelOverride ? '本窗口' : '默认'}
                </span>
                <span className="composer-model-caret">▾</span>
              </button>

              <div style={{ position: 'relative' }}>
                <button
                  className={`composer-model-pill ${props.isWindowReasoningOverride ? 'override' : ''}`}
                  onClick={() => setReasoningOpen(v => !v)}
                  type="button"
                  title="切换当前窗口或全局推理强度"
                >
                  <span className="composer-model-provider">推理</span>
                  <span className="composer-model-name">{reasoningLabel(props.effectiveReasoning)}</span>
                  <span className="composer-model-caret">▾</span>
                </button>

                {reasoningOpen && (
                  <div className="reasoning-popover">
                    <div className="model-scope-seg" style={{ width: '100%', marginBottom: 8 }}>
                      <button
                        className={`model-scope-btn ${reasoningScope === 'window' ? 'active' : ''}`}
                        style={{ flex: 1 }}
                        onClick={() => setReasoningScope('window')}
                        type="button"
                      >
                        仅当前窗口
                      </button>
                      <button
                        className={`model-scope-btn ${reasoningScope === 'global' ? 'active' : ''}`}
                        style={{ flex: 1 }}
                        onClick={() => setReasoningScope('global')}
                        type="button"
                      >
                        全局默认
                      </button>
                    </div>
                    {REASONING_OPTIONS.filter(o => reasoningScope === 'window' || o.value !== 'default').map(opt => (
                      <button
                        key={opt.value}
                        className={`pop-item ${props.effectiveReasoning === opt.value ? 'active' : ''}`}
                        onClick={() => {
                          void props.onSelectReasoning(opt.value, reasoningScope)
                          setReasoningOpen(false)
                        }}
                        type="button"
                      >
                        <div>
                          <div>{opt.label}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-tertiary)', fontWeight: 400 }}>{opt.desc}</div>
                        </div>
                        {props.effectiveReasoning === opt.value && <span>✓</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="composer-controls-right">
              <button className="composer-quick-link" onClick={() => props.onOpenControlCenter('providers')} type="button">
                模型管理
              </button>
              <button className="composer-quick-link" onClick={() => props.onOpenControlCenter('capabilities')} type="button">
                能力中心
              </button>
              <button className="composer-quick-link" onClick={() => props.onOpenControlCenter('cron')} type="button">
                定时任务
              </button>
            </div>
          </div>

          <div className="composer-bar">
            <input
              className="composer-input"
              value={input}
              onChange={e => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void handleSend() } }}
              placeholder="说点什么，或直接粘贴截图 / 拖入文档长文…"
            />
            {props.isStreaming ? (
              <button className="send-btn" onClick={() => void props.onInterrupt()} type="button" aria-label="停止生成">■</button>
            ) : (
              <button className="send-btn" onClick={() => void handleSend()} type="button" aria-label="发送消息">↑</button>
            )}
          </div>

          <div className="composer-signature" aria-hidden="true">zeroxcore</div>
        </div>
      </div>
    </main>
  )
}

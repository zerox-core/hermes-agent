import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'

import type { ReasoningEffort } from '../services/hermes-harness'
import type { AssistantSession, CloudEnvMode, EndpointKind, LeaseSnapshot, MessageStatusBubble, ModelOption, ProjectItem, QueuedMessageItem, ThemeMode, ToolTraceItem } from '../types/assistant'
import { IconBranch, IconCheck, IconCloud, IconCopy, IconEdit, IconFile, IconFolder, IconImage, IconMonitor, IconPaperclip, IconQueue, IconRefresh, IconSliders, IconSparkle, IconZap } from './Icons'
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
  draftProject: ProjectItem | null
  onClearDraftProject: () => void
  isStreaming: boolean
  queuedItems: QueuedMessageItem[]
  onRemoveQueued: (id: string) => void
  onSteerQueued: (id: string) => void
  activeEndpoint: EndpointKind
  isProjectBoundSession: boolean
  cloudEnvMode: CloudEnvMode
  autoLocalRoute: boolean
  localBridgeEnabled: boolean
  lease: LeaseSnapshot
  onSwitchEndpoint: (target: EndpointKind) => void
  onToggleAutoLocalRoute: () => void
  onToggleLocalBridge: () => void
  onOpenConnectionSettings: () => void
  onTakeoverLease: () => Promise<void>
  models: ModelOption[]
  modelsLoading: boolean
  modelsError: string | null
  globalModel: { provider: string; model: string }
  effectiveModel: { provider: string; model: string }
  isWindowModelOverride: boolean
  effectiveReasoning: ReasoningEffort
  isWindowReasoningOverride: boolean
  onSelectModel: (choice: { provider: string; model: string }, scope: 'window' | 'global') => Promise<void>
  onResetWindowModel: () => Promise<void>
  onRefreshModels: () => Promise<void>
  onReconnectGateway: () => Promise<void>
  onOpenModelManager: () => void
  onSelectReasoning: (effort: ReasoningEffort, scope: 'window' | 'global') => Promise<void>
  onSavePastedAttachment: (filename: string, base64Data: string) => Promise<string>
  onSaveArchiveDoc: (name: string, content: string) => Promise<void>
  onSendMessage: (text: string, mode?: 'queue' | 'steer') => Promise<void>
  onInterrupt: () => Promise<void>
  onRetryMessage: (messageId: string) => Promise<void>
  onEditAndResend: (messageId: string, newText: string) => Promise<void>
  onBranchSession: (fromMessageId?: string) => Promise<void>
  onOpenArtifact: () => void
  onApproveBrief: (sessionId: string) => void
  onDeferBrief: (sessionId: string) => void
}

function StatusBubblePill({ bubble, onRetry }: { bubble: MessageStatusBubble; onRetry?: () => void }) {
  const isLive = bubble.phase === 'thinking' || bubble.phase === 'tool' || bubble.phase === 'streaming' || bubble.phase === 'compacting'
  return (
    <div className={`status-bubble phase-${bubble.phase}`}>
      <span className={`status-bubble-dot ${isLive ? 'pulse' : ''}`} />
      <span className="status-bubble-label">{bubble.label}</span>
      {bubble.detail && <span className="status-bubble-detail">{bubble.detail}</span>}
      {bubble.phase === 'error' && onRetry && (
        <button className="status-bubble-retry" onClick={onRetry} type="button">
          重试
        </button>
      )}
    </div>
  )
}

function ThinkingFold({ content, streaming }: { content: string; streaming?: boolean }) {
  const [open, setOpen] = useState(Boolean(streaming))
  useEffect(() => {
    if (!streaming) setOpen(false)
  }, [streaming])

  return (
    <div className="thinking-card">
      <button className="tool-trace-toggle" onClick={() => setOpen(v => !v)} type="button">
        <IconSparkle size={13} />
        <span>{streaming ? '深度思考中…' : `已深度思考（${content.length} 字）`}</span>
        <span className="tool-trace-caret">{open ? '▴' : '▾'}</span>
      </button>
      {open && <div className="thinking-body">{content}</div>}
    </div>
  )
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
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false)
  const [modelScope, setModelScope] = useState<'window' | 'global'>('window')
  const [modelQuery, setModelQuery] = useState('')
  const [modelProvider, setModelProvider] = useState<string>('all')
  const [reasoningOpen, setReasoningOpen] = useState(false)
  const [reasoningScope, setReasoningScope] = useState<'window' | 'global'>('window')
  const [envPopoverOpen, setEnvPopoverOpen] = useState(false)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editingDraft, setEditingDraft] = useState('')
  const [busySendMode, setBusySendMode] = useState<'queue' | 'steer'>('queue')
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const lastMsg = props.session?.messages[props.session.messages.length - 1]
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const distToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    if (distToBottom < 180) {
      el.scrollTop = el.scrollHeight
    }
  }, [props.session?.id, props.session?.messages.length, lastMsg?.intro, lastMsg?.thinking, lastMsg?.statusBubble?.label])

  const copyText = (id: string, text: string) => {
    if (!text) return
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedId(id)
      window.setTimeout(() => setCopiedId(prev => (prev === id ? null : prev)), 1500)
    })
  }

  const modelProviders = useMemo(() => {
    const counts = new Map<string, number>()
    for (const m of props.models) {
      counts.set(m.provider, (counts.get(m.provider) ?? 0) + 1)
    }
    return Array.from(counts.entries()).map(([slug, count]) => ({ slug, count }))
  }, [props.models])

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase()
    return props.models.filter(m => {
      if (modelProvider !== 'all' && m.provider !== modelProvider) return false
      if (!q) return true
      return m.model.toLowerCase().includes(q) || m.provider.toLowerCase().includes(q)
    })
  }, [props.models, modelProvider, modelQuery])

  const activeModelTarget = modelScope === 'window' ? props.effectiveModel : props.globalModel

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

  const handleSend = async (override?: string, explicitMode?: 'queue' | 'steer') => {
    const baseText = (override ?? input).trim()
    if (!baseText && attachments.length === 0) return
    const attLines = attachments.map(a => `[已附带文件: ${a.name} -> ${a.savedPath}]`)
    const finalText = [...attLines, baseText || '请帮我阅读并整理以上内容'].join('\n')
    setInput('')
    setAttachments([])
    await props.onSendMessage(finalText, explicitMode ?? busySendMode)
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

      {props.activeEndpoint === 'cloud' && props.lease.readOnly && !props.lease.heldByMe && (
        <div className="handover-banner">
          <span>当前云端主助手正由其他端持有主控租约，桌面端处于只读同步态</span>
          <button className="btn-takeover" onClick={() => void props.onTakeoverLease()} type="button">
            接管到桌面
          </button>
        </div>
      )}

      {props.session && (
        <div className="session-context-bar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span className="session-context-title">{props.session.title}</span>
            <span className={`channel-pill ${props.session.channel === '本地' ? 'local' : ''}`}>{props.session.channel}</span>
            {props.isStreaming && (
              <span className="status-bubble phase-streaming" style={{ padding: '2px 8px', fontSize: 11 }}>
                <span className="status-bubble-dot pulse" />
                <span>流式输出中</span>
              </span>
            )}
          </div>
          <button
            className="msg-action-btn"
            onClick={() => void props.onBranchSession()}
            title="从当前会话创建独立分支继续探索"
            type="button"
          >
            <IconBranch size={13} />
            <span>创建分支</span>
          </button>
        </div>
      )}

      <div className="chat-scroll" ref={scrollRef}>
        <div className="chat-inner">
          {!props.session ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20, paddingTop: 20 }}>
              <div className="horizons-hero">
                <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--accent-clay)', marginBottom: 8 }}>HORIZONS · {props.theme === 'dark' ? '深空' : '林居'}</div>
                <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>你好，今天想让 Hermes 帮你处理什么？</h1>
                <p style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>日常沟通与长期陪伴推荐进左栏置顶的「主助手」，专题任务、资料整理或本机项目工作可在这里新开窗口。</p>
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
              m.isSystemNotice ? (
                <div key={m.id} className="branch-divider">
                  <span className="branch-divider-line" />
                  <span className="branch-divider-pill">
                    <IconBranch size={12} />
                    <span>{m.intro ?? m.text}</span>
                  </span>
                  <span className="branch-divider-line" />
                </div>
              ) : m.role === 'user' ? (
                <div key={m.id} className="msg-user-wrap">
                  {editingMsgId === m.id ? (
                    <div className="msg-edit-box">
                      <textarea
                        className="field-textarea"
                        style={{ minHeight: 64 }}
                        value={editingDraft}
                        onChange={e => setEditingDraft(e.target.value)}
                      />
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                        <button className="btn-secondary" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => setEditingMsgId(null)} type="button">
                          取消
                        </button>
                        <button
                          className="btn-primary"
                          style={{ padding: '4px 12px', fontSize: 11.5 }}
                          disabled={!editingDraft.trim() || props.isStreaming}
                          onClick={() => {
                            const txt = editingDraft.trim()
                            setEditingMsgId(null)
                            if (txt) void props.onEditAndResend(m.id, txt)
                          }}
                          type="button"
                        >
                          重新发送
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="msg-user-row"><div className="msg-user-bubble">{m.text}</div></div>
                      <div className="msg-user-actions">
                        <button className="msg-action-btn" onClick={() => copyText(m.id, m.text ?? '')} title="复制消息" type="button">
                          {copiedId === m.id ? <IconCheck size={12} /> : <IconCopy size={12} />}
                          <span>{copiedId === m.id ? '已复制' : '复制'}</span>
                        </button>
                        <button
                          className="msg-action-btn"
                          disabled={props.isStreaming}
                          onClick={() => {
                            setEditingMsgId(m.id)
                            setEditingDraft(m.text ?? '')
                          }}
                          title="编辑并重新发送"
                          type="button"
                        >
                          <IconEdit size={12} />
                          <span>编辑</span>
                        </button>
                        <button
                          className="msg-action-btn"
                          disabled={props.isStreaming}
                          onClick={() => void props.onBranchSession(m.id)}
                          title="从这条消息处创建新分支"
                          type="button"
                        >
                          <IconBranch size={12} />
                          <span>分支</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div key={m.id} className="msg-assistant">
                  {m.statusBubble && (
                    <StatusBubblePill
                      bubble={m.statusBubble}
                      onRetry={m.statusBubble.phase === 'error' ? () => void props.onRetryMessage(m.id) : undefined}
                    />
                  )}
                  {m.thinking && m.thinking.trim().length > 0 && (
                    <ThinkingFold content={m.thinking} streaming={m.streaming} />
                  )}
                  {m.tools && m.tools.length > 0 && <CollapsibleToolTrace tools={m.tools} />}
                  {(m.intro || m.text || (m.bullets && m.bullets.length > 0)) && (
                    <div className={`assistant-prose ${m.streaming ? 'is-streaming' : ''}`}>
                      <MarkdownBody content={m.intro ?? m.text ?? ''} />
                      {m.streaming && <span className="stream-cursor" aria-hidden="true" />}
                      {m.bullets && <ul>{m.bullets.map((b, idx) => <li key={idx}><strong>{b.lead}</strong> — {b.text}</li>)}</ul>}
                    </div>
                  )}
                  {!m.streaming && (m.intro || m.text) && (
                    <div className="msg-actions-row">
                      <button
                        className="msg-action-btn"
                        onClick={() => copyText(m.id, m.intro ?? m.text ?? '')}
                        title="复制回复"
                        type="button"
                      >
                        {copiedId === m.id ? <IconCheck size={12} /> : <IconCopy size={12} />}
                        <span>{copiedId === m.id ? '已复制' : '复制'}</span>
                      </button>
                      <button
                        className="msg-action-btn"
                        disabled={props.isStreaming}
                        onClick={() => void props.onRetryMessage(m.id)}
                        title="重新生成本条回复"
                        type="button"
                      >
                        <IconRefresh size={12} />
                        <span>重试</span>
                      </button>
                      <button
                        className="msg-action-btn"
                        disabled={props.isStreaming}
                        onClick={() => void props.onBranchSession(m.id)}
                        title="从此处分叉新会话继续探索"
                        type="button"
                      >
                        <IconBranch size={12} />
                        <span>分支</span>
                      </button>
                      {(m.intro ?? m.text ?? '').length > 80 && (
                        <button
                          className="msg-action-btn"
                          onClick={() => {
                            const title = `复盘_${new Date().toISOString().slice(0, 10)}_${m.id.slice(-4)}.md`
                            void props.onSaveArchiveDoc(title, m.intro ?? m.text ?? '')
                          }}
                          type="button"
                        >
                          <IconFile size={12} />
                          <span>存资料库</span>
                        </button>
                      )}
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
                          <div className="artifact-icon"><IconFile size={17} /></div>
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
          {props.queuedItems.length > 0 && (
            <div className="queue-tray">
              <div className="queue-tray-head">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  <IconQueue size={12} />
                  <span>待发送队列（{props.queuedItems.length}）· 当前回复完成后依次自动执行</span>
                </span>
              </div>
              {props.queuedItems.map((q, idx) => (
                <div key={q.id} className="queue-item-row">
                  <span className="queue-idx">{idx + 1}</span>
                  <span className="queue-item-text" title={q.text}>{q.text}</span>
                  <button
                    className="queue-act-btn steer"
                    onClick={() => props.onSteerQueued(q.id)}
                    title="中断当前生成并立即执行此条"
                    type="button"
                  >
                    <IconZap size={11} />
                    <span>插队</span>
                  </button>
                  <button
                    className="queue-act-btn"
                    onClick={() => props.onRemoveQueued(q.id)}
                    title="移出队列"
                    type="button"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
          {!props.session && props.draftProject && (
            <div className="draft-route-bar">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <IconFolder size={13} />
                <span>新会话已绑定项目：{props.draftProject.name}（{props.draftProject.path}）</span>
              </span>
              <button className="draft-route-toggle" onClick={props.onClearDraftProject} type="button">
                取消绑定
              </button>
            </div>
          )}
          {attachments.length > 0 && (
            <div className="attachment-strip">
              {attachments.map(att => (
                <div key={att.id} className="attachment-chip">
                  {att.previewUrl && <img className="attachment-thumb" src={att.previewUrl} alt={att.name} />}
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    {att.kind === 'article' ? <IconFile size={12} /> : att.kind === 'image' ? <IconImage size={12} /> : <IconPaperclip size={12} />}
                    <span>{att.name}</span>
                  </span>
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
              <div style={{ position: 'relative' }}>
                <button
                  className={`composer-model-pill ${props.isWindowModelOverride ? 'override' : ''}`}
                  onClick={() => {
                    const next = !modelPopoverOpen
                    setModelPopoverOpen(next)
                    setReasoningOpen(false)
                    setEnvPopoverOpen(false)
                    if (next && props.models.length === 0 && !props.modelsLoading) {
                      void props.onRefreshModels()
                    }
                  }}
                  type="button"
                  data-tooltip="快速切换模型，或进入模型与提供商管理"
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

                {modelPopoverOpen && (
                  <div className="model-quick-popover">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 8 }}>
                      <div className="model-scope-seg" style={{ flex: 1 }}>
                        <button
                          className={`model-scope-btn ${modelScope === 'window' ? 'active' : ''}`}
                          style={{ flex: 1, padding: '4px 8px', fontSize: 11.5 }}
                          onClick={() => setModelScope('window')}
                          type="button"
                        >
                          仅本窗口
                        </button>
                        <button
                          className={`model-scope-btn ${modelScope === 'global' ? 'active' : ''}`}
                          style={{ flex: 1, padding: '4px 8px', fontSize: 11.5 }}
                          onClick={() => setModelScope('global')}
                          type="button"
                        >
                          全局默认
                        </button>
                      </div>
                      {props.isWindowModelOverride && (
                        <button
                          className="btn-secondary"
                          style={{ padding: '4px 8px', fontSize: 11 }}
                          onClick={() => {
                            void props.onResetWindowModel()
                            setModelPopoverOpen(false)
                          }}
                          type="button"
                        >
                          恢复默认
                        </button>
                      )}
                    </div>

                    <input
                      className="search-input"
                      style={{ marginBottom: 6 }}
                      value={modelQuery}
                      onChange={e => setModelQuery(e.target.value)}
                      placeholder="快速筛选模型…"
                    />

                    {modelProviders.length > 1 && (
                      <div className="provider-tabs" style={{ marginBottom: 6 }}>
                        <button
                          className={`provider-tab ${modelProvider === 'all' ? 'active' : ''}`}
                          onClick={() => setModelProvider('all')}
                          type="button"
                        >
                          全部 <span className="provider-count">{props.models.length}</span>
                        </button>
                        {modelProviders.map(p => (
                          <button
                            key={p.slug}
                            className={`provider-tab ${modelProvider === p.slug ? 'active' : ''}`}
                            onClick={() => setModelProvider(p.slug)}
                            type="button"
                          >
                            {p.slug} <span className="provider-count">{p.count}</span>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="model-quick-list">
                      {props.modelsLoading && props.models.length === 0 ? (
                        <div style={{ padding: 14, textAlign: 'center', fontSize: 12, color: 'var(--text-secondary)' }}>
                          正在拉取模型列表…
                        </div>
                      ) : props.modelsError && props.models.length === 0 ? (
                        <div style={{ padding: 12, textAlign: 'center', fontSize: 12, color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}>
                          <span>拉取失败：{props.modelsError}</span>
                          <button className="btn-primary" style={{ padding: '4px 10px', fontSize: 11.5 }} onClick={() => void props.onReconnectGateway()} type="button">
                            重连本地网关
                          </button>
                        </div>
                      ) : filteredModels.length === 0 ? (
                        <div style={{ padding: 12, textAlign: 'center', fontSize: 12, color: 'var(--text-tertiary)' }}>
                          无匹配模型
                        </div>
                      ) : (
                        filteredModels.map(m => {
                          const key = `${m.provider}/${m.model}`
                          const isSel = activeModelTarget.model === m.model && (!activeModelTarget.provider || activeModelTarget.provider === m.provider)
                          const isGlob = props.globalModel.model === m.model && (!props.globalModel.provider || props.globalModel.provider === m.provider)
                          return (
                            <button
                              key={key}
                              className={`pop-item ${isSel ? 'active' : ''}`}
                              style={{ padding: '6px 9px' }}
                              onClick={() => {
                                void props.onSelectModel({ provider: m.provider, model: m.model }, modelScope)
                                setModelPopoverOpen(false)
                              }}
                              type="button"
                            >
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600, fontSize: 12.5 }}>
                                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.model}</span>
                                  {isGlob && <span className="model-tag-pill">默认</span>}
                                </div>
                                <div style={{ fontSize: 10.5, color: 'var(--text-tertiary)' }}>{m.provider}</div>
                              </div>
                              {isSel && <span style={{ color: 'var(--accent-blue)', fontWeight: 700 }}>✓</span>}
                            </button>
                          )
                        })
                      )}
                    </div>

                    <div className="model-quick-footer">
                      <button
                        className="btn-secondary"
                        style={{ padding: '5px 10px', fontSize: 11.5 }}
                        onClick={() => void props.onRefreshModels()}
                        type="button"
                      >
                        刷新目录
                      </button>
                      <button
                        className="btn-primary"
                        style={{ flex: 1, padding: '5px 10px', fontSize: 11.5, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
                        onClick={() => {
                          setModelPopoverOpen(false)
                          props.onOpenModelManager()
                        }}
                        type="button"
                      >
                        <IconSliders size={13} />
                        <span>管理模型与提供商</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div style={{ position: 'relative' }}>
                <button
                  className={`composer-model-pill ${props.isWindowReasoningOverride ? 'override' : ''}`}
                  onClick={() => {
                    setReasoningOpen(v => !v)
                    setModelPopoverOpen(false)
                    setEnvPopoverOpen(false)
                  }}
                  type="button"
                  data-tooltip="切换当前窗口或全局推理强度"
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

              <div style={{ position: 'relative' }}>
                {props.isProjectBoundSession ? (
                  <button
                    className="composer-model-pill env-pill-locked"
                    onClick={() => {
                      setEnvPopoverOpen(false)
                      props.onSwitchEndpoint('cloud')
                    }}
                    type="button"
                    data-tooltip="当前项目在本机执行，项目笔记保存在本机"
                  >
                    <IconFolder size={12} />
                    <span className="composer-model-name">本机目录</span>
                    <span className="composer-model-scope">仅本地</span>
                  </button>
                ) : (
                  <>
                    <button
                      className={`composer-model-pill ${props.activeEndpoint === 'cloud' ? 'env-pill-cloud' : ''}`}
                      onClick={() => {
                        setEnvPopoverOpen(v => !v)
                        setModelPopoverOpen(false)
                        setReasoningOpen(false)
                      }}
                      type="button"
                      data-tooltip="切换本机网关 / 云端 Hub 执行环境与智能本地路由"
                    >
                      {props.activeEndpoint === 'cloud' ? <IconCloud size={13} /> : <IconMonitor size={13} />}
                      <span className="composer-model-name">
                        {props.activeEndpoint === 'cloud' ? '云端 Hub' : '本地网关'}
                      </span>
                      {props.activeEndpoint === 'cloud' && (
                        <span className={`composer-model-scope ${props.cloudEnvMode === 'local_only' ? 'override' : ''}`}>
                          {props.cloudEnvMode === 'local_only' ? '隔离' : props.cloudEnvMode === 'sandbox' ? '沙盒' : '生产'}
                        </span>
                      )}
                      <span className="composer-model-caret">▾</span>
                    </button>

                    {envPopoverOpen && (
                      <div className="env-popover">
                        <div style={{ fontSize: 11.5, fontWeight: 600, color: 'var(--text-secondary)', padding: '2px 4px 6px' }}>
                          执行环境（主助手 / 自由会话）
                        </div>
                        <button
                          className={`pop-item ${props.activeEndpoint === 'local' ? 'active' : ''}`}
                          onClick={() => {
                            props.onSwitchEndpoint('local')
                            setEnvPopoverOpen(false)
                          }}
                          type="button"
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <IconMonitor size={14} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 600 }}>本地网关</div>
                              <div style={{ fontSize: 11, color: 'var(--text-tertiary)', fontWeight: 400 }}>直连本机 · 全量本地工具与 MCP</div>
                            </div>
                          </div>
                          {props.activeEndpoint === 'local' && <span>✓</span>}
                        </button>
                        <button
                          className={`pop-item ${props.activeEndpoint === 'cloud' ? 'active' : ''}`}
                          onClick={() => {
                            props.onSwitchEndpoint('cloud')
                            setEnvPopoverOpen(false)
                          }}
                          type="button"
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <IconCloud size={14} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 600 }}>
                                云端 Hub
                                <span className="model-tag-pill" style={{ marginLeft: 6 }}>
                                  {props.cloudEnvMode === 'local_only' ? '开发隔离' : props.cloudEnvMode === 'sandbox' ? '测试沙盒' : '生产'}
                                </span>
                              </div>
                              <div style={{ fontSize: 11, color: 'var(--text-tertiary)', fontWeight: 400 }}>与飞书 / Android / Web 同步主助手</div>
                            </div>
                          </div>
                          {props.activeEndpoint === 'cloud' && <span>✓</span>}
                        </button>

                        <div className="context-menu-sep" style={{ margin: '6px 2px' }} />

                        <div className="perm-row" style={{ padding: '4px 6px' }}>
                          <div>
                            <div style={{ fontWeight: 500, fontSize: 12 }}>本地需求自动切回本机</div>
                            <div style={{ fontSize: 10.5, color: 'var(--text-tertiary)' }}>云端下识别到盘符/本地文件/进程时自动走本机</div>
                          </div>
                          <button
                            className={`switch ${props.autoLocalRoute ? 'on' : ''}`}
                            onClick={props.onToggleAutoLocalRoute}
                            type="button"
                            aria-label="本地需求自动切回本机"
                          />
                        </div>

                        <div className="perm-row" style={{ padding: '4px 6px' }}>
                          <div>
                            <div style={{ fontWeight: 500, fontSize: 12 }}>允许云端调度本机</div>
                            <div style={{ fontSize: 10.5, color: 'var(--text-tertiary)' }}>Local Bridge · 飞书/手机可遥控本机干活</div>
                          </div>
                          <button
                            className={`switch ${props.localBridgeEnabled ? 'on' : ''}`}
                            onClick={props.onToggleLocalBridge}
                            type="button"
                            aria-label="允许云端调度本机"
                          />
                        </div>

                        <div className="model-quick-footer" style={{ marginTop: 6 }}>
                          <button
                            className="btn-secondary"
                            style={{ width: '100%', padding: '5px 10px', fontSize: 11.5 }}
                            onClick={() => {
                              setEnvPopoverOpen(false)
                              props.onOpenConnectionSettings()
                            }}
                            type="button"
                          >
                            配置双端与云端 Hub 连接…
                          </button>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
            {props.isStreaming && (
              <div className="composer-controls-right">
                <div className="queue-mode-seg" role="group" aria-label="运行中发送方式">
                  <button
                    className={`queue-mode-btn ${busySendMode === 'queue' ? 'active' : ''}`}
                    onClick={() => setBusySendMode('queue')}
                    data-tooltip="新消息先进入等待队列，等当前回复完成后自动发送"
                    type="button"
                  >
                    <IconQueue size={11} />
                    <span>排队等待</span>
                  </button>
                  <button
                    className={`queue-mode-btn steer ${busySendMode === 'steer' ? 'active' : ''}`}
                    onClick={() => setBusySendMode('steer')}
                    data-tooltip="在当前任务的下一个安全点原生注入纠偏指令，保留已完成进度并顺势调整方向"
                    type="button"
                  >
                    <IconZap size={11} />
                    <span>插队纠偏</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="composer-bar">
            <input
              className="composer-input"
              value={input}
              onChange={e => setInput(e.target.value)}
              onPaste={handlePaste}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void handleSend() } }}
              placeholder={
                props.isStreaming
                  ? busySendMode === 'queue'
                    ? '输入下一条任务（回车加入等待队列）…'
                    : '输入新指令（回车立即中断并插队发送）…'
                  : '说点什么，或直接粘贴截图 / 拖入文档长文…'
              }
            />
            {props.isStreaming && (
              <button className="stop-btn" onClick={() => void props.onInterrupt()} type="button" data-tooltip="停止当前生成" aria-label="停止生成">■</button>
            )}
            <button
              className="send-btn"
              onClick={() => void handleSend()}
              type="button"
              data-tooltip={props.isStreaming ? (busySendMode === 'queue' ? '加入等待队列' : '原生注入插队纠偏') : '发送消息'}
              aria-label="发送消息"
            >
              {props.isStreaming && busySendMode === 'queue' ? <IconQueue size={15} /> : props.isStreaming && busySendMode === 'steer' ? <IconZap size={15} /> : '↑'}
            </button>
          </div>

          <div className="composer-signature" aria-hidden="true">zeroxcore</div>
        </div>
      </div>
    </main>
  )
}

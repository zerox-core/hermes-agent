import { useState } from 'react'

import type { AssistantSession, EndpointKind, LeaseSnapshot, ThemeMode } from '../types/assistant'

interface ChatViewProps {
  session: AssistantSession | null
  theme: ThemeMode
  endpoint: EndpointKind
  draftEndpoint: EndpointKind
  lease: LeaseSnapshot
  onToggleDraftEndpoint: () => void
  onTakeoverLease: () => void
  onSendMessage: (text: string) => Promise<void>
  onOpenArtifact: () => void
  onApproveBrief: (sessionId: string) => void
  onDeferBrief: (sessionId: string) => void
}

function TokenHeatmap({ theme }: { theme: ThemeMode }) {
  const cols = 38
  const rows = 7
  const cell = 11
  const gap = 3
  const palette = theme === 'dark' ? ['#262624', '#4d3227', '#7c4732', '#b5613e', '#e48358'] : ['#edeade', '#f2d4c6', '#e6ad93', '#d6825c', '#c75f3d']
  const rects: Array<{ x: number; y: number; fill: string }> = []
  for (let c = 0; c < cols; c++) {
    for (let r = 0; r < rows; r++) {
      const level = (c * 7 + r * 3) % 11 === 0 ? 4 : (c * 5 + r * 2) % 7 === 0 ? 3 : (c + r) % 4 === 0 ? 2 : (c + r) % 3 === 0 ? 1 : 0
      rects.push({ x: c * (cell + gap), y: r * (cell + gap), fill: palette[level] })
    }
  }
  return (
    <svg viewBox={`0 0 ${cols * (cell + gap) - gap} ${rows * (cell + gap) - gap}`} style={{ width: '100%', height: 'auto', display: 'block' }} role="img" aria-label="近期活跃热力图">
      {rects.map((item, idx) => <rect key={idx} x={item.x} y={item.y} width={cell} height={cell} rx="2.5" fill={item.fill} />)}
    </svg>
  )
}

export function ChatView(props: ChatViewProps) {
  const [input, setInput] = useState('')
  const showReadOnlyBanner = props.endpoint === 'cloud' && props.lease.readOnly && (!props.session || props.session.id === 'main')

  const handleSend = async (override?: string) => {
    const text = (override ?? input).trim()
    if (!text) return
    setInput('')
    await props.onSendMessage(text)
  }

  return (
    <main className="chat-main">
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
                <p style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>云端对话零本地进程占用；日常闲聊推荐直接进左栏置顶的「主助手」，专题任务或本机隐私文件可在这里新开会话。</p>
                <div className="quick-prompts">
                  {['帮我汇总今天飞书和手机端的重点事项', '按昨晚的想法起草一份精简版方案大纲', '提醒我今晚 18:00 备份重要文件'].map(prompt => (
                    <button key={prompt} className="quick-chip" onClick={() => void handleSend(prompt)} type="button">{prompt}</button>
                  ))}
                </div>
              </div>
              <div className="heatmap-card" style={{ padding: '15px 17px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10, fontSize: 12.5 }}>
                  <span style={{ fontWeight: 600 }}>近期助手活跃度（仅在空白新会话展示）</span>
                  <span style={{ color: 'var(--text-secondary)' }}>发送第一条消息后自动收起</span>
                </div>
                <TokenHeatmap theme={props.theme} />
              </div>
            </div>
          ) : (
            props.session.messages.map(m =>
              m.role === 'user' ? (
                <div key={m.id} className="msg-user-row"><div className="msg-user-bubble">{m.text}</div></div>
              ) : (
                <div key={m.id} className="msg-assistant">
                  {m.tools && m.tools.length > 0 && (
                    <div className="tool-trace">
                      {m.tools.map((t, idx) => (
                        <div key={idx} className="tool-row">
                          <span className="tool-check">✓</span>
                          <span className="tool-name">{t.name}</span>
                          <span>{t.detail}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="assistant-prose">
                    <p>{m.intro ?? m.text}</p>
                    {m.bullets && <ul>{m.bullets.map((b, idx) => <li key={idx}><strong>{b.lead}</strong> — {b.text}</li>)}</ul>}
                  </div>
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
                          <button className="btn-approve" onClick={() => props.onApproveBrief(props.session!.id)} type="button">批准并发送至飞书</button>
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
              <span>{props.draftEndpoint === 'cloud' ? '新会话默认发往：云端 · 个人助理（四端同步）' : '新会话默认发往：本地隐私会话（仅本机网关）'}</span>
              <button className="draft-route-toggle" onClick={props.onToggleDraftEndpoint} type="button">
                {props.draftEndpoint === 'cloud' ? '切为本地隐私会话' : '切回云端同步'}
              </button>
            </div>
          )}
          <div className="composer-bar">
            <input
              className="composer-input"
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void handleSend() } }}
              placeholder="说点什么..."
            />
            <button className="send-btn" onClick={() => void handleSend()} type="button" aria-label="发送消息">↑</button>
          </div>
        </div>
      </div>
    </main>
  )
}

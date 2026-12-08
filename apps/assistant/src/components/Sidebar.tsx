import type { AssistantSession, DeviceId, DeviceInfo, TodayTask } from '../types/assistant'

interface SidebarProps {
  mobileOpen: boolean
  todayTasks: TodayTask[]
  sessions: AssistantSession[]
  activeSessionId: string | null
  searchQuery: string
  collapsedGroups: Record<string, boolean>
  devices: DeviceInfo[]
  deviceFilter: DeviceId | null
  onToggleToday: (id: string) => void
  onJumpSession: (id: string) => void
  onDeleteSession: (id: string) => Promise<void>
  onNewSession: () => void
  onSearchChange: (q: string) => void
  onToggleGroup: (group: string) => void
  onSelectDeviceFilter: (id: DeviceId | null) => void
}

export function Sidebar(props: SidebarProps) {
  const doneCount = props.todayTasks.filter(t => t.done).length
  const totalCount = Math.max(props.todayTasks.length, 1)
  const dashOffset = 131.95 * (1 - doneCount / totalCount)

  const activeDevice = props.devices.find(d => d.id === props.deviceFilter) ?? null
  const q = props.searchQuery.trim().toLowerCase()

  const grouped = new Map<string, AssistantSession[]>()
  for (const s of props.sessions) {
    if (s.pinned) continue
    if (activeDevice && s.channel !== activeDevice.channel) continue
    if (q && !s.title.toLowerCase().includes(q) && !s.subtitle.toLowerCase().includes(q) && !s.group.toLowerCase().includes(q)) continue
    const list = grouped.get(s.group) ?? []
    list.push(s)
    grouped.set(s.group, list)
  }

  return (
    <aside className={`sidebar ${props.mobileOpen ? 'mobile-open' : ''}`}>
      <div className="today-card">
        <div className="ring-wrap">
          <svg viewBox="0 0 52 52">
            <circle cx="26" cy="26" r="21" fill="none" stroke="var(--bg-elevated)" strokeWidth="5" />
            <circle cx="26" cy="26" r="21" fill="none" stroke="var(--accent-blue)" strokeWidth="5" strokeLinecap="round" strokeDasharray="131.95" strokeDashoffset={dashOffset} />
          </svg>
          <div className="ring-label">{doneCount}/{props.todayTasks.length}</div>
        </div>
        <div className="today-meta">
          <div className="today-title-row">
            <span className="today-title">今日调度</span>
            <span className="today-sub">{new Date().toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}</span>
          </div>
          <div className="today-list">
            {props.todayTasks.map(task => (
              <div key={task.id} className={`today-row ${task.done ? 'done' : ''}`}>
                <button className="today-check-btn" onClick={() => props.onToggleToday(task.id)} type="button" aria-label="切换完成状态">{task.done ? '✓' : ''}</button>
                <button className="today-text-btn" onClick={() => props.onJumpSession(task.sessionId)} type="button">{task.text}</button>
              </div>
            ))}
          </div>
        </div>
      </div>

      <button className="new-session-btn" onClick={props.onNewSession} type="button">＋ 新会话</button>

      <button className={`pinned-main ${props.activeSessionId === 'main' ? 'active' : ''}`} onClick={() => props.onJumpSession('main')} type="button">
        <span className="pinned-orb">✦</span>
        <span className="session-info">
          <div className="session-title">主助手 · 随时问</div>
          <div className="session-sub">与手机 / 飞书 / 网页实时同步</div>
        </span>
        <span className="channel-pill main">跨端</span>
      </button>

      <div className="search-box">
        <input className="search-input" value={props.searchQuery} onChange={e => props.onSearchChange(e.target.value)} placeholder="搜索会话 / 记忆" />
      </div>

      {activeDevice && (
        <div className="filter-pill-bar">
          <span>按来源筛选：{activeDevice.label}</span>
          <button onClick={() => props.onSelectDeviceFilter(null)} type="button" style={{ fontWeight: 600 }}>清除</button>
        </div>
      )}

      <div className="session-scroll">
        {Array.from(grouped.entries()).map(([groupName, list]) => {
          const collapsed = Boolean(props.collapsedGroups[groupName])
          return (
            <div key={groupName}>
              <button className="group-header" onClick={() => props.onToggleGroup(groupName)} type="button">
                <span>{collapsed ? '▸ ' : '▾ '}{groupName}</span>
                <span className="group-count">{list.length}</span>
              </button>
              {!collapsed && (
                <div className="session-list">
                  {list.map(s => (
                    <div key={s.id} className={`session-row-wrap ${props.activeSessionId === s.id ? 'active' : ''} ${s.status === 'suspended' ? 'dimmed' : ''}`}>
                      <button className="session-row-main" onClick={() => props.onJumpSession(s.id)} type="button">
                        <span className="state-icon">
                          {s.status === 'running' ? <span className="spinner-ring" /> :
                            s.status === 'waiting' ? <span className="dot dot-amber" /> :
                              s.status === 'suspended' ? <span className="hollow-dot" /> :
                                s.status === 'paused' ? <span className="dot dot-muted" /> :
                                  <span className="dot dot-green" />}
                        </span>
                        <span className="session-info">
                          <div className="session-title">{s.title}</div>
                          <div className={`session-sub ${s.status === 'waiting' ? 'warn' : ''}`}>{s.subtitle}</div>
                        </span>
                        <span className={`channel-pill ${s.channel === '本地' ? 'local' : ''}`}>{s.channel}</span>
                      </button>
                      <button
                        className="session-delete-btn"
                        title="删除此会话"
                        aria-label={`删除会话 ${s.title}`}
                        onClick={e => {
                          e.stopPropagation()
                          void props.onDeleteSession(s.id)
                        }}
                        type="button"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div className="device-dock">
        <div className="device-grid">
          {props.devices.map(d => {
            const active = props.deviceFilter ? props.deviceFilter === d.id : d.id === 'desktop'
            return (
              <button key={d.id} className={`device-btn ${active ? 'active' : ''}`} onClick={() => props.onSelectDeviceFilter(props.deviceFilter === d.id ? null : d.id)} type="button">
                <span className="device-icon-box">{d.id === 'desktop' ? '🖥' : d.id === 'web' ? '🌐' : d.id === 'feishu' ? '💬' : '📱'}</span>
                <span>{d.label}</span>
              </button>
            )
          })}
        </div>
        <div className="sync-dash" />
        <div className="device-footer">
          <span className="dot dot-green" />
          <span>{activeDevice ? activeDevice.detail : '点击端图标可按来源筛选 · 四端已同步'}</span>
        </div>
      </div>
    </aside>
  )
}

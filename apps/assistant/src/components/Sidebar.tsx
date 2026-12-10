import { useState } from 'react'

import type { AssistantSession, DeviceId, DeviceInfo, ProjectItem, TodayTask } from '../types/assistant'

interface SidebarProps {
  mobileOpen: boolean
  todayTasks: TodayTask[]
  projects: ProjectItem[]
  draftProjectId: string | null
  sessions: AssistantSession[]
  activeSessionId: string | null
  searchQuery: string
  collapsedGroups: Record<string, boolean>
  devices: DeviceInfo[]
  deviceFilter: DeviceId | null
  onToggleToday: (id: string) => void
  onOpenCronSettings: () => void
  onJumpSession: (id: string) => void
  onDeleteSession: (id: string) => Promise<void>
  onDeleteSessionGroup: (ids: string[], groupLabel: string) => Promise<void>
  onNewSession: () => void
  onCreateProject: () => void
  onEditProject: (project: ProjectItem) => void
  onDeleteProject: (projectId: string) => Promise<void>
  onNewSessionInProject: (projectId: string) => void
  onSearchChange: (q: string) => void
  onToggleGroup: (group: string) => void
  onSelectDeviceFilter: (id: DeviceId | null) => void
}

function normPath(p?: string | null): string {
  return (p ?? '').trim().replace(/[\\/]+$/, '').toLowerCase()
}

export function Sidebar(props: SidebarProps) {
  const [confirmGroupDelete, setConfirmGroupDelete] = useState<string | null>(null)
  const doneCount = props.todayTasks.filter(t => t.done).length
  const totalCount = Math.max(props.todayTasks.length, 1)
  const dashOffset = props.todayTasks.length === 0 ? 131.95 : 131.95 * (1 - doneCount / totalCount)

  const activeDevice = props.devices.find(d => d.id === props.deviceFilter) ?? null
  const q = props.searchQuery.trim().toLowerCase()

  const managedBuckets = new Map<string, AssistantSession[]>()
  for (const p of props.projects) managedBuckets.set(p.id, [])

  const unmanagedGrouped = new Map<string, AssistantSession[]>()
  for (const s of props.sessions) {
    if (s.pinned) continue
    if (activeDevice && s.channel !== activeDevice.channel) continue
    if (q && !s.title.toLowerCase().includes(q) && !s.subtitle.toLowerCase().includes(q) && !s.group.toLowerCase().includes(q)) continue

    const sPath = normPath(s.cwd)
    const matchedProj = props.projects.find(p => {
      const pPath = normPath(p.path)
      if (sPath && pPath && (sPath === pPath || sPath.startsWith(`${pPath}\\`) || sPath.startsWith(`${pPath}/`))) {
        return true
      }
      return s.group.toLowerCase() === p.name.toLowerCase()
    })

    if (matchedProj) {
      managedBuckets.get(matchedProj.id)!.push(s)
    } else {
      const list = unmanagedGrouped.get(s.group) ?? []
      list.push(s)
      unmanagedGrouped.set(s.group, list)
    }
  }

  const renderSessionRow = (s: AssistantSession) => (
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
  )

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
          {props.todayTasks.length === 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 6 }}>
              <span style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>暂无定时调度</span>
              <button className="btn-secondary" style={{ padding: '2px 7px', fontSize: 10.5 }} onClick={props.onOpenCronSettings} type="button">
                配置
              </button>
            </div>
          ) : (
            <div className="today-list">
              {props.todayTasks.map(task => (
                <div key={task.id} className={`today-row ${task.done ? 'done' : ''}`}>
                  <button className="today-check-btn" onClick={() => props.onToggleToday(task.id)} type="button" aria-label="切换完成状态">{task.done ? '✓' : ''}</button>
                  <button className="today-text-btn" onClick={() => props.onJumpSession(task.sessionId)} type="button">{task.text}</button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <button className="new-session-btn" onClick={props.onNewSession} type="button">＋ 新会话</button>

      <button className={`pinned-main ${props.activeSessionId === 'main' ? 'active' : ''}`} onClick={() => props.onJumpSession('main')} type="button">
        <span className="pinned-orb">✦</span>
        <span className="session-info">
          <div className="session-title">主助手 · 随时问</div>
          <div className="session-sub">日常陪伴与跨端记忆入口</div>
        </span>
        <span className="channel-pill main">跨端</span>
      </button>

      <div className="search-box">
        <input className="search-input" value={props.searchQuery} onChange={e => props.onSearchChange(e.target.value)} placeholder="搜索会话 / 项目" />
      </div>

      {activeDevice && (
        <div className="filter-pill-bar">
          <span>按来源筛选：{activeDevice.label}</span>
          <button onClick={() => props.onSelectDeviceFilter(null)} type="button" style={{ fontWeight: 600 }}>清除</button>
        </div>
      )}

      <div className="project-bar">
        <span className="project-bar-title">项目工作区 ({props.projects.length})</span>
        <button className="project-add-btn" onClick={props.onCreateProject} type="button">＋ 新建项目</button>
      </div>

      <div className="session-scroll">
        {props.projects.map(proj => {
          const groupKey = `proj:${proj.id}`
          const collapsed = Boolean(props.collapsedGroups[groupKey])
          const list = managedBuckets.get(proj.id) ?? []
          const isDraftTarget = props.activeSessionId === null && props.draftProjectId === proj.id
          return (
            <div key={proj.id} className={`project-group ${isDraftTarget ? 'active-project' : ''}`}>
              <div className="project-header-row">
                <button
                  className="group-header"
                  style={{ flex: 1, minWidth: 0 }}
                  title={`本机路径：${proj.path}`}
                  onClick={() => props.onToggleGroup(groupKey)}
                  type="button"
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {collapsed ? '▸ ' : '▾ '}📁 {proj.name}
                  </span>
                  <span className="group-count">{list.length}</span>
                </button>
                <div className="project-actions">
                  <button
                    className="project-act-btn"
                    title={`在「${proj.name}」(${proj.path}) 中新开会话`}
                    onClick={() => props.onNewSessionInProject(proj.id)}
                    type="button"
                  >
                    ＋
                  </button>
                  <button
                    className="project-act-btn"
                    title="编辑项目名称/路径"
                    onClick={() => props.onEditProject(proj)}
                    type="button"
                  >
                    ✎
                  </button>
                  <button
                    className="project-act-btn danger"
                    title="移除项目（不删除磁盘目录）"
                    onClick={() => void props.onDeleteProject(proj.id)}
                    type="button"
                  >
                    ×
                  </button>
                </div>
              </div>
              {!collapsed && (
                <div className="session-list">
                  {list.length === 0 ? (
                    <div className="project-empty-hint">
                      <span>{proj.path}</span>
                    </div>
                  ) : (
                    list.map(renderSessionRow)
                  )}
                </div>
              )}
            </div>
          )
        })}

        {Array.from(unmanagedGrouped.entries()).map(([groupName, list]) => {
          const collapsed = Boolean(props.collapsedGroups[groupName])
          const isConfirming = confirmGroupDelete === groupName
          return (
            <div key={groupName}>
              <div className="project-header-row">
                <button
                  className="group-header"
                  style={{ flex: 1, minWidth: 0 }}
                  onClick={() => props.onToggleGroup(groupName)}
                  type="button"
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {collapsed ? '▸ ' : '▾ '}{groupName}
                  </span>
                  <span className="group-count">{list.length}</span>
                </button>
                <div className="project-actions" style={isConfirming ? { opacity: 1 } : undefined}>
                  {isConfirming ? (
                    <>
                      <button
                        className="project-act-btn danger"
                        style={{ width: 'auto', padding: '0 6px', fontSize: 10.5, fontWeight: 600 }}
                        title={`确认删除「${groupName}」下全部 ${list.length} 条会话`}
                        onClick={() => {
                          setConfirmGroupDelete(null)
                          void props.onDeleteSessionGroup(list.map(s => s.id), groupName)
                        }}
                        type="button"
                      >
                        删 {list.length} 条
                      </button>
                      <button
                        className="project-act-btn"
                        style={{ width: 'auto', padding: '0 5px', fontSize: 10.5 }}
                        onClick={() => setConfirmGroupDelete(null)}
                        type="button"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      className="project-act-btn danger"
                      title={`删除「${groupName}」下全部会话`}
                      aria-label={`删除分组 ${groupName}`}
                      onClick={() => setConfirmGroupDelete(groupName)}
                      type="button"
                    >
                      ×
                    </button>
                  )}
                </div>
              </div>
              {!collapsed && (
                <div className="session-list">
                  {list.map(renderSessionRow)}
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
          <span>{activeDevice ? activeDevice.detail : '点击端图标按来源筛选 · 桌面主控已就绪'}</span>
        </div>
      </div>
    </aside>
  )
}

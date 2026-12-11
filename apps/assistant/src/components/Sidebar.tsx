import { useEffect, useState, type MouseEvent as ReactMouseEvent } from 'react'

import type { AssistantSession, DeviceId, DeviceInfo, ProjectItem, TodayTask } from '../types/assistant'
import {
  IconArchive,
  IconBranch,
  IconChat,
  IconCopy,
  IconDownload,
  IconEdit,
  IconFolder,
  IconGlobe,
  IconMonitor,
  IconMore,
  IconPlus,
  IconSmartphone,
  IconTrash
} from './Icons'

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
  onArchiveSession: (id: string, archived: boolean) => Promise<void>
  onRenameSession: (id: string, title: string) => Promise<void>
  onExportSession: (id: string) => Promise<void>
  onBranchSessionById: (id: string) => Promise<void>
  onDeleteSession: (id: string) => Promise<void>
  onDeleteSessionGroup: (ids: string[], groupLabel: string) => Promise<void>
  onNotify: (msg: string) => void
  onNewSession: () => void
  onCreateProject: () => void
  onEditProject: (project: ProjectItem) => void
  onArchiveProject: (projectId: string, archived: boolean) => Promise<void>
  onDeleteProject: (projectId: string, sessionIdsToDelete?: string[]) => Promise<void>
  onNewSessionInProject: (projectId: string) => void
  onSearchChange: (q: string) => void
  onToggleGroup: (group: string) => void
  onSelectDeviceFilter: (id: DeviceId | null) => void
}

type PendingDeleteTarget =
  | { kind: 'project'; project: ProjectItem; sessionIds: string[] }
  | { kind: 'group'; groupName: string; sessionIds: string[] }
  | { kind: 'session'; session: AssistantSession }

interface SessionContextMenuState {
  session: AssistantSession
  x: number
  y: number
}

function normPath(p?: string | null): string {
  return (p ?? '').trim().replace(/[\\/]+$/, '').toLowerCase()
}

export function Sidebar(props: SidebarProps) {
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null)
  const [contextMenu, setContextMenu] = useState<SessionContextMenuState | null>(null)
  const [renamingSession, setRenamingSession] = useState<AssistantSession | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [pendingDelete, setPendingDelete] = useState<PendingDeleteTarget | null>(null)
  const [deleteWithSessions, setDeleteWithSessions] = useState(false)
  const [archivedOpen, setArchivedOpen] = useState(false)

  useEffect(() => {
    if (!openMenuKey && !contextMenu) return
    const close = () => {
      setOpenMenuKey(null)
      setContextMenu(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('click', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [openMenuKey, contextMenu])

  const openSessionContextMenu = (session: AssistantSession, clientX: number, clientY: number) => {
    const menuW = 212
    const menuH = session.cwd ? 292 : 258
    const x = Math.max(8, Math.min(clientX, window.innerWidth - menuW - 8))
    const y = Math.max(8, Math.min(clientY, window.innerHeight - menuH - 8))
    setOpenMenuKey(null)
    setContextMenu({ session, x, y })
  }

  const handleSessionRightClick = (e: ReactMouseEvent, session: AssistantSession) => {
    e.preventDefault()
    e.stopPropagation()
    openSessionContextMenu(session, e.clientX, e.clientY)
  }

  const copyToClipboard = (text: string, label: string) => {
    if (!text) return
    void navigator.clipboard?.writeText(text).then(() => props.onNotify(`已复制${label}`))
  }

  const doneCount = props.todayTasks.filter(t => t.done).length
  const totalCount = Math.max(props.todayTasks.length, 1)
  const dashOffset = props.todayTasks.length === 0 ? 131.95 : 131.95 * (1 - doneCount / totalCount)

  const activeDevice = props.devices.find(d => d.id === props.deviceFilter) ?? null
  const q = props.searchQuery.trim().toLowerCase()

  const activeProjects = props.projects.filter(p => !p.archived)
  const archivedProjects = props.projects.filter(p => Boolean(p.archived))

  const managedBuckets = new Map<string, AssistantSession[]>()
  for (const p of props.projects) managedBuckets.set(p.id, [])

  const unmanagedGrouped = new Map<string, AssistantSession[]>()
  const archivedSessions: AssistantSession[] = []

  for (const s of props.sessions) {
    if (s.pinned) continue
    if (s.archived) {
      if (!q || s.title.toLowerCase().includes(q) || s.group.toLowerCase().includes(q)) {
        archivedSessions.push(s)
      }
      continue
    }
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

  const totalArchivedCount = archivedProjects.length + archivedSessions.length

  const renderSessionRow = (s: AssistantSession) => {
    const isMenuOpen = contextMenu?.session.id === s.id
    return (
      <div
        key={s.id}
        className={`session-row-wrap ${props.activeSessionId === s.id ? 'active' : ''} ${s.status === 'suspended' ? 'dimmed' : ''} ${isMenuOpen ? 'menu-open' : ''}`}
        onContextMenu={e => handleSessionRightClick(e, s)}
      >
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
          className="session-more-btn"
          title="更多操作（右键会话亦可打开）"
          aria-label={`会话 ${s.title} 更多操作`}
          onClick={e => {
            e.stopPropagation()
            const rect = e.currentTarget.getBoundingClientRect()
            openSessionContextMenu(s, rect.right, rect.bottom + 4)
          }}
          type="button"
        >
          <IconMore size={14} />
        </button>
      </div>
    )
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
        <span className="channel-pill main">
          {props.sessions.find(s => s.id === 'main')?.endpoint === 'cloud' ? '跨端 · 云' : '本地'}
        </span>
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
        <span className="project-bar-title">项目工作区 ({activeProjects.length})</span>
        <button className="project-add-btn" onClick={props.onCreateProject} type="button">
          <IconPlus size={12} />
          <span>新建项目</span>
        </button>
      </div>

      <div className="session-scroll">
        {activeProjects.map(proj => {
          const groupKey = `proj:${proj.id}`
          const collapsed = Boolean(props.collapsedGroups[groupKey])
          const list = managedBuckets.get(proj.id) ?? []
          const isDraftTarget = props.activeSessionId === null && props.draftProjectId === proj.id
          const menuOpen = openMenuKey === groupKey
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
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    <span>{collapsed ? '▸' : '▾'}</span>
                    <IconFolder size={13} />
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{proj.name}</span>
                  </span>
                  <span className="group-count">{list.length}</span>
                </button>
                <div className="project-actions" style={menuOpen ? { opacity: 1 } : undefined}>
                  <div className="project-menu-wrap" onClick={e => e.stopPropagation()}>
                    <button
                      className="project-act-btn"
                      title="更多操作（编辑 / 归档 / 删除）"
                      aria-label={`项目 ${proj.name} 更多操作`}
                      onClick={() => setOpenMenuKey(prev => (prev === groupKey ? null : groupKey))}
                      type="button"
                    >
                      <IconMore size={14} />
                    </button>
                    {menuOpen && (
                      <div className="project-menu-pop" role="menu">
                        <div className="project-menu-meta" title={proj.path}>目录：{proj.path}</div>
                        <button
                          className="project-menu-item"
                          onClick={() => {
                            setOpenMenuKey(null)
                            props.onEditProject(proj)
                          }}
                          type="button"
                        >
                          <IconEdit size={13} />
                          <span>编辑名称 / 路径</span>
                        </button>
                        <button
                          className="project-menu-item"
                          onClick={() => {
                            setOpenMenuKey(null)
                            void props.onArchiveProject(proj.id, true)
                          }}
                          type="button"
                        >
                          <IconArchive size={13} />
                          <span>归档项目</span>
                        </button>
                        <button
                          className="project-menu-item danger"
                          onClick={() => {
                            setOpenMenuKey(null)
                            setDeleteWithSessions(false)
                            setPendingDelete({ kind: 'project', project: proj, sessionIds: list.map(s => s.id) })
                          }}
                          type="button"
                        >
                          <IconTrash size={13} />
                          <span>删除项目…</span>
                        </button>
                      </div>
                    )}
                  </div>
                  <button
                    className="project-act-btn primary-act"
                    title={`在「${proj.name}」(${proj.path}) 中新开会话`}
                    onClick={() => props.onNewSessionInProject(proj.id)}
                    type="button"
                  >
                    <IconPlus size={13} />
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
          const menuKey = `grp:${groupName}`
          const menuOpen = openMenuKey === menuKey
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
                <div className="project-actions" style={menuOpen ? { opacity: 1 } : undefined}>
                  <div className="project-menu-wrap" onClick={e => e.stopPropagation()}>
                    <button
                      className="project-act-btn"
                      title={`管理分组「${groupName}」`}
                      aria-label={`分组 ${groupName} 更多操作`}
                      onClick={() => setOpenMenuKey(prev => (prev === menuKey ? null : menuKey))}
                      type="button"
                    >
                      <IconMore size={14} />
                    </button>
                    {menuOpen && (
                      <div className="project-menu-pop" role="menu">
                        <div className="project-menu-meta">分组：{groupName}（{list.length} 条会话）</div>
                        <button
                          className="project-menu-item"
                          onClick={() => {
                            setOpenMenuKey(null)
                            void Promise.all(list.map(s => props.onArchiveSession(s.id, true)))
                          }}
                          type="button"
                        >
                          <IconArchive size={13} />
                          <span>归档全部 {list.length} 条会话</span>
                        </button>
                        <button
                          className="project-menu-item danger"
                          onClick={() => {
                            setOpenMenuKey(null)
                            setPendingDelete({ kind: 'group', groupName, sessionIds: list.map(s => s.id) })
                          }}
                          type="button"
                        >
                          <IconTrash size={13} />
                          <span>删除全部会话…</span>
                        </button>
                      </div>
                    )}
                  </div>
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

        {totalArchivedCount > 0 && (
          <div className="archived-section">
            <button
              className="group-header"
              style={{ width: '100%' }}
              onClick={() => setArchivedOpen(v => !v)}
              type="button"
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <span>{archivedOpen ? '▾' : '▸'}</span>
                <IconArchive size={13} />
                <span>已归档</span>
              </span>
              <span className="group-count">{totalArchivedCount}</span>
            </button>
            {archivedOpen && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 4 }}>
                {archivedProjects.map(proj => {
                  const pSessions = managedBuckets.get(proj.id) ?? []
                  return (
                    <div key={`arch-proj-${proj.id}`} className="archived-item-row">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }} title={proj.path}>
                        <IconFolder size={13} />
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{proj.name}</span>
                      </span>
                      <button
                        className="project-act-btn"
                        style={{ width: 'auto', padding: '0 6px', fontSize: 10.5 }}
                        onClick={() => void props.onArchiveProject(proj.id, false)}
                        type="button"
                      >
                        恢复
                      </button>
                      <button
                        className="project-act-btn danger"
                        title="永久删除项目"
                        onClick={() => {
                          setDeleteWithSessions(false)
                          setPendingDelete({ kind: 'project', project: proj, sessionIds: pSessions.map(s => s.id) })
                        }}
                        type="button"
                      >
                        ×
                      </button>
                    </div>
                  )
                })}
                {archivedSessions.map(s => (
                  <div
                    key={`arch-sess-${s.id}`}
                    className="archived-item-row"
                    onContextMenu={e => handleSessionRightClick(e, s)}
                  >
                    <button
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, textAlign: 'left', color: 'inherit', fontSize: 12 }}
                      onClick={() => props.onJumpSession(s.id)}
                      type="button"
                      title={s.title}
                    >
                      <IconChat size={12} />
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{s.title}</span>
                    </button>
                    <button
                      className="project-act-btn"
                      style={{ width: 'auto', padding: '0 6px', fontSize: 10.5 }}
                      onClick={() => void props.onArchiveSession(s.id, false)}
                      type="button"
                    >
                      恢复
                    </button>
                    <button
                      className="project-act-btn"
                      title="更多操作"
                      onClick={e => {
                        e.stopPropagation()
                        const rect = e.currentTarget.getBoundingClientRect()
                        openSessionContextMenu(s, rect.right, rect.bottom + 4)
                      }}
                      type="button"
                    >
                      <IconMore size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {contextMenu && (
        <div
          className="context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          role="menu"
          onClick={e => e.stopPropagation()}
        >
          <div className="context-menu-head">
            <div className="context-menu-title" title={contextMenu.session.title}>{contextMenu.session.title}</div>
            <div className="context-menu-sub">{contextMenu.session.channel} · {contextMenu.session.id.slice(0, 12)}</div>
          </div>
          <button
            className="context-menu-item"
            onClick={() => {
              const target = contextMenu.session
              setContextMenu(null)
              setRenamingSession(target)
              setRenameDraft(target.title)
            }}
            type="button"
          >
            <IconEdit size={13} />
            <span>重命名会话</span>
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              const target = contextMenu.session
              setContextMenu(null)
              void props.onBranchSessionById(target.id)
            }}
            type="button"
          >
            <IconBranch size={13} />
            <span>创建分支会话</span>
          </button>
          <div className="context-menu-sep" />
          <button
            className="context-menu-item"
            onClick={() => {
              const target = contextMenu.session
              setContextMenu(null)
              void props.onExportSession(target.id)
            }}
            type="button"
          >
            <IconDownload size={13} />
            <span>导出为 Markdown</span>
          </button>
          <button
            className="context-menu-item"
            onClick={() => {
              const id = contextMenu.session.id
              setContextMenu(null)
              copyToClipboard(id, '会话 ID')
            }}
            type="button"
          >
            <IconCopy size={13} />
            <span>复制会话 ID</span>
          </button>
          {contextMenu.session.cwd && (
            <button
              className="context-menu-item"
              onClick={() => {
                const cwd = contextMenu.session.cwd ?? ''
                setContextMenu(null)
                copyToClipboard(cwd, '工作目录路径')
              }}
              type="button"
            >
              <IconFolder size={13} />
              <span>复制工作目录</span>
            </button>
          )}
          <div className="context-menu-sep" />
          <button
            className="context-menu-item"
            onClick={() => {
              const target = contextMenu.session
              setContextMenu(null)
              void props.onArchiveSession(target.id, !target.archived)
            }}
            type="button"
          >
            <IconArchive size={13} />
            <span>{contextMenu.session.archived ? '取消归档' : '归档会话'}</span>
          </button>
          <button
            className="context-menu-item danger"
            onClick={() => {
              const target = contextMenu.session
              setContextMenu(null)
              setPendingDelete({ kind: 'session', session: target })
            }}
            type="button"
          >
            <IconTrash size={13} />
            <span>删除会话…</span>
          </button>
        </div>
      )}

      {renamingSession && (
        <div className="modal-backdrop" onClick={() => setRenamingSession(null)}>
          <div className="modal-card" style={{ maxWidth: 380 }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>重命名会话</strong>
              <button className="icon-sq-btn" onClick={() => setRenamingSession(null)} type="button">×</button>
            </div>
            <input
              className="field-input"
              autoFocus
              value={renameDraft}
              onChange={e => setRenameDraft(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && renameDraft.trim()) {
                  const target = renamingSession
                  const nextTitle = renameDraft.trim()
                  setRenamingSession(null)
                  void props.onRenameSession(target.id, nextTitle)
                }
              }}
              placeholder="输入新的会话标题"
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button className="btn-secondary" onClick={() => setRenamingSession(null)} type="button">取消</button>
              <button
                className="btn-primary"
                disabled={!renameDraft.trim()}
                onClick={() => {
                  const target = renamingSession
                  const nextTitle = renameDraft.trim()
                  setRenamingSession(null)
                  void props.onRenameSession(target.id, nextTitle)
                }}
                type="button"
              >
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDelete && (
        <div className="modal-backdrop" onClick={() => setPendingDelete(null)}>
          <div className="modal-card" style={{ maxWidth: 420 }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>
                {pendingDelete.kind === 'project'
                  ? '确认删除项目工作区'
                  : pendingDelete.kind === 'session'
                    ? '确认删除会话'
                    : '确认删除分组会话'}
              </strong>
              <button className="icon-sq-btn" onClick={() => setPendingDelete(null)} type="button">×</button>
            </div>
            {pendingDelete.kind === 'session' ? (
              <>
                <div style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--text-secondary)' }}>
                  即将永久删除会话 <strong style={{ color: 'var(--text-primary)' }}>「{pendingDelete.session.title}」</strong>，删除后无法恢复。如果只是暂时不想看到，建议改用归档。
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  {!pendingDelete.session.archived ? (
                    <button
                      className="btn-secondary"
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                      onClick={() => {
                        const target = pendingDelete.session
                        setPendingDelete(null)
                        void props.onArchiveSession(target.id, true)
                      }}
                      type="button"
                    >
                      <IconArchive size={13} />
                      <span>改用归档</span>
                    </button>
                  ) : <span />}
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn-secondary" onClick={() => setPendingDelete(null)} type="button">取消</button>
                    <button
                      className="btn-primary"
                      style={{ background: '#e44332' }}
                      onClick={() => {
                        const target = pendingDelete.session
                        setPendingDelete(null)
                        void props.onDeleteSession(target.id)
                      }}
                      type="button"
                    >
                      确认删除
                    </button>
                  </div>
                </div>
              </>
            ) : pendingDelete.kind === 'project' ? (
              <>
                <div style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--text-secondary)' }}>
                  即将从工作区列表删除 <strong style={{ color: 'var(--text-primary)' }}>「{pendingDelete.project.name}」</strong>：
                  <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', marginTop: 4, wordBreak: 'break-all' }}>
                    本机目录：{pendingDelete.project.path}
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--text-tertiary)', marginTop: 4 }}>
                    此操作<strong>不会删除</strong>你电脑磁盘上的真实文件夹。如果只是暂时不用，建议改为「归档」以便随时恢复。
                  </div>
                </div>
                {pendingDelete.sessionIds.length > 0 && (
                  <label className="perm-row" style={{ background: 'var(--bg-chat)', padding: '9px 11px', borderRadius: 10, border: '1px solid var(--border-subtle)', cursor: 'pointer' }}>
                    <div>
                      <div style={{ fontWeight: 500, fontSize: 12.5 }}>同时永久删除该项目下 {pendingDelete.sessionIds.length} 条会话</div>
                      <div style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>不勾选则保留会话记录，仅移除项目分组</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={deleteWithSessions}
                      onChange={e => setDeleteWithSessions(e.target.checked)}
                    />
                  </label>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <button
                    className="btn-secondary"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    onClick={() => {
                      const target = pendingDelete.project
                      setPendingDelete(null)
                      void props.onArchiveProject(target.id, true)
                    }}
                    type="button"
                  >
                    <IconArchive size={13} />
                    <span>改用归档</span>
                  </button>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn-secondary" onClick={() => setPendingDelete(null)} type="button">取消</button>
                    <button
                      className="btn-primary"
                      style={{ background: '#e44332' }}
                      onClick={() => {
                        const target = pendingDelete.project
                        const ids = deleteWithSessions ? pendingDelete.sessionIds : undefined
                        setPendingDelete(null)
                        void props.onDeleteProject(target.id, ids)
                      }}
                      type="button"
                    >
                      确认删除
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div style={{ fontSize: 13, lineHeight: 1.6, color: 'var(--text-secondary)' }}>
                  即将永久删除分组 <strong style={{ color: 'var(--text-primary)' }}>「{pendingDelete.groupName}」</strong> 下的全部{' '}
                  <strong style={{ color: 'var(--text-primary)' }}>{pendingDelete.sessionIds.length}</strong> 条会话记录。删除后无法恢复；如只想收起隐藏，可改用归档。
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <button
                    className="btn-secondary"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    onClick={() => {
                      const ids = pendingDelete.sessionIds
                      setPendingDelete(null)
                      void Promise.all(ids.map(id => props.onArchiveSession(id, true)))
                    }}
                    type="button"
                  >
                    <IconArchive size={13} />
                    <span>改用归档</span>
                  </button>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="btn-secondary" onClick={() => setPendingDelete(null)} type="button">取消</button>
                    <button
                      className="btn-primary"
                      style={{ background: '#e44332' }}
                      onClick={() => {
                        const { sessionIds, groupName } = pendingDelete
                        setPendingDelete(null)
                        void props.onDeleteSessionGroup(sessionIds, groupName)
                      }}
                      type="button"
                    >
                      确认删除全部
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <div className="device-dock">
        <div className="device-grid">
          {props.devices.map(d => {
            const active = props.deviceFilter ? props.deviceFilter === d.id : d.id === 'desktop'
            return (
              <button key={d.id} className={`device-btn ${active ? 'active' : ''}`} onClick={() => props.onSelectDeviceFilter(props.deviceFilter === d.id ? null : d.id)} type="button">
                <span className="device-icon-box">
                  {d.id === 'desktop' ? <IconMonitor size={15} /> : d.id === 'web' ? <IconGlobe size={15} /> : d.id === 'feishu' ? <IconChat size={15} /> : <IconSmartphone size={15} />}
                </span>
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

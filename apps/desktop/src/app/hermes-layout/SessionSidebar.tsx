// Hermes 桌面 §1.2 — 左侧会话：按项目分组、可折叠、会话数徽标、
// “今天”在最上；状态：运行中脉冲点+进度环、待审批橙点、暂停灰色、
// 非当前“已挂起”；点开加载、离开挂起；区分跨端 main 与本地项目
// 独立 thread（channel 徽标：跨端 main 显示“跨端”，本地显示“本地”）。
//
// 本组件是纯呈现层：数据（分组）由调用方用 session-state.ts 的
// groupSessionsByProject() 算好传进来；激活/加载/挂起走 layout-store。

import { useStore } from '@nanostores/react'

import { $activeSessionId, $loadingSessionIds, activateSession, toggleProjectCollapsed } from './layout-store'
import { progressRingOffset } from './session-state'
import type { LayoutSession, ProjectGroup, SessionState } from './types'

export function StatusIcon({ progress, state }: { progress: number | null; state: SessionState }) {
  if (state === 'running') {
    return (
      <span aria-hidden="true" className="hl-st-ic">
        <span className="hl-ring-mini">
          <svg height="24" viewBox="0 0 24 24" width="24">
            <circle className="hl-rm-bg" cx="12" cy="12" fill="none" r="9" strokeWidth="2.6" />
            <circle
              className="hl-rm-fg"
              cx="12"
              cy="12"
              fill="none"
              r="9"
              strokeDasharray="56.5"
              strokeDashoffset={progressRingOffset(progress)}
              strokeWidth="2.6"
            />
          </svg>
          <span className="hl-rm-dot" />
        </span>
      </span>
    )
  }

  if (state === 'waiting') {
    return (
      <span aria-hidden="true" className="hl-st-ic">
        <span className="hl-dot hl-dot-warn" />
      </span>
    )
  }

  if (state === 'paused') {
    return (
      <span aria-hidden="true" className="hl-st-ic">
        <span className="hl-dot hl-dot-idle" />
      </span>
    )
  }

  if (state === 'suspended') {
    return (
      <span aria-hidden="true" className="hl-st-ic">
        <span className="hl-dot-hollow" />
      </span>
    )
  }

  return (
    <span aria-hidden="true" className="hl-st-ic">
      <span className="hl-dot" />
    </span>
  )
}

function stateSub(session: LayoutSession): string {
  if (session.loading) {
    return '加载中…'
  }

  switch (session.state) {
    case 'running':
      return session.progress === null
        ? '运行中'
        : `运行中 · ${Math.round(session.progress * 100)}%`

    case 'waiting':
      return '等待审批'

    case 'paused':
      return '已暂停'

    case 'suspended':
      return '点开加载'

    default:
      return session.channel ?? ''
  }
}

export interface SessionSidebarProps {
  groups: ProjectGroup[]
  /** 今天卡片摘要（例如“3 项完成 1 项”）；不传则不渲染卡片。 */
  todaySummary?: { done: number; label: string; total: number } | null
  onNewSession: () => void
  onSelectSession: (session: LayoutSession) => void
}

export function SessionSidebar({ groups, onNewSession, onSelectSession, todaySummary }: SessionSidebarProps) {
  const activeId = useStore($activeSessionId)
  const loadingIds = useStore($loadingSessionIds)

  return (
    <aside aria-label="按项目分组的会话" className="hl-sidebar">
      {todaySummary && (
        <div className="hl-today" role="status">
          <span className="hl-today-ring">
            {todaySummary.done}/{todaySummary.total}
          </span>
          <span className="hl-today-meta">
            <b>今天</b>
            <span>{todaySummary.label}</span>
          </span>
        </div>
      )}

      <button className="hl-newbtn" onClick={onNewSession} type="button">
        ＋ 新会话
      </button>

      <nav aria-label="按项目分组的会话" className="hl-projects">
        {groups.length === 0 && <p className="hl-empty-groups">暂无历史会话</p>}
        {groups.map(group => (
          <div className="hl-proj" data-collapsed={group.collapsed} key={group.name}>
            <button
              aria-expanded={!group.collapsed}
              className="hl-proj-head"
              onClick={() => toggleProjectCollapsed(group.name)}
              type="button"
            >
              <span aria-hidden="true" className="hl-chev">
                <svg fill="none" height="12" stroke="currentColor" strokeWidth="3" viewBox="0 0 24 24" width="12">
                  <path d="M5 9l7 7 7-7" strokeLinecap="round" />
                </svg>
              </span>
              <span className="hl-pname">{group.name}</span>
              <span className="hl-count">{group.count}</span>
            </button>
            <div className="hl-proj-body">
              {group.sessions.map(session => {
                const loading = loadingIds.has(session.id) || session.loading === true
                const active = activeId === session.id

                return (
                  <button
                    className="hl-sess"
                    data-active={active}
                    data-loading={loading}
                    data-state={session.state}
                    key={session.id}
                    onClick={() => {
                      activateSession({ sessionId: session.id })
                      onSelectSession(session)
                    }}
                    type="button"
                  >
                    <StatusIcon progress={session.progress} state={session.state} />
                    <span className="hl-sess-tt">
                      <b className="hl-sess-title">{session.title}</b>
                      <span className="hl-sess-sub">{stateSub({ ...session, loading })}</span>
                    </span>
                    <span className="hl-chan">
                      {session.threadKind === 'cross-end-main' ? '跨端' : '本地'}
                    </span>
                    <span className="hl-susp">已挂起</span>
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </nav>
    </aside>
  )
}

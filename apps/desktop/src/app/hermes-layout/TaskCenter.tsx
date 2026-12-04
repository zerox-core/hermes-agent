// Hermes 桌面 §1.7 — 多任务中心：顶栏入口带徽标，列运行中/待审批
// 会话，可切换、可暂停/恢复，与左栏同步；一次只有一个会话全活。
//
// 同步方式：暂停/恢复同时写 layout-store 的 $pausedSessionIds，
// 左栏的 layoutSessionState() 读同一份标记，所以两边永远一致。
// 徽标数 = 运行中 + 待审批（已暂停不计，与原型 refreshTaskCount 一致）。

import { useEffect } from 'react'

import {
  $taskCenterOpen,
  activateSession,
  setSessionPaused,
  setTaskCenterOpen,
  toggleTaskCenter
} from './layout-store'
import { progressRingOffset } from './session-state'
import type { TaskItem } from './types'
import { useStore } from '@nanostores/react'

export function taskCenterBadgeCount(tasks: readonly TaskItem[]): number {
  return tasks.filter(task => task.status !== 'paused').length
}

export function TaskCenterButton({ tasks }: { tasks: readonly TaskItem[] }) {
  const open = useStore($taskCenterOpen)
  const count = taskCenterBadgeCount(tasks)

  return (
    <button
      aria-expanded={open}
      aria-label={`任务中心：${count} 个任务进行中`}
      className="hl-taskbtn"
      onClick={toggleTaskCenter}
      type="button"
    >
      任务
      {count > 0 && <span className="hl-taskbadge">{count}</span>}
    </button>
  )
}

export interface TaskCenterProps {
  tasks: TaskItem[]
  /** 切到某会话（调用方做路由/激活；本层同时关面板）。 */
  onGoToSession: (sessionId: string) => void
}

export function TaskCenter({ onGoToSession, tasks }: TaskCenterProps) {
  const open = useStore($taskCenterOpen)
  const count = taskCenterBadgeCount(tasks)

  useEffect(() => {
    if (!open) {
      return
    }

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setTaskCenterOpen(false)
      }
    }

    document.addEventListener('keydown', onKey)

    return () => document.removeEventListener('keydown', onKey)
  }, [open ])

  if (!open) {
    return null
  }

  return (
    <div aria-label="任务中心" className="hl-taskcenter" role="dialog">
      <div className="hl-tc-head">
        <b>任务中心</b>
        <span>{count} 个进行中</span>
      </div>
      {tasks.length === 0 && <p className="hl-tc-empty">没有进行中的任务</p>}
      {tasks.map(task => {
        const paused = task.status === 'paused'

        return (
          <div key={task.sessionId} className="hl-tc-row" data-status={task.status}>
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
                    strokeDashoffset={progressRingOffset(task.progress)}
                    strokeWidth="2.6"
                  />
                </svg>
                <span className={`hl-rm-dot ${paused ? 'hl-rm-dot-paused' : ''}`} />
              </span>
              {task.status === 'waiting' && <span className="hl-dot hl-dot-warn" />}
            </span>
            <span className="hl-tc-tt">
              <b>{task.title}</b>
              <span className="hl-tc-sub">{task.subtitle}</span>
              <span className="hl-tc-bar">
                <i style={{ width: `${Math.round((task.progress ?? 0) * 100)}%` }} />
              </span>
            </span>
            <span className="hl-tc-act">
              <button
                className="hl-tc-go"
                onClick={() => {
                  activateSession({ sessionId: task.sessionId })
                  onGoToSession(task.sessionId)
                  setTaskCenterOpen(false)
                }}
                type="button"
              >
                {task.status === 'waiting' ? '去处理' : '切过去'}
              </button>
              <button
                aria-label={`${paused ? '继续' : '暂停'}：${task.title}`}
                className="hl-tc-pause"
                onClick={() => setSessionPaused(task.sessionId, !paused)}
                type="button"
              >
                {paused ? '▶' : '❚❚'}
              </button>
            </span>
          </div>
        )
      })}
    </div>
  )
}

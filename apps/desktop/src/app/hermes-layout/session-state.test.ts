// Hermes 桌面 §1 — session-state 单测。
// 覆盖：状态推导优先级、跨端 main 判定、今天分组、进度环、
// 用量面板显示判定（回归坑 #1/#2 的判定核心）。

import { describe, expect, it } from 'vitest'

import {
  deriveSessionState,
  groupSessionsByProject,
  isCrossEndMain,
  progressRingOffset,
  shouldShowUsage,
  PROGRESS_RING_CIRCUMFERENCE
} from './session-state'
import type { LayoutSession } from './types'

function session(partial: Partial<LayoutSession> & { id: string }): LayoutSession {
  return {
    active: false,
    channel: '本地',
    progress: null,
    project: 'Hermes 桌面端',
    state: 'idle',
    threadKind: 'local-project',
    title: partial.id,
    updatedAt: Date.now(),
    ...partial
  }
}

describe('deriveSessionState', () => {
  it('待审批优先于运行中', () => {
    expect(deriveSessionState({ flags: { busy: true, needsInput: true } })).toBe('waiting')
  })

  it('busy / turnLive / awaitingResponse 都是运行中', () => {
    expect(deriveSessionState({ flags: { busy: true } })).toBe('running')
    expect(deriveSessionState({ flags: { turnLive: true } })).toBe('running')
    expect(deriveSessionState({ flags: { awaitingResponse: true } })).toBe('running')
  })

  it('无上游信号时按布局层标记：暂停 > 挂起 > 空闲', () => {
    expect(deriveSessionState({ paused: true })).toBe('paused')
    expect(deriveSessionState({ suspended: true })).toBe('suspended')
    expect(deriveSessionState({})).toBe('idle')
  })
})

describe('isCrossEndMain', () => {
  it('只有 thread_id=main 是跨端', () => {
    expect(isCrossEndMain('main')).toBe(true)
    expect(isCrossEndMain('project-abc')).toBe(false)
    expect(isCrossEndMain(null)).toBe(false)
    expect(isCrossEndMain(undefined)).toBe(false)
  })
})

describe('groupSessionsByProject', () => {
  it('“今天”在最上，其余按项目分组并带会话数', () => {
    const now = new Date(2026, 11, 4, 12, 0, 0).getTime()
    const yesterday = now - 26 * 60 * 60 * 1000
    const groups = groupSessionsByProject(
      [
        session({ id: 'old-blog', project: '博客 · 小书店', updatedAt: yesterday }),
        session({ id: 'today-1', updatedAt: now }),
        session({ id: 'today-2', updatedAt: now - 1000 }),
        session({ id: 'old-desk', project: 'Hermes 桌面端', updatedAt: yesterday - 1000 })
      ],
      now
    )

    expect(groups[0]?.name).toBe('今天')
    expect(groups[0]?.isToday).toBe(true)
    expect(groups[0]?.count).toBe(2)
    expect(groups.map(group => group.name)).toContain('博客 · 小书店')
    expect(groups.map(group => group.name)).toContain('Hermes 桌面端')
  })

  it('无项目进“未分组”', () => {
    const now = Date.now()
    const groups = groupSessionsByProject(
      [session({ id: 'x', project: undefined, updatedAt: now - 48 * 60 * 60 * 1000 })],
      now
    )

    expect(groups[0]?.name).toBe('未分组')
    expect(groups[0]?.count).toBe(1)
  })
})

describe('progressRingOffset', () => {
  it('0% 为满偏移，100% 为 0，null 为空环', () => {
    expect(progressRingOffset(0)).toBeCloseTo(PROGRESS_RING_CIRCUMFERENCE)
    expect(progressRingOffset(1)).toBeCloseTo(0)
    expect(progressRingOffset(0.62)).toBeCloseTo(PROGRESS_RING_CIRCUMFERENCE * 0.38)
    expect(progressRingOffset(null)).toBe(PROGRESS_RING_CIRCUMFERENCE)
  })
})

describe('shouldShowUsage', () => {
  it('只在新空白会话显示', () => {
    expect(shouldShowUsage({ messageCount: 0, selectedSessionId: null })).toBe(true)
  })

  it('发出第一条消息后消失，且不再回来', () => {
    expect(shouldShowUsage({ messageCount: 1, selectedSessionId: null })).toBe(false)
    expect(shouldShowUsage({ messageCount: 5, selectedSessionId: null })).toBe(false)
  })

  it('切到已有会话不显示', () => {
    expect(shouldShowUsage({ messageCount: 0, selectedSessionId: 's1' })).toBe(false)
  })
})

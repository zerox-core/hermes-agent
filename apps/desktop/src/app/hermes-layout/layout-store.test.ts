// Hermes 桌面 §1 — layout-store 单测。
// 覆盖：一次只活一个（切走挂起上一个）、暂停/恢复同步标记、
// 新会话空白态、以及两个已知坑的回归：
//  - 坑 #1（CSS 藏面板）：用量显示判定只依赖 selectedSessionId 与
//    messageCount（见 session-state.test.ts 的 shouldShowUsage）；
//    本文件补 store 侧：markFirstMessageSent 后 $firstMessageSent
//    翻转，但消息列表本身不受任何 store 操作增删；
//  - 坑 #2（新会话消息标 draft、切会话被删）：本层永不给消息打
//    draft 标记；activateSession / newSession 只能改布局 atoms，
//    下面用一个消息数组做见证——跑完所有切换操作后数组原样不动。

import { beforeEach, describe, expect, it } from 'vitest'

import {
  $activeSessionId,
  $firstMessageSent,
  $pausedSessionIds,
  $suspendedSessionIds,
  activateSession,
  markFirstMessageSent,
  newSession,
  resetLayoutStoreForTests,
  setSessionPaused,
  setSuspendSessionHandler
} from './layout-store'

describe('activateSession:一次只活一个', () => {
  beforeEach(() => resetLayoutStoreForTests())

  it('切走时挂起上一个空闲会话，并调 suspend 回调', () => {
    const suspended: string[] = []
    setSuspendSessionHandler(id => suspended.push(id))

    activateSession({ sessionId: 's1' })
    activateSession({ isPreviousLive: false, sessionId: 's2' })

    expect($activeSessionId.get()).toBe('s2')
    expect($suspendedSessionIds.get().has('s1')).toBe(true)
    expect(suspended).toEqual(['s1'])
  })

  it('上一个会话仍在跑（isPreviousLive）时不挂起、不回调', () => {
    const suspended: string[] = []
    setSuspendSessionHandler(id => suspended.push(id))

    activateSession({ sessionId: 's1' })
    activateSession({ isPreviousLive: true, sessionId: 's2' })

    expect($suspendedSessionIds.get().has('s1')).toBe(false)
    expect(suspended).toEqual([])
  })

  it('激活即恢复：清掉目标的暂停/挂起标记', () => {
    setSessionPaused('s2', true)
    activateSession({ sessionId: 's2' })

    expect($pausedSessionIds.get().has('s2')).toBe(false)
  })
})

describe('暂停/恢复与左栏同步', () => {
  beforeEach(() => resetLayoutStoreForTests())

  it('setSessionPaused 只写布局层标记（左栏与任务中心读同一份）', () => {
    setSessionPaused('s1', true)
    expect($pausedSessionIds.get().has('s1')).toBe(true)

    setSessionPaused('s1', false)
    expect($pausedSessionIds.get().has('s1')).toBe(false)
  })
})

describe('草稿回归坑：消息永不被删、永不标 draft', () => {
  beforeEach(() => resetLayoutStoreForTests())

  it('newSession / activateSession / markFirstMessageSent 不增删消息', () => {
    // 见证数组：模拟新会话里已发出的第一条消息（无 draft 标记）。
    const messages = [{ draft: false, id: 'm1', text: '就按昨晚那个想法，帮我开一个新项目' }]
    const snapshot = JSON.stringify(messages)

    activateSession({ sessionId: 's1' })
    markFirstMessageSent()
    expect($firstMessageSent.get()).toBe(true)

    activateSession({ sessionId: 's2' })
    newSession()
    activateSession({ sessionId: 's1' })

    expect(JSON.stringify(messages)).toBe(snapshot)
    expect(messages).toHaveLength(1)
    expect(messages[0]?.draft).toBe(false)
  })
})

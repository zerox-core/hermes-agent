// Hermes 桌面 §1 — 上游衔接适配器（把上游已验证的 store/类型
// 翻译成布局层类型；不引入未核对过的上游字段）。
//
// 已验证的上游事实（main d575f189）：
// - $sessionStates: Record<runtimeId, ClientSessionState>，字段
//   busy / needsInput / awaitingResponse / turnLive（store/session-states.ts）；
// - 挂起收回：releaseSessionTranscript(runtimeId)，只收回 evictable
//   的会话（不 busy、不 needsInput、不 awaitingResponse、未被 runtime 引用）；
// - $sessionTiles: SessionTile[]（同文件），storedSessionId 为键；
// - 会话标题/项目：上游侧栏用 $sessionTiles + projects store，
//   本适配器接受调用方提供的 title/project（不猜 SessionTile 的
//   其它字段名）；
// - 跨端 main：thread_id === 'main'（配置同步定稿；桌面本地项目
//   会话用独立 thread）。
//
// 接线时：layout-store 的 setSuspendSessionHandler() 连到这里的
// makeSuspendHandler(runtimeIdBySessionId)。

import { deriveSessionState, isCrossEndMain } from './session-state'
import { setSuspendSessionHandler } from './layout-store'
import type { LayoutSession, SessionState } from './types'

/** 上游 ClientSessionState 的结构子集（布局层只读这四个字段）。 */
export interface SessionFlags {
  awaitingResponse?: boolean
  busy?: boolean
  needsInput?: boolean
  turnLive?: boolean
}

export function toLayoutSessionState(input: {
  flags?: SessionFlags
  paused: boolean
  suspended: boolean
}): SessionState {
  return deriveSessionState({
    flags: input.flags,
    paused: input.paused,
    suspended: input.suspended
  })
}

export interface TileLike {
  project?: string
  storedSessionId: string
  threadId?: string | null
  title?: string
  updatedAt?: number
}

/** 把上游 session tile 行翻译成布局层会话（标题缺省用 id 短尾）。 */
export function toLayoutSession(input: {
  flags?: SessionFlags
  paused: boolean
  progress: number | null
  suspended: boolean
  tile: TileLike
}): LayoutSession {
  const { tile } = input

  return {
    channel: tile.threadId === 'main' ? '跨端' : '本地',
    id: tile.storedSessionId,
    progress: input.progress,
    project: tile.project,
    state: toLayoutSessionState({
      flags: input.flags,
      paused: input.paused,
      suspended: input.suspended
    }),
    threadKind: isCrossEndMain(tile.threadId) ? 'cross-end-main' : 'local-project',
    title: tile.title?.trim() ? tile.title : tile.storedSessionId.slice(0, 8),
    updatedAt: tile.updatedAt ?? 0
  }
}

/**
 * 切走挂起回调的工厂：布局层切走会话时，按 storedSessionId 找到
 * runtimeId，调上游 releaseSessionTranscript 收回 transcript
 * （上游内部判断 evictable，不合条件的不收回，不会误杀运行中会话）。
 * runtimeId 查不到时什么也不做（不抛错、不猜 id）。
 */
export function makeSuspendHandler(input: {
  releaseTranscript: (runtimeId: string) => void
  runtimeIdBySessionId: (sessionId: string) => string | null | undefined
}): (sessionId: string) => void {
  return (sessionId: string) => {
    const runtimeId = input.runtimeIdBySessionId(sessionId)

    if (runtimeId) {
      input.releaseTranscript(runtimeId)
    }
  }
}

/** 一步接线：把布局层的挂起回调连到上游收回函数。 */
export function connectSuspendToUpstream(input: {
  releaseTranscript: (runtimeId: string) => void
  runtimeIdBySessionId: (sessionId: string) => string | null | undefined
}): void {
  setSuspendSessionHandler(makeSuspendHandler(input))
}

// Hermes 桌面 §1 — 布局层状态（nanostores，与上游同构）。
//
// 职责边界：
// - 本层只管布局自己的 UI 状态（端点开关、激活会话、暂停/挂起标记、
//   右侧面板模式/页签、多任务中心开合、新会话空态）。
// - 会话的权威运行状态永远在上游 `$sessionStates`；本层暂停/挂起是
//   “呈现层标记”，由 deriveSessionState() 与上游 flags 合成最终态。
// - “一次只活一个”：activateSession() 在切走时对上一个会话调用
//   onSuspend 回调——本地接线时把它连到上游的
//   releaseSessionTranscript(runtimeId)（见 adapters.ts）；
//   本层不直接 import 上游 session store，保持可单测。
// - 草稿回归坑：发出的消息永不打 draft 标记。newSession() 只清
//   activeSessionId 与消息计数判定用的 firstMessageSent，不碰、不删
//   任何已发消息；activateSession() 同样不删除消息（原型
//   clearDrafts() 会删掉标了 draft 类的消息，本层禁止这种做法）。

import { atom } from 'nanostores'

import { deriveSessionState } from './session-state'
import type {
  AssistantToolId,
  ConnectionStatus,
  Endpoint,
  RightPanelMode,
  SessionState,
  WorkbenchTab
} from './types'

export type SuspendSessionHandler = (sessionId: string) => void

export const $endpoint = atom<Endpoint>('cloud')
export const $connectionStatus = atom<ConnectionStatus>('standby')

/** 当前激活会话 id；null = 新会话路由（空白态，用量面板可显示）。 */
export const $activeSessionId = atom<string | null>(null)

/** 布局层暂停标记（sessionId → true）。暂停不杀后端 turn，只改呈现。 */
export const $pausedSessionIds = atom<ReadonlySet<string>>(new Set())

/** 布局层挂起标记（sessionId → true）。点开才加载。 */
export const $suspendedSessionIds = atom<ReadonlySet<string>>(new Set())

/** 正在按需加载的会话（挂起会话点开后、加载完成前）。 */
export const $loadingSessionIds = atom<ReadonlySet<string>>(new Set())

/** 已折叠的项目组名（含“今天”）。 */
export const $collapsedProjects = atom<ReadonlySet<string>>(new Set())

/** 右侧面板：助手 / 工作台；false = 整栏隐藏（此时工作台挂起）。 */
export const $rightPanelOpen = atom(true)
export const $rightPanelMode = atom<RightPanelMode>('assistant')
export const $workbenchTab = atom<WorkbenchTab>('files')

/** 助手侧栏工具切换：目录 / 权限 / 身份（默认身份，与原型一致）。 */
export const $assistantTool = atom<AssistantToolId>('identity')

/** 多任务中心开合。 */
export const $taskCenterOpen = atom(false)

/** 当前会话是否已发出第一条消息（用量面板消失的判定输入之一）。 */
export const $firstMessageSent = atom(false)

let suspendHandler: SuspendSessionHandler | null = null

/** 注册切走挂起回调（本地接线：连到 releaseSessionTranscript）。 */
export function setSuspendSessionHandler(handler: SuspendSessionHandler | null): void {
  suspendHandler = handler
}

export function setEndpoint(endpoint: Endpoint): void {
  $endpoint.set(endpoint)
}

export function setConnectionStatus(status: ConnectionStatus): void {
  $connectionStatus.set(status)
}

function withId(set: ReadonlySet<string>, id: string, on: boolean): ReadonlySet<string> {
  const next = new Set(set)

  if (on) {
    next.add(id)
  } else {
    next.delete(id)
  }

  return next
}

export function setSessionPaused(sessionId: string, paused: boolean): void {
  $pausedSessionIds.set(withId($pausedSessionIds.get(), sessionId, paused))

  if (paused) {
    $suspendedSessionIds.set(withId($suspendedSessionIds.get(), sessionId, false))
  }
}

export function setSessionSuspended(sessionId: string, suspended: boolean): void {
  $suspendedSessionIds.set(withId($suspendedSessionIds.get(), sessionId, suspended))
}

/**
 * 激活一个会话（点开加载、离开挂起、一次只活一个）：
 * - 上一个激活会话若不是 running/waiting（调用方通过 isLive 判断），
 *   标记挂起并调 suspendHandler（上游收回 transcript）；
 * - 目标若是挂起态：先标 loading，加载完成后由调用方调
 *   finishSessionLoading()（本层不设定时器假装加载）；
 * - 激活即恢复：清掉目标的 paused/suspended 标记；
 * - 不删除、不改写任何消息（草稿回归坑的硬规则）。
 */
export function activateSession(input: {
  isPreviousLive?: boolean
  sessionId: string
}): void {
  const previous = $activeSessionId.get()

  if (previous && previous !== input.sessionId) {
    if (!input.isPreviousLive) {
      setSessionSuspended(previous, true)
      suspendHandler?.(previous)
    }
  }

  $activeSessionId.set(input.sessionId)
  $firstMessageSent.set(false)

  const suspended = $suspendedSessionIds.get()
  if (suspended.has(input.sessionId)) {
    $loadingSessionIds.set(withId($loadingSessionIds.get(), input.sessionId, true))
    $suspendedSessionIds.set(withId(suspended, input.sessionId, false))
  }

  $pausedSessionIds.set(withId($pausedSessionIds.get(), input.sessionId, false))
}

/** 挂起会话加载完成：清 loading，进 idle（由调用方在数据就绪后调）。 */
export function finishSessionLoading(sessionId: string): void {
  $loadingSessionIds.set(withId($loadingSessionIds.get(), sessionId, false))
}

/** 新会话：清激活态，进入空白态（用量面板可显示）；不删任何消息。 */
export function newSession(): void {
  const previous = $activeSessionId.get()

  if (previous) {
    setSessionSuspended(previous, true)
    suspendHandler?.(previous)
  }

  $activeSessionId.set(null)
  $firstMessageSent.set(false)
}

/**
 * 发出第一条消息：用量面板消失。只翻标记，不给消息打 draft 标记，
 * 不删除任何消息——这是原型坑 #2 的修复点（原型 addMsg() 在
 * draftMode 下给消息加 .draft 类，leaveDraft() 再把它们删掉）。
 */
export function markFirstMessageSent(): void {
  $firstMessageSent.set(true)
}

export function toggleProjectCollapsed(name: string): void {
  $collapsedProjects.set(withId($collapsedProjects.get(), name, !$collapsedProjects.get().has(name)))
}

export function setRightPanelMode(mode: RightPanelMode): void {
  $rightPanelMode.set(mode)
  $rightPanelOpen.set(true)
}

export function setWorkbenchTab(tab: WorkbenchTab): void {
  $workbenchTab.set(tab)
  $rightPanelMode.set('workbench')
  $rightPanelOpen.set(true)
}

export function setAssistantTool(tool: AssistantToolId): void {
  $assistantTool.set(tool)
}

export function toggleRightPanel(): void {
  $rightPanelOpen.set(!$rightPanelOpen.get())
}

export function setTaskCenterOpen(open: boolean): void {
  $taskCenterOpen.set(open)
}

export function toggleTaskCenter(): void {
  $taskCenterOpen.set(!$taskCenterOpen.get())
}

/** 布局层合成的会话呈现态（上游 flags + 本层 paused/suspended）。 */
export function layoutSessionState(input: {
  flags?: { awaitingResponse?: boolean; busy?: boolean; needsInput?: boolean; turnLive?: boolean }
  sessionId: string
}): SessionState {
  return deriveSessionState({
    flags: input.flags,
    paused: $pausedSessionIds.get().has(input.sessionId),
    suspended: $suspendedSessionIds.get().has(input.sessionId)
  })
}

/** 测试/本地重置：只复位布局层 atoms，不碰上游。 */
export function resetLayoutStoreForTests(): void {
  $endpoint.set('cloud')
  $connectionStatus.set('standby')
  $activeSessionId.set(null)
  $pausedSessionIds.set(new Set())
  $suspendedSessionIds.set(new Set())
  $loadingSessionIds.set(new Set())
  $collapsedProjects.set(new Set())
  $rightPanelOpen.set(true)
  $rightPanelMode.set('assistant')
  $workbenchTab.set('files')
  $assistantTool.set('identity')
  $taskCenterOpen.set(false)
  $firstMessageSent.set(false)
  suspendHandler = null
}

// Hermes 桌面 §1 — 会话状态推导与分组（纯函数，可单测）。
//
// 上游事实（main d575f189，核对过源码）：
// - 会话权威状态在 `store/session-states.ts` 的 `$sessionStates`
//   （ClientSessionState：busy / needsInput / awaitingResponse / turnLive）；
// - 挂起收回用 `releaseSessionTranscript(runtimeId)`，只收回
//   “不 busy、不 needsInput、不 awaitingResponse、且未被 runtime 引用”
//   的会话（evictable）；
// - 侧栏已有按项目分组的基础（store/layout.ts 的 $sidebarGrouping 含
//   'project'），这里只做 §1.2 要求的分组呈现规则，不另建分组源。

import type { LayoutSession, ProjectGroup, SessionState } from './types'

export const TODAY_GROUP_NAME = '今天'
export const UNGROUPED_NAME = '未分组'

/** 上游 ClientSessionState 的结构子集（只取布局需要的四个字段）。 */
export interface UpstreamSessionFlags {
  awaitingResponse?: boolean
  busy?: boolean
  needsInput?: boolean
  turnLive?: boolean
}

/**
 * 从上游状态推导原型会话状态。
 * 优先级：needsInput（待审批）> busy/turnLive/awaitingResponse（运行中）
 * > paused（布局层暂停标记）> suspended（布局层挂起标记）> idle。
 * paused / suspended 是布局层的状态，不来自上游 busy —— 上游没有
 * “暂停”位，暂停是本层对运行中会话的人工保持（见 layout-store）。
 */
export function deriveSessionState(input: {
  flags?: UpstreamSessionFlags
  paused?: boolean
  suspended?: boolean
}): SessionState {
  const flags = input.flags ?? {}

  if (flags.needsInput) {
    return 'waiting'
  }

  if (flags.busy || flags.turnLive || flags.awaitingResponse) {
    return 'running'
  }

  if (input.paused) {
    return 'paused'
  }

  if (input.suspended) {
    return 'suspended'
  }

  return 'idle'
}

/**
 * 跨端 main 与本地项目独立 thread 的区分（配置同步定稿）：
 * thread_id === 'main' 即跨端共用会话；其它 thread 一律是本地项目
 * 的独立会话。空值按本地项目处理（桌面新建、尚未落库的会话）。
 */
export function isCrossEndMain(threadId: string | null | undefined): boolean {
  return threadId === 'main'
}

/** 同一天（本地时区）？ */
export function isSameLocalDay(a: number, b: number): boolean {
  const da = new Date(a)
  const db = new Date(b)

  return (
    da.getFullYear() === db.getFullYear() &&
    da.getMonth() === db.getMonth() &&
    da.getDate() === db.getDate()
  )
}

/**
 * 按项目分组，“今天”在最上。
 * - 今天有活动的会话先进“今天”组（原型顶栏 todayCard 的位置）；
 * - 其余按 project 分组，无 project 进“未分组”；
 * - 组内按 updatedAt 倒序；项目组按首个会话 updatedAt 倒序。
 * collapsed 初始态由调用方传入（已折叠的项目保持折叠）。
 */
export function groupSessionsByProject(
  sessions: readonly LayoutSession[],
  now = Date.now(),
  collapsedProjects: ReadonlySet<string> = new Set()
): ProjectGroup[] {
  const today: LayoutSession[] = []
  const byProject = new Map<string, LayoutSession[]>()

  for (const session of sessions) {
    if (isSameLocalDay(session.updatedAt, now)) {
      today.push(session)
      continue
    }

    const key = session.project?.trim() ? session.project : UNGROUPED_NAME
    const list = byProject.get(key) ?? []
    list.push(session)
    byProject.set(key, list)
  }

  const byUpdatedDesc = (a: LayoutSession, b: LayoutSession) => b.updatedAt - a.updatedAt
  today.sort(byUpdatedDesc)

  const groups: ProjectGroup[] = []

  if (today.length > 0) {
    groups.push({
      collapsed: collapsedProjects.has(TODAY_GROUP_NAME),
      count: today.length,
      isToday: true,
      name: TODAY_GROUP_NAME,
      sessions: today
    })
  }

  const projects = [...byProject.entries()]
    .map(([name, list]) => ({ list: [...list].sort(byUpdatedDesc), name }))
    .sort((a, b) => b.list[0].updatedAt - a.list[0].updatedAt)

  for (const { list, name } of projects) {
    groups.push({
      collapsed: collapsedProjects.has(name),
      count: list.length,
      isToday: false,
      name,
      sessions: list
    })
  }

  return groups
}

/**
 * 进度环的 stroke-dashoffset（原型 ring-mini：r=9，周长 2πr ≈ 56.5）。
 * progress 为 null 时返回满偏移（空环）。
 */
export const PROGRESS_RING_CIRCUMFERENCE = 2 * Math.PI * 9

export function progressRingOffset(progress: number | null): number {
  if (progress === null || Number.isNaN(progress)) {
    return PROGRESS_RING_CIRCUMFERENCE
  }

  const clamped = Math.max(0, Math.min(1, progress))

  return PROGRESS_RING_CIRCUMFERENCE * (1 - clamped)
}

/**
 * Token 用量面板是否显示（§1.6，回归坑 #1/#2 的判定核心）。
 *
 * 原型用 CSS（#chatScroll:not(.home) .usage{display:none}）藏面板，
 * 旧演示对话因此“发送后可能再出现”；新会话消息又曾被标为 draft，
 * 切会话时 clearDrafts() 会把它们删掉。
 *
 * 本层规则（条件渲染，不是 CSS 藏；消息永不标 draft）：
 * - 只在新空白会话显示：没有选中会话（新会话路由）且消息数为 0；
 * - 发出第一条消息后（messageCount > 0）立即消失，且不回来——
 *   同一会话内 messageCount 不会再归零；
 * - 切到已有会话（selectedSessionId 非空）也不显示。
 * 调用方必须用“挂载/卸载”实现（{visible && <TokenUsagePanel/>}），
 * 不得用 CSS display:none 藏。
 */
export function shouldShowUsage(input: {
  messageCount: number
  selectedSessionId: string | null
}): boolean {
  return input.selectedSessionId === null && input.messageCount === 0
}

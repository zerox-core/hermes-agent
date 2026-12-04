// Hermes 桌面 §1 — 上游 workspace 挂载：把 HermesLayoutShell 接进
// contrib 壳的 workspace（app/contrib/surfaces.tsx 的 ChatRoutesSurface，
// 那里渲染上游 <ChatView>；本文件只做接线，不改上游其它逻辑）。
//
// 已核对的上游事实（main d575f189；字段名逐一对过源码，不猜）：
// - workspace：没有独立的 workspace.tsx；ChatRoutesSurface
//   （app/contrib/surfaces.tsx）是渲染 <ChatView> 的路由表，
//   侧栏/右栏是 layout tree 里的独立 surface（SidebarSurface 等）。
//   本挂载只把 ChatView 包进壳的 children；上游侧栏与右栏仍在，
//   与壳的左栏/右栏并存——拆上游 pane 是后续项，不在本轮做。
// - $sessionTiles: SessionTile[]（store/session-states.ts）：
//   storedSessionId / runtimeId? / workspaceTabTitle? / workspaceMode 等；
//   没有 title / project / threadId / updatedAt——不要直接读这些字段。
// - 标题：$sessions（store/session.ts，SessionInfo[]）的 title
//   （null | string），取不到时用 tile.workspaceTabTitle，
//   再取不到由 adapters.toLayoutSession 用 id 短尾兜底
//   （与上游 session-tile.tsx 的 tileTitle() 回退顺序一致）。
// - 项目：SessionInfo.cwd 经 store/projects.ts 的
//   projectNameForCwd(cwd) 取命名项目名；无命名项目时为 undefined，
//   进“未分组”（该函数明确跳过自动项目与 Home 桶）。
// - updatedAt：SessionInfo.last_active；无行（未落库的新会话）为 0。
// - threadId：桌面侧 SessionInfo / SessionTile / ClientSessionState
//   里都没有 thread_id 字段，跨端 main 无法从上游取到；本挂载不传
//   threadId，toLayoutSession 因此一律判本地项目（channel '本地'，
//   threadKind 'local-project'）。等桌面携带 thread_id 后再接。
// - 运行态：$sessionStates 以 runtimeId 为键，ClientSessionState 含
//   busy / needsInput / awaitingResponse / turnLive / messages /
//   storedSessionId；无 progress 字段，progress 一律 null。
// - 任务：$workingSessionIds（busy）与 $attentionSessionIds
//   （needsInput）是 storedSessionId 列表（经 lineageAliases 展开）。
// - 挂起收回：releaseSessionTranscript(runtimeId, state?)，只收回
//   evictable 的会话（上游内部判断，不误杀运行中）。
// - 模型：网关模型目录没有 plain-list 的 store（ChatRoutesSurface
//   里是 requestModelOptionsForOwner + modelMenuContent 的异步流），
//   本挂载传 models=[]，ModelSelector 如实显示空态，不编模型清单。
// - 用量：new LocalTokenUsageSource()（本地计数；Hub 口径待接）。
// - 右侧工作台/助手体：不传（上游 file-browser / preview / terminal
//   在 pane-shell 与 right-sidebar 里，未核对到可直接复用的导出；
//   RightPanel 对缺省体有空态占位，不编假内容）。

import { useEffect, useMemo, type ReactNode } from 'react'
import { useStore } from '@nanostores/react'
import { useNavigate } from 'react-router'

import { sessionRoute } from '@/app/routes'
import { projectNameForCwd } from '@/store/projects'
import {
  $activeSessionId as $upstreamActiveRuntimeId,
  $selectedStoredSessionId,
  $sessions
} from '@/store/session'
import {
  $attentionSessionIds,
  $sessionStates,
  $sessionTiles,
  $workingSessionIds,
  releaseSessionTranscript
} from '@/store/session-states'
import type { SessionInfo } from '@/types/hermes'

import { connectSuspendToUpstream, toLayoutSession } from './adapters'
import { HermesLayoutShell } from './HermesLayoutShell'
import {
  $activeSessionId as $layoutActiveSessionId,
  $collapsedProjects,
  $endpoint,
  $loadingSessionIds,
  $pausedSessionIds,
  $suspendedSessionIds,
  activateSession,
  finishSessionLoading,
  newSession,
  setSuspendSessionHandler
} from './layout-store'
import { groupSessionsByProject } from './session-state'
import type { LayoutSession, TaskItem } from './types'
import { LocalTokenUsageSource } from './usage-source'

const usageSource = new LocalTokenUsageSource()

export function HermesLayoutWorkspace({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const tiles = useStore($sessionTiles)
  const states = useStore($sessionStates)
  const sessions = useStore($sessions)
  const workingIds = useStore($workingSessionIds)
  const attentionIds = useStore($attentionSessionIds)
  const upstreamActiveRuntimeId = useStore($upstreamActiveRuntimeId)
  const selectedStoredSessionId = useStore($selectedStoredSessionId)
  const layoutActiveSessionId = useStore($layoutActiveSessionId)
  const endpoint = useStore($endpoint)
  const pausedIds = useStore($pausedSessionIds)
  const suspendedIds = useStore($suspendedSessionIds)
  const loadingIds = useStore($loadingSessionIds)
  const collapsedProjects = useStore($collapsedProjects)

  // 切走挂起连到上游收回（只收回 evictable 的会话）。
  useEffect(() => {
    connectSuspendToUpstream({
      releaseTranscript: runtimeId => releaseSessionTranscript(runtimeId),
      runtimeIdBySessionId: sessionId =>
        $sessionTiles.get().find(tile => tile.storedSessionId === sessionId)?.runtimeId ?? null
    })

    return () => setSuspendSessionHandler(null)
  }, [])

  // 上游选中的 stored 会话 → 布局层激活态（离开挂起、点开加载）。
  useEffect(() => {
    if (selectedStoredSessionId === null) {
      if (layoutActiveSessionId !== null) {
        newSession()
      }

      return
    }

    if (selectedStoredSessionId === layoutActiveSessionId) {
      return
    }

    const previousTile = layoutActiveSessionId
      ? tiles.find(tile => tile.storedSessionId === layoutActiveSessionId)
      : undefined
    const previousState = previousTile?.runtimeId ? states[previousTile.runtimeId] : undefined
    const isPreviousLive = Boolean(
      previousState?.busy ||
        previousState?.needsInput ||
        previousState?.awaitingResponse ||
        previousState?.turnLive
    )

    activateSession({ isPreviousLive, sessionId: selectedStoredSessionId })
  }, [layoutActiveSessionId, selectedStoredSessionId, states, tiles])

  // 挂起会话点开后，上游 runtime 状态一到即清 loading（数据已就绪）。
  useEffect(() => {
    if (!layoutActiveSessionId || !loadingIds.has(layoutActiveSessionId)) {
      return
    }

    const tile = tiles.find(candidate => candidate.storedSessionId === layoutActiveSessionId)

    if (tile?.runtimeId && states[tile.runtimeId]) {
      finishSessionLoading(layoutActiveSessionId)
    }
  }, [layoutActiveSessionId, loadingIds, states, tiles])

  const layoutSessions = useMemo<LayoutSession[]>(() => {
    const rows = new Map<string, SessionInfo>()

    for (const row of sessions) {
      rows.set(row.id, row)
    }

    return tiles.map(tile => {
      const row = rows.get(tile.storedSessionId)
      const state = tile.runtimeId ? states[tile.runtimeId] : undefined

      return toLayoutSession({
        flags: state
          ? {
              awaitingResponse: state.awaitingResponse,
              busy: state.busy,
              needsInput: state.needsInput,
              turnLive: state.turnLive
            }
          : undefined,
        paused: pausedIds.has(tile.storedSessionId),
        progress: null,
        suspended: suspendedIds.has(tile.storedSessionId),
        tile: {
          project: row?.cwd ? (projectNameForCwd(row.cwd) ?? undefined) : undefined,
          storedSessionId: tile.storedSessionId,
          title: row?.title ?? tile.workspaceTabTitle ?? undefined,
          updatedAt: row?.last_active ?? 0
        }
      })
    })
  }, [pausedIds, sessions, states, suspendedIds, tiles])

  const tasks = useMemo<TaskItem[]>(() => {
    const byId = new Map<string, LayoutSession>(layoutSessions.map(session => [session.id, session]))
    const items = new Map<string, TaskItem>()

    for (const sessionId of workingIds) {
      const session = byId.get(sessionId)

      if (session) {
        items.set(sessionId, {
          progress: null,
          sessionId,
          status: 'running',
          subtitle: '运行中',
          title: session.title
        })
      }
    }

    for (const sessionId of attentionIds) {
      const session = byId.get(sessionId)

      if (session) {
        items.set(sessionId, {
          progress: null,
          sessionId,
          status: 'waiting',
          subtitle: '待审批',
          title: session.title
        })
      }
    }

    return [...items.values()]
  }, [attentionIds, layoutSessions, workingIds])

  const groups = useMemo(
    () => groupSessionsByProject(layoutSessions, Date.now(), collapsedProjects),
    [collapsedProjects, layoutSessions]
  )

  const messageCount = upstreamActiveRuntimeId
    ? (states[upstreamActiveRuntimeId]?.messages.length ?? 0)
    : 0

  return (
    <HermesLayoutShell
      endpointLabel={endpoint === 'cloud' ? '云端 Hub' : '本地'}
      groups={groups}
      messageCount={messageCount}
      models={[]}
      onGoToSession={sessionId => navigate(sessionRoute(sessionId))}
      onSelectSession={session => navigate(sessionRoute(session.id))}
      tasks={tasks}
      usageSource={usageSource}
    >
      {children}
    </HermesLayoutShell>
  )
}

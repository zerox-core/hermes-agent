// Hermes 桌面 §1 — 布局壳接管挂载（方案 A：HermesLayoutShell 作为主窗口外框，
// 直接替换上游 LayoutTreeRoot + TitlebarControls + ChatSidebar + RightSidebarPane，
// 保留 ContribWiring 的网关、会话、流式、覆盖层与持久终端）。

import { useStore } from '@nanostores/react'
import { type ReactNode, useCallback, useEffect, useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router'

import {
  getDualEndStatus,
  onDualEndChanged,
  switchToCloud,
  switchToLocal
} from '@/api/dual-end'
import { PreviewTilePane } from '@/app/chat/right-rail'
import { TerminalSurface } from '@/app/contrib/surfaces'
import { openSessionFromPicker } from '@/app/open-session'
import { RightSidebarPane } from '@/app/right-sidebar'
import { AssistantSidebar } from '@/app/right-sidebar/assistant'
import { setTerminalTakeover } from '@/app/right-sidebar/store'
import { NEW_CHAT_ROUTE, SETTINGS_ROUTE } from '@/app/routes'
import { normalizeOrLocalPreviewTarget } from '@/lib/local-preview'
import { $dockedVisiblePreviewTabs, $previewTarget, openPreview } from '@/store/preview'
import { $freshSessionRequest } from '@/store/profile'
import { projectNameForCwd as projectNameFromProjects } from '@/store/projects'
import {
  $currentModel,
  $gatewayState,
  $selectedStoredSessionId,
  $sessions,
  $activeSessionId as $upstreamActiveRuntimeId,
  setModelPickerOpen
} from '@/store/session'
import {
  $attentionSessionIds,
  $focusedWorkspaceCwd,
  $sessionStates,
  $sessionTiles,
  $workingSessionIds,
  releaseSessionTranscript
} from '@/store/session-states'
import { useTheme } from '@/themes/context'
import type { SessionInfo } from '@/types/hermes'

import { connectSuspendToUpstream, toLayoutSession } from './adapters'
import { HermesLayoutShell } from './HermesLayoutShell'
import {
  $collapsedProjects,
  $endpoint,
  $activeSessionId as $layoutActiveSessionId,
  $loadingSessionIds,
  $pausedSessionIds,
  $rightPanelMode,
  $rightPanelOpen,
  $suspendedSessionIds,
  $workbenchTab,
  activateSession,
  finishSessionLoading,
  newSession,
  setConnectionStatus,
  setEndpoint,
  setSuspendSessionHandler,
  setWorkbenchTab
} from './layout-store'
import { groupSessionsByProject } from './session-state'
import { type ThemeDotKind, ThemeDots } from './TopBar'
import type { Endpoint, LayoutSession, TaskItem } from './types'
import { LocalTokenUsageSource } from './usage-source'

const usageSource = new LocalTokenUsageSource()

function PreviewWorkbenchBody() {
  const previewTabs = useStore($dockedVisiblePreviewTabs)
  const previewTarget = useStore($previewTarget)
  const activeTab = previewTabs.find(tab => tab.target === previewTarget) ?? previewTabs[0]

  if (!activeTab) {
    return (
      <div className="hl-pane-empty">
        暂无打开的预览。请在“文件”页签点击文件，或等待 Agent 打开网页/文档预览。
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-(--hl-line) bg-(--hl-surface)">
      <PreviewTilePane tabId={activeTab.id} />
    </div>
  )
}

export function HermesLayoutWorkspace({
  banners,
  children
}: {
  banners?: ReactNode
  children: ReactNode
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const tiles = useStore($sessionTiles)
  const states = useStore($sessionStates)
  const sessions = useStore($sessions)
  const workingIds = useStore($workingSessionIds)
  const attentionIds = useStore($attentionSessionIds)
  const upstreamActiveRuntimeId = useStore($upstreamActiveRuntimeId)
  const selectedStoredSessionId = useStore($selectedStoredSessionId)
  const layoutActiveSessionId = useStore($layoutActiveSessionId)
  const endpoint = useStore($endpoint)
  const gatewayState = useStore($gatewayState)
  const currentModel = useStore($currentModel)
  const pausedIds = useStore($pausedSessionIds)
  const suspendedIds = useStore($suspendedSessionIds)
  const loadingIds = useStore($loadingSessionIds)
  const collapsedProjects = useStore($collapsedProjects)
  const rightPanelOpen = useStore($rightPanelOpen)
  const rightPanelMode = useStore($rightPanelMode)
  const workbenchTab = useStore($workbenchTab)
  const { resolvedMode, setMode, setTheme, themeName } = useTheme()

  // 切走挂起连到上游收回（只收回 evictable 的会话）。
  useEffect(() => {
    connectSuspendToUpstream({
      releaseTranscript: runtimeId => releaseSessionTranscript(runtimeId),
      runtimeIdBySessionId: sessionId =>
        $sessionTiles.get().find(tile => tile.storedSessionId === sessionId)?.runtimeId ?? null
    })

    return () => setSuspendSessionHandler(null)
  }, [])

  // 同步双端租约状态与网关连接状态到顶栏指示。
  useEffect(() => {
    let alive = true

    getDualEndStatus()
      .then(status => {
        if (!alive) {
          return
        }

        if (status.mode === 'cloud' || status.mode === 'local') {
          setEndpoint(status.mode)
        }
      })
      .catch(() => undefined)

    let unsubscribe: (() => void) | undefined

    try {
      unsubscribe = onDualEndChanged(status => {
        if (!alive) {
          return
        }

        if (status.mode === 'cloud' || status.mode === 'local') {
          setEndpoint(status.mode)
        }
      })
    } catch {
      unsubscribe = undefined
    }

    return () => {
      alive = false
      unsubscribe?.()
    }
  }, [])

  useEffect(() => {
    if (gatewayState === 'open') {
      setConnectionStatus('connected')
    } else if (gatewayState === 'connecting') {
      setConnectionStatus('connecting')
    } else {
      setConnectionStatus('disconnected')
    }
  }, [gatewayState])

  // 工作台切换到“终端”且右侧栏打开时激活持久终端槽位；切走或收起时挂起。
  useEffect(() => {
    const active = rightPanelOpen && rightPanelMode === 'workbench' && workbenchTab === 'terminal'
    setTerminalTakeover(active)

    return () => setTerminalTakeover(false)
  }, [rightPanelMode, rightPanelOpen, workbenchTab])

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

  // 合并 $sessions 与 $sessionTiles，避免仅显示已打开标签而漏掉历史会话。
  const layoutSessions = useMemo<LayoutSession[]>(() => {
    const rows = new Map<string, SessionInfo>()

    for (const row of sessions) {
      rows.set(row.id, row)
    }

    const runtimeByStored = new Map<string, string>()
    const tileTitleByStored = new Map<string, string>()

    for (const tile of tiles) {
      if (tile.runtimeId) {
        runtimeByStored.set(tile.storedSessionId, tile.runtimeId)
      }

      if (tile.workspaceTabTitle) {
        tileTitleByStored.set(tile.storedSessionId, tile.workspaceTabTitle)
      }
    }

    if (selectedStoredSessionId && upstreamActiveRuntimeId && !runtimeByStored.has(selectedStoredSessionId)) {
      runtimeByStored.set(selectedStoredSessionId, upstreamActiveRuntimeId)
    }

    const orderedIds: string[] = []
    const seen = new Set<string>()

    for (const row of sessions) {
      if (!seen.has(row.id)) {
        seen.add(row.id)
        orderedIds.push(row.id)
      }
    }

    for (const tile of tiles) {
      if (!seen.has(tile.storedSessionId)) {
        seen.add(tile.storedSessionId)
        orderedIds.push(tile.storedSessionId)
      }
    }

    return orderedIds.map(storedSessionId => {
      const row = rows.get(storedSessionId)
      const runtimeId = runtimeByStored.get(storedSessionId)
      const state = runtimeId ? states[runtimeId] : undefined

      return toLayoutSession({
        flags: state
          ? {
              awaitingResponse: state.awaitingResponse,
              busy: state.busy,
              needsInput: state.needsInput,
              turnLive: state.turnLive
            }
          : undefined,
        paused: pausedIds.has(storedSessionId),
        progress: null,
        suspended: suspendedIds.has(storedSessionId),
        tile: {
          project: row?.cwd ? (projectNameFromProjects(row.cwd) ?? undefined) : undefined,
          storedSessionId,
          title: row?.title ?? tileTitleByStored.get(storedSessionId) ?? undefined,
          updatedAt: row?.last_active ?? 0
        }
      })
    })
  }, [pausedIds, selectedStoredSessionId, sessions, states, suspendedIds, tiles, upstreamActiveRuntimeId])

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

  const handleNewSession = useCallback(() => {
    newSession()

    if (location.pathname === NEW_CHAT_ROUTE) {
      $freshSessionRequest.set($freshSessionRequest.get() + 1)
    } else {
      navigate(NEW_CHAT_ROUTE)
    }
  }, [location.pathname, navigate])

  const handleSelectSession = useCallback(
    (sessionId: string) => {
      openSessionFromPicker(sessionId, navigate, 'in-place')
    },
    [navigate]
  )

  const handleSwitchEndpoint = useCallback((next: Endpoint) => {
    setEndpoint(next)
    const action = next === 'cloud' ? switchToCloud : switchToLocal
    void action().catch(() => undefined)
  }, [])

  const openFilePreview = useCallback((path: string) => {
    void normalizeOrLocalPreviewTarget(path, $focusedWorkspaceCwd.get() || undefined)
      .then(target => {
        if (target) {
          openPreview(target)
          setWorkbenchTab('preview')
        }
      })
      .catch(() => undefined)
  }, [])

  const activeThemeDot: ThemeDotKind =
    themeName === 'horizons' ? (resolvedMode === 'dark' ? 'space' : 'forest') : null

  const handleThemeDotSelect = useCallback(
    (kind: Exclude<ThemeDotKind, null>) => {
      setTheme('horizons')
      setMode(kind === 'space' ? 'dark' : 'light')
    },
    [setMode, setTheme]
  )

  const workbenchBodies = useMemo(
    () => ({
      files: (
        <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-(--hl-line) bg-(--hl-surface)">
          <RightSidebarPane
            embedded
            onActivateFile={openFilePreview}
            onActivateFolder={openFilePreview}
          />
        </div>
      ),
      preview: <PreviewWorkbenchBody />,
      terminal: (
        <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-[14px] border border-(--hl-line) bg-(--hl-surface)">
          <TerminalSurface />
        </div>
      )
    }),
    [openFilePreview]
  )

  const assistantBody = useMemo(
    () => (
      <div className="min-w-0">
        <AssistantSidebar />
      </div>
    ),
    []
  )

  return (
    <HermesLayoutShell
      assistantBody={assistantBody}
      banners={banners}
      currentModelName={currentModel || null}
      endpointLabel={endpoint === 'cloud' ? '云端 Hub' : '本地'}
      groups={groups}
      messageCount={messageCount}
      models={[]}
      onGoToSession={handleSelectSession}
      onNewSession={handleNewSession}
      onOpenModelPicker={() => setModelPickerOpen(true)}
      onOpenSettings={() => navigate(SETTINGS_ROUTE)}
      onSelectSession={session => handleSelectSession(session.id)}
      onSwitchEndpoint={handleSwitchEndpoint}
      tasks={tasks}
      themeDots={<ThemeDots active={activeThemeDot} onSelect={handleThemeDotSelect} />}
      usageSource={usageSource}
      workbenchBodies={workbenchBodies}
    >
      {children}
    </HermesLayoutShell>
  )
}

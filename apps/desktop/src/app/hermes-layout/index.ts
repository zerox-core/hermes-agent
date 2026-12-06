// Hermes 桌面 §1 前端 UI 布局 — 公共导出。

export { connectSuspendToUpstream, makeSuspendHandler, toLayoutSession, toLayoutSessionState } from './adapters'
export type { SessionFlags, TileLike } from './adapters'
export { ArtifactCard, AssistantMessage, ChatSurface, ToolCallRow, UserMessage } from './ChatSurface'
export type { ArtifactCardProps, ChatSurfaceProps, ToolCallRowProps } from './ChatSurface'
export { CommandPaletteEntry, HERMES_LAYOUT_COMMAND_LABELS, HERMES_LAYOUT_COMMAND_ROUTES } from './CommandPaletteEntry'
export type { LayoutCommandId } from './CommandPaletteEntry'
export { HermesLayoutShell } from './HermesLayoutShell'
export type { HermesLayoutShellProps } from './HermesLayoutShell'
export {
  $activeSessionId,
  $assistantTool,
  $collapsedProjects,
  $connectionStatus,
  $endpoint,
  $firstMessageSent,
  $loadingSessionIds,
  $pausedSessionIds,
  $rightPanelMode,
  $rightPanelOpen,
  $suspendedSessionIds,
  $taskCenterOpen,
  $workbenchTab,
  activateSession,
  finishSessionLoading,
  layoutSessionState,
  markFirstMessageSent,
  newSession,
  resetLayoutStoreForTests,
  setAssistantTool,
  setConnectionStatus,
  setEndpoint,
  setRightPanelMode,
  setSessionPaused,
  setSessionSuspended,
  setSuspendSessionHandler,
  setTaskCenterOpen,
  setWorkbenchTab,
  toggleProjectCollapsed,
  toggleRightPanel,
  toggleTaskCenter
} from './layout-store'
export type { SuspendSessionHandler } from './layout-store'
export { registerHermesLayout, reportConnectionStatus } from './register'
export { RightPanel, StarburstMark } from './RightPanel'
export type { RightPanelProps } from './RightPanel'
export {
  deriveSessionState,
  groupSessionsByProject,
  isCrossEndMain,
  isSameLocalDay,
  PROGRESS_RING_CIRCUMFERENCE,
  progressRingOffset,
  shouldShowUsage,
  TODAY_GROUP_NAME,
  UNGROUPED_NAME
} from './session-state'
export type { UpstreamSessionFlags } from './session-state'
export { SessionSidebar, StatusIcon } from './SessionSidebar'
export type { SessionSidebarProps } from './SessionSidebar'
export { TaskCenter, taskCenterBadgeCount, TaskCenterButton } from './TaskCenter'
export type { TaskCenterProps } from './TaskCenter'
export { TokenHeatmap } from './TokenHeatmap'
export type { TokenHeatmapProps } from './TokenHeatmap'
export { TokenUsagePanel } from './TokenUsagePanel'
export type { TokenUsagePanelProps } from './TokenUsagePanel'
export { ConnectionStatus, EndpointSwitch, ModelSelector, readHubModel, RightPanelToggle, SettingsButton, ThemeDots, useHubModel } from './TopBar'
export type { HubModelState, ModelOption, ModelSelectorProps, ThemeDotKind } from './TopBar'
export type {
  AssistantToolId,
  Endpoint,
  HeatCell,
  ConnectionStatus as LayoutConnectionStatus,
  LayoutSession,
  ProjectGroup,
  RightPanelMode,
  SessionState,
  TaskItem,
  ThreadKind,
  UsageDay,
  WorkbenchTab
} from './types'
export {
  buildHeatmapCells,
  dayTotal,
  HEATMAP_CELL,
  HEATMAP_COLUMNS,
  HEATMAP_GAP,
  HEATMAP_ROWS,
  HEATMAP_VIEWBOX,
  HUB_USAGE_ENDPOINT_SPEC,
  HubTokenUsageSource,
  LOCAL_USAGE_STORAGE_KEY,
  LocalTokenUsageSource,
  toLocalDateString,
  usageLevel
} from './usage-source'
export type { TokenUsageSource, TurnUsage } from './usage-source'

// Hermes 桌面 §1 — 布局壳：顶栏 + 左栏 + 中间聊天 + 右侧面板。
//
// 网格：原型 258px / 1fr / 296px（上游 SIDEBAR_DEFAULT_WIDTH 是
// 237px；原型定稿用 258px，本壳按原型，调用方可传 sidebarWidth 覆盖）。
// 性能基线（§1.8）：
// - 一次只活一个会话：children 只渲染当前激活会话的内容
//   （调用方按 activeSessionId 传；非当前会话不挂载）；
// - 预览/终端隐藏挂起：RightPanel 内部条件渲染，未激活页签不挂载；
// - 模糊只小面积（任务中心浮层）；动效只 transform/opacity（theme.css）。
// 本壳不接管上游 transcript/路由：会话切换、导航由调用方通过
// onSelectSession / onGoToSession 完成（路由用 app/routes.ts 的
// sessionRoute()）。

import { useStore } from '@nanostores/react'
import type { ReactNode } from 'react'

import { ChatSurface } from './ChatSurface'
import { CommandPaletteEntry } from './CommandPaletteEntry'
import { $activeSessionId, $rightPanelOpen, newSession } from './layout-store'
import { RightPanel } from './RightPanel'
import { shouldShowUsage } from './session-state'
import { SessionSidebar } from './SessionSidebar'
import { TaskCenter, TaskCenterButton } from './TaskCenter'
import { TokenUsagePanel } from './TokenUsagePanel'
import {
  ConnectionStatus,
  EndpointSwitch,
  type ModelOption,
  ModelSelector,
  RightPanelToggle,
  SettingsButton
} from './TopBar'
import type { Endpoint, LayoutSession, ProjectGroup, TaskItem, WorkbenchTab } from './types'
import type { TokenUsageSource } from './usage-source'

export interface HermesLayoutShellProps {
  groups: ProjectGroup[]
  tasks: TaskItem[]
  models: ModelOption[]
  /** 当前模型显示名回退（未配置 Hub 时取上游当前模型）。 */
  currentModelName?: string | null
  /** 当前激活会话的消息数（用量面板判定用；新会话为 0）。 */
  messageCount: number
  usageSource: TokenUsageSource
  todaySummary?: { done: number; label: string; total: number } | null
  /** 当前激活会话的聊天内容（只挂载当前会话的）。 */
  children: ReactNode
  /** 工作台三页签内容（复用上游组件；未激活页签不渲染）。 */
  workbenchBodies?: Partial<Record<WorkbenchTab, ReactNode>>
  assistantBody?: ReactNode
  banners?: ReactNode
  endpointLabel: string
  onNewSession?: () => void
  onOpenModelPicker?: () => void
  onOpenSettings?: () => void
  onSwitchEndpoint?: (endpoint: Endpoint) => void
  onSelectSession: (session: LayoutSession) => void
  onGoToSession: (sessionId: string) => void
  themeDots?: ReactNode
}

export function HermesLayoutShell({
  assistantBody,
  banners,
  children,
  currentModelName,
  endpointLabel,
  groups,
  messageCount,
  models,
  onGoToSession,
  onNewSession,
  onOpenModelPicker,
  onOpenSettings,
  onSelectSession,
  onSwitchEndpoint,
  tasks,
  themeDots,
  todaySummary,
  usageSource,
  workbenchBodies
}: HermesLayoutShellProps) {
  const activeSessionId = useStore($activeSessionId)
  const rightOpen = useStore($rightPanelOpen)
  const showUsage = shouldShowUsage({ messageCount, selectedSessionId: activeSessionId })

  return (
    <div className="hl hl-shell">
      <header className="hl-topbar">
        <EndpointSwitch onSwitch={onSwitchEndpoint} />
        <ConnectionStatus />
        <span className="hl-spacer" />
        <ModelSelector fallbackModel={currentModelName} models={models} onOpenPicker={onOpenModelPicker} />
        <TaskCenterButton tasks={tasks} />
        {themeDots}
        <CommandPaletteEntry />
        <RightPanelToggle />
        {onOpenSettings && <SettingsButton onOpen={onOpenSettings} />}
      </header>

      {banners}

      <TaskCenter onGoToSession={onGoToSession} tasks={tasks} />

      <div className="hl-workbench" data-right={rightOpen ? 'open' : 'closed'}>
        <SessionSidebar
          groups={groups}
          onNewSession={() => (onNewSession ? onNewSession() : newSession())}
          onSelectSession={onSelectSession}
          todaySummary={todaySummary}
        />
        <ChatSurface
          usagePanel={
            showUsage ? <TokenUsagePanel source={usageSource} visible={showUsage} /> : null
          }
        >
          {children}
        </ChatSurface>
        <RightPanel
          assistantBody={assistantBody}
          endpointLabel={endpointLabel}
          open={rightOpen}
          workbenchBodies={workbenchBodies}
        />
      </div>
    </div>
  )
}

// Hermes 桌面 §1.4 — 右侧面板：助手侧栏 / 工作台分段切换。
//
// - 助手侧栏：目录 / 权限 / 身份切换带滑动选择块与“当前：X”行
//   （原型 .p-tools + .p-tool-cap）；
// - 只做面板骨架与切换，不做人设卡、记忆卡数据填充：人设/记忆
//   卡片位置留空态占位（明确标“待接”，不编假数据）；
// - 工作台：文件 / 预览 / 终端三个页签，内容由调用方以 ReactNode
//   传入（复用上游 preview/file/terminal 的已有组件）；
// - 隐藏时挂起：面板关闭（open=false）或页签未激活时，对应内容
//   不渲染（条件渲染，不是 CSS 藏），预览/终端因此停止产帧；
//   重新打开时由调用方按需恢复。

import type { ReactNode } from 'react'

import {
  $assistantTool,
  $rightPanelMode,
  $workbenchTab,
  setAssistantTool,
  setRightPanelMode,
  setWorkbenchTab
} from './layout-store'
import type { AssistantToolId, RightPanelMode, WorkbenchTab } from './types'
import { useStore } from '@nanostores/react'

const ASSISTANT_TOOLS: { cap: string; id: AssistantToolId; label: string }[] = [
  { cap: '会话与文件目录', id: 'directory', label: '目录' },
  { cap: '工具调用权限', id: 'permissions', label: '权限' },
  { cap: '身份 · 人设与记忆', id: 'identity', label: '身份' }
]

const WORKBENCH_TABS: { id: WorkbenchTab; label: string }[] = [
  { id: 'files', label: '文件' },
  { id: 'preview', label: '预览' },
  { id: 'terminal', label: '终端' }
]

export interface RightPanelProps {
  open: boolean
  /** 助手侧栏内容（目录/权限/身份三档的正文，由调用方按 tool 切换）。 */
  assistantBody?: ReactNode
  /** 工作台三页签内容；未激活的页签不渲染（调用方传全部三份，本层按需取）。 */
  workbenchBodies?: Partial<Record<WorkbenchTab, ReactNode>>
  /** 当前端点文案（助手页“当前端点”行用，如“云端 Hub”）。 */
  endpointLabel: string
}

/** 陶土橙星爆占位（像素马已移除；正式 Hermes 形象由 Johnson 另行设计）。 */
export function StarburstMark() {
  return (
    <svg
      aria-hidden="true"
      className="hl-starburst"
      focusable="false"
      viewBox="0 0 48 48"
    >
      <path
        d="M24 5c2 10.8 5.3 14.1 16 16-10.7 1.9-14 5.2-16 16-2-10.8-5.3-14.1-16-16 10.7-1.9 14-5.2 16-16z"
        fill="currentColor"
      />
      <circle cx="35.5" cy="33.5" fill="currentColor" opacity=".55" r="2.6" />
    </svg>
  )
}

export function RightPanel({ assistantBody, endpointLabel, open, workbenchBodies }: RightPanelProps) {
  const mode = useStore($rightPanelMode)
  const tab = useStore($workbenchTab)
  const tool = useStore($assistantTool)

  if (!open) {
    return null
  }

  const activeTool =
    ASSISTANT_TOOLS.find(item => item.id === tool) ?? ASSISTANT_TOOLS.find(item => item.id === 'identity') ?? {
      cap: '身份 · 人设与记忆',
      id: 'identity' as AssistantToolId,
      label: '身份'
    }

  return (
    <aside className="hl-inspector" data-mode={mode}>
      <div aria-label="右侧栏模式切换" className="hl-seg" data-value={mode} role="group">
        <span aria-hidden="true" className="hl-seg-thumb" />
        {(['assistant', 'workbench'] as const).map((value: RightPanelMode) => (
          <button
            key={value}
            aria-pressed={mode === value}
            onClick={() => setRightPanelMode(value)}
            type="button"
          >
            {value === 'assistant' ? '助手' : '工作台'}
          </button>
        ))}
      </div>

      {mode === 'assistant' && (
        <div className="hl-pmode">
          <div className="hl-p-hero">
            <div className="hl-p-avatar">
              <StarburstMark />
            </div>
            <div className="hl-p-name">Hermes</div>
            <div className="hl-p-status">
              <span aria-hidden="true" className="hl-dot hl-dot-pulse" />
              已连接 · {endpointLabel}
            </div>
          </div>

          <div aria-label="助手工具切换" className="hl-p-tools" role="group">
            <span
              aria-hidden="true"
              className="hl-pthumb"
              style={{ transform: `translateX(${ASSISTANT_TOOLS.findIndex(item => item.id === tool) * 100}%)` }}
            />
            {ASSISTANT_TOOLS.map(item => (
              <button
                key={item.id}
                aria-pressed={tool === item.id}
                onClick={() => setAssistantTool(item.id)}
                type="button"
              >
                {item.label}
              </button>
            ))}
          </div>
          <p aria-live="polite" className="hl-p-tool-cap">
            <span aria-hidden="true" className="hl-dot hl-dot-pulse" />
            当前：<b>{activeTool.label}</b>
            <span>{activeTool.cap}</span>
          </p>

          {assistantBody ?? (
            <div className="hl-p-empty">
              <p>人设卡、记忆卡数据填充不在 §1 范围，待记忆互通阶段接。</p>
              <p>当前端点：{endpointLabel}</p>
            </div>
          )}
        </div>
      )}

      {mode === 'workbench' && (
        <div className="hl-ws-wrap">
          <div aria-label="工作台页签" className="hl-tabs" role="tablist">
            <span
              aria-hidden="true"
              className="hl-tthumb"
              style={{ transform: `translateX(${WORKBENCH_TABS.findIndex(item => item.id === tab) * 100}%)` }}
            />
            {WORKBENCH_TABS.map(item => (
              <button
                key={item.id}
                aria-selected={tab === item.id}
                onClick={() => setWorkbenchTab(item.id)}
                role="tab"
                type="button"
              >
                {item.label}
              </button>
            ))}
          </div>
          {/* 只渲染激活页签：预览/终端隐藏时挂起，不产帧。 */}
          <div className="hl-pane" data-pane={tab} role="tabpanel">
            {workbenchBodies?.[tab] ?? (
              <p className="hl-pane-empty">
                {tab === 'files' ? '文件' : tab === 'preview' ? '预览' : '终端'}
                内容复用上游组件，由调用方传入。
              </p>
            )}
          </div>
        </div>
      )}
    </aside>
  )
}

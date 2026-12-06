// Hermes 桌面 §1.3 — 中间聊天：Claude 式排版。
//
// - 助手回复全宽无气泡（.hl-msg-ai，不套气泡背景）；
// - 用户消息右侧气泡（原型 .msg.me）；
// - 工具步骤是无边框工具调用行（.hl-tcall，无边框、无 pill 芯片）；
// - 大纲类结构化输出用 Artifact 卡片（.hl-artifact，点开进右侧文件）；
// - 禁止：厚蓝进度条、无 pill 芯片（本层不提供这两种元素）。
//
// 本文件只提供呈现组件，不接管上游的 transcript/流式逻辑：
// 调用方把上游消息映射成这三个组件（或把整段 transcript 作为
// children 传给 ChatSurface）。流式进行态用文字 + 脉冲点表示，
// 不用横向进度条。

import type { ReactNode } from 'react'

export interface ToolCallRowProps {
  /** 工具名，如“检索记忆”。 */
  name: string
  /** 明细，如“命中 12 条 · 含昨晚 Android 的对话”。 */
  detail?: string
  done?: boolean
}

/** 无边框工具调用行（原型 .tcall）。 */
export function ToolCallRow({ detail, done = true, name }: ToolCallRowProps) {
  return (
    <div className="hl-tcall" role="status">
      <span aria-hidden="true" className="hl-tcall-ic">
        {done ? (
          <svg fill="none" height="11" stroke="currentColor" strokeWidth="3.4" viewBox="0 0 24 24" width="11">
            <path d="M4 13l5 5L20 7" strokeLinecap="round" />
          </svg>
        ) : (
          <span className="hl-dot hl-dot-pulse" />
        )}
      </span>
      <span className="hl-tcall-name">{name}</span>
      {detail && <span className="hl-tcall-detail">{detail}</span>}
    </div>
  )
}

export interface ArtifactCardProps {
  /** 文档标题，如“项目大纲”。 */
  title: string
  subtitle: string
  /** 点开头：进右侧文件页签（调用方调 setWorkbenchTab('files')）。 */
  onOpen: () => void
  children: ReactNode
}

/** 大纲用 Artifact 卡片（原型 .artifact）。 */
export function ArtifactCard({ children, onOpen, subtitle, title }: ArtifactCardProps) {
  return (
    <div aria-label={title} className="hl-artifact">
      <button className="hl-af-head" onClick={onOpen} type="button">
        <span aria-hidden="true" className="hl-af-ic">
          <svg fill="none" height="17" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24" width="17">
            <path d="M6 2.5h8L19 8v13.5H6z" strokeLinecap="round" />
            <path d="M13.5 2.5V8H19" />
          </svg>
        </span>
        <span className="hl-af-title">
          <b>{title}</b>
          <span>{subtitle}</span>
        </span>
        <span aria-hidden="true" className="hl-af-open">
          <svg fill="none" height="15" stroke="currentColor" strokeWidth="2.4" viewBox="0 0 24 24" width="15">
            <path d="M9 5l7 7-7 7" strokeLinecap="round" />
          </svg>
        </span>
      </button>
      <div className="hl-af-body">{children}</div>
    </div>
  )
}

/** 助手消息：全宽无气泡。 */
export function AssistantMessage({ children }: { children: ReactNode }) {
  return <div className="hl-msg-ai">{children}</div>
}

/** 用户消息：右侧气泡。 */
export function UserMessage({ children }: { children: ReactNode }) {
  return <div className="hl-msg-user">{children}</div>
}

export interface ChatSurfaceProps {
  children: ReactNode
  /** 空白新会话时才挂载的用量面板（调用方用 shouldShowUsage 判定后传入）。 */
  usagePanel?: ReactNode
}

/** 聊天区容器：用量面板与对话区纵向排布，children 占满剩余视口高度，不破坏上游 Thread/Composer 滚动模型。 */
export function ChatSurface({ children, usagePanel }: ChatSurfaceProps) {
  return (
    <main className="hl-chat">
      {usagePanel && <div className="hl-usage-dock">{usagePanel}</div>}
      <div className="hl-chat-body">{children}</div>
    </main>
  )
}

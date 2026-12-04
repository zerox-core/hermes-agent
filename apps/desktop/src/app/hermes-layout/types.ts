// Hermes 桌面 §1 前端 UI 布局 — 共享类型。
//
// 来源：定稿 mock 原型
// `apps/desktop/docs/frontend-design-prototype/index.html`
// （hermes-agent 分支 codex/hermes-desktop-frontend-prototype，c5ef2f8a）
// 与计划 §1.2 的逐项落地。类型层不依赖任何上游 store，只描述布局
// 自己的状态；与上游的衔接见 adapters.ts 与 docs/hermes-ui-layout.md。

/** 双端：本地运行 / 云端 Hub。只做开关 UI 与状态展示，不做租约逻辑。 */
export type Endpoint = 'cloud' | 'local'

/** 连接状态：来自租约/连接状态机（上游），这里只展示。 */
export type ConnectionStatus =
  | 'connected'
  | 'connecting'
  | 'standby'
  | 'disconnected'

/** 会话运行状态（原型 .sess-item 的 is-* 状态）。 */
export type SessionState = 'idle' | 'paused' | 'running' | 'suspended' | 'waiting'

/**
 * 会话归属：跨端 `main`（thread_id='main'，web/Android/飞书/桌面共用）
 * 与本地项目独立 thread（桌面本地项目会话，各自独立 thread）。
 * 判定见 session-state.ts 的 isCrossEndMain()。
 */
export type ThreadKind = 'cross-end-main' | 'local-project'

export interface LayoutSession {
  /** 上游 stored session id（路由与 $sessionTiles 的键）。 */
  id: string
  title: string
  /** 所属项目；缺省进“未分组”。 */
  project?: string
  /** 最近活动时间戳（毫秒），用于“今天”分组与排序。 */
  updatedAt: number
  state: SessionState
  /** 运行进度 0..1（running 时画进度环；未知为 null）。 */
  progress: number | null
  /** 来源渠道：桌面 / Android / Web / 飞书 / 本地。 */
  channel?: string
  threadKind: ThreadKind
  /** 是否当前激活会话。 */
  active?: boolean
  /** 是否正在按需加载（挂起会话点开后 650ms 内）。 */
  loading?: boolean
}

export interface ProjectGroup {
  /** 项目名；"今天" 是按日聚合的特殊组，永远排在最上。 */
  name: string
  /** true = “今天”组（今天有活动的会话），false = 普通项目组。 */
  isToday: boolean
  sessions: LayoutSession[]
  /** 会话数徽标。 */
  count: number
  collapsed: boolean
}

/** 多任务中心行：只列运行中 / 待审批会话。 */
export interface TaskItem {
  sessionId: string
  title: string
  /** 运行中 / 待审批 / 已暂停（暂停后仍留在列表，可恢复）。 */
  status: 'paused' | 'running' | 'waiting'
  /** 进度 0..1（waiting 时为已完成占比，见原型 80%）。 */
  progress: number | null
  subtitle: string
}

/** 右侧面板模式：助手侧栏 / 工作台（原型 .mode-seg）。 */
export type RightPanelMode = 'assistant' | 'workbench'

/** 工作台页签：文件 / 预览 / 终端（复用上游，隐藏时挂起）。 */
export type WorkbenchTab = 'files' | 'preview' | 'terminal'

/** 助手侧栏工具切换：目录 / 权限 / 身份（原型 .p-tools）。 */
export type AssistantToolId = 'directory' | 'identity' | 'permissions'

/** 一日用量（本地计数口径；Hub 口径待接，见 usage-source.ts）。 */
export interface UsageDay {
  /** 本地日期 YYYY-MM-DD。 */
  date: string
  input: number
  output: number
  cached: number
}

/** 热力格一格：53 周 × 7 天中的一天。 */
export interface HeatCell {
  date: string
  /** 0..4（0 = 无数据/无用量）。未来日期不画数据格。 */
  level: 0 | 1 | 2 | 3 | 4
  tokens: number
  future: boolean
}

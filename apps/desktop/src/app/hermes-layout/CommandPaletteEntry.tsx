// Hermes 桌面 §1.5 — 命令面板 ⌘K：只改入口样式，复用上游。
//
// 上游事实（main d575f189）：
// - 命令面板本体在 app/command-palette，开关在
//   store/command-palette.ts：openCommandPalette() / $commandPaletteOpen；
//   ⌘K/Ctrl+K 的全局绑定已在上游，本层不另绑、不另建面板。
// - 六个入口复用上游路由（app/routes.ts 已验证）：
//   Skills → /capabilities，Cron（定时任务）→ /cron，Agents（子代理）→ /agents，
//   网关（消息网关）→ /messaging，Starmap → /starmap，设置 → /settings。
// 本文件只提供：入口按钮（原型 dock 的“⌘K 全部功能”样式）+ 路由映射表
// （单测覆盖）+ 打开上游面板的调用。

import { openCommandPalette } from '@/store/command-palette'

export const HERMES_LAYOUT_COMMAND_ROUTES = {
  agents: '/agents',
  capabilities: '/capabilities',
  cron: '/cron',
  gateway: '/messaging',
  settings: '/settings',
  starmap: '/starmap'
} as const

export type LayoutCommandId = keyof typeof HERMES_LAYOUT_COMMAND_ROUTES

export const HERMES_LAYOUT_COMMAND_LABELS: Record<LayoutCommandId, string> = {
  agents: '子代理',
  capabilities: 'Skills',
  cron: '定时任务',
  gateway: '消息网关',
  settings: '设置 · 同步',
  starmap: 'Starmap'
}

/** ⌘K 入口按钮：点开上游命令面板（本体、搜索、页面均复用上游）。 */
export function CommandPaletteEntry() {
  return (
    <button
      aria-label="命令面板"
      className="hl-iconbtn"
      onClick={() => openCommandPalette()}
      title="全部功能 (⌘K)"
      type="button"
    >
      <svg
        aria-hidden="true"
        fill="none"
        height="15"
        stroke="currentColor"
        strokeWidth="2.2"
        viewBox="0 0 24 24"
        width="15"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
      </svg>
      <span>全部功能</span>
      <kbd className="hl-kbd">⌘K</kbd>
    </button>
  )
}

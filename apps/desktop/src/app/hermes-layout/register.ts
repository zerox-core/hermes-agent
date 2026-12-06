// Hermes 桌面 §1 — 布局层初始化（方案 A：由 HermesLayoutShell 直接接管顶栏，
// 不再把控件重复注册进上游 titleBar.center / titleBar.right 槽位）。

import { $endpoint, setConnectionStatus, setEndpoint } from './layout-store'
import type { TaskItem } from './types'

export interface RegisterHermesLayoutInput {
  /** 多任务中心初始任务列表（保留兼容类型）。 */
  tasks?: TaskItem[]
  /** 初始端点（默认云端，与原型一致）。 */
  endpoint?: 'cloud' | 'local'
}

/** 初始化布局层默认端点；方案 A 下顶栏由 HermesLayoutShell 独自渲染，不向 titleBar 槽位重复注册。 */
export function registerHermesLayout(input: RegisterHermesLayoutInput = {}): () => void {
  if (input.endpoint) {
    setEndpoint(input.endpoint)
  }

  return () => {}
}

/** 连接状态机接入点：调用方把租约/连接状态推到布局层（只展示）。 */
export function reportConnectionStatus(
  status: Parameters<typeof setConnectionStatus>[0]
): void {
  setConnectionStatus(status)
}

export { $endpoint }

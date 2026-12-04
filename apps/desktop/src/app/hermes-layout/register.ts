// Hermes 桌面 §1 — 顶栏接线（渲染器侧）。
//
// 在 src/main.tsx 的主窗口分支里调用一次（overlay/quick/wake
// 窗口不调用）。把 §1.1 / §1.7 的顶栏件注册进上游已验证的
// titleBar 槽位（app/shell/titlebar-controls.tsx）：
// - titleBar.center：双端切换 + 连接状态（原型顶栏左侧位置）；
// - titleBar.right：多任务中心入口（带徽标）。
// 模型选择器不另注册进 titleBar.right：上游顶栏已有模型菜单
// （model-menu-panel），再注册一个会造成两个模型入口；
// 模型选择器放在 HermesLayoutShell 的顶栏里（TopBar.ModelSelector），
// 其值同样走 hub-config 双读/双写（见 TopBar.tsx）。
// 命令面板入口（⌘K）复用上游：全局绑定与面板本体已在上游，
// 本层只在壳里放 CommandPaletteEntry 按钮，不另绑快捷键。
// 同 id 重复注册会覆盖（contrib/types.ts），所以本函数可安全重调。

import { registry } from '@/contrib/registry'
import { createElement } from 'react'

import { TaskCenterButton } from './TaskCenter'
import { ConnectionStatus, EndpointSwitch } from './TopBar'
import { $endpoint, setConnectionStatus, setEndpoint } from './layout-store'
import type { TaskItem } from './types'

let registered = false
let unregisterRegistered: (() => void) | null = null

export interface RegisterHermesLayoutInput {
  /** 多任务中心初始任务列表（调用方之后用 props 更新 TaskCenter）。 */
  tasks?: TaskItem[]
  /** 初始端点（默认云端，与原型一致）。 */
  endpoint?: 'cloud' | 'local'
}

/** 注册顶栏件。返回注销函数；重复调用返回上一次的注销函数。 */
export function registerHermesLayout(input: RegisterHermesLayoutInput = {}): () => void {
  if (input.endpoint) {
    setEndpoint(input.endpoint)
  }

  if (registered) {
    return () => {
      unregisterRegistered?.()
      unregisterRegistered = null
      registered = false
    }
  }

  registered = true

  const tasks = input.tasks ?? []

  const unregister = registry.registerMany([
    {
      area: 'titleBar.center',
      id: 'hermes-layout:endpoint-switch',
      order: 10,
      render: () => createElement(EndpointSwitch)
    },
    {
      area: 'titleBar.center',
      id: 'hermes-layout:connection-status',
      order: 11,
      render: () => createElement(ConnectionStatus)
    },
    {
      area: 'titleBar.right',
      id: 'hermes-layout:task-center',
      order: 10,
      render: () => createElement(TaskCenterButton, { tasks })
    }
  ])
  unregisterRegistered = unregister

  return () => {
    unregister()
    unregisterRegistered = null
    registered = false
  }
}

/** 连接状态机接入点：调用方把租约/连接状态推到布局层（只展示）。 */
export function reportConnectionStatus(
  status: Parameters<typeof setConnectionStatus>[0]
): void {
  setConnectionStatus(status)
}

export { $endpoint }

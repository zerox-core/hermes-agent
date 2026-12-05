// Hermes §2 — 双端切换顶栏挂载：把 DualEndSwitch 注册进上游顶栏。
//
// 顶栏所在文件已核对（main d575f189）：
// - app/shell/titlebar-controls.tsx 渲染顶栏，左簇里有
//   <Slot area="titleBar.center" />、右簇里有 <Slot area="titleBar.right" />；
//   Slot（contrib/react/slot.tsx）按 order 渲染该 area 的 contributions。
// - 本文件不改 titlebar-controls.tsx：沿用 §1 register.ts 已验证的
//   registry.registerMany 模式（contrib/registry.ts），在 main.tsx 的
//   主窗口分支里调 registerDualEndTitlebar() 一次即可。
// - DualEndSwitch 是纯展示组件（src/components/dual-end-switch.tsx）：
//   状态与回调全经 props，本文件用 src/api/dual-end.ts 接 preload 桥
//   （getDualEndStatus / onDualEndChanged / switchToCloud / switchToLocal /
//   requestHandover / acceptHandover / dismissHandoverRequest）。
// - 桥不存在时（浏览器宿主等无 dualEnd 的构建）：getDualEndStatus /
//   onDualEndChanged 抛错，本文件捕获后 status 保持 null，开关显示
//   “双端状态未知”，不崩、不假装已切换。
// - 只读横幅（DualEndReadOnlyBanner）不在本轮挂载：它要进聊天区顶部
//   （app/chat/index.tsx 的 ChatView header），不是一行顶栏接线，
//   留待后续；切换回调本身已全部接通。
// - 注意：§1 的 registerHermesLayout 已在 titleBar.center 注册了
//   EndpointSwitch（纯 UI 开关）；本开关是租约感知的同一位置开关，
//   两分支合流时应由 DualEndSwitch 取代 EndpointSwitch，不要并存两个
//   双端开关。

import { createElement, useCallback, useEffect, useState } from 'react'

import { registry } from '@/contrib/registry'

import {
  acceptHandover,
  dismissHandoverRequest,
  getDualEndStatus,
  onDualEndChanged,
  requestHandover,
  switchToCloud,
  switchToLocal,
  type DualEndStatus
} from '@/api/dual-end'

import { DualEndSwitch } from './dual-end-switch'

/** 顶栏双端开关：状态来自 dualEnd 桥，切换走租约状态机。 */
export function DualEndTitlebarSwitch() {
  const [status, setStatus] = useState<DualEndStatus | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true

    getDualEndStatus()
      .then(next => {
        if (alive) {
          setStatus(next)
        }
      })
      .catch(() => {
        if (alive) {
          setStatus(null)
        }
      })

    let unsubscribe: (() => void) | undefined

    try {
      unsubscribe = onDualEndChanged(next => {
        if (alive) {
          setStatus(next)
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

  const run = useCallback(async (action: () => Promise<DualEndStatus>) => {
    setBusy(true)

    try {
      setStatus(await action())
    } catch {
      // 切换失败时保留上一次状态，不假装已切换；失败原因由主进程
      // 的 last_error 承载，下一次状态推送会带回。
    } finally {
      setBusy(false)
    }
  }, [])

  return (
    <DualEndSwitch
      busy={busy}
      onAcceptHandover={() => void run(() => acceptHandover())}
      onDismissHandoverRequest={() => void run(dismissHandoverRequest)}
      onRequestHandover={() => void run(requestHandover)}
      onSwitchToCloud={() => void run(switchToCloud)}
      onSwitchToLocal={() => void run(switchToLocal)}
      status={status}
    />
  )
}

let registered = false
let unregisterRegistered: (() => void) | null = null

/** 把双端开关注册进 titleBar.center（order 10，与 §1 的开关同槽位；
 *  同 id 重复注册会覆盖，可安全重调）。 */
export function registerDualEndTitlebar(): () => void {
  if (registered) {
    return () => {
      unregisterRegistered?.()
      unregisterRegistered = null
      registered = false
    }
  }

  registered = true

  const unregister = registry.registerMany([
    {
      area: 'titleBar.center',
      id: 'hermes-dual-end:switch',
      order: 10,
      render: () => createElement(DualEndTitlebarSwitch)
    }
  ])
  unregisterRegistered = unregister

  return () => {
    unregister()
    unregisterRegistered = null
    registered = false
  }
}

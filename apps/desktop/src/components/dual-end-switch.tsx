/**
 * dual-end-switch.tsx — 云/本地双端切换 §2（桌面线，渲染器侧顶栏开关与只读横幅）。
 *
 * 纯展示组件：不读任何 store、不直接调 IPC，所有动作经 props 回调交给
 * 调用方（调用方用 src/api/dual-end.ts 的 switchToCloud / switchToLocal /
 * requestHandover / acceptHandover）。这样本组件可以在 ui 工程里
 * 用一份假状态单测，不依赖 preload 桥。
 *
 * 挂载点：顶栏双端开关处（与模型选择器同一行，见 DESIGN.md 的顶栏布局；
 * 本轮只交付组件与状态机接线，挂载进顶栏的操作见
 * docs/dual-end-switching.md——顶栏所在文件需本地确认后加一行引入）。
 *
 * 视觉：沿用既有暖色圆角风格（见 DESIGN.md），不用 emoji 作图标；
 * 状态用文字 + 圆点表示：云端持有（绿点“云端·持有”）、只读（琥珀点
 * “只读”）、断网（灰点“离线”）、本地（中性“本地”）。
 */

import type { DualEndStatus } from '../api/dual-end'

export interface DualEndSwitchProps {
  status: DualEndStatus | null
  busy?: boolean
  onSwitchToCloud: () => void
  onSwitchToLocal: () => void
  onRequestHandover: () => void
  onAcceptHandover: () => void
  onDismissHandoverRequest: () => void
}

function statusDot(status: DualEndStatus | null): { color: string; label: string } {
  if (!status) {
    return { color: '#9a958c', label: '双端状态未知' }
  }

  if (!status.online) {
    return { color: '#9a958c', label: '离线' }
  }

  if (status.mode === 'local') {
    return { color: '#8a7f70', label: '本地' }
  }

  if (status.held_by_me) {
    return { color: '#3d7a52', label: '云端·持有' }
  }

  return { color: '#b97f2a', label: '只读' }
}

/** 顶栏开关：本地 / 云端两段切换 + 状态点 + 排队数。 */
export function DualEndSwitch(props: DualEndSwitchProps) {
  const { status, busy } = props
  const dot = statusDot(status)
  const mode = status?.mode ?? 'local'

  return (
    <div aria-label="云端与本地切换" role="group" style={{ alignItems: 'center', display: 'flex', gap: 8 }}>
      <span
        aria-label={dot.label}
        title={dot.label}
        style={{ backgroundColor: dot.color, borderRadius: '50%', display: 'inline-block', height: 8, width: 8 }}
      />
      <button
        aria-label="切换到本地端"
        aria-pressed={mode === 'local'}
        disabled={busy === true || mode === 'local'}
        onClick={props.onSwitchToLocal}
        type="button"
      >
        本地
      </button>
      <button
        aria-label="切换到云端"
        aria-pressed={mode === 'cloud'}
        disabled={busy === true || mode === 'cloud'}
        onClick={props.onSwitchToCloud}
        type="button"
      >
        云端
      </button>
      {status && status.queued_count > 0 ? (
        <span aria-label={`离线队列 ${status.queued_count} 条待发送`}>待发 {status.queued_count}</span>
      ) : null}
      {status && !status.online ? <span aria-label="与 Hub 断开连接">离线</span> : null}
    </div>
  )
}

/**
 * 非持有端只读横幅：main 会话只读时出现在聊天区顶部，带“请求交接”入口；
 * 持有端收到交接请求时显示“另一端请求交接”，带“交接”与“忽略”；
 * 本端已发出请求、正在等时显示等待态。本地模式与持有态不渲染。
 */
export function DualEndReadOnlyBanner(props: DualEndSwitchProps) {
  const { status, busy } = props

  if (!status || status.mode !== 'cloud') {
    return null
  }

  if (status.held_by_me && !status.handover_requested_by) {
    return null
  }

  if (status.held_by_me && status.handover_requested_by) {
    return (
      <div aria-label="另一端请求交接" role="status">
        <span>另一端（{status.handover_requested_by}）请求接管本会话。</span>
        <button aria-label="交接会话给对方" disabled={busy === true} onClick={props.onAcceptHandover} type="button">
          交接
        </button>
        <button aria-label="忽略交接请求" disabled={busy === true} onClick={props.onDismissHandoverRequest} type="button">
          忽略
        </button>
      </div>
    )
  }

  return (
    <div aria-label="当前会话为只读" role="status">
      <span>
        {status.online
          ? `本会话正由另一端持有（${status.holder_device_id ?? '未知设备'}），当前为只读。`
          : '与 Hub 断开连接，当前为只读；新消息会进入离线队列，恢复后发送。'}
      </span>
      {status.outgoing_handover_request ? (
        <span>已请求交接，等待对方确认…</span>
      ) : (
        <button aria-label="请求交接" disabled={busy === true || !status.online} onClick={props.onRequestHandover} type="button">
          请求交接
        </button>
      )}
    </div>
  )
}

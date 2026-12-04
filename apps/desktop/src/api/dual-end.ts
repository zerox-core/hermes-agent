/**
 * dual-end.ts — 云/本地双端切换 §2（桌面线，渲染器侧）。
 *
 * 渲染器从不直接发 HTTP：所有 Hub 请求都走 preload 的
 * `window.hermesDesktop.dualEnd`（IPC `hermes:dual-end:*`），再由主进程
 * 的租约状态机发出；owner token 与 lease_id 只活在主进程，渲染器
 * 永远拿不到 token（状态里的 lease_id 只读展示，不可用于别的接口）。
 *
 * 执行路由（§2.2 C）：
 * - 只有 thread_id='main' 走切换；项目 thread 永远本地（决定 4）。
 * - main + 本地端 → 既有本地 harness 路径（不经本模块发请求）。
 * - main + 云端持有 → 主进程 POST Hub /chat。
 * - main + 云端未持有/断网 → 离线队列，恢复持有后重放。
 * 本模块的 resolveSendTarget 是纯决策函数（单测覆盖），真正的发送
 * 走 sendChat（IPC），主进程做最终裁决——渲染器的判断只用于界面
 * （只读横幅、发送按钮禁用态），不作为安全边界。
 *
 * 顶栏开关与只读横幅见 src/components/dual-end-switch.tsx。
 */

/*
 * 类型说明：与 electron/dual-end-switch.ts 的 DualEndStatus 同构，
 * 这里复刻一份窄类型（与 src/api/hub-config.ts 对 hub-config-sync.ts
 * 的做法相同），避免渲染器工程直接 import 主进程模块。
 */

export type DualEndMode = 'local' | 'cloud'

export interface DualEndLease {
  lease_id: string
  version: number
  expires_at: number
  holder_device_id: string
  held_by_me: boolean
}

export interface DualEndStatus {
  thread_id: string
  mode: DualEndMode
  default_mode: DualEndMode | null
  held_by_me: boolean
  holder_device_id: string | null
  lease: DualEndLease | null
  online: boolean
  read_only: boolean
  handover_requested_by: string | null
  outgoing_handover_request: boolean
  queued_count: number
  in_flight_paused: boolean
  last_error: string | null
}

// ---------------------------------------------------------------------------
// 桥接类型
//
// preload.ts 在 window.hermesDesktop 上挂 dualEnd；其完整类型声明
// 应补进 src/global.d.ts（85KB 大文件，GitHub MCP 没有 patch 接口，
// 本轮不整文件重写——后续单独提一个小 PR 补类型）。这里先用局部窄类型
// 承接，行为与 preload 的实现一一对应，见 electron/preload-dual-end.test.ts。
// ---------------------------------------------------------------------------

export interface DualEndQueueEntry {
  task_id: string
  thread_id: string
  kind: 'chat'
  payload: Record<string, unknown>
  base_revision: number | null
  enqueued_at: number
  attempts: number
  last_error: string | null
}

export interface DualEndSendResult {
  target: 'local' | 'cloud' | 'queue'
  handled: boolean
  task_id: string
  queued?: boolean
  deduplicated?: boolean
  send_error?: string
  result?: unknown
}

export interface DualEndReplayResult {
  replayed: string[]
  blocked: { reason: string; task_id: string | null; detail: string } | null
  remaining: number
}

export interface DualEndBridge {
  getStatus: () => Promise<DualEndStatus>
  switchToCloud: () => Promise<DualEndStatus>
  switchToLocal: () => Promise<DualEndStatus>
  requestHandover: () => Promise<DualEndStatus>
  acceptHandover: (payload: { to_device_id?: string }) => Promise<DualEndStatus>
  dismissHandoverRequest: () => Promise<DualEndStatus>
  sendChat: (payload: { task_id: string; thread_id: string; content: string; content_type?: string; async_mode?: boolean }) => Promise<DualEndSendResult>
  getQueue: () => Promise<DualEndQueueEntry[]>
  enqueue: (payload: { task_id: string; thread_id: string; payload: Record<string, unknown>; base_revision?: number }) => Promise<{ deduplicated: boolean; queued_count: number }>
  replayQueue: () => Promise<DualEndReplayResult>
  clearQueue: () => Promise<{ queued_count: number }>
  setDeviceName: (payload: { device_name: string }) => Promise<{ device_id: string; device_name: string | null; status: DualEndStatus }>
  onChanged: (listener: (status: DualEndStatus) => void) => () => void
}

interface WindowWithDualEndBridge {
  hermesDesktop?: {
    dualEnd?: DualEndBridge
  }
}

function getBridge(): DualEndBridge {
  const bridge = (window as WindowWithDualEndBridge).hermesDesktop?.dualEnd

  if (!bridge) {
    throw new Error('Dual-end switching is unavailable: this desktop build has no dualEnd bridge')
  }

  return bridge
}

export function getDualEndStatus(): Promise<DualEndStatus> {
  return getBridge().getStatus()
}

export async function switchToCloud(): Promise<DualEndStatus> {
  return getBridge().switchToCloud()
}

export function switchToLocal(): Promise<DualEndStatus> {
  return getBridge().switchToLocal()
}

export function requestHandover(): Promise<DualEndStatus> {
  return getBridge().requestHandover()
}

export function acceptHandover(toDeviceId?: string): Promise<DualEndStatus> {
  return getBridge().acceptHandover({ ...(toDeviceId ? { to_device_id: toDeviceId } : {}) })
}

export function dismissHandoverRequest(): Promise<DualEndStatus> {
  return getBridge().dismissHandoverRequest()
}

export function sendDualEndChat(payload: {
  task_id: string
  thread_id: string
  content: string
  content_type?: string
  async_mode?: boolean
}): Promise<DualEndSendResult> {
  return getBridge().sendChat(payload)
}

export function getDualEndQueue(): Promise<DualEndQueueEntry[]> {
  return getBridge().getQueue()
}

export function replayDualEndQueue(): Promise<DualEndReplayResult> {
  return getBridge().replayQueue()
}

export function clearDualEndQueue(): Promise<{ queued_count: number }> {
  return getBridge().clearQueue()
}

export function setDualEndDeviceName(deviceName: string): Promise<{ device_id: string; device_name: string | null; status: DualEndStatus }> {
  return getBridge().setDeviceName({ device_name: deviceName })
}

export function onDualEndChanged(listener: (status: DualEndStatus) => void): () => void {
  return getBridge().onChanged(listener)
}

// ---------------------------------------------------------------------------
// 纯决策函数（只用于界面展示；主进程的 send-chat 才是最终裁决）
// ---------------------------------------------------------------------------

export type DualEndSendTarget = 'local' | 'cloud' | 'queue' | 'blocked-read-only'

/**
 * 渲染器侧发送目标判定：
 * - 项目 thread → 永远 local（决定 4：本地项目会话不动）。
 * - main + mode=local → local。
 * - main + mode=cloud + 持有 + 在线 → cloud。
 * - main + mode=cloud + 未持有/断网 → queue（离线写排队等重放）。
 * 返回 'blocked-read-only' 的情况不存在——未持有也不阻塞发送，
 * 而是进队列；调用方不要用 read_only 直接禁用发送按钮，
 * 而是让发送走队列并在界面提示“已排队，恢复持有后发送”。
 */
export function resolveSendTarget(status: DualEndStatus | null, threadId: string): DualEndSendTarget {
  if (!status || threadId !== 'main' || status.mode === 'local') {
    return 'local'
  }

  if (status.held_by_me && status.online) {
    return 'cloud'
  }

  return 'queue'
}

/** main 会话是否只读（顶栏横幅与输入框提示用，不直接禁发送）。 */
export function isMainThreadReadOnly(status: DualEndStatus | null): boolean {
  return status?.read_only === true
}

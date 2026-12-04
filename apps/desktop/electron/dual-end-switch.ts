/**
 * dual-end-switch.ts — 云/本地双端切换 §2（桌面线，主进程侧状态机）。
 *
 * 一个会话同一时间只由一端持有，另一端只读，显式交接；Hub 是排序权威
 * （租约服务见 zeroxcore-archive 的 hub/lease.py，/api/lease）。
 * 本模块刻意不 `import 'electron'`（与 hub-config-sync.ts 同一模式），
 * 所以租约客户端、状态机、心跳、过期处理都能在 electron vitest 工程里
 * 用注入的 fetch/计时器单测，不用启动 Electron。Electron 耦合的一半
 * （ipcMain 注册、safeStorage、userData 路径、向全部窗口广播）住在
 * dual-end-switch-ipc.ts；接线点在 electron/entry.ts。
 *
 * 5 个前置决定（用户未定，按建议默认值实现，等他确认）：
 * 1. 设备标识：默认机器 UUID——本机实现为首次启动生成并持久化在
 *    userData/dual-end-device.json 的 install UUID（见 resolveDeviceId）。
 *    Node/Electron 标准库没有跨平台机器 UUID，不引新依赖是刻意选择：
 *    若用户坚持 OS 机器 UUID，需引 node-machine-id 并把 resolveDeviceId
 *    的生成分支换成它（改一行，见该函数注释）。设备名可配置：同一文件
 *    的 deviceName 只是展示用标签，不参与租约身份；租约身份是 Hub 侧
 *    desktop:<设备标识>（见 hub/lease.py 的 device_id_for）。
 * 2. 租约时长/心跳：租约 60 秒、心跳 15 秒（Hub 返回 ttl_seconds /
 *    heartbeat_seconds 为准，本模块只作默认值与展示）。
 * 3. 切换时进行中任务：默认暂停后由新持有端接续。本轮的诚实边界：
 *    已发到 Hub 的 turn 在 Hub 侧后台跑完落库，新持有端从 Hub 历史
 *    （/messages 增量）直接看到回复——这部分天然接续；还没发出的
 *    进行中任务（在输入框/本地队列里的）暂停后进本机离线队列
 *    （pauseInFlight，task_id 去重），只在本机恢复持有后重放，不跨
 *    设备接续——Hub 没有待办任务表，跨设备移交进行中任务需另立决定。
 * 4. 切换范围：默认按会话切（main 跨端会话切，本地项目会话不动）——
 *    本服务只持有 thread_id='main' 的租约；项目 thread 永远走本地，
 *    不经过本状态机（见 src/api/dual-end.ts 的 resolveSendTarget）。
 * 5. 桌面首次打开默认端：默认跟随已同步的 runtime.default_mode——
 *    start() 只在首次打开时读一次（由 ipc 层从 hub-config 缓存取，
 *    未同步过则为 null → 默认 local）；切换本身不写 default_mode，
 *    它是全局键，改它会同步到其他端。
 *
 * 状态（DualEndStatus，渲染器只读消费）：
 * - mode: 'local' | 'cloud' —— 当前意图端（不是持有状态）。
 * - heldByMe / holderDeviceId / lease —— main 租约实况。
 * - readOnly：main 会话是否只读（mode=cloud 且未持有时为真；断网时
 *   同样为真——没确认持有就不让往云端写，写进离线队列）。
 * - online：最近一次 Hub 请求是否通（fetch 抛错即 false，成功即 true）。
 * - handoverRequestedBy：持有端看到的“另一端请求交接”标记；
 *   outgoingHandoverRequest：本端已发出、还在等的交接请求。
 * - queuedCount / inFlightPaused：离线队列长度与进行中任务暂停标志。
 *
 * 安全红线（与 hub-config-sync.ts 相同）：
 * - owner token 只活在主进程（复用 hub-config 的 token store），
 *   绝不进渲染器、localStorage 或日志；lease_id 只在主进程与 Hub
 *   之间传递，状态里可以出现（它是租约能力凭证，渲染器只读展示，
 *   不可用于别的 Hub 接口）。
 */

import { randomUUID } from 'node:crypto'

import type { DualEndQueuedWrite, DualEndQueue } from './dual-end-queue'

// ---------------------------------------------------------------------------
// 常量与类型
// ---------------------------------------------------------------------------

export type DualEndMode = 'local' | 'cloud'

export const DUAL_END_THREAD_MAIN = 'main'

/** 租约默认 60 秒、心跳默认 15 秒；以 Hub status 返回值为准。 */
export const DUAL_END_LEASE_TTL_SECONDS = 60
export const DUAL_END_HEARTBEAT_MS = 15_000
/** 只读端轮询租约状态的间隔（与心跳同频，避免多一套计时器）。 */
export const DUAL_END_POLL_MS = 15_000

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

export interface DualEndDeviceRecord {
  device_id: string
  device_name?: string
}

export interface DualEndDeviceIo {
  readText: () => string | null
  writeText: (text: string) => void
}

/**
 * 设备标识：默认机器 UUID 的本机等价实现——首次启动生成一个 UUID 并
 * 持久化（install UUID），此后一直沿用；用户自取设备名时只改
 * device_name（展示用），device_id 不变，租约身份保持稳定。
 * 若用户坚持 OS 机器 UUID：把 `randomUUID()` 这一行换成
 * node-machine-id 的 machineIdSync()（需加依赖），文件格式不变。
 */
export function resolveDeviceId(io: DualEndDeviceIo, deviceName?: string): DualEndDeviceRecord {
  try {
    const raw = io.readText()

    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DualEndDeviceRecord>

      if (parsed && typeof parsed.device_id === 'string' && parsed.device_id) {
        const record: DualEndDeviceRecord = { device_id: parsed.device_id }

        if (deviceName) {
          record.device_name = deviceName
        } else if (typeof parsed.device_name === 'string' && parsed.device_name) {
          record.device_name = parsed.device_name
        }

        if (record.device_name !== parsed.device_name || !raw.includes('"device_name"')) {
          io.writeText(JSON.stringify(record))
        }

        return record
      }
    }
  } catch {
    // 损坏的设备文件当作没有：重新生成一个并覆盖写回。
  }

  const record: DualEndDeviceRecord = { device_id: randomUUID() }

  if (deviceName) {
    record.device_name = deviceName
  }

  io.writeText(JSON.stringify(record))

  return record
}

// ---------------------------------------------------------------------------
// 错误（与 hub-config-sync.ts 的 HubConfigError 同款分层）
// ---------------------------------------------------------------------------

export class DualEndError extends Error {
  statusCode: number

  constructor(message: string, statusCode = 0) {
    super(message)
    this.name = 'DualEndError'
    this.statusCode = statusCode
  }
}

export class DualEndOfflineError extends DualEndError {
  constructor(message = 'Hub is unreachable (offline)') {
    super(message, 0)
    this.name = 'DualEndOfflineError'
  }
}

export class DualEndAuthError extends DualEndError {
  constructor(message = 'Hub dual-end auth failed (401/403): owner token missing, invalid, or not the bound owner') {
    super(message, 401)
    this.name = 'DualEndAuthError'
  }
}

/** 409：租约已被他人持有（acquire）或已过期（renew）。 */
export class DualEndLeaseHeldError extends DualEndError {
  holder_device_id: string | null
  holder_identity_id: string | null
  expires_at: number

  constructor(detail: Record<string, unknown>) {
    super(`Session is held by another end: ${String(detail.device_id ?? detail.holder_identity_id ?? 'unknown')}`, 409)
    this.name = 'DualEndLeaseHeldError'
    this.holder_device_id = typeof detail.device_id === 'string' ? detail.device_id : null
    this.holder_identity_id = typeof detail.holder_identity_id === 'string' ? detail.holder_identity_id : null
    this.expires_at = typeof detail.expires_at === 'number' ? detail.expires_at : 0
  }
}

/** 403：非持有者（续租/释放/交接别人的租约）。 */
export class DualEndNotHolderError extends DualEndError {
  constructor(message = 'Not the lease holder') {
    super(message, 403)
    this.name = 'DualEndNotHolderError'
  }
}

// ---------------------------------------------------------------------------
// 租约客户端（REST /api/lease，与 HubConfigClient 同款注入式 fetch）
// ---------------------------------------------------------------------------

export interface DualEndLeaseClientDeps {
  baseUrl: string
  getToken: () => string | null
  fetchFn?: typeof fetch
}

type LeaseResponse = Record<string, unknown>

export class DualEndLeaseClient {
  private readonly baseUrl: string
  private readonly getToken: () => string | null
  private readonly fetchFn: typeof fetch

  constructor(deps: DualEndLeaseClientDeps) {
    this.baseUrl = deps.baseUrl.replace(/\/+$/, '')
    this.getToken = deps.getToken
    this.fetchFn = deps.fetchFn ?? fetch
  }

  private async request(path: string, init?: { method?: string; body?: unknown }): Promise<LeaseResponse> {
    const token = this.getToken()

    if (!token) {
      throw new DualEndAuthError('Hub owner token is not configured')
    }

    let response: Response

    try {
      response = await this.fetchFn(`${this.baseUrl}/api/lease${path}`, {
        method: init?.method ?? 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {})
      })
    } catch (error) {
      throw new DualEndOfflineError(
        `Hub request failed: ${error instanceof Error ? error.message : String(error)}`
      )
    }

    const text = await response.text().catch(() => '')
    let parsed: unknown = null

    try {
      parsed = text ? (JSON.parse(text) as unknown) : null
    } catch {
      parsed = null
    }

    if (response.status === 401) {
      throw new DualEndAuthError()
    }

    if (response.status === 403) {
      const detail = (parsed as { detail?: Record<string, unknown> } | null)?.detail

      if (detail?.error === 'not_lease_holder') {
        throw new DualEndNotHolderError()
      }

      throw new DualEndAuthError()
    }

    if (response.status === 409) {
      const detail = (parsed as { detail?: Record<string, unknown> } | null)?.detail

      if (detail?.error === 'lease_held' || detail?.error === 'lease_expired') {
        throw new DualEndLeaseHeldError(detail)
      }

      throw new DualEndError(`Hub lease conflict: ${text.slice(0, 200)}`, 409)
    }

    if (!response.ok) {
      throw new DualEndError(`Hub lease request failed (${response.status}): ${text.slice(0, 200)}`, response.status)
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new DualEndError('Hub lease returned non-JSON')
    }

    return parsed as LeaseResponse
  }

  getStatus(threadId: string): Promise<LeaseResponse> {
    return this.request(`/status?thread_id=${encodeURIComponent(threadId)}`)
  }

  acquire(threadId: string, deviceId: string): Promise<LeaseResponse> {
    return this.request('/acquire', { method: 'POST', body: { thread_id: threadId, device_id: deviceId } })
  }

  renew(threadId: string, leaseId: string): Promise<LeaseResponse> {
    return this.request('/renew', { method: 'POST', body: { thread_id: threadId, lease_id: leaseId } })
  }

  release(threadId: string, leaseId: string): Promise<LeaseResponse> {
    return this.request('/release', { method: 'POST', body: { thread_id: threadId, lease_id: leaseId } })
  }

  handover(threadId: string, leaseId: string, toDeviceId?: string): Promise<LeaseResponse> {
    return this.request('/handover', {
      method: 'POST',
      body: { thread_id: threadId, lease_id: leaseId, ...(toDeviceId ? { to_device_id: toDeviceId } : {}) }
    })
  }

  requestHandover(threadId: string, clear = false): Promise<LeaseResponse> {
    return this.request('/request-handover', { method: 'POST', body: { thread_id: threadId, clear } })
  }
}

// ---------------------------------------------------------------------------
// 状态机
// ---------------------------------------------------------------------------

export interface DualEndSwitchServiceDeps {
  client: DualEndLeaseClient
  deviceId: string
  threadId?: string
  queue?: DualEndQueue | null
  /** 首次打开的默认端：ipc 层从 hub-config 缓存读 runtime.default_mode。 */
  getDefaultMode?: () => DualEndMode | null
  onStateChange?: (status: DualEndStatus) => void
  onLog?: (message: string) => void
  nowMs?: () => number
  setIntervalFn?: (fn: () => void, ms: number) => unknown
  clearIntervalFn?: (handle: unknown) => void
  heartbeatMs?: number
}

function leaseFromResponse(response: LeaseResponse, deviceId: string): DualEndLease | null {
  if (!response.held || typeof response.lease_id !== 'string') {
    return null
  }

  return {
    lease_id: response.lease_id,
    version: typeof response.version === 'number' ? response.version : 0,
    expires_at: typeof response.expires_at === 'number' ? response.expires_at : 0,
    holder_device_id: typeof response.device_id === 'string' ? response.device_id : deviceId,
    held_by_me: response.held_by_me === true
  }
}

export class DualEndSwitchService {
  private readonly client: DualEndLeaseClient
  private readonly deviceId: string
  private readonly threadId: string
  private readonly queue: DualEndQueue | null
  private readonly getDefaultMode: () => DualEndMode | null
  private readonly onStateChange: (status: DualEndStatus) => void
  private readonly onLog: (message: string) => void
  private readonly nowMs: () => number
  private readonly setIntervalFn: (fn: () => void, ms: number) => unknown
  private readonly clearIntervalFn: (handle: unknown) => void
  private readonly heartbeatMs: number

  private mode: DualEndMode = 'local'
  private defaultMode: DualEndMode | null = null
  private lease: DualEndLease | null = null
  private holderDeviceId: string | null = null
  private online = true
  private handoverRequestedBy: string | null = null
  private outgoingHandoverRequest = false
  private inFlightPaused = false
  private lastError: string | null = null
  private timer: unknown = null
  private started = false

  constructor(deps: DualEndSwitchServiceDeps) {
    this.client = deps.client
    this.deviceId = deps.deviceId
    this.threadId = deps.threadId ?? DUAL_END_THREAD_MAIN
    this.queue = deps.queue ?? null
    this.getDefaultMode = deps.getDefaultMode ?? (() => null)
    this.onStateChange = deps.onStateChange ?? (() => undefined)
    this.onLog = deps.onLog ?? (() => undefined)
    this.nowMs = deps.nowMs ?? (() => Date.now())
    this.setIntervalFn = deps.setIntervalFn ?? ((fn, ms) => setInterval(fn, ms))
    this.clearIntervalFn = deps.clearIntervalFn ?? (handle => clearInterval(handle as NodeJS.Timeout))
    this.heartbeatMs = deps.heartbeatMs ?? DUAL_END_HEARTBEAT_MS
  }

  getStatus(): DualEndStatus {
    const readOnly = this.mode === 'cloud' && !this.lease?.held_by_me

    return {
      thread_id: this.threadId,
      mode: this.mode,
      default_mode: this.defaultMode,
      held_by_me: this.lease?.held_by_me ?? false,
      holder_device_id: this.holderDeviceId,
      lease: this.lease,
      online: this.online,
      read_only: readOnly,
      handover_requested_by: this.handoverRequestedBy,
      outgoing_handover_request: this.outgoingHandoverRequest,
      queued_count: this.queue?.size ?? 0,
      in_flight_paused: this.inFlightPaused,
      last_error: this.lastError
    }
  }

  private emit(): void {
    this.onStateChange(this.getStatus())
  }

  private applyLeaseResponse(response: LeaseResponse): void {
    this.online = true
    this.lastError = null
    this.lease = leaseFromResponse(response, this.deviceId)
    this.holderDeviceId =
      typeof response.device_id === 'string' && response.device_id
        ? response.device_id
        : this.lease?.holder_device_id ?? null
    this.handoverRequestedBy =
      typeof response.handover_requested_by === 'string' && response.handover_requested_by
        ? response.handover_requested_by
        : null
  }

  /** 首次打开：跟随已同步的 runtime.default_mode（决定 5）；未同步过默认 local。 */
  async start(): Promise<DualEndStatus> {
    if (this.started) {
      return this.getStatus()
    }

    this.started = true
    this.defaultMode = this.getDefaultMode()
    this.timer = this.setIntervalFn(() => void this.tick(), this.heartbeatMs)

    if (this.defaultMode === 'cloud') {
      await this.switchToCloud()
    } else {
      this.mode = 'local'
      this.emit()
    }

    return this.getStatus()
  }

  stop(): void {
    this.started = false

    if (this.timer !== null) {
      this.clearIntervalFn(this.timer)
      this.timer = null
    }
  }

  /** 干净退出时释放租约（尽力而为：404/409 视为已无租约，不报错）。 */
  async stopAndRelease(): Promise<void> {
    this.stop()

    if (this.lease) {
      try {
        await this.client.release(this.threadId, this.lease.lease_id)
      } catch (error) {
        this.onLog(`[dual-end] release on stop failed: ${error instanceof Error ? error.message : String(error)}`)
      }

      this.lease = null
      this.holderDeviceId = null
      this.emit()
    }
  }

  /**
   * 切到云端：取租约。409（他人持有）不是错误，是预期状态——
   * 本端进入只读，顶栏显示持有者，等待交接或租约过期。
   * 断网时 online=false，同样只读，写进离线队列。
   */
  async switchToCloud(): Promise<DualEndStatus> {
    if (this.lease?.held_by_me) {
      this.mode = 'cloud'
      this.emit()

      return this.getStatus()
    }

    this.mode = 'cloud'

    try {
      const response = await this.client.acquire(this.threadId, this.deviceId)

      this.applyLeaseResponse(response)
      this.outgoingHandoverRequest = false
    } catch (error) {
      if (error instanceof DualEndLeaseHeldError) {
        this.online = true
        this.lastError = null
        this.lease = null
        this.holderDeviceId = error.holder_device_id
        this.onLog(`[dual-end] session held by ${error.holder_device_id ?? 'another end'}; read-only`)
      } else if (error instanceof DualEndOfflineError) {
        this.online = false
        this.lastError = error.message
        this.lease = null
      } else {
        this.lastError = error instanceof Error ? error.message : String(error)
        this.lease = null
      }
    }

    this.emit()

    return this.getStatus()
  }

  /**
   * 切到本地：先暂停进行中任务（决定 3，进离线队列等本机恢复持有后
   * 重放），再释放租约；释放失败（404/409）视为租约已不在，不阻塞切换。
   */
  async switchToLocal(): Promise<DualEndStatus> {
    this.pauseInFlight()

    if (this.lease) {
      try {
        await this.client.release(this.threadId, this.lease.lease_id)
      } catch (error) {
        if (!(error instanceof DualEndError && (error.statusCode === 404 || error.statusCode === 409))) {
          this.onLog(`[dual-end] release on switch-to-local failed: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }

    this.mode = 'local'
    this.lease = null
    this.holderDeviceId = null
    this.handoverRequestedBy = null
    this.outgoingHandoverRequest = false
    this.emit()

    return this.getStatus()
  }

  /**
   * 非持有端“请求交接”：在 Hub 租约行上留标记，持有端下次续租/
   * 查状态即看到；持有端交接或忽略后标记消失。无租约时（404）直接
   * 尝试取租约——没人持有就不用请求。
   */
  async requestHandover(): Promise<DualEndStatus> {
    if (this.lease?.held_by_me) {
      return this.getStatus()
    }

    try {
      const response = await this.client.requestHandover(this.threadId)

      this.applyLeaseResponse(response)
      this.outgoingHandoverRequest = true
    } catch (error) {
      if (error instanceof DualEndError && error.statusCode === 404) {
        return this.switchToCloud()
      }

      if (error instanceof DualEndOfflineError) {
        this.online = false
      }

      this.lastError = error instanceof Error ? error.message : String(error)
    }

    this.emit()

    return this.getStatus()
  }

  /**
   * 持有端接受交接请求：显式交接（删租约），本端随即进入只读云端——
   * 会话已交给对方，本端不再持有；要继续写请切到本地或重新请求交接。
   */
  async acceptHandover(toDeviceId?: string): Promise<DualEndStatus> {
    if (!this.lease) {
      return this.getStatus()
    }

    try {
      await this.client.handover(this.threadId, this.lease.lease_id, toDeviceId)
    } catch (error) {
      if (error instanceof DualEndNotHolderError) {
        this.lease = null
        this.holderDeviceId = null
      } else {
        this.lastError = error instanceof Error ? error.message : String(error)
        this.emit()

        return this.getStatus()
      }
    }

    this.pauseInFlight()
    this.mode = 'cloud'
    this.lease = null
    this.holderDeviceId = null
    this.handoverRequestedBy = null
    this.emit()

    return this.getStatus()
  }

  /** 持有端忽略交接请求：清掉 Hub 行上的标记（不释放租约）。 */
  async dismissHandoverRequest(): Promise<DualEndStatus> {
    if (!this.lease) {
      return this.getStatus()
    }

    try {
      const response = await this.client.requestHandover(this.threadId, true)

      this.applyLeaseResponse(response)
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
    }

    this.emit()

    return this.getStatus()
  }

  /**
   * 暂停进行中任务（决定 3）：调用方把当前 turn 的 task_id 交进来，
   * 本函数只记暂停标志并把任务描述进离线队列（task_id 去重）；
   * Hub 侧已接受的 turn 会在 Hub 后台跑完落库，新持有端从 Hub 历史接续。
   */
  pauseInFlight(task?: Omit<DualEndQueuedWrite, 'attempts' | 'last_error' | 'enqueued_at'> & { enqueued_at?: number }): void {
    if (task && this.queue) {
      this.queue.enqueue(task)
    }

    this.inFlightPaused = true
    this.emit()
  }

  /** 恢复持有后由调用方清掉暂停标志（任务已重放或已确认由 Hub 接续）。 */
  clearInFlightPaused(): void {
    this.inFlightPaused = false
    this.emit()
  }

  /**
   * 心跳/轮询（一拍）：持有时续租（15 秒一拍）；未持有时查状态——
   * 若本端有未完成的交接请求且租约已空闲，自动取租约；若持有者变了，
   * 更新只读横幅的持有者信息。续租 409（过期）→ 重新 acquire；
   * 续租 403（非持有者）→ 租约已丢，进入只读并报错。
   * 测试直接调 tick()，不用等真计时器。
   */
  async tick(): Promise<DualEndStatus> {
    if (this.lease?.held_by_me) {
      try {
        const response = await this.client.renew(this.threadId, this.lease.lease_id)

        this.applyLeaseResponse(response)
      } catch (error) {
        if (error instanceof DualEndLeaseHeldError) {
          // 续租时 409 = 租约已过期：重新取，取不到即只读。
          return this.switchToCloud()
        }

        if (error instanceof DualEndNotHolderError) {
          this.lease = null
          this.holderDeviceId = null
          this.lastError = error.message
        } else if (error instanceof DualEndOfflineError) {
          this.online = false
          this.lastError = error.message
        } else {
          this.lastError = error instanceof Error ? error.message : String(error)
        }
      }

      this.emit()

      return this.getStatus()
    }

    if (this.mode !== 'cloud') {
      return this.getStatus()
    }

    try {
      const response = await this.client.getStatus(this.threadId)

      this.applyLeaseResponse(response)

      if (!response.held && this.outgoingHandoverRequest) {
        return this.switchToCloud()
      }
    } catch (error) {
      if (error instanceof DualEndOfflineError) {
        this.online = false
        this.lastError = error.message
      } else {
        this.lastError = error instanceof Error ? error.message : String(error)
      }
    }

    this.emit()

    return this.getStatus()
  }
}

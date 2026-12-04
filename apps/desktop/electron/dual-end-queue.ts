/**
 * dual-end-queue.ts — 云/本地双端切换 §2（桌面线，主进程侧持久化离线队列）。
 *
 * 只有主进程持有这个队列：渲染器绝不直接读写，localStorage 里也没有
 * 它的副本（队列是执行状态，不是 UI 偏好）。文件在 userData 下
 * `dual-end-queue.json`（0600，原子写由 ipc 层提供，见
 * dual-end-switch-ipc.ts 的 writeFileAtomic）。
 *
 * 语义（复用 Android 离线重放作参照，与 Hub /chat 的幂等键同构）：
 * - 去重：按 task_id 去重。同一 task_id 反复 enqueue 只保留第一条，
 *   与 Hub `UNIQUE(channel, channel_msg_id)` 的去重口径一致——重放时
 *   即使发了两次，Hub 也只落一条（client_msg_id = task_id）。
 * - 排序权威是 Hub：重放按入队顺序（FIFO）逐条发，Hub 的落库顺序即
 *   最终顺序；本地不重排、不合并。
 * - 409/403/离线时停住不丢：重放遇到 409（版本冲突）或 403（非持有者）
 *   或网络错误即停下，剩下的条目原样保留在队里，等持有恢复或人工
 *   处理后再续跑；绝不静默覆盖、绝不静默丢弃。
 * - base_revision 随条目保存：每条写带入队时见到的租约 version；重放
 *   时由调用方决定是否发给 Hub（/chat 接入租约守卫后才有意义，见
 *   docs/dual-end-switching.md 的未完成项；当前 /chat 只认已知字段，
 *   base_revision 只留在队列元数据里，不随请求发出）。
 *
 * 本模块不 `import 'electron'`，文件 IO 全注入，可在 electron vitest
 * 工程里用内存 IO 单测。
 */

export type DualEndQueuedKind = 'chat'

export interface DualEndQueuedWrite {
  /** 幂等键：端侧每条写一个 UUID；重放时作 Hub /chat 的 client_msg_id。 */
  task_id: string
  thread_id: string
  kind: DualEndQueuedKind
  /** 写正文（chat：{ content, content_type?, async_mode? }）。 */
  payload: Record<string, unknown>
  /** 入队时见到的租约 version（null = 入队时无租约）。 */
  base_revision: number | null
  enqueued_at: number
  attempts: number
  last_error: string | null
}

export interface DualEndQueueIo {
  readText: () => string | null
  writeText: (text: string) => void
}

export interface DualEndReplayResult {
  replayed: string[]
  /** 停住的原因：null = 全部跑完；其它值说明队里还有剩余条目。 */
  blocked: { reason: 'not_holder' | 'conflict' | 'forbidden' | 'offline' | 'error'; task_id: string | null; detail: string } | null
  remaining: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function emptyDualEndQueue(): DualEndQueuedWrite[] {
  return []
}

export function readDualEndQueue(io: DualEndQueueIo): DualEndQueuedWrite[] {
  try {
    const raw = io.readText()

    if (!raw) {
      return []
    }

    const parsed: unknown = JSON.parse(raw)

    if (!Array.isArray(parsed)) {
      return []
    }

    return parsed.filter(
      (item): item is DualEndQueuedWrite =>
        isRecord(item) &&
        typeof item.task_id === 'string' &&
        typeof item.thread_id === 'string' &&
        isRecord(item.payload)
    )
  } catch {
    // 损坏的队列文件当作空队：下次入队会重建文件；已损坏的条目无法恢复，
    // 调用方（ipc 层）会把这件事记进日志，不阻塞启动。
    return []
  }
}

export function writeDualEndQueue(io: DualEndQueueIo, entries: DualEndQueuedWrite[]): void {
  io.writeText(JSON.stringify(entries))
}

export class DualEndQueue {
  private readonly io: DualEndQueueIo
  private entries: DualEndQueuedWrite[]

  constructor(io: DualEndQueueIo) {
    this.io = io
    this.entries = readDualEndQueue(io)
  }

  list(): DualEndQueuedWrite[] {
    return [...this.entries]
  }

  get size(): number {
    return this.entries.length
  }

  /**
   * 入队：task_id 已存在即去重返回既有条目（不重复、不顶掉、不改顺序）。
   * 返回 { entry, deduplicated }。
   */
  enqueue(entry: Omit<DualEndQueuedWrite, 'attempts' | 'last_error' | 'enqueued_at'> & { enqueued_at?: number }): {
    deduplicated: boolean
    entry: DualEndQueuedWrite
  } {
    const existing = this.entries.find(item => item.task_id === entry.task_id)

    if (existing) {
      return { deduplicated: true, entry: existing }
    }

    const next: DualEndQueuedWrite = {
      ...entry,
      enqueued_at: entry.enqueued_at ?? Date.now(),
      attempts: 0,
      last_error: null
    }

    this.entries = [...this.entries, next]
    this.persist()

    return { deduplicated: false, entry: next }
  }

  /** 确认一条已成功落到 Hub（或已确认重复）：从队里移除。 */
  ack(taskId: string): boolean {
    const before = this.entries.length

    this.entries = this.entries.filter(item => item.task_id !== taskId)

    if (this.entries.length !== before) {
      this.persist()

      return true
    }

    return false
  }

  /** 记一次失败（保留条目，attempts +1，供重放退避与界面展示）。 */
  fail(taskId: string, error: string): void {
    this.entries = this.entries.map(item =>
      item.task_id === taskId ? { ...item, attempts: item.attempts + 1, last_error: error } : item
    )
    this.persist()
  }

  /** 清空（只用于用户明确“丢弃未发送”与测试）。 */
  clear(): void {
    this.entries = []
    this.persist()
  }

  /**
   * 按入队顺序逐条重放。sendOne 由调用方提供：成功返回 void；
   * 抛出的错误按 statusCode 归类——409 停住（冲突）、403 停住（非持有者）、
   * 网络错误（DualEndOfflineError / TypeError / statusCode 0）停住，
   * 其它错误同样停住并记 fail（不跳过、不丢弃）。
   * 全部跑完返回 blocked=null；中途停住返回剩余条数。
   */
  async replay(sendOne: (entry: DualEndQueuedWrite) => Promise<void>): Promise<DualEndReplayResult> {
    const replayed: string[] = []

    for (const entry of [...this.entries]) {
      try {
        await sendOne(entry)
      } catch (error) {
        const statusCode =
          error instanceof Error && 'statusCode' in error ? (error as { statusCode?: unknown }).statusCode : undefined
        const message = error instanceof Error ? error.message : String(error)

        this.fail(entry.task_id, message)

        if (statusCode === 409) {
          return { replayed, blocked: { reason: 'conflict', task_id: entry.task_id, detail: message }, remaining: this.size }
        }

        if (statusCode === 403) {
          return { replayed, blocked: { reason: 'forbidden', task_id: entry.task_id, detail: message }, remaining: this.size }
        }

        if (statusCode === 0 || error instanceof TypeError || /offline|network|fetch failed/i.test(message)) {
          return { replayed, blocked: { reason: 'offline', task_id: entry.task_id, detail: message }, remaining: this.size }
        }

        return { replayed, blocked: { reason: 'error', task_id: entry.task_id, detail: message }, remaining: this.size }
      }

      this.ack(entry.task_id)
      replayed.push(entry.task_id)
    }

    return { replayed, blocked: null, remaining: 0 }
  }

  private persist(): void {
    writeDualEndQueue(this.io, this.entries)
  }
}

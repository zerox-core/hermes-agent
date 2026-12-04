/**
 * hub-config-pending-queue.ts — Hermes 配置同步 §5（桌面线）：配置写离线队列。
 *
 * 与双端切换的执行写队列、博客同步队列都分开：这里只排“写 Hub 配置”
 * 这一件事（key + base_version 的版本模型），不复用其它队列。
 *
 * 语义与 Android 线（zerox-core/zeroxcore-archive
 * apps/android-native/.../data/ConfigRepository.kt）一致：
 * - 409 不进队：服务端已有新值，重放会无提示覆盖，必须等人二选一；
 * - 只有网络异常（到不了 Hub，见 classifyHubConfigWriteError）才进队；
 * - 400 / 401 / 403 这类 Hub 明确拒绝的值不进队；
 * - 按 task_id 去重：task_id = `${scope}:${key}`，同一键+范围的新写
 *   替换旧写（保留最早的 createdAt，状态回到 pending），队列里同一
 *   task_id 永远只有一行；
 * - 重放按 createdAt 顺序：成功即删行；409 标 conflict 并继续下一条；
 *   其它 Hub 明确拒绝（400 等）标 failed 并继续；网络异常立即停下，
 *   剩下的下次再试。
 *
 * 持久化：主进程 userData 下的 hub-config-pending.json（0600，经
 * hub-config-sync-ipc.ts 的 writeFileAtomic 写）。队列里只有配置键值，
 * 没有 owner token、没有密钥明文——secret.* 键根本写不进 Hub 配置
 * （validateHubConfigValue 会拒绝），这里再拦一道。
 * 渲染器永远不直接读写队列文件，只经 IPC 查/重放/清除。
 *
 * 本模块不 import electron：纯逻辑 + 注入式 IO（与 hub-config-sync.ts
 * 的 HubConfigCacheIo 同款模式），可在 electron vitest 工程里直接测。
 */

import {
  HubConfigAuthError,
  HubConfigConflictError,
  HubConfigError,
  HubConfigValidationError,
  type HubConfigValue
} from './hub-config-sync'

export type HubPendingWriteScope = 'channel' | 'global'

export type HubPendingWriteStatus = 'pending' | 'conflict' | 'failed'

export interface HubPendingWrite {
  /** 去重键：`${scope}:${key}`，见 hubPendingTaskId。 */
  taskId: string
  key: string
  value: HubConfigValue
  scope: HubPendingWriteScope
  baseVersion: number | null
  retryCount: number
  status: HubPendingWriteStatus
  lastError: string | null
  createdAt: number
  updatedAt: number
}

export interface HubPendingWriteFile {
  version: 1
  writes: HubPendingWrite[]
}

export interface HubPendingReplayResult {
  replayed: number
  conflicted: number
  failed: number
  /** 重放后队列里剩下的条数（pending + failed + conflict）。 */
  remaining: number
  /** 因网络异常中途停下（剩下的条目原样保留，下次再试）。 */
  stoppedOnNetwork: boolean
  pending: HubPendingWrite[]
}

/** 队列条目的稳定去重键：同一键在同一范围里永远只排一条。 */
export function hubPendingTaskId(scope: HubPendingWriteScope, key: string): string {
  return `${scope}:${key}`
}

export type HubConfigWriteErrorKind = 'network' | 'conflict' | 'rejected'

const NETWORK_MESSAGE_PATTERN = /fetch failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ECONNRESET|EPIPE|network|aborted|timeout/i

/**
 * 写失败分类（决定进不进离线队列）：
 * - conflict：409，服务端已有新值，等人二选一，绝不进队；
 * - rejected：Hub 明确拒绝（400 非法值、401/403 鉴权、其它 HTTP 状态），不进队；
 * - network：到不了 Hub（fetch 抛错 / 超时 / 连接被拒），进队。
 * 未知错误默认 rejected：不把看不懂的失败悄悄排进队列。
 */
export function classifyHubConfigWriteError(error: unknown): HubConfigWriteErrorKind {
  if (error instanceof HubConfigConflictError) {
    return 'conflict'
  }

  if (
    error instanceof HubConfigAuthError ||
    error instanceof HubConfigValidationError ||
    (error instanceof HubConfigError && error.statusCode !== 0)
  ) {
    return 'rejected'
  }

  if (error instanceof HubConfigError) {
    // statusCode 0：没有收到 HTTP 响应（底层 fetch 抛错被包了一层）。
    return 'network'
  }

  if (error instanceof Error) {
    if (/409|version conflict|conflict on/i.test(error.message)) {
      return 'conflict'
    }

    if (error instanceof TypeError || NETWORK_MESSAGE_PATTERN.test(error.message)) {
      return 'network'
    }
  }

  return 'rejected'
}

/** 新写进队：同 task_id 替换旧写（值、baseVersion、错误信息更新），
 *  保留最早的 createdAt、状态回到 pending；返回按 createdAt 排好的队列。 */
export function enqueueHubPendingWrite(
  writes: readonly HubPendingWrite[],
  write: Omit<HubPendingWrite, 'taskId' | 'retryCount' | 'status' | 'createdAt' | 'updatedAt' | 'lastError'> & {
    createdAt?: number
    lastError?: string | null
  }
): HubPendingWrite[] {
  if (write.key.startsWith('secret.')) {
    throw new HubConfigValidationError('secret keys are never queued as config writes')
  }

  const taskId = hubPendingTaskId(write.scope, write.key)
  const now = write.createdAt ?? Date.now()
  const existing = writes.find(entry => entry.taskId === taskId)
  const next: HubPendingWrite = {
    taskId,
    key: write.key,
    value: write.value,
    scope: write.scope,
    baseVersion: write.baseVersion ?? null,
    retryCount: existing?.retryCount ?? 0,
    status: 'pending',
    lastError: write.lastError ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now
  }

  return [...writes.filter(entry => entry.taskId !== taskId), next].sort(
    (a, b) => a.createdAt - b.createdAt
  )
}

export function removeHubPendingWrite(
  writes: readonly HubPendingWrite[],
  taskId: string
): HubPendingWrite[] {
  return writes.filter(entry => entry.taskId !== taskId)
}

export interface HubPendingWriteIo {
  readText: () => string | null
  writeText: (text: string) => void
}

export function emptyHubPendingWriteFile(): HubPendingWriteFile {
  return { version: 1, writes: [] }
}

function isHubPendingWrite(value: unknown): value is HubPendingWrite {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false
  }

  const entry = value as Partial<HubPendingWrite>

  return (
    typeof entry.taskId === 'string' &&
    typeof entry.key === 'string' &&
    (entry.scope === 'channel' || entry.scope === 'global') &&
    typeof entry.createdAt === 'number'
  )
}

/** 读队列文件：损坏/缺失/版本不对都当作空队列，不阻塞启动。 */
export function readHubPendingWrites(io: HubPendingWriteIo): HubPendingWrite[] {
  try {
    const raw = io.readText()

    if (!raw) {
      return []
    }

    const parsed = JSON.parse(raw) as Partial<HubPendingWriteFile>

    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.writes)) {
      return []
    }

    return parsed.writes
      .filter(entry => isHubPendingWrite(entry) && !entry.key.startsWith('secret.'))
      .sort((a, b) => a.createdAt - b.createdAt)
  } catch {
    return []
  }
}

export function writeHubPendingWrites(io: HubPendingWriteIo, writes: readonly HubPendingWrite[]): void {
  io.writeText(JSON.stringify({ version: 1, writes: [...writes] } satisfies HubPendingWriteFile))
}

function truncateError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)

  return message.slice(0, 200)
}

/**
 * 按 createdAt 顺序重放队列（调用方提供真正写 Hub 的 putFn，通常是
 * HubConfigSyncService.putValue——它写前会先拉增量对齐 base_version，
 * 所以重放同样走正常 409 流程）。
 * 只重放 pending / failed 的条目；conflict 的条目留在队列里等人二选一
 * 后在设置页手动清除，不自动重试。
 */
export async function replayHubPendingWrites(
  writes: readonly HubPendingWrite[],
  putFn: (write: HubPendingWrite) => Promise<unknown>
): Promise<{ result: HubPendingReplayResult; writes: HubPendingWrite[] }> {
  // 按创建时间顺序重放（调用方传进来的顺序不可信；文件里存的已排好序，
  // 这里再排一次是纵深防御）。
  const ordered = [...writes].sort((a, b) => a.createdAt - b.createdAt)
  const next: HubPendingWrite[] = [...writes]
  let replayed = 0
  let conflicted = 0
  let failed = 0
  let stoppedOnNetwork = false

  for (const write of ordered) {
    if (write.status === 'conflict') {
      continue
    }

    try {
      await putFn(write)
      const index = next.findIndex(entry => entry.taskId === write.taskId)

      if (index >= 0) {
        next.splice(index, 1)
      }

      replayed += 1
    } catch (error) {
      const kind = classifyHubConfigWriteError(error)
      const index = next.findIndex(entry => entry.taskId === write.taskId)

      if (kind === 'network') {
        stoppedOnNetwork = true
        break
      }

      if (index >= 0) {
        next[index] = {
          ...next[index],
          status: kind === 'conflict' ? 'conflict' : 'failed',
          retryCount: next[index].retryCount + 1,
          lastError: truncateError(error),
          updatedAt: Date.now()
        }
      }

      if (kind === 'conflict') {
        conflicted += 1
      } else {
        failed += 1
      }
    }
  }

  return {
    result: {
      replayed,
      conflicted,
      failed,
      remaining: next.length,
      stoppedOnNetwork,
      pending: next
    },
    writes: next
  }
}

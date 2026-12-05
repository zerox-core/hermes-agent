/**
 * hub-config-sync-ipc.ts — Hub 配置同步的主进程接线层。
 *
 * 与 ui-preferences-ipc.ts 同款结构：本模块只负责把主进程服务接到
 * Electron（ipcMain 注册 + 向全部窗口广播），同步逻辑全在
 * hub-config-sync.ts，token 加密全在 hub-config-token-store.ts。
 * 三个依赖全部注入（IpcMainLike / BroadcastFn / SafeStorageLike），
 * 所以注册与广播路径不用启动 Electron 也能单测。
 *
 * 通道（渲染器唯一入口，见 preload.ts 的 hubConfigSync 与
 * src/api/hub-config.ts）：
 *   hermes:hub-config:get-status      — 是否已配置、最后同步时间（绝不含 token）
 *   hermes:hub-config:get-effective   — 生效配置全量（缓存，未拉取过则现拉）
 *   hermes:hub-config:sync-now        — 强制全量拉取一次（随后尽力重放离线队列）
 *   hermes:hub-config:put-global      — 写全局键（409 原样抛回渲染器；网络异常进离线队列并返回 queued）
 *   hermes:hub-config:put-override    — 写本端（desktop）覆盖（同上）
 *   hermes:hub-config:delete-override — 删本端覆盖，回到全局
 *   hermes:hub-config:get-changes     — 增量拉取（since 水印）
 *   hermes:hub-config:get-history     — 某键修改历史（Hub config_history，不可删）
 *   hermes:hub-config:get-pending-writes — 离线队列内容（只含键与值，无 token/密钥）
 *   hermes:hub-config:replay-pending-writes — 按序重放离线队列（409 标 conflict 不自动重试）
 *   hermes:hub-config:clear-pending-write  — 从离线队列里删一条（冲突已二选一后手动清除用）
 *   hermes:hub-config:list-secrets    — 密钥清单（provider + 尾号，不含明文）
 *   hermes:hub-config:put-secret      — 写密钥（只走加密通道）
 *   hermes:hub-config:get-secret      — 取单个密钥明文（只放内存，绝不落盘）
 *   hermes:hub-config:set-connection  — 设置 Hub 地址 + owner token（token
 *                                        只进 safeStorage，不进渲染器）
 *   hermes:hub-config:clear-connection— 清除 token 并停掉 SSE
 * 广播：
 *   hermes:hub-config:changed { changedKeys, versions } — SSE 收到变化或
 *   本端拉取发现变化时推给全部窗口；渲染器收到后再拉全量/增量并落 gateway。
 *
 * 未配置（没填 Hub 地址或 token）时服务保持停用，所有读写抛错；
 * 已缓存的配置仍可离线读，不阻塞启动。
 *
 * 409 说明：写操作遇 Hub 409 时，本层经 `handle` 包装把
 * `HubConfigConflictError.detail` 序列化进 Error 的 message
 * （`HUB_CONFIG_CONFLICT:` + detail JSON），渲染器 `parseHubConfigConflict`
 * 还原后界面二选一；网络异常则进离线队列并返回 queued（见 `putWithQueue`），
 * 409 绝不进队。原先各 put 处理器里的逐个 try/catch 改由 `handle` 统一包一层，
 * 与离线队列共存（队列只在 `putWithQueue` 内判断网络异常，409 原样上抛）。
 */

import fs from 'node:fs'
import path from 'node:path'

import {
  classifyHubConfigWriteError,
  enqueueHubPendingWrite,
  type HubPendingReplayResult,
  type HubPendingWriteIo,
  type HubPendingWriteScope,
  readHubPendingWrites,
  removeHubPendingWrite,
  replayHubPendingWrites,
  writeHubPendingWrites
} from './hub-config-pending-queue'
import {
  emptyHubConfigCache,
  formatHubConfigConflictMessage,
  HUB_CONFIG_CHANNEL,
  type HubConfigCache,
  type HubConfigCacheIo,
  HubConfigClient,
  HubConfigConflictError,
  HubConfigError,
  HubConfigSyncService,
  readHubConfigCache
} from './hub-config-sync'
import { type HubTokenStoreIo, loadHubToken, persistHubToken } from './hub-config-token-store'

export interface HubConfigIpcMainLike {
  // 参数用 unknown[] 而非 never[]：Electron 的 ipcMain.handle 回调签名是
  // (event, ...args: any[])，与 never[] 互不兼容，真实 ipcMain 传不进来。
  handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => void
}

export interface HubConfigSafeStorageLike {
  decryptString: (encrypted: Buffer) => string
  // Electron 的 encryptString 吃 string，返回 Buffer（见 electron/entry.ts）。
  encryptString: (plaintext: string) => Buffer
  isEncryptionAvailable: () => boolean
}

export interface HubConfigChangedPayload {
  changedKeys: string[]
  updated_at: Record<string, number>
  versions: Record<string, number>
}

export interface HubConfigStatus {
  baseUrl: string | null
  channel: string
  configured: boolean
  hasToken: boolean
  lastError: string | null
  lastHistoryId: number
  lastSyncAt: number
  since: number
  /** 离线队列里待发送的配置写条数（0 = 无积压）。 */
  pendingCount: number
}

export interface HubConfigSyncIpcDeps {
  ipcMain: HubConfigIpcMainLike
  /** 推给全部窗口（entry.ts 接 BrowserWindow.getAllWindows）。 */
  broadcast: (payload: HubConfigChangedPayload) => void
  /** app.getPath('userData')：缓存与 token 文件的落盘目录。 */
  userDataDir: string
  safeStorage: HubConfigSafeStorageLike
  fetchFn?: typeof fetch
  onLog?: (message: string) => void
}

export interface HubConfigSyncHandle {
  /** 启动 SSE 循环（entry.ts 在 app.whenReady 后调一次）。 */
  start: () => Promise<void>
  stop: () => void
}

const HUB_CONFIG_SETTINGS_FILE = 'hub-config.json'
const HUB_CONFIG_CACHE_FILE = 'hub-config-cache.json'
const HUB_CONFIG_TOKEN_FILE = 'hub-config-token.json'
const HUB_CONFIG_PENDING_FILE = 'hub-config-pending.json'

function writeFileAtomic(file: string, text: string): void {
  const tmp = `${file}.tmp`

  fs.writeFileSync(tmp, text, { mode: 0o600 })
  fs.renameSync(tmp, file)

  try {
    fs.chmodSync(file, 0o600)
  } catch {
    // 某些平台不支持 chmod：0600 已在创建时尽力而为。
  }
}

function readSettings(userDataDir: string): { baseUrl: string | null } {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(userDataDir, HUB_CONFIG_SETTINGS_FILE), 'utf8')) as {
      baseUrl?: unknown
    }

    return { baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl ? parsed.baseUrl : null }
  } catch {
    return { baseUrl: null }
  }
}

function assertRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HubConfigError(`${label} must be an object`)
  }

  return value as Record<string, unknown>
}

function assertHubUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new HubConfigError('Hub base URL is required')
  }

  let parsed: URL

  try {
    parsed = new URL(value.trim())
  } catch {
    throw new HubConfigError('Hub base URL is not a valid URL')
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HubConfigError('Hub base URL must start with http:// or https://')
  }

  return value.trim().replace(/\/+$/, '')
}

/**
 * 409 冲突的 IPC 序列化：`HubConfigConflictError.detail` 过不了 Electron
 * 的 invoke 序列化（只剩 message），所以改抛 message 里带 detail JSON
 * 的普通 Error；渲染器 `parseHubConfigConflict` 按前缀还原。非冲突错误
 * 原样重抛。
 */
function rethrowConflictAsIpcError(error: unknown): never {
  if (error instanceof HubConfigConflictError) {
    throw new Error(formatHubConfigConflictMessage(error.detail))
  }

  throw error
}

export function registerHubConfigSyncIpc(deps: HubConfigSyncIpcDeps): HubConfigSyncHandle {
  const { ipcMain, broadcast, userDataDir, safeStorage } = deps
  const log = deps.onLog || (() => undefined)

  const cacheFile = path.join(userDataDir, HUB_CONFIG_CACHE_FILE)
  const tokenFile = path.join(userDataDir, HUB_CONFIG_TOKEN_FILE)
  const settingsFile = path.join(userDataDir, HUB_CONFIG_SETTINGS_FILE)
  const pendingFile = path.join(userDataDir, HUB_CONFIG_PENDING_FILE)

  const cacheIo: HubConfigCacheIo = {
    readText: () => {
      try {
        return fs.readFileSync(cacheFile, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return null
        }

        throw error
      }
    },
    writeText: text => writeFileAtomic(cacheFile, text)
  }

  const pendingIo: HubPendingWriteIo = {
    readText: () => {
      try {
        return fs.readFileSync(pendingFile, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return null
        }

        throw error
      }
    },
    writeText: text => writeFileAtomic(pendingFile, text)
  }

  const tokenIo: HubTokenStoreIo = {
    encrypt: plaintext => {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error(
          'OS keychain is unavailable, so the Hub owner token cannot be stored encrypted. ' +
            'Refusing to save it in plaintext.'
        )
      }

      return { encoding: 'safeStorage', value: safeStorage.encryptString(plaintext).toString('base64') }
    },
    decrypt: secret => {
      if (!secret || typeof secret !== 'object' || typeof (secret as { value?: unknown }).value !== 'string') {
        return ''
      }

      try {
        return safeStorage.decryptString(Buffer.from((secret as { value: string }).value, 'base64'))
      } catch {
        return ''
      }
    },
    readStoreText: () => fs.readFileSync(tokenFile, 'utf8'),
    writeStoreText: text => writeFileAtomic(tokenFile, text),
    rememberLog: message => log(message)
  }

  let baseUrl: string | null = readSettings(userDataDir).baseUrl
  let service: HubConfigSyncService | null = null
  let client: HubConfigClient | null = null
  let started = false

  const buildService = (): HubConfigSyncService => {
    if (!baseUrl) {
      throw new HubConfigError('Hub is not configured: set the Hub base URL and owner token first')
    }

    const url = baseUrl

    const nextClient = new HubConfigClient({
      baseUrl: url,
      getToken: () => loadHubToken(url, tokenIo),
      ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {})
    })

    client = nextClient

    const nextService = new HubConfigSyncService({
      client: nextClient,
      cacheIo,
      onChange: (changedKeys, cache) =>
        broadcast({ changedKeys, versions: cache.versions, updated_at: cache.updated_at }),
      onError: error => log(`[hub-config-sync] ${error instanceof Error ? error.message : String(error)}`)
    })

    service = nextService

    return nextService
  }

  const ensureService = (): HubConfigSyncService => service || buildService()

  const getStatus = (): HubConfigStatus => {
    const cache: HubConfigCache = service ? service.getCache() : readHubConfigCache(cacheIo)
    let pendingCount = 0

    try {
      pendingCount = readHubPendingWrites(pendingIo).length
    } catch {
      pendingCount = 0
    }

    return {
      baseUrl,
      channel: HUB_CONFIG_CHANNEL,
      configured: Boolean(baseUrl),
      hasToken: Boolean(baseUrl && loadHubToken(baseUrl, tokenIo)),
      lastError: service ? service.getLastError() : null,
      lastHistoryId: cache.lastHistoryId,
      lastSyncAt: service ? service.getLastSyncAt() : cache.fetchedAt,
      since: cache.since,
      pendingCount
    }
  }

  /** 重放离线队列（sync-now 与手动重放共用）：写前由 service 对齐
   *  base_version，走正常 409 流程；网络异常中途停下，剩下的保留。 */
  const replayPendingWrites = async (): Promise<HubPendingReplayResult> => {
    const current = ensureService()
    const writes = readHubPendingWrites(pendingIo)

    if (writes.length === 0) {
      return { replayed: 0, conflicted: 0, failed: 0, remaining: 0, stoppedOnNetwork: false, pending: [] }
    }

    const { result, writes: next } = await replayHubPendingWrites(writes, async write => {
      await current.putValue(write.key, write.value, write.scope)
    })

    writeHubPendingWrites(pendingIo, next)

    return result
  }

  /** 写 Hub：成功原样返回；网络异常进离线队列并返回 queued 结果
   *  （调用方据此显示“已入队，联网后重放”，不要报成失败）；
   *  409 与其它 Hub 明确拒绝原样抛回，绝不进队。 */
  const putWithQueue = async (
    key: string,
    value: never,
    scope: HubPendingWriteScope
  ): Promise<unknown> => {
    try {
      return await ensureService().putValue(key, value, scope)
    } catch (error) {
      if (classifyHubConfigWriteError(error) !== 'network') {
        throw error
      }

      const current = ensureService()

      const queued = enqueueHubPendingWrite(readHubPendingWrites(pendingIo), {
        key,
        value: value as never,
        scope,
        baseVersion: current.getCache().versions[key] ?? null,
        lastError: error instanceof Error ? error.message : String(error)
      })

      writeHubPendingWrites(pendingIo, queued)

      return {
        key,
        scope: scope === 'channel' ? 'channel' : 'global',
        updated_by: '',
        value,
        version: current.getCache().versions[key] ?? 0,
        queued: true,
        taskId: queued.find(entry => entry.key === key && entry.scope === scope)?.taskId
      }
    }
  }

  // 409 转换集中在这里：任一处理器的 HubConfigConflictError 都经
  // rethrowConflictAsIpcError 序列化后才过 IPC（Electron 只带回 message）。
  // 非冲突错误原样重抛，各处理器本身不动——尤其 put-global / put-override
  // 仍走主干的 putWithQueue（网络异常进离线队列，409 原样上抛再到这里转换）。
  const handle = (channel: string, listener: (payload: unknown) => Promise<unknown> | unknown) => {
    ipcMain.handle(channel, async (_event: unknown, payload: unknown) => {
      try {
        return await listener(payload)
      } catch (error) {
        rethrowConflictAsIpcError(error)
      }
    })
  }

  handle('hermes:hub-config:get-status', () => getStatus())

  handle('hermes:hub-config:get-effective', async () => {
    const current = ensureService()

    if (current.getCache().fetchedAt === 0) {
      const effective = await current.pullEffective()

      return { ...effective, scopes: current.getCache().scopes }
    }

    return {
      account: 'owner',
      channel: HUB_CONFIG_CHANNEL,
      config: current.getCache().config,
      versions: current.getCache().versions,
      updated_at: current.getCache().updated_at,
      scopes: current.getCache().scopes
    }
  })

  handle('hermes:hub-config:sync-now', async () => {
    const effective = await ensureService().pullEffective()

    // 全量拉完后尽力重放离线队列；重放失败不推翻本次拉取的结果。
    try {
      await replayPendingWrites()
    } catch (error) {
      log(`[hub-config-sync] pending replay failed: ${error instanceof Error ? error.message : String(error)}`)
    }

    return effective
  })

  handle('hermes:hub-config:put-global', async payload => {
    const body = assertRecord(payload, 'put-global')
    const key = body.key
    const value = body.value as never

    if (typeof key !== 'string') {
      throw new HubConfigError('put-global requires a string key')
    }

    return putWithQueue(key, value, 'global')
  })

  handle('hermes:hub-config:put-override', async payload => {
    const body = assertRecord(payload, 'put-override')
    const key = body.key
    const value = body.value as never

    if (typeof key !== 'string') {
      throw new HubConfigError('put-override requires a string key')
    }

    return putWithQueue(key, value, 'channel')
  })

  handle('hermes:hub-config:delete-override', async payload => {
    const body = assertRecord(payload, 'delete-override')

    if (typeof body.key !== 'string') {
      throw new HubConfigError('delete-override requires a string key')
    }

    return ensureService().deleteOverride(body.key)
  })

  handle('hermes:hub-config:get-changes', async payload => {
    const body = assertRecord(payload, 'get-changes')
    const since = typeof body.since === 'number' ? body.since : 0

    if (!client) {
      ensureService()
    }

    return client!.getChanges(since)
  })

  handle('hermes:hub-config:get-history', async payload => {
    const body = assertRecord(payload, 'get-history')

    if (typeof body.key !== 'string' || !body.key) {
      throw new HubConfigError('get-history requires a key string')
    }

    if (!client) {
      ensureService()
    }

    // 历史只读：Hub 的 config_history 是只追加的，没有删除接口；
    // 回滚是往同一键写旧值（走正常 put 流程），不是删历史。
    return client!.getHistory(body.key)
  })

  handle('hermes:hub-config:get-pending-writes', () => {
    return { writes: readHubPendingWrites(pendingIo) }
  })

  handle('hermes:hub-config:replay-pending-writes', () => replayPendingWrites())

  handle('hermes:hub-config:clear-pending-write', async payload => {
    const body = assertRecord(payload, 'clear-pending-write')

    if (typeof body.taskId !== 'string' || !body.taskId) {
      throw new HubConfigError('clear-pending-write requires a taskId string')
    }

    const next = removeHubPendingWrite(readHubPendingWrites(pendingIo), body.taskId)

    writeHubPendingWrites(pendingIo, next)

    return { cleared: body.taskId, remaining: next.length }
  })

  handle('hermes:hub-config:list-secrets', async () => {
    if (!client) {
      ensureService()
    }

    return client!.listSecrets()
  })

  handle('hermes:hub-config:put-secret', async payload => {
    const body = assertRecord(payload, 'put-secret')

    if (typeof body.provider !== 'string' || typeof body.api_key !== 'string') {
      throw new HubConfigError('put-secret requires provider and api_key strings')
    }

    if (!client) {
      ensureService()
    }

    return client!.putSecret(body.provider, body.api_key)
  })

  handle('hermes:hub-config:get-secret', async payload => {
    const body = assertRecord(payload, 'get-secret')

    if (typeof body.provider !== 'string') {
      throw new HubConfigError('get-secret requires a provider string')
    }

    if (!client) {
      ensureService()
    }

    // 明文只返回给渲染器内存，调用方（src/api/hub-config.ts）绝不能落盘或记日志。
    return client!.getSecret(body.provider)
  })

  handle('hermes:hub-config:set-connection', async payload => {
    const body = assertRecord(payload, 'set-connection')
    const nextBaseUrl = assertHubUrl(body.baseUrl)

    if (typeof body.token !== 'string' || !body.token.trim()) {
      throw new HubConfigError('Hub owner token is required')
    }

    // 先落盘再建服务：加密失败（keychain 不可用）时抛错，旧 token 不动。
    persistHubToken(nextBaseUrl, body.token.trim(), tokenIo)
    writeFileAtomic(settingsFile, JSON.stringify({ baseUrl: nextBaseUrl }))

    const wasRunning = started
    service?.stop()
    service = null
    client = null
    baseUrl = nextBaseUrl

    const nextService = buildService()

    if (wasRunning) {
      await nextService.start()
    }

    return getStatus()
  })

  handle('hermes:hub-config:clear-connection', async () => {
    if (baseUrl) {
      persistHubToken(baseUrl, null, tokenIo)
    }

    try {
      fs.unlinkSync(settingsFile)
    } catch {
      // 本来就没有配置文件：忽略。
    }

    service?.stop()
    service = null
    client = null
    baseUrl = null
    started = false

    // 缓存保留：离线仍可读上次拉到的配置，只是状态显示未配置。
    return getStatus()
  })

  return {
    start: async () => {
      if (started || !baseUrl) {
        return
      }

      started = true

      try {
        await ensureService().start()
      } catch (error) {
        started = false
        log(`[hub-config-sync] failed to start: ${error instanceof Error ? error.message : String(error)}`)
      }
    },
    stop: () => {
      started = false
      service?.stop()
    }
  }
}

/** 空缓存的便捷导出，供接线测试与启动时读取。 */
export { emptyHubConfigCache }

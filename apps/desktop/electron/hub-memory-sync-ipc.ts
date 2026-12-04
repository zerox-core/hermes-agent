/**
 * hub-memory-sync-ipc.ts — Hub 记忆同步的主进程接线层。
 *
 * 与 hub-config-sync-ipc.ts 同款结构：本模块只负责把主进程服务接到
 * Electron（ipcMain 注册），同步逻辑全在 hub-memory-sync.ts，token 加密
 * 全在 hub-config-token-store.ts。依赖全部注入（IpcMainLike /
 * SafeStorageLike），所以注册路径不用启动 Electron 也能单测。
 *
 * 与配置同步共用同一份 Hub 连接：设置文件 `hub-config.json`（{baseUrl}）
 * 与 token 文件 `hub-config-token.json`（safeStorage 加密 blob）——
 * 记忆不同步、也不新建一份 token；token 只活在主进程，渲染器经此桥
 * 永远拿不到它。
 *
 * 通道（渲染器唯一入口，见 preload.ts 的 hubMemorySync 与
 * src/api/hub-memory.ts）：
 *   hermes:hub-memory:get-status — 是否已配置、最后同步时间、缓存条数
 *                                  （绝不含 token）
 *   hermes:hub-memory:list       — 记忆列表（缓存，未拉取过则现拉）
 *   hermes:hub-memory:refresh    — 强制全量拉取一次
 *   hermes:hub-memory:post       — 写一条记忆（未绑定时直接抛错，不开放）
 *   hermes:hub-memory:archive    — 归档一条记忆（Hub 侧不物理删）
 *
 * 未配置（没填 Hub 地址或 token）时服务保持停用：读返回缓存、写抛错；
 * 已缓存的记忆仍可离线读，不阻塞启动。
 */

import fs from 'node:fs'
import path from 'node:path'

import {
  HUB_MEMORY_CHANNEL,
  HubMemoryClient,
  HubMemoryError,
  HubMemorySyncService,
  emptyHubMemoryCache,
  readHubMemoryCache,
  validateHubMemoryInput,
  type HubMemoryCacheIo,
  type HubMemoryEntry,
  type HubMemoryWriteInput
} from './hub-memory-sync'
import { loadHubToken, type HubTokenStoreIo } from './hub-config-token-store'
import type { HubConfigIpcMainLike, HubConfigSafeStorageLike } from './hub-config-sync-ipc'

export interface HubMemoryStatus {
  baseUrl: string | null
  channel: string
  configured: boolean
  hasToken: boolean
  lastError: string | null
  lastSyncAt: number
  count: number
}

export interface HubMemorySyncIpcDeps {
  ipcMain: HubConfigIpcMainLike
  /** app.getPath('userData')：缓存与 token 文件的落盘目录。 */
  userDataDir: string
  safeStorage: HubConfigSafeStorageLike
  fetchFn?: typeof fetch
  onLog?: (message: string) => void
}

export interface HubMemorySyncHandle {
  /** 打开时拉取一次（entry.ts 在 app.whenReady 后调一次）。 */
  start: () => Promise<void>
  stop: () => void
}

// 与 hub-config-sync-ipc.ts 共享的文件名：同一份 Hub 连接，不另存一份。
const HUB_CONFIG_SETTINGS_FILE = 'hub-config.json'
const HUB_CONFIG_TOKEN_FILE = 'hub-config-token.json'
const HUB_MEMORY_CACHE_FILE = 'hub-memory-cache.json'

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
    throw new HubMemoryError(`${label} must be an object`)
  }

  return value as Record<string, unknown>
}

export function registerHubMemorySyncIpc(deps: HubMemorySyncIpcDeps): HubMemorySyncHandle {
  const { ipcMain, userDataDir, safeStorage } = deps
  const log = deps.onLog || (() => undefined)

  const cacheFile = path.join(userDataDir, HUB_MEMORY_CACHE_FILE)
  const tokenFile = path.join(userDataDir, HUB_CONFIG_TOKEN_FILE)

  const cacheIo: HubMemoryCacheIo = {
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

  // 与 hub-config-sync-ipc.ts 同款 tokenIo：同一份加密存储，同一把 keychain。
  const tokenIo: HubTokenStoreIo = {
    encrypt: plaintext => {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error(
          'OS keychain is unavailable, so the Hub owner token cannot be stored encrypted. ' +
            'Refusing to save it in plaintext.'
        )
      }

      return { encoding: 'safeStorage', value: safeStorage.encryptString(Buffer.from(plaintext, 'utf8')).toString('base64') }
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
  let service: HubMemorySyncService | null = null
  let started = false

  const buildService = (): HubMemorySyncService => {
    if (!baseUrl) {
      throw new HubMemoryError('Hub is not configured: set the Hub base URL and owner token first')
    }

    const url = baseUrl
    const nextClient = new HubMemoryClient({
      baseUrl: url,
      getToken: () => loadHubToken(url, tokenIo),
      ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {})
    })

    const nextService = new HubMemorySyncService({
      client: nextClient,
      cacheIo,
      onError: error => log(`[hub-memory-sync] ${error instanceof Error ? error.message : String(error)}`)
    })

    service = nextService

    return nextService
  }

  const ensureService = (): HubMemorySyncService => service || buildService()

  const getStatus = (): HubMemoryStatus => {
    const cache = service ? service.getCache() : readHubMemoryCache(cacheIo)

    return {
      baseUrl,
      channel: HUB_MEMORY_CHANNEL,
      configured: Boolean(baseUrl),
      hasToken: Boolean(baseUrl && loadHubToken(baseUrl, tokenIo)),
      lastError: service ? service.getLastError() : null,
      lastSyncAt: service ? service.getLastSyncAt() : cache.fetchedAt,
      count: cache.entries.length
    }
  }

  const handle = (channel: string, listener: (payload: unknown) => Promise<unknown> | unknown) => {
    ipcMain.handle(channel, async (_event: unknown, payload: unknown) => listener(payload))
  }

  handle('hermes:hub-memory:get-status', () => getStatus())

  handle('hermes:hub-memory:list', async () => {
    // 未配置时不建服务：直接回缓存，离线仍可读，不阻塞渲染器。
    if (!baseUrl) {
      const cache = readHubMemoryCache(cacheIo)

      return { entries: cache.entries, fetchedAt: cache.fetchedAt }
    }

    const current = ensureService()

    if (current.getCache().fetchedAt === 0) {
      const entries = await current.pullList()

      return { entries, fetchedAt: current.getCache().fetchedAt }
    }

    return { entries: current.getCache().entries, fetchedAt: current.getCache().fetchedAt }
  })

  handle('hermes:hub-memory:refresh', async () => {
    const current = ensureService()
    const entries = await current.pullList()

    return { entries, fetchedAt: current.getCache().fetchedAt }
  })

  handle('hermes:hub-memory:post', async payload => {
    const body = assertRecord(payload, 'post')
    const input: HubMemoryWriteInput = {
      content: typeof body.content === 'string' ? body.content : '',
      kind: typeof body.kind === 'string' ? body.kind : 'idea',
      title: typeof body.title === 'string' ? body.title : '',
      threadId: typeof body.threadId === 'string' ? body.threadId : 'main',
      source: typeof body.source === 'string' ? body.source : 'desktop',
      sourceRef: typeof body.sourceRef === 'string' ? body.sourceRef : '',
      ...(typeof body.clientId === 'string' && body.clientId
        ? { clientId: body.clientId }
        : {})
    }

    // 未绑定时 ensureService 建服务即抛错（无 baseUrl）或客户端请求时抛
    // HubMemoryAuthError（无 token）：记忆写入不对未绑定端开放。
    validateHubMemoryInput(input)

    return ensureService().postMemory(input)
  })

  handle('hermes:hub-memory:archive', async payload => {
    const body = assertRecord(payload, 'archive')
    const entryId = typeof body.entryId === 'number' ? body.entryId : Number(body.entryId)

    if (!Number.isInteger(entryId) || entryId <= 0) {
      throw new HubMemoryError('archive requires a positive integer entryId')
    }

    return ensureService().archiveMemory(entryId)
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
        log(`[hub-memory-sync] failed to start: ${error instanceof Error ? error.message : String(error)}`)
      }
    },
    stop: () => {
      started = false
    }
  }
}

/** 空缓存的便捷导出，供接线测试与启动时读取。 */
export { emptyHubMemoryCache }
export type { HubMemoryEntry }

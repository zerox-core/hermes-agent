/**
 * dual-end-switch-ipc.ts — 云/本地双端切换 §2（桌面线，主进程接线层）。
 *
 * 与 hub-config-sync-ipc.ts 同款结构：本模块只负责把主进程服务接到
 * Electron（ipcMain 注册 + 向全部窗口广播），租约状态机全在
 * dual-end-switch.ts，离线队列全在 dual-end-queue.ts，owner token
 * 加密全在 hub-config-token-store.ts（复用 Phase 2 的同一份 token，
 * 不另存一份）。依赖全部注入（IpcMainLike / BroadcastFn /
 * SafeStorageLike / fetchFn），所以注册与广播路径不用启动 Electron
 * 也能单测。
 *
 * 通道（渲染器唯一入口，见 preload.ts 的 dualEnd 与
 * src/api/dual-end.ts）：
 *   hermes:dual-end:get-status             — 当前状态（租约、持有者、
 *                                            只读、在线、队列长度）
 *   hermes:dual-end:switch-to-cloud        — 切到云端（取 main 租约；
 *                                            409 他人持有时进只读）
 *   hermes:dual-end:switch-to-local        — 切到本地（暂停进行中任务、
 *                                            释放租约）
 *   hermes:dual-end:request-handover       — 非持有端请求交接（Hub 行留标记）
 *   hermes:dual-end:accept-handover        — 持有端接受交接（显式交接）
 *   hermes:dual-end:dismiss-handover-request — 持有端忽略交接请求
 *   hermes:dual-end:send-chat              — 执行路由（§2.2 C）：主进程
 *                                            按当前持有端选本地/云端/队列
 *   hermes:dual-end:get-queue              — 离线队列内容（不含敏感正文
 *                                            之外的任何秘密；只有聊天正文）
 *   hermes:dual-end:enqueue                — 手动入队一条写
 *   hermes:dual-end:replay-queue            — 持有云端租约时重放队列
 *   hermes:dual-end:clear-queue             — 丢弃未发送（用户明确操作）
 *   hermes:dual-end:set-device-name         — 配置设备展示名（决定 1）
 * 广播：
 *   hermes:dual-end:changed { status } — 任何状态变化推给全部窗口；
 *   渲染器收到后更新顶栏开关与只读横幅。
 *
 * 执行路由（send-chat，thread_id='main' 才走切换；项目 thread 永远本地）：
 * - 本地端（mode=local 或项目 thread）→ { target: 'local', handled: false }，
 *   渲染器继续走既有本地 harness 路径（hermes:api）；主进程只做决策，
 *   不另起一套本地转发（main.ts 约 690KB，本地转发放那里的既有通道）。
 * - 云端持有（mode=cloud 且持有租约）→ 主进程直接 POST Hub /chat
 *   （client_msg_id = task_id，Hub 幂等去重），返回 ChatOut。
 *   注意：Hub /chat 目前 require_channel 只放行 android/web，desktop
 *   通道尚未接入——在该跟进项落地前这里会收到 403 并如实返回给渲染器，
 *   不谎报已发送（见 docs/dual-end-switching.md 未完成项 D）。
 * - 云端未持有或断网 → 进离线队列（task_id 去重），返回
 *   { target: 'queue', queued: true }；恢复持有后 replay-queue 重放。
 *
 * 未配置（没填 Hub 地址或 token）时服务保持停用，所有读写抛错；
 * 首次打开默认端跟随 hub-config 缓存里的 runtime.default_mode
 * （决定 5；未同步过则默认 local，切换本身不写该全局键）。
 */

import fs from 'node:fs'
import path from 'node:path'

import { DualEndQueue, type DualEndQueuedWrite } from './dual-end-queue'
import { DualEndLeaseClient, type DualEndMode, type DualEndStatus, DualEndSwitchService, resolveDeviceId } from './dual-end-switch'
import { type HubTokenStoreIo, loadHubToken } from './hub-config-token-store'

export interface DualEndIpcMainLike {
  // 参数用 unknown[] 而非 never[]：Electron 的 ipcMain.handle 回调签名是
  // (event, ...args: any[])，与 never[] 互不兼容，真实 ipcMain 传不进来。
  handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => void
}

export interface DualEndSafeStorageLike {
  decryptString: (encrypted: Buffer) => string
  // Electron 的 encryptString 吃 string，返回 Buffer（见 electron/entry.ts）。
  encryptString: (plaintext: string) => Buffer
  isEncryptionAvailable: () => boolean
}

export interface DualEndSwitchIpcDeps {
  ipcMain: DualEndIpcMainLike
  /** 推给全部窗口（entry.ts 接 BrowserWindow.getAllWindows）。 */
  broadcast: (status: DualEndStatus) => void
  /** app.getPath('userData')：设备标识、队列、Hub 配置的落盘目录。 */
  userDataDir: string
  safeStorage: DualEndSafeStorageLike
  fetchFn?: typeof fetch
  onLog?: (message: string) => void
}

export interface DualEndSwitchHandle {
  /** 启动状态机（entry.ts 在 app.whenReady 后调一次）。 */
  start: () => Promise<void>
  stop: () => Promise<void>
}

const HUB_CONFIG_SETTINGS_FILE = 'hub-config.json'
const HUB_CONFIG_CACHE_FILE = 'hub-config-cache.json'
const HUB_CONFIG_TOKEN_FILE = 'hub-config-token.json'
const DUAL_END_DEVICE_FILE = 'dual-end-device.json'
const DUAL_END_QUEUE_FILE = 'dual-end-queue.json'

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

function readJsonFile(file: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))

    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function readHubBaseUrl(userDataDir: string): string | null {
  const settings = readJsonFile(path.join(userDataDir, HUB_CONFIG_SETTINGS_FILE))
  const baseUrl = settings?.baseUrl

  return typeof baseUrl === 'string' && baseUrl ? baseUrl.replace(/\/+$/, '') : null
}

/** 决定 5：首次打开默认端跟随 hub-config 缓存里的 runtime.default_mode。 */
function readDefaultMode(userDataDir: string): DualEndMode | null {
  const cache = readJsonFile(path.join(userDataDir, HUB_CONFIG_CACHE_FILE))
  const config = cache?.config

  if (config && typeof config === 'object' && !Array.isArray(config)) {
    const mode = (config as Record<string, unknown>)['runtime.default_mode']

    if (mode === 'local' || mode === 'cloud') {
      return mode
    }
  }

  return null
}

function assertRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`)
  }

  return value as Record<string, unknown>
}

function assertNonEmptyString(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${label} is required`)
  }

  return value.trim()
}

export function registerDualEndSwitchIpc(deps: DualEndSwitchIpcDeps): DualEndSwitchHandle {
  const { ipcMain, broadcast, userDataDir, safeStorage } = deps
  const log = deps.onLog || (() => undefined)

  const deviceFile = path.join(userDataDir, DUAL_END_DEVICE_FILE)
  const queueFile = path.join(userDataDir, DUAL_END_QUEUE_FILE)
  const tokenFile = path.join(userDataDir, HUB_CONFIG_TOKEN_FILE)

  const deviceIo = {
    readText: () => {
      try {
        return fs.readFileSync(deviceFile, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return null
        }

        throw error
      }
    },
    writeText: (text: string) => writeFileAtomic(deviceFile, text)
  }

  const queueIo = {
    readText: () => {
      try {
        return fs.readFileSync(queueFile, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return null
        }

        throw error
      }
    },
    writeText: (text: string) => writeFileAtomic(queueFile, text)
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

  const device = resolveDeviceId(deviceIo)
  const queue = new DualEndQueue(queueIo)

  let service: DualEndSwitchService | null = null
  let started = false

  const buildService = (): DualEndSwitchService => {
    const baseUrl = readHubBaseUrl(userDataDir)

    if (!baseUrl) {
      throw new Error('Hub is not configured: set the Hub base URL and owner token first (hub-config)')
    }

    const url = baseUrl

    const client = new DualEndLeaseClient({
      baseUrl: url,
      getToken: () => loadHubToken(url, tokenIo),
      ...(deps.fetchFn ? { fetchFn: deps.fetchFn } : {})
    })

    const next = new DualEndSwitchService({
      client,
      deviceId: device.device_id,
      queue,
      getDefaultMode: () => readDefaultMode(userDataDir),
      onStateChange: status => broadcast(status),
      onLog: log
    })

    service = next

    return next
  }

  const ensureService = (): DualEndSwitchService => service || buildService()

  const getStatus = (): DualEndStatus => ensureService().getStatus()

  const handle = (channel: string, listener: (payload: unknown) => Promise<unknown> | unknown) => {
    ipcMain.handle(channel, async (_event: unknown, payload: unknown) => listener(payload))
  }

  /** 云端发送：主进程直接 POST Hub /chat（client_msg_id = task_id）。 */
  const postHubChat = async (entry: DualEndQueuedWrite): Promise<unknown> => {
    const baseUrl = readHubBaseUrl(userDataDir)
    const token = baseUrl ? loadHubToken(baseUrl, tokenIo) : null

    if (!baseUrl || !token) {
      throw Object.assign(new Error('Hub is not configured: set the Hub base URL and owner token first'), {
        statusCode: 0
      })
    }

    const payload = entry.payload
    const fetchFn = deps.fetchFn ?? fetch
    let response: Response

    try {
      response = await fetchFn(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: typeof payload.content === 'string' ? payload.content : '',
          content_type: typeof payload.content_type === 'string' ? payload.content_type : 'text',
          thread_id: entry.thread_id,
          client_msg_id: entry.task_id,
          async_mode: payload.async_mode === true
        })
      })
    } catch (error) {
      throw Object.assign(
        new Error(`Hub chat request failed: ${error instanceof Error ? error.message : String(error)}`),
        { statusCode: 0 }
      )
    }

    const text = await response.text().catch(() => '')

    if (!response.ok) {
      const error = new Error(`Hub chat failed (${response.status}): ${text.slice(0, 200)}`)

      throw Object.assign(error, { statusCode: response.status })
    }

    try {
      return JSON.parse(text) as unknown
    } catch {
      throw Object.assign(new Error('Hub chat returned non-JSON'), { statusCode: 0 })
    }
  }

  handle('hermes:dual-end:get-status', () => getStatus())

  handle('hermes:dual-end:switch-to-cloud', () => ensureService().switchToCloud())

  handle('hermes:dual-end:switch-to-local', () => ensureService().switchToLocal())

  handle('hermes:dual-end:request-handover', () => ensureService().requestHandover())

  handle('hermes:dual-end:accept-handover', async payload => {
    const body = payload === undefined ? {} : assertRecord(payload, 'accept-handover')
    const toDeviceId = typeof body.to_device_id === 'string' ? body.to_device_id : undefined

    return ensureService().acceptHandover(toDeviceId)
  })

  handle('hermes:dual-end:dismiss-handover-request', () => ensureService().dismissHandoverRequest())

  handle('hermes:dual-end:set-device-name', async payload => {
    const body = assertRecord(payload, 'set-device-name')
    const name = assertNonEmptyString(body.device_name, 'device_name')
    const record = resolveDeviceId(deviceIo, name)

    return { device_id: record.device_id, device_name: record.device_name ?? null, status: getStatus() }
  })

  handle('hermes:dual-end:send-chat', async payload => {
    const body = assertRecord(payload, 'send-chat')
    const threadId = typeof body.thread_id === 'string' && body.thread_id ? body.thread_id : 'main'
    const content = assertNonEmptyString(body.content, 'content')
    const taskId = typeof body.task_id === 'string' && body.task_id ? body.task_id : `task-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    const status = getStatus()

    // 切换范围（决定 4）：只有 main 走切换；项目 thread 永远本地。
    if (threadId !== 'main' || status.mode === 'local') {
      return { target: 'local', handled: false, task_id: taskId }
    }

    const entry: DualEndQueuedWrite = {
      task_id: taskId,
      thread_id: threadId,
      kind: 'chat',
      payload: {
        content,
        ...(typeof body.content_type === 'string' ? { content_type: body.content_type } : {}),
        ...(body.async_mode === true ? { async_mode: true } : {})
      },
      base_revision: status.lease?.version ?? null,
      enqueued_at: Date.now(),
      attempts: 0,
      last_error: null
    }

    // 云端未持有或断网 → 进离线队列，不静默丢弃。
    if (!status.held_by_me || !status.online) {
      const { deduplicated } = queue.enqueue(entry)

      return { target: 'queue', handled: true, queued: true, deduplicated, task_id: taskId }
    }

    try {
      const result = await postHubChat(entry)

      return { target: 'cloud', handled: true, task_id: taskId, result }
    } catch (error) {
      // 云端发送失败（断网/403/409）→ 进队列等重放，不丢。
      const { deduplicated } = queue.enqueue(entry)

      return {
        target: 'queue',
        handled: true,
        queued: true,
        deduplicated,
        task_id: taskId,
        send_error: error instanceof Error ? error.message : String(error)
      }
    }
  })

  handle('hermes:dual-end:get-queue', () => queue.list())

  handle('hermes:dual-end:enqueue', async payload => {
    const body = assertRecord(payload, 'enqueue')
    const taskId = assertNonEmptyString(body.task_id, 'task_id')
    const threadId = typeof body.thread_id === 'string' && body.thread_id ? body.thread_id : 'main'
    const entryPayload = assertRecord(body.payload ?? { content: '' }, 'payload')
    const status = getStatus()

    const result = queue.enqueue({
      task_id: taskId,
      thread_id: threadId,
      kind: 'chat',
      payload: entryPayload,
      base_revision:
        typeof body.base_revision === 'number' ? body.base_revision : status.lease?.version ?? null
    })

    return { ...result, queued_count: queue.size }
  })

  handle('hermes:dual-end:replay-queue', async () => {
    const status = getStatus()

    if (!status.held_by_me) {
      return { replayed: [], blocked: { reason: 'not_holder', task_id: null, detail: 'No cloud lease held; replay needs the main session lease.' }, remaining: queue.size }
    }

    return queue.replay(async entry => {
      await postHubChat(entry)
    })
  })

  handle('hermes:dual-end:clear-queue', () => {
    queue.clear()

    return { queued_count: 0 }
  })

  return {
    start: async () => {
      if (started) {
        return
      }

      started = true

      try {
        await ensureService().start()
      } catch (error) {
        started = false
        log(`[dual-end] failed to start: ${error instanceof Error ? error.message : String(error)}`)
      }
    },
    stop: async () => {
      started = false
      await service?.stopAndRelease()
    }
  }
}

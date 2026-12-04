import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { registerDualEndSwitchIpc } from './dual-end-switch-ipc'

type Handler = (event: unknown, payload: unknown) => Promise<unknown>

function jsonResponse(status: number, body: unknown): {
  body: null
  ok: boolean
  status: number
  text: () => Promise<string>
} {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body))
  } as never
}

interface FakeHub {
  heldByOther: boolean
  chatStatus: number
  lease: { lease_id: string; version: number } | null
  chatCalls: { body: Record<string, unknown>; url: string }[]
}

/** 最小 Hub 替身：/api/lease 租约 + /api/chat 发送。 */
function fakeHubFetch(fake: FakeHub): typeof fetch {
  return (async (url: string, init?: { method?: string; body?: string }) => {
    const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {}

    if (url.includes('/api/chat')) {
      fake.chatCalls.push({ body, url })

      if (fake.chatStatus !== 200) {
        return jsonResponse(fake.chatStatus, { detail: 'channel not allowed' })
      }

      return jsonResponse(200, {
        thread_id: 'main',
        reply: 'pong',
        user_msg_id: body.client_msg_id,
        reply_msg_id: 'hub-reply-1',
        forwarded: true,
        created_at: 1700,
        status: 'done'
      })
    }

    if (url.includes('/api/lease/acquire')) {
      if (fake.heldByOther) {
        return jsonResponse(409, {
          detail: { error: 'lease_held', holder_identity_id: 'desktop:device-b', device_id: 'device-b', expires_at: 1800, version: 1 }
        })
      }

      fake.lease = { lease_id: 'lease-1', version: 1 }

      return jsonResponse(200, {
        thread_id: 'main',
        held: true,
        holder_identity_id: 'desktop:device-a',
        device_id: 'device-a',
        lease_id: 'lease-1',
        version: 1,
        expires_at: 1800,
        held_by_me: true,
        handover_requested_by: null
      })
    }

    if (url.includes('/api/lease/renew')) {
      if (!fake.lease) {
        return jsonResponse(404, { detail: { error: 'lease_not_found' } })
      }

      fake.lease.version += 1

      return jsonResponse(200, {
        thread_id: 'main',
        held: true,
        holder_identity_id: 'desktop:device-a',
        device_id: 'device-a',
        lease_id: fake.lease.lease_id,
        version: fake.lease.version,
        expires_at: 1800,
        held_by_me: true,
        handover_requested_by: null
      })
    }

    if (url.includes('/api/lease/release') || url.includes('/api/lease/handover')) {
      fake.lease = null

      return jsonResponse(200, { thread_id: 'main', released: true, handed_over: true })
    }

    if (url.includes('/api/lease/request-handover')) {
      return jsonResponse(200, {
        thread_id: 'main',
        held: true,
        holder_identity_id: 'desktop:device-b',
        device_id: 'device-b',
        lease_id: 'lease-other',
        version: 1,
        expires_at: 1800,
        held_by_me: false,
        handover_requested_by: 'desktop:device-a'
      })
    }

    if (url.includes('/api/lease/status')) {
      if (fake.heldByOther) {
        return jsonResponse(200, {
          thread_id: 'main',
          held: true,
          holder_identity_id: 'desktop:device-b',
          device_id: 'device-b',
          lease_id: 'lease-other',
          version: 1,
          expires_at: 1800,
          held_by_me: false,
          handover_requested_by: null
        })
      }

      if (!fake.lease) {
        return jsonResponse(200, { thread_id: 'main', held: false, version: 0, held_by_me: false })
      }

      return jsonResponse(200, {
        thread_id: 'main',
        held: true,
        holder_identity_id: 'desktop:device-a',
        device_id: 'device-a',
        lease_id: fake.lease.lease_id,
        version: fake.lease.version,
        expires_at: 1800,
        held_by_me: true,
        handover_requested_by: null
      })
    }

    return jsonResponse(404, { detail: { error: 'unknown' } })
  }) as unknown as typeof fetch
}

function setup(fake: FakeHub, options: { configured?: boolean; defaultMode?: 'local' | 'cloud' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dual-end-ipc-'))
  const handlers = new Map<string, Handler>()
  const broadcasts: unknown[] = []

  if (options.configured !== false) {
    fs.writeFileSync(path.join(dir, 'hub-config.json'), JSON.stringify({ baseUrl: 'https://hub.example.com' }))
    // 与 hub-config-token-store.ts 同款文件格式：{ [baseUrl]: {encoding, value} }，
    // safeStorage 替身用 'enc:' 前缀编解码（明文绝不落盘）。
    fs.writeFileSync(
      path.join(dir, 'hub-config-token.json'),
      JSON.stringify({ 'https://hub.example.com': { encoding: 'safeStorage', value: Buffer.from('enc:tok-desktop-secret', 'utf8').toString('base64') } })
    )
  }

  if (options.defaultMode) {
    fs.writeFileSync(
      path.join(dir, 'hub-config-cache.json'),
      JSON.stringify({ config: { 'runtime.default_mode': options.defaultMode }, versions: {}, updated_at: {}, since: 0, lastHistoryId: 0, fetchedAt: 1 })
    )
  }

  const safeStorage = {
    encryptString: (plaintext: Buffer) => Buffer.from(`enc:${plaintext.toString('utf8')}`, 'utf8'),
    decryptString: (encrypted: Buffer) => {
      const raw = encrypted.toString('utf8')

      return raw.startsWith('enc:') ? raw.slice('enc:'.length) : ''
    },
    isEncryptionAvailable: () => true
  }

  const handle = registerDualEndSwitchIpc({
    ipcMain: { handle: (channel, listener) => handlers.set(channel, listener as Handler) },
    broadcast: status => broadcasts.push(status),
    userDataDir: dir,
    safeStorage,
    fetchFn: fakeHubFetch(fake)
  })

  return {
    call: async (channel: string, payload?: unknown) => {
      const handler = handlers.get(channel)

      if (!handler) {
        throw new Error(`no handler for ${channel}`)
      }

      return handler({}, payload)
    },
    dir,
    handlers,
    broadcasts,
    handle
  }
}

describe('registerDualEndSwitchIpc', () => {
  it('reports unconfigured before any Hub connection is set', async () => {
    const fake: FakeHub = { heldByOther: false, chatStatus: 200, lease: null, chatCalls: [] }
    const { call } = setup(fake, { configured: false })

    await expect(call('hermes:dual-end:get-status')).rejects.toThrow(/not configured/)
  })

  it('starts local without a synced default_mode and never leaks the token in status', async () => {
    const fake: FakeHub = { heldByOther: false, chatStatus: 200, lease: null, chatCalls: [] }
    const { call, handle } = setup(fake)

    await handle.start()

    const status = (await call('hermes:dual-end:get-status')) as Record<string, unknown>

    expect(status.mode).toBe('local')
    expect(status.held_by_me).toBe(false)
    expect(JSON.stringify(status)).not.toContain('tok-')

    await handle.stop()
  })

  it('follows a synced runtime.default_mode of cloud on start (decision 5)', async () => {
    const fake: FakeHub = { heldByOther: false, chatStatus: 200, lease: null, chatCalls: [] }
    const { call, handle } = setup(fake, { defaultMode: 'cloud' })

    await handle.start()

    const status = (await call('hermes:dual-end:get-status')) as Record<string, unknown>

    expect(status.mode).toBe('cloud')
    expect(status.held_by_me).toBe(true)

    await handle.stop()
  })

  it('switch-to-cloud acquires the lease and broadcasts the change', async () => {
    const fake: FakeHub = { heldByOther: false, chatStatus: 200, lease: null, chatCalls: [] }
    const { call, broadcasts } = setup(fake)

    const status = (await call('hermes:dual-end:switch-to-cloud')) as Record<string, unknown>

    expect(status.held_by_me).toBe(true)
    expect(status.read_only).toBe(false)
    expect(broadcasts.length).toBeGreaterThan(0)
    expect((broadcasts[broadcasts.length - 1] as Record<string, unknown>).held_by_me).toBe(true)
  })

  it('send-chat routes project threads to local without touching the Hub', async () => {
    const fake: FakeHub = { heldByOther: false, chatStatus: 200, lease: null, chatCalls: [] }
    const { call } = setup(fake)

    const result = (await call('hermes:dual-end:send-chat', {
      task_id: 'task-proj',
      thread_id: 'project-alpha',
      content: 'hi'
    })) as Record<string, unknown>

    expect(result.target).toBe('local')
    expect(result.handled).toBe(false)
    expect(fake.chatCalls).toHaveLength(0)
  })

  it('send-chat posts to Hub /chat with client_msg_id = task_id when holding the lease', async () => {
    const fake: FakeHub = { heldByOther: false, chatStatus: 200, lease: null, chatCalls: [] }
    const { call } = setup(fake)

    await call('hermes:dual-end:switch-to-cloud')

    const result = (await call('hermes:dual-end:send-chat', {
      task_id: 'task-1',
      thread_id: 'main',
      content: 'ping'
    })) as Record<string, unknown>

    expect(result.target).toBe('cloud')
    expect(result.handled).toBe(true)
    expect(fake.chatCalls).toHaveLength(1)
    expect(fake.chatCalls[0].body.client_msg_id).toBe('task-1')
    expect((result.result as Record<string, unknown>).reply).toBe('pong')
  })

  it('send-chat queues while read-only and replays after taking the lease', async () => {
    const fake: FakeHub = { heldByOther: true, chatStatus: 200, lease: null, chatCalls: [] }
    const { call, dir } = setup(fake)

    const readOnly = (await call('hermes:dual-end:switch-to-cloud')) as Record<string, unknown>

    expect(readOnly.read_only).toBe(true)

    const queued = (await call('hermes:dual-end:send-chat', {
      task_id: 'task-q1',
      thread_id: 'main',
      content: 'queued while read-only'
    })) as Record<string, unknown>

    expect(queued.target).toBe('queue')
    expect(queued.queued).toBe(true)
    expect(fake.chatCalls).toHaveLength(0)

    const listed = (await call('hermes:dual-end:get-queue')) as Array<Record<string, unknown>>

    expect(listed.map(item => item.task_id)).toEqual(['task-q1'])
    expect(fs.existsSync(path.join(dir, 'dual-end-queue.json'))).toBe(true)

    // 另一端释放后本端取到租约，重放队列。
    fake.heldByOther = false
    await call('hermes:dual-end:switch-to-cloud')

    const replay = (await call('hermes:dual-end:replay-queue')) as Record<string, unknown>

    expect(replay.replayed).toEqual(['task-q1'])
    expect(replay.blocked).toBeNull()
    expect(fake.chatCalls).toHaveLength(1)
    expect(fake.chatCalls[0].body.client_msg_id).toBe('task-q1')
  })

  it('replay stops on Hub 403 and keeps the entry (no silent drop)', async () => {
    const fake: FakeHub = { heldByOther: false, chatStatus: 403, lease: null, chatCalls: [] }
    const { call } = setup(fake)

    await call('hermes:dual-end:switch-to-cloud')
    await call('hermes:dual-end:enqueue', { task_id: 'task-403', thread_id: 'main', payload: { content: 'x' } })

    const replay = (await call('hermes:dual-end:replay-queue')) as Record<string, unknown>

    expect((replay.blocked as Record<string, unknown>).reason).toBe('forbidden')
    expect(replay.remaining).toBe(1)

    const listed = (await call('hermes:dual-end:get-queue')) as Array<Record<string, unknown>>

    expect(listed.map(item => item.task_id)).toEqual(['task-403'])
  })

  it('request-handover records the outgoing request', async () => {
    const fake: FakeHub = { heldByOther: true, chatStatus: 200, lease: null, chatCalls: [] }
    const { call } = setup(fake)

    await call('hermes:dual-end:switch-to-cloud')

    const status = (await call('hermes:dual-end:request-handover')) as Record<string, unknown>

    expect(status.outgoing_handover_request).toBe(true)
    expect(status.handover_requested_by).toBe('desktop:device-a')
  })

  it('set-device-name keeps the device id stable and stores the display name', async () => {
    const fake: FakeHub = { heldByOther: false, chatStatus: 200, lease: null, chatCalls: [] }
    const { call, dir } = setup(fake)

    const first = (await call('hermes:dual-end:set-device-name', { device_name: 'Johnson 的台式机' })) as Record<string, unknown>
    const second = (await call('hermes:dual-end:set-device-name', { device_name: 'Johnson 的笔记本' })) as Record<string, unknown>

    expect(first.device_id).toBe(second.device_id)
    expect(second.device_name).toBe('Johnson 的笔记本')
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'dual-end-device.json'), 'utf8')).device_id).toBe(first.device_id)
  })
})

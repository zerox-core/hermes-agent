import { describe, expect, it } from 'vitest'

import { DualEndQueue } from './dual-end-queue'
import {
  DualEndLeaseClient,
  DualEndSwitchService,
  resolveDeviceId,
  type DualEndStatus
} from './dual-end-switch'

/**
 * 内存版 Hub /api/lease：与 hub/lease.py 同语义（60 秒租约、版本递增、
 * 他人持有 409、非持有者 403、过期后可重取），只够状态机测试用。
 */
interface FakeLease {
  holder: string
  lease_id: string
  version: number
  expires_at: number
  handover_requested_by: string | null
}

function fakeFetch() {
  let now = 1_700_000_000
  let leases = new Map<string, FakeLease>()
  let counter = 0
  const calls: string[] = []

  const json = (status: number, body: unknown) => ({
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body)
  })

  const fetchFn = (async (url: string, init?: { method?: string; body?: string }) => {
    calls.push(url)
    const path = url.replace(/^https?:\/\/[^/]+/, '')
    const body = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {}
    const threadId = typeof body.thread_id === 'string' ? body.thread_id : 'main'

    if (path.startsWith('/api/lease/status')) {
      const thread = new URL(url).searchParams.get('thread_id') ?? 'main'
      const row = leases.get(thread)

      if (!row || row.expires_at <= now) {
        return json(200, { thread_id: thread, held: false, version: 0, held_by_me: false })
      }

      return json(200, {
        thread_id: thread,
        held: true,
        holder_identity_id: `desktop:${row.holder}`,
        device_id: row.holder,
        lease_id: row.lease_id,
        version: row.version,
        expires_at: row.expires_at,
        held_by_me: row.holder === 'device-a',
        handover_requested_by: row.handover_requested_by
      })
    }

    if (path === '/api/lease/acquire') {
      const row = leases.get(threadId)

      if (row && row.expires_at > now && row.holder !== 'device-a') {
        return json(409, {
          detail: { error: 'lease_held', holder_identity_id: `desktop:${row.holder}`, device_id: row.holder, expires_at: row.expires_at, version: row.version }
        })
      }

      if (row && row.expires_at > now && row.holder === 'device-a') {
        return json(200, {
          thread_id: threadId,
          held: true,
          holder_identity_id: 'desktop:device-a',
          device_id: 'device-a',
          lease_id: row.lease_id,
          version: row.version,
          expires_at: row.expires_at,
          held_by_me: true,
          handover_requested_by: row.handover_requested_by
        })
      }

      counter += 1
      const next: FakeLease = {
        holder: 'device-a',
        lease_id: `lease-${counter}`,
        version: 1,
        expires_at: now + 60,
        handover_requested_by: null
      }

      leases.set(threadId, next)

      return json(200, {
        thread_id: threadId,
        held: true,
        holder_identity_id: 'desktop:device-a',
        device_id: 'device-a',
        lease_id: next.lease_id,
        version: 1,
        expires_at: next.expires_at,
        held_by_me: true,
        handover_requested_by: null
      })
    }

    if (path === '/api/lease/renew') {
      const row = leases.get(threadId)

      if (!row) {
        return json(404, { detail: { error: 'lease_not_found' } })
      }

      if (row.holder !== 'device-a' || row.lease_id !== body.lease_id) {
        return json(403, { detail: { error: 'not_lease_holder' } })
      }

      if (row.expires_at <= now) {
        return json(409, { detail: { error: 'lease_expired', version: row.version, expires_at: row.expires_at } })
      }

      row.version += 1
      row.expires_at = now + 60

      return json(200, {
        thread_id: threadId,
        held: true,
        holder_identity_id: 'desktop:device-a',
        device_id: 'device-a',
        lease_id: row.lease_id,
        version: row.version,
        expires_at: row.expires_at,
        held_by_me: true,
        handover_requested_by: row.handover_requested_by
      })
    }

    if (path === '/api/lease/release' || path === '/api/lease/handover') {
      const row = leases.get(threadId)

      if (!row) {
        return json(404, { detail: { error: 'lease_not_found' } })
      }

      if (row.holder !== 'device-a' || row.lease_id !== body.lease_id) {
        return json(403, { detail: { error: 'not_lease_holder' } })
      }

      leases.delete(threadId)

      return json(200, { thread_id: threadId, released: true, handed_over: path.endsWith('handover') })
    }

    if (path === '/api/lease/request-handover') {
      const row = leases.get(threadId)

      if (!row || row.expires_at <= now) {
        return json(404, { detail: { error: 'lease_not_found' } })
      }

      if (body.clear === true) {
        if (row.holder !== 'device-a') {
          return json(403, { detail: { error: 'not_lease_holder' } })
        }

        row.handover_requested_by = null
      } else {
        row.handover_requested_by = 'desktop:device-b'
      }

      return json(200, {
        thread_id: threadId,
        held: true,
        holder_identity_id: `desktop:${row.holder}`,
        device_id: row.holder,
        lease_id: row.lease_id,
        version: row.version,
        expires_at: row.expires_at,
        held_by_me: row.holder === 'device-a',
        handover_requested_by: row.handover_requested_by
      })
    }

    return json(404, { detail: { error: 'unknown' } })
  }) as unknown as typeof fetch

  return {
    fetchFn,
    calls,
    /** 让另一端（device-b）直接持有租约，模拟“会话正由另一端持有”。 */
    seizeByOther: () => {
      counter += 1
      leases.set('main', { holder: 'device-b', lease_id: `lease-${counter}`, version: 1, expires_at: now + 60, handover_requested_by: null })
    },
    expireAll: () => {
      now += 120
    },
    reset: () => {
      leases = new Map()
    }
  }
}

function setup(options: { defaultMode?: 'local' | 'cloud'; offline?: boolean } = {}) {
  const fake = fakeFetch()
  const states: DualEndStatus[] = []
  const timers: Array<() => void> = []

  const fetchFn = (options.offline
    ? (async () => {
        throw new TypeError('fetch failed')
      }) as unknown as typeof fetch
    : fake.fetchFn) as typeof fetch

  const client = new DualEndLeaseClient({ baseUrl: 'https://hub.example.com', getToken: () => 'tok-x', fetchFn })
  const queue = new DualEndQueue({ readText: () => '[]', writeText: () => undefined })

  const service = new DualEndSwitchService({
    client,
    deviceId: 'device-a',
    queue,
    getDefaultMode: () => options.defaultMode ?? null,
    onStateChange: status => states.push(status),
    setIntervalFn: fn => {
      timers.push(fn)

      return timers.length - 1
    },
    clearIntervalFn: () => undefined
  })

  return { fake, service, states, timers, queue }
}

describe('resolveDeviceId', () => {
  it('generates a stable UUID once and reuses it', () => {
    let text: string | null = null
    const io = {
      readText: () => text,
      writeText: (next: string) => {
        text = next
      }
    }

    const first = resolveDeviceId(io)
    const second = resolveDeviceId(io)

    expect(first.device_id).toBe(second.device_id)
    expect(first.device_id).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('keeps the device id when a display name is configured', () => {
    let text: string | null = null
    const io = {
      readText: () => text,
      writeText: (next: string) => {
        text = next
      }
    }

    const first = resolveDeviceId(io)
    const renamed = resolveDeviceId(io, 'Johnson 的台式机')

    expect(renamed.device_id).toBe(first.device_id)
    expect(renamed.device_name).toBe('Johnson 的台式机')
  })
})

describe('DualEndSwitchService', () => {
  it('starts local when no default_mode was ever synced (decision 5)', async () => {
    const { service } = setup()

    const status = await service.start()

    expect(status.mode).toBe('local')
    expect(status.held_by_me).toBe(false)
    expect(status.read_only).toBe(false)
  })

  it('starts cloud and acquires the lease when default_mode is cloud', async () => {
    const { service } = setup({ defaultMode: 'cloud' })

    const status = await service.start()

    expect(status.mode).toBe('cloud')
    expect(status.held_by_me).toBe(true)
    expect(status.lease?.version).toBe(1)
    expect(status.read_only).toBe(false)
  })

  it('switching to cloud held by another end enters read-only, not an error', async () => {
    const { fake, service } = setup()

    fake.seizeByOther()

    const status = await service.switchToCloud()

    expect(status.mode).toBe('cloud')
    expect(status.held_by_me).toBe(false)
    expect(status.read_only).toBe(true)
    expect(status.holder_device_id).toBe('device-b')
    expect(status.last_error).toBeNull()
  })

  it('heartbeat renew bumps the lease version', async () => {
    const { service } = setup({ defaultMode: 'cloud' })

    await service.start()

    const afterTick = await service.tick()

    expect(afterTick.lease?.version).toBe(2)
    expect(afterTick.held_by_me).toBe(true)
  })

  it('expired lease is re-acquired on the next tick', async () => {
    const { fake, service } = setup({ defaultMode: 'cloud' })

    await service.start()
    fake.expireAll()

    const status = await service.tick()

    expect(status.held_by_me).toBe(true)
    expect(status.lease?.version).toBe(1)
  })

  it('switching to local releases the lease and clears read-only', async () => {
    const { service } = setup({ defaultMode: 'cloud' })

    await service.start()

    const status = await service.switchToLocal()

    expect(status.mode).toBe('local')
    expect(status.held_by_me).toBe(false)
    expect(status.read_only).toBe(false)

    // 租约已释放：重新切到云端能直接取到租约。
    const retaken = await service.switchToCloud()

    expect(retaken.held_by_me).toBe(true)
  })

  it('request-handover marks the request; the holder sees it on status', async () => {
    const { fake, service } = setup()

    fake.seizeByOther()
    await service.switchToCloud()

    const status = await service.requestHandover()

    expect(status.outgoing_handover_request).toBe(true)
    expect(status.handover_requested_by).toBe('desktop:device-b')
  })

  it('accept-handover releases the lease and enters read-only cloud', async () => {
    const { service } = setup({ defaultMode: 'cloud' })

    await service.start()

    const status = await service.acceptHandover('device-b')

    expect(status.mode).toBe('cloud')
    expect(status.held_by_me).toBe(false)
    expect(status.read_only).toBe(true)
  })

  it('offline start keeps the previous mode and reports read-only for cloud', async () => {
    const { service } = setup({ defaultMode: 'cloud', offline: true })

    const status = await service.start()

    expect(status.online).toBe(false)
    expect(status.mode).toBe('cloud')
    expect(status.read_only).toBe(true)
    expect(status.held_by_me).toBe(false)
  })

  it('pauseInFlight enqueues the in-flight task by task_id (dedup)', async () => {
    const { service, queue } = setup({ defaultMode: 'cloud' })

    await service.start()

    service.pauseInFlight({ task_id: 'task-1', thread_id: 'main', kind: 'chat', payload: { content: 'hi' }, base_revision: 1 })
    service.pauseInFlight({ task_id: 'task-1', thread_id: 'main', kind: 'chat', payload: { content: 'hi' }, base_revision: 1 })

    expect(queue.size).toBe(1)
    expect(service.getStatus().in_flight_paused).toBe(true)
  })

  it('emits state changes to the subscriber', async () => {
    const { service, states } = setup()

    await service.start()
    await service.switchToCloud()

    expect(states.length).toBeGreaterThan(0)
    expect(states[states.length - 1].held_by_me).toBe(true)
  })
})

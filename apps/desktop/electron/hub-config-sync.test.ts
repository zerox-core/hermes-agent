import { describe, expect, it, vi } from 'vitest'

import {
  applyHubChangesToCache,
  cacheFromEffective,
  emptyHubConfigCache,
  HubConfigAuthError,
  HubConfigClient,
  HubConfigConflictError,
  HubConfigSyncService,
  HubConfigValidationError,
  parseHubSseBuffer,
  readHubConfigCache,
  validateHubConfigValue,
  writeHubConfigCache
} from './hub-config-sync'

// ---------------------------------------------------------------------------
// 假 fetch
// ---------------------------------------------------------------------------

type FetchCall = { init?: Record<string, unknown>; url: string }

function jsonResponse(status: number, body: unknown): {
  body: null
  ok: boolean
  status: number
  text: () => Promise<string>
} {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    body: null
  }
}

function sseResponse(chunks: string[]): {
  body: { getReader: () => { cancel: () => Promise<void>; read: () => Promise<{ done: boolean; value?: Uint8Array }> } }
  ok: boolean
  status: number
  text: () => Promise<string>
} {
  const encoder = new TextEncoder()
  const encoded = chunks.map(chunk => encoder.encode(chunk))
  let index = 0

  return {
    ok: true,
    status: 200,
    text: async () => '',
    body: {
      getReader: () => ({
        read: async () => {
          if (index < encoded.length) {
            return { done: false, value: encoded[index++] }
          }

          return { done: true }
        },
        cancel: async () => undefined
      })
    }
  }
}

function mockFetch(
  handler: (url: string, init: Record<string, unknown> | undefined) => unknown
): { calls: FetchCall[]; fn: (url: string, init?: Record<string, unknown>) => Promise<never> } {
  const calls: FetchCall[] = []

  const fn = (async (url: string, init?: Record<string, unknown>) => {
    calls.push({ url, init })

    return handler(url, init) as never
  }) as (url: string, init?: Record<string, unknown>) => Promise<never>

  return { calls, fn: fn as never }
}

const EFFECTIVE = {
  account: 'owner',
  channel: 'desktop',
  config: { 'model.name': 'hermes-large', 'generation.temperature': 0.7 },
  versions: { 'model.name': 2, 'generation.temperature': 1 },
  updated_at: { 'model.name': 1700, 'generation.temperature': 1600 }
}

function memoryCacheIo(initial = ''): { io: { readText: () => string | null; writeText: (text: string) => void }; text: () => string } {
  let stored = initial

  return {
    io: {
      readText: () => (stored ? stored : null),
      writeText: text => {
        stored = text
      }
    },
    text: () => stored
  }
}

// ---------------------------------------------------------------------------
// 字段校验
// ---------------------------------------------------------------------------

describe('validateHubConfigValue', () => {
  it('accepts the synced keys in their legal ranges', () => {
    expect(() => validateHubConfigValue('model.name', 'hermes-large')).not.toThrow()
    expect(() => validateHubConfigValue('generation.temperature', 0.7)).not.toThrow()
    expect(() => validateHubConfigValue('generation.max_tokens', 4096)).not.toThrow()
    expect(() => validateHubConfigValue('generation.top_p', 1)).not.toThrow()
    expect(() => validateHubConfigValue('runtime.default_mode', 'cloud')).not.toThrow()
    expect(() => validateHubConfigValue('tools.web_search.enabled', false)).not.toThrow()
    expect(() => validateHubConfigValue('skills.enabled', ['a', 'b'])).not.toThrow()
  })

  it('rejects out-of-range values and unknown keys before any request', () => {
    expect(() => validateHubConfigValue('generation.temperature', 5)).toThrow(HubConfigValidationError)
    expect(() => validateHubConfigValue('generation.top_p', 1.5)).toThrow(HubConfigValidationError)
    expect(() => validateHubConfigValue('generation.max_tokens', 0)).toThrow(HubConfigValidationError)
    expect(() => validateHubConfigValue('runtime.default_mode', 'middle')).toThrow(HubConfigValidationError)
    expect(() => validateHubConfigValue('model.name', '')).toThrow(HubConfigValidationError)
    expect(() => validateHubConfigValue('endpoint.base_url', 'ftp://x')).toThrow(HubConfigValidationError)
    expect(() => validateHubConfigValue('unknown.key', 'v')).toThrow(HubConfigValidationError)
    expect(() => validateHubConfigValue('skills.enabled', 'not-a-list')).toThrow(HubConfigValidationError)
  })
})

// ---------------------------------------------------------------------------
// SSE 解析
// ---------------------------------------------------------------------------

describe('parseHubSseBuffer', () => {
  it('parses config events and ignores comments / heartbeats', () => {
    const events = parseHubSseBuffer(
      ': connected\n\n: ping 123\n\nevent: config\ndata: {"key": "model.name", "version": 3, "scope": "global", "updated_at": 1800, "history_id": 42}\n\n'
    )

    expect(events).toEqual([
      { type: 'config', key: 'model.name', version: 3, scope: 'global', updated_at: 1800, history_id: 42 }
    ])
  })

  it('yields a close event and drops broken JSON instead of throwing', () => {
    const events = parseHubSseBuffer(
      'event: config\ndata: {broken\n\nevent: close\ndata: {"reason": "server-timeout"}\n\n'
    )

    expect(events).toEqual([{ type: 'close' }])
  })
})

// ---------------------------------------------------------------------------
// REST 客户端
// ---------------------------------------------------------------------------

describe('HubConfigClient', () => {
  it('sends the owner token and the desktop channel on every request', async () => {
    const { calls, fn } = mockFetch((url: string) => {
      expect(url).toContain('/api/config/effective?channel=desktop')

      return jsonResponse(200, EFFECTIVE)
    })

    const client = new HubConfigClient({ baseUrl: 'https://hub.example.com/', getToken: () => 'tok-desktop', fetchFn: fn as never })

    await expect(client.getEffective()).resolves.toEqual(EFFECTIVE)

    const headers = calls[0].init?.headers as Record<string, string>

    expect(headers.Authorization).toBe('Bearer tok-desktop')
  })

  it('throws HubConfigAuthError without a token and on 401', async () => {
    const noToken = new HubConfigClient({ baseUrl: 'https://hub.example.com', getToken: () => null })

    await expect(noToken.getEffective()).rejects.toBeInstanceOf(HubConfigAuthError)

    const { fn } = mockFetch(() => jsonResponse(401, 'missing bearer <redacted>'))
    const client = new HubConfigClient({ baseUrl: 'https://hub.example.com', getToken: () => 'bad', fetchFn: fn as never })

    await expect(client.getEffective()).rejects.toBeInstanceOf(HubConfigAuthError)
  })

  it('turns a 409 into a HubConfigConflictError carrying the server value', async () => {
    const { fn } = mockFetch(() =>
      jsonResponse(409, {
        detail: {
          error: 'version_conflict',
          key: 'model.name',
          server_value: 'hermes-xlarge',
          server_version: 2,
          updated_at: 1700,
          updated_by: 'web:zhuxice'
        }
      })
    )

    const client = new HubConfigClient({ baseUrl: 'https://hub.example.com', getToken: () => 'tok-desktop', fetchFn: fn as never })

    await expect(client.putGlobal('model.name', 'stale-write', 1)).rejects.toMatchObject({
      detail: { server_value: 'hermes-xlarge', server_version: 2, updated_by: 'web:zhuxice' }
    })
  })

  it('refuses a memory override client-side (global-only)', async () => {
    const { calls, fn } = mockFetch(() => jsonResponse(200, {}))
    const client = new HubConfigClient({ baseUrl: 'https://hub.example.com', getToken: () => 'tok-desktop', fetchFn: fn as never })

    await expect(client.putOverride('memory.enabled', false)).rejects.toBeInstanceOf(HubConfigValidationError)
    expect(calls).toHaveLength(0)
  })

  it('streams SSE config events and stops at close', async () => {
    const { fn } = mockFetch(() =>
      sseResponse([
        ': connected\n\n',
        'event: config\ndata: {"key": "model.name", "version": 3, "scope": "global", "updated_at": 1800, "history_id": 42}\n\n',
        'event: close\ndata: {"reason": "server-timeout"}\n\n'
      ])
    )

    const client = new HubConfigClient({ baseUrl: 'https://hub.example.com', getToken: () => 'tok-desktop', fetchFn: fn as never })
    const seen: unknown[] = []

    for await (const event of client.streamEvents(41)) {
      seen.push(event)
    }

    expect(seen).toEqual([
      { type: 'config', key: 'model.name', version: 3, scope: 'global', updated_at: 1800, history_id: 42 },
      { type: 'close' }
    ])
  })
})

// ---------------------------------------------------------------------------
// 缓存
// ---------------------------------------------------------------------------

describe('hub config cache', () => {
  it('never persists secret.* keys', () => {
    const cache = cacheFromEffective({
      ...EFFECTIVE,
      config: { ...EFFECTIVE.config, 'secret.openai.api_key': 'sk-plaintext' }
    })

    expect(cache.config['secret.openai.api_key']).toBeUndefined()
    expect(cache.since).toBe(1700)
  })

  it('merges /changes, advances the since watermark and records scope', () => {
    const { cache, changedKeys } = applyHubChangesToCache(emptyHubConfigCache(), [
      { key: 'model.name', scope: 'global', updated_at: 1800, value: 'hermes-xlarge', version: 3 }
    ], 42)

    expect(changedKeys).toEqual(['model.name'])
    expect(cache.since).toBe(1800)
    expect(cache.scopes['model.name']).toBe('global')
    expect(cache.lastHistoryId).toBe(42)
  })

  it('reads a corrupt cache as empty instead of throwing', () => {
    const { io } = memoryCacheIo('{not json')

    expect(readHubConfigCache(io)).toEqual(emptyHubConfigCache())
  })

  it('round-trips through write/read without secrets', () => {
    const { io, text } = memoryCacheIo()
    const cache = cacheFromEffective(EFFECTIVE)

    writeHubConfigCache(io, cache)

    expect(text()).not.toContain('sk-')
    expect(readHubConfigCache(io)).toEqual({ ...cache, fetchedAt: cache.fetchedAt })
  })
})

// ---------------------------------------------------------------------------
// 服务：拉取 / 写 / 409 / SSE 补齐
// ---------------------------------------------------------------------------

function serviceWithFetch(
  handler: (url: string, init: Record<string, unknown> | undefined) => unknown,
  onChange: (keys: string[]) => void = () => undefined
): { calls: FetchCall[]; service: HubConfigSyncService } {
  const { calls, fn } = mockFetch(handler)
  const { io } = memoryCacheIo()
  const client = new HubConfigClient({ baseUrl: 'https://hub.example.com', getToken: () => 'tok-desktop', fetchFn: fn as never })

  const service = new HubConfigSyncService({
    client,
    cacheIo: io,
    onChange: keys => onChange(keys),
    sleep: async () => undefined
  })

  return { calls, service }
}

describe('HubConfigSyncService', () => {
  it('pullEffective populates the cache and reports changed keys', async () => {
    const seen: string[][] = []
    const { service } = serviceWithFetch(() => jsonResponse(200, EFFECTIVE), keys => seen.push(keys))

    await service.pullEffective()

    expect(service.getCache().config['model.name']).toBe('hermes-large')
    expect(service.getCache().since).toBe(1700)
    expect(seen[0]).toContain('model.name')
  })

  it('putValue sends the scope-matching base version and updates the cache', async () => {
    const { calls, service } = serviceWithFetch((url: string) => {
      if (url.includes('/changes')) {
        return jsonResponse(200, { changes: [], server_now: 1800 })
      }

      if (url.includes('/global')) {
        return jsonResponse(200, { key: 'model.name', scope: 'global', updated_by: 'desktop:zhuxice', value: 'hermes-xlarge', version: 3 })
      }

      return jsonResponse(200, EFFECTIVE)
    })

    await service.pullEffective()
    // Simulate a scope learned from /changes: the effective model row is global.
    service.getCache().scopes['model.name'] = 'global'

    const result = await service.putValue('model.name', 'hermes-xlarge', 'global')

    expect(result.version).toBe(3)
    expect(service.getCache().versions['model.name']).toBe(3)

    const put = calls.find(call => call.url.includes('/global') && call.init?.method === 'PUT')
    const body = JSON.parse(String(put?.init?.body))

    expect(body.base_version).toBe(2)
  })

  it('surfaces a 409 from putValue instead of overwriting the cache', async () => {
    const { service } = serviceWithFetch((url: string) => {
      if (url.includes('/changes')) {
        return jsonResponse(200, { changes: [], server_now: 1800 })
      }

      if (url.includes('/global')) {
        return jsonResponse(409, {
          detail: { error: 'version_conflict', key: 'model.name', server_value: 'hermes-xlarge', server_version: 2, updated_at: 1700, updated_by: 'web:zhuxice' }
        })
      }

      return jsonResponse(200, EFFECTIVE)
    })

    await service.pullEffective()

    await expect(service.putValue('model.name', 'stale-write', 'global')).rejects.toBeInstanceOf(HubConfigConflictError)
    expect(service.getCache().config['model.name']).toBe('hermes-large')
  })

  it('start() pulls on launch, follows one SSE event with an incremental catch-up, and stops cleanly', async () => {
    const seen: string[][] = []

    const { service } = serviceWithFetch((url: string) => {
      if (url.includes('/stream')) {
        return sseResponse([
          'event: config\ndata: {"key": "model.name", "version": 3, "scope": "global", "updated_at": 1800, "history_id": 7}\n\n',
          'event: close\ndata: {"reason": "server-timeout"}\n\n'
        ])
      }

      if (url.includes('/changes')) {
        return jsonResponse(200, {
          changes: [{ key: 'model.name', scope: 'global', updated_at: 1800, value: 'hermes-xlarge', version: 3 }],
          server_now: 1800
        })
      }

      return jsonResponse(200, EFFECTIVE)
    }, keys => seen.push(keys))

    const started = service.start()

    await vi.waitFor(() => expect(seen.flat()).toContain('model.name'), { timeout: 5000 })

    service.stop()
    await Promise.race([started, new Promise(resolve => setTimeout(resolve, 5000))])

    expect(service.getCache().config['model.name']).toBe('hermes-xlarge')
    expect(service.getCache().lastHistoryId).toBe(7)
  })
})

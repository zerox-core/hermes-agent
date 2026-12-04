import { describe, expect, it, vi } from 'vitest'

import {
  HubMemoryAuthError,
  HubMemoryClient,
  HubMemorySyncService,
  HubMemoryValidationError,
  emptyHubMemoryCache,
  formatMemorySource,
  formatMemoryTimestamp,
  parseHubMemoryEntry,
  parseHubMemoryList,
  readHubMemoryCache,
  validateHubMemoryInput,
  writeHubMemoryCache
} from './hub-memory-sync'

// ---------------------------------------------------------------------------
// 假 fetch（与 hub-config-sync.test.ts 同款）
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

const ENTRY_JSON = {
  id: 7,
  account: 'owner',
  identity_id: 'android:zhuxice',
  person_id: 'zhuxice',
  channel: 'android',
  thread_id: 'project-x',
  kind: 'idea',
  title: '番茄钟',
  content: '做一个 25 分钟专注的番茄钟',
  source: 'chat',
  source_ref: '',
  client_id: 'mem-1',
  status: 'active',
  created_at: 1790000000,
  updated_at: 1790000000
}

function memoryCacheIo(store: { text: string | null }): {
  readText: () => string | null
  writeText: (text: string) => void
} {
  return {
    readText: () => store.text,
    writeText: text => {
      store.text = text
    }
  }
}

describe('parseHubMemoryEntry / parseHubMemoryList', () => {
  it('maps snake_case Hub fields to camelCase', () => {
    const entry = parseHubMemoryEntry(ENTRY_JSON)

    expect(entry.id).toBe(7)
    expect(entry.identityId).toBe('android:zhuxice')
    expect(entry.personId).toBe('zhuxice')
    expect(entry.channel).toBe('android')
    expect(entry.threadId).toBe('project-x')
    expect(entry.kind).toBe('idea')
    expect(entry.title).toBe('番茄钟')
    expect(entry.clientId).toBe('mem-1')
    expect(entry.createdAt).toBe(1790000000)
  })

  it('parses the entries array and tolerates a missing one', () => {
    expect(parseHubMemoryList({ entries: [ENTRY_JSON] })).toHaveLength(1)
    expect(parseHubMemoryList({ entries: [] })).toHaveLength(0)
    expect(parseHubMemoryList({})).toHaveLength(0)
  })

  it('rejects a non-object entry', () => {
    expect(() => parseHubMemoryEntry('nope')).toThrow(HubMemoryValidationError)
  })
})

describe('validateHubMemoryInput', () => {
  it('accepts a minimal idea write', () => {
    expect(() => validateHubMemoryInput({ content: '做一个番茄钟' })).not.toThrow()
  })

  it('rejects bad kind, empty content and over-long values', () => {
    expect(() => validateHubMemoryInput({ content: 'x', kind: 'bogus' })).toThrow(HubMemoryValidationError)
    expect(() => validateHubMemoryInput({ content: '   ' })).toThrow(HubMemoryValidationError)
    expect(() => validateHubMemoryInput({ content: 'x'.repeat(20001) })).toThrow(HubMemoryValidationError)
    expect(() => validateHubMemoryInput({ content: 'x', title: 't'.repeat(201) })).toThrow(HubMemoryValidationError)
  })
})

describe('formatMemorySource / formatMemoryTimestamp', () => {
  it('renders the source label as [Channel · YYYY-MM-DD HH:MM]', () => {
    const entry = parseHubMemoryEntry(ENTRY_JSON)
    const label = formatMemorySource(entry)

    expect(label.startsWith('[Android · 20')).toBe(true)
    expect(label).toMatch(/\[\w+ · \d{4}-\d{2}-\d{2} \d{2}:\d{2}\]/)
  })

  it('returns an empty timestamp for 0', () => {
    expect(formatMemoryTimestamp(0)).toBe('')
  })
})

describe('HubMemoryClient', () => {
  it('lists memories with limit + Bearer header', async () => {
    const { calls, fn } = mockFetch(() => jsonResponse(200, { entries: [ENTRY_JSON], person_id: 'zhuxice', cross_channel: true }))
    const client = new HubMemoryClient({ baseUrl: 'https://hub.example.test', getToken: () => 'tok-desktop', fetchFn: fn })
    const result = await client.listMemories(20, 'idea')

    expect(result.entries).toHaveLength(1)
    expect(result.entries[0].title).toBe('番茄钟')
    expect(result.personId).toBe('zhuxice')
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://hub.example.test/api/memory?limit=20&kind=idea')
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe('Bearer tok-desktop')
  })

  it('posts a memory and returns the parsed entry', async () => {
    const { calls, fn } = mockFetch(() => jsonResponse(200, { entry: ENTRY_JSON }))
    const client = new HubMemoryClient({ baseUrl: 'https://hub.example.test', getToken: () => 'tok-desktop', fetchFn: fn })
    const entry = await client.postMemory({ content: '做一个番茄钟', kind: 'idea', title: '番茄钟', threadId: 'main', clientId: 'mem-1' })

    expect(entry.id).toBe(7)
    expect(calls[0].url).toBe('https://hub.example.test/api/memory')
    expect(calls[0].init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0].init?.body)).client_id).toBe('mem-1')
  })

  it('throws HubMemoryAuthError on 401/403 and validation error on 400', async () => {
    const unauth = mockFetch(() => jsonResponse(403, { detail: 'owner only' }))
    const unauthClient = new HubMemoryClient({ baseUrl: 'https://hub.example.test', getToken: () => 'tok-desktop', fetchFn: unauth.fn })

    await expect(unauthClient.listMemories()).rejects.toThrow(HubMemoryAuthError)

    const bad = mockFetch(() => jsonResponse(400, { detail: 'content required' }))
    const badClient = new HubMemoryClient({ baseUrl: 'https://hub.example.test', getToken: () => 'tok-desktop', fetchFn: bad.fn })

    await expect(badClient.postMemory({ content: 'x' })).rejects.toThrow(HubMemoryValidationError)
  })

  it('throws HubMemoryAuthError without a token and never calls fetch', async () => {
    const { calls, fn } = mockFetch(() => jsonResponse(200, { entries: [] }))
    const client = new HubMemoryClient({ baseUrl: 'https://hub.example.test', getToken: () => null, fetchFn: fn })

    await expect(client.listMemories()).rejects.toThrow(HubMemoryAuthError)
    expect(calls).toHaveLength(0)
  })
})

describe('HubMemoryCache', () => {
  it('round-trips entries through the cache io', () => {
    const store: { text: string | null } = { text: null }
    const io = memoryCacheIo(store)
    const cache = { entries: [parseHubMemoryEntry(ENTRY_JSON)], fetchedAt: 123 }

    writeHubMemoryCache(io, cache)

    const restored = readHubMemoryCache(io)

    expect(restored.entries).toHaveLength(1)
    expect(restored.entries[0].title).toBe('番茄钟')
    expect(restored.fetchedAt).toBe(123)
  })

  it('returns an empty cache for missing or corrupt text', () => {
    expect(readHubMemoryCache(memoryCacheIo({ text: null }))).toEqual(emptyHubMemoryCache())
    expect(readHubMemoryCache(memoryCacheIo({ text: '{not json' }))).toEqual(emptyHubMemoryCache())
  })
})

describe('HubMemorySyncService', () => {
  it('pullList replaces the cache and notifies once', async () => {
    const { fn } = mockFetch(() => jsonResponse(200, { entries: [ENTRY_JSON], person_id: 'zhuxice', cross_channel: true }))
    const client = new HubMemoryClient({ baseUrl: 'https://hub.example.test', getToken: () => 'tok-desktop', fetchFn: fn })
    const store: { text: string | null } = { text: null }
    const onChange = vi.fn()
    const service = new HubMemorySyncService({ client, cacheIo: memoryCacheIo(store), onChange })

    const entries = await service.pullList()

    expect(entries).toHaveLength(1)
    expect(service.getCache().entries).toHaveLength(1)
    expect(service.getLastSyncAt()).toBeGreaterThan(0)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(store.text).toContain('番茄钟')
  })

  it('postMemory prepends the new entry to the cache', async () => {
    const { fn } = mockFetch(() => jsonResponse(200, { entry: ENTRY_JSON }))
    const client = new HubMemoryClient({ baseUrl: 'https://hub.example.test', getToken: () => 'tok-desktop', fetchFn: fn })
    const service = new HubMemorySyncService({ client, cacheIo: memoryCacheIo({ text: null }) })

    const entry = await service.postMemory({ content: '做一个番茄钟', title: '番茄钟' })

    expect(entry.id).toBe(7)
    expect(service.getCache().entries[0].id).toBe(7)
  })

  it('start() never throws when unbound: it records lastError instead', async () => {
    const { fn } = mockFetch(() => jsonResponse(200, { entries: [] }))
    const client = new HubMemoryClient({ baseUrl: 'https://hub.example.test', getToken: () => null, fetchFn: fn })
    const service = new HubMemorySyncService({ client, cacheIo: memoryCacheIo({ text: null }) })

    await expect(service.start()).resolves.toBeUndefined()
    expect(service.getLastError()).toMatch(/token/)
  })
})

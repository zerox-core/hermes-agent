import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import { registerHubConfigSyncIpc } from './hub-config-sync-ipc'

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
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    body: null
  }
}

const EFFECTIVE = {
  account: 'owner',
  channel: 'desktop',
  config: { 'model.name': 'hermes-large' },
  versions: { 'model.name': 2 },
  updated_at: { 'model.name': 1700 }
}

function setup(fetchImpl?: (url: string, init?: Record<string, unknown>) => unknown): {
  call: (channel: string, payload?: unknown) => Promise<unknown>
  dir: string
  fetchCalls: { init?: Record<string, unknown>; url: string }[]
  handlers: Map<string, Handler>
  broadcasts: unknown[]
} {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-config-ipc-'))
  const handlers = new Map<string, Handler>()
  const broadcasts: unknown[] = []
  const fetchCalls: { init?: Record<string, unknown>; url: string }[] = []

  const fetchFn = (async (url: string, init?: Record<string, unknown>) => {
    fetchCalls.push({ url, init })

    if (fetchImpl) {
      return fetchImpl(url, init) as never
    }

    if (url.includes('/api/config/stream')) {
      return {
        ok: true,
        status: 200,
        text: async () => '',
        body: {
          getReader: () => ({
            read: async () => ({ done: true }),
            cancel: async () => undefined
          })
        }
      } as never
    }

    if (url.includes('/changes')) {
      return jsonResponse(200, { changes: [], server_now: 1800 }) as never
    }

    if (url.includes('/global') && init?.method === 'PUT') {
      return jsonResponse(200, { key: 'model.name', scope: 'global', updated_by: 'desktop:zhuxice', value: 'hermes-xlarge', version: 3 }) as never
    }

    return jsonResponse(200, EFFECTIVE) as never
  }) as unknown as typeof fetch

  const safeStorage = {
    encryptString: (plaintext: Buffer) => Buffer.from(`enc:${plaintext.toString('utf8')}`, 'utf8'),
    decryptString: (encrypted: Buffer) => {
      const raw = encrypted.toString('utf8')

      return raw.startsWith('enc:') ? raw.slice('enc:'.length) : ''
    },
    isEncryptionAvailable: () => true
  }

  registerHubConfigSyncIpc({
    ipcMain: { handle: (channel, listener) => handlers.set(channel, listener as Handler) },
    broadcast: payload => broadcasts.push(payload),
    userDataDir: dir,
    safeStorage,
    fetchFn
  })

  return {
    call: async (channel, payload) => {
      const handler = handlers.get(channel)

      if (!handler) {
        throw new Error(`no handler for ${channel}`)
      }

      return handler({}, payload)
    },
    dir,
    fetchCalls,
    handlers,
    broadcasts
  }
}

describe('registerHubConfigSyncIpc', () => {
  it('reports unconfigured before any token is set, and never leaks the token in status', async () => {
    const { call } = setup()

    const status = (await call('hermes:hub-config:get-status')) as Record<string, unknown>

    expect(status.configured).toBe(false)
    expect(status.hasToken).toBe(false)
    expect(JSON.stringify(status)).not.toContain('tok-')
  })

  it('stores the token encrypted, then serves effective config', async () => {
    const { call, dir } = setup()

    const status = (await call('hermes:hub-config:set-connection', {
      baseUrl: 'https://hub.example.com/',
      token: 'tok-desktop-secret'
    })) as Record<string, unknown>

    expect(status.configured).toBe(true)
    expect(status.hasToken).toBe(true)
    expect(status.baseUrl).toBe('https://hub.example.com')

    const tokenFile = fs.readFileSync(path.join(dir, 'hub-config-token.json'), 'utf8')

    expect(tokenFile).not.toContain('tok-desktop-secret')

    const effective = (await call('hermes:hub-config:get-effective')) as Record<string, unknown>

    expect((effective.config as Record<string, unknown>)['model.name']).toBe('hermes-large')
  })

  it('rejects a non-http(s) Hub URL and a missing token', async () => {
    const { call } = setup()

    await expect(call('hermes:hub-config:set-connection', { baseUrl: 'ftp://hub.example.com', token: 'tok-x' })).rejects.toThrow(
      /http/
    )
    await expect(call('hermes:hub-config:set-connection', { baseUrl: 'https://hub.example.com', token: '' })).rejects.toThrow(
      /token is required/
    )
  })

  it('refuses set-connection when the OS keychain cannot encrypt', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-config-ipc-'))
    const handlers = new Map<string, Handler>()

    registerHubConfigSyncIpc({
      ipcMain: { handle: (channel, listener) => handlers.set(channel, listener as Handler) },
      broadcast: () => undefined,
      userDataDir: dir,
      safeStorage: {
        encryptString: () => Buffer.from(''),
        decryptString: () => '',
        isEncryptionAvailable: () => false
      }
    })

    await expect(
      handlers.get('hermes:hub-config:set-connection')!({}, { baseUrl: 'https://hub.example.com', token: 'tok-x' })
    ).rejects.toThrow(/keychain is unavailable/)
    expect(fs.existsSync(path.join(dir, 'hub-config-token.json'))).toBe(false)
  })

  it('put-global goes through the Hub client with the bearer token', async () => {
    const { call, fetchCalls } = setup()

    await call('hermes:hub-config:set-connection', { baseUrl: 'https://hub.example.com', token: 'tok-desktop-secret' })

    const result = (await call('hermes:hub-config:put-global', { key: 'model.name', value: 'hermes-xlarge' })) as Record<
      string,
      unknown
    >

    expect(result.version).toBe(3)

    const put = fetchCalls.find(item => item.url.includes('/global') && item.init?.method === 'PUT')
    const headers = put?.init?.headers as Record<string, string>

    expect(headers.Authorization).toBe('Bearer tok-desktop-secret')
  })

  it('put-global surfaces a 409 conflict with the server value, version and updater', async () => {
    const { call } = setup((url, init) => {
      if (url.includes('/changes')) {
        return jsonResponse(200, { changes: [], server_now: 1800 })
      }

      if (url.includes('/global') && init?.method === 'PUT') {
        return jsonResponse(409, {
          detail: {
            error: 'conflict',
            key: 'persona.name',
            server_value: 'Hub 上的名字',
            server_version: 7,
            updated_at: 1799,
            updated_by: 'web:zhuxice'
          }
        })
      }

      return jsonResponse(200, EFFECTIVE)
    })

    await call('hermes:hub-config:set-connection', { baseUrl: 'https://hub.example.com', token: 'tok-desktop-secret' })

    const error = (await call('hermes:hub-config:put-global', { key: 'persona.name', value: '我的名字' }).catch(
      caught => caught
    )) as Error

    expect(error).toBeInstanceOf(Error)
    // Electron 的 invoke 只把 message 带回渲染器：detail 必须在 message 里。
    expect(error.message.startsWith('HUB_CONFIG_CONFLICT:')).toBe(true)

    const detail = JSON.parse(error.message.slice('HUB_CONFIG_CONFLICT:'.length)) as Record<string, unknown>

    expect(detail.key).toBe('persona.name')
    expect(detail.server_value).toBe('Hub 上的名字')
    expect(detail.server_version).toBe(7)
    expect(detail.updated_by).toBe('web:zhuxice')
  })

  it('clear-connection removes the token and reports unconfigured', async () => {
    const { call, dir } = setup()

    await call('hermes:hub-config:set-connection', { baseUrl: 'https://hub.example.com', token: 'tok-desktop-secret' })

    const status = (await call('hermes:hub-config:clear-connection')) as Record<string, unknown>

    expect(status.configured).toBe(false)
    expect(status.hasToken).toBe(false)
    expect(fs.readFileSync(path.join(dir, 'hub-config-token.json'), 'utf8')).toBe('{}')
  })
})

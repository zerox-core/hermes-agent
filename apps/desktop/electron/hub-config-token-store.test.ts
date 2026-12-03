import { describe, expect, it } from 'vitest'

import { loadHubToken, persistHubToken, redactHubBaseUrl } from './hub-config-token-store'

function memoryIo(encryptFails = false): {
  io: {
    decrypt: (secret: unknown) => string
    encrypt: (plaintext: string) => { encoding: string; value: string } | null
    readStoreText: () => string
    writeStoreText: (text: string) => void
  }
  text: () => string
} {
  let stored = ''

  return {
    io: {
      encrypt: plaintext => {
        if (encryptFails) {
          return null
        }

        return { encoding: 'test', value: Buffer.from(`enc:${plaintext}`, 'utf8').toString('base64') }
      },
      decrypt: secret => {
        if (!secret || typeof secret !== 'object' || typeof (secret as { value?: unknown }).value !== 'string') {
          return ''
        }

        const raw = Buffer.from((secret as { value: string }).value, 'base64').toString('utf8')

        return raw.startsWith('enc:') ? raw.slice('enc:'.length) : ''
      },
      readStoreText: () => {
        if (!stored) {
          throw new Error('ENOENT')
        }

        return stored
      },
      writeStoreText: text => {
        stored = text
      }
    },
    text: () => stored
  }
}

describe('hub token store', () => {
  it('round-trips a token without ever writing it in plaintext', () => {
    const { io, text } = memoryIo()

    persistHubToken('https://hub.example.com/', 'tok-desktop-secret', io)

    expect(text()).not.toContain('tok-desktop-secret')
    expect(loadHubToken('https://hub.example.com', io)).toBe('tok-desktop-secret')
  })

  it('keeps other Hub addresses untouched and deletes only the named one', () => {
    const { io } = memoryIo()

    persistHubToken('https://hub-a.example.com', 'token-a', io)
    persistHubToken('https://hub-b.example.com', 'token-b', io)
    persistHubToken('https://hub-a.example.com', null, io)

    expect(loadHubToken('https://hub-a.example.com', io)).toBeNull()
    expect(loadHubToken('https://hub-b.example.com', io)).toBe('token-b')
  })

  it('refuses to overwrite a good token when encryption returns nothing', () => {
    const { io } = memoryIo()
    const failing = memoryIo(true)

    persistHubToken('https://hub.example.com', 'tok-good', io)

    expect(() => persistHubToken('https://hub.example.com', 'tok-new', { ...io, encrypt: failing.io.encrypt })).toThrow(
      /refusing to overwrite/
    )
    expect(loadHubToken('https://hub.example.com', io)).toBe('tok-good')
  })

  it('returns null (and keeps the entry) when decryption fails', () => {
    const { io } = memoryIo()

    persistHubToken('https://hub.example.com', 'tok-desktop-secret', io)

    const broken = {
      ...io,
      decrypt: () => {
        throw new Error('keychain locked')
      }
    }

    expect(loadHubToken('https://hub.example.com', broken)).toBeNull()
    expect(loadHubToken('https://hub.example.com', io)).toBe('tok-desktop-secret')
  })

  it('redacts userinfo from Hub URLs in logs', () => {
    expect(redactHubBaseUrl('https://user:password@hub.example.com:8800/api')).toBe('https://hub.example.com:8800/api')
    expect(redactHubBaseUrl('not a url')).toBe('<invalid hub URL>')
  })
})

/**
 * hub-config-token-store.ts — Hub owner token 的加密落盘。
 *
 * 与 native-token-store.ts 同一模式：本模块不 `import 'electron'`，加解密
 * 与文件读写全部由调用方（entry.ts / main）注入，整条存取路径可在
 * electron vitest 工程里单测。
 *
 * - 一个 Hub 根地址对应一个加密 blob，文件是 `{ [baseUrl]: {encoding, value} }`；
 * - token 明文只在内存里出现：加密失败（keychain 不可用）时抛错，绝不把
 *   明文或空记录写回覆盖已存的好 token；
 * - 日志里只出现去掉 userinfo 的地址，畸形地址一律写 `<invalid hub URL>`。
 */

export interface StoredHubTokenSecret {
  encoding?: string
  value?: string
}

export interface HubTokenStoreIo {
  /**
   * 加密一段明文。调用方传严格版 safeStorage 助手：keychain 不可用时
   * 抛错；返回 null 与抛错同等处理——调用方抛错而不是存空记录。
   */
  encrypt: (plaintext: string) => StoredHubTokenSecret | null
  /** 解密一个已存 blob；读不出时返回 ''。 */
  decrypt: (secret: unknown) => string
  /** 原始 store 文件文本；文件不存在时抛错，按空处理。 */
  readStoreText: () => string
  /** 持久化 store 文件文本（调用方以 0600 写在 userData 下）。 */
  writeStoreText: (text: string) => void
  rememberLog?: (message: string) => void
}

function readStore(io: HubTokenStoreIo): Record<string, unknown> {
  try {
    const parsed = JSON.parse(io.readStoreText())

    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** 只用于日志的地址：去掉 userinfo，解析失败不回显原文。 */
export function redactHubBaseUrl(baseUrl: string): string {
  try {
    const parsed = new URL(baseUrl)

    parsed.username = ''
    parsed.password = ''

    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`
  } catch {
    return '<invalid hub URL>'
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

/**
 * 写（或以 token === null 删除）一个 Hub 地址的 owner token，
 * 与其它已存地址的记录合并。
 */
export function persistHubToken(baseUrl: string, token: string | null, io: HubTokenStoreIo): void {
  const key = normalizeBaseUrl(baseUrl)

  if (!key) {
    throw new Error('Hub base URL is required to store a token.')
  }

  const store = readStore(io)

  if (token) {
    // 整个 token 一次加密成一个 blob。刻意放在 try 之外：keychain 不可用
    // 是权威写失败，必须抛给调用方，不能当作“已保存”记一笔日志了事。
    const secret = io.encrypt(token)

    if (!secret) {
      throw new Error('Secure token storage returned no encrypted payload; refusing to overwrite the stored Hub token.')
    }

    store[key] = secret
  } else {
    delete store[key]
  }

  try {
    io.writeStoreText(JSON.stringify(store))
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)

    io.rememberLog?.(`[hub-config-sync] failed to persist Hub token: ${detail}`)
  }
}

/**
 * 取回一个 Hub 地址的 owner token。没有记录、解密失败或解析失败时
 * 返回 null，绝不返回半截 token；解密失败保留原记录以便下次重试。
 */
export function loadHubToken(baseUrl: string, io: HubTokenStoreIo): string | null {
  const key = normalizeBaseUrl(baseUrl)

  if (!key) {
    return null
  }

  const secret = readStore(io)[key]

  if (!secret) {
    return null
  }

  try {
    const plaintext = io.decrypt(secret)

    if (!plaintext) {
      io.rememberLog?.(
        `[hub-config-sync] failed to decrypt stored Hub token for ${redactHubBaseUrl(key)}; keeping stored entry for retry`
      )

      return null
    }

    return plaintext
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)

    io.rememberLog?.(`[hub-config-sync] failed to load stored Hub token for ${redactHubBaseUrl(key)}: ${detail}`)

    return null
  }
}

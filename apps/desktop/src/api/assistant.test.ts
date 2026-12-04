import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  AssistantMemoryUnavailableError,
  AssistantPersonaConflictError,
  getAssistantConnection,
  getAssistantPersona,
  getRecentAssistantMemories,
  getSessionTokenUsage,
  getTokenUsageSummary,
  saveAssistantPersona,
  sessionTokenUsageFromStats,
  summarizePersona,
  usageLevel,
  type AssistantPersona
} from './assistant'
import { HUB_CONFIG_CONFLICT_PREFIX, type HubConfigValue } from './hub-config'

vi.mock('./config', () => ({
  getHermesConfigRecord: vi.fn(),
  saveHermesConfig: vi.fn()
}))

vi.mock('./models', () => ({
  getGlobalModelInfo: vi.fn(),
  setGlobalModel: vi.fn()
}))

vi.mock('./skills', () => ({
  getSkills: vi.fn(),
  setSkillEnabled: vi.fn()
}))

const PERSONA: AssistantPersona = {
  name: 'Hermes',
  prompt: '你是 Hermes，一位细心靠谱的个人助理。做事之前先确认目标。',
  systemPrompt: '',
  summary: '你是 Hermes，一位细心靠谱的个人助理',
  summarySource: 'persona.prompt',
  source: 'hub',
  versions: { name: 3, prompt: 5 },
  updatedAt: { name: 1700, prompt: 1701 }
}

function hubEffective(config: Record<string, HubConfigValue>, versions: Record<string, number> = {}) {
  return {
    account: 'owner',
    channel: 'desktop',
    config,
    versions,
    updated_at: Object.fromEntries(Object.entries(versions).map(([key]) => [key, 1700]))
  }
}

describe('summarizePersona', () => {
  it('takes the first sentence of the persona prompt', () => {
    expect(summarizePersona('你是 Hermes，一位细心靠谱的个人助理。做事之前先确认目标。', '')).toEqual({
      summary: '你是 Hermes，一位细心靠谱的个人助理',
      summarySource: 'persona.prompt'
    })
  })

  it('falls back to the system prompt, then to unset', () => {
    expect(summarizePersona('', '系统级：回答要简短。其它规则。')).toEqual({
      summary: '系统级：回答要简短',
      summarySource: 'system_prompt'
    })
    expect(summarizePersona('', '')).toEqual({ summary: '未设置人设', summarySource: 'none' })
  })

  it('truncates a long first sentence', () => {
    // 首句 77 字，确实超过 60 字截断阈值（原句首句实测 47 字，未触发截断）。
    const long = '这是一个很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长很长的句子。下一句。'

    expect(summarizePersona(long, '').summary.endsWith('…')).toBe(true)
    expect(summarizePersona(long, '').summary.length).toBeLessThanOrEqual(61)
  })
})

describe('getAssistantPersona', () => {
  it('reads Hub effective values with their versions', async () => {
    const persona = await getAssistantPersona({
      getEffective: async () =>
        hubEffective(
          { 'persona.name': 'Hermes', 'persona.prompt': '耐心细致。', system_prompt: '简短回答。' },
          { 'persona.name': 3, 'persona.prompt': 5, system_prompt: 2 }
        )
    })

    expect(persona.name).toBe('Hermes')
    expect(persona.summary).toBe('耐心细致')
    expect(persona.source).toBe('hub')
    expect(persona.versions).toEqual({ name: 3, prompt: 5, systemPrompt: 2 })
  })

  it('falls back to the gateway record with the mapped key names', async () => {
    // Hub 里没有 persona.name：网关记录里也没有 `persona.name` 这个键，
    // 只有映射表里的 `display.personality`，直接拿 `record['persona.name']` 永远读不到。
    const persona = await getAssistantPersona({
      getEffective: async () => hubEffective({ 'persona.prompt': '耐心细致。' }, { 'persona.prompt': 5 }),
      getGatewayRecord: async () => ({ 'display.personality': '网关上的人设名' })
    })

    expect(persona.name).toBe('网关上的人设名')
    expect(persona.source).toBe('gateway')
  })

  it('throws when neither Hub nor gateway returns a persona value', async () => {
    await expect(
      getAssistantPersona({
        getEffective: async () => {
          throw new Error('Hub down')
        },
        getGatewayRecord: async () => ({})
      })
    ).rejects.toThrow(/persona unavailable/)
  })
})

describe('saveAssistantPersona', () => {
  it('writes only the changed keys, globally (no per-channel persona override)', async () => {
    const writeDual = vi.fn().mockResolvedValue({ gateway: { applied: true }, hub: { version: 6 } })

    const result = await saveAssistantPersona(
      { name: 'Hermes', prompt: '耐心细致。改。' },
      PERSONA,
      { writeDual }
    )

    expect(writeDual).toHaveBeenCalledTimes(1)
    expect(writeDual).toHaveBeenCalledWith('persona.prompt', '耐心细致。改。')
    expect(result.writtenKeys).toEqual(['persona.prompt'])
  })

  it('skips the write entirely when nothing changed', async () => {
    const writeDual = vi.fn()

    const result = await saveAssistantPersona(
      { name: PERSONA.name, prompt: PERSONA.prompt },
      PERSONA,
      { writeDual }
    )

    expect(writeDual).not.toHaveBeenCalled()
    expect(result.writtenKeys).toEqual([])
  })

  it('surfaces a 409 as a parsed conflict with the server value', async () => {
    const detail = {
      error: 'conflict',
      key: 'persona.name',
      server_value: 'Hub 上的名字',
      server_version: 7,
      updated_at: 1799,
      updated_by: 'web:zhuxice'
    }
    const writeDual = vi.fn().mockRejectedValue(new Error(`${HUB_CONFIG_CONFLICT_PREFIX}${JSON.stringify(detail)}`))

    const error = await saveAssistantPersona({ name: '我的名字', prompt: PERSONA.prompt }, PERSONA, {
      writeDual
    }).catch(caught => caught)

    expect(error).toBeInstanceOf(AssistantPersonaConflictError)
    expect((error as AssistantPersonaConflictError).conflict).toEqual({
      key: 'persona.name',
      serverValue: 'Hub 上的名字',
      serverVersion: 7,
      updatedAt: 1799,
      updatedBy: 'web:zhuxice'
    })
  })

  it('rethrows non-conflict errors unchanged', async () => {
    const writeDual = vi.fn().mockRejectedValue(new Error('Hub down'))

    await expect(
      saveAssistantPersona({ name: '新名字', prompt: PERSONA.prompt }, PERSONA, {
        writeDual
      })
    ).rejects.toThrow('Hub down')
  })
})

describe('getRecentAssistantMemories', () => {
  it('returns the injected entries, capped at the limit', async () => {
    const entries = [
      { id: '1', summary: '昨晚 Android 上聊的新想法', channel: 'android', createdAt: 1796300000000 },
      { id: '2', summary: 'PC 上的项目大纲', channel: 'desktop', createdAt: 1796300100000 }
    ]

    const result = await getRecentAssistantMemories(1, { recent: async () => ({ entries }) })

    expect(result.entries).toHaveLength(1)
    expect(result.source).toBe('hub')
  })

  it('reports unavailable when the Hub memory bridge does not exist (§3 not landed)', async () => {
    delete (window as unknown as { hermesDesktop?: unknown }).hermesDesktop

    await expect(getRecentAssistantMemories()).rejects.toBeInstanceOf(AssistantMemoryUnavailableError)
  })
})

describe('getAssistantConnection', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('reports cloud + held for a writable focused session', async () => {
    const connection = await getAssistantConnection({
      readDual: async () => ({ source: 'hub', value: 'cloud' }),
      getStatus: async () => ({ configured: true, lastSyncAt: 1796300000000, lastError: null }),
      focusedSessionId: 'sess-1',
      isFocusedReadOnly: false
    })

    expect(connection.endpoint).toBe('cloud')
    expect(connection.endpointSource).toBe('hub')
    expect(connection.holdState).toBe('held')
    expect(connection.hubConfigured).toBe(true)
  })

  it('reports read-only for a read-only stored transcript, unknown with no session', async () => {
    const readOnly = await getAssistantConnection({
      readDual: async () => ({ source: 'hub', value: 'local' }),
      getStatus: async () => ({ configured: true, lastSyncAt: 0, lastError: null }),
      focusedSessionId: 'sess-1',
      isFocusedReadOnly: true
    })

    expect(readOnly.holdState).toBe('read-only')

    const none = await getAssistantConnection({
      readDual: async () => ({ source: 'hub', value: 'local' }),
      getStatus: async () => ({ configured: false, lastSyncAt: 0, lastError: null }),
      focusedSessionId: null
    })

    expect(none.holdState).toBe('unknown')
    expect(none.hubConfigured).toBe(false)
  })
})

describe('token usage', () => {
  it('usageLevel buckets by share of the max day', () => {
    expect(usageLevel(0, 100)).toBe(0)
    expect(usageLevel(10, 100)).toBe(0)
    expect(usageLevel(30, 100)).toBe(1)
    expect(usageLevel(50, 100)).toBe(2)
    expect(usageLevel(70, 100)).toBe(3)
    expect(usageLevel(90, 100)).toBe(4)
    expect(usageLevel(10, 0)).toBe(0)
  })

  it('daily summary is unavailable without a real backend (never demo numbers)', async () => {
    const summary = await getTokenUsageSummary()

    expect(summary.status).toBe('unavailable')
    expect(summary).not.toHaveProperty('todayTokens')
  })

  it('sessionTokenUsageFromStats totals input + output and drops empty usage', () => {
    expect(sessionTokenUsageFromStats(null)).toBeNull()
    expect(sessionTokenUsageFromStats({ input: 0, output: 0, calls: 0 })).toBeNull()
    expect(sessionTokenUsageFromStats({ input: 100, output: 50, calls: 3, cost_usd: 0.012 })).toEqual({
      totalTokens: 150,
      inputTokens: 100,
      outputTokens: 50,
      calls: 3,
      costUsd: 0.012
    })
  })

  it('getSessionTokenUsage returns null without a reader', () => {
    expect(getSessionTokenUsage()).toBeNull()
  })
})

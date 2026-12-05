import { describe, expect, it, vi } from 'vitest'

import {
  applyHubEffectiveToGateway,
  getHubConfigBridge,
  getHubConfigHistory,
  getHubPendingWrites,
  HUB_CONFIG_CONFLICT_PREFIX,
  HUB_NOT_SYNCED,
  HUB_TO_GATEWAY_MAPPING,
  type HubConfigBridge,
  type HubConfigHistoryEntry,
  type HubEffectiveConfig,
  hubMappingForKey,
  isHubConfigConflictError,
  isHubKeyOverridable,
  onHubConfigChanged,
  parseHubHistoryValue,
  putHubConfigValue,
  readHubConfigValueDual,
  replayHubPendingWrites,
  resolveHubConfigConflictUseMine,
  rollbackHubConfigToHistory,
  setHubModelDual,
  writeHubConfigValueDual
} from './hub-config'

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

import { getHermesConfigRecord, saveHermesConfig } from './config'
// §4 409：parseHubConfigConflict 的字母序位置与主干新增的 parseHubHistoryValue
// 是同一锚点（onHubConfigChanged 之后），放进主 import 会合并不上；单独成句
// 放在 './config' 与 './models' 之间，与同组 import 仍按路径升序。
import { parseHubConfigConflict } from './hub-config'
import { getGlobalModelInfo, setGlobalModel } from './models'
import { getSkills, setSkillEnabled } from './skills'

const mockedGetConfigRecord = vi.mocked(getHermesConfigRecord)
const mockedSaveConfig = vi.mocked(saveHermesConfig)
const mockedGetModelInfo = vi.mocked(getGlobalModelInfo)
const mockedSetModel = vi.mocked(setGlobalModel)
const mockedGetSkills = vi.mocked(getSkills)
const mockedSetSkill = vi.mocked(setSkillEnabled)

function installBridge(overrides: Partial<HubConfigBridge> = {}): HubConfigBridge {
  const bridge: HubConfigBridge = {
    clearConnection: vi.fn(),
    clearPendingWrite: vi.fn(),
    deleteOverride: vi.fn(),
    getChanges: vi.fn(),
    getEffective: vi.fn().mockResolvedValue({
      account: 'owner',
      channel: 'desktop',
      config: { 'model.provider': 'nous', 'model.name': 'hermes-large' },
      versions: { 'model.provider': 1, 'model.name': 1 },
      updated_at: {}
    }),
    getHistory: vi.fn().mockResolvedValue({ history: [], key: '' }),
    getPendingWrites: vi.fn().mockResolvedValue({ writes: [] }),
    getSecret: vi.fn(),
    getStatus: vi.fn(),
    listSecrets: vi.fn(),
    onChanged: vi.fn().mockImplementation(() => () => undefined),
    putGlobal: vi.fn().mockImplementation(async (payload: { key: string; value: unknown }) => ({
      key: payload.key,
      scope: 'global',
      updated_by: 'desktop:zhuxice',
      value: payload.value,
      version: 2
    })),
    putOverride: vi.fn().mockImplementation(async (payload: { key: string; value: unknown }) => ({
      key: payload.key,
      scope: 'channel',
      channel: 'desktop',
      updated_by: 'desktop:zhuxice',
      value: payload.value,
      version: 1
    })),
    putSecret: vi.fn(),
    replayPendingWrites: vi.fn(),
    setConnection: vi.fn(),
    syncNow: vi.fn(),
    ...overrides
  }

  Object.defineProperty(window, 'hermesDesktop', {
    value: { hubConfigSync: bridge },
    configurable: true,
    writable: true
  })

  return bridge
}

describe('HUB_TO_GATEWAY_MAPPING', () => {
  it('covers every synced Hub key from the Phase 1 plan', () => {
    const keys = HUB_TO_GATEWAY_MAPPING.map(entry => entry.hubKey)

    for (const key of [
      'model.provider',
      'model.name',
      'model.fallback',
      'model.endpoint_id',
      'endpoint.base_url',
      'endpoint.timeout',
      'generation.temperature',
      'generation.max_tokens',
      'generation.top_p',
      'tools.<tool_id>.enabled',
      'skills.enabled',
      'persona.name',
      'persona.prompt',
      'system_prompt',
      'memory.enabled',
      'memory.cross_channel',
      'runtime.default_mode',
      'secret.<provider>.api_key'
    ]) {
      expect(keys).toContain(key)
    }
  })

  it('keeps memory global-only and persona non-overridable', () => {
    expect(isHubKeyOverridable('memory.enabled')).toBe(false)
    expect(isHubKeyOverridable('memory.cross_channel')).toBe(false)
    expect(isHubKeyOverridable('persona.name')).toBe(false)
    expect(isHubKeyOverridable('system_prompt')).toBe(false)
    expect(isHubKeyOverridable('model.name')).toBe(true)
    expect(isHubKeyOverridable('skills.enabled')).toBe(true)
  })

  it('maps persona keys to their gateway record keys (hub key != gateway key)', () => {
    // 映射表 target 是说明文字，不能当键用；gatewayKey 才是机器可读的键名。
    expect(hubMappingForKey('persona.name')?.gatewayKey).toBe('display.personality')
    expect(hubMappingForKey('persona.prompt')?.gatewayKey).toBe('agent.personalities')
    // 其余 gateway-config 键的网关键与 hub 键相同，不填 gatewayKey。
    expect(hubMappingForKey('system_prompt')?.gatewayKey).toBeUndefined()
    expect(hubMappingForKey('runtime.default_mode')?.gatewayKey).toBeUndefined()
  })

  it('resolves tool and secret key patterns, and rejects unknown keys', () => {
    expect(hubMappingForKey('tools.web_search.enabled')?.kind).toBe('gateway-config')
    expect(hubMappingForKey('secret.openai.api_key')?.kind).toBe('secret-channel')
    expect(hubMappingForKey('desktop.font_family')).toBeUndefined()
    expect(hubMappingForKey('terminal.cwd')).toBeUndefined()
  })

  it('lists desktop-local state as explicitly not synced', () => {
    expect(HUB_NOT_SYNCED.join('\n')).toContain('desktop.*')
    expect(HUB_NOT_SYNCED.join('\n')).toContain('terminal.cwd')
    expect(HUB_NOT_SYNCED.join('\n')).toContain('hermes.desktop.*')
  })
})

// §4 409：以下 describe 原在文件尾（与主干新增的三个 describe 同一锚点），
// 移到此处（HUB_TO_GATEWAY_MAPPING describe 之后）以便合并。
describe('parseHubConfigConflict', () => {
  const detail = {
    error: 'conflict',
    key: 'persona.name',
    server_value: 'Hub 上的名字',
    server_version: 7,
    updated_at: 1799,
    updated_by: 'web:zhuxice'
  }

  it('parses the IPC-serialized form (prefix + detail JSON in the message)', () => {
    expect(parseHubConfigConflict(new Error(`${HUB_CONFIG_CONFLICT_PREFIX}${JSON.stringify(detail)}`))).toEqual({
      key: 'persona.name',
      serverValue: 'Hub 上的名字',
      serverVersion: 7,
      updatedAt: 1799,
      updatedBy: 'web:zhuxice'
    })
  })

  it('parses a directly thrown conflict with a detail field', () => {
    const error = new Error('Hub config conflict on persona.name: server is at version 7') as Error & {
      detail: unknown
    }

    error.detail = detail

    expect(parseHubConfigConflict(error)?.serverVersion).toBe(7)
  })

  it('returns null for non-conflict errors and malformed payloads', () => {
    expect(parseHubConfigConflict(new Error('Hub down'))).toBeNull()
    expect(parseHubConfigConflict(new Error(`${HUB_CONFIG_CONFLICT_PREFIX}not-json`))).toBeNull()
    expect(parseHubConfigConflict(new Error(`${HUB_CONFIG_CONFLICT_PREFIX}${JSON.stringify({ key: 'x' })}`))).toBeNull()
    expect(parseHubConfigConflict(null)).toBeNull()
    expect(parseHubConfigConflict('conflict')).toBeNull()
  })
})


describe('putHubConfigValue', () => {
  it('rejects unknown keys and per-channel memory overrides without touching the bridge', async () => {
    const bridge = installBridge()

    await expect(putHubConfigValue('nope.key', 'v')).rejects.toThrow(/no mapping/)
    await expect(putHubConfigValue('memory.enabled', false, 'channel')).rejects.toThrow(/cannot be overridden/)

    expect(bridge.putGlobal).not.toHaveBeenCalled()
    expect(bridge.putOverride).not.toHaveBeenCalled()
  })

  it('routes global writes to putGlobal and desktop writes to putOverride', async () => {
    const bridge = installBridge()

    await putHubConfigValue('model.name', 'hermes-large', 'global')
    await putHubConfigValue('model.name', 'hermes-light', 'channel')

    expect(bridge.putGlobal).toHaveBeenCalledWith({ key: 'model.name', value: 'hermes-large' })
    expect(bridge.putOverride).toHaveBeenCalledWith({ key: 'model.name', value: 'hermes-light' })
  })
})

describe('dual write', () => {
  it('setHubModelDual writes Hub first, then the gateway model endpoint', async () => {
    const bridge = installBridge()

    mockedSetModel.mockResolvedValue({ ok: true, provider: 'nous', model: 'hermes-large' })

    const result = await setHubModelDual('nous', 'hermes-large', 'global')

    expect(bridge.putGlobal).toHaveBeenCalledWith({ key: 'model.provider', value: 'nous' })
    expect(bridge.putGlobal).toHaveBeenCalledWith({ key: 'model.name', value: 'hermes-large' })
    expect(mockedSetModel).toHaveBeenCalledWith('nous', 'hermes-large')
    expect(result.gateway.applied).toBe(true)
    expect(result.hub).toHaveLength(2)
  })

  it('reports a gateway failure without hiding the Hub success', async () => {
    installBridge()

    mockedSetModel.mockRejectedValue(new Error('gateway down'))

    const result = await setHubModelDual('nous', 'hermes-large', 'global')

    expect(result.gateway.applied).toBe(false)
    expect(result.gateway.error).toContain('gateway down')
    expect(result.hub).toHaveLength(2)
  })

  it('writeHubConfigValueDual toggles only the skills whose state changed', async () => {
    installBridge()

    mockedGetSkills.mockResolvedValue([
      { enabled: true, name: 'a' },
      { enabled: false, name: 'b' },
      { enabled: false, name: 'c' }
    ] as never)
    mockedSetSkill.mockResolvedValue({ enabled: true, name: 'b', ok: true })

    const result = await writeHubConfigValueDual('skills.enabled', ['a', 'b'], 'global')

    expect(mockedSetSkill).toHaveBeenCalledTimes(1)
    expect(mockedSetSkill).toHaveBeenCalledWith('b', true)
    expect(result.gateway.applied).toBe(true)
  })

  it('writeHubConfigValueDual writes persona.name under its gateway key', async () => {
    installBridge()

    mockedSaveConfig.mockResolvedValue({ ok: true })

    const result = await writeHubConfigValueDual('persona.name', '新名字', 'global')

    // 网关记录里没有 persona.name 这个键；写 display.personality 才有人读。
    expect(mockedSaveConfig).toHaveBeenCalledWith({ 'display.personality': '新名字' })
    expect(result.gateway.applied).toBe(true)
  })
})

describe('dual read', () => {
  it('prefers the Hub value when present', async () => {
    installBridge()

    const read = await readHubConfigValueDual('model.name')

    expect(read).toEqual({ source: 'hub', value: 'hermes-large' })
    expect(mockedGetModelInfo).not.toHaveBeenCalled()
  })

  it('falls back to the gateway model info when Hub has no such key', async () => {
    installBridge({
      getEffective: vi.fn().mockResolvedValue({
        account: 'owner',
        channel: 'desktop',
        config: {},
        versions: {},
        updated_at: {}
      })
    })

    mockedGetModelInfo.mockResolvedValue({ model: 'legacy-model', provider: 'nous' })

    const read = await readHubConfigValueDual('model.name')

    expect(read).toEqual({ source: 'gateway', value: 'legacy-model' })
  })

  it('falls back to display.personality for persona.name (not the hub key)', async () => {
    installBridge({
      getEffective: vi.fn().mockResolvedValue({
        account: 'owner',
        channel: 'desktop',
        config: {},
        versions: {},
        updated_at: {}
      })
    })

    mockedGetConfigRecord.mockResolvedValue({
      'display.personality': '网关上的人设名',
      'persona.name': '这个键不该被读'
    } as never)

    const read = await readHubConfigValueDual('persona.name')

    expect(read).toEqual({ source: 'gateway', value: '网关上的人设名' })
  })
})

describe('applyHubEffectiveToGateway', () => {
  it('applies model, skills diff and gateway-config keys in one pass', async () => {
    const effective: HubEffectiveConfig = {
      account: 'owner',
      channel: 'desktop',
      config: {
        'model.provider': 'nous',
        'model.name': 'hermes-large',
        'skills.enabled': ['a'],
        'generation.temperature': 0.7
      },
      versions: {},
      updated_at: {}
    }

    mockedSetModel.mockResolvedValue({ ok: true, provider: 'nous', model: 'hermes-large' })
    mockedGetSkills.mockResolvedValue([
      { enabled: true, name: 'a' },
      { enabled: true, name: 'b' }
    ] as never)
    mockedSetSkill.mockResolvedValue({ enabled: false, name: 'b', ok: true })
    mockedSaveConfig.mockResolvedValue({ ok: true })

    const result = await applyHubEffectiveToGateway(effective)

    expect(mockedSetModel).toHaveBeenCalledWith('nous', 'hermes-large')
    expect(mockedSetSkill).toHaveBeenCalledWith('b', false)
    expect(mockedSaveConfig).toHaveBeenCalledWith({ 'generation.temperature': 0.7 })
    expect(result.appliedKeys).toContain('model.name')
    expect(result.appliedKeys).toContain('skills.enabled')
    expect(result.appliedKeys).toContain('generation.temperature')
    expect(result.errors).toEqual({})
  })

  it('writes persona keys to the gateway record under their gateway keys', async () => {
    const effective: HubEffectiveConfig = {
      account: 'owner',
      channel: 'desktop',
      config: {
        'persona.name': '新名字',
        'persona.prompt': '耐心细致。',
        'generation.temperature': 0.7
      },
      versions: {},
      updated_at: {}
    }

    mockedSaveConfig.mockResolvedValue({ ok: true })

    const result = await applyHubEffectiveToGateway(effective)

    expect(mockedSaveConfig).toHaveBeenCalledWith({
      'display.personality': '新名字',
      'agent.personalities': '耐心细致。',
      'generation.temperature': 0.7
    })
    expect(result.appliedKeys).toContain('persona.name')
    expect(result.appliedKeys).toContain('persona.prompt')
    expect(result.errors).toEqual({})
  })
})

describe('onHubConfigChanged', () => {
  it('returns the bridge unsubscribe function', () => {
    const unsubscribe = vi.fn()
    const bridge = installBridge({ onChanged: vi.fn().mockReturnValue(unsubscribe) })

    const off = onHubConfigChanged(() => undefined)

    expect(bridge.onChanged).toHaveBeenCalled()
    expect(getHubConfigBridge()).toBe(bridge)

    off()
    expect(unsubscribe).toHaveBeenCalled()
  })
})

describe('config history and rollback', () => {
  const entry: HubConfigHistoryEntry = {
    id: 7,
    scope: 'global',
    channel: '',
    key: 'model.name',
    old_value: '"hermes-small"',
    new_value: '"hermes-large"',
    version: 4,
    updated_by: 'web:zhuxice',
    updated_at: 1700000100
  }

  it('parses Hub JSON-string history values', () => {
    expect(parseHubHistoryValue('"hermes-small"')).toBe('hermes-small')
    expect(parseHubHistoryValue('0.7')).toBe(0.7)
    expect(parseHubHistoryValue('["a", "b"]')).toEqual(['a', 'b'])
    expect(parseHubHistoryValue('null')).toBeNull()
  })

  it('rollback writes the old value through the normal global path', async () => {
    const bridge = installBridge()

    await rollbackHubConfigToHistory(entry)

    expect(bridge.putGlobal).toHaveBeenCalledWith({ key: 'model.name', value: 'hermes-small' })
    expect(bridge.putOverride).not.toHaveBeenCalled()
  })

  it('rollback of a channel entry goes through putOverride', async () => {
    const bridge = installBridge()

    await rollbackHubConfigToHistory({ ...entry, scope: 'channel', channel: 'desktop' })

    expect(bridge.putOverride).toHaveBeenCalledWith({ key: 'model.name', value: 'hermes-small' })
  })

  it('refuses rollback when there is no previous value or only a secret placeholder', async () => {
    installBridge()

    await expect(rollbackHubConfigToHistory({ ...entry, old_value: 'null' })).rejects.toThrow(
      /no previous value/
    )
    await expect(
      rollbackHubConfigToHistory({ ...entry, key: 'secret.openai.api_key', old_value: '{"changed": true}' })
    ).rejects.toThrow(/secret history/)
  })

  it('getHubConfigHistory asks the bridge for one key at a time', async () => {
    const bridge = installBridge({
      getHistory: vi.fn().mockResolvedValue({ history: [entry], key: 'model.name' })
    })

    const result = await getHubConfigHistory('model.name')

    expect(bridge.getHistory).toHaveBeenCalledWith({ key: 'model.name' })
    expect(result.history).toHaveLength(1)
  })
})

describe('409 conflict helpers', () => {
  it('recognises a conflict from the main-process error message', () => {
    expect(isHubConfigConflictError(new Error('Hub config conflict on model.name: server is at version 9'))).toBe(
      true
    )
    expect(isHubConfigConflictError(new Error('409 version_conflict'))).toBe(true)
    expect(isHubConfigConflictError(new Error('fetch failed'))).toBe(false)
    expect(isHubConfigConflictError(new Error('Hub request failed (400)'))).toBe(false)
  })

  it('resolveConflictUseMine rewrites through the normal put path (base realigns in main)', async () => {
    const bridge = installBridge()

    await resolveHubConfigConflictUseMine('model.name', 'mine', 'global')

    expect(bridge.putGlobal).toHaveBeenCalledWith({ key: 'model.name', value: 'mine' })
  })
})

describe('offline queue bridge', () => {
  it('getHubPendingWrites and replayHubPendingWrites forward to the bridge', async () => {
    const bridge = installBridge({
      getPendingWrites: vi.fn().mockResolvedValue({
        writes: [{ taskId: 'global:model.name', key: 'model.name', value: 'm', scope: 'global', baseVersion: 1, retryCount: 0, status: 'pending', lastError: null, createdAt: 1, updatedAt: 1 }]
      }),
      replayPendingWrites: vi.fn().mockResolvedValue({
        replayed: 1,
        conflicted: 0,
        failed: 0,
        remaining: 0,
        stoppedOnNetwork: false,
        pending: []
      })
    })

    const pending = await getHubPendingWrites()
    const replay = await replayHubPendingWrites()

    expect(bridge.getPendingWrites).toHaveBeenCalled()
    expect(pending.writes).toHaveLength(1)
    expect(bridge.replayPendingWrites).toHaveBeenCalled()
    expect(replay.replayed).toBe(1)
  })
})

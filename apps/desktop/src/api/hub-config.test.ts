import { describe, expect, it, vi } from 'vitest'

import {
  applyHubEffectiveToGateway,
  getHubConfigBridge,
  HUB_NOT_SYNCED,
  HUB_TO_GATEWAY_MAPPING,
  type HubConfigBridge,
  type HubEffectiveConfig,
  hubMappingForKey,
  isHubKeyOverridable,
  onHubConfigChanged,
  putHubConfigValue,
  readHubConfigValueDual,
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
    deleteOverride: vi.fn(),
    getChanges: vi.fn(),
    getEffective: vi.fn().mockResolvedValue({
      account: 'owner',
      channel: 'desktop',
      config: { 'model.provider': 'nous', 'model.name': 'hermes-large' },
      versions: { 'model.provider': 1, 'model.name': 1 },
      updated_at: {}
    }),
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

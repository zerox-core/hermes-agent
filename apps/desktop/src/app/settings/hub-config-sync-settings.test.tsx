import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// hub-config.ts 的 gateway 依赖（config/models/skills）在本组件测试里
// 用不上：与 src/api/hub-config.test.ts 同款 mock，避免拉起整条 gateway 链。
vi.mock('@/api/config', () => ({
  getHermesConfigRecord: vi.fn(),
  saveHermesConfig: vi.fn()
}))

vi.mock('@/api/models', () => ({
  getGlobalModelInfo: vi.fn(),
  setGlobalModel: vi.fn()
}))

vi.mock('@/api/skills', () => ({
  getSkills: vi.fn(),
  setSkillEnabled: vi.fn()
}))

import type { HubConfigBridge } from '@/api/hub-config'

import { HubConfigSyncSettings } from './hub-config-sync-settings'

function installBridge(overrides: Partial<HubConfigBridge> = {}): HubConfigBridge {
  const bridge: HubConfigBridge = {
    clearConnection: vi.fn().mockResolvedValue({
      baseUrl: null,
      channel: 'desktop',
      configured: false,
      hasToken: false,
      lastError: null,
      lastHistoryId: 0,
      lastSyncAt: 0,
      since: 0,
      pendingCount: 0
    }),
    clearPendingWrite: vi.fn().mockResolvedValue({ cleared: '', remaining: 0 }),
    deleteOverride: vi.fn().mockResolvedValue({ deleted: true, key: 'model.name', version: 2 }),
    getChanges: vi.fn(),
    getEffective: vi.fn().mockResolvedValue({
      account: 'owner',
      channel: 'desktop',
      config: { 'model.name': 'hermes-large', 'generation.temperature': 0.7 },
      versions: { 'model.name': 2, 'generation.temperature': 1 },
      updated_at: { 'model.name': 1700000000, 'generation.temperature': 1700000000 },
      scopes: { 'model.name': 'channel', 'generation.temperature': 'global' }
    }),
    getHistory: vi.fn().mockResolvedValue({
      history: [
        {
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
      ],
      key: 'model.name'
    }),
    getPendingWrites: vi.fn().mockResolvedValue({ writes: [] }),
    getSecret: vi.fn(),
    getStatus: vi.fn().mockResolvedValue({
      baseUrl: 'https://hub.example.com',
      channel: 'desktop',
      configured: true,
      hasToken: true,
      lastError: null,
      lastHistoryId: 7,
      lastSyncAt: 1700000000000,
      since: 1700000000,
      pendingCount: 0
    }),
    listSecrets: vi.fn(),
    onChanged: vi.fn().mockImplementation(() => () => undefined),
    putGlobal: vi.fn().mockImplementation(async (payload: { key: string; value: unknown }) => ({
      key: payload.key,
      scope: 'global',
      updated_by: 'desktop:zhuxice',
      value: payload.value,
      version: 3
    })),
    putOverride: vi.fn().mockImplementation(async (payload: { key: string; value: unknown }) => ({
      key: payload.key,
      scope: 'channel',
      channel: 'desktop',
      updated_by: 'desktop:zhuxice',
      value: payload.value,
      version: 2
    })),
    putSecret: vi.fn(),
    replayPendingWrites: vi.fn().mockResolvedValue({
      replayed: 0,
      conflicted: 0,
      failed: 0,
      remaining: 0,
      stoppedOnNetwork: false,
      pending: []
    }),
    setConnection: vi.fn().mockResolvedValue({
      baseUrl: 'https://hub.example.com',
      channel: 'desktop',
      configured: true,
      hasToken: true,
      lastError: null,
      lastHistoryId: 7,
      lastSyncAt: 0,
      since: 0,
      pendingCount: 0
    }),
    syncNow: vi.fn().mockResolvedValue({
      account: 'owner',
      channel: 'desktop',
      config: {},
      versions: {},
      updated_at: {}
    }),
    ...overrides
  }

  Object.defineProperty(window, 'hermesDesktop', {
    value: { hubConfigSync: bridge },
    configurable: true,
    writable: true
  })

  return bridge
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('HubConfigSyncSettings', () => {
  it('shows sync status and per-key 仅本端 / 恢复全局 buttons', async () => {
    installBridge()
    render(<HubConfigSyncSettings />)

    expect(await screen.findByText(/已配置/)).toBeTruthy()
    expect((await screen.findAllByText('model.name')).length).toBeGreaterThan(0)
    // model.name is already a desktop override: 仅本端 disabled, 恢复全局 shown.
    expect(screen.getByText('恢复全局')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: '仅本端' })).toHaveLength(2)
  })

  it('marks a global key as desktop-only via putOverride', async () => {
    const bridge = installBridge()
    render(<HubConfigSyncSettings />)

    // Keys render sorted: generation.temperature comes before model.name.
    const buttons = await screen.findAllByRole('button', { name: '仅本端' })

    fireEvent.click(buttons[0]!)
    await waitFor(() => {
      expect(bridge.putOverride).toHaveBeenCalledWith({ key: 'generation.temperature', value: 0.7 })
    })
  })

  it('restores a desktop override to the global value', async () => {
    const bridge = installBridge()
    render(<HubConfigSyncSettings />)

    await screen.findByText('恢复全局')
    fireEvent.click(screen.getByText('恢复全局'))
    await waitFor(() => {
      expect(bridge.deleteOverride).toHaveBeenCalledWith({ key: 'model.name' })
    })
  })

  it('saves the connection once and clears the token input (token never stays in the renderer)', async () => {
    const bridge = installBridge()
    render(<HubConfigSyncSettings />)

    await screen.findByLabelText(/Owner token/)
    const tokenInput = screen.getByLabelText(/Owner token/) as HTMLInputElement
    const urlInput = screen.getByLabelText(/Hub 地址/) as HTMLInputElement

    fireEvent.change(urlInput, { target: { value: 'https://hub.example.com' } })
    fireEvent.change(tokenInput, { target: { value: 'tok-desktop-secret' } })
    fireEvent.click(screen.getByText('保存连接'))

    await waitFor(() => {
      expect(bridge.setConnection).toHaveBeenCalledWith({
        baseUrl: 'https://hub.example.com',
        token: 'tok-desktop-secret'
      })
    })
    await waitFor(() => {
      expect((screen.getByLabelText(/Owner token/) as HTMLInputElement).value).toBe('')
    })
  })

  it('shows history for a key and rolls back to the old value', async () => {
    const bridge = installBridge()
    render(<HubConfigSyncSettings />)

    await screen.findByText('查看历史')
    fireEvent.click(screen.getByText('查看历史'))
    expect(await screen.findByText(/#7 · 版本 4/)).toBeTruthy()
    fireEvent.click(screen.getByText('回滚到旧值'))

    await waitFor(() => {
      expect(bridge.putGlobal).toHaveBeenCalledWith({ key: 'model.name', value: 'hermes-small' })
    })
  })

  it('shows the two-choice conflict banner (same copy as web) and retries with my value', async () => {
    const bridge = installBridge({
      putOverride: vi
        .fn()
        .mockRejectedValueOnce(new Error('Hub config conflict on model.name: server is at version 9'))
        .mockResolvedValue({
          key: 'model.name',
          scope: 'channel',
          channel: 'desktop',
          updated_by: 'desktop:zhuxice',
          value: 'hermes-large',
          version: 10
        })
    })
    render(<HubConfigSyncSettings />)

    const buttons = await screen.findAllByRole('button', { name: '仅本端' })

    fireEvent.click(buttons[0]!)

    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByText(/版本冲突：generation.temperature 已在别处改过/)).toBeTruthy()

    fireEvent.click(screen.getByText('用我的覆盖'))
    await waitFor(() => {
      expect(bridge.putOverride).toHaveBeenCalledTimes(2)
    })
  })
})

import { expect, it, vi } from 'vitest'

const host = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn(),
  invoke: vi.fn().mockResolvedValue({ ok: true }),
  send: vi.fn(),
  sendSync: vi.fn((): unknown => ({})),
  on: vi.fn(),
  removeListener: vi.fn()
}))

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: host.exposeInMainWorld },
  ipcRenderer: {
    invoke: host.invoke,
    send: host.send,
    sendSync: host.sendSync,
    on: host.on,
    removeListener: host.removeListener
  },
  webFrame: {},
  webUtils: {}
}))

type HubBridge = {
  clearConnection: () => Promise<unknown>
  clearPendingWrite: (payload: unknown) => Promise<unknown>
  deleteOverride: (payload: unknown) => Promise<unknown>
  getChanges: (payload: unknown) => Promise<unknown>
  getEffective: () => Promise<unknown>
  getHistory: (payload: unknown) => Promise<unknown>
  getPendingWrites: () => Promise<unknown>
  getSecret: (payload: unknown) => Promise<unknown>
  getStatus: () => Promise<unknown>
  listSecrets: () => Promise<unknown>
  onChanged: (listener: (payload: unknown) => void) => () => void
  putGlobal: (payload: unknown) => Promise<unknown>
  putOverride: (payload: unknown) => Promise<unknown>
  putSecret: (payload: unknown) => Promise<unknown>
  replayPendingWrites: () => Promise<unknown>
  setConnection: (payload: unknown) => Promise<unknown>
  syncNow: () => Promise<unknown>
}

async function bridge(): Promise<HubBridge> {
  await import('./preload')
  const registration = host.exposeInMainWorld.mock.calls.find(([name]: [string]) => name === 'hermesDesktop')

  return (registration![1] as { hubConfigSync: HubBridge }).hubConfigSync
}

it('exposes hubConfigSync on window.hermesDesktop', async () => {
  const exposed = await bridge()

  expect(typeof exposed.getStatus).toBe('function')
  expect(typeof exposed.putGlobal).toBe('function')
  expect(typeof exposed.onChanged).toBe('function')
})

it('forwards Hub calls to hermes:hub-config:* channels, never to hermes:api', async () => {
  const exposed = await bridge()

  host.invoke.mockClear()

  await exposed.getStatus()
  await exposed.getEffective()
  await exposed.putGlobal({ key: 'model.name', value: 'hermes-large' })
  await exposed.putOverride({ key: 'model.name', value: 'hermes-light' })
  await exposed.deleteOverride({ key: 'model.name' })
  await exposed.getHistory({ key: 'model.name' })
  await exposed.getPendingWrites()
  await exposed.replayPendingWrites()
  await exposed.clearPendingWrite({ taskId: 'global:model.name' })
  await exposed.listSecrets()
  await exposed.putSecret({ provider: 'openai', api_key: 'sk-test' })

  const channels = host.invoke.mock.calls.map(([channel]: [string]) => channel)

  expect(channels).toEqual([
    'hermes:hub-config:get-status',
    'hermes:hub-config:get-effective',
    'hermes:hub-config:put-global',
    'hermes:hub-config:put-override',
    'hermes:hub-config:delete-override',
    'hermes:hub-config:get-history',
    'hermes:hub-config:get-pending-writes',
    'hermes:hub-config:replay-pending-writes',
    'hermes:hub-config:clear-pending-write',
    'hermes:hub-config:list-secrets',
    'hermes:hub-config:put-secret'
  ])
  expect(channels).not.toContain('hermes:api')
})

it('subscribes to hub-config changes and unsubscribes cleanly', async () => {
  const exposed = await bridge()
  const listener = vi.fn()

  const unsubscribe = exposed.onChanged(listener)

  expect(host.on).toHaveBeenCalledWith('hermes:hub-config:changed', listener)

  unsubscribe()

  expect(host.removeListener).toHaveBeenCalledWith('hermes:hub-config:changed', listener)
})

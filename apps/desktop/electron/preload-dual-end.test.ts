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

type DualEndBridge = {
  acceptHandover: (payload: unknown) => Promise<unknown>
  clearQueue: () => Promise<unknown>
  dismissHandoverRequest: () => Promise<unknown>
  enqueue: (payload: unknown) => Promise<unknown>
  getQueue: () => Promise<unknown>
  getStatus: () => Promise<unknown>
  onChanged: (listener: (payload: unknown) => void) => () => void
  replayQueue: () => Promise<unknown>
  requestHandover: () => Promise<unknown>
  sendChat: (payload: unknown) => Promise<unknown>
  setDeviceName: (payload: unknown) => Promise<unknown>
  switchToCloud: () => Promise<unknown>
  switchToLocal: () => Promise<unknown>
}

async function bridge(): Promise<DualEndBridge> {
  await import('./preload')
  const registration = host.exposeInMainWorld.mock.calls.find(([name]: [string]) => name === 'hermesDesktop')

  return (registration![1] as { dualEnd: DualEndBridge }).dualEnd
}

it('exposes dualEnd on window.hermesDesktop', async () => {
  const exposed = await bridge()

  expect(typeof exposed.getStatus).toBe('function')
  expect(typeof exposed.switchToCloud).toBe('function')
  expect(typeof exposed.switchToLocal).toBe('function')
  expect(typeof exposed.requestHandover).toBe('function')
  expect(typeof exposed.sendChat).toBe('function')
  expect(typeof exposed.onChanged).toBe('function')
})

it('forwards dual-end calls to hermes:dual-end:* channels, never to hermes:api', async () => {
  const exposed = await bridge()

  host.invoke.mockClear()

  await exposed.getStatus()
  await exposed.switchToCloud()
  await exposed.switchToLocal()
  await exposed.requestHandover()
  await exposed.acceptHandover({ to_device_id: 'device-b' })
  await exposed.dismissHandoverRequest()
  await exposed.sendChat({ task_id: 'task-1', thread_id: 'main', content: 'ping' })
  await exposed.getQueue()
  await exposed.enqueue({ task_id: 'task-1', thread_id: 'main', payload: { content: 'ping' } })
  await exposed.replayQueue()
  await exposed.clearQueue()
  await exposed.setDeviceName({ device_name: 'Johnson 的台式机' })

  const channels = host.invoke.mock.calls.map(([channel]: [string]) => channel)

  expect(channels).toEqual([
    'hermes:dual-end:get-status',
    'hermes:dual-end:switch-to-cloud',
    'hermes:dual-end:switch-to-local',
    'hermes:dual-end:request-handover',
    'hermes:dual-end:accept-handover',
    'hermes:dual-end:dismiss-handover-request',
    'hermes:dual-end:send-chat',
    'hermes:dual-end:get-queue',
    'hermes:dual-end:enqueue',
    'hermes:dual-end:replay-queue',
    'hermes:dual-end:clear-queue',
    'hermes:dual-end:set-device-name'
  ])
  expect(channels).not.toContain('hermes:api')
})

it('subscribes to dual-end changes and unsubscribes cleanly', async () => {
  const exposed = await bridge()
  const listener = vi.fn()

  const unsubscribe = exposed.onChanged(listener)

  expect(host.on).toHaveBeenCalledWith('hermes:dual-end:changed', listener)

  unsubscribe()

  expect(host.removeListener).toHaveBeenCalledWith('hermes:dual-end:changed', listener)
})

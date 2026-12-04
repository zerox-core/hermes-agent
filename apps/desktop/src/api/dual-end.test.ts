import { describe, expect, it, vi } from 'vitest'

import {
  isMainThreadReadOnly,
  onDualEndChanged,
  replayDualEndQueue,
  requestHandover,
  resolveSendTarget,
  sendDualEndChat,
  switchToCloud,
  switchToLocal,
  type DualEndBridge,
  type DualEndStatus
} from './dual-end'

function installBridge(overrides: Partial<DualEndBridge> = {}): DualEndBridge {
  const bridge: DualEndBridge = {
    getStatus: vi.fn(),
    switchToCloud: vi.fn(),
    switchToLocal: vi.fn(),
    requestHandover: vi.fn(),
    acceptHandover: vi.fn(),
    dismissHandoverRequest: vi.fn(),
    sendChat: vi.fn(),
    getQueue: vi.fn(),
    enqueue: vi.fn(),
    replayQueue: vi.fn(),
    clearQueue: vi.fn(),
    setDeviceName: vi.fn(),
    onChanged: vi.fn().mockImplementation(() => () => undefined),
    ...overrides
  }

  Object.defineProperty(window, 'hermesDesktop', {
    value: { dualEnd: bridge },
    configurable: true
  })

  return bridge
}

function status(overrides: Partial<DualEndStatus> = {}): DualEndStatus {
  return {
    thread_id: 'main',
    mode: 'cloud',
    default_mode: 'cloud',
    held_by_me: true,
    holder_device_id: 'device-a',
    lease: { lease_id: 'lease-1', version: 2, expires_at: 1800, holder_device_id: 'device-a', held_by_me: true },
    online: true,
    read_only: false,
    handover_requested_by: null,
    outgoing_handover_request: false,
    queued_count: 0,
    in_flight_paused: false,
    last_error: null,
    ...overrides
  }
}

describe('resolveSendTarget', () => {
  it('always routes project threads to local (decision 4)', () => {
    expect(resolveSendTarget(status(), 'project-alpha')).toBe('local')
    expect(resolveSendTarget(status({ mode: 'cloud' }), 'project-alpha')).toBe('local')
  })

  it('routes main + local mode to local', () => {
    expect(resolveSendTarget(status({ mode: 'local' }), 'main')).toBe('local')
  })

  it('routes main + cloud + held + online to cloud', () => {
    expect(resolveSendTarget(status(), 'main')).toBe('cloud')
  })

  it('routes main + cloud + not held to the offline queue (never drops)', () => {
    expect(resolveSendTarget(status({ held_by_me: false, read_only: true, holder_device_id: 'device-b' }), 'main')).toBe('queue')
  })

  it('routes main + cloud + offline to the queue', () => {
    expect(resolveSendTarget(status({ online: false }), 'main')).toBe('queue')
  })

  it('routes unknown status to local (safe default)', () => {
    expect(resolveSendTarget(null, 'main')).toBe('local')
  })
})

describe('isMainThreadReadOnly', () => {
  it('reflects the Hub lease state, not the send decision', () => {
    expect(isMainThreadReadOnly(status())).toBe(false)
    expect(isMainThreadReadOnly(status({ read_only: true }))).toBe(true)
    expect(isMainThreadReadOnly(null)).toBe(false)
  })
})

describe('bridge calls', () => {
  it('switchToCloud / switchToLocal / requestHandover go through the dualEnd bridge', async () => {
    const bridge = installBridge({
      switchToCloud: vi.fn().mockResolvedValue(status()),
      switchToLocal: vi.fn().mockResolvedValue(status({ mode: 'local', held_by_me: false, read_only: false })),
      requestHandover: vi.fn().mockResolvedValue(status({ outgoing_handover_request: true }))
    })

    await switchToCloud()
    await switchToLocal()
    const requested = await requestHandover()

    expect(bridge.switchToCloud).toHaveBeenCalledTimes(1)
    expect(bridge.switchToLocal).toHaveBeenCalledTimes(1)
    expect(bridge.requestHandover).toHaveBeenCalledTimes(1)
    expect(requested.outgoing_handover_request).toBe(true)
  })

  it('sendDualEndChat forwards task_id so the Hub can dedup on client_msg_id', async () => {
    const bridge = installBridge({
      sendChat: vi.fn().mockResolvedValue({ target: 'cloud', handled: true, task_id: 'task-9', result: { reply: 'pong' } })
    })

    const result = await sendDualEndChat({ task_id: 'task-9', thread_id: 'main', content: 'ping' })

    expect(result.target).toBe('cloud')
    expect(bridge.sendChat).toHaveBeenCalledWith({ task_id: 'task-9', thread_id: 'main', content: 'ping' })
  })

  it('replayDualEndQueue and onDualEndChanged return the bridge unsubscribe', async () => {
    const unsubscribe = vi.fn()
    const bridge = installBridge({
      replayQueue: vi.fn().mockResolvedValue({ replayed: ['task-1'], blocked: null, remaining: 0 }),
      onChanged: vi.fn().mockImplementation(() => unsubscribe)
    })

    const replayed = await replayDualEndQueue()

    expect(replayed).toEqual({ replayed: ['task-1'], blocked: null, remaining: 0 })
    expect(onDualEndChanged(() => undefined)).toBe(unsubscribe)
    expect(bridge.onChanged).toHaveBeenCalledTimes(1)
  })

  it('throws a clear error when the build has no dualEnd bridge', async () => {
    Object.defineProperty(window, 'hermesDesktop', { value: {}, configurable: true })

    await expect(switchToCloud()).rejects.toThrow(/no dualEnd bridge/)
  })
})

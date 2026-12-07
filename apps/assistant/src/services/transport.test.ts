import { describe, expect, it, vi } from 'vitest'

import type { LeaseSnapshot } from '../types/assistant'
import { LocalGatewayClient } from './gateway-client'
import { HubClient } from './hub-client'
import { AssistantTransport, resolveSessionRoute } from './transport'

const heldLease: LeaseSnapshot = { online: true, heldByMe: true, readOnly: false, holderDeviceId: 'desktop:self', lastError: null }
const readOnlyLease: LeaseSnapshot = { online: true, heldByMe: false, readOnly: true, holderDeviceId: 'android:pixel', lastError: null }

describe('resolveSessionRoute', () => {
  it('routes local sessions exclusively to local gateway even when cloud lease is read-only', () => {
    const decision = resolveSessionRoute({ sessionId: 's3', sessionEndpoint: 'local', lease: readOnlyLease })
    expect(decision).toEqual({ target: 'local', blockedByReadOnly: false, reason: 'local-session' })
  })

  it('blocks cloud main thread honestly when another device holds the lease', () => {
    const decision = resolveSessionRoute({ sessionId: 'main', sessionEndpoint: 'cloud', lease: readOnlyLease })
    expect(decision.blockedByReadOnly).toBe(true)
    expect(decision.reason).toBe('cloud-main-read-only')
  })

  it('routes cloud main thread to hub when lease is held locally', () => {
    const decision = resolveSessionRoute({ sessionId: 'main', sessionEndpoint: 'cloud', lease: heldLease })
    expect(decision.blockedByReadOnly).toBe(false)
    expect(decision.target).toBe('cloud')
  })
})

describe('AssistantTransport lazy local gateway invariant', () => {
  it('does not wake local gateway when sending a cloud message', async () => {
    const hub = new HubClient()
    const gateway = new LocalGatewayClient()
    const ensureSpy = vi.spyOn(gateway, 'ensureReady')
    const transport = new AssistantTransport(hub, gateway)

    const result = await transport.sendMessage({ sessionId: 'main', endpoint: 'cloud', content: '帮我总结今天的日程', lease: heldLease })
    expect(result.ok).toBe(true)
    expect(result.target).toBe('cloud')
    expect(ensureSpy).not.toHaveBeenCalled()
  })

  it('wakes local gateway lazily when sending in a local session', async () => {
    const hub = new HubClient()
    const gateway = new LocalGatewayClient()
    const ensureSpy = vi.spyOn(gateway, 'ensureReady')
    const transport = new AssistantTransport(hub, gateway)

    const result = await transport.sendMessage({ sessionId: 's3', endpoint: 'local', content: '整理下载目录', lease: readOnlyLease })
    expect(result.ok).toBe(true)
    expect(result.target).toBe('local')
    expect(ensureSpy).toHaveBeenCalledTimes(1)
  })
})

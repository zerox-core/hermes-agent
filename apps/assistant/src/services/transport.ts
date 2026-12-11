import type { EndpointKind, LeaseSnapshot } from '../types/assistant'
import { LocalGatewayClient } from './gateway-client'
import { HubClient } from './hub-client'

export interface RouteDecision {
  target: EndpointKind
  blockedByReadOnly: boolean
  reason: string
}

export function resolveSessionRoute(input: {
  sessionId: string | null
  sessionEndpoint: EndpointKind
  lease: LeaseSnapshot
}): RouteDecision {
  if (input.sessionEndpoint === 'local') {
    return { target: 'local', blockedByReadOnly: false, reason: 'local-session' }
  }
  const isMain = input.sessionId === 'main'
  if (isMain && input.lease.readOnly) {
    return { target: 'cloud', blockedByReadOnly: true, reason: 'cloud-main-read-only' }
  }
  return { target: 'cloud', blockedByReadOnly: false, reason: 'cloud-hub' }
}

export class AssistantTransport {
  readonly hub: HubClient
  readonly gateway: LocalGatewayClient

  constructor(hub = new HubClient(), gateway = new LocalGatewayClient()) {
    this.hub = hub
    this.gateway = gateway
  }

  async sendMessage(input: {
    sessionId: string
    endpoint: EndpointKind
    content: string
    lease: LeaseSnapshot
  }): Promise<{ ok: boolean; reply?: string; error?: string; target: EndpointKind }> {
    const decision = resolveSessionRoute({
      sessionId: input.sessionId,
      sessionEndpoint: input.endpoint,
      lease: input.lease
    })

    if (decision.blockedByReadOnly) {
      return { ok: false, target: 'cloud', error: '当前主助手由另一端持有（只读），请先点击“一键接管”。' }
    }

    if (decision.target === 'local') {
      const reply = await this.gateway.sendLocalChat({ sessionId: input.sessionId, content: input.content })
      return { ok: true, target: 'local', reply }
    }

    const res = await this.hub.sendChat({
      threadId: input.sessionId === 'main' ? 'main' : input.sessionId,
      content: input.content,
      taskId: `msg_${Date.now()}`,
      baseRevision: input.lease.heldByMe ? input.lease.version : undefined
    })
    return { ok: true, target: 'cloud', reply: res.content }
  }
}

import type { LocalGatewaySnapshot } from '../types/assistant'
import { invokeNative, isTauriRuntime } from './tauri-bridge'

export class LocalGatewayClient {
  private snapshot: LocalGatewaySnapshot = {
    running: false,
    endpointUrl: null,
    cachedLauncherPath: null,
    lastProbeMs: null
  }

  getSnapshot(): LocalGatewaySnapshot {
    return this.snapshot
  }

  async ensureReady(): Promise<LocalGatewaySnapshot> {
    if (isTauriRuntime()) {
      this.snapshot = await invokeNative<LocalGatewaySnapshot>('lazy_ensure_local_gateway')
      return this.snapshot
    }
    this.snapshot = {
      running: true,
      endpointUrl: 'http://127.0.0.1:64273',
      cachedLauncherPath: 'cached://hermes-launcher',
      lastProbeMs: 12
    }
    return this.snapshot
  }

  async sendLocalChat(payload: { sessionId: string; content: string }): Promise<string> {
    const ready = await this.ensureReady()
    if (isTauriRuntime() && ready.endpointUrl) {
      const res = await invokeNative<{ content?: string }>('local_gateway_chat', {
        sessionId: payload.sessionId,
        content: payload.content
      })
      return res.content ?? '本地网关已处理。'
    }
    return `已在本地隐私会话中处理「${payload.content.slice(0, 28)}」，数据仅留本机，不上传云端。`
  }
}

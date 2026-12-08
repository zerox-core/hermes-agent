interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>
}

interface TauriEventApi {
  listen: <T>(event: string, handler: (ev: { payload: T }) => void) => Promise<() => void>
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals
    __TAURI__?: {
      core?: TauriInternals
      event?: TauriEventApi
    }
  }
}

function getInvoke(): TauriInternals['invoke'] | null {
  if (typeof window === 'undefined') return null
  if (typeof window.__TAURI__?.core?.invoke === 'function') {
    return window.__TAURI__.core.invoke
  }
  if (typeof window.__TAURI_INTERNALS__?.invoke === 'function') {
    return window.__TAURI_INTERNALS__.invoke
  }
  return null
}

export function isTauriRuntime(): boolean {
  return getInvoke() !== null
}

export async function invokeNative<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const fn = getInvoke()
  if (!fn) {
    throw new Error(`Native command "${cmd}" is unavailable in browser preview mode`)
  }
  return fn<T>(cmd, args)
}

export async function listenNative<T>(event: string, handler: (payload: T) => void): Promise<() => void> {
  const listen = typeof window !== 'undefined' ? window.__TAURI__?.event?.listen : undefined
  if (typeof listen !== 'function') {
    throw new Error(`Native event listener for "${event}" is unavailable in browser preview mode`)
  }
  return listen<T>(event, ev => handler(ev.payload))
}

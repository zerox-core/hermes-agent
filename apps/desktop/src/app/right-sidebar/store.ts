import { atom } from 'nanostores'

import { persistBoolean, persistString, storedBoolean, storedString } from '@/lib/storage'
import { modeBound } from '@/store/interface-mode'

const TAKEOVER_KEY = 'hermes.desktop.terminalTakeover'

// Simple mode rests the terminal closed without touching this preference; ⌃`
// still brings it up for the session.
const $terminalTakeoverPref = atom(storedBoolean(TAKEOVER_KEY, false))

$terminalTakeoverPref.subscribe(active => persistBoolean(TAKEOVER_KEY, active))

export const $terminalTakeover = modeBound('terminalOpen', $terminalTakeoverPref, active =>
  $terminalTakeoverPref.set(active)
)

export const setTerminalTakeover = (active: boolean) => $terminalTakeover.set(active)

/**
 * 右侧栏模式：助手 / 工作台（§1 原型 `#inspector` 的模式切换，默认助手）。
 * 纯本机界面偏好（`hermes.desktop.*`），不进 Hub 配置同步。
 */
export type RightSidebarMode = 'assistant' | 'workbench'

const RIGHT_SIDEBAR_MODE_KEY = 'hermes.desktop.rightSidebarMode'

const $rightSidebarModePref = atom<RightSidebarMode>(
  storedString(RIGHT_SIDEBAR_MODE_KEY) === 'workbench' ? 'workbench' : 'assistant'
)

$rightSidebarModePref.subscribe(mode => persistString(RIGHT_SIDEBAR_MODE_KEY, mode))

export const $rightSidebarMode = $rightSidebarModePref

export const setRightSidebarMode = (mode: RightSidebarMode) => $rightSidebarModePref.set(mode)

/** A command queued to run in the embedded terminal. The terminal pane flushes
 *  (and clears) it once its session is live, so a value set before the pane
 *  mounts still runs. Cleared after flush so a later remount can't replay it. */
export const $terminalInjection = atom<null | string>(null)

/** Open the terminal pane and run a command in it. Used to disconnect external
 *  (CLI-managed) providers, which Hermes can't clear via the API — the user
 *  sees exactly what runs instead of Hermes silently deleting their creds. */
export const runInTerminal = (command: string) => {
  const trimmed = command.trim()

  if (!trimmed) {
    return
  }

  setTerminalTakeover(true)
  $terminalInjection.set(trimmed)
}

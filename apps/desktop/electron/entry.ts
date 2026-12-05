import { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { app, BrowserWindow, ipcMain, safeStorage } from 'electron'

import { resolveDesktopHermesHome } from './data-paths'
import { registerHubConfigSyncIpc } from './hub-config-sync-ipc'
import { registerDualEndSwitchIpc } from './dual-end-switch-ipc'
import { releasePackagedWorkingDirectory } from './packaged-working-directory'
import { readDesktopLaunchConfig } from './renderer-heap-flags'
import { restoreUserProxyEnv } from './updater/system-proxy-env'
import { wslgLaunchArgs } from './wslg-launch'
import { spawnWslgLaunch } from './wslg-launch-process'
import { registerHubMemorySyncIpc } from './hub-memory-sync-ipc' // §3：放 import 块末尾，与 §2 的 import 插入点错开锚点

// A Desktop relaunched by an update (any rung: hand-off script, staged updater,
// Start-Process) must not keep the system proxy the update's children were given.
restoreUserProxyEnv(process.env)

// `hermes desktop` asks this binary whether Chromium's namespace sandbox starts under the host's
// AppArmor policy (#130177). Chromium creates its sandboxed zygote before any JS runs, so reaching
// this line answers yes; exit before any window, single-instance lock, backend or relaunch.
if (process.argv.includes('--hermes-sandbox-probe')) {
  process.exit(0)
}

// Run before main creates windows/IME integrations or spawns resident helpers.
// Closing Hermes cannot release a CWD inherited by an out-of-tree process.
releasePackagedWorkingDirectory(app.isPackaged || Boolean(process.env.HERMES_DESKTOP_IS_PACKAGED))

function configuredElectronFlags(env: NodeJS.ProcessEnv): string[] {
  // Resolve the home exactly like main.ts does, through the shared resolver:
  // HERMES_DATA_DIR_SUFFIX channel installs and profiles/-rooted HERMES_HOME
  // values must pick the same config.yaml before the relaunch and inside the
  // app, or desktop.electron_flags silently never reaches the relaunch.
  const home = resolveDesktopHermesHome({
    home: os.homedir(),
    env,
    // Linux-only pre-launch path; the win32 legacy-migration probe is never
    // consulted on posix, so its directoryExists callback is not needed here.
    directoryExists: () => false,
    readWindowsHome: () => null
  })

  try {
    return readDesktopLaunchConfig(readFileSync(path.join(home, 'config.yaml'), 'utf8')).electronFlags
  } catch {
    return []
  }
}

const linux = process.platform === 'linux'
const electronFlags = linux ? configuredElectronFlags(process.env) : []

// True only when the NVIDIA proprietary kernel module is loaded
// (not nouveau, not the open kernel module, not WSL's dxg passthrough).
function hasNvidiaProprietaryDriver() {
  if (process.platform !== 'linux') {
    return false
  }

  try {
    const version = readFileSync('/proc/driver/nvidia/version', 'utf8') || ''

    return !/Open Kernel Module/.test(version)
  } catch {
    return false // no nvidia driver on this box
  }
}

const args = wslgLaunchArgs(
  process.argv.slice(1),
  process.env,
  process.platform,
  electronFlags,
  hasNvidiaProprietaryDriver()
)

if (args) {
  // Keep the launcher alive until the child exits: the dev script's concurrently must not
  // tear down Vite during this handoff. No backend, windows or single-instance
  // lock are created in this parent. The child has an explicit platform flag,
  // so it goes straight into main on its first pass.
  const child = spawnWslgLaunch(args)

  child.once('error', error => {
    console.error('[hermes] Wayland ozone launch failed:', error)
    app.exit(1)
  })
  child.once('exit', code => app.exit(code ?? 1))

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => child.kill(signal))
  }
} else {
  await import('./main')

  // Hermes 记忆互通 §3（桌面线）：Hub 记忆 IPC 接线，与配置同步共用
  // 同一份 Hub 连接（hub-config.json / hub-config-token.json）。
  // 未配置 Hub 地址/token 时服务保持停用，不影响启动。
  // 注：接线放在配置同步接线之前（顺序无关），只为与 main 的 §2 接线
  // 插入点错开锚点、避免三方合并冲突。
  const hubMemorySync = registerHubMemorySyncIpc({
    ipcMain,
    userDataDir: app.getPath('userData'),
    safeStorage,
    onLog: message => console.error(message)
  })

  void app.whenReady().then(() => hubMemorySync.start())

  // Hermes 配置同步 Phase 2（桌面线）：Hub IPC 接线。main.ts 是约 690KB
  // 的单文件，GitHub MCP 没有 patch 接口，本轮不整文件重写；bundle 的
  // 真正入口就是本文件（见 scripts/bundle-electron-main.mjs 的 entryPoints），
  // 所以接线落在这里：只注册 IPC、启动 SSE，同步逻辑全在 hub-config-sync*.ts。
  // 后续可把下面这段原样搬进 main.ts 的 registerMachineUiPreferences 旁，
  // 行为不变。未配置 Hub 地址/token 时服务保持停用，不影响启动。
  const hubConfigSync = registerHubConfigSyncIpc({
    ipcMain,
    broadcast: payload => {
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('hermes:hub-config:changed', payload)
      }
    },
    userDataDir: app.getPath('userData'),
    safeStorage,
    onLog: message => console.error(message)
  })

  void app.whenReady().then(() => hubConfigSync.start())

  // Hermes 云/本地双端切换 §2（桌面线）：租约状态机 IPC 接线。
  // 与 hub-config-sync 接线同款：只注册 IPC、启动状态机，逻辑全在
  // dual-end-switch*.ts / dual-end-queue.ts。未配置 Hub 地址/token
  // 时服务保持停用，不影响启动；首次打开默认端跟随已同步的
  // runtime.default_mode（决定 5），切换本身不写该全局键。
  const dualEndSwitch = registerDualEndSwitchIpc({
    ipcMain,
    broadcast: status => {
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send('hermes:dual-end:changed', status)
      }
    },
    userDataDir: app.getPath('userData'),
    safeStorage,
    onLog: message => console.error(message)
  })

  void app.whenReady().then(() => dualEndSwitch.start())
}

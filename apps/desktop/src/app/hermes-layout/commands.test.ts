// Hermes 桌面 §1.5 / §1.1 — 命令面板入口路由与模型双读单测。
//
// 命令面板六入口必须复用上游已验证的路由（app/routes.ts）：
// Skills → /capabilities，Cron → /cron，Agents → /agents，
// 网关 → /messaging，Starmap → /starmap，设置 → /settings。
// 模型双读：readHubConfigValueDual 在无 Hub 桥时回退 gateway
//（测试环境无 window.hermesDesktop 桥，走注入的 fake 旧读）。

import { describe, expect, it } from 'vitest'

import { APP_ROUTES } from '@/app/routes'
import { readHubConfigValueDual } from '@/api/hub-config'

import { HERMES_LAYOUT_COMMAND_ROUTES } from './CommandPaletteEntry'

describe('命令面板入口路由复用上游', () => {
  it('六个入口全部是上游 APP_ROUTES 里已有的路径', () => {
    const upstreamPaths = new Set(APP_ROUTES.map(route => route.path))

    for (const path of Object.values(HERMES_LAYOUT_COMMAND_ROUTES)) {
      expect(upstreamPaths.has(path)).toBe(true)
    }
  })

  it('映射表与定稿一致', () => {
    expect(HERMES_LAYOUT_COMMAND_ROUTES).toEqual({
      agents: '/agents',
      capabilities: '/capabilities',
      cron: '/cron',
      gateway: '/messaging',
      settings: '/settings',
      starmap: '/starmap'
    })
  })
})

describe('模型双读回退 gateway', () => {
  it('无 Hub 桥时读 gateway 旧接口的值', async () => {
    const result = await readHubConfigValueDual('model.name', {
      getGatewayModelInfo: async () => ({ model: 'hermes-large', provider: 'nous' })
    })

    expect(result.source).toBe('gateway')
    expect(result.value).toBe('hermes-large')
  })

  it('无 Hub 桥时 model.provider 同样回退 gateway', async () => {
    const result = await readHubConfigValueDual('model.provider', {
      getGatewayModelInfo: async () => ({ model: 'hermes-large', provider: 'nous' })
    })

    expect(result.source).toBe('gateway')
    expect(result.value).toBe('nous')
  })
})

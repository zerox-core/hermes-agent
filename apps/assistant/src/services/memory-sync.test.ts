import { describe, expect, it } from 'vitest'

import {
  distillProjectActivity,
  partitionExpiredAndActive,
  sanitizeForCloudMemory,
  type ActivityCacheEntry
} from './memory-sync'

describe('memory-sync', () => {
  it('redacts API keys, Bearer tokens, and private keys before cloud upload', () => {
    const raw =
      'Token is Bearer abcdef1234567890 and key sk-proj1234567890abcdef, api_key=supersecret999'
    const cleaned = sanitizeForCloudMemory(raw)
    expect(cleaned).not.toContain('abcdef1234567890')
    expect(cleaned).not.toContain('sk-proj1234567890abcdef')
    expect(cleaned).not.toContain('supersecret999')
    expect(cleaned).toContain('[已脱敏')
  })

  it('skips trivial banter turns without tool calls', () => {
    const res = distillProjectActivity({
      projectSlug: 'hermes-agent',
      projectName: 'hermes-agent',
      sessionId: 's1',
      userText: '好的',
      assistantText: '收到，没问题。',
      toolCount: 0
    })
    expect(res).toBeNull()
  })

  it('distills substantive project turns into Muse-style activity cards with deterministic clientId', () => {
    const now = 1_700_000_000_000
    const res = distillProjectActivity({
      projectSlug: 'hermes-agent',
      projectName: 'hermes-agent',
      sessionId: 's1',
      sessionTitle: '对齐云端 Hub 协议',
      userText: '把桌面端和云端 Hub 协议对齐',
      assistantText: '已完成 /chat 和 /api/lease 协议对齐，并在控制中心新增测试连接按钮。所有 8 项单元测试通过。',
      toolCount: 3,
      nowMs: now,
      ttlHours: 72
    })
    expect(res).not.toBeNull()
    expect(res?.title).toBe('对齐云端 Hub 协议')
    expect(res?.clientId.startsWith('desktop:ephemeral:hermes-agent:')).toBe(true)
    expect(res?.expiresAt).toBe(now + 72 * 3600 * 1000)
  })

  it('partitions expired and over-cap entries while preserving pinned entries', () => {
    const now = 10_000
    const entries: ActivityCacheEntry[] = [
      {
        id: 'pinned-old',
        clientId: 'c1',
        hubEntryId: '1',
        projectSlug: 'p1',
        projectName: 'p1',
        sessionId: 's1',
        title: '固化记录',
        summary: '永久保留',
        createdAt: 100,
        expiresAt: 200,
        pinned: true,
        syncStatus: 'synced'
      },
      {
        id: 'expired-1',
        clientId: 'c2',
        hubEntryId: '2',
        projectSlug: 'p1',
        projectName: 'p1',
        sessionId: 's1',
        title: '已过期',
        summary: '应归档',
        createdAt: 500,
        expiresAt: 9_000,
        pinned: false,
        syncStatus: 'synced'
      },
      {
        id: 'live-newest',
        clientId: 'c3',
        hubEntryId: '3',
        projectSlug: 'p1',
        projectName: 'p1',
        sessionId: 's1',
        title: '最新',
        summary: '保留',
        createdAt: 9_500,
        expiresAt: 20_000,
        pinned: false,
        syncStatus: 'synced'
      },
      {
        id: 'live-overflow',
        clientId: 'c4',
        hubEntryId: '4',
        projectSlug: 'p1',
        projectName: 'p1',
        sessionId: 's1',
        title: '超上限',
        summary: '超出 maxActive=1 应被回收',
        createdAt: 8_000,
        expiresAt: 20_000,
        pinned: false,
        syncStatus: 'synced'
      }
    ]

    const { active, expired } = partitionExpiredAndActive(entries, now, 1)
    expect(active.map(x => x.id)).toEqual(['live-newest', 'pinned-old'])
    expect(expired.map(x => x.id)).toEqual(['live-overflow', 'expired-1'])
  })
})

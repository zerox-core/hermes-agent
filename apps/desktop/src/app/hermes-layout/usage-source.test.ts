// Hermes 桌面 §1.6 — usage-source 单测。
// 覆盖：本地计数累计、无数据返回 null（不编数）、热力格只画真实
// 数据（无伪随机填充）、53×7 结构、未来日期不画数据、Hub 留口。

import { describe, expect, it } from 'vitest'

import {
  HEATMAP_COLUMNS,
  HEATMAP_ROWS,
  HEATMAP_VIEWBOX,
  HubTokenUsageSource,
  LocalTokenUsageSource,
  buildHeatmapCells,
  toLocalDateString
} from './usage-source'

function memoryStorage() {
  const mem = new Map<string, string>()

  return {
    getItem: (key: string) => mem.get(key) ?? null,
    setItem: (key: string, value: string) => {
      mem.set(key, value)
    }
  }
}

describe('LocalTokenUsageSource', () => {
  it('无记录返回 null，不编 0 以外的数字', () => {
    const source = new LocalTokenUsageSource(memoryStorage())

    expect(source.getDay('2026-12-04')).toBeNull()
    expect(source.getRecentDays(7)).toEqual([])
  })

  it('同日多 turn 累计，不同日分开记', () => {
    const source = new LocalTokenUsageSource(memoryStorage())
    const day = new Date(2026, 11, 4, 10, 0, 0)
    const nextDay = new Date(2026, 11, 5, 10, 0, 0)

    source.recordTurn({ cached: 10, input: 100, output: 50 }, day)
    source.recordTurn({ input: 200, output: 25 }, day)
    source.recordTurn({ input: 7 }, nextDay)

    expect(source.getDay('2026-12-04')).toEqual({
      cached: 10,
      date: '2026-12-04',
      input: 300,
      output: 75
    })
    expect(source.getDay('2026-12-05')).toEqual({
      cached: 0,
      date: '2026-12-05',
      input: 7,
      output: 0
    })
  })

  it('损坏的本地账本当作空账本，不阻塞面板', () => {
    const storage = memoryStorage()
    storage.setItem('hermes:layout:token-usage:v1', '{not json')
    const source = new LocalTokenUsageSource(storage)

    expect(source.getDay('2026-12-04')).toBeNull()
  })
})

describe('buildHeatmapCells', () => {
  it('53 周 × 7 天，视口 634×82', () => {
    const cells = buildHeatmapCells([], new Date(2026, 11, 4))

    expect(cells).toHaveLength(HEATMAP_COLUMNS * HEATMAP_ROWS)
    expect(HEATMAP_VIEWBOX).toBe('0 0 634 82')
  })

  it('无数据时全为 0 级：不填伪随机数', () => {
    const cells = buildHeatmapCells([], new Date(2026, 11, 4))

    expect(cells.every(cell => cell.level === 0)).toBe(true)
    expect(cells.filter(cell => cell.future).length).toBeGreaterThan(0)
    expect(cells.filter(cell => cell.future).every(cell => cell.tokens === 0)).toBe(true)
  })

  it('只有真实有记录的天才有 level', () => {
    const today = new Date(2026, 11, 4)
    const key = toLocalDateString(today)
    const cells = buildHeatmapCells(
      [{ cached: 0, date: key, input: 1000, output: 500 }],
      today
    )
    const todayCell = cells.find(cell => cell.date === key)
    const otherCells = cells.filter(cell => cell.date !== key && !cell.future)

    expect(todayCell?.level).toBeGreaterThan(0)
    expect(todayCell?.tokens).toBe(1500)
    expect(otherCells.every(cell => cell.level === 0)).toBe(true)
  })
})

describe('HubTokenUsageSource', () => {
  it('Hub 无用量端点时返回空，不编数据', () => {
    const source = new HubTokenUsageSource()

    expect(source.getDay('2026-12-04')).toBeNull()
    expect(source.getRecentDays(7)).toEqual([])
    expect(source.sourceLabel).toContain('/api/usage/daily')
  })
})

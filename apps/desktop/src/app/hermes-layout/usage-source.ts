// Hermes 桌面 §1.6 — Token 用量数据源（本地计数先行，Hub 口径留口）。
//
// 核对结论（2026-12-04，main d575f189）：
// - Hub（zeroxcore-archive apps/hub，main 8e337e06）没有每日用量端点：
//   hub/endpoints.py 只有端点分组管理（/endpoints/api/*），config_sync.py
//   只有配置同步；全仓无 /api/usage 之类的用量路由。
// - 桌面也只有会话级上下文用量：app/shell/context-usage-panel.tsx 的
//   UsageStats 是 context_used / context_max（当前上下文窗口占用），
//   不是日累计 token 总量；store/desktop-metrics.ts 是产品埋点，不是
//   token 账本。
// 所以原型里的 1,284,930 / 8,642,180 等数字是演示假数，本层不许编：
// 没有数据时面板显示“暂无用量记录”，热力格只画真实有数据的天，
// 其余为 0 级（原型用 Math.sin 伪随机填格的做法在这里是明确禁止的）。
//
// 本地计数：LocalTokenUsageSource 把每次 turn 的 input/output/cached
// token 数按本地日汇总进 localStorage（hermes:layout:token-usage:v1），
// 键是本地日期。turn 的计数由调用方喂入（recordTurn）；
// 接入点见 docs/hermes-ui-layout.md §“用量口径待接”。
// Hub 口径：HubTokenUsageSource 是留口实现——Hub 一旦提供
// GET /api/usage/daily（建议形态见 HUB_USAGE_ENDPOINT_SPEC），
// 把它换成真正的 Hub 客户端即可，面板与热力图不用改。

import type { HeatCell, UsageDay } from './types'

export const LOCAL_USAGE_STORAGE_KEY = 'hermes:layout:token-usage:v1'

/** 热力图 SVG 视口（原型 .u-grid：53 列 × 12px = 634，7 行 × 12px = 82）。 */
export const HEATMAP_VIEWBOX = '0 0 634 82'
export const HEATMAP_COLUMNS = 53
export const HEATMAP_ROWS = 7
export const HEATMAP_CELL = 10
export const HEATMAP_GAP = 12

/** 需要 Hub 提供的用量端点（目前不存在，先留口，不编数据）。 */
export const HUB_USAGE_ENDPOINT_SPEC =
  'GET /api/usage/daily?from=YYYY-MM-DD&to=YYYY-MM-DD → { days: [{ date, input, output, cached }] }（owner token 鉴权，与 /api/config 同源）'

export interface TokenUsageSource {
  /** 某日用量；无记录返回 null（不是 0——0 与“无数据”要区分）。 */
  getDay(date: string): UsageDay | null
  /** 最近 n 天（含今天），按日期升序；缺失的天不补 0，由调用方画 0 级。 */
  getRecentDays(days: number): UsageDay[]
  /** 数据来源说明（面板空态与文档用）。 */
  readonly sourceLabel: string
}

export interface TurnUsage {
  cached?: number
  input: number
  output?: number
}

export function toLocalDateString(date: Date): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')

  return `${year}-${month}-${day}`
}

function emptyDay(date: string): UsageDay {
  return { cached: 0, date, input: 0, output: 0 }
}

type StoredUsage = Record<string, { cached?: number; input?: number; output?: number }>

function parseStored(raw: string | null): StoredUsage {
  if (!raw) {
    return {}
  }

  try {
    const parsed: unknown = JSON.parse(raw)

    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as StoredUsage
    }
  } catch {
    // 损坏的本地账本当作空账本，不阻塞面板。
  }

  return {}
}

/** 本地计数：localStorage 账本 + 内存缓存（同 tab 多次写不重复读盘）。 */
export class LocalTokenUsageSource implements TokenUsageSource {
  readonly sourceLabel = '本地计数（Hub 用量口径待接）'

  private cache: StoredUsage | null = null
  private readonly storage: Pick<Storage, 'getItem' | 'setItem'>

  constructor(storage?: Pick<Storage, 'getItem' | 'setItem'>) {
    // 注入式 storage：测试传内存 fake；渲染器默认 localStorage。
    // SSR/无 storage 环境传 undefined 时退化为纯内存账本。
    this.storage =
      storage ??
      (typeof localStorage !== 'undefined'
        ? localStorage
        : (() => {
            const mem = new Map<string, string>()

            return {
              getItem: (key: string) => mem.get(key) ?? null,
              setItem: (key: string, value: string) => {
                mem.set(key, value)
              }
            }
          })())
  }

  getDay(date: string): UsageDay | null {
    const entry = this.read()[date]

    if (!entry) {
      return null
    }

    return {
      cached: entry.cached ?? 0,
      date,
      input: entry.input ?? 0,
      output: entry.output ?? 0
    }
  }

  getRecentDays(days: number): UsageDay[] {
    const stored = this.read()
    const out: UsageDay[] = []
    const today = new Date()

    for (let i = days - 1; i >= 0; i--) {
      const date = new Date(today)
      date.setDate(today.getDate() - i)
      const key = toLocalDateString(date)
      const entry = stored[key]

      if (entry) {
        out.push({
          cached: entry.cached ?? 0,
          date: key,
          input: entry.input ?? 0,
          output: entry.output ?? 0
        })
      }
    }

    return out
  }

  /**
   * 记一 turn 的用量（调用方在 turn 结算时喂入真实 token 数）。
   * 不做任何估算：拿不到真实数就别调，面板宁可空着也不编。
   */
  recordTurn(turn: TurnUsage, at = new Date()): UsageDay {
    const key = toLocalDateString(at)
    const stored = this.read()
    const prev = stored[key] ?? {}

    const next = {
      cached: (prev.cached ?? 0) + (turn.cached ?? 0),
      input: (prev.input ?? 0) + turn.input,
      output: (prev.output ?? 0) + (turn.output ?? 0)
    }

    stored[key] = next
    this.cache = stored

    try {
      this.storage.setItem(LOCAL_USAGE_STORAGE_KEY, JSON.stringify(stored))
    } catch {
      // localStorage 写满/被拒：内存账本仍可用，本次会话内面板正常。
    }

    return { date: key, ...next }
  }

  private read(): StoredUsage {
    if (this.cache) {
      return this.cache
    }

    let raw: string | null = null

    try {
      raw = this.storage.getItem(LOCAL_USAGE_STORAGE_KEY)
    } catch {
      raw = null
    }

    this.cache = parseStored(raw)

    return this.cache
  }
}

/**
 * Hub 口径留口：Hub 尚无用量端点（见文件头核对结论），
 * 所以现阶段永远返回 null，由调用方显示空态。
 * 端点上线后把这里换成真正的 Hub 客户端（走 preload 的
 * hubConfigSync 桥，不在渲染器拼 token），面板不用改。
 */
export class HubTokenUsageSource implements TokenUsageSource {
  readonly sourceLabel = `Hub 用量口径待接（需要 ${HUB_USAGE_ENDPOINT_SPEC}）`

  // 参数与 TokenUsageSource 契约一致：调用方按签名传日期/天数。Hub 侧还没有
  // 用量端点，这里恒返回空——但签名不能省，否则不满足接口（tsc 会报参数个数不符）。
  getDay(_date: string): UsageDay | null {
    return null
  }

  getRecentDays(_days: number): UsageDay[] {
    return []
  }
}

/** 用量分级：0 = 无数据；1..4 按当日总量占区间最大值的比例。 */
export function usageLevel(tokens: number, maxTokens: number): 0 | 1 | 2 | 3 | 4 {
  if (tokens <= 0 || maxTokens <= 0) {
    return 0
  }

  const ratio = tokens / maxTokens

  if (ratio > 0.75) {
    return 4
  }

  if (ratio > 0.5) {
    return 3
  }

  if (ratio > 0.25) {
    return 2
  }

  return 1
}

export function dayTotal(day: UsageDay): number {
  return day.input + day.output + day.cached
}

/**
 * 53 周 × 7 天热力格（纯函数）。
 * 锚点：今天所在的周为最后一列；开始日 = 今天 - weekday - 52 周。
 * 只有 source 里真实有记录的天才有 level；未来日期标 future，
 * 不画数据（原型把未来格画透明的做法保留，但不填伪随机数）。
 */
export function buildHeatmapCells(
  days: readonly UsageDay[],
  today = new Date()
): HeatCell[] {
  const byDate = new Map(days.map(day => [day.date, dayTotal(day)]))
  const max = Math.max(0, ...byDate.values())
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const start = new Date(end)
  start.setDate(end.getDate() - end.getDay() - 52 * 7)

  const cells: HeatCell[] = []

  for (let col = 0; col < HEATMAP_COLUMNS; col++) {
    for (let row = 0; row < HEATMAP_ROWS; row++) {
      const date = new Date(start)
      date.setDate(start.getDate() + col * 7 + row)
      const key = toLocalDateString(date)
      const future = date.getTime() > end.getTime()
      const tokens = future ? 0 : (byDate.get(key) ?? 0)

      cells.push({
        date: key,
        future,
        level: future ? 0 : usageLevel(tokens, max),
        tokens
      })
    }
  }

  return cells
}

export function emptyUsageDay(date: string): UsageDay {
  return emptyDay(date)
}

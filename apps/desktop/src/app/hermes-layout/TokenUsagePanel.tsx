// Hermes 桌面 §1.6 — Token 用量面板（今日/本周 + 热力图）。
//
// 挂载规则（回归坑 #1 的修复点）：本组件只在新空白会话由调用方
// 条件渲染（{visible && <TokenUsagePanel/>}）；visible=false 时
// 返回 null（双保险），绝不用 CSS display:none 藏面板。
// 下方不再加上下文/配额/同步行（§1.6 明确要求去掉）。
// 数据：调用方传 TokenUsageSource（本地计数先行，Hub 口径待接）；
// 无记录时显示空态，不编演示数字。

import { useMemo, useState } from 'react'

import { TokenHeatmap } from './TokenHeatmap'
import { buildHeatmapCells, dayTotal } from './usage-source'
import type { TokenUsageSource } from './usage-source'
import type { UsageDay } from './types'

export interface TokenUsagePanelProps {
  /** 调用方按 shouldShowUsage() 算好；false 时本组件返回 null。 */
  visible: boolean
  source: TokenUsageSource
  today?: Date
}

type Range = 'today' | 'week'

function compact(n: number): string {
  if (n >= 1_000_000) {
    return `${(n / 1_000_000).toFixed(2)}M`
  }

  if (n >= 1_000) {
    return `${Math.round(n / 1_000)}K`
  }

  return String(n)
}

export function TokenUsagePanel({ source, today = new Date(), visible }: TokenUsagePanelProps) {
  const [range, setRange] = useState<Range>('today')

  const days = useMemo(() => source.getRecentDays(371), [source])
  const cells = useMemo(() => buildHeatmapCells(days, today), [days, today])
  const hasData = days.length > 0

  if (!visible) {
    return null
  }

  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const todayDay: UsageDay | null = source.getDay(todayKey)
  const weekDays = days.slice(-7)
  const sum = (list: UsageDay[]) => list.reduce((acc, day) => acc + dayTotal(day), 0)
  const shown: UsageDay[] = range === 'today' ? (todayDay ? [todayDay] : []) : weekDays
  const total = sum(shown)
  const input = shown.reduce((acc, day) => acc + day.input, 0)
  const output = shown.reduce((acc, day) => acc + day.output, 0)
  const cached = shown.reduce((acc, day) => acc + day.cached, 0)

  const segments = total > 0
    ? [
        { color: '#cf6b4a', label: '输入', value: input, width: (input / total) * 100 },
        { color: '#e2b078', label: '输出', value: output, width: (output / total) * 100 },
        { color: '#9aa48c', label: '缓存命中', value: cached, width: (cached / total) * 100 }
      ]
    : []

  return (
    <section aria-label="Token 用量统计" className="hl-usage">
      <div className="hl-u-head">
        <h2 className="hl-u-title">Token 用量</h2>
        <div aria-label="用量范围切换" className="hl-u-seg" role="group">
          {(['today', 'week'] as const).map(value => (
            <button
              key={value}
              aria-pressed={range === value}
              className={range === value ? 'hl-u-seg-on' : ''}
              onClick={() => setRange(value)}
              type="button"
            >
              {value === 'today' ? '今日' : '本周'}
            </button>
          ))}
        </div>
      </div>

      {!hasData ? (
        <p className="hl-u-empty" role="status">
          暂无用量记录（{source.sourceLabel}）。本地计数已就绪：turn 结算时
          喂入真实 token 数即开始累计；Hub 口径待 Hub 提供用量端点后切换，
          本面板不展示演示数字。
        </p>
      ) : (
        <>
          <div className="hl-u-total">
            <span className="hl-u-num">{total.toLocaleString('en-US')}</span>
            <span className="hl-u-unit">tokens</span>
            <span className="hl-u-date">
              {range === 'today'
                ? `${today.getMonth() + 1}月${today.getDate()}日`
                : '最近 7 天'}
            </span>
          </div>
          <div
            aria-label={`用量构成：输入 ${Math.round(((input / (total || 1)) * 100))}%，输出 ${Math.round(((output / (total || 1)) * 100))}%，缓存命中 ${Math.round(((cached / (total || 1)) * 100))}%`}
            className="hl-u-stack"
            role="img"
          >
            {segments.map(segment => (
              <i
                key={segment.label}
                style={{ background: segment.color, width: `${segment.width}%` }}
              />
            ))}
          </div>
          <div className="hl-u-legend">
            {segments.map(segment => (
              <span key={segment.label} className="hl-u-lg">
                <span className="hl-u-cdot" style={{ background: segment.color }} />
                {segment.label} <b>{compact(segment.value)}</b>
              </span>
            ))}
          </div>
        </>
      )}

      <TokenHeatmap cells={cells} days={days} today={today} />
    </section>
  )
}

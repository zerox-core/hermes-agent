// Hermes 桌面 §1.6 — Token 热力图：GitHub 式 53 周 × 7 天。
//
// 防溢出：SVG 用 viewBox="0 0 634 82" + width:100% / height:auto
// 按比例缩放（原型 .u-grid 同款做法），不用固定大格子；
// 容器再窄也不会横向溢出。
// 不编数据：只有 usage-source 里真实有记录的天才有 level 1..4，
// 无记录为 0 级，未来日期透明不画数据（原型用 Math.sin 伪随机
// 填格的做法在这里禁止）。

import { useState } from 'react'

import { HEATMAP_CELL, HEATMAP_GAP, HEATMAP_VIEWBOX, buildHeatmapCells, dayTotal } from './usage-source'
import type { HeatCell, UsageDay } from './types'

const LEVEL_FILL = ['var(--hl-track)', '#9be9a8', '#40c463', '#30a14e', '#216e39'] as const

export interface TokenHeatmapProps {
  days: readonly UsageDay[]
  today?: Date
  cells?: HeatCell[]
}

export function TokenHeatmap({ cells: cellsProp, days, today }: TokenHeatmapProps) {
  const [selected, setSelected] = useState<HeatCell | null>(null)

  // 调用方一般直接传算好的 cells；没传时内部用 buildHeatmapCells 现算。
  const cells = cellsProp ?? buildCells(days, today)

  const weekday = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

  return (
    <div className="hl-heat">
      <div className="hl-heat-hd">
        <b>每日用量</b>
        <span>过去一年 · 按天统计</span>
      </div>
      <div className="hl-heat-body">
        <div aria-hidden="true" className="hl-heat-days">
          <span />
          <span>周一</span>
          <span />
          <span>周三</span>
          <span />
          <span>周五</span>
          <span />
        </div>
        <svg
          aria-label="过去一年每日 token 用量热力格，颜色越深表示当天用量越高"
          className="hl-heatgrid"
          role="img"
          viewBox={HEATMAP_VIEWBOX}
        >
          {cells.map((cell, index) => {
            const col = Math.floor(index / 7)
            const row = index % 7

            return (
              <rect
                key={cell.date}
                data-future={cell.future}
                data-level={cell.level}
                fill={cell.future ? 'transparent' : LEVEL_FILL[cell.level]}
                height={HEATMAP_CELL}
                onClick={() => {
                  if (!cell.future) {
                    setSelected(cell)
                  }
                }}
                rx="2.2"
                stroke={selected?.date === cell.date ? 'var(--hl-ink)' : 'none'}
                strokeWidth="2"
                width={HEATMAP_CELL}
                x={col * HEATMAP_GAP}
                y={row * HEATMAP_GAP}
              />
            )
          })}
        </svg>
      </div>
      <div className="hl-heat-ft">
        <span className="hl-heat-sel">
          {selected
            ? `${selected.date} · ${weekday[new Date(`${selected.date}T12:00:00`).getDay()]} · ${selected.tokens.toLocaleString('en-US')} tokens`
            : '点任意一天看明细'}
        </span>
        <span aria-hidden="true" className="hl-heat-scale">
          <span>少</span>
          {LEVEL_FILL.map((fill, level) => (
            <i key={level} style={{ background: fill }} />
          ))}
          <span>多</span>
        </span>
      </div>
    </div>
  )
}

function buildCells(days: readonly UsageDay[], today?: Date): HeatCell[] {
  return buildHeatmapCells(days, today ?? new Date())
}

export function heatmapDayTotal(day: UsageDay): number {
  return dayTotal(day)
}

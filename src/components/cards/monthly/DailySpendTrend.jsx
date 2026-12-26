import { memo, useMemo } from 'react'
import { useReducedMotion } from 'framer-motion'
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  Cell,
} from 'recharts'
import { fmt, todayStr } from '../../../lib/utils'
import { fromRupees, toRupees } from '../../../lib/paise'
import { C } from '../../../lib/colors'
import { dayKey } from '../../../lib/dayKey'
import { compactTick } from '../../../lib/compactTick'
import Button from '../../ui/Button'

function DailySpendTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  const row = payload[0]?.payload || {}

  return (
    <div className="tooltip-enter rounded-card bg-kosha-surface-2 p-3 shadow-card min-w-[160px]">
      <p className="text-[11px] font-semibold text-ink mb-1">{row.label || label}</p>
      <div className="space-y-0.5 text-[11px]">
        <div className="flex items-center justify-between gap-3">
          <span className="text-ink-3">Day spend</span>
          <span className="font-semibold tabular-nums text-expense-text">{fmt(Number(row.amount || 0))}</span>
        </div>
        {row.isAboveAvg && (
          <p className="text-[11px] text-warning-text mt-0.5">Above spend-day average</p>
        )}
      </div>
    </div>
  )
}

export default memo(function DailySpendTrend({ dailyTotals, year, month, onReviewExpenses, onReviewPeakDay }) {
  const shouldReduceMotion = useReducedMotion()
  const {
    seriesWithFlags,
    dailyAvg,
    peakDay,
    peakDayDate,
    spendDays,
    zeroDays,
    isEmpty,
  } = useMemo(() => {
    const daysInMonth = new Date(year, month, 0).getDate()
    const dailyMap = new Map()
    const sourceTotals = dailyTotals && typeof dailyTotals === 'object' ? dailyTotals : {}
    for (const [dateKey, amountValue] of Object.entries(sourceTotals)) {
      const amountP = fromRupees(amountValue || 0)
      if (amountP <= 0n) continue
      const day = Number(String(dateKey || '').slice(8, 10))
      if (day < 1 || day > daysInMonth) continue
      dailyMap.set(day, (dailyMap.get(day) || 0n) + amountP)
    }

    const isEmpty = dailyMap.size === 0

    const series = Array.from({ length: daysInMonth }, (_, i) => {
      const day = i + 1
      return {
        day,
        label: `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`,
        amount: Math.round(toRupees(dailyMap.get(day) || 0n)),
      }
    })

    const activeDays = series.filter((row) => row.amount > 0)
    const dailyAvg = activeDays.length > 0
      ? Math.round(activeDays.reduce((sum, row) => sum + row.amount, 0) / activeDays.length)
      : 0

    const seriesWithFlags = series.map((row) => ({
      ...row,
      isAboveAvg: row.amount > dailyAvg,
    }))

    const peakDay = [...activeDays].sort((a, b) => b.amount - a.amount)[0]
    const peakDayDate = peakDay
      ? dayKey(new Date(year, month - 1, peakDay.day))
      : null
    const spendDays = activeDays.length
    // Only days that have happened count as zero-spend days.
    const today = todayStr()
    const monthKey = `${year}-${String(month).padStart(2, '0')}`
    const elapsedDays = monthKey < today.slice(0, 7)
      ? daysInMonth
      : monthKey === today.slice(0, 7) ? Number(today.slice(8, 10)) : 0
    const zeroDays = series.filter((row) => row.day <= elapsedDays && row.amount <= 0).length

    return {
      seriesWithFlags,
      dailyAvg,
      peakDay,
      peakDayDate,
      spendDays,
      zeroDays,
      isEmpty,
    }
  }, [dailyTotals, year, month])

  if (isEmpty) return null

  return (
    <div className="card p-4 border-0">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div>
          <p className="section-label">Daily spend pattern</p>
          <p className="text-[11px] text-ink-3 mt-0.5">Expense distribution across the month, averaged over days you spent</p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[11px] px-2 py-1 rounded-pill font-semibold bg-kosha-surface-2 text-ink-2">
            {spendDays} active day{spendDays === 1 ? '' : 's'}
          </span>
          {onReviewExpenses && (
            <Button
              variant="secondary"
              size="xs"
              onClick={onReviewExpenses}
              className="whitespace-nowrap"
            >
              Review
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 mb-2.5">
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Avg per spend day</p>
          <p className="text-[13px] font-semibold tabular-nums text-ink">{fmt(dailyAvg)}</p>
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Peak day</p>
          <p className="text-[13px] font-semibold tabular-nums text-expense-text">{peakDay ? fmt(peakDay.amount) : '—'}</p>
          {peakDayDate && onReviewPeakDay && (
            <button
              type="button"
              onClick={() => onReviewPeakDay(peakDayDate)}
              className="text-[11px] font-semibold text-brand hover:underline mt-0.5"
            >
              Inspect day
            </button>
          )}
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Zero-spend days</p>
          <p className="text-[13px] font-semibold tabular-nums text-income-text">{zeroDays}</p>
        </div>
      </div>

      <div className="rounded-card bg-kosha-surface-2 p-2.5">
        <ResponsiveContainer width="100%" height={180} initialDimension={{ width: 320, height: 180 }}>
          <BarChart data={seriesWithFlags} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--ds-border)" />
            <XAxis
              dataKey="day"
              tick={{ fontSize: 11, fill: 'var(--ds-text-3)' }}
              axisLine={false}
              tickLine={false}
              interval="preserveStartEnd"
            />
            <YAxis
              tickFormatter={compactTick}
              tick={{ fontSize: 11, fill: 'var(--ds-text-3)' }}
              axisLine={false}
              tickLine={false}
              width={34}
            />
            <Tooltip content={<DailySpendTooltip />} />
            <ReferenceLine y={dailyAvg} stroke="rgba(var(--ds-primary-rgb), 0.35)" strokeDasharray="4 4" label={false} />
            <Bar dataKey="amount" radius={[3, 3, 0, 0]} maxBarSize={12} isAnimationActive={!shouldReduceMotion}>
              {seriesWithFlags.map((entry) => (
                <Cell
                  key={`day-${entry.day}`}
                  fill={entry.isAboveAvg ? C.expense : C.brand}
                  fillOpacity={entry.amount > 0 ? 0.78 : 0.15}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="flex items-center gap-4 mt-2">
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full" style={{ background: C.brand }} />
          <span className="text-[11px] text-ink-3">Below avg</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full" style={{ background: C.expense }} />
          <span className="text-[11px] text-ink-3">Above avg</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-0.5 border-t border-dashed border-ink-3" />
          <span className="text-[11px] text-ink-3 tabular-nums">Avg {fmt(dailyAvg)}/day</span>
        </div>
      </div>
    </div>
  )
})

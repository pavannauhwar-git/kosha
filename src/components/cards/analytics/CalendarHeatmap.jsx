import { memo, useMemo, useState, useCallback, useRef, useEffect } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { fmt } from '../../../lib/utils'
import { dayKey } from '../../../lib/dayKey'
import { MONTH_SHORT } from '../../../lib/constants'
import { M3_EASE_DECELERATE } from '../../../lib/animations'

/* ── Constants ─────────────────────────────────────────────────────────── */
const WEEKDAY_LABELS = ['Mon', '', 'Wed', '', 'Fri', '', '']

/** CSS variable–based palette so it adapts to light and dark mode automatically.
 *  Level 0 = no spend (muted surface), 1-5 = spend intensity (brand blue ramp). */
const CELL_STYLES = [
  { bg: 'var(--ds-surface-bright)',         border: 'var(--ds-border)' },         // 0 — empty
  { bg: 'rgba(var(--ds-primary-rgb), 0.12)', border: 'rgba(var(--ds-primary-rgb), 0.20)' }, // 1
  { bg: 'rgba(var(--ds-primary-rgb), 0.28)', border: 'rgba(var(--ds-primary-rgb), 0.38)' }, // 2
  { bg: 'rgba(var(--ds-primary-rgb), 0.50)', border: 'rgba(var(--ds-primary-rgb), 0.60)' }, // 3
  { bg: 'rgba(var(--ds-primary-rgb), 0.72)', border: 'rgba(var(--ds-primary-rgb), 0.80)' }, // 4
  { bg: 'var(--ds-primary)',               border: 'var(--ds-primary-dark)' },    // 5 — max
]

const CELL_SIZE    = 13  // px — slightly bigger than the old 11px
const CELL_GAP     = 3   // px

/* ── HeatmapCell ──────────────────────────────────────────────────────── */
/* Cells respond to hover and tap only; screen readers get the grid summary
   and month list instead of ~365 tab stops. */
const HeatmapCell = memo(function HeatmapCell({ day, onHover, onLeave }) {
  const { bg, border } = CELL_STYLES[day.level]
  return (
    <div
      aria-hidden="true"
      style={{
        width: CELL_SIZE,
        height: CELL_SIZE,
        borderRadius: 3,
        border: `1px solid ${border}`,
        backgroundColor: bg,
        cursor: 'default',
        transition: 'transform 120ms cubic-bezier(0.2,0,0,1)',
        flexShrink: 0,
      }}
      className="hover:scale-125 hover:z-10 relative"
      onMouseEnter={(e) => onHover(day, e)}
      onMouseLeave={onLeave}
      onClick={(e) => onHover(day, e)}
    />
  )
})

/* ── Month sparkline bar ──────────────────────────────────────────────── */
function MonthSparkline({ monthTotals, year }) {
  const shouldReduceMotion = useReducedMotion()
  const max = Math.max(...monthTotals.map((m) => m.total), 1)
  return (
    <div className="flex items-end gap-1 mt-3" style={{ height: 36 }}>
      {monthTotals.map((m, idx) => {
        const hasSpend = m.total > 0
        const pct = hasSpend ? Math.max(10, Math.round((m.total / max) * 100)) : 6
        return (
          <div
            key={`${year}-${m.month}`}
            className="flex-1 h-full flex flex-col items-center justify-end"
            title={`${MONTH_SHORT[m.month]}: ${fmt(Math.round(m.total))}`}
          >
            <motion.div
              initial={shouldReduceMotion ? false : { scaleY: 0, opacity: 0.4 }}
              animate={{ scaleY: 1, opacity: hasSpend ? 0.9 : 0.35 }}
              transition={shouldReduceMotion ? { duration: 0 } : { duration: 0.36, delay: Math.min(idx * 0.015, 0.16), ease: M3_EASE_DECELERATE }}
              className="origin-bottom w-full rounded-t-[3px]"
              style={{
                height: `${pct}%`,
                minHeight: hasSpend ? 4 : 2,
                backgroundColor: hasSpend ? 'var(--ds-primary)' : 'var(--ds-border-strong)',
              }}
            />
          </div>
        )
      })}
    </div>
  )
}



/* ── CalendarHeatmap ──────────────────────────────────────────────────── */
export default function CalendarHeatmap({ dailyTotals = {}, year, loading }) {
  const [activeDay, setActiveDay] = useState(null)
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 })
  const [lastYear, setLastYear] = useState(year)
  const gridRef = useRef(null)

  if (year !== lastYear) {
    setLastYear(year)
    setActiveDay(null)
  }

  const handleLeave = useCallback(() => setActiveDay(null), [])

  useEffect(() => {
    if (!activeDay || typeof document === 'undefined') return undefined
    const handleOutsideTap = (e) => {
      if (gridRef.current && e.target instanceof Node && !gridRef.current.contains(e.target)) {
        setActiveDay(null)
      }
    }
    document.addEventListener('pointerdown', handleOutsideTap)
    return () => document.removeEventListener('pointerdown', handleOutsideTap)
  }, [activeDay])

  const handleCellHover = useCallback((day, e) => {
    setActiveDay(day)
    if (e && gridRef.current) {
      const rect = gridRef.current.getBoundingClientRect()
      let clientX = e.clientX
      let clientY = e.clientY

      if (clientX === undefined || clientY === undefined) {
        const cellRect = e.currentTarget.getBoundingClientRect()
        clientX = cellRect.left + cellRect.width / 2
        clientY = cellRect.top
      }

      const rawX = clientX - rect.left + gridRef.current.scrollLeft
      const rawY = clientY - rect.top + gridRef.current.scrollTop
      const minX = gridRef.current.scrollLeft + 8
      const maxX = Math.max(minX, gridRef.current.scrollLeft + (gridRef.current.clientWidth || rect.width || 280) - 160)
      const minY = 40
      const maxY = Math.max(minY, rect.height || 140)

      setTooltipPos({
        x: Math.max(minX, Math.min(rawX, maxX)),
        y: Math.max(minY, Math.min(rawY, maxY)),
      })
    }
  }, [])

  const { weeks, monthLabels, stats, monthTotals } = useMemo(() => {
    const jan1  = new Date(year, 0, 1, 12, 0, 0)
    const dec31 = new Date(year, 11, 31, 12, 0, 0)
    const startDow = (jan1.getDay() + 6) % 7   // Mon = 0

    /* Build all days of the year */
    const days = []
    const monthSums = Array.from({ length: 12 }, (_, i) => ({ month: i, total: 0 }))
    const cursor = new Date(jan1)
    while (cursor <= dec31) {
      const key = dayKey(new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), 12, 0, 0))
      const value = Number(dailyTotals[key] || 0)
      monthSums[cursor.getMonth()].total += value
      days.push({
        key,
        value,
        month: cursor.getMonth(),
        dayOfMonth: cursor.getDate(),
        label: cursor.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', weekday: 'short' }),
      })
      cursor.setDate(cursor.getDate() + 1)
    }

    /* Compute percentile thresholds for intensity */
    const spendDays  = days.filter((d) => d.value > 0)
    const maxSpend   = Math.max(...spendDays.map((d) => d.value), 1)
    const totalSpend = spendDays.reduce((s, d) => s + d.value, 0)
    const avgSpend   = spendDays.length > 0 ? totalSpend / spendDays.length : 0
    const peakDay    = spendDays.length > 0
      ? spendDays.reduce((best, d) => (d.value > best.value ? d : best))
      : null

    const sorted = spendDays.map((d) => d.value).sort((a, b) => a - b)
    const quantile = (q) => {
      if (!sorted.length) return 0
      const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * q)))
      return sorted[idx]
    }
    const q20 = quantile(0.2), q40 = quantile(0.4), q60 = quantile(0.6), q80 = quantile(0.8)
    const hasSpread = q80 > q20

    /* Assign 0-5 intensity levels */
    const enriched = days.map((day) => {
      if (day.value <= 0) return { ...day, level: 0 }
      let level = 1
      if (hasSpread) {
        level = day.value >= q80 ? 5 : day.value >= q60 ? 4 : day.value >= q40 ? 3 : day.value >= q20 ? 2 : 1
      } else {
        const ratio = day.value / maxSpend
        level = ratio >= 0.75 ? 5 : ratio >= 0.55 ? 4 : ratio >= 0.35 ? 3 : ratio >= 0.18 ? 2 : 1
      }
      return { ...day, level }
    })

    /* Pad & split into week columns (GitHub orientation: weeks = columns) */
    const padded = [...Array(startDow).fill(null), ...enriched]
    while (padded.length % 7 !== 0) padded.push(null)
    const weekCols = []
    for (let i = 0; i < padded.length; i += 7) weekCols.push(padded.slice(i, i + 7))

    /* Month label positions */
    const labels = []
    let lastMonth = -1
    weekCols.forEach((week, wi) => {
      for (const day of week) {
        if (day && day.month !== lastMonth) {
          labels.push({ weekIndex: wi, label: MONTH_SHORT[day.month] })
          lastMonth = day.month
          break
        }
      }
    })

    return {
      weeks: weekCols,
      monthLabels: labels,
      stats: { activeDays: spendDays.length, totalSpend, avgSpend, peakDay, maxSpend },
      monthTotals: monthSums,
    }
  }, [dailyTotals, year])

  /* Computed dimensions for the grid */
  const gridWidth  = weeks.length * (CELL_SIZE + CELL_GAP) - CELL_GAP
  const weekdayLabelWidth = 32
  const gridSummary = stats.activeDays > 0
    ? `Spend calendar for ${year}: ${stats.activeDays} days with spending, ${fmt(stats.totalSpend)} in total. Highest day ${stats.peakDay.label}, ${fmt(stats.maxSpend)}.`
    : `Spend calendar for ${year}: no spending recorded.`

  if (loading) {
    return (
      <div className="card p-4">
        <p className="section-label">Spend calendar</p>
        <div className="h-[148px] flex items-center justify-center">
          <p className="text-[11px] text-ink-3">Loading daily data…</p>
        </div>
      </div>
    )
  }

  return (
    <div className="card p-4 md:p-5 overflow-hidden">
      {/* ── Header ─────────────────────────────────────────────────── */}
      <div className="flex items-start justify-between gap-3 mb-3">
        <div>
          <p className="section-label">Spend calendar</p>
          <p className="text-[11px] text-ink-3 mt-0.5">
            Daily spending intensity across {year}. Darker = higher spend. Tap a day to see its amount.
          </p>
        </div>
        <span className="text-[11px] font-semibold px-2.5 py-1 rounded-pill border border-kosha-border bg-kosha-surface-2 text-ink-2 shrink-0">
          {stats.activeDays} active days
        </span>
      </div>

      <ul className="sr-only">
        {monthTotals.map((m) => (
          <li key={m.month}>{`${MONTH_SHORT[m.month]} ${year}: ${fmt(Math.round(m.total))}`}</li>
        ))}
      </ul>

      {/* ── Heatmap grid ───────────────────────────────────────────── */}
      <div
        className="overflow-x-auto -mx-1 px-1 pb-1"
        ref={gridRef}
        style={{ position: 'relative' }}
        role="img"
        aria-label={gridSummary}
      >
        {/* Floating tooltip */}
        {activeDay && (
          <div
            className="pointer-events-none absolute z-20 px-2.5 py-1.5 rounded-card text-[11px] font-semibold text-ink shadow-card-md"
            style={{
              left: tooltipPos.x,
              top: tooltipPos.y - 36,
              background: 'var(--ds-surface)',
              border: '1px solid var(--ds-border-strong)',
              whiteSpace: 'nowrap',
              boxShadow: 'var(--ds-shadow-md)',
            }}
          >
            <span className="text-ink-3">{activeDay.label}:&nbsp;</span>
            <span className="tabular-nums text-ink">{fmt(activeDay.value)}</span>
          </div>
        )}

        <div style={{ minWidth: weekdayLabelWidth + gridWidth }}>
          {/* Month labels row */}
          <div
            className="flex mb-1"
            style={{ marginLeft: weekdayLabelWidth, gap: CELL_GAP }}
          >
            {(() => {
              const cells = []
              let li = 0
              for (let wi = 0; wi < weeks.length; wi++) {
                if (li < monthLabels.length && monthLabels[li].weekIndex === wi) {
                  cells.push(
                    <div
                      key={`ml-${wi}`}
                      style={{ width: CELL_SIZE, flexShrink: 0 }}
                    >
                      <span className="text-[11px] text-ink-3 font-semibold leading-none whitespace-nowrap">
                        {monthLabels[li].label}
                      </span>
                    </div>
                  )
                  li++
                } else {
                  cells.push(<div key={`ml-${wi}`} style={{ width: CELL_SIZE, flexShrink: 0 }} />)
                }
              }
              return cells
            })()}
          </div>

          {/* Weekday labels + week columns */}
          <div className="flex" style={{ gap: 0 }}>
            {/* Day-of-week labels */}
            <div
              className="flex flex-col shrink-0 mr-1"
              style={{ width: weekdayLabelWidth - 4, gap: CELL_GAP }}
            >
              {WEEKDAY_LABELS.map((label, i) => (
                <div
                  key={`wl-${i}`}
                  style={{ height: CELL_SIZE }}
                  className="flex items-center justify-end"
                >
                  <span className="text-[11px] text-ink-3 leading-none">{label}</span>
                </div>
              ))}
            </div>

            {/* Week columns */}
            {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- onMouseLeave is a hover event, not a user interaction */}
            <div
              className="flex"
              style={{ gap: CELL_GAP }}
              onMouseLeave={handleLeave}
            >
              {weeks.map((week, wi) => (
                <div key={`wk-${wi}`} className="flex flex-col" style={{ gap: CELL_GAP }}>
                  {week.map((day, di) => {
                    if (!day) {
                      return (
                        <div
                          key={`e-${wi}-${di}`}
                          style={{ width: CELL_SIZE, height: CELL_SIZE, flexShrink: 0 }}
                        />
                      )
                    }
                    return (
                      <HeatmapCell
                        key={day.key}
                        day={day}
                        onHover={handleCellHover}
                        onLeave={handleLeave}
                      />
                    )
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ── Month sparkline ────────────────────────────────────────── */}
      <div className="mt-2">
        <MonthSparkline monthTotals={monthTotals} year={year} />
        <div className="flex items-center gap-1 mt-1.5">
          {MONTH_SHORT.map((m) => (
            <span key={m} className="text-[11px] text-ink-3 flex-1 text-center leading-none">
              <span className="sm:hidden">{m[0]}</span>
              <span className="hidden sm:inline">{m}</span>
            </span>
          ))}
        </div>
      </div>

      {/* ── Legend + stats row ─────────────────────────────────────── */}
      <div className="flex items-center justify-between gap-4 mt-3 flex-wrap">
        {/* Legend */}
        <div className="flex items-center gap-1.5">
          <span className="text-[11px] text-ink-3">Less</span>
          {CELL_STYLES.map(({ bg, border }, i) => (
            <div
              key={`leg-${i}`}
              style={{
                width: CELL_SIZE,
                height: CELL_SIZE,
                borderRadius: 3,
                backgroundColor: bg,
                border: `1px solid ${border}`,
                flexShrink: 0,
              }}
            />
          ))}
          <span className="text-[11px] text-ink-3">More</span>
        </div>

        {/* Stats */}
        <div className="flex items-center gap-3">
          <div className="text-right">
            <p className="text-[11px] text-ink-3">Total spend</p>
            <p className="text-[11px] font-semibold tabular-nums text-ink">{fmt(stats.totalSpend)}</p>
          </div>
          <div className="text-right">
            <p className="text-[11px] text-ink-3">Avg / active day</p>
            <p className="text-[11px] font-semibold tabular-nums text-ink">{fmt(Math.round(stats.avgSpend))}</p>
          </div>
          {stats.peakDay && (
            <div className="text-right">
              <p className="text-[11px] text-ink-3">Peak</p>
              <p className="text-[11px] font-semibold tabular-nums text-expense-text">{fmt(stats.maxSpend)}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

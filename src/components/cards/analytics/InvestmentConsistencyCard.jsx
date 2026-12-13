import { memo, useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import { fmt } from '../../../lib/utils'
import { investmentStreaks } from '../../../lib/analyticsMetrics'
import { M3_EASE_DECELERATE } from '../../../lib/animations'

export default memo(function InvestmentConsistencyCard({ monthlyData, year }) {
  const [hoveredMonth, setHoveredMonth] = useState(null)

  const analysis = useMemo(() => {
    if (!monthlyData?.length) return null

    const now = new Date()
    const currentYear = now.getFullYear()
    const currentMonth = now.getMonth() // 0-indexed

    // Only count months up to current (avoid counting future months as misses)
    const activeMonths = monthlyData
      .map((m, i) => ({
        index: i,
        income: Number(m?.income || 0),
        investment: Number(m?.investment || 0),
        hasActivity: Number(m?.income || 0) > 0 || Number(m?.expense || 0) > 0 || Number(m?.investment || 0) > 0,
      }))
      .filter((m) => {
        // Only include months that have passed or are current
        if (year < currentYear) return true
        if (year === currentYear) return m.index <= currentMonth
        return false
      })

    if (activeMonths.length === 0) return null

    const { current: streak, best: bestStreak, pendingLast } = investmentStreaks(activeMonths, {
      lastMonthInProgress: year === currentYear,
    })
    const settledMonths = pendingLast ? activeMonths.slice(0, -1) : activeMonths

    const monthsWithInvestment = activeMonths.filter((m) => m.investment > 0)
    const monthsWithActivity = settledMonths.filter((m) => m.hasActivity)

    const adherenceCount = monthsWithInvestment.length
    const totalMonths = monthsWithActivity.length > 0 ? monthsWithActivity.length : settledMonths.length
    const adherencePct = totalMonths > 0 ? Math.round((adherenceCount / totalMonths) * 100) : 0

    const totalInvested = monthsWithInvestment.reduce((s, m) => s + m.investment, 0)
    const avgMonthlyInvestment = adherenceCount > 0 ? Math.round(totalInvested / adherenceCount) : 0

    // Per-month deploy rates for the bar display
    const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    const bars = activeMonths.map((m) => ({
      label: SHORT_MONTHS[m.index],
      invested: m.investment > 0,
      amount: m.investment,
      deployRate: m.income > 0 ? Math.round((m.investment / m.income) * 100) : 0,
    }))

    const totalIncome = activeMonths.reduce((s, m) => s + m.income, 0)
    const overallDeployRate = totalIncome > 0 ? Math.round((totalInvested / totalIncome) * 100) : 0

    return {
      adherenceCount,
      totalMonths,
      adherencePct,
      streak,
      bestStreak,
      totalInvested,
      avgMonthlyInvestment,
      overallDeployRate,
      bars,
    }
  }, [monthlyData, year])

  if (!analysis || analysis.totalMonths === 0) return null

  const hoveredBar = hoveredMonth != null ? analysis.bars[hoveredMonth] : null

  return (
    <div className="card p-4">
      <div className="flex items-start justify-between gap-3 mb-2">
        <div>
          <p className="text-label font-semibold text-ink">Investment consistency</p>
          <p className="text-[11px] text-ink-3 mt-0.5">
            Monthly deployment adherence — consistency matters more than amount for wealth building.
          </p>
        </div>
        <span className={`text-[11px] px-2 py-1 rounded-pill font-semibold ${
          analysis.adherencePct >= 80
            ? 'bg-income-bg text-income-text'
            : analysis.adherencePct >= 50
              ? 'bg-warning-bg text-warning-text'
              : 'bg-expense-bg text-expense-text'
        }`}>
          {analysis.adherenceCount}/{analysis.totalMonths} months
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2.5">
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Adherence</p>
          <p className={`text-[13px] font-semibold tabular-nums ${analysis.adherencePct >= 80 ? 'text-income-text' : analysis.adherencePct >= 50 ? 'text-warning-text' : 'text-expense-text'}`}>
            {analysis.adherencePct}%
          </p>
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Current streak</p>
          <p className="text-[13px] font-semibold tabular-nums text-ink">{analysis.streak} mo</p>
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Best streak</p>
          <p className="text-[13px] font-semibold tabular-nums text-ink">{analysis.bestStreak} mo</p>
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Avg deploy</p>
          <p className="text-[13px] font-semibold tabular-nums text-invest-text">{fmt(analysis.avgMonthlyInvestment, true)}</p>
        </div>
      </div>

      {/* Monthly adherence strip */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- onMouseLeave is a hover event, not a user interaction */}
      <div className="rounded-card bg-kosha-surface-2 p-2.5" onMouseLeave={() => setHoveredMonth(null)}>
        <div className="h-4 mb-1">
          {hoveredBar ? (
            <p className="text-[11px] text-ink-2 font-medium tabular-nums">
              {hoveredBar.label} invested: {fmt(hoveredBar.amount)}
              {hoveredBar.invested ? ` (${hoveredBar.deployRate}%)` : ''}
            </p>
          ) : (
            <p className="text-[11px] text-ink-3">Tap a month to see the amount invested.</p>
          )}
        </div>

        <div className="flex items-end gap-1 h-16">
          {analysis.bars.map((bar, index) => (
            <button
              type="button"
              key={bar.label}
              aria-label={`${bar.label}: ${fmt(bar.amount)} invested`}
              className="flex-1 h-full flex flex-col items-center justify-end gap-0.5 cursor-pointer"
              onMouseEnter={() => setHoveredMonth(index)}
              onFocus={() => setHoveredMonth(index)}
              onClick={() => setHoveredMonth(index)}
            >
              {bar.invested ? (
                <motion.div
                  initial={{ scaleY: 0 }}
                  animate={{ scaleY: 1 }}
                  transition={{ duration: 0.45, delay: Math.min(index * 0.02, 0.24), ease: M3_EASE_DECELERATE }}
                  className="w-full rounded-t-sm bg-invest origin-bottom will-change-transform"
                  style={{ height: `${Math.max(12, Math.min(100, bar.deployRate * 1.2))}%` }}
                  title={`${bar.label}: ${fmt(bar.amount)} (${bar.deployRate}%)`}
                />
              ) : (
                <div
                  className="w-full h-[2px] rounded-sm bg-kosha-border"
                  title={`${bar.label}: ${fmt(0)} invested`}
                />
              )}
            </button>
          ))}
        </div>
        <div className="flex gap-1 mt-1">
          {analysis.bars.map((bar) => (
            <div key={`label-${bar.label}`} className="flex-1 text-center">
              <span className="text-[11px] text-ink-3">{bar.label}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-4 mt-2">
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-sm bg-invest" />
          <span className="text-[11px] text-ink-3">Invested</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-sm bg-kosha-border" />
          <span className="text-[11px] text-ink-3">Missed</span>
        </div>
        <span className="text-[11px] text-ink-3">
          Overall deploy: {analysis.overallDeployRate}% of income
        </span>
      </div>

      <p className="text-[11px] text-ink-3 mt-2">
        {analysis.adherencePct >= 80
          ? `Strong consistency at ${analysis.adherencePct}%. This discipline is the single biggest wealth accelerator.`
          : analysis.adherencePct >= 50
            ? `Investing ${analysis.adherenceCount} of ${analysis.totalMonths} months. Set up a recurring SIP to improve adherence above 80%.`
            : `Only ${analysis.adherenceCount} of ${analysis.totalMonths} months had investment. Even small monthly amounts build compounding habit.`
        }
      </p>
    </div>
  )
})

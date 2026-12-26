import { memo, useEffect, useMemo, useState, useRef } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { hapticSelection } from '../../lib/haptics'
import { M3_EASE_DECELERATE } from '../../lib/animations'
import {
  BarChart, Bar,
  LineChart, Line,
  CartesianGrid,
  XAxis, YAxis, Tooltip, ReferenceLine,
  ResponsiveContainer, Cell,
} from 'recharts'
import { fmt } from '../../lib/utils'
import { C } from '../../lib/colors'
import { outflowSharePct, parseAmountText, positiveMonthCount, runwayMonths } from '../../lib/analyticsMetrics'
import { netCashflow } from '../../lib/cashflow'
import { safeNumber, clampNumber } from '../../lib/safeNumber'
import Select from '../ui/Select'

function mean(values) {
  if (!values.length) return 0
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

// ── Tooltips ──────────────────────────────────────────────────────────────

let lastHapticTime = 0
const throttledHaptic = () => {
  const now = Date.now()
  if (now - lastHapticTime > 40) {
    hapticSelection()
    lastHapticTime = now
  }
}

const PulseTooltip = ({ active, payload, label }) => {
  const prevLabelRef = useRef(null)
  useEffect(() => {
    if (active && label !== prevLabelRef.current) {
      throttledHaptic()
      prevLabelRef.current = label
    }
  }, [active, label])

  if (!active || !payload?.length) return null

  const point = payload?.[0]?.payload || {}
  const income = safeNumber(point?.Income)
  const spent = safeNumber(point?.Spent)
  const invested = safeNumber(point?.Invested)
  const outflow = safeNumber(point?.Outflow)
  const pulse = safeNumber(point?.Pulse)
  const pulsePct = income > 0 ? Math.round((pulse / income) * 100) : 0
  const pulseColor = pulse >= 0 ? C.brand : C.accentText;

  return (
    <div className="tooltip-enter" style={{
      background: 'var(--ds-surface)',
      borderRadius: 12,
      padding: '10px 12px',
      boxShadow: 'var(--ds-shadow-md)',
      minWidth: 176,
      border: '1px solid var(--ds-border-strong)',
    }}>
      <p style={{
        fontSize: 11,
        fontWeight: 700,
        color: 'var(--ds-text-1)',
        letterSpacing: '0.03em',
        marginBottom: 6,
        textTransform: 'uppercase',
      }}>
        {label}
      </p>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, marginBottom: 3 }}>
        <span style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>Income</span>
        <span style={{ fontSize: 13, fontWeight: 700, color: C.chartIncome, fontVariantNumeric: 'tabular-nums' }}>{fmt(income)}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, marginBottom: 3 }}>
        <span style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>Spent</span>
        <span style={{ fontSize: 13, fontWeight: 700, color: C.chartExpense, fontVariantNumeric: 'tabular-nums' }}>{fmt(spent)}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, marginBottom: 3 }}>
        <span style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>Invested</span>
        <span style={{ fontSize: 13, fontWeight: 700, color: C.invest, fontVariantNumeric: 'tabular-nums' }}>{fmt(invested)}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, marginBottom: 3 }}>
        <span style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>Outflow</span>
        <span style={{ fontSize: 13, fontWeight: 700, color: C.ink, fontVariantNumeric: 'tabular-nums' }}>{fmt(outflow)}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16 }}>
        <span style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>Pulse</span>
        <span style={{
          fontSize: 13,
          fontWeight: 700,
          color: pulseColor,
          fontVariantNumeric: 'tabular-nums',
          background: pulseColor === C.accentText ? 'rgba(var(--ds-text-rgb),0.06)' : 'transparent',
          padding: pulseColor === C.accentText ? '1px 6px' : '0',
          borderRadius: 6,
          marginLeft: pulseColor === C.accentText ? -4 : 0,
          marginRight: pulseColor === C.accentText ? -2 : 0,
        }}>
          {pulse >= 0 ? '+' : '-'}{fmt(Math.abs(pulse))} ({pulsePct}%)
        </span>
      </div>
    </div>
  )
}

// ── CashFlow chart ─────────────────────────────────────────────────────────

export const CashFlowChart = memo(function CashFlowChart({ chartData, totalIncome }) {
  const shouldReduceMotion = useReducedMotion()
  const safeData = useMemo(() => (Array.isArray(chartData) ? chartData : []).map((point) => ({
    name: point?.name || '-',
    Income: safeNumber(point?.Income),
    Repayments: safeNumber(point?.Repayments),
    Spent: safeNumber(point?.Spent),
    Invested: safeNumber(point?.Invested),
    Outflow: safeNumber(point?.Outflow || (safeNumber(point?.Spent) + safeNumber(point?.Invested))),
    Pulse: netCashflow({
      income: point?.Income,
      repayments: point?.Repayments,
      expense: safeNumber(point?.Outflow || (safeNumber(point?.Spent) + safeNumber(point?.Invested))),
    }),
  })), [chartData])

  if (!safeData.length) return null

  const chartH = safeData.length <= 4 ? 190 : 230
  const totalIncomeSafe = safeData.reduce((sum, point) => sum + safeNumber(point.Income), 0)
  const totalInvested = safeData.reduce((sum, point) => sum + safeNumber(point.Invested), 0)
  const totalOutflow = safeData.reduce((sum, point) => sum + safeNumber(point.Outflow), 0)
  const totalNet = safeData.reduce((sum, point) => sum + safeNumber(point.Pulse), 0)
  const strongestMonth = safeData.reduce((best, point) => {
    if (!best || point.Pulse > best.pulse) return { name: point.name, pulse: point.Pulse }
    return best
  }, null)
  const weakestMonth = safeData.reduce((worst, point) => {
    if (!worst || point.Pulse < worst.pulse) return { name: point.name, pulse: point.Pulse }
    return worst
  }, null)
  const pulseMonths = positiveMonthCount(safeData.map((point) => ({
    income: point.Income,
    repayments: point.Repayments,
    expense: point.Outflow,
  })))
  const spendVelocity = outflowSharePct(totalOutflow, totalIncomeSafe)
  const pulseAxisMax = Math.max(
    1000,
    Math.ceil(Math.max(...safeData.map((point) => Math.abs(safeNumber(point.Pulse))), 0) * 1.15)
  )

  return (
    <div className="card p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="text-label font-semibold text-ink">
            Cash Flow Pulse
          </p>
          <p className="text-[11px] text-ink-3 mt-0.5">
            Monthly surplus/deficit rhythm
          </p>
        </div>
        <div className="text-right">
          <p className="font-semibold tabular-nums"
            style={{
              fontSize: 15,
              color: totalNet >= 0 ? C.brand : C.bills,
              letterSpacing: '-0.01em',
            }}>
            {totalNet >= 0 ? '+' : '-'}{fmt(Math.abs(totalNet), true)}
          </p>
          <p className="text-[11px] text-ink-3 mt-1">net pulse</p>
        </div>
      </div>

      <div className="mb-3 grid grid-cols-2 md:grid-cols-5 gap-2">
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Income</p>
          <p className="text-[13px] font-semibold tabular-nums text-income-text">{fmt(totalIncome || totalIncomeSafe, true)}</p>
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Outflow</p>
          <p className="text-[13px] font-semibold tabular-nums text-expense-text">{fmt(totalOutflow, true)}</p>
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Investment</p>
          <p className="text-[13px] font-semibold tabular-nums text-invest-text">{fmt(totalInvested, true)}</p>
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Positive months</p>
          <p className="text-[13px] font-semibold tabular-nums text-ink">
            {pulseMonths.active ? `${pulseMonths.positive}/${pulseMonths.active}` : '—'}
          </p>
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Spend velocity</p>
          <p className={`text-[13px] font-semibold tabular-nums ${spendVelocity == null ? 'text-ink-3' : spendVelocity <= 85 ? 'text-income-text' : 'text-warning-text'}`}>
            {spendVelocity == null ? '—' : `${spendVelocity}%`}
          </p>
        </div>
      </div>

      <ResponsiveContainer width="100%" height={chartH} initialDimension={{ width: 320, height: chartH || 190 }}>
        <BarChart data={safeData} margin={{ top: 8, right: 12, left: 12, bottom: 0 }}>
          <XAxis dataKey="name"
            tick={{ fontSize: 11, fill: 'var(--ds-text-tertiary)', fontWeight: 500 }}
            axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={12}
          />
          <YAxis hide domain={[-pulseAxisMax, pulseAxisMax]} />
          <Tooltip content={<PulseTooltip />} cursor={{ fill: 'var(--ds-border)' }} />
          <ReferenceLine y={0} stroke="rgba(var(--ds-text-rgb),0.22)" strokeWidth={1} />
          <Bar dataKey="Pulse" radius={[8, 8, 8, 8]} maxBarSize={28} isAnimationActive={!shouldReduceMotion}>
            {safeData.map((entry) => (
              <Cell
                key={entry.name}
                fill={entry.Pulse >= 0 ? C.brand : C.bills}
                fillOpacity={0.92}
              />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>

      <div className="flex flex-wrap justify-between gap-2 pb-1 pt-2">
        <div className="text-[11px] text-ink-3">
          Best pulse: <span className="font-semibold text-accent-text">{strongestMonth?.name || '—'}</span>
        </div>
        <div className="text-[11px] text-ink-3">
          Stress month: <span className="font-semibold text-warning-text">{weakestMonth?.name || '—'}</span>
        </div>
      </div>

      <div className="flex justify-center gap-6 pb-1 pt-1">
        {[['Surplus pulse', C.brand], ['Deficit pulse', C.bills]].map(([l, c]) => (
          <div key={l} className="flex items-center gap-1.5">
            <div
              className="w-2 h-2 rounded-full border"
              style={{ background: c, borderColor: 'transparent' }}
            />
            <span className="text-[11px] text-ink-3 font-medium">{l}</span>
          </div>
        ))}
      </div>
    </div>
  )
})

const WaterfallTooltip = ({ active, payload, label }) => {
  const prevLabelRef = useRef(null)
  useEffect(() => {
    if (active && label !== prevLabelRef.current) {
      hapticSelection()
      prevLabelRef.current = label
    }
  }, [active, label])

  if (!active || !payload?.length) return null
  const row = payload[0]?.payload || {}
  const value = safeNumber(row?.displayValue)

  return (
    <div className="tooltip-enter" style={{
      background: 'var(--ds-surface)',
      borderRadius: 12,
      padding: '10px 12px',
      boxShadow: 'var(--ds-shadow-md)',
      border: '1px solid var(--ds-border-strong)',
      minWidth: 170,
    }}>
      <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--ds-text-1)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
        {label}
      </p>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 3 }}>
        <span style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>Movement</span>
        <span style={{ fontSize: 12, fontWeight: 700, color: value >= 0 ? C.brand : C.chartExpense, fontVariantNumeric: 'tabular-nums' }}>
          {value >= 0 ? '+' : '-'}{fmt(Math.abs(value))}
        </span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
        <span style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>Running level</span>
        <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ds-text-1)', fontVariantNumeric: 'tabular-nums' }}>{fmt(row?.end || 0)}</span>
      </div>
    </div>
  )
}

export const CashflowWaterfallChart = memo(function CashflowWaterfallChart({
  flowData,
  totalIncome,
  totalRepayments,
  totalExpense,
  totalInvestment,
  periodLabel = 'Period',
}) {
  const shouldReduceMotion = useReducedMotion()
  const safeData = useMemo(() => Array.isArray(flowData) ? flowData : [], [flowData])

  const income = safeNumber(totalIncome) || safeData.reduce((sum, row) => sum + safeNumber(row?.Income), 0)
  const repayments = safeNumber(totalRepayments) || safeData.reduce((sum, row) => sum + safeNumber(row?.Repayments), 0)
  const expense = safeNumber(totalExpense) || safeData.reduce((sum, row) => sum + safeNumber(row?.Spent), 0)
  const investment = safeNumber(totalInvestment) || safeData.reduce((sum, row) => sum + safeNumber(row?.Invested), 0)

  if (income <= 0 && repayments <= 0 && expense <= 0 && investment <= 0) return null

  const steps = [
    {
      key: 'income',
      name: 'Income',
      type: 'total',
      value: income,
      color: C.brand,
    },
    ...(repayments > 0 ? [{
      key: 'repayments',
      name: 'Repaid',
      type: 'delta',
      value: repayments,
      color: C.income,
    }] : []),
    {
      key: 'expense',
      name: 'Expenses',
      type: 'delta',
      value: -expense,
      color: C.chartExpense,
    },
    {
      key: 'investment',
      name: 'Investments',
      type: 'delta',
      value: -investment,
      color: C.invest,
    },
  ]

  let running = 0
  const waterfallRows = steps.map((step) => {
    if (step.type === 'total') {
      const start = 0
      const end = step.value
      running = end
      return {
        ...step,
        start,
        end,
        offset: Math.min(start, end),
        height: Math.abs(end - start),
        displayValue: step.value,
      }
    }

    const start = running
    const end = running + step.value
    running = end

    return {
      ...step,
      start,
      end,
      offset: Math.min(start, end),
      height: Math.abs(step.value),
      displayValue: step.value,
    }
  })

  const net = netCashflow({ income, repayments, expense, investment })
  waterfallRows.push({
    key: 'net',
    name: 'Net',
    type: 'total',
    value: net,
    start: 0,
    end: net,
    offset: Math.min(0, net),
    height: Math.abs(net),
    displayValue: net,
    color: net >= 0 ? C.brandMid : C.expenseBright,
  })

  const chartLimit = Math.max(
    1200,
    Math.ceil(
      Math.max(
        ...waterfallRows.map((row) => Math.abs(safeNumber(row?.start))),
        ...waterfallRows.map((row) => Math.abs(safeNumber(row?.end))),
        0
      ) * 1.15
    )
  )

  const outflow = expense + investment
  const burnRate = outflowSharePct(outflow, income)
  const investShare = outflowSharePct(investment, income)

  return (
    <div className="card p-3.5 border-0">
      <div className="mb-2.5 flex items-start justify-between gap-3">
        <div>
          <p className="text-label font-semibold text-ink">Net movement waterfall</p>
          <p className="text-[11px] text-ink-3 mt-0.5">{periodLabel} movement from inflow to net.</p>
        </div>
        <span className={`text-[13px] font-semibold tabular-nums ${net >= 0 ? 'text-income-text' : 'text-warning-text'}`}>
          {net >= 0 ? '+' : '-'}{fmt(Math.abs(net), true)}
        </span>
      </div>

      <div className="mb-2.5 flex flex-wrap gap-1.5">
        <span className={`inline-flex items-center px-2.5 py-1 rounded-pill border text-[11px] font-semibold tabular-nums ${burnRate == null ? 'bg-kosha-surface-2 text-ink-3 border-kosha-border' : burnRate <= 85 ? 'bg-income-bg text-income-text border-income-border' : 'bg-warning-bg text-warning-text border-warning-border'}`}>
          Burn {burnRate == null ? '—' : `${burnRate}%`}
        </span>
        <span className="inline-flex items-center px-2.5 py-1 rounded-pill border text-[11px] font-semibold tabular-nums bg-invest-bg text-invest-text border-invest-border">
          Invest {investShare == null ? '—' : `${investShare}%`}
        </span>
        <span className={`inline-flex items-center px-2.5 py-1 rounded-pill border text-[11px] font-semibold tabular-nums ${net >= 0 ? 'bg-income-bg text-income-text border-income-border' : 'bg-warning-bg text-warning-text border-warning-border'}`}>
          Net {net >= 0 ? '+' : '-'}{fmt(Math.abs(net), true)}
        </span>
      </div>

      <ResponsiveContainer width="100%" height={188} initialDimension={{ width: 320, height: 188 }}>
        <BarChart data={waterfallRows} margin={{ top: 8, right: 12, left: 12, bottom: 0 }}>
          <CartesianGrid vertical={false} strokeDasharray="2 3" stroke={C.chartGrid} />
          <XAxis
            dataKey="name"
            tick={{ fontSize: 11, fill: 'var(--ds-text-3)', fontWeight: 500 }}
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={12}
          />
          <YAxis hide domain={[-chartLimit, chartLimit]} />
          <Tooltip content={<WaterfallTooltip />} cursor={{ fill: C.chartCursor }} />
          <ReferenceLine y={0} stroke="rgba(var(--ds-primary-rgb),0.24)" strokeWidth={1} />
          <Bar dataKey="offset" stackId="waterfall" fill="transparent" isAnimationActive={false} />
          <Bar dataKey="height" stackId="waterfall" radius={[6, 6, 6, 6]} maxBarSize={34} isAnimationActive={!shouldReduceMotion}>
            {waterfallRows.map((row) => (
              <Cell key={row.key} fill={row.color} fillOpacity={0.86} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>

      <p className="text-[11px] text-ink-3 pt-1.5">{periodLabel} view: spot whether pressure is coming from expense drift or investment pace.</p>
    </div>
  )
})

const SurplusTrajectoryTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null
  const row = payload[0]?.payload || {}

  return (
    <div className="tooltip-enter" style={{
      background: 'var(--ds-surface)',
      borderRadius: 12,
      padding: '10px 12px',
      boxShadow: 'var(--ds-shadow-md)',
      minWidth: 168,
      border: '1px solid var(--ds-border)',
    }}>
      <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--ds-text-1)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
        {label}
      </p>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 3 }}>
        <span style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>Monthly surplus</span>
        <span style={{ fontSize: 12, fontWeight: 700, color: row?.Net >= 0 ? C.brand : C.bills, fontVariantNumeric: 'tabular-nums' }}>{fmt(row?.Net || 0)}</span>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
        <span style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>Cumulative</span>
        <span style={{ fontSize: 12, fontWeight: 700, color: row?.Cumulative >= 0 ? C.brand : C.bills, fontVariantNumeric: 'tabular-nums' }}>{fmt(row?.Cumulative || 0)}</span>
      </div>
    </div>
  )
}

export const SurplusTrajectoryChart = memo(function SurplusTrajectoryChart({ netData }) {
  const shouldReduceMotion = useReducedMotion()
  const cumulativeData = useMemo(() => {
    const safeData = (Array.isArray(netData) ? netData : []).map((row) => ({
      name: row?.name || '-',
      Net: safeNumber(row?.Net),
    }))
    let running = 0
    return safeData.map((row) => {
      running += row.Net
      return { ...row, Cumulative: running }
    })
  }, [netData])

  if (!cumulativeData.length) return null

  const latest = cumulativeData[cumulativeData.length - 1]?.Cumulative || 0
  const peak = cumulativeData.reduce((best, row) => (best == null || row.Cumulative > best.Cumulative ? row : best), null)
  const trough = cumulativeData.reduce((worst, row) => (worst == null || row.Cumulative < worst.Cumulative ? row : worst), null)
  const axisMax = Math.max(1000, Math.ceil(Math.max(...cumulativeData.map((row) => Math.abs(row.Cumulative)), 0) * 1.1))

  return (
    <div className="card p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="text-label font-semibold text-ink">Cumulative Surplus Trajectory</p>
          <p className="text-[11px] text-ink-3 mt-0.5">Running surplus curve across the year to spot drawdowns early.</p>
        </div>
        <span className={`text-[13px] font-semibold tabular-nums ${latest >= 0 ? 'text-income-text' : 'text-warning-text'}`}>
          {latest >= 0 ? '+' : '-'}{fmt(Math.abs(latest), true)}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2 mb-3">
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Year-end</p>
          <p className={`text-[13px] font-semibold tabular-nums ${latest >= 0 ? 'text-income-text' : 'text-warning-text'}`}>
            {latest >= 0 ? '+' : '-'}{fmt(Math.abs(latest), true)}
          </p>
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Peak month</p>
          <p className="text-[13px] font-semibold tabular-nums text-ink">{peak?.name || '—'}</p>
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Low point</p>
          <p className="text-[13px] font-semibold tabular-nums text-warning-text">{trough?.name || '—'}</p>
        </div>
      </div>

      <ResponsiveContainer width="100%" height={190} initialDimension={{ width: 320, height: 190 }}>
        <LineChart data={cumulativeData} margin={{ top: 6, right: 12, left: 12, bottom: 0 }}>
          <XAxis
            dataKey="name"
            tick={{ fontSize: 11, fill: 'var(--ds-text-3)', fontWeight: 500 }}
            axisLine={false}
            tickLine={false}
            interval="preserveStartEnd"
            minTickGap={12}
          />
          <YAxis hide domain={[-axisMax, axisMax]} />
          <Tooltip content={<SurplusTrajectoryTooltip />} cursor={{ stroke: 'rgba(var(--ds-primary-rgb),0.16)', strokeWidth: 1 }} />
          <ReferenceLine y={0} stroke="rgba(var(--ds-primary-rgb),0.28)" strokeWidth={1} />
          <Line
            dataKey="Cumulative"
            type="monotone"
            stroke={C.brand}
            strokeWidth={2.5}
            dot={false}
            isAnimationActive={!shouldReduceMotion}
            activeDot={{ r: 4, fill: C.brand, stroke: 'var(--ds-surface)', strokeWidth: 2 }}
          />
        </LineChart>
      </ResponsiveContainer>

      <p className="text-[11px] text-ink-3 pt-2">Use this trend to decide when to cut outflow or increase deployment discipline.</p>
    </div>
  )
})

export const WhatIfSimulatorCard = memo(function WhatIfSimulatorCard({
  categories,
  totalIncome,
  totalRepayments,
  totalExpense,
  totalInvestment,
}) {
  const scenarioOptions = useMemo(() => (Array.isArray(categories) ? categories : [])
    .map((entry) => ({
      id: entry?.id || '',
      label: entry?.label || entry?.id || 'Category',
      value: safeNumber(entry?.value),
    }))
    .filter((entry) => entry.id && entry.value > 0), [categories])

  const [selectedCategoryId, setSelectedCategoryId] = useState('')
  const [reductionPct, setReductionPct] = useState(10)

  useEffect(() => {
    if (!scenarioOptions.length) {
      setSelectedCategoryId('')
      return
    }

    if (!scenarioOptions.some((entry) => entry.id === selectedCategoryId)) {
      setSelectedCategoryId(scenarioOptions[0].id)
    }
  }, [scenarioOptions, selectedCategoryId])

  const selectedCategory = scenarioOptions.find((entry) => entry.id === selectedCategoryId) || scenarioOptions[0] || null

  const income = safeNumber(totalIncome)
  const repayments = safeNumber(totalRepayments)
  const expense = safeNumber(totalExpense)
  const investment = safeNumber(totalInvestment)
  const currentSurplus = netCashflow({ income, repayments, expense, investment })
  const reductionAmount = selectedCategory ? (selectedCategory.value * reductionPct) / 100 : 0
  const projectedSurplus = currentSurplus + reductionAmount

  const currentSavingsRate = income > 0 ? Math.round((currentSurplus / income) * 100) : 0
  const projectedSavingsRate = income > 0 ? Math.round((projectedSurplus / income) * 100) : 0

  const maxBarValue = Math.max(1, Math.abs(currentSurplus), Math.abs(projectedSurplus))
  const currentBarWidth = Math.max(4, (Math.abs(currentSurplus) / maxBarValue) * 100)
  const projectedBarWidth = Math.max(4, (Math.abs(projectedSurplus) / maxBarValue) * 100)

  const handlePercentChange = (value) => {
    const parsed = Number(value)
    setReductionPct(clampNumber(Math.round(Number.isFinite(parsed) ? parsed : 0), 0, 60))
  }

  return (
    <div className="card p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="text-label font-semibold text-ink">What-if Surplus Simulator</p>
          <p className="text-[11px] text-ink-3 mt-0.5">Test how category reductions affect year-end surplus before changing your spending plan.</p>
        </div>
        <span className="text-[11px] font-semibold px-2 py-1 rounded-pill bg-ink/[0.06] text-ink">
          Scenario lab
        </span>
      </div>

      {!scenarioOptions.length ? (
        <p className="text-[12px] text-ink-3">No category spend detected for this year yet. Add expenses to run simulations.</p>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
            <div>
              <p className="text-[11px] uppercase tracking-[0.06em] text-ink-3 mb-1">Category</p>
              <Select
                name="whatif-category"
                value={selectedCategory?.id || ''}
                onChange={(event) => setSelectedCategoryId(event.target.value)}
                options={scenarioOptions.map((option) => ({
                  value: option.id,
                  label: `${option.label} (${fmt(option.value, true)})`,
                }))}
              />
            </div>

            <div>
              <div className="flex items-end justify-between gap-2 mb-1">
                <p className="text-[11px] uppercase tracking-[0.06em] text-ink-3">Reduction</p>
                <p className="text-[13px] font-semibold tabular-nums text-ink">{reductionPct}%</p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  name="whatif-reduction-range"
                  min={0}
                  max={60}
                  step={1}
                  value={reductionPct}
                  onChange={(event) => handlePercentChange(event.target.value)}
                  className="w-full accent-brand"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  name="whatif-reduction"
                  aria-label="Reduction percentage"
                  min={0}
                  max={60}
                  step={1}
                  value={reductionPct}
                  onChange={(event) => handlePercentChange(event.target.value)}
                  className="w-16 rounded-card border border-kosha-border bg-kosha-surface px-2 py-1.5 text-[12px] font-semibold text-ink"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">
            <div className="rounded-card bg-kosha-surface-2 p-2.5">
              <p className="text-[11px] text-ink-3">Current surplus</p>
              <p className={`text-[13px] font-semibold tabular-nums ${currentSurplus >= 0 ? 'text-income-text' : 'text-warning-text'}`}>
                {currentSurplus >= 0 ? '+' : '-'}{fmt(Math.abs(currentSurplus))}
              </p>
              <p className="text-[11px] text-ink-3 mt-0.5">{currentSavingsRate}% savings rate</p>
            </div>

            <div className="rounded-card bg-kosha-surface-2 p-2.5">
              <p className="text-[11px] text-ink-3">Potential lift</p>
              <p className="text-[13px] font-semibold tabular-nums text-ink">
                +{fmt(reductionAmount)}
              </p>
              <p className="text-[11px] text-ink-3 mt-0.5">From {selectedCategory?.label || 'selected category'}</p>
            </div>

            <div className="rounded-card bg-kosha-surface-2 p-2.5">
              <p className="text-[11px] text-ink-3">Projected surplus</p>
              <p className={`text-[13px] font-semibold tabular-nums ${projectedSurplus >= 0 ? 'text-income-text' : 'text-warning-text'}`}>
                {projectedSurplus >= 0 ? '+' : '-'}{fmt(Math.abs(projectedSurplus))}
              </p>
              <p className="text-[11px] text-ink-3 mt-0.5">{projectedSavingsRate}% savings rate</p>
            </div>
          </div>

          <div className="rounded-card border border-kosha-border bg-kosha-surface p-3">
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <span className="w-16 text-[11px] text-ink-3">Current</span>
                <div className="flex-1 h-2 rounded-pill overflow-hidden" style={{ background: 'var(--ds-border)' }}>
                  <motion.div
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: Math.max(0, Math.min(1, currentBarWidth / 100)) }}
                    transition={{ duration: 0.5, ease: M3_EASE_DECELERATE }}
                    className="h-full w-full origin-left rounded-pill will-change-transform"
                    style={{
                      background: currentSurplus >= 0 ? 'var(--ds-primary)' : 'var(--ds-expense)',
                    }}
                  />
                </div>
                <span className="text-[11px] font-semibold text-ink tabular-nums w-20 text-right">
                  {fmt(currentSurplus, true)}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span className="w-16 text-[11px] text-ink-3">Projected</span>
                <div className="flex-1 h-2 rounded-pill overflow-hidden" style={{ background: 'var(--ds-border)' }}>
                  <motion.div
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: Math.max(0, Math.min(1, projectedBarWidth / 100)) }}
                    transition={{ duration: 0.5, ease: M3_EASE_DECELERATE }}
                    className="h-full w-full origin-left rounded-pill will-change-transform"
                    style={{
                      background: projectedSurplus >= 0 ? 'var(--ds-accent)' : 'var(--ds-expense)',
                    }}
                  />
                </div>
                <span className="text-[11px] font-semibold text-ink tabular-nums w-20 text-right">
                  {fmt(projectedSurplus, true)}
                </span>
              </div>
            </div>
          </div>

          <p className="text-[11px] text-ink-3 mt-2">
            Assumption: only the selected category changes; income and all other outflows remain constant.
          </p>
        </>
      )}
    </div>
  )
})

const RunwayTooltip = ({ active, payload, label }) => {
  if (!active || !payload?.length) return null
  const months = safeNumber(payload[0]?.value)

  return (
    <div className="tooltip-enter" style={{
      background: 'var(--ds-surface)',
      borderRadius: 12,
      padding: '10px 12px',
      boxShadow: 'var(--ds-shadow-md)',
      border: '1px solid var(--ds-border)',
      minWidth: 148,
    }}>
      <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--ds-text-1)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.03em' }}>
        {label}
      </p>
      <p style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>Coverage</p>
      <p style={{ fontSize: 13, fontWeight: 700, color: C.brand }}>{months.toFixed(1)} months</p>
    </div>
  )
}

export const RunwayCoverageChart = memo(function RunwayCoverageChart({ flowData, currentBalance }) {
  const outflowSeries = useMemo(() => (Array.isArray(flowData) ? flowData : [])
    .map((row) => safeNumber(row?.Outflow || (safeNumber(row?.Spent) + safeNumber(row?.Invested))))
    .filter((value) => value > 0), [flowData])

  const hasOutflowData = outflowSeries.length > 0
  const avgOutflow = hasOutflowData ? mean(outflowSeries) : 0
  const recentOutflow = hasOutflowData ? mean(outflowSeries.slice(-3)) : 0
  const trendOutflow = recentOutflow > 0 ? (recentOutflow * 0.6) + (avgOutflow * 0.4) : avgOutflow

  const baselineReserve = Math.max(0, Math.round(safeNumber(currentBalance)))

  const [reserveCorpusInput, setReserveCorpusInput] = useState(() => String(baselineReserve))
  const isDirtyRef = useRef(false)

  useEffect(() => {
    if (!isDirtyRef.current) {
      setReserveCorpusInput(String(baselineReserve))
    }
  }, [baselineReserve])

  const handleCorpusChange = (event) => {
    isDirtyRef.current = true
    setReserveCorpusInput(event.target.value)
  }

  if (!hasOutflowData) {
    return (
      <div className="card p-4">
        <p className="text-label font-semibold text-ink">Runway Coverage</p>
        <p className="text-[12px] text-ink-3 mt-1">Runway appears once enough monthly outflow data is available.</p>
      </div>
    )
  }

  const reserveAmount = Math.max(0, parseAmountText(reserveCorpusInput))

  const scenarioData = [
    { name: 'Current trend', short: 'Trend', multiplier: 1, color: C.brand },
    { name: '+10% outflow', short: '+10%', multiplier: 1.1, color: C.brandMid },
    { name: '+20% stress', short: '+20%', multiplier: 1.2, color: C.accent },
  ].map((scenario) => {
    const months = runwayMonths(reserveAmount, trendOutflow, scenario.multiplier)
    return {
      ...scenario,
      months: Number(months.toFixed(1)),
    }
  })

  const maxMonths = Math.max(...scenarioData.map((row) => row.months), 0)
  const baselineMonths = scenarioData[0]?.months || 0

  return (
    <div className="card p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="text-label font-semibold text-ink">Runway Coverage</p>
          <p className="text-[11px] text-ink-3 mt-0.5">Months of expense+investment coverage if income slows at current outflow pace.</p>
        </div>
        <span className="text-[11px] font-semibold px-2 py-1 rounded-pill bg-ink/[0.06] text-ink">
          {baselineMonths.toFixed(1)} months
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mb-3">
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Trend outflow / month</p>
          <p className="text-[13px] font-semibold tabular-nums text-ink">{fmt(trendOutflow, true)}</p>
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">Runway corpus</p>
          <p className="text-[13px] font-semibold tabular-nums text-ink">{fmt(reserveAmount, true)}</p>
        </div>
        <div className="rounded-card bg-kosha-surface-2 p-2.5">
          <p className="text-[11px] text-ink-3">12m target</p>
          <p className="text-[13px] font-semibold tabular-nums text-ink">{fmt(trendOutflow * 12, true)}</p>
        </div>
      </div>

      <div className="mb-3">
        <div className="flex items-center justify-between gap-2 mb-1">
          <p className="text-[11px] uppercase tracking-[0.06em] text-ink-3">Adjust runway corpus</p>
          <span className="text-[12px] font-semibold tabular-nums text-accent-text">{fmt(reserveAmount, true)}</span>
        </div>
        <p className="text-[11px] text-ink-3 mb-1.5">Starts at your current balance. Change it to try another amount.</p>
        <input
          type="text"
          inputMode="decimal"
          name="runway-corpus"
          aria-label="Runway corpus amount"
          value={reserveCorpusInput}
          onChange={handleCorpusChange}
          className="w-full rounded-card border border-kosha-border bg-kosha-surface px-3 py-2 text-[12px] font-semibold tabular-nums text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/25"
        />
      </div>

      <ResponsiveContainer width="100%" height={200} initialDimension={{ width: 320, height: 200 }}>
        <BarChart data={scenarioData} margin={{ top: 6, right: 12, left: 12, bottom: 0 }}>
          <XAxis
            dataKey="short"
            tick={{ fontSize: 11, fill: 'var(--ds-text-3)', fontWeight: 500 }}
            axisLine={false}
            tickLine={false}
            interval={0}
          />
          <YAxis hide domain={[0, Math.max(6, Math.ceil(maxMonths * 1.15))]} />
          <Tooltip content={<RunwayTooltip />} cursor={{ fill: 'var(--ds-border)' }} />
          <ReferenceLine y={12} stroke="rgba(var(--ds-primary-rgb),0.24)" strokeDasharray="4 4" />
          <Bar dataKey="months" radius={[8, 8, 0, 0]} maxBarSize={34} isAnimationActive={false}>
            {scenarioData.map((scenario) => (
              <Cell key={scenario.name} fill={scenario.color} fillOpacity={0.94} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>

      <div className="flex justify-center gap-6 pt-1">
        {scenarioData.map((scenario) => (
          <div key={scenario.name} className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-full" style={{ background: scenario.color }} />
            <span className="text-[11px] text-ink-3">{scenario.name}</span>
          </div>
        ))}
      </div>

      <p className="text-[11px] text-ink-3 pt-2">Runway uses weighted outflow trend (last 3 months + yearly average) for more realistic coverage planning.</p>
    </div>
  )
})

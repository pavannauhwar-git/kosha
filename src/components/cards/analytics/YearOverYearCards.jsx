import { useEffect, useMemo, useState } from 'react'
import { useQueries } from '@tanstack/react-query'
import { useReducedMotion } from 'framer-motion'
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from 'recharts'
import { fetchYearSummary } from '../../../hooks/useTransactions'
import { useActiveWallet } from '../../../lib/walletStore'
import { fmt } from '../../../lib/utils'
import { netCashflow } from '../../../lib/cashflow'
import { compactTick } from '../../../lib/compactTick'
import Select from '../../ui/Select'

function deltaPct(current, previous) {
  const c = Number(current || 0)
  const p = Number(previous || 0)
  if (c === 0 && p === 0) return 0
  if (p === 0) return null
  return Math.round(((c - p) / Math.abs(p)) * 100)
}

function MetricTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null

  return (
    <div className="tooltip-enter rounded-card bg-kosha-surface-2 p-3 shadow-card min-w-[180px]">
      <p className="text-[11px] font-semibold text-ink mb-1">{label}</p>
      {payload.map((row) => (
        <div key={row.dataKey} className="flex items-center justify-between gap-3 text-[11px]">
          <span style={{ color: row.dataKey === 'current' ? 'var(--ds-primary)' : 'var(--ds-accent-text)' }}>{row.name}</span>
          <span className="font-semibold text-ink tabular-nums">{fmt(Number(row.value || 0), true)}</span>
        </div>
      ))}
    </div>
  )
}

function NetTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null
  const row = payload[0]?.payload || {}

  return (
    <div className="tooltip-enter rounded-card bg-kosha-surface-2 p-3 shadow-card min-w-[172px]">
      <p className="text-[11px] font-semibold text-ink mb-1">{label}</p>
      <div className="flex items-center justify-between gap-3 text-[11px]">
        <span className="text-ink-3">Net</span>
        <span className={`font-semibold tabular-nums ${Number(row.net || 0) >= 0 ? 'text-income-text' : 'text-warning-text'}`}>
          {Number(row.net || 0) >= 0 ? '+' : '-'}{fmt(Math.abs(Number(row.net || 0)), true)}
        </span>
      </div>
    </div>
  )
}

export default function YearOverYearCards({ years, currentYear, enabled = true }) {
  const targetUserId = useActiveWallet()
  const shouldReduceMotion = useReducedMotion()

  const yearQueries = useQueries({
    queries: years.map((year) => ({
      queryKey: ['yearYoy', year, targetUserId],
      queryFn: () => fetchYearSummary(year, targetUserId),
      enabled: enabled && !!targetUserId,
      staleTime: 5 * 60 * 1000,
      // Adding an entry invalidates these while Analytics is closed, and they
      // are left out of focus refetch (GlobalRealtimeSync), so refetch here.
      refetchOnMount: true,
    })),
  })

  const isLoading = yearQueries.some((q) => q.isLoading || q.isFetching)

  const dataSignature = yearQueries.map((q) => q.dataUpdatedAt || 0).join(':')
  const points = useMemo(() => {
    return years.map((year, idx) => {
      const loaded = yearQueries[idx]?.data != null
      const payload = yearQueries[idx]?.data || {}
      const income = Number(payload.totalIncome || 0)
      const spent = Number(payload.totalExpense || 0)
      const invested = Number(payload.totalInvestment || 0)
      const repayments = Number(payload.totalRepayments || 0)

      return {
        year,
        loaded,
        active: loaded && (income !== 0 || spent !== 0 || invested !== 0 || repayments !== 0),
        income,
        spent,
        invested,
        net: netCashflow({ income, repayments, expense: spent, investment: invested }),
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- yearQueries gets a new array ref every render; dataSignature tracks actual payload updates
  }, [years, dataSignature])

  const selectableYears = useMemo(
    () => points
      .filter((row) => row.active && row.year !== currentYear)
      .map((row) => row.year),
    [points, currentYear]
  )

  const [compareYear, setCompareYear] = useState(() => selectableYears[selectableYears.length - 1] || null)

  useEffect(() => {
    if (!selectableYears.length) {
      setCompareYear(null)
      return
    }

    if (!selectableYears.includes(compareYear)) {
      setCompareYear(selectableYears[selectableYears.length - 1])
    }
  }, [selectableYears, compareYear])

  const currentPoint = useMemo(
    () => points.find((row) => row.year === currentYear && row.loaded) || null,
    [points, currentYear]
  )

  const comparePoint = useMemo(() => {
    if (compareYear == null) return null
    return points.find((row) => row.year === compareYear && row.active) || null
  }, [points, compareYear])

  if (isLoading && (!currentPoint || !comparePoint)) {
    return (
      <div className="card p-4 border-0 min-h-[380px] flex flex-col justify-between">
        <div className="flex items-center justify-between mb-2">
          <p className="section-label">Year over year trends</p>
          <span className="text-caption text-ink-3">Loading</span>
        </div>
        <div className="space-y-2.5 flex-1 flex flex-col justify-center">
          <div className="h-16 rounded-card shimmer" />
          <div className="h-[180px] rounded-card shimmer" />
          <div className="h-24 rounded-card shimmer" />
        </div>
      </div>
    )
  }

  if (!currentPoint || !comparePoint) {
    return (
      <div className="card p-4 border-0">
        <div className="flex items-center justify-between mb-2">
          <p className="section-label">Year over year trends</p>
          <span className="text-caption text-ink-3">No history</span>
        </div>
        <p className="text-[12px] text-ink-3">Need at least two years of data to compare trends.</p>
      </div>
    )
  }

  const metricRows = [
    {
      label: 'Income',
      current: currentPoint.income,
      compare: comparePoint.income,
      tone: 'text-income-text',
    },
    {
      label: 'Spent',
      current: currentPoint.spent,
      compare: comparePoint.spent,
      tone: 'text-expense-text',
    },
    {
      label: 'Invested',
      current: currentPoint.invested,
      compare: comparePoint.invested,
      tone: 'text-invest-text',
    },
    {
      label: 'Net',
      current: currentPoint.net,
      compare: comparePoint.net,
      tone: currentPoint.net >= 0 ? 'text-income-text' : 'text-warning-text',
    },
  ]

  const comparisonChartRows = metricRows.map((row) => ({
    metric: row.label,
    current: row.current,
    compare: row.compare,
  }))

  const trendRows = points.map((row) => ({
    ...row,
    barColor: row.year === currentYear
      ? 'var(--ds-primary)'
      : row.year === compareYear
        ? 'var(--ds-accent)'
        : 'rgba(var(--ds-primary-rgb), 0.22)',
  }))

  return (
    <div className="card p-4 border-0">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
        <div>
          <p className="section-label">Year over year trends</p>
          <p className="text-[11px] text-ink-3 mt-0.5">Compare the selected year against another year and inspect long-term net trend.</p>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-ink-3">
          <span>Compare with</span>
          <Select
            name="yoy-compare-year"
            aria-label="Compare with year"
            value={compareYear || ''}
            onChange={(event) => setCompareYear(Number(event.target.value))}
            options={selectableYears.map((year) => ({
              value: year,
              label: String(year),
            }))}
            className="min-w-[104px]"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-2.5">
        {metricRows.map((row) => {
          const delta = deltaPct(row.current, row.compare)
          return (
            <div key={`metric-${row.label}`} className="rounded-card bg-kosha-surface-2 p-2.5">
              <p className="text-[11px] text-ink-3">{row.label}</p>
              <p className={`text-[13px] font-semibold tabular-nums ${row.tone}`}>{fmt(row.current, true)}</p>
              <p className="text-[11px] text-ink-3 mt-0.5">
                vs {compareYear}: {delta == null ? 'n/a' : `${delta >= 0 ? '+' : ''}${delta}%`}
              </p>
            </div>
          )
        })}
      </div>

      <div className="rounded-card bg-kosha-surface-2 p-3 mb-2.5">
        <p className="text-[11px] text-ink-3 mb-1.5">Metric comparison: {currentYear} vs {compareYear}</p>
        <ResponsiveContainer width="100%" height={220} initialDimension={{ width: 320, height: 220 }}>
          <BarChart data={comparisonChartRows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--ds-border)" />
            <XAxis
              dataKey="metric"
              tick={{ fontSize: 11, fill: 'var(--ds-text-3)', fontWeight: 500 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tickFormatter={compactTick}
              tick={{ fontSize: 11, fill: 'var(--ds-text-3)' }}
              axisLine={false}
              tickLine={false}
              width={34}
            />
            <Tooltip content={<MetricTooltip />} />
            <Bar dataKey="compare" name={String(compareYear)} fill="var(--ds-accent)" radius={[6, 6, 0, 0]} maxBarSize={20} isAnimationActive={!shouldReduceMotion} />
            <Bar dataKey="current" name={String(currentYear)} fill="var(--ds-primary)" radius={[6, 6, 0, 0]} maxBarSize={20} isAnimationActive={!shouldReduceMotion} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="rounded-card bg-kosha-surface-2 p-2.5">
        <p className="text-[11px] text-ink-3 mb-1.5">Net trend by year</p>
        <ResponsiveContainer width="100%" height={168} initialDimension={{ width: 320, height: 168 }}>
          <BarChart data={trendRows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--ds-border)" />
            <XAxis
              dataKey="year"
              tick={{ fontSize: 11, fill: 'var(--ds-text-3)', fontWeight: 500 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tickFormatter={compactTick}
              tick={{ fontSize: 11, fill: 'var(--ds-text-3)' }}
              axisLine={false}
              tickLine={false}
              width={34}
            />
            <Tooltip content={<NetTooltip />} />
            <Bar dataKey="net" radius={[6, 6, 0, 0]} isAnimationActive={!shouldReduceMotion}>
              {trendRows.map((row) => (
                <Cell key={`net-year-${row.year}`} fill={row.barColor} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

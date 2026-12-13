import { memo } from 'react'
import { motion } from 'framer-motion'
import { fmt, splitFmtAmount, toDisplayAmount } from '../../../lib/utils'
import { savingsRate, formatSavingsRate } from '../../../lib/cashflow'
import { C } from '../../../lib/colors'
import { MONTH_NAMES } from '../../../lib/constants'
import { M3_EASE_DECELERATE, M3_SPRING_EXPRESSIVE } from '../../../lib/animations'
import AnimatedAmount from '../../ui/AnimatedAmount'

function getHeroAmountClass(length) {
  if (length <= 11) return 'text-[clamp(1.92rem,8.9vw,3.12rem)]'
  if (length <= 14) return 'text-[clamp(1.72rem,8.1vw,2.78rem)]'
  if (length <= 17) return 'text-[clamp(1.5rem,7.2vw,2.44rem)]'
  return 'text-[clamp(1.28rem,6.2vw,2.12rem)]'
}

function getHeroStatClass(length) {
  if (length <= 10) return 'text-[clamp(0.82rem,3.2vw,1rem)] sm:text-[14px]'
  if (length <= 13) return 'text-[clamp(0.76rem,2.95vw,0.94rem)] sm:text-[13px]'
  return 'text-[clamp(0.7rem,2.7vw,0.88rem)] sm:text-[12px]'
}

const MonthHeroCard = memo(function MonthHeroCard({ month, year, data }) {
  const safeMonth = Math.max(1, Math.min(12, month || 1))
  const earned = data?.earned || 0
  const spent = data?.expense || 0
  const invested = data?.investment || 0
  const balance = toDisplayAmount(data?.balance || 0)
  const balanceParts = splitFmtAmount(balance)
  const balanceClass = getHeroAmountClass(balanceParts.totalLength)
  const rate = savingsRate(earned, spent)
  const rateLabel = formatSavingsRate(rate)
  const heroAccentStrong = C.heroAccent
  const heroBadgeStyle = {
    background: 'rgba(255,255,255,0.12)',
    border: '1px solid rgba(255,255,255,0.2)',
    boxShadow: '0 4px 12px rgba(0,0,0,0.06)',
  }


  const barPct = Math.max(0, Math.min(100, rate ?? 0)) / 100

  return (
    <motion.div
      className="card-hero p-5 sm:p-6 relative overflow-hidden"
      initial={{ opacity: 0, y: 12, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={M3_SPRING_EXPRESSIVE}
    >
      <div className="flex items-center justify-between mb-3.5">
        <p className="text-[11px] font-semibold tracking-[0.18em] uppercase" style={{ color: heroAccentStrong }}>
          {MONTH_NAMES[safeMonth - 1].slice(0, 3)} {year}
        </p>
        <p className="text-[11px] font-semibold tracking-[0.2em] uppercase" style={{ color: C.heroDimmer }}>
          KOSHA
        </p>
      </div>

      <p className="text-[11px] font-medium mb-1 tracking-wide" style={{ color: C.heroLabel }}>Monthly balance</p>
      <p
        className={`${balanceClass} font-bold leading-[0.95] tracking-tight tabular-nums max-w-full whitespace-normal [overflow-wrap:anywhere] text-white`}
        style={balance < 0 ? { color: C.heroNegative } : undefined}
      >
        <AnimatedAmount
          value={balance}
          renderParts={(animatedVal) => {
            const parts = splitFmtAmount(animatedVal)
            return (
              <>
                {parts.main}
                {parts.decimal && (
                  <span className="text-[0.6em] font-semibold opacity-75 align-baseline ml-[0.04em]">
                    {parts.decimal}
                  </span>
                )}
              </>
            )
          }}
        />
      </p>

      <div
        className="mt-2.5 mb-5 inline-flex items-center px-3 py-1.5 rounded-pill backdrop-blur-md"
        style={heroBadgeStyle}
      >
        <span className="text-[12px] font-semibold tracking-wide text-white">
          {typeof rate === 'number' && rate < 0 ? (
            <span style={{ color: heroAccentStrong }}>Overspent this month</span>
          ) : (
            <>
              <span style={{ color: heroAccentStrong }}>{rateLabel}</span> saved this month
            </>
          )}
        </span>
      </div>

      <div className="mb-3.5" style={{ borderTop: `1px solid ${C.heroDivider}` }} />

      {/* Stat chips — subtle M3 Expressive stagger */}
      <div className="flex justify-between gap-2">
        {[
          { label: 'Earned',   val: earned   },
          { label: 'Spent',    val: spent    },
          { label: 'Invested', val: invested },
        ].map((s, i) => {
          const statText = fmt(s.val)
          const statValueClass = getHeroStatClass(statText.length)

          return (
            <motion.div
              key={s.label}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, delay: i * 0.035, ease: M3_EASE_DECELERATE }}
              className="flex-1 min-w-0 px-3 py-2.5 hero-stat-chip"
            >
              <p className="text-[11px] mb-0.5 truncate tracking-wide" style={{ color: C.heroLabel }}>
                {s.label}
              </p>
              <p className={`${statValueClass} font-semibold text-white tabular-nums leading-tight tracking-[-0.01em] whitespace-normal [overflow-wrap:anywhere]`}>
                <AnimatedAmount value={s.val} format={fmt} />
              </p>
            </motion.div>
          )
        })}
      </div>

      {/* Savings progress bar — scaleX (compositor-accelerated) */}
      <div className="mt-3.5">
        <div className="flex justify-between mb-2">
          <span className="text-[11px] tracking-wide" style={{ color: C.heroLabel }}>Savings rate</span>
          <span className="text-[12px] font-semibold" style={{ color: heroAccentStrong }}>{rateLabel}</span>
        </div>
        <div className="bar-dark-track">
          <div
            className="bar-dark-fill"
            style={{ '--bar-pct': barPct }}
          />
        </div>
      </div>
    </motion.div>
  )
})

export default MonthHeroCard

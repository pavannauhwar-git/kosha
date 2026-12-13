import { memo } from 'react'
import { motion } from 'framer-motion'
import { fmt, splitFmtAmount } from '../../../lib/utils'
import { safeNumber } from '../../../lib/safeNumber'
import { formatSavingsRate } from '../../../lib/cashflow'
import { C } from '../../../lib/colors'
import { M3_EASE_DECELERATE, M3_SPRING_EXPRESSIVE, M3_SPRING_SNAPPY } from '../../../lib/animations'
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

const DashboardHeroCard = memo(function DashboardHeroCard({
  loading = false,
  runningBalance,
  rate,
  earned,
  spent,
  invested,
  billsDueTotal = 0,
  safeHorizonLabel = '',
  heroMode,
  onSetHeroMode,
}) {
  if (loading) {
    return (
      <motion.div
        className="card-hero p-5 sm:p-6 relative overflow-hidden"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.22, ease: [0.05, 0.7, 0.1, 1] }}
      >
        <div className="fade-in">
          <div className="flex items-center justify-between mb-3.5 gap-2">
            <div className="h-3 w-24 rounded-full shimmer opacity-70" />
            <div className="h-6 w-24 rounded-pill shimmer opacity-30" />
          </div>
          <div>
            <div className="h-[3.12rem] w-48 rounded-xl shimmer opacity-80" />
          </div>
          <div className="mt-2.5 mb-5 h-[28px] w-32 rounded-pill shimmer opacity-60" />
          <div className="mb-3.5 border-t border-white/10" />
          <div className="flex justify-between gap-2">
            {[1, 2, 3].map((slot) => (
              <div key={slot} className="flex-1 min-w-0 px-3 py-2.5 rounded-2xl bg-white/10">
                <div className="h-3 w-10 rounded-full shimmer opacity-55" />
                <div className="mt-2 h-4 w-16 rounded-full shimmer opacity-70" />
              </div>
            ))}
          </div>
          <div className="mt-3.5">
            <div className="flex justify-between mb-2">
              <div className="h-3 w-20 rounded-full shimmer opacity-55" />
              <div className="h-3 w-8 rounded-full shimmer opacity-65" />
            </div>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full w-[40%] shimmer opacity-70" />
            </div>
          </div>
        </div>
      </motion.div>
    )
  }

  const safeToSpend = typeof runningBalance === 'number'
    ? Math.max(0, runningBalance - (Number(billsDueTotal) || 0))
    : null

  const mainValueNumber = heroMode === 'balance' ? runningBalance : safeToSpend
  const mainParts = splitFmtAmount(mainValueNumber)
  const mainValueClass = getHeroAmountClass(mainParts.totalLength)

  const heroBadgeStyle = {
    background: 'rgba(255,255,255,0.12)',
    border: '1px solid rgba(255,255,255,0.2)',
    boxShadow: '0 4px 12px rgba(0,0,0,0.06)',
  }

  const rateLabel = formatSavingsRate(rate)
  const isOverspent = typeof rate === 'number' && rate < 0
  const barPct = Math.max(0, Math.min(100, safeNumber(rate, 0))) / 100

  return (
    <motion.div
      className="card-hero p-5 sm:p-6 relative overflow-hidden"
      initial={{ opacity: 0, y: 12, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={M3_SPRING_EXPRESSIVE}
    >
      {/* Top row — label + mode switch */}
      <div className="flex items-center justify-between mb-3.5 gap-2">
        <p className="text-[11px] font-semibold tracking-[0.18em] uppercase"
          style={{ color: C.heroAccent }}>
          {heroMode === 'balance' ? 'Total balance' : `Safe to spend ${safeHorizonLabel}`.trim()}
        </p>

        <div className="inline-flex items-center rounded-pill p-0.5"
          style={{ background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.14)' }}>
          <button
            type="button"
            onClick={() => onSetHeroMode?.('balance')}
            className={`relative h-6 px-2.5 rounded-pill text-[11px] font-semibold transition-colors ${heroMode === 'balance' ? 'text-white' : 'text-white/90 hover:text-white'}`}
          >
            {heroMode === 'balance' && (
              <motion.span
                layoutId="dashboard-hero-mode-pill"
                aria-hidden="true"
                className="absolute inset-0 rounded-pill"
                style={{ background: 'rgba(255,255,255,0.22)' }}
                transition={M3_SPRING_SNAPPY}
              />
            )}
            <span className="relative z-10">Balance</span>
          </button>
          <button
            type="button"
            onClick={() => onSetHeroMode?.('safe')}
            className={`relative h-6 px-2.5 rounded-pill text-[11px] font-semibold transition-colors ${heroMode === 'safe' ? 'text-white' : 'text-white/90 hover:text-white'}`}
          >
            {heroMode === 'safe' && (
              <motion.span
                layoutId="dashboard-hero-mode-pill"
                aria-hidden="true"
                className="absolute inset-0 rounded-pill"
                style={{ background: 'rgba(255,255,255,0.22)' }}
                transition={M3_SPRING_SNAPPY}
              />
            )}
            <span className="relative z-10">Safe</span>
          </button>
        </div>
      </div>

      {/* Main amount — large; paise rendered at 60% scale for premium hierarchy */}
      <div>
        <p
          className={`${mainValueClass} font-bold text-white leading-[0.95] tracking-tight tabular-nums max-w-full whitespace-normal [overflow-wrap:anywhere]`}
          style={mainValueNumber < 0 ? { color: C.heroNegative } : undefined}
        >
          <AnimatedAmount
            value={mainValueNumber}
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
      </div>

      {/* Savings badge */}
      <div
        className="mt-2.5 mb-5 inline-flex items-center px-3 py-1.5 rounded-pill backdrop-blur-md"
        style={heroBadgeStyle}
      >
        <span className="text-[12px] font-semibold tracking-wide text-white">
          {isOverspent ? (
            <span style={{ color: C.heroAccent }}>Overspent this month</span>
          ) : (
            <>
              <span style={{ color: C.heroAccent }}>{rateLabel}</span> saved this month
            </>
          )}
        </span>
      </div>

      {/* Divider */}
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
              <p className="text-[11px] mb-0.5 truncate tracking-wide"
                style={{ color: C.heroLabel }}>{s.label}</p>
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
          <span className="text-[11px] tracking-wide" style={{ color: C.heroLabel }}>
            Savings rate
          </span>
          <span className="text-[12px] font-semibold" style={{ color: C.heroAccent }}>
            {rateLabel}
          </span>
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

export default DashboardHeroCard

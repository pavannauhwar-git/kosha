import { useState, useRef, useEffect, useLayoutEffect } from 'react'
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion'
import { MagnifyingGlass, X, Faders, Plus, BookOpen, CircleNotch } from '@phosphor-icons/react'
import Input from '../ui/Input'
import Select from '../ui/Select'
import FilterRow from '../common/FilterRow'
import SectionHeader from '../common/SectionHeader'
import { M3_SPRING_SPATIAL } from '../../lib/animations'
import { PAYMENT_MODES } from '../../lib/categories'
import { MONTH_SHORT } from '../../lib/constants'
import { formatMonthInputLabel, monthInputFromDate } from '../../lib/dateUtils'

export const TYPES = [
  { id: 'all', label: 'All' },
  { id: 'expense', label: 'Expenses' },
  { id: 'income', label: 'Income' },
  { id: 'investment', label: 'Invest' },
]

export const DATE_PRESETS = [
  { id: 'all', label: 'All time' },
  { id: '7d', label: 'Last 7d' },
  { id: 'month', label: 'This month' },
  { id: 'prev-month', label: 'Last month' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'custom-month', label: 'Specific month' },
]

export const TYPE_CHIP = {
  all: 'bg-brand text-brand-on border-brand',
  expense: 'bg-expense-bg text-expense-text border-expense-border',
  income: 'bg-income-bg text-income-text border-income-border',
  investment: 'bg-invest-bg text-invest-text border-invest-border',
}

const TYPE_CHIP_TEXT = {
  all: 'text-brand-on',
  expense: 'text-expense-text',
  income: 'text-income-text',
  investment: 'text-invest-text',
}

const TYPE_CHIP_PILL = {
  all: 'bg-brand border-brand',
  expense: 'bg-expense-bg border-expense-border',
  income: 'bg-income-bg border-income-border',
  investment: 'bg-invest-bg border-invest-border',
}

/**
 * Horizontal-only sliding pill anchored inside a scrolling filter row.
 * Uses local offsetLeft/offsetWidth (never viewport projection) so the pill
 * cannot jump vertically when panels expand above, the page scales on route
 * transition, or the row scrolls horizontally.
 */
function SlidingPillTrack({ activeKey, pillClassName, children }) {
  const trackRef = useRef(null)
  const shouldReduceMotion = useReducedMotion()
  const [pill, setPill] = useState(null)
  const lastKeyRef = useRef(activeKey)

  useLayoutEffect(() => {
    const track = trackRef.current
    if (!track) return undefined

    const keyChanged = lastKeyRef.current !== activeKey
    lastKeyRef.current = activeKey

    const measure = (allowAnimate) => {
      const activeEl = track.querySelector('[data-pill-active="true"]')
      if (!activeEl) {
        setPill(null)
        return
      }
      const next = {
        left: activeEl.offsetLeft,
        top: activeEl.offsetTop,
        width: activeEl.offsetWidth,
        height: activeEl.offsetHeight,
      }
      setPill((prev) => {
        if (
          prev
          && prev.left === next.left
          && prev.top === next.top
          && prev.width === next.width
          && prev.height === next.height
        ) {
          return prev
        }
        return {
          ...next,
          animate: !!prev && allowAnimate,
        }
      })
    }

    measure(keyChanged)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => measure(false)) : null
    if (observer) observer.observe(track)
    return () => observer?.disconnect()
  }, [activeKey])

  const hasRect = !!pill && pill.width > 0
  const shouldAnimate = hasRect && pill.animate && !shouldReduceMotion

  return (
    <div
      ref={trackRef}
      className="relative inline-flex items-center gap-0.5 shrink-0 rounded-pill p-0.5 bg-kosha-surface-2 border border-kosha-border"
    >
      {hasRect && (
        <motion.span
          aria-hidden="true"
          className={`pointer-events-none absolute left-0 rounded-pill border shadow-card transition-[background-color,border-color] duration-150 ${pillClassName}`}
          initial={false}
          animate={{ x: pill.left, width: pill.width }}
          style={{ top: pill.top, height: pill.height }}
          transition={shouldAnimate ? M3_SPRING_SPATIAL : { duration: 0 }}
        />
      )}
      {typeof children === 'function' ? children(hasRect) : children}
    </div>
  )
}

export default function TransactionFilterBar({
  search,
  setSearch,
  isSearchDebouncing,
  linkedLoanFilter,
  linkedBillFilter,
  linkedSplitExpenseFilter,
  linkedSplitSettlementFilter,
  clearLinkedFilters,
  total,
  
  datePreset,
  handleDatePreset,
  selectedMonth,
  selectedMonthParts,
  updateSelectedMonth,
  monthFilterYearOptions,
  setDisplayCount,

  typeFilter,
  handleTypeFilter,
  catFilter,
  handleCatFilter,
  getCategoryLabel,
  
  paymentModeFilter,
  handlePaymentModeFilter,
  getPaymentModeLabel,
  
  setShowCreateCategory,
  filterCategories,
}) {
  const [showCats, setShowCats] = useState(false)
  const [showPaymentModes, setShowPaymentModes] = useState(false)
  const categoryPanelRef = useRef(null)
  const paymentPanelRef = useRef(null)
  const categoryTriggerRef = useRef(null)
  const paymentTriggerRef = useRef(null)

  useEffect(() => {
    if (!showCats && !showPaymentModes) return

    function handlePointerDown(event) {
      const target = event.target
      if (!(target instanceof Node)) return

      const insideCategory =
        categoryPanelRef.current?.contains(target) ||
        categoryTriggerRef.current?.contains(target)
      const insidePayment =
        paymentPanelRef.current?.contains(target) ||
        paymentTriggerRef.current?.contains(target)

      if (!insideCategory && !insidePayment) {
        setShowCats(false)
        setShowPaymentModes(false)
      }
    }

    function handleEscape(event) {
      if (event.key !== 'Escape') return
      setShowCats(false)
      setShowPaymentModes(false)
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleEscape)

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleEscape)
    }
  }, [showCats, showPaymentModes])

  return (
    <>
      <div className="px-4 pt-3.5 pb-3 border-b border-kosha-border bg-kosha-card-header">
        <p className="text-[15px] font-semibold text-ink">Find and filter</p>
        <p className="text-[12px] text-ink-3 mt-0.5">Search by merchant or note, then narrow by date, type, category, and payment mode.</p>

        <AnimatePresence>
          {(linkedLoanFilter || linkedBillFilter || linkedSplitExpenseFilter || linkedSplitSettlementFilter) && (
            <motion.div
              key="linked-filter-chip"
              initial={{ opacity: 0, y: -4, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -4, scale: 0.97 }}
              transition={M3_SPRING_SPATIAL}
              className="mt-3 flex flex-wrap gap-2"
            >
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-pill bg-brand-container text-on-brand-container border border-brand/20">
                <BookOpen size={13} className="shrink-0" />
                <span className="text-[11px] font-semibold">
                  {linkedLoanFilter ? 'Loan history' :
                    linkedBillFilter ? 'Bill history' :
                      linkedSplitExpenseFilter ? 'Split expense' :
                        'Split settlement'}
                </span>
                {total > 0 && (
                  <span className="text-[11px] opacity-60 font-medium tabular-nums">· {total} records</span>
                )}
                <button
                  type="button"
                  onClick={clearLinkedFilters}
                  aria-label="Clear linked filter"
                  className="ml-0.5 p-0.5 hover:bg-brand/10 rounded-full transition-colors flex items-center justify-center"
                  title="Clear linked filter"
                >
                  <X size={12} weight="bold" />
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="mt-3">
          <Input
            name="transaction-search"
            placeholder="Search transactions..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setDisplayCount(50)
            }}
            icon={<MagnifyingGlass size={14} className="text-ink-3 pointer-events-none" />}
            iconRight={
              isSearchDebouncing ? (
                <CircleNotch size={13} className="text-ink-3 animate-spin" />
              ) : search ? (
                <button
                  type="button"
                  aria-label="Clear search"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setSearch('')
                    setDisplayCount(50)
                  }}
                  className="text-ink-3"
                >
                  <X size={13} />
                </button>
              ) : null
            }
          />
        </div>

        {isSearchDebouncing && (
          <p className="text-[11px] text-ink-3 mt-1.5">Updating results…</p>
        )}
      </div>

      <div className="px-4 py-3.5 space-y-2.5">
        <SectionHeader
          title="Date window"
          subtitle="Set the time horizon for visible transaction rows."
        />
        <FilterRow>
          <SlidingPillTrack activeKey={datePreset} pillClassName="bg-brand border-brand">
            {(hasPill) => DATE_PRESETS.map((preset) => {
              const isActive = datePreset === preset.id
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-pill-active={isActive ? 'true' : undefined}
                  aria-pressed={isActive}
                  onClick={() => handleDatePreset(preset.id)}
                  className={`chip-control chip-control-sm relative z-10 border-transparent ${isActive
                    ? (hasPill ? 'bg-transparent text-brand-on' : 'bg-brand text-brand-on border-brand')
                    : 'bg-transparent text-ink-3 hover:text-ink'
                    }`}
                >
                  {preset.label}
                </button>
              )
            })}
          </SlidingPillTrack>
        </FilterRow>

        <AnimatePresence>
          {datePreset === 'custom-month' && (
            <motion.div
              initial={{ opacity: 0, y: -8, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.985 }}
              transition={M3_SPRING_SPATIAL}
              className="mini-panel p-3"
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-[11px] uppercase tracking-wide text-ink-3">Choose month</p>
                <button
                  type="button"
                  onClick={() => {
                    const current = monthInputFromDate()
                    updateSelectedMonth(current.split('-')[0], current.split('-')[1])
                    setDisplayCount(50)
                  }}
                  className="chip-control chip-control-sm bg-kosha-surface text-ink-2 border-kosha-border hover:bg-kosha-surface-2"
                >
                  Current month
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-[1fr_120px] gap-2">
                <Select
                  name="transactions-month-filter-month"
                  value={selectedMonthParts.month}
                  onChange={(event) => updateSelectedMonth(selectedMonthParts.year, event.target.value)}
                  options={MONTH_SHORT.map((monthLabel, index) => ({
                    value: index + 1,
                    label: monthLabel,
                  }))}
                />

                <Select
                  name="transactions-month-filter-year"
                  value={selectedMonthParts.year}
                  onChange={(event) => updateSelectedMonth(event.target.value, selectedMonthParts.month)}
                  options={monthFilterYearOptions.map((optionYear) => ({
                    value: optionYear,
                    label: String(optionYear),
                  }))}
                />
              </div>

              <p className="text-[11px] text-ink-3 mt-1">Filtering: {formatMonthInputLabel(selectedMonth)}</p>
            </motion.div>
          )}
        </AnimatePresence>

        <SectionHeader
          title="Type and facets"
          subtitle="Combine type, category, and payment chips to isolate exact rows quickly."
        />

        <FilterRow>
          <SlidingPillTrack activeKey={typeFilter} pillClassName={TYPE_CHIP_PILL[typeFilter] || TYPE_CHIP_PILL.all}>
            {(hasPill) => TYPES.map((t) => {
              const isActive = typeFilter === t.id
              return (
                <button
                  key={t.id}
                  type="button"
                  data-pill-active={isActive ? 'true' : undefined}
                  aria-pressed={isActive}
                  onClick={() => handleTypeFilter(t.id)}
                  className={`chip-control chip-control-sm relative z-10 border-transparent ${isActive
                    ? (hasPill ? `bg-transparent ${TYPE_CHIP_TEXT[t.id]}` : TYPE_CHIP[t.id])
                    : 'bg-transparent text-ink-3 hover:text-ink'}`}
                >
                  {t.label}
                </button>
              )
            })}
          </SlidingPillTrack>

          <button
            ref={categoryTriggerRef}
            type="button"
            onClick={() => {
              setShowCats(v => !v)
              setShowPaymentModes(false)
            }}
            aria-expanded={showCats}
            aria-controls="txn-category-filter-panel"
            className={`chip-control chip-control-sm ${catFilter
              ? 'bg-brand text-brand-on border-brand'
              : 'bg-kosha-surface text-ink-3 border-kosha-border hover:bg-kosha-surface-2'}`}
          >
            <Faders size={11} />
            {catFilter ? getCategoryLabel(catFilter) : 'Category'}
          </button>

          <button
            ref={paymentTriggerRef}
            type="button"
            onClick={() => {
              setShowPaymentModes(v => !v)
              setShowCats(false)
            }}
            aria-expanded={showPaymentModes}
            aria-controls="txn-payment-filter-panel"
            className={`chip-control chip-control-sm ${paymentModeFilter
              ? 'bg-brand text-brand-on border-brand'
              : 'bg-kosha-surface text-ink-3 border-kosha-border hover:bg-kosha-surface-2'}`}
          >
            <Faders size={11} />
            {paymentModeFilter ? getPaymentModeLabel(paymentModeFilter) : 'Payment'}
          </button>

          {linkedLoanFilter && (
            <button
              type="button"
              onClick={() => {
                clearLinkedFilters()
              }}
              className="chip-control chip-control-sm bg-brand text-brand-on border-brand flex items-center gap-1"
            >
              Loan repayments
              <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
            </button>
          )}

        </FilterRow>

        <AnimatePresence mode="wait">
          {showCats && (
            <motion.div
              key="txn-category-filter-panel"
              id="txn-category-filter-panel"
              ref={categoryPanelRef}
              initial={{ opacity: 0, y: -8, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.985 }}
              transition={M3_SPRING_SPATIAL}
              className="mini-panel p-3"
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-[11px] uppercase tracking-wide text-ink-3">Select Category</p>
                {catFilter && (
                  <button
                    type="button"
                    onClick={() => { handleCatFilter(''); setShowCats(false) }}
                    className="chip-control chip-control-sm bg-kosha-surface text-ink-2 border-kosha-border hover:bg-kosha-surface-2"
                  >
                    Clear selection
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {filterCategories.map(cat => (
                  <button
                    key={cat.id}
                    type="button"
                    aria-pressed={catFilter === cat.id}
                    onClick={() => {
                      handleCatFilter(catFilter === cat.id ? '' : cat.id)
                      setShowCats(false)
                    }}
                    className={`chip-control chip-control-sm ${catFilter === cat.id
                      ? 'bg-brand text-brand-on border-brand'
                      : 'bg-kosha-surface text-ink-3 border-kosha-border hover:bg-kosha-surface-2'}`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {setShowCreateCategory && (
                <div className="mt-3 pt-3 border-t border-kosha-border flex items-center justify-between">
                  <p className="text-[11px] text-ink-3">Missing a category?</p>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCats(false)
                      setShowCreateCategory(true)
                    }}
                    className="chip-control chip-control-sm bg-kosha-surface text-ink-2 border-kosha-border hover:bg-kosha-surface-2"
                  >
                    <Plus size={11} />
                    Add new
                  </button>
                </div>
              )}
            </motion.div>
          )}

          {showPaymentModes && (
            <motion.div
              key="txn-payment-filter-panel"
              id="txn-payment-filter-panel"
              ref={paymentPanelRef}
              initial={{ opacity: 0, y: -8, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -6, scale: 0.985 }}
              transition={M3_SPRING_SPATIAL}
              className="mini-panel p-3 flex flex-wrap gap-2"
            >
              {PAYMENT_MODES.map(mode => (
                <button
                  key={mode.id}
                  type="button"
                  aria-pressed={paymentModeFilter === mode.id}
                  onClick={() => {
                    handlePaymentModeFilter(paymentModeFilter === mode.id ? '' : mode.id)
                    setShowPaymentModes(false)
                  }}
                  className={`chip-control chip-control-sm ${paymentModeFilter === mode.id
                    ? 'bg-brand text-brand-on border-brand'
                    : 'bg-kosha-surface text-ink-3 border-kosha-border hover:bg-kosha-surface-2'}`}
                >
                  {mode.label}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </>
  )
}

import { useState, useCallback, useMemo, useRef } from 'react'
import { motion } from 'framer-motion'
import { Wallet } from '@phosphor-icons/react'
import { M3_EASE_DECELERATE } from '../../lib/animations'
import { useUserCategories } from '../../hooks/useUserCategories'
import { getCategoriesForType, getCategory } from '../../lib/categories'
import { upsertBudget as upsertBudgetApi, deleteBudget as deleteBudgetApi } from '../../hooks/useBudgets'
import { useAppMutation } from '../../hooks/useAppMutation'
import { useSafeTimeout } from '../../hooks/useSafeTimeout'
import { toRupees } from '../../lib/paise'
import CategoryIcon from './CategoryIcon'
import { fmt } from '../../lib/utils'
import { C } from '../../lib/colors'
import { sanitizeAmountInput, validateAmount } from '../../lib/validateAmount.js'
import FormField from '../ui/FormField'
import Sheet from '../ui/Sheet'

export default function BudgetSheet({ open, onClose, budgets = [], byCategory = {} }) {
  const [saving, setSaving] = useState(null)
  const [error, setError] = useState('')
  const [errorCatId, setErrorCatId] = useState(null)
  const isSubmitting = useRef(false)
  const { setSafeTimeout, clearSafeTimeout } = useSafeTimeout()
  const errorTimerRef = useRef(null)

  const showTransientError = useCallback((catId, msg, ms = 3000) => {
    if (errorTimerRef.current) clearSafeTimeout(errorTimerRef.current)
    setErrorCatId(catId)
    setError(msg)
    errorTimerRef.current = setSafeTimeout(() => {
      setError('')
      setErrorCatId(null)
      errorTimerRef.current = null
    }, ms)
  }, [clearSafeTimeout, setSafeTimeout])

  const saveBudget = useAppMutation(
    ({ category, limit }) => upsertBudgetApi(category, limit),
    { context: 'budgets:save' }
  )
  const removeBudget = useAppMutation(deleteBudgetApi, { context: 'budgets:remove' })

  const { customCategories } = useUserCategories()

  const budgetMap = useMemo(() => {
    const map = new Map()
    for (const b of budgets) map.set(b.category, b)
    return map
  }, [budgets])

  const [drafts, setDrafts] = useState({})

  const categories = useMemo(() => {
    void customCategories
    const allExpenses = getCategoriesForType('expense').filter((c) => c.id !== 'other')
    const shown = new Set(allExpenses.map((c) => c.id))
    // A budget can outlive its category (archived later). List it so it can
    // still be changed or removed instead of counting silently.
    const orphaned = [...budgetMap.keys()]
      .filter((id) => id && id !== 'other' && !shown.has(id))
      .map((id) => {
        const known = getCategory(id)
        const label = known?.id === id ? known.label : 'Removed category'
        return { ...known, id, label: `${label} (archived)`, archived: true }
      })
    return [...allExpenses, ...orphaned].map((cat) => {
      const existing = budgetMap.get(cat.id)
      const spent = Number(byCategory[cat.id] || 0)
      return { ...cat, budget: existing, spent }
    })
  }, [budgetMap, byCategory, customCategories])

  const getDraftValue = useCallback(
    (catId) => {
      if (catId in drafts) return drafts[catId]
      const existing = budgetMap.get(catId)
      return existing ? String(existing.monthly_limit) : ''
    },
    [drafts, budgetMap]
  )

  function handleDraftChange(catId, value) {
    const clean = sanitizeAmountInput(value)
    if (clean !== null) {
      setDrafts((prev) => ({ ...prev, [catId]: clean }))
    }
  }

  async function handleSave(catId) {
    if (saving || isSubmitting.current) return
    isSubmitting.current = true
    
    const raw = getDraftValue(catId)
    const amountValidation = validateAmount(raw, { allowZero: false })
    if (!amountValidation.ok) {
      showTransientError(catId, amountValidation.error, 2500)
      isSubmitting.current = false
      return
    }
    const limit = toRupees(amountValidation.paise)

    setSaving(catId)
    setError('')
    setErrorCatId(null)
    try {
      await saveBudget.mutateAsync({ category: catId, limit })
      setDrafts((prev) => {
        const next = { ...prev }
        delete next[catId]
        return next
      })
    } catch (e) {
      showTransientError(catId, e?.message || 'Could not save budget.', 3000)
    } finally {
      setSaving(null)
      isSubmitting.current = false
    }
  }

  async function handleDelete(catId) {
    if (saving || isSubmitting.current) return
    isSubmitting.current = true
    
    const existing = budgetMap.get(catId)
    if (!existing) {
      isSubmitting.current = false
      return
    }

    setSaving(catId)
    setError('')
    setErrorCatId(null)
    try {
      await removeBudget.mutateAsync(existing.id)
      setDrafts((prev) => {
        const next = { ...prev }
        delete next[catId]
        return next
      })
    } catch (e) {
      showTransientError(catId, e?.message || 'Could not remove budget.', 3000)
    } finally {
      setSaving(null)
      isSubmitting.current = false
    }
  }

  const activeBudgetCount = budgets.filter((b) => b.monthly_limit > 0).length

  // Unsaved amounts would otherwise still be there on reopen and look saved.
  function handleClose() {
    if (saving || isSubmitting.current) return
    if (errorTimerRef.current) clearSafeTimeout(errorTimerRef.current)
    setDrafts({})
    setError('')
    setErrorCatId(null)
    onClose()
  }

  return (
    <Sheet open={open} onClose={handleClose} dismissOnBackdrop={!saving} showClose={!saving} title="Category Budgets">
      <div className="px-5 pt-1 pb-3 -mt-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-brand-container flex items-center justify-center">
            <Wallet size={16} className="text-on-brand-container" weight="duotone" />
          </div>
          <div>
            <p className="text-[11px] text-ink-3">
              {activeBudgetCount > 0
                ? `${activeBudgetCount} budget${activeBudgetCount > 1 ? 's' : ''} active`
                : 'Set monthly spending limits per category'}
            </p>
          </div>
        </div>
      </div>

      {error && (
        <div className="px-5 pt-2">
          <p className="text-[12px] text-expense-text">{error}</p>
        </div>
      )}

      {/* Category list */}
      <div className="overflow-y-auto px-5 py-3 space-y-1.5" style={{ maxHeight: 'calc(85dvh - 120px)' }}>
        {categories.map((cat) => {
          const draft = getDraftValue(cat.id)
          const hasBudget = budgetMap.has(cat.id)
          const isModified = cat.id in drafts
          const isSaving = saving === cat.id
          const budgetNum = Number(draft || 0)
          const pct = budgetNum > 0 ? Math.round((cat.spent / budgetNum) * 100) : 0

          return (
            <div
              key={cat.id}
              className="rounded-card border border-kosha-border bg-kosha-surface-2 px-3 py-2.5"
            >
              <div className="flex items-center gap-2.5">
                {/* Radial gauge icon when budget is set, else static icon */}
                {hasBudget && budgetNum > 0 ? (
                  <div className="w-10 h-10 shrink-0 relative">
                    <svg viewBox="0 0 36 36" className="w-10 h-10">
                      <circle
                        cx="18" cy="18" r="15"
                        fill="none"
                        stroke={C.chartGrid}
                        strokeWidth="3"
                      />
                      <circle
                        cx="18" cy="18" r="15"
                        fill="none"
                        stroke={pct >= 100 ? C.expense : pct >= 80 ? C.bills : C.brand}
                        strokeWidth="3"
                        strokeLinecap="round"
                        strokeDasharray={`${Math.min(100, pct) * 0.9425} 94.25`}
                        transform="rotate(-90 18 18)"
                        style={{ transition: 'stroke-dasharray 0.45s var(--md-sys-motion-easing-emphasized-decelerate)' }}
                      />
                    </svg>
                    <span className="absolute inset-0 flex items-center justify-center text-[11px] font-bold tabular-nums tracking-tighter text-ink">
                      {Math.min(pct, 999)}%
                    </span>
                  </div>
                ) : (
                <CategoryIcon categoryId={cat.id} size={13} className="shrink-0" />
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-[12px] font-semibold text-ink truncate">{cat.label}</p>
                  {cat.spent > 0 && (
                    <p className="text-[11px] text-ink-3 tabular-nums">
                      Spent {fmt(cat.spent)}
                      {budgetNum > 0 && ` · ${pct}%`}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[11px] text-ink-3 mt-1.5">₹</span>
                  <FormField error={errorCatId === cat.id ? error : ''}>
                    <input
                      type="text"
                      inputMode="decimal"
                      pattern="[0-9.]*"
                      name={`budget-${cat.id}`}
                      aria-label={`${cat.label} monthly budget`}
                      placeholder="—"
                      value={draft}
                      onChange={(e) => handleDraftChange(cat.id, e.target.value)}
                      disabled={Boolean(saving)}
                      className="w-[76px] min-h-[36px] h-9 rounded-chip border border-kosha-border bg-kosha-surface
                                 text-[12px] font-semibold text-ink tabular-nums text-right px-2
                                 focus:outline-none focus:ring-1 focus:ring-brand/40
                                 disabled:opacity-50 placeholder:text-ink-4"
                    />
                  </FormField>
                  {(isModified || (!hasBudget && draft)) && (
                    <button
                      type="button"
                      onClick={() => handleSave(cat.id)}
                      disabled={Boolean(saving)}
                      aria-label={`Set ${cat.label} budget`}
                      className="min-h-[36px] h-9 px-3 rounded-chip bg-brand text-brand-on text-[11px] font-semibold
                                 disabled:opacity-50 active:scale-95 transition-[transform,background-color] duration-200 ease-[var(--ds-spring-fast)]"
                    >
                      {isSaving ? '…' : 'Set'}
                    </button>
                  )}
                  {hasBudget && !isModified && (
                    <button
                      type="button"
                      onClick={() => handleDelete(cat.id)}
                      disabled={Boolean(saving)}
                      aria-label={`Remove ${cat.label} budget`}
                      className="min-h-[36px] min-w-[36px] h-9 px-2.5 rounded-chip bg-expense-bg text-expense-text text-[13px] font-semibold
                                 disabled:opacity-50 active:scale-95 transition-[transform,background-color] duration-200 ease-[var(--ds-spring-fast)]"
                    >
                      {isSaving ? '…' : '×'}
                    </button>
                  )}
                </div>
              </div>

              {/* Gauge status bar when budget is set */}
              {hasBudget && budgetNum > 0 && (
                <div className="mt-2 flex items-center gap-2">
                  <div className="flex-1 h-1.5 rounded-pill bg-kosha-border overflow-hidden">
                    <motion.div
                      initial={{ scaleX: 0 }}
                      animate={{ scaleX: Math.max(0, Math.min(1, pct / 100)) }}
                      transition={{ duration: 0.45, ease: M3_EASE_DECELERATE }}
                      className={`h-full w-full origin-left rounded-pill will-change-transform ${
                        pct >= 100
                          ? 'bg-expense-text'
                          : pct >= 80
                            ? 'bg-warning-text'
                            : 'bg-brand'
                      }`}
                    />
                  </div>
                  <span className={`text-[11px] font-semibold shrink-0 ${
                    pct >= 100 ? 'text-expense-text' : pct >= 80 ? 'text-warning-text' : 'text-ink-3'
                  }`}>
                    {pct >= 100 ? 'Over budget' : pct >= 80 ? 'Near limit' : 'On track'}
                  </span>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </Sheet>
  )
}

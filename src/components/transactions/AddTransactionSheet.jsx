import { useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { motion, AnimatePresence, useMotionValue, useTransform, animate } from 'framer-motion'
import { X, NotePencil, CaretRight, Plus, CalendarDots, PencilSimple, Trash, Info, CheckCircle } from '@phosphor-icons/react'
import Button from '../ui/Button'
import Input from '../ui/Input'
import Select from '../ui/Select'
import Switch from '../ui/Switch'
import PixelDatePicker from '../ui/PixelDatePicker'
import { saveTransactionMutation } from '../../hooks/useTransactions'
import { useLiabilities, linkTransactionToBillMutation } from '../../hooks/useLiabilities'
import CategoryIcon, { ICON_MAP } from '../categories/CategoryIcon'
import {
  CATEGORIES,
  PAYMENT_MODES,
  INVESTMENT_VEHICLES,
  getCategoriesForType,
  normalizeCategoryForType,
} from '../../lib/categories'
import { archiveUserCategory, restoreUserCategory, useUserCategories } from '../../hooks/useUserCategories'
import { useAppToast } from '../../context/ToastContext'
import { useAppMutation } from '../../hooks/useAppMutation'
import CreateCategorySheet from '../categories/CreateCategorySheet'
import Sheet from '../ui/Sheet'
import { useSplitwise, addSplitExpenseMutation, buildEqualSplits, findSelfMember } from '../../hooks/useSplitwise'
import { supabase } from '../../lib/supabase'
import { useSafeTimeout } from '../../hooks/useSafeTimeout'
import { sanitizeAmountInput, validateAmount } from '../../lib/validateAmount.js'
import FormField from '../ui/FormField'


import { fmtDate, todayStr } from '../../lib/utils'
import { M3_EASE_DECELERATE, M3_SPRING_SPATIAL } from '../../lib/animations'
import { nextRecurringDate, nextRecurringDateAfter, RECURRENCE_OPTIONS } from '../../lib/recurrence'
import { hapticSuccess, hapticError, hapticSelection } from '../../lib/haptics'
import { readLocalStorage, writeLocalStorage } from '../../lib/safeStorage'

const TYPES = [
  { id: 'expense', label: 'Expense', color: 'text-expense-text', bg: 'bg-expense-bg' },
  { id: 'income', label: 'Income', color: 'text-income-text', bg: 'bg-income-bg' },
  { id: 'investment', label: 'Investment', color: 'text-invest-text', bg: 'bg-invest-bg' },
]

const PICKER_PEEK_X = 140
const PICKER_OPEN_THRESHOLD = PICKER_PEEK_X * 0.42
const PICKER_ACTIONS_ENABLE_X = -36
const CATEGORY_SWIPE_HINT_DISMISSED_KEY = 'kosha:category-swipe-manage-hint-dismissed-v1'
const CATEGORY_SWIPE_HINT_LEARNED_KEY = 'kosha:category-swipe-manage-hint-learned-v1'

function SwipeManagePickerRow({
  selected,
  label,
  onSelect,
  canManage,
  onEdit,
  onDelete,
  onSwipeLearned,
  leading,
  showTopBorder,
}) {
  const x = useMotionValue(0)
  const actionOpacity = useTransform(x, [0, -30, -PICKER_PEEK_X], [0, 0.5, 1])
  const actionScale = useTransform(x, [-PICKER_PEEK_X * 0.4, -PICKER_PEEK_X], [0.92, 1])
  const [actionsEnabled, setActionsEnabled] = useState(false)
  const swipeLearnedRef = useRef(false)

  const markSwipeLearned = () => {
    if (swipeLearnedRef.current) return
    swipeLearnedRef.current = true
    onSwipeLearned?.()
  }

  useEffect(() => {
    const unsubscribe = x.on('change', (latest) => {
      const nextEnabled = latest <= PICKER_ACTIONS_ENABLE_X
      setActionsEnabled((prev) => (prev === nextEnabled ? prev : nextEnabled))
    })
    return () => unsubscribe()
  }, [x])

  const snapToPeek = () => {
    animate(x, -PICKER_PEEK_X, { type: 'spring', stiffness: 600, damping: 45 })
  }

  const snapToRest = () => {
    animate(x, 0, { type: 'spring', stiffness: 600, damping: 45 })
  }

  const handleDragEnd = (_, info) => {
    if (!canManage) return
    const ox = info.offset.x
    if (ox > 0) {
      snapToRest()
      return
    }
    if (ox < -PICKER_OPEN_THRESHOLD) {
      markSwipeLearned()
      snapToPeek()
    } else {
      snapToRest()
    }
  }

  const handleTap = () => {
    if (canManage && x.get() < -10) {
      snapToRest()
      return
    }
    onSelect?.()
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      handleTap()
    }
  }

  const handleEditTap = (e) => {
    e.preventDefault()
    e.stopPropagation()
    snapToRest()
    onEdit?.()
  }

  const handleDeleteTap = (e) => {
    e.preventDefault()
    e.stopPropagation()
    snapToRest()
    onDelete?.()
  }

  const borderClass = showTopBorder ? 'border-t border-kosha-border' : ''

  return (
    <div className={`relative overflow-hidden bg-kosha-surface ${borderClass}`}>
      {canManage && (
        <motion.div
          className="absolute inset-y-0 right-0 flex items-stretch"
          style={{
            opacity: actionOpacity,
            scale: actionScale,
            pointerEvents: actionsEnabled ? 'auto' : 'none',
          }}
          aria-hidden={!actionsEnabled}
        >
          <button
            type="button"
            onClick={handleEditTap}
            className="w-[70px] flex flex-col items-center justify-center gap-1 px-1
                     bg-brand-container active:scale-[0.96] active:opacity-80 transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.2,0,0,1)]"
          >
            <PencilSimple size={20} weight="bold" color="var(--c-brand)" />
            <span className="text-[11px] font-semibold" style={{ color: 'var(--c-brand)' }}>
              Edit
            </span>
          </button>

          <button
            type="button"
            onClick={handleDeleteTap}
            className="w-[70px] flex flex-col items-center justify-center gap-1 px-1
                     active:scale-[0.96] active:opacity-80 transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.2,0,0,1)]"
            style={{ backgroundColor: 'var(--ds-danger)', color: 'var(--ds-on-danger)' }}
          >
            <Trash size={18} weight="bold" color="currentColor" />
            <span className="text-[11px] font-semibold">
              Delete
            </span>
          </button>
        </motion.div>
      )}

      <motion.div
        role="button"
        tabIndex={0}
        className={`list-row w-full ${selected ? 'bg-brand-container' : ''}`}
        style={{ x }}
        drag={canManage ? 'x' : false}
        dragConstraints={{ left: -PICKER_PEEK_X * 1.5, right: 0 }}
        dragElastic={{ left: 0.12, right: 0.02 }}
        onDragEnd={handleDragEnd}
        onClick={handleTap}
        onKeyDown={handleKeyDown}
        whileTap={{ scale: 0.992 }}
        transition={{ scale: { duration: 0.08 } }}
      >
        {leading}
        <span className={`flex-1 text-[15px] ${selected ? 'text-brand font-medium' : 'text-ink'}`}>
          {label}
        </span>
        <span className={`text-lg w-5 text-right ${selected ? 'text-ink' : 'invisible'}`}>✓</span>
      </motion.div>
    </div>
  )
}

// ── Form state via useReducer ─────────────────────────────────────────────
function buildInitialState(editTxn, duplicateTxn, initialType) {
  if (editTxn) {
    return {
      type: editTxn.type,
      amount: String(editTxn.amount),
      desc: editTxn.description,
      category: editTxn.category || 'other',
      vehicle: editTxn.investment_vehicle || 'Other',
      mode: editTxn.payment_mode || 'upi',
      date: editTxn.date || todayStr(),
      isRecurring: !!editTxn.is_recurring,
      recurrence: editTxn.recurrence || 'monthly',
      notes: editTxn.notes || '',
      showNotes: !!(editTxn.notes),
      isSplitwise: false,
      splitGroupId: null,
      linkedSplitExpenseId: editTxn.linked_split_expense_id || null,
      isSplitwiseLinked: !!editTxn.linked_split_expense_id,
      linked_bill_id: editTxn.linked_bill_id || null,
      isSaving: false,
      error: '',
    }
  }
  if (duplicateTxn) {
    return {
      type: duplicateTxn.type,
      amount: String(duplicateTxn.amount),
      desc: duplicateTxn.description,
      category: duplicateTxn.category || 'other',
      vehicle: duplicateTxn.investment_vehicle || 'Other',
      mode: duplicateTxn.payment_mode || (duplicateTxn.type === 'investment' ? 'net_banking' : 'upi'),
      date: todayStr(),
      isRecurring: false,
      recurrence: duplicateTxn.recurrence || 'monthly',
      notes: duplicateTxn.notes || '',
      showNotes: !!(duplicateTxn.notes),
      isRepayment: !!duplicateTxn.is_repayment,
      isSplitwise: false,
      splitGroupId: null,
      linkedSplitExpenseId: null,
      isSplitwiseLinked: false,
      linked_bill_id: null,
      isSaving: false,
      error: '',
    }
  }
  const now = new Date()
  const hour = now.getHours()
  const date = now.getDate()

  let defaultExpenseCat = 'other'
  if (date <= 3) {
    defaultExpenseCat = 'bills'
  } else if ((hour >= 6 && hour <= 10) || (hour >= 12 && hour <= 14)) {
    defaultExpenseCat = 'food'
  }

  return {
    type: initialType || 'expense',
    amount: '',
    desc: '',
    category: initialType === 'income' ? 'salary' : (initialType === 'investment' ? 'other' : defaultExpenseCat),
    vehicle: 'Other',
    mode: initialType === 'investment' ? 'net_banking' : 'upi',
    date: todayStr(),
    isRecurring: false,
    recurrence: 'monthly',
    notes: '',
    showNotes: false,
    isRepayment: false,
    isSplitwise: false,
    splitGroupId: null,
    linkedSplitExpenseId: null,
    isSplitwiseLinked: false,
    linked_bill_id: null,
    isSaving: false,
    error: '',
  }
}

function formReducer(state, action) {
  switch (action.type) {
    case 'SET': return { ...state, [action.key]: action.value }
    case 'SET_FIELD': return { ...state, [action.field]: action.value }
    // SAVING_START: disable all inputs immediately when user taps submit
    case 'SAVING_START': return { ...state, isSaving: true, error: '' }
    // SAVING_ERROR: re-enable inputs so user can retry
    case 'SAVING_ERROR': return { ...state, isSaving: false, error: action.value }
    default: return state
  }
}

// ── Sub-pickers ───────────────────────────────────────────────────────────

function CategoryPicker({
  open = true,
  selected,
  onSelect,
  onClose,
  categories,
  title = 'Category',
  onCreateNew,
  onEditCustom,
  onDeleteCustom,
}) {
  const hasManageableCategories = categories.some((cat) => Boolean(cat.isCustom && cat.dbId))
  const [showSwipeHint, setShowSwipeHint] = useState(() => {
    if (!hasManageableCategories) return false
    const dismissed = readLocalStorage(CATEGORY_SWIPE_HINT_DISMISSED_KEY, '0') === '1'
    const learned = readLocalStorage(CATEGORY_SWIPE_HINT_LEARNED_KEY, '0') === '1'
    return !dismissed && !learned
  })

  const dismissSwipeHint = () => {
    setShowSwipeHint(false)
    writeLocalStorage(CATEGORY_SWIPE_HINT_DISMISSED_KEY, '1')
  }

  const handleSwipeHintLearned = () => {
    setShowSwipeHint(false)
    writeLocalStorage(CATEGORY_SWIPE_HINT_LEARNED_KEY, '1')
  }

  return (
    <Sheet open={open} onClose={onClose} title={title} contentClassName="px-4 pb-2">

          {showSwipeHint && (
            <div className="hint-card flex items-start gap-2.5 mb-4">
              <div className="w-5 h-5 rounded-full bg-brand-container text-on-brand-container text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                i
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] text-ink-2 leading-relaxed">
                  Quick tip: swipe left on a custom category to Edit or Delete.
                </p>
              </div>
              <button
                type="button"
                onClick={dismissSwipeHint}
                className="text-ink-4 hover:text-ink-2 transition-colors"
                aria-label="Dismiss swipe hint"
              >
                <X size={13} />
              </button>
            </div>
          )}

          <div className="list-card">
            {categories.map((cat, index) => (
              <SwipeManagePickerRow
                key={cat.id}
                selected={selected === cat.id}
                label={cat.label}
                showTopBorder={index > 0}
                leading={(
                  <div className="w-8 h-8 rounded-chip flex items-center justify-center shrink-0">
                    <CategoryIcon categoryId={cat.id} size={16} />
                  </div>
                )}
                canManage={Boolean(cat.isCustom && cat.dbId)}
                onSwipeLearned={handleSwipeHintLearned}
                onSelect={() => {
                  onSelect(cat.id)
                  onClose()
                }}
                onEdit={() => onEditCustom?.(cat)}
                onDelete={() => onDeleteCustom?.(cat)}
              />
            ))}
          </div>
          {onCreateNew && (
            <button
              type="button"
              onClick={onCreateNew}
              className="list-row w-full mt-2 rounded-card border border-dashed border-kosha-border
                         hover:bg-kosha-surface-2 transition-colors"
            >
              <div className="w-8 h-8 rounded-chip bg-kosha-surface-2 flex items-center justify-center shrink-0">
                <Plus size={16} className="text-ink-3" />
              </div>
              <span className="flex-1 text-[15px] text-ink-3 text-left">Create Category</span>
            </button>
          )}
    </Sheet>
  )
}

function ModePicker({ open = true, selected, onSelect, onClose }) {
  return (
    <Sheet open={open} onClose={onClose} title="Payment Mode" contentClassName="px-4 pb-2">
          <div className="list-card">
            {PAYMENT_MODES.map(m => {
              const Icon = ICON_MAP[m.icon]
              return (
                <button
                  key={m.id}
                  type="button"
                  className={`list-row w-full ${selected === m.id ? 'bg-brand-container' : ''}`}
                  onClick={() => { onSelect(m.id); onClose() }}
                >
                  {Icon && (
                    <div
                      className="w-8 h-8 rounded-chip border border-kosha-border flex items-center justify-center shrink-0"
                      style={m?.color ? {
                        backgroundColor: m.bg,
                        background: `color-mix(in srgb, ${m.color} 18%, var(--ds-surface))`
                      } : undefined}
                    >
                      <Icon
                        size={16}
                        weight="duotone"
                        className={m?.color ? '' : 'text-ink-2'}
                        style={m?.color ? { color: m.color } : undefined}
                      />
                    </div>
                  )}
                  <span className={`flex-1 text-[15px] ${selected === m.id ? 'text-on-brand-container font-medium' : 'text-ink'}`}>
                    {m.label}
                  </span>
                  <span className={`text-lg w-5 text-right ${selected === m.id ? 'text-ink' : 'invisible'}`}>✓</span>
                </button>
              )
            })}
          </div>
    </Sheet>
  )
}

function VehiclePicker({
  open = true,
  selected,
  onSelect,
  onClose,
  vehicles,
  onCreateNew,
  onEditCustom,
  onDeleteCustom,
}) {
  const hasManageableVehicles = vehicles.some((item) => Boolean(item.isCustom && item.dbId))
  const [showSwipeHint, setShowSwipeHint] = useState(() => {
    if (!hasManageableVehicles) return false
    const dismissed = readLocalStorage(CATEGORY_SWIPE_HINT_DISMISSED_KEY, '0') === '1'
    const learned = readLocalStorage(CATEGORY_SWIPE_HINT_LEARNED_KEY, '0') === '1'
    return !dismissed && !learned
  })

  const dismissSwipeHint = () => {
    setShowSwipeHint(false)
    writeLocalStorage(CATEGORY_SWIPE_HINT_DISMISSED_KEY, '1')
  }

  const handleSwipeHintLearned = () => {
    setShowSwipeHint(false)
    writeLocalStorage(CATEGORY_SWIPE_HINT_LEARNED_KEY, '1')
  }

  return (
    <Sheet open={open} onClose={onClose} title="Investment Type" contentClassName="px-4 pb-2">

          {showSwipeHint && (
            <div className="hint-card flex items-start gap-2.5 mb-4">
              <div className="w-5 h-5 rounded-full bg-brand-container text-on-brand-container text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                i
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[11px] text-ink-2 leading-relaxed">
                  Quick tip: swipe left on a custom investment type to Edit or Delete.
                </p>
              </div>
              <button
                type="button"
                onClick={dismissSwipeHint}
                className="text-ink-4 hover:text-ink-2 transition-colors"
                aria-label="Dismiss swipe hint"
              >
                <X size={13} />
              </button>
            </div>
          )}

          <div className="list-card">
            {vehicles.map((v, index) => {
              const Icon = ICON_MAP[v.icon]
              return (
                <SwipeManagePickerRow
                  key={v.id}
                  selected={selected === v.label}
                  label={v.label}
                  showTopBorder={index > 0}
                  leading={Icon ? (
                    <div
                      className={`w-8 h-8 rounded-chip border border-kosha-border flex items-center justify-center shrink-0 ${v.bg ? '' : 'bg-kosha-surface-2'}`}
                      style={v.color ? {
                        backgroundColor: v.bg,
                        background: `color-mix(in srgb, ${v.color} 18%, var(--ds-surface))`
                      } : undefined}
                    >
                      <Icon
                        size={15}
                        weight="duotone"
                        className={v.color ? '' : 'text-ink-2'}
                        style={v.color ? { color: v.color } : undefined}
                      />
                    </div>
                  ) : (
                    <div className="w-8 h-8 rounded-chip bg-kosha-surface-2 border border-kosha-border flex items-center justify-center shrink-0">
                      <span className="text-[11px] font-semibold text-ink-3">₹</span>
                    </div>
                  )}
                  canManage={Boolean(v.isCustom && v.dbId)}
                  onSwipeLearned={handleSwipeHintLearned}
                  onSelect={() => {
                    onSelect(v.label)
                    onClose()
                  }}
                  onEdit={() => onEditCustom?.(v)}
                  onDelete={() => onDeleteCustom?.(v)}
                />
              )
            })}
          </div>
          {onCreateNew && (
            <button
              type="button"
              onClick={onCreateNew}
              className="list-row w-full mt-2 rounded-card border border-dashed border-kosha-border
                         hover:bg-kosha-surface-2 transition-colors"
            >
              <div className="w-8 h-8 rounded-chip bg-kosha-surface-2 flex items-center justify-center shrink-0">
                <Plus size={16} className="text-ink-3" />
              </div>
              <span className="flex-1 text-[15px] text-ink-3 text-left">Create Category</span>
            </button>
          )}
    </Sheet>
  )
}

// ── Inner sheet ───────────────────────────────────────────────────────────

function AddTransactionSheetInner({ open, onClose, editTxn, duplicateTxn, initialType }) {
  const [state, dispatch] = useReducer(
    formReducer,
    buildInitialState(editTxn, duplicateTxn, initialType)
  )

  const {
    type, amount, desc, category, vehicle, mode, date,
    isRecurring, recurrence, notes, showNotes, isSplitwise, splitGroupId, linkedSplitExpenseId, linked_bill_id, error
  } = state

  const saveTransaction = useAppMutation(saveTransactionMutation, { context: 'transactions:save' })
  const addSplitExpense = useAppMutation(addSplitExpenseMutation, { context: 'splitwise:addExpense' })
  const linkBill = useAppMutation(linkTransactionToBillMutation, { context: 'bills:linkTransaction' })
  const [showSuccess, setShowSuccess] = useState(false)
  const isSaving = state.isSaving || showSuccess || saveTransaction.isPending || addSplitExpense.isPending || linkBill.isPending
  const { setSafeTimeout } = useSafeTimeout()

  const draftIdRef = useRef(null)
  if (!draftIdRef.current) draftIdRef.current = crypto.randomUUID()

  const isLinkedToSplitwise = !!linkedSplitExpenseId || !!editTxn?.linked_split_expense_id
  const set = (key, value) => dispatch({ type: 'SET', key, value })

  const amountRef = useRef(null)
  const isSubmitting = useRef(false)
  const descRef = useRef(null)

  // Case 166: Smart Category Memory - remembers choice per type
  const [lastCategoryByType, setLastCategoryByType] = useState({
    expense: type === 'expense' ? category : 'other',
    income: type === 'income' ? category : 'salary',
    investment: type === 'investment' ? category : 'other',
  })

  // Auto-advance logic: When a picker closes, focus the next logical field
  const handleAdvanceFocus = () => {
    if (!amount) {
      amountRef.current?.focus()
    } else if (!desc.trim()) {
      descRef.current?.focus()
    }
  }

  const { groups } = useSplitwise({ enabled: type === 'expense' })
  const { pending: pendingBills } = useLiabilities({ includePaid: false })
  const [matchingBill, setMatchingBill] = useState(null)

  // Auto-detect matching bills
  useEffect(() => {
    if (type !== 'expense' || !desc.trim() || linked_bill_id || !pendingBills.length) {
      setMatchingBill(null)
      return
    }

    const descLower = desc.toLowerCase().trim()
    if (descLower.length < 3) {
      setMatchingBill(null)
      return
    }

    const match = pendingBills.find((b) => {
      const billDesc = String(b?.description || '').toLowerCase().trim()
      if (!billDesc) return false
      return billDesc.includes(descLower) || descLower.includes(billDesc)
    })
    setMatchingBill(match || null)
  }, [desc, type, linked_bill_id, pendingBills])

  const handleLinkMatchingBill = () => {
    if (!matchingBill) return
    hapticSuccess()
    dispatch({ type: 'SET_FIELD', field: 'linked_bill_id', value: matchingBill.id })
    dispatch({ type: 'SET_FIELD', field: 'amount', value: String(matchingBill.amount) })
    dispatch({ type: 'SET_FIELD', field: 'desc', value: matchingBill.description })
    if (matchingBill.payment_mode) {
      dispatch({ type: 'SET_FIELD', field: 'mode', value: matchingBill.payment_mode })
    }
    setMatchingBill(null)
  }

  // Load user's custom categories — registers them into the module-level store
  useUserCategories()
  const categoryOptions = getCategoriesForType(type)
  const investmentOptions = useMemo(() => {
    const customInvestment = categoryOptions
      .filter(cat => cat.type === 'investment' && cat.id !== 'other')
      .map(cat => ({
        id: cat.id,
        label: cat.label,
        icon: cat.icon || 'Tag',
        color: cat.color,
        bg: cat.bg,
        dbId: cat.dbId,
        type: cat.type,
        isCustom: true,
      }))

    const seen = new Set()
    return [...INVESTMENT_VEHICLES, ...customInvestment].filter((option) => {
      const key = String(option.label || '').trim().toLowerCase()
      if (!key || seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [categoryOptions])

  function setType(nextType) {
    if (nextType === type) return
    hapticSelection()
    // Save current category to memory before switching
    setLastCategoryByType(prev => ({ ...prev, [type]: category }))
    
    set('type', nextType)
    // Only an expense can pay a bill or split in Splitwise.
    if (nextType !== 'expense') {
      if (linked_bill_id && linked_bill_id !== (editTxn?.linked_bill_id || null)) {
        set('linked_bill_id', null)
      }
      if (isSplitwise) set('isSplitwise', false)
      if (splitGroupId) set('splitGroupId', null)
    }
    if (nextType !== 'investment') {
      const normalized = normalizeCategoryForType(nextType, lastCategoryByType[nextType])
      set('category', normalized)
    } else {
      set('mode', 'net_banking')
    }
  }


  const [showCatPicker, setShowCatPicker] = useState(false)
  const [showModePicker, setShowModePicker] = useState(false)
  const [showVehPicker, setShowVehPicker] = useState(false)
  const [showCreateCat, setShowCreateCat] = useState(false)
  const [editingCategory, setEditingCategory] = useState(null)

  const archiveCategoryMutation = useAppMutation(archiveUserCategory, { context: 'categories:delete' })
  const restoreCategoryMutation = useAppMutation(restoreUserCategory, { context: 'categories:restore' })
  const { pushToast } = useAppToast()


  async function handleDeleteCustomCategory(customCategory) {
    const dbId = customCategory?.dbId
    if (!dbId || archiveCategoryMutation.isPending) return

    try {
      await archiveCategoryMutation.mutateAsync(dbId)

      if (type === 'investment' && vehicle === customCategory.label) {
        set('vehicle', 'Other')
      }

      if (type !== 'investment' && category === customCategory.id) {
        set('category', type === 'income' ? 'salary' : 'other')
      }

      pushToast(`“${customCategory.label}” removed. Past entries keep the name.`, {
        actionLabel: 'Undo',
        duration: 5000,
        action: () => {
          restoreCategoryMutation.mutateAsync(dbId).catch((e) => {
            pushToast(e?.message || 'Could not bring the category back.', { duration: 4200 })
          })
        },
      })
    } catch (e) {
      pushToast(e?.message || 'Could not delete category.', { duration: 4200 })
    }
  }

  async function handleSave() {
    if (isSaving || isSubmitting.current) return
    isSubmitting.current = true

    // Client-side validation
    const amountValidation = validateAmount(amount, { allowZero: false })
    if (!amountValidation.ok) {
      hapticError()
      dispatch({ type: 'SAVING_ERROR', value: amountValidation.error })
      isSubmitting.current = false
      return
    }

    if (!desc.trim()) {
      hapticError()
      dispatch({ type: 'SAVING_ERROR', value: 'Enter a description' })
      isSubmitting.current = false
      return
    }

    if (isSplitwise && type === 'expense' && !splitGroupId) {
      hapticError()
      dispatch({ type: 'SAVING_ERROR', value: 'Pick a group to split with, or turn off “Split this expense”.' })
      isSubmitting.current = false
      return
    }

    let nextRunDate = null
    if (isRecurring) {
      const unchangedSchedule = !!editTxn
        && !!editTxn.is_recurring
        && editTxn.date === date
        && editTxn.recurrence === recurrence
        && !!editTxn.next_run_date
      if (unchangedSchedule) nextRunDate = editTxn.next_run_date
      else if (editTxn) nextRunDate = nextRecurringDateAfter(date, recurrence, todayStr())
      else nextRunDate = nextRecurringDate(date, recurrence)
    }

    // An edit that didn't touch the category keeps it as stored, even if that
    // category has since been archived or renamed.
    const keepStoredCategory = !!editTxn && editTxn.type === type && (
      type === 'investment'
        ? vehicle === (editTxn.investment_vehicle || 'Other')
        : category === (editTxn.category || 'other')
    )

    const payload = {
      type,
      description: desc.trim(),
      amount: Number(amountValidation.paise) / 100,
      category: keepStoredCategory
        ? (editTxn.category || 'other')
        : type === 'investment'
          ? (investmentOptions.find(v => v.label === vehicle)?.id || 'other').toLowerCase()
          : normalizeCategoryForType(type, category).toLowerCase(),
      date,
      payment_mode: mode.toLowerCase(),
      is_repayment: editTxn ? !!editTxn.is_repayment : false,
      is_recurring: isRecurring,
      recurrence: isRecurring ? recurrence : null,
      next_run_date: nextRunDate,
      notes: notes.trim() || null,
      linked_bill_id: linked_bill_id,
      ...(type === 'investment' ? { investment_vehicle: vehicle } : {}),
    }

    dispatch({ type: 'SAVING_START' })

    try {
      let linkFailed = false
      if (isSplitwise && type === 'expense' && splitGroupId) {
        const { data: members, error: memErr } = await supabase
          .from('split_group_members')
          .select('id, is_self, linked_user_id, user_id')
          .eq('group_id', splitGroupId)
          .is('archived_at', null)
          .is('left_at', null)

        if (memErr) throw memErr

        const { data: { user } } = await supabase.auth.getUser()
        const selfMember = findSelfMember(members, user?.id)

        if (!selfMember) throw new Error('You must be a member of the group to add an expense.')

        const splitAmount = Number(amountValidation.paise) / 100
        const splits = buildEqualSplits(members.map(m => m.id), splitAmount)

        await addSplitExpense.mutateAsync({
          groupId: splitGroupId,
          paidByMemberId: selfMember.id,
          description: desc.trim(),
          amount: splitAmount,
          expenseDate: date,
          splitMethod: 'equal',
          notes: notes.trim() || null,
          splits,
          transactionCategory: normalizeCategoryForType('expense', category),
          paymentMode: mode.toLowerCase(),
          linkedBillId: linked_bill_id || null,
          id: draftIdRef.current
        })
      } else {
        const saved = await saveTransaction.mutateAsync({
          id: editTxn?.id,
          clientId: editTxn ? undefined : draftIdRef.current,
          payload,
        })
        const newlyLinkedBill = type === 'expense' && linked_bill_id && linked_bill_id !== (editTxn?.linked_bill_id || null)
          ? pendingBills.find((bill) => bill.id === linked_bill_id)
          : null
        if (newlyLinkedBill && saved?.id) {
          try {
            await linkBill.mutateAsync({ bill: newlyLinkedBill, transactionId: saved.id, paidOn: date })
          } catch (linkError) {
            linkFailed = true
            console.warn('[Kosha] Transaction saved, but linking bill failed', linkError)
            pushToast('Saved transaction, but could not link the bill. Link it from Bills.', { duration: 4200 })
          }
        }
      }

      hapticSuccess()
      setShowSuccess(true)
      if (!linkFailed && date > todayStr()) {
        const [y, m] = String(date).split('-').map(Number)
        const monthLabel = y && m
          ? new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
          : fmtDate(date)
        pushToast(`Saved for ${fmtDate(date)} — included in Total balance, counted in ${monthLabel} totals.`, { duration: 4200 })
      }
      draftIdRef.current = null
      setSafeTimeout(() => {
        onClose()
      }, 600)
    } catch (e) {
      hapticError()
      dispatch({
        type: 'SAVING_ERROR',
        value: e.message || 'Could not save. Check your connection and try again.',
      })
      isSubmitting.current = false
    }
  }

  const activeType = TYPES.find(t => t.id === type)
  const selectedCat = categoryOptions.find(c => c.id === category)
    || CATEGORIES.find(c => c.id === category)
  const selectedMode = PAYMENT_MODES.find(m => m.id === mode)
  const selectedVeh = investmentOptions.find(v => v.label === vehicle)
    || INVESTMENT_VEHICLES.find(v => v.label === vehicle)

  return (
    <>
      <Sheet
        open={open}
        trapFocus={!showCatPicker && !showModePicker && !showVehPicker && !showCreateCat}
        onClose={isSaving ? () => {} : onClose}
        title={editTxn ? 'Edit Transaction' : 'Add Transaction'}
        dismissOnBackdrop={!isSaving}
        showClose={!isSaving}
        initialFocusSelector='input[name="txn-amount"]'
        contentClassName="px-4 pt-2"
      >

          {isLinkedToSplitwise && (
            <div className="mb-5 p-3 bg-brand-container/30 border border-brand/10 rounded-card flex items-start gap-3">
              <div className="w-5 h-5 rounded-full bg-brand text-brand-on flex items-center justify-center shrink-0 mt-0.5">
                <Info size={12} weight="bold" />
              </div>
              <p className="text-[12px] text-brand-dark leading-relaxed">
                This record is linked to a Splitwise expense. Amount and description are managed by Splitwise.
              </p>
            </div>
          )}

          {/* Type selector */}
          <div className="grid grid-cols-3 gap-2 mb-5 min-w-0" role="group" aria-label="Transaction type">
            {TYPES.map(t => (
              <button
                key={t.id}
                type="button"
                aria-pressed={type === t.id}
                onClick={() => setType(t.id)}
                disabled={isSaving || isLinkedToSplitwise}
                className={`relative flex-1 py-2 rounded-card text-[13px] font-semibold border transition-colors duration-150
                  min-w-0 truncate disabled:opacity-50
                  ${type === t.id
                    ? `${t.color} border-transparent`
                    : 'bg-kosha-surface text-ink-3 border-kosha-border'}`}
              >
                {type === t.id && (
                  <motion.span
                    layoutId="add-txn-type-pill"
                    aria-hidden="true"
                    className={`absolute inset-0 rounded-card ${t.bg}`}
                    transition={M3_SPRING_SPATIAL}
                  />
                )}
                <span className="relative z-10">{t.label}</span>
              </button>
            ))}
          </div>

          {/* Amount */}
          <form onSubmit={(e) => { e.preventDefault(); handleSave(); }} className="flex flex-col min-w-0 pb-2">
            <FormField>
              <div className="bg-transparent px-1 py-2 mb-4 flex items-center gap-2 border-b-2 border-kosha-border">
                <span className={`text-2xl font-bold ${activeType?.color}`}>₹</span>
                <input
                  ref={amountRef}
                  type="text" inputMode="decimal" pattern="[0-9.]*" name="txn-amount" placeholder="0.00"
                  aria-label="Transaction amount in Rupees"
                  enterKeyHint="next"
                  value={amount}
                  onChange={e => {
                    const clean = sanitizeAmountInput(e.target.value)
                    if (clean !== null) set('amount', clean)
                  }}
                  onPointerUp={() => {
                    // Bypass Safari 2-tap swallow
                    amountRef.current?.focus()
                  }}
                  disabled={isSaving || !!linkedSplitExpenseId}
                  className="min-w-0 flex-1 bg-transparent text-3xl font-bold text-ink
                             outline-none tabular-nums placeholder-ink-4 disabled:opacity-50"
                />
              </div>
            </FormField>

          {/* Description */}
          <div className="mb-3">
            <Input
              ref={descRef}
              name="txn-description"
              placeholder="Description"
              aria-label="Transaction description"
              enterKeyHint="done"
              autoCapitalize="sentences"
              value={desc}
              onChange={e => set('desc', e.target.value)}
              disabled={isSaving || isLinkedToSplitwise}
            />
          </div>

          <AnimatePresence>
            {matchingBill && (
              <motion.div
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="mb-3 px-3 py-2 rounded-xl bg-brand-container/40 border border-brand/10 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-6 h-6 rounded-full bg-brand-container flex items-center justify-center shrink-0">
                    <Info size={12} weight="bold" className="text-on-brand-container" />
                  </div>
                  <p className="text-[11px] font-medium text-ink truncate">
                    Link to pending bill: <span className="font-bold text-brand">{matchingBill.description}</span>?
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={handleLinkMatchingBill}
                  className="shrink-0 text-[11px] font-bold text-brand hover:brightness-90 active:scale-95 transition-[transform,filter] duration-150 disabled:opacity-50"
                >
                  Link & Auto-fill
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Field rows */}
          <div className="list-card mb-3">

            {/* Date */}
            <div className={`list-row w-full ${isSaving ? 'opacity-50 pointer-events-none' : ''}`}>
              <div className="w-8 h-8 rounded-chip bg-kosha-surface-2 border border-kosha-border flex items-center justify-center shrink-0">
                <CalendarDots size={15} weight="duotone" className="text-brand" />
              </div>
              <span className="flex-1 text-[15px] text-ink">Date</span>
              <PixelDatePicker
                name="txn-date"
                value={date}
                onChange={(nextDate) => set('date', nextDate)}
                disabled={isSaving}
                sheetTitle="Select transaction date"
              />
            </div>

            {/* Category */}
            {type !== 'investment' && (
              <button
                type="button"
                className="list-row w-full disabled:opacity-50"
                onClick={() => setShowCatPicker(true)}
                disabled={isSaving}
              >
                <CategoryIcon categoryId={category} size={16} />
                <span className="flex-1 text-[15px] text-ink text-left">Category</span>
                <div className="flex items-center gap-1">
                  <span className="text-[13px] text-ink-3">{selectedCat?.label || 'Archived category'}</span>
                  <CaretRight size={14} className="text-ink-4" />
                </div>
              </button>
            )}

            {/* Investment vehicle */}
            {type === 'investment' && (
              <button
                type="button"
                className="list-row w-full disabled:opacity-50"
                onClick={() => setShowVehPicker(true)}
                disabled={isSaving}
              >
                {(() => {
                  const VehIcon = selectedVeh ? ICON_MAP[selectedVeh.icon] : null
                  return VehIcon ? (
                    <div
                      className={`w-8 h-8 rounded-chip border border-kosha-border flex items-center justify-center shrink-0 ${selectedVeh?.bg ? '' : 'bg-kosha-surface-2'}`}
                      style={selectedVeh?.color ? {
                        backgroundColor: selectedVeh.bg,
                        background: `color-mix(in srgb, ${selectedVeh.color} 18%, var(--ds-surface))`
                      } : undefined}
                    >
                      <VehIcon
                        size={15}
                        weight="duotone"
                        className={selectedVeh?.color ? '' : 'text-ink-2'}
                        style={selectedVeh?.color ? { color: selectedVeh.color } : undefined}
                      />
                    </div>
                  ) : (
                    <div className="w-8 h-8 rounded-chip bg-invest-bg flex items-center justify-center shrink-0">
                      <span className="text-invest-text text-xs font-bold">₹</span>
                    </div>
                  )
                })()}
                <span className="flex-1 text-[15px] text-ink text-left">Type of Investment</span>
                <div className="flex items-center gap-1">
                  <span className="text-[13px] text-ink-3">{vehicle}</span>
                  <CaretRight size={14} className="text-ink-4" />
                </div>
              </button>
            )}

            {/* Payment mode */}
            <button
              type="button"
              className="list-row w-full disabled:opacity-50"
              onClick={() => setShowModePicker(true)}
              disabled={isSaving}
            >
              {(() => {
                const ModeIcon = selectedMode ? ICON_MAP[selectedMode.icon] : null
                return ModeIcon ? (
                  <div
                    className="w-8 h-8 rounded-chip border border-kosha-border flex items-center justify-center shrink-0"
                    style={selectedMode?.color ? {
                      backgroundColor: selectedMode.bg,
                      background: `color-mix(in srgb, ${selectedMode.color} 18%, var(--ds-surface))`
                    } : undefined}
                  >
                    <ModeIcon
                      size={15}
                      weight="duotone"
                      className={selectedMode?.color ? '' : 'text-ink-2'}
                      style={selectedMode?.color ? { color: selectedMode.color } : undefined}
                    />
                  </div>
                ) : (
                  <div className="w-8 h-8 rounded-chip bg-brand-container flex items-center justify-center shrink-0">
                    <span className="text-ink text-xs font-semibold">₹</span>
                  </div>
                )
              })()}
              <span className="flex-1 text-[15px] text-ink text-left">Payment Mode</span>
              <div className="flex items-center gap-1">
                <span className="text-[13px] text-ink-3">{selectedMode?.label}</span>
                <CaretRight size={14} className="text-ink-4" />
              </div>
            </button>

            {/* Recurring */}
            <div className="px-4 py-3 border-t border-kosha-border">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[14px] font-medium text-ink">Recurring transaction</p>
                  <p className="text-[12px] text-ink-3">Auto-generates based on selected frequency.</p>
                </div>
                <Switch
                  checked={isRecurring}
                  onChange={(e) => set('isRecurring', e.target.checked)}
                  disabled={isSaving || (isSplitwise && type === 'expense')}
                />
              </div>

              {isRecurring && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {RECURRENCE_OPTIONS.map((option) => (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={recurrence === option}
                      onClick={() => set('recurrence', option)}
                      disabled={isSaving}
                      className={`px-3 py-1.5 rounded-pill text-xs font-semibold border capitalize transition-[background-color,border-color,color] duration-150
                        ${recurrence === option
                          ? 'bg-brand-container text-on-brand-container border-brand/20'
                          : 'bg-kosha-surface text-ink-2 border-kosha-border'}
                        ${isSaving ? 'opacity-50' : ''}`}
                    >
                      {option}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Notes */}
            <button
              type="button"
              className="list-row w-full disabled:opacity-50"
              onClick={() => set('showNotes', !showNotes)}
              disabled={isSaving}
            >
              <div className="w-8 h-8 rounded-chip bg-kosha-surface-2 flex items-center justify-center shrink-0">
                <NotePencil size={15} className="text-ink-3" />
              </div>
              <span className="flex-1 text-[15px] text-ink text-left">
                {notes.trim() ? 'Note' : 'Add a note'}
              </span>
              {notes.trim()
                ? <span className="text-[12px] text-ink-3 max-w-[120px] truncate">{notes.trim()}</span>
                : <CaretRight size={14} className={`text-ink-4 transition-transform duration-200 ${showNotes ? 'rotate-90' : ''}`} />
              }
            </button>

            <AnimatePresence>
              {showNotes && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: M3_EASE_DECELERATE }}
                  style={{ overflow: 'hidden' }}
                >
                  <div className="px-4 pb-3 pt-1">
                    <Input
                      type="textarea"
                      rows={3}
                      name="txn-notes"
                      placeholder="e.g. Q1 advance tax, flight reimbursement…"
                      value={notes}
                      onChange={e => set('notes', e.target.value)}
                      disabled={isSaving}
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Splitwise Integration */}
            {type === 'expense' && !editTxn && groups && groups.length > 0 && (
              <div className="px-4 py-3 border-t border-kosha-border">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[14px] font-medium text-ink">Split this expense</p>
                    <p className="text-[12px] text-ink-3">Automatically adds it to a Splitwise group.</p>
                  </div>
                  <Switch
                    checked={isSplitwise}
                    onChange={(e) => {
                      set('isSplitwise', e.target.checked)
                      if (e.target.checked) set('isRecurring', false)
                    }}
                    disabled={isSaving}
                  />
                </div>

                {isSplitwise && (
                  <div className="mt-3">
                    <Select
                      value={splitGroupId || ''}
                      onChange={(e) => set('splitGroupId', e.target.value)}
                      disabled={isSaving}
                      placeholder="Select a group..."
                      options={groups.filter(g => !g.is_archived).map(g => ({
                        value: g.id,
                        label: g.name,
                      }))}
                    />
                    <p className="mt-2 text-[12px] text-ink-3">
                      Split expenses don’t repeat, and their payment mode and bill link aren’t saved.
                    </p>
                  </div>
                )}
              </div>
            )}

            {editTxn && linkedSplitExpenseId && (
              <div className="px-4 py-2 border-t border-kosha-border flex items-center gap-2">
                <div className="w-6 h-6 rounded-full bg-brand-container flex items-center justify-center shrink-0">
                  <span className="text-[11px] text-on-brand-container font-bold">🔗</span>
                </div>
                <span className="text-[13px] text-ink-2 font-medium">Linked to a Splitwise group. Edits will sync automatically.</span>
              </div>
            )}
          </div>

          {/* Error message — the only place save and validation errors show */}
          {error && <p role="alert" className="text-expense-text text-[13px] mb-3 px-1">{error}</p>}

          {/*
            Save button — the most important element.

            States:
            - Normal:  "Add Expense" / "Save Changes" — full brand color
            - Saving:  Spinner + "Saving..." — dimmed, disabled
              The spinner persists for the ENTIRE mutation + refetch chain.
              When it disappears, the sheet closes and the data is accurate.
          */}
          <div className="sticky bottom-0 pt-2 pb-2 bg-gradient-to-t from-kosha-surface via-kosha-surface to-transparent">
            {showSuccess ? (
              <motion.div
                initial={{ scale: 0.95, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                className="w-full h-[52px] bg-income-bg text-income-text font-semibold rounded-xl flex items-center justify-center gap-2"
              >
                <CheckCircle size={20} weight="fill" />
                <span>Saved!</span>
              </motion.div>
            ) : (
              <Button
                type="submit"
                variant="primary"
                size="xl"
                fullWidth
                loading={isSaving}
              >
                {isSaving ? 'Saving...' : (editTxn ? 'Save Changes' : `Add ${activeType?.label}`)}
              </Button>
            )}
            <div className="h-2" />
          </div>
          </form>
      </Sheet>

      <CategoryPicker
        open={open && showCatPicker}
        selected={category}
        onSelect={v => set('category', v)}
        onClose={() => { setShowCatPicker(false); handleAdvanceFocus() }}
        categories={categoryOptions}
        title={type === 'income' ? 'Income Source' : 'Expense Category'}
        onCreateNew={() => {
          setShowCatPicker(false)
          setEditingCategory(null)
          setShowCreateCat(true)
        }}
        onEditCustom={(customCategory) => {
          setShowCatPicker(false)
          setEditingCategory(customCategory)
          setShowCreateCat(true)
        }}
        onDeleteCustom={handleDeleteCustomCategory}
      />
      <ModePicker
        open={open && showModePicker}
        selected={mode}
        onSelect={v => set('mode', v)}
        onClose={() => { setShowModePicker(false); handleAdvanceFocus() }}
      />
      <VehiclePicker
        open={open && showVehPicker}
        selected={vehicle}
        onSelect={v => set('vehicle', v)}
        onClose={() => { setShowVehPicker(false); handleAdvanceFocus() }}
        vehicles={investmentOptions}
        onCreateNew={() => {
          setShowVehPicker(false)
          setEditingCategory(null)
          setShowCreateCat(true)
        }}
        onEditCustom={(customCategory) => {
          setShowVehPicker(false)
          setEditingCategory(customCategory)
          setShowCreateCat(true)
        }}
        onDeleteCustom={handleDeleteCustomCategory}
      />
      <CreateCategorySheet
        open={open && showCreateCat}
        type={type}
        existingCategory={editingCategory}
        onClose={() => {
          setShowCreateCat(false)
          setEditingCategory(null)
        }}
        onSaved={(savedCategory) => {
          const savedId = savedCategory?.id || savedCategory
          const savedType = savedCategory?.type
          const savedLabel = savedCategory?.label

          if (!editingCategory) {
            if (type === 'investment' && savedType === 'investment' && savedLabel) {
              set('vehicle', savedLabel)
              return
            }

            if (type !== 'investment' && savedId && savedType === type) {
              set('category', savedId)
            }
            return
          }

          if (type === 'investment' && savedType === 'investment' && vehicle === editingCategory.label && savedLabel) {
            set('vehicle', savedLabel)
          }
        }}
      />
    </>
  )
}

// ── Outer wrapper — preserves session while Sheet animates out, resets on next open ──
export default function AddTransactionSheet({
  open, onClose,
  editTxn = null, duplicateTxn = null, initialType = 'expense',
}) {
  const activeKey = editTxn ? `edit-${editTxn.id}`
    : duplicateTxn ? `dup-${duplicateTxn.id}`
      : '__add__'

  const [session, setSession] = useState({
    prevOpen: open,
    baseKey: activeKey,
    key: open ? `${activeKey}-1` : null,
    seq: open ? 1 : 0,
    editTxn,
    duplicateTxn,
    initialType,
  })

  if (open !== session.prevOpen || (open && session.baseKey !== activeKey)) {
    const opening = open && !session.prevOpen
    const nextSeq = opening ? session.seq + 1 : session.seq
    setSession({
      prevOpen: open,
      baseKey: activeKey,
      key: open ? `${activeKey}-${nextSeq}` : session.key,
      seq: nextSeq,
      editTxn: open ? editTxn : session.editTxn,
      duplicateTxn: open ? duplicateTxn : session.duplicateTxn,
      initialType: open ? initialType : session.initialType,
    })
  }

  if (!session.key) return null

  return (
    <AddTransactionSheetInner
      key={session.key}
      open={open}
      onClose={onClose}
      editTxn={open ? editTxn : session.editTxn}
      duplicateTxn={open ? duplicateTxn : session.duplicateTxn}
      initialType={open ? initialType : session.initialType}
    />
  )
}

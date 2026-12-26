import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { queryClient, SEARCH_QUERY_GC_TIME } from '../lib/queryClient'
import {
  runInBackground,
  snapshotCacheFamilies,
  recoverOrRollbackOptimisticMutation,
} from '../lib/queryCacheHelpers'
import { getAuthUserId } from '../lib/authStore';
import { getActiveWalletUserId, useActiveWallet } from '../lib/walletStore'
import { suppress, withOptimisticGuard } from '../lib/mutationGuard'
import { fromRupees, toRupees } from '../lib/paise'
import { traceQuery } from '../lib/queryTrace'
import { todayStr } from '../lib/utils'
import { averageSavingsRate } from '../lib/cashflow'
import { createDebouncedTask } from '../lib/debouncedTask'
import { fetchAllPages } from '../lib/fetchAllPages'
import { FIXED_SPEND_CATEGORIES } from '../lib/weeklyDrift'

export const inFlightDeletedTxnIds = new Set()
import { FINANCIAL_EVENT_ACTIONS, logFinancialEvent } from '../lib/auditLog'
import { CATEGORIES, getAllCustomCategories, getCategoriesForType } from '../lib/categories'
// ── Query key factories ───────────────────────────────────────────────────
export const txnListKey = (filters, targetUserId) => ['transactions', filters, targetUserId]
export const txnCountKey = (filters, targetUserId) => ['txnCount', filters, targetUserId]
export const transactionSignalAggregatesKey = (filters, targetUserId) => ['transactionSignalAggregates', filters, targetUserId]
export const yearDailyExpenseTotalsKey = (year, targetUserId) => ['yearDailyExpenseTotals', year, targetUserId]
export const yearYoyKey = (year, targetUserId) => ['yearYoy', year, targetUserId]

/** Shared parser for get_month_summary RPC rows — used by hook and prefetch */
export function parseMonthSummaryRows(rows) {
  const safeRows = rows || []
  const byCategoryP = {}
  const byVehicleP = {}
  let earnedP = 0n, repaymentsP = 0n, expenseP = 0n, investmentP = 0n

  for (const row of safeRows) {
    const amtP = fromRupees(row.total)
    if (row.type === 'income') {
      if (row.is_repayment) repaymentsP += amtP
      else earnedP += amtP
    }
    if (row.type === 'expense') {
      expenseP += amtP
      if (row.category) {
        byCategoryP[row.category] = (byCategoryP[row.category] || 0n) + amtP
      }
    }
    if (row.type === 'investment') {
      investmentP += amtP
      const vehicle = row.investment_vehicle || 'Other'
      byVehicleP[vehicle] = (byVehicleP[vehicle] || 0n) + amtP
    }
  }

  const byCategory = {}
  for (const [category, p] of Object.entries(byCategoryP)) {
    byCategory[category] = toRupees(p)
  }
  const byVehicle = {}
  for (const [vehicle, p] of Object.entries(byVehicleP)) {
    byVehicle[vehicle] = toRupees(p)
  }

  return {
    earned: toRupees(earnedP),
    repayments: toRupees(repaymentsP),
    expense: toRupees(expenseP),
    investment: toRupees(investmentP),
    byCategory,
    byVehicle,
    balance: toRupees(earnedP + repaymentsP - expenseP - investmentP),
    count: safeRows.length,
  }
}

export const ALL_TIME_BALANCE_DATE = '2099-12-31'

export const TRANSACTION_INVALIDATION_KEYS = [
  ['transactions'],
  ['transactionsRecent'],
  ['transactionsDigest'],
  ['transactionSignalAggregates'],
  ['dailyExpenseTotals'],
  ['monthExpenseDailyTotals'],
  ['yearDailyExpenseTotals'],
  ['yearYoy'],
  ['txnCount'],
  ['month'],
  ['year'],
  ['balance'],
  ['futureTransactionsSummary'],
  ['todayExpenses'],
  ['transactionYearBounds'],
  ['liabilities'],
  ['monthly_net_changes'],
]

// One list for every path that changes transactions (own saves, recurring
// sync, realtime), so no screen is left showing old totals.
function refreshTransactionQueries() {
  return Promise.all(TRANSACTION_INVALIDATION_KEYS.map((queryKey) =>
    queryClient.invalidateQueries({ queryKey, refetchType: 'active' })
  ))
}

export const TRANSACTION_LIST_COLUMNS =
  'id, user_id, date, created_at, type, amount, description, category, investment_vehicle, is_repayment, payment_mode, notes, is_recurring, recurrence, next_run_date, source_transaction_id, is_auto_generated, linked_split_expense_id, linked_split_settlement_id, linked_bill_id, linked_loan_id'

export const TRANSACTION_INSIGHTS_COLUMNS =
  'id, user_id, date, created_at, type, amount, description, category, payment_mode, is_repayment, is_recurring, is_auto_generated, source_transaction_id, investment_vehicle, linked_split_expense_id, linked_split_settlement_id, linked_bill_id, linked_loan_id'

const TRANSACTION_MUTATION_COLUMNS =
  'id, date, created_at, type, amount, description, category, investment_vehicle, is_repayment, payment_mode, notes, is_recurring, recurrence, next_run_date, source_transaction_id, is_auto_generated, linked_split_expense_id, linked_split_settlement_id, linked_bill_id, linked_loan_id'

const RECURRING_SYNC_COOLDOWN_MS = 60 * 1000
const RECURRING_SYNC_WAIT_MS = 220
let lastRecurringSyncAt = 0
let recurringSyncPromise = null
let pendingBackgroundRefreshTimer = null

// Reset the in-memory recurring-sync cooldown. Called on sign-out so the next
// user to sign in on the same device is not skipped by the previous user's
// cooldown window.
export function _resetRecurringSyncState() {
  lastRecurringSyncAt = 0
  recurringSyncPromise = null
  if (pendingBackgroundRefreshTimer) {
    clearTimeout(pendingBackgroundRefreshTimer)
    pendingBackgroundRefreshTimer = null
  }
}

async function maybeGenerateRecurringTransactions(userId) {
  const now = Date.now()
  if (now - lastRecurringSyncAt < RECURRING_SYNC_COOLDOWN_MS) return false
  lastRecurringSyncAt = now

  try {
    const { error } = await supabase.rpc('generate_recurring_transactions', {
      p_user_id: userId,
      p_today: todayStr(),
    })
    if (error) throw error
    return true
  } catch (error) {
    lastRecurringSyncAt = 0
    const message = String(error?.message || '')
    if (message.includes('generate_recurring_transactions')) return false
    console.warn('[Kosha] recurring transaction generation failed', error)
    return false
  }
}

function getRecurringSyncPromise(userId) {
  if (recurringSyncPromise) return recurringSyncPromise

  recurringSyncPromise = (async () => {
    const didRun = await maybeGenerateRecurringTransactions(userId)
    if (!didRun) return false

    // If recurring entries were generated after the initial list query started,
    // refresh only active financial surfaces in the background.
    await refreshTransactionQueries()

    return true
  })()
    .catch((error) => {
      console.warn('[Kosha] recurring sync orchestration failed', error)
      return false
    })
    .finally(() => {
      recurringSyncPromise = null
    })

  return recurringSyncPromise
}

async function ensureRecurringTransactionsReady(userId) {
  const syncPromise = getRecurringSyncPromise(userId)
  let timerId = null

  // Keep page loads responsive: wait briefly for sync, then continue fetching.
  try {
    await Promise.race([
      syncPromise,
      new Promise((resolve) => {
        timerId = setTimeout(resolve, RECURRING_SYNC_WAIT_MS)
      }),
    ])
  } finally {
    if (timerId) clearTimeout(timerId)
  }
}

export function syncRecurringTransactions(userId) {
  if (!userId) return Promise.resolve(false)
  return getRecurringSyncPromise(userId)
}

function logQueryError(scope, error) {
  // AbortErrors are expected when React Query cancels in-flight requests on
  // component unmount or during React 18 Strict Mode double-invoke. React Query
  // already handles them silently — no need to surface them as console errors.
  if (error?.name === 'AbortError' || String(error?.message || '').includes('AbortError')) return
  console.error(`[Kosha] ${scope} query failed`, error)
}

const POSTGREST_RESERVED_CHARS_RE = /[,%().:"\\_*]/g

// Rebuilt only when the custom category list changes, not on every keystroke.
// Archived categories stay searchable because past entries still use them.
let _categoryLabelById = null
let _categoryLabelSource = null
function getCategoryLabelById() {
  const customs = getAllCustomCategories()
  if (_categoryLabelById && _categoryLabelSource === customs) return _categoryLabelById

  const map = new Map()
  const categories = [
    ...CATEGORIES,
    ...getCategoriesForType('expense'),
    ...getCategoriesForType('income'),
    ...getCategoriesForType('investment'),
    ...customs,
  ]

  for (const category of categories) {
    const id = String(category?.id || '').trim()
    const label = String(category?.label || '').trim().toLowerCase()
    if (!id || !label || map.has(id)) continue
    map.set(id, label)
  }

  _categoryLabelById = map
  _categoryLabelSource = customs
  return map
}

export function sanitizeTransactionSearchNeedle(search) {
  return String(search || '')
    .trim()
    .replace(POSTGREST_RESERVED_CHARS_RE, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .trim()
}

export function buildTransactionSearchOrClause(search) {
  const needle = sanitizeTransactionSearchNeedle(search)
  if (!needle) return ''
  const categoryLabelById = getCategoryLabelById()

  const ilikePattern = `%${needle}%`
  const conditions = [
    `description.ilike.${ilikePattern}`,
    `notes.ilike.${ilikePattern}`,
  ]

  for (const [categoryId, categoryLabel] of categoryLabelById.entries()) {
    if (!categoryLabel.includes(needle)) continue
    conditions.push(`category.eq.${categoryId}`)
  }

  return conditions.join(',')
}

function applyTransactionSearchFilter(query, search) {
  const clause = buildTransactionSearchOrClause(search)
  if (!clause) return query
  return query.or(clause)
}

export function applyTransactionFilters(query, {
  type,
  category,
  vehicle,
  paymentMode,
  search,
  startDate,
  endDate,
  linkedLoanId,
  linkedBillId,
  linkedSplitExpenseId,
  linkedSplitSettlementId,
} = {}) {
  let q = query
  if (type && type !== 'all') q = q.eq('type', type)
  if (category) q = q.eq('category', category)
  if (vehicle) q = q.eq('investment_vehicle', vehicle)
  if (paymentMode) q = q.eq('payment_mode', paymentMode)
  if (linkedLoanId) q = q.eq('linked_loan_id', linkedLoanId)
  if (linkedBillId) q = q.eq('linked_bill_id', linkedBillId)
  if (linkedSplitExpenseId) q = q.eq('linked_split_expense_id', linkedSplitExpenseId)
  if (linkedSplitSettlementId) q = q.eq('linked_split_settlement_id', linkedSplitSettlementId)
  if (startDate) q = q.gte('date', startDate)
  if (endDate) q = q.lte('date', endDate)
  if (search) q = applyTransactionSearchFilter(q, search)
  return q
}

const scheduleTransactionRefresh = createDebouncedTask(refreshTransactionQueries, 80)

export async function invalidateCache() {
  // Suppress the realtime double-fetch that would otherwise fire
  // ~300-500ms later for the same mutation.
  suppress('transactions')
  return scheduleTransactionRefresh()
}

function findTransactionInCache(id, targetUserId) {
  for (const family of [['transactions'], ['transactionsRecent']]) {
    const entries = queryClient.getQueriesData({ queryKey: family })
    for (const [key, rows] of entries) {
      if (key?.[2] && key[2] !== targetUserId) continue
      if (Array.isArray(rows)) {
        const found = rows.find((r) => r?.id === id)
        if (found) return found
      }
    }
  }
  return null
}

function adjustAggregatesForTransaction(txn, targetUserId, sign) {
  if (!txn?.date || typeof txn.amount === 'undefined') return
  const [yStr, mStr] = String(txn.date).split('-')
  const year = Number(yStr)
  const month = Number(mStr)
  if (!year || !month) return

  const amountP = fromRupees(txn.amount)
  const impactP = sign < 0 ? -amountP : amountP // positive for insert/restore, negative for delete
  const clampZeroP = (p) => (p > 0n ? p : 0n)

  // 1. Month Summary
  const monthKey = ['month', year, month, targetUserId]
  const monthData = queryClient.getQueryData(monthKey)
  if (monthData) {
    const nextMonth = { ...monthData }
    if (txn.type === 'expense') {
      nextMonth.expense = toRupees(clampZeroP(fromRupees(nextMonth.expense || 0) + impactP))
      if (monthData.byCategory && typeof monthData.byCategory === 'object' && txn.category) {
        const nextByCategory = { ...monthData.byCategory }
        const nextCatP = clampZeroP(fromRupees(nextByCategory[txn.category] || 0) + impactP)
        if (nextCatP > 0n) nextByCategory[txn.category] = toRupees(nextCatP)
        else delete nextByCategory[txn.category]
        nextMonth.byCategory = nextByCategory
      }
    } else if (txn.type === 'income') {
      if (txn.is_repayment) {
        nextMonth.repayments = toRupees(clampZeroP(fromRupees(nextMonth.repayments || 0) + impactP))
      } else {
        nextMonth.earned = toRupees(clampZeroP(fromRupees(nextMonth.earned || 0) + impactP))
      }
    } else if (txn.type === 'investment') {
      nextMonth.investment = toRupees(clampZeroP(fromRupees(nextMonth.investment || 0) + impactP))
      if (monthData.byVehicle && typeof monthData.byVehicle === 'object') {
        const vehicle = txn.investment_vehicle || 'Other'
        const nextByVehicle = { ...monthData.byVehicle }
        const nextVehP = clampZeroP(fromRupees(nextByVehicle[vehicle] || 0) + impactP)
        if (nextVehP > 0n) nextByVehicle[vehicle] = toRupees(nextVehP)
        else delete nextByVehicle[vehicle]
        nextMonth.byVehicle = nextByVehicle
      }
    }
    if (typeof monthData.balance === 'number') {
      nextMonth.balance = toRupees(
        fromRupees(nextMonth.earned || 0)
        + fromRupees(nextMonth.repayments || 0)
        - fromRupees(nextMonth.expense || 0)
        - fromRupees(nextMonth.investment || 0)
      )
    }
    queryClient.setQueryData(monthKey, nextMonth)
  }

  // 2. Balances — all-time balance always moves so post-dated entries (e.g.
  // early salary logged on the 1st of next month) show immediately; the
  // as-of-today key only moves for entries dated on or before today.
  const todayISO = todayStr()
  const txnDate = String(txn.date).slice(0, 10)
  let diffP = 0n
  if (txn.type === 'expense' || txn.type === 'investment') diffP = -impactP
  if (txn.type === 'income') diffP = impactP

  const allTimeKey = balanceAsOfKey(ALL_TIME_BALANCE_DATE, targetUserId)
  const allTimeBalance = queryClient.getQueryData(allTimeKey)
  if (typeof allTimeBalance === 'number') {
    queryClient.setQueryData(allTimeKey, toRupees(fromRupees(allTimeBalance) + diffP))
  }

  const todayBalanceKey = balanceAsOfKey(todayISO, targetUserId)
  const currentBalance = queryClient.getQueryData(todayBalanceKey)
  if (typeof currentBalance === 'number' && txnDate <= todayISO) {
    queryClient.setQueryData(todayBalanceKey, toRupees(fromRupees(currentBalance) + diffP))
  }

  // 3. Today's spend — keys are ['todayExpenses', date, userId].
  if (txn.type === 'expense' && txnDate === todayISO) {
    const todayEntries = queryClient.getQueriesData({ queryKey: ['todayExpenses', todayISO, targetUserId] })
    for (const [key, currentTotal] of todayEntries) {
      if (typeof currentTotal !== 'number') continue
      if (key?.[1] !== todayISO || key?.[2] !== targetUserId) continue
      queryClient.setQueryData(key, toRupees(clampZeroP(fromRupees(currentTotal) + impactP)))
    }
  }

  // Keep the future-dated summary in lockstep with all-time balance so
  // `todayBalance = runningBalance - futureSummary.net` never blinks while
  // the background refetch is in flight.
  if (txnDate > todayISO && txnDate <= ALL_TIME_BALANCE_DATE) {
    const futureKey = futureTransactionsSummaryKey(todayISO, targetUserId)
    const futureSummary = queryClient.getQueryData(futureKey)
    if (futureSummary && typeof futureSummary === 'object') {
      const nextCount = Math.max(0, Number(futureSummary.count || 0) + (sign < 0 ? -1 : 1))
      const nextNetP = nextCount === 0 ? 0n : fromRupees(futureSummary.net || 0) + diffP
      const currentFirst = futureSummary.firstDate || null
      const nextFirstDate = nextCount === 0
        ? null
        : sign >= 0 && (!currentFirst || txnDate < currentFirst)
          ? txnDate
          : currentFirst
      queryClient.setQueryData(futureKey, {
        count: nextCount,
        firstDate: nextFirstDate,
        net: toRupees(nextNetP),
      })
    }
  }
}



// ── Query hooks ───────────────────────────────────────────────────────────

export function useTransactions({ type, category, vehicle, paymentMode, search, limit, startDate, endDate, linkedLoanId, linkedBillId, linkedSplitExpenseId, linkedSplitSettlementId, withCount = false, enabled = true, columns } = {}) {
  const targetUserId = useActiveWallet()
  const selectedColumns = columns || TRANSACTION_LIST_COLUMNS
  const filters = { type, category, vehicle, paymentMode, search, limit, startDate, endDate, linkedLoanId, linkedBillId, linkedSplitExpenseId, linkedSplitSettlementId, columns: selectedColumns }
  const { data: rows, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: txnListKey(filters, targetUserId),
    enabled: enabled && !!targetUserId,
    queryFn: ({ signal }) => traceQuery('transactions:list', async () => {
      try {
        const { type, category, vehicle, paymentMode, search, limit, startDate, endDate, linkedLoanId, linkedBillId, linkedSplitExpenseId, linkedSplitSettlementId } = filters
        const allUserIds = [targetUserId]
        
        // Background sync recurring only if we are viewing OUR OWN wallet
        const authUserId = getAuthUserId()
        if (authUserId === targetUserId) {
          await ensureRecurringTransactionsReady(authUserId)
        }

        const buildQuery = () => {
          const base = supabase
            .from('transactions')
            .select(selectedColumns)
            .in('user_id', allUserIds)
            .order('date',       { ascending: false })
            .order('created_at', { ascending: false })
            .order('id',         { ascending: false })

          return applyTransactionFilters(base, {
            type, category, vehicle, paymentMode, search, startDate, endDate,
            linkedLoanId, linkedBillId, linkedSplitExpenseId, linkedSplitSettlementId,
          }).abortSignal(signal)
        }

        const maxRows = Number(limit) > 0 ? Number(limit) : Infinity
        const data = await fetchAllPages(buildQuery, { maxRows })
        return data.filter(r => !inFlightDeletedTxnIds.has(r.id))
      } catch (err) {
        logQueryError('transactions list', err)
        throw err
      }
    }),
    ...(search ? { gcTime: SEARCH_QUERY_GC_TIME } : {}),
    // Refetch on mount so that mutations from other pages (e.g. Splitwise expense
    // delete) that mark this cache stale are picked up when navigating here.
    refetchOnMount: true,
    placeholderData: (prev, query) => {
      const currentQueryUserId = query?.queryKey?.[2]
      return (currentQueryUserId === targetUserId) ? prev : undefined
    },
  })

  const safeRows = rows || []
  const numericLimit = Number(limit)
  const hasLimit = Number.isFinite(numericLimit) && numericLimit > 0
  const shouldFetchCount = enabled && withCount && (!hasLimit || safeRows.length >= numericLimit)

  const { data: countData } = useQuery({
    queryKey: txnCountKey({ type, category, vehicle, paymentMode, search, startDate, endDate, linkedLoanId, linkedBillId, linkedSplitExpenseId, linkedSplitSettlementId }, targetUserId),
    enabled: shouldFetchCount,
    queryFn: ({ signal }) => traceQuery('transactions:count', async () => {
      try {
        const allUserIds = [targetUserId]

        let q = applyTransactionFilters(
          supabase
            .from('transactions')
            .select('id', { count: 'exact', head: true })
            .in('user_id', allUserIds),
          {
            type, category, vehicle, paymentMode, search, startDate, endDate,
            linkedLoanId, linkedBillId, linkedSplitExpenseId, linkedSplitSettlementId,
          }
        )
        if (signal && typeof q.abortSignal === 'function') q = q.abortSignal(signal)

        const { count, error: err } = await q
        if (err) throw err
        return count || 0
      } catch (err) {
        // Rethrown: a cached 0 would hide the list behind the new-user state.
        logQueryError('transactions count', err)
        throw err
      }
    }),
    ...(search ? { gcTime: SEARCH_QUERY_GC_TIME } : {}),
    refetchOnMount: true,
    placeholderData: (prev, query) => (query?.queryKey?.[2] === targetUserId) ? prev : undefined,
  })

  // While the count is loading or has failed, a full page means there may be
  // more: report one extra row so "Show more" stays, and flag it as unknown.
  const totalKnown = !(withCount && shouldFetchCount && countData === undefined)
  let total = safeRows.length
  if (withCount && shouldFetchCount) {
    total = countData ?? (hasLimit && safeRows.length >= numericLimit ? safeRows.length + 1 : safeRows.length)
  }

  return { data: safeRows, total, totalKnown, loading: isLoading, fetching: isFetching, error, refetch }
}

export function useTransactionSignalAggregates({ type, category, paymentMode, search, startDate, endDate, linkedLoanId, linkedBillId, linkedSplitExpenseId, linkedSplitSettlementId, enabled = true } = {}) {
  const targetUserId = useActiveWallet()
  const filters = { type, category, paymentMode, search, startDate, endDate, linkedLoanId, linkedBillId, linkedSplitExpenseId, linkedSplitSettlementId }
  const { data, isLoading, error } = useQuery({
    queryKey: ['transactionSignalAggregates', filters, targetUserId],
    enabled: enabled && !!targetUserId,
    queryFn: () => traceQuery('transactions:signal-aggregates', async () => {
      const userId = targetUserId

      const { data: result, error: rpcError } = await supabase.rpc(
        'get_transaction_signal_aggregates',
        {
          p_user_id:                    userId,
          p_type:                       type                    || null,
          p_category:                   category                || null,
          p_payment_mode:               paymentMode             || null,
          p_search:                     search                  || null,
          p_start_date:                 startDate               || null,
          p_end_date:                   endDate                 || null,
          p_linked_loan_id:             linkedLoanId            || null,
          p_linked_bill_id:             linkedBillId            || null,
          p_linked_split_expense_id:    linkedSplitExpenseId    || null,
          p_linked_split_settlement_id: linkedSplitSettlementId || null,
        }
      )

      if (rpcError) throw rpcError

      return {
        rowCount:              Number(result?.rowCount              || 0),
        activeDays:            Number(result?.activeDays            || 0),
        minDate:               result?.minDate  || null,
        maxDate:               result?.maxDate  || null,
        expenseCount:          Number(result?.expenseCount          || 0),
        paymentModeCounts:     result?.paymentModeCounts            || {},
        expenseCategoryCounts: result?.expenseCategoryCounts        || {},
      }
    }),
    ...(search ? { gcTime: SEARCH_QUERY_GC_TIME } : {}),
    refetchOnMount: true,
  })

  return { data, loading: isLoading, error }
}

const RECENT_TXN_COLUMNS = 'id, user_id, date, created_at, type, amount, description, category, investment_vehicle, is_repayment, payment_mode, notes, source_transaction_id, linked_split_expense_id, linked_split_settlement_id, linked_bill_id, linked_loan_id'

// One row per day from the database, so a heavy year stays one small request.
// `flexible_total` leaves out repayments and fixed categories (weekly drift).
async function fetchDailyExpenseTotals(userId, startISO, endISO, field = 'total') {
  const { data: rows, error } = await supabase.rpc('get_daily_expense_totals', {
    p_user_id: userId,
    p_start_date: startISO,
    p_end_date: endISO,
    p_fixed_categories: [...FIXED_SPEND_CATEGORIES],
  })
  if (error) throw error

  const totalsByDate = {}
  for (const row of rows || []) {
    const key = String(row?.day || '').slice(0, 10)
    const amount = Number(row?.[field] || 0)
    if (!key || !Number.isFinite(amount) || amount === 0) continue
    totalsByDate[key] = amount
  }
  return totalsByDate
}

export function useRecentTransactions(limit = 5) {
  const safeLimit = Math.max(1, Number(limit) || 5)
  const targetUserId = useActiveWallet()
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ['transactionsRecent', safeLimit, targetUserId],
    enabled: !!targetUserId,
    queryFn: () => traceQuery('transactions:recent', async () => {
      const { data: rows, error: qError } = await supabase
        .from('transactions')
        .select(RECENT_TXN_COLUMNS)
        .eq('user_id', targetUserId)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(safeLimit)

      if (qError) throw qError
      return (rows || []).filter(r => !inFlightDeletedTxnIds.has(r.id))
    }),    refetchOnMount: true,
    placeholderData: (prev, query) => (query?.queryKey?.[2] === targetUserId) ? prev : undefined,
  })

  return { data: data || [], loading: isLoading, fetching: isFetching, error }
}

export function useDailyExpenseTotals(days = 42, options = {}) {
  const { enabled = true } = options
  const safeDays = Math.max(1, Number(days) || 42)
  const start = new Date()
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - (safeDays - 1))
  const startISO = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`
  const targetUserId = useActiveWallet()

  const { data, isLoading, error } = useQuery({
    queryKey: ['dailyExpenseTotals', safeDays, startISO, targetUserId],
    enabled: enabled && !!targetUserId,
    refetchOnMount: true,
    queryFn: () => traceQuery('transactions:daily-expense-totals', () =>
      fetchDailyExpenseTotals(targetUserId, startISO, todayStr(), 'flexible_total')
    ),  })

  return { data: data || {}, loading: isLoading, error }
}

export function useMonthExpenseDailyTotals(year, month, options = {}) {
  const { enabled = true } = options
  const safeYear = Number(year)
  const safeMonth = Number(month)
  const validYear = Number.isFinite(safeYear) ? safeYear : new Date().getFullYear()
  const validMonth = Number.isFinite(safeMonth) && safeMonth >= 1 && safeMonth <= 12
    ? safeMonth
    : (new Date().getMonth() + 1)

  const startISO = `${validYear}-${String(validMonth).padStart(2, '0')}-01`
  const endISO = `${validYear}-${String(validMonth).padStart(2, '0')}-${String(new Date(validYear, validMonth, 0).getDate()).padStart(2, '0')}`
  const targetUserId = useActiveWallet()

  const { data, isLoading, error } = useQuery({
    queryKey: ['monthExpenseDailyTotals', validYear, validMonth, targetUserId],
    enabled: enabled && !!targetUserId,
    refetchOnMount: true,
    queryFn: () => traceQuery('transactions:month-expense-daily-totals', () =>
      fetchDailyExpenseTotals(targetUserId, startISO, endISO)
    ),  })

  return { data: data || {}, loading: isLoading, error }
}

export function useYearDailyExpenseTotals(year, options = {}) {
  const { enabled = true } = options
  const targetUserId = useActiveWallet()
  const safeYear = Number(year) || new Date().getFullYear()
  const startISO = `${safeYear}-01-01`
  const endISO = `${safeYear}-12-31`

  const { data, isLoading, error } = useQuery({
    queryKey: ['yearDailyExpenseTotals', safeYear, targetUserId],
    enabled: enabled && !!targetUserId,
    refetchOnMount: true,
    queryFn: () => traceQuery('transactions:year-daily-expense-totals', () =>
      fetchDailyExpenseTotals(targetUserId, startISO, endISO)
    ),  })

  return { data: data || {}, loading: isLoading, error }
}

export function useTodayExpenses(options = {}) {
  const { enabled = true } = options
  const today    = new Date()
  const todayISO = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
  const targetUserId = useActiveWallet()

  const { data, isLoading, error } = useQuery({
    queryKey: ['todayExpenses', todayISO, targetUserId],
    enabled: enabled && !!targetUserId,
    refetchOnMount: true,
    queryFn: ({ signal }) => traceQuery('transactions:today-expenses', async () => {
      try {
        let q = supabase
          .from('transactions')
          .select('amount')
          .eq('user_id', targetUserId)
          .eq('type', 'expense')
          .eq('date', todayISO)
        if (signal && typeof q.abortSignal === 'function') q = q.abortSignal(signal)

        const { data: r, error: qError } = await q

        if (qError) throw qError
        return toRupees((r || []).reduce((sum, row) => sum + fromRupees(row.amount), 0n))
      } catch (err) {
        logQueryError('today expenses', err)
        throw err
      }
    }),
  })

  return { todaySpend: data ?? 0, loading: isLoading, error }
}

export async function fetchMonthSummary(year, month, targetUserId) {
  const { data: rows, error } = await supabase.rpc('get_month_summary', {
    p_user_ids: [targetUserId],
    p_year: Number(year),
    p_month: Number(month),
  })
  if (error) throw error
  return parseMonthSummaryRows(rows)
}

export function useMonthSummary(year, month, options = {}) {
  const { enabled = true } = options
  const targetUserId = useActiveWallet()
  const { data, isLoading, isPlaceholderData, isFetching, error, refetch } = useQuery({
    queryKey: ['month', year, month, targetUserId],
    enabled: enabled && !!targetUserId,
    refetchOnMount: true,
    queryFn: async () => {
      try {
        return await fetchMonthSummary(year, month, targetUserId)
      } catch (err) {
        logQueryError('month summary', err)
        throw err
      }
    },
    placeholderData: (prev, query) => (query?.queryKey?.[3] === targetUserId) ? prev : undefined,
  })

  // Placeholder holds the previous month's figures; report loading so Monthly
  // never shows last month's totals under the new month header.
  return { data, loading: isLoading || isPlaceholderData, fetching: isFetching, error, refetch }
}

export async function fetchYearSummary(year, targetUserId) {
  const { data: result, error: rpcError } = await supabase
    .rpc('get_year_summary', { p_user_ids: [targetUserId], p_year: Number(year) })
    .maybeSingle()

  if (rpcError) throw rpcError
  if (!result) {
    return {
      monthly: Array.from({ length: 12 }, (_, i) => ({
        month: i + 1,
        income: 0,
        repayments: 0,
        expense: 0,
        investment: 0,
      })),
      totalIncome: 0,
      totalRepayments: 0,
      totalExpense: 0,
      totalInvestment: 0,
      avgSavings: null,
      byCategory: {},
      byVehicle: {},
      top5: [],
      count: 0,
    }
  }

  const monthlyRaw = result.monthly_data  || []
  const totals     = result.totals         || {}
  const byCategory = result.category_data  || {}
  const byVehicle  = result.vehicle_data   || {}
  const top5       = result.top5_expenses  || []

  const monthMap = Object.fromEntries(monthlyRaw.map(m => [m.month_num, m]))
  const monthly  = Array.from({ length: 12 }, (_, i) => {
    const m = monthMap[i + 1] || {}
    return {
      month:      i + 1,
      income:     Number(m.income     || 0),
      repayments: Number(m.repayments || 0),
      expense:    Number(m.expense    || 0),
      investment: Number(m.investment || 0),
    }
  })

  const totalIncome     = Number(totals.income     || 0)
  const totalRepayments = Number(totals.repayments || 0)
  const totalExpense    = Number(totals.expense    || 0)
  const totalInvestment = Number(totals.investment || 0)

  const avgSavings = averageSavingsRate(monthly)

  return {
    monthly, totalIncome, totalRepayments, totalExpense, totalInvestment,
    avgSavings, byCategory, byVehicle, top5,
    count: Number(totals.count || 0),
  }
}

export function useYearSummary(year, options = {}) {
  const { enabled = true } = options
  const targetUserId = useActiveWallet()
  const { data, isLoading, isPlaceholderData, error, refetch } = useQuery({
    queryKey: ['year', year, targetUserId],
    enabled: enabled && !!targetUserId,
    refetchOnMount: true,
    placeholderData: (prev, query) => (query?.queryKey?.[2] === targetUserId ? prev : undefined),
    queryFn: async () => {
      try {
        return await fetchYearSummary(year, targetUserId)
      } catch (err) {
        logQueryError('year summary', err)
        throw err
      }
    },
  })

  // A placeholder is the previous year's figures; report it as loading so the
  // page doesn't show them under the new year.
  return { data, loading: isLoading || isPlaceholderData, error, refetch }
}

export const futureTransactionsSummaryKey = (afterDateISO, targetUserId) => ['futureTransactionsSummary', afterDateISO, targetUserId]

export function summarizeFutureTransactions(rows) {
  const safeRows = Array.isArray(rows) ? rows : []
  let count = 0
  let firstDate = null
  let netP = 0n

  for (const row of safeRows) {
    count += 1
    const date = String(row?.date || '').slice(0, 10)
    if (date && (!firstDate || date < firstDate)) firstDate = date
    const amtP = fromRupees(row?.amount)
    netP += row?.type === 'income' ? amtP : -amtP
  }

  return { count, firstDate, net: toRupees(netP) }
}

export async function fetchFutureTransactionSummary(afterDateISO, targetUserId, signal) {
  const buildQuery = () => {
    let q = supabase
      .from('transactions')
      .select('date, type, amount')
      .eq('user_id', targetUserId)
      .gt('date', afterDateISO)
      .lte('date', ALL_TIME_BALANCE_DATE)
      .order('date', { ascending: true })
    if (signal && typeof q.abortSignal === 'function') q = q.abortSignal(signal)
    return q
  }
  const rows = await fetchAllPages(buildQuery)
  return summarizeFutureTransactions(rows)
}

export function useFutureTransactionSummary(afterDateISO, options = {}) {
  const { enabled = true } = options
  const targetUserId = useActiveWallet()
  const { data, isLoading, error } = useQuery({
    queryKey: futureTransactionsSummaryKey(afterDateISO, targetUserId),
    enabled: enabled && !!targetUserId && !!afterDateISO,
    refetchOnMount: true,
    queryFn: ({ signal }) => traceQuery('transactions:future-summary', async () => {
      try {
        return await fetchFutureTransactionSummary(afterDateISO, targetUserId, signal)
      } catch (err) {
        logQueryError('future transactions summary', err)
        throw err
      }
    }),
    placeholderData: (prev, query) => (query?.queryKey?.[2] === targetUserId ? prev : undefined),
  })
  return { data: data || { count: 0, firstDate: null, net: 0 }, loading: isLoading, error }
}

export const balanceAsOfKey = (dateISO, targetUserId) => ['balance', 'asOf', dateISO, targetUserId]

export async function fetchBalanceAsOf(dateISO, targetUserId) {
  const { data: balance, error } = await supabase.rpc('get_running_balance', {
    p_user_ids: [targetUserId],
    p_end_date: dateISO,
  })
  if (error) throw error
  return Number(balance || 0)
}

export function useBalanceAsOf(dateISO) {
  const targetUserId = useActiveWallet()
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: balanceAsOfKey(dateISO, targetUserId),
    enabled: !!targetUserId && !!dateISO,
    refetchOnMount: true,
    queryFn: async () => {
      try {
        return await fetchBalanceAsOf(dateISO, targetUserId)
      } catch (err) {
        logQueryError('balance as of date', err)
        throw err
      }
    },
    placeholderData: (prev, query) => (query?.queryKey?.[3] === targetUserId ? prev : undefined),
  })
  return { balance: data, loading: isLoading, fetching: isFetching, error, refetch }
}

// ── Mutations — centralized pipeline ──────────────────────────────────────

export async function addTransaction(payload, mutationUserId = null, clientId = null) {
  const userId = mutationUserId || getActiveWalletUserId()
  if (!userId) throw new Error('No active wallet selected.')

  const row = { ...payload, user_id: userId, ...(clientId ? { id: clientId } : {}) }
  let { data, error } = await supabase
    .from('transactions')
    .insert(row)
    .select(TRANSACTION_MUTATION_COLUMNS)
    .single()

  if (error?.code === '23505' && clientId) {
    // Retry of an insert that already committed: return the existing row.
    ;({ data, error } = await supabase.from('transactions')
      .select(TRANSACTION_MUTATION_COLUMNS).eq('id', clientId).eq('user_id', userId).single())
  }
  if (error) throw error

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.TXN_ADD,
      entityType: 'transaction',
      entityId: data.id,
      metadata: {
        description: data.description,
        amount: data.amount,
        type: data.type,
        date: data.date,
        category: data.category,
      },
    }),
    'transactions add audit'
  )

  return data;
}

export async function updateTransaction(id, payload, mutationUserId = null) {
  const userId = mutationUserId || getActiveWalletUserId()
  if (!userId) throw new Error('No active wallet selected.')

  const { data, error } = await supabase
    .from('transactions')
    .update(payload)
    .eq('id', id)
    .eq('user_id', userId)
    .select(TRANSACTION_MUTATION_COLUMNS)
    .single()

  if (error) throw error

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.TXN_UPDATE,
      entityType: 'transaction',
      entityId: data.id,
      metadata: {
        description: data.description,
        amount: data.amount,
        type: data.type,
        category: data.category,
        after: data,
      },
    }),
    'transactions update audit'
  )

  return data;
}

function compareTxnDesc(a, b) {
  const dateCmp = String(b?.date || '').localeCompare(String(a?.date || ''))
  if (dateCmp !== 0) return dateCmp
  return String(b?.created_at || '').localeCompare(String(a?.created_at || ''))
}

function matchesTransactionFilters(txn, filters = {}) {
  if (!txn) return false

  if (filters.type && txn.type !== filters.type) return false
  if (filters.category && txn.category !== filters.category) return false
  if (filters.vehicle && txn.investment_vehicle !== filters.vehicle) return false
  if (filters.paymentMode && txn.payment_mode !== filters.paymentMode) return false
  if (filters.startDate && String(txn.date || '') < String(filters.startDate)) return false
  if (filters.endDate && String(txn.date || '') > String(filters.endDate)) return false
  if (filters.linkedLoanId && txn.linked_loan_id !== filters.linkedLoanId) return false
  if (filters.linkedBillId && txn.linked_bill_id !== filters.linkedBillId) return false
  if (filters.linkedSplitExpenseId && txn.linked_split_expense_id !== filters.linkedSplitExpenseId) return false
  if (filters.linkedSplitSettlementId && txn.linked_split_settlement_id !== filters.linkedSplitSettlementId) return false

  if (filters.search) {
    const needle = sanitizeTransactionSearchNeedle(filters.search)
    if (needle) {
      const description = String(txn.description || '').toLowerCase()
      const notes = String(txn.notes || '').toLowerCase()
      const categoryMap = getCategoryLabelById()
      const categoryLabel = categoryMap.get(String(txn.category || '')) || ''
      const hasMatch =
        description.includes(needle)
        || notes.includes(needle)
        || categoryLabel.includes(needle)
      if (!hasMatch) return false
    }
  }

  return true
}

function applyTxnLimit(rows, limit) {
  const safeLimit = Number(limit)
  if (!Number.isFinite(safeLimit) || safeLimit <= 0) return rows
  return rows.slice(0, safeLimit)
}

function upsertRecentTransactionCaches(txn, targetUserId) {
  if (!targetUserId) return
  const recentEntries = queryClient.getQueriesData({ queryKey: ['transactionsRecent'] })

  for (const [key, rows] of recentEntries) {
    const queryTargetId = key?.[2]
    if (queryTargetId && queryTargetId !== targetUserId) continue
    if (!Array.isArray(rows)) continue

    const limit = Number(key?.[1]) || 5
    const next = applyTxnLimit(
      [...rows.filter((row) => row?.id !== txn.id), txn].sort(compareTxnDesc),
      limit
    )
    queryClient.setQueryData(key, next)
  }
}

function getTransactionFromCacheById(id) {
  const families = [
    ['transactions'],
    ['transactionsRecent'],
  ]

  for (const family of families) {
    const entries = queryClient.getQueriesData({ queryKey: family })
    for (const [, rows] of entries) {
      if (!Array.isArray(rows)) continue
      const found = rows.find((row) => row?.id === id)
      if (found) return found
    }
  }

  return null
}

// Optimistic rows whose amount is in the month and balance caches. Such a row
// can be missing from every loaded list (a backdated add from the Dashboard
// falls outside the recent list), and its impact must still be removed when
// the saved row replaces it.
const optimisticAggregateRows = new Map()

export function optimisticallyUpsertTransactionInCache(txn, targetUserId) {
  if (!txn?.id || !targetUserId) return
  inFlightDeletedTxnIds.delete(txn.id)

  const existingTxn = optimisticAggregateRows.get(txn.id) || findTransactionInCache(txn.id, targetUserId)
  if (existingTxn) {
    adjustAggregatesForTransaction(existingTxn, targetUserId, -1) // remove old impact
  }
  adjustAggregatesForTransaction(txn, targetUserId, 1) // apply new impact
  if (txn.__optimistic) optimisticAggregateRows.set(txn.id, txn)
  else optimisticAggregateRows.delete(txn.id)

  // Only lists that are already loaded are patched. Creating a list here would
  // hold just this one row, and a page opened next would show it as the
  // whole list until the real fetch lands.
  const listEntries = queryClient.getQueriesData({ queryKey: ['transactions'] })
  for (const [key, rows] of listEntries) {
    if (!Array.isArray(rows)) continue
    const filters = key?.[1] || {}
    const queryTargetId = key?.[2]

    // Ownership Guard: only inject if the query belongs to the active wallet
    if (queryTargetId && queryTargetId !== targetUserId) continue

    const base = rows.filter((row) => row?.id !== txn.id)
    const next = matchesTransactionFilters(txn, filters)
      ? applyTxnLimit([...base, txn].sort(compareTxnDesc), filters.limit)
      : base

    queryClient.setQueryData(key, next)
  }

  upsertRecentTransactionCaches(txn, targetUserId)
}

export function optimisticallyDeleteTransactionFromCache(id, targetUserId) {
  if (!id || !targetUserId) return
  inFlightDeletedTxnIds.add(id)

  const txn = optimisticAggregateRows.get(id) || findTransactionInCache(id, targetUserId)
  optimisticAggregateRows.delete(id)
  if (txn) {
    adjustAggregatesForTransaction(txn, targetUserId, -1)
  }

  const listEntries = queryClient.getQueriesData({ queryKey: ['transactions'] })
  for (const [key, rows] of listEntries) {
    const queryTargetId = key?.[2]
    if (queryTargetId && queryTargetId !== targetUserId) continue
    if (!Array.isArray(rows)) continue

    queryClient.setQueryData(key, rows.filter((row) => row?.id !== id))
  }

  const recentEntries = queryClient.getQueriesData({ queryKey: ['transactionsRecent'] })
  for (const [key, rows] of recentEntries) {
    const queryTargetId = key?.[2]
    if (queryTargetId && queryTargetId !== targetUserId) continue
    if (!Array.isArray(rows)) continue

    queryClient.setQueryData(key, rows.filter((row) => row?.id !== id))
  }
}

export function optimisticallyDeleteTransactionsByLoanId(loanId, targetUserId) {
  if (!loanId || !targetUserId) return

  const deletedTxnIds = new Set()
  for (const family of [['transactions'], ['transactionsRecent']]) {
    const entries = queryClient.getQueriesData({ queryKey: family })
    for (const [key, rows] of entries) {
      if (key?.[2] && key[2] !== targetUserId) continue
      if (Array.isArray(rows)) {
        const toDelete = rows.filter((row) => row?.linked_loan_id === loanId)
        for (const txn of toDelete) {
          if (!deletedTxnIds.has(txn.id)) {
            deletedTxnIds.add(txn.id)
            adjustAggregatesForTransaction(txn, targetUserId, -1)
            inFlightDeletedTxnIds.add(txn.id)
          }
        }
      }
    }
  }

  for (const family of [['transactions'], ['transactionsRecent']]) {
    const entries = queryClient.getQueriesData({ queryKey: family })
    for (const [key, rows] of entries) {
      if (key?.[2] && key[2] !== targetUserId) continue
      if (!Array.isArray(rows)) continue
      queryClient.setQueryData(key, rows.filter((row) => row?.linked_loan_id !== loanId))
    }
  }
  return deletedTxnIds
}

// Deleting a bill removes only the payment entry the bill created; any other
// entry linked to it stays, unlinked (same rule as delete_liability_with_txns).
export function optimisticallyDeleteTransactionsByBillId(billId, targetUserId, paymentTxnId = null) {
  if (!billId || !targetUserId) return

  const isBillPayment = (row) => !!paymentTxnId
    && row?.id === paymentTxnId
    && row?.linked_bill_id === billId
    && !row?.linked_split_expense_id
    && !row?.linked_split_settlement_id

  const deletedTxnIds = new Set()
  for (const family of [['transactions'], ['transactionsRecent']]) {
    const entries = queryClient.getQueriesData({ queryKey: family })
    for (const [key, rows] of entries) {
      if (key?.[2] && key[2] !== targetUserId) continue
      if (Array.isArray(rows)) {
        const toDelete = rows.filter(isBillPayment)
        for (const txn of toDelete) {
          if (!deletedTxnIds.has(txn.id)) {
            deletedTxnIds.add(txn.id)
            adjustAggregatesForTransaction(txn, targetUserId, -1)
            inFlightDeletedTxnIds.add(txn.id)
          }
        }
      }
    }
  }

  for (const family of [['transactions'], ['transactionsRecent']]) {
    const entries = queryClient.getQueriesData({ queryKey: family })
    for (const [key, rows] of entries) {
      if (key?.[2] && key[2] !== targetUserId) continue
      if (!Array.isArray(rows)) continue
      queryClient.setQueryData(key, rows
        .filter((row) => !deletedTxnIds.has(row?.id))
        .map((row) => (row?.linked_bill_id === billId ? { ...row, linked_bill_id: null } : row)))
    }
  }
  return deletedTxnIds
}

export async function deleteTransaction(id, cachedTxn = null, mutationUserId = null) {
  const userId = mutationUserId || getActiveWalletUserId()
  if (!userId) throw new Error('No active wallet selected.')

  const { error } = await supabase
    .from('transactions')
    .delete()
    .eq('id', id)
    .eq('user_id', userId)

  if (error) throw error

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.TXN_DELETE,
      entityType: 'transaction',
      entityId: id,
      metadata: {
        description: cachedTxn?.description,
        amount: cachedTxn?.amount,
        type: cachedTxn?.type,
        category: cachedTxn?.category,
      },
    }),
    'transactions delete audit'
  )

  return true;
}

function applyOptimisticSaveCache({ id, payload, existingTxn, optimisticId, nowIso, targetUserId }) {
  if (id) {
    const optimisticBase = existingTxn || {
      id,
      created_at: nowIso,
      date: payload?.date || todayStr(),
    }
    optimisticallyUpsertTransactionInCache({
      ...optimisticBase,
      ...payload,
      id,
      __optimistic: true,
    }, targetUserId)
    return
  }

  optimisticallyUpsertTransactionInCache({
    ...payload,
    id: optimisticId,
    created_at: nowIso,
    date: payload?.date || todayStr(),
    __optimistic: true,
  }, targetUserId)
}

function refreshTransactionCachesInBackground(invalidateFn, scope) {
  // Defer past the AnimatePresence exit-animation window (~150ms + buffer).
  // Firing refetches immediately can cause state updates on the exiting
  // page, which interferes with the entering page's render/animation
  // and produces a blank screen on tab switch.
  if (pendingBackgroundRefreshTimer) {
    clearTimeout(pendingBackgroundRefreshTimer)
  }
  pendingBackgroundRefreshTimer = setTimeout(() => {
    pendingBackgroundRefreshTimer = null
    runInBackground(
      (async () => {
        import('./useSplitwise.js').then(m => m.invalidateSplitwiseCache()).catch(() => {})
        await invalidateFn()
      })(),
      scope
    )
  }, 350)
}

export async function saveTransactionMutation({ id, clientId, payload, __testOverrides = null }) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error("You're offline. Connect to the internet and try again.")
  }

  const authUserId = getAuthUserId()
  const targetUserId = getActiveWalletUserId()

  if (targetUserId !== authUserId) {
    console.warn('[Kosha] saveTransactionMutation blocked: Shared wallets are view-only.')
    return null
  }

  return withOptimisticGuard(['transactions'], async (tempId) => {
    await Promise.all([
      queryClient.cancelQueries({ queryKey: ['transactions'] }),
      queryClient.cancelQueries({ queryKey: ['transactionsRecent'] }),
      queryClient.cancelQueries({ queryKey: ['todayExpenses'] }),
      queryClient.cancelQueries({ queryKey: ['month'] }),
      queryClient.cancelQueries({ queryKey: ['balance'] }),
      queryClient.cancelQueries({ queryKey: ['futureTransactionsSummary'] }),
    ])

    const snapshot = snapshotCacheFamilies([
      ['transactions'],
      ['transactionsRecent'],
      ['todayExpenses'],
      ['month'],
      ['balance'],
      ['futureTransactionsSummary'],
    ])

    suppress('transactions')

    const nowIso = new Date().toISOString()
    const optimisticId = id || clientId || tempId
    const existingTxn = id ? getTransactionFromCacheById(id) : null

    applyOptimisticSaveCache({ id, payload, existingTxn, optimisticId, nowIso, targetUserId })

    const updateFn = __testOverrides?.updateTransaction || updateTransaction
    const addFn = __testOverrides?.addTransaction || addTransaction
    const invalidateFn = __testOverrides?.invalidateCache || invalidateCache
    let serverCommitted = false

    try {
      const savedTxn = id
        ? await updateFn(id, payload, targetUserId)
        : await addFn(payload, targetUserId, optimisticId)
      serverCommitted = true

      await Promise.all([
        queryClient.cancelQueries({ queryKey: ['transactions'] }),
        queryClient.cancelQueries({ queryKey: ['transactionsRecent'] }),
      ])

      if (!id) {
        optimisticallyDeleteTransactionFromCache(optimisticId, targetUserId)
      }
      optimisticallyUpsertTransactionInCache(savedTxn, targetUserId)

      refreshTransactionCachesInBackground(invalidateFn, 'transactions post-mutation refresh')

      return savedTxn
    } catch (error) {
      return recoverOrRollbackOptimisticMutation({
        error,
        serverCommitted,
        snapshot,
        onRollback: () => optimisticAggregateRows.delete(optimisticId),
        invalidators: [invalidateFn],
        scope: 'transactions save',
      })
    }
  })
}

export async function removeTransactionMutation(id, __testOverrides = null) {
  const authUserId = getAuthUserId()
  const targetUserId = getActiveWalletUserId()

  if (targetUserId !== authUserId) {
    console.warn('[Kosha] removeTransactionMutation blocked: Shared wallets are view-only.')
    return false
  }

  return withOptimisticGuard(['transactions'], async () => {
    await Promise.all([
      queryClient.cancelQueries({ queryKey: ['transactions'] }),
      queryClient.cancelQueries({ queryKey: ['transactionsRecent'] }),
      queryClient.cancelQueries({ queryKey: ['todayExpenses'] }),
      queryClient.cancelQueries({ queryKey: ['month'] }),
      queryClient.cancelQueries({ queryKey: ['balance'] }),
      queryClient.cancelQueries({ queryKey: ['futureTransactionsSummary'] }),
    ])

    const cachedTxn = getTransactionFromCacheById(id)
    const snapshot = snapshotCacheFamilies([
      ['transactions'],
      ['transactionsRecent'],
      ['todayExpenses'],
      ['month'],
      ['balance'],
      ['futureTransactionsSummary'],
    ])

    suppress('transactions')
    optimisticallyDeleteTransactionFromCache(id, targetUserId)

    const deleteFn = __testOverrides?.deleteTransaction || deleteTransaction
    const invalidateFn = __testOverrides?.invalidateCache || invalidateCache
    let serverCommitted = false

    try {
      await deleteFn(id, cachedTxn, targetUserId)
      serverCommitted = true
      await Promise.all([
        queryClient.cancelQueries({ queryKey: ['transactions'] }),
        queryClient.cancelQueries({ queryKey: ['transactionsRecent'] }),
      ])

      optimisticallyDeleteTransactionFromCache(id, targetUserId)

      refreshTransactionCachesInBackground(invalidateFn, 'transactions post-delete refresh')

      return true
    } catch (error) {
      return recoverOrRollbackOptimisticMutation({
        error,
        serverCommitted,
        snapshot,
        onRollback: () => inFlightDeletedTxnIds.delete(id),
        invalidators: [invalidateFn],
        scope: 'transactions delete',
      })
    }
  })
}

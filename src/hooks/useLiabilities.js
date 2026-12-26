import { useQueries, useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase.js'
import { queryClient } from '../lib/queryClient.js'
import {
  runInBackground,
  refreshCachesInBackground,
  snapshotEntityAndTransactionCaches,
  recoverOrRollbackOptimisticMutation,
} from '../lib/queryCacheHelpers.js'
import { getAuthUserId } from '../lib/authStore.js';
import { getActiveWalletUserId, useActiveWallet } from '../lib/walletStore.js'
import { suppress, withOptimisticGuard } from '../lib/mutationGuard.js'
import { traceQuery } from '../lib/queryTrace.js'
import { FINANCIAL_EVENT_ACTIONS, logFinancialEvent } from '../lib/auditLog.js'
import {
  invalidateCache as invalidateTransactionCache,
  optimisticallyUpsertTransactionInCache,
  optimisticallyDeleteTransactionFromCache,
  optimisticallyDeleteTransactionsByBillId,
  inFlightDeletedTxnIds,
  balanceAsOfKey,
  ALL_TIME_BALANCE_DATE,
} from './useTransactions.js'
import { todayStr } from '../lib/utils.js'
import { hapticSuccess } from '../lib/haptics.js'

export const LIABILITY_INVALIDATION_KEYS = [['liabilities'], ['liabilitiesMonth'], ['transactions']]

export const LIABILITY_PENDING_QUERY_KEY = (targetUserId) => ['liabilities', 'pending', targetUserId]
export const LIABILITY_PAID_QUERY_KEY = (targetUserId) => ['liabilities', 'paid', targetUserId]
export const LIABILITY_MONTH_QUERY_KEY = (year, month, targetUserId) => ['liabilitiesMonth', year, month, targetUserId]
const LIABILITY_COLUMNS =
  'id, user_id, description, amount, due_date, is_recurring, recurrence, paid, linked_transaction_id, payment_mode, paid_at, payment_txn_created'
export const MONTH_LIABILITY_COLUMNS = 'id, description, amount, due_date, paid, is_recurring, recurrence, linked_transaction_id, payment_mode'

export async function invalidateLiabilityCache() {
  suppress('liabilities')
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: ['liabilities'], refetchType: 'active' }),
    queryClient.invalidateQueries({ queryKey: ['liabilitiesMonth'], refetchType: 'active' }),
  ])
}

export async function fetchLiabilitiesByPaid(paidValue, targetUserId, signal) {
  return traceQuery(`liabilities:${paidValue ? 'paid' : 'pending'}`, async () => {
    const { data: rows, error } = await supabase
      .from('liabilities')
      .select(LIABILITY_COLUMNS)
      .eq('user_id', targetUserId)
      .eq('paid', paidValue)
      .order('due_date', { ascending: true })
      .abortSignal(signal)

    if (error) throw error
    return rows || []
  })
}

export function useLiabilities({ includePaid = true, enabled = true } = {}) {
  const targetUserId = useActiveWallet()

  const [pendingQuery, paidQuery] = useQueries({
    queries: [
      {
        queryKey: LIABILITY_PENDING_QUERY_KEY(targetUserId),
        queryFn: ({ signal }) => fetchLiabilitiesByPaid(false, targetUserId, signal),
        enabled: enabled && !!targetUserId,
        refetchOnMount: true,
        placeholderData: (prev, query) => (query?.queryKey?.[2] === targetUserId) ? prev : undefined,
      },
      {
        queryKey: LIABILITY_PAID_QUERY_KEY(targetUserId),
        queryFn: ({ signal }) => fetchLiabilitiesByPaid(true, targetUserId, signal),
        enabled: enabled && includePaid && !!targetUserId,
        refetchOnMount: true,
        placeholderData: (prev, query) => (query?.queryKey?.[2] === targetUserId) ? prev : undefined,
      },
    ],
  })

  return {
    pending: pendingQuery.data || [],
    paid: paidQuery.data || [],
    loading: pendingQuery.isLoading || (includePaid && paidQuery.isLoading),
    pendingLoading: pendingQuery.isLoading,
    paidLoading: includePaid ? paidQuery.isLoading : false,
    error: pendingQuery.error || (includePaid && paidQuery.error) || null,
    // Set only when a list failed and there is nothing cached to show.
    loadError: (pendingQuery.data === undefined && pendingQuery.error)
      || (includePaid && paidQuery.data === undefined && paidQuery.error)
      || null,
    refetch: () => Promise.all([pendingQuery.refetch(), includePaid ? paidQuery.refetch() : null]),
  }
}

function monthDateRange(year, month) {
  const safeYear = Number(year)
  const safeMonth = Number(month)
  if (!Number.isFinite(safeYear) || !Number.isFinite(safeMonth)) {
    return { startDate: null, endDate: null }
  }

  const startDate = `${safeYear}-${String(safeMonth).padStart(2, '0')}-01`
  const endDate = `${safeYear}-${String(safeMonth).padStart(2, '0')}-${new Date(safeYear, safeMonth, 0).getDate()}`
  return { startDate, endDate }
}

export async function fetchLiabilitiesForMonth(year, month, targetUserId, signal) {
  const { startDate, endDate } = monthDateRange(year, month)
  if (!startDate || !endDate) return []
  return traceQuery('liabilities:month', async () => {
    let query = supabase
      .from('liabilities')
      .select(MONTH_LIABILITY_COLUMNS)
      .eq('user_id', targetUserId)
      .gte('due_date', startDate)
      .lte('due_date', endDate)
      .order('due_date', { ascending: true })
    if (signal) query = query.abortSignal(signal)
    const { data: rows, error } = await query
    if (error) throw error
    return rows || []
  })
}

export function useLiabilitiesByMonth(year, month, options = {}) {
  const { enabled = true } = options
  const { startDate, endDate } = monthDateRange(year, month)
  const targetUserId = useActiveWallet()

  const { data, isLoading, error } = useQuery({
    queryKey: LIABILITY_MONTH_QUERY_KEY(year, month, targetUserId),
    enabled: enabled && !!startDate && !!endDate && !!targetUserId,
    refetchOnMount: true,
    queryFn: ({ signal }) => fetchLiabilitiesForMonth(year, month, targetUserId, signal),
    placeholderData: (prev, query) => (query?.queryKey?.[3] === targetUserId) ? prev : undefined,
  })

  const rows = data || []
  return {
    rows,
    pending: rows.filter((row) => !row?.paid),
    paid: rows.filter((row) => !!row?.paid),
    loading: isLoading,
    error,
  }
}

export async function addLiability(payload, clientId = null) {
  const userId = getActiveWalletUserId()

  // 1. Strict Server Write
  let { data, error } = await supabase
    .from('liabilities')
    .insert([{ ...payload, user_id: userId, ...(clientId ? { id: clientId } : {}) }])
    .select(LIABILITY_COLUMNS)
    .single()

  if (error?.code === '23505' && clientId) {
    // Retry of an insert that already committed: return the existing row.
    ;({ data, error } = await supabase.from('liabilities')
      .select(LIABILITY_COLUMNS).eq('id', clientId).eq('user_id', userId).single())
  }
  if (error) throw error

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.BILL_ADD,
      entityType: 'liability',
      entityId: data.id,
      metadata: {
        description: data.description,
        amount: data.amount,
        due_date: data.due_date,
        is_recurring: data.is_recurring,
        recurrence: data.recurrence,
      },
    }),
    'liabilities add audit'
  )

  return data
}

export async function markPaid(liability, { transactionId = null, paidOn = null, amount = null, paymentMode = null } = {}) {
  const userId = getActiveWalletUserId()

  const { data: result, error: rpcError } = await supabase
    .rpc('mark_liability_paid', {
      p_liability_id: liability.id,
      p_user_id: userId,
      p_paid_on: paidOn || todayStr(),
      ...(transactionId ? { p_transaction_id: transactionId } : {}),
      ...(amount != null ? { p_amount: amount } : {}),
      ...(paymentMode ? { p_payment_mode: paymentMode } : {}),
    })

  if (rpcError) throw rpcError

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.BILL_MARK_PAID,
      entityType: 'liability',
      entityId: liability.id,
      metadata: {
        description: liability.description,
        amount: amount ?? liability.amount,
        rpc_result: result || null,
      },
    }),
    'liabilities markPaid audit'
  )
  return result;
}

export async function undoLiabilityPayment(liabilityId) {
  const { data, error } = await supabase.rpc('undo_liability_payment', {
    p_liability_id: liabilityId,
    p_user_id: getActiveWalletUserId(),
  })
  if (error) throw error
  return data
}

export async function updateLiability(id, updates) {
  const userId = getActiveWalletUserId()

  const { data, error } = await supabase
    .from('liabilities')
    .update(updates)
    .eq('id', id)
    .eq('user_id', userId)
    .eq('paid', false)
    .select(LIABILITY_COLUMNS)
    .single()

  if (error) {
    if (error.code === 'PGRST116') throw new Error('This bill is already paid, so it can no longer be edited.')
    throw error
  }

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.BILL_UPDATE,
      entityType: 'liability',
      entityId: id,
      metadata: updates,
    }),
    'liabilities update audit'
  )

  return data
}

export async function deleteLiability(id, _cachedBill = null) {
  // Migration 004: a single SECURITY DEFINER RPC now does
  //   (a) the owner check,
  //   (b) the liability DELETE (which cascades to its transactions via the
  //       existing transactions.linked_bill_id ON DELETE CASCADE FK), and
  //   (c) the audit-log write (via the trigger on `liabilities`).
  // The previous two-step client delete could leave the liability behind
  // if the second statement failed after the first succeeded; the RPC
  // either commits both or neither.
  const { data, error } = await supabase.rpc('delete_liability_with_txns', { 
    p_id: id
  })
  if (error) throw error
  return data === true
}

function sortLiabilitiesByDueDateAsc(rows) {
  return [...rows].sort((a, b) => String(a?.due_date || '').localeCompare(String(b?.due_date || '')))
}

function snapshotLiabilityCaches(targetUserId) {
  return snapshotEntityAndTransactionCaches({
    primaryKeys: [
      LIABILITY_PENDING_QUERY_KEY(targetUserId),
      LIABILITY_PAID_QUERY_KEY(targetUserId),
    ],
    targetUserId,
    balanceKey: balanceAsOfKey(ALL_TIME_BALANCE_DATE, targetUserId),
  })
}

export function optimisticallyInsertPendingLiability(liability, targetUserId) {
  if (!liability?.id || !targetUserId) return
  const prev = queryClient.getQueryData(LIABILITY_PENDING_QUERY_KEY(targetUserId))
  const base = Array.isArray(prev) ? prev : []
  const deduped = base.filter((row) => row?.id !== liability.id)
  queryClient.setQueryData(
    LIABILITY_PENDING_QUERY_KEY(targetUserId),
    sortLiabilitiesByDueDateAsc([...deduped, { ...liability, paid: false }])
  )
}

export function optimisticallyMarkLiabilityPaid(liability, targetUserId, { optimistic = true } = {}) {
  if (!liability?.id || !targetUserId) return
  const pendingData = queryClient.getQueryData(LIABILITY_PENDING_QUERY_KEY(targetUserId))
  if (Array.isArray(pendingData)) {
    queryClient.setQueryData(
      LIABILITY_PENDING_QUERY_KEY(targetUserId),
      pendingData.filter((row) => row?.id !== liability.id)
    )
  }

  const paidAt = liability.paid_at || todayStr()
  const paidRow = optimistic
    ? { ...liability, paid: true, paid_at: paidAt, __optimistic: true }
    : { ...liability, paid: true, paid_at: paidAt }
  const paidData = queryClient.getQueryData(LIABILITY_PAID_QUERY_KEY(targetUserId))
  if (Array.isArray(paidData)) {
    const deduped = paidData.filter((row) => row?.id !== liability.id)
    queryClient.setQueryData(
      LIABILITY_PAID_QUERY_KEY(targetUserId),
      sortLiabilitiesByDueDateAsc([...deduped, paidRow])
    )
  } else {
    queryClient.setQueryData(LIABILITY_PAID_QUERY_KEY(targetUserId), [paidRow])
  }
}

function getLiabilityFromCacheById(id, targetUserId) {
  if (!id || !targetUserId) return null
  const pendingData = queryClient.getQueryData(LIABILITY_PENDING_QUERY_KEY(targetUserId))
  if (Array.isArray(pendingData)) {
    const found = pendingData.find((row) => row?.id === id)
    if (found) return found
  }
  const paidData = queryClient.getQueryData(LIABILITY_PAID_QUERY_KEY(targetUserId))
  if (Array.isArray(paidData)) {
    const found = paidData.find((row) => row?.id === id)
    if (found) return found
  }
  return null
}

export function optimisticallyDeleteLiabilityFromCache(id, targetUserId) {
  if (!id || !targetUserId) return
  const pendingData = queryClient.getQueryData(LIABILITY_PENDING_QUERY_KEY(targetUserId))
  if (Array.isArray(pendingData)) {
    queryClient.setQueryData(
      LIABILITY_PENDING_QUERY_KEY(targetUserId),
      pendingData.filter((row) => row?.id !== id)
    )
  }

  const paidData = queryClient.getQueryData(LIABILITY_PAID_QUERY_KEY(targetUserId))
  if (Array.isArray(paidData)) {
    queryClient.setQueryData(
      LIABILITY_PAID_QUERY_KEY(targetUserId),
      paidData.filter((row) => row?.id !== id)
    )
  }
}

function refreshLiabilityAndTransactionCachesInBackground({ invalidateLiabilityFn, invalidateTransactionFn, scope }) {
  refreshCachesInBackground([invalidateLiabilityFn, invalidateTransactionFn], scope)
}

export async function addLiabilityMutation(payload, __testOverrides = null) {
  return withOptimisticGuard(['liabilities'], async (tempId) => {
    const authUserId = getAuthUserId()
    const targetUserId = getActiveWalletUserId()

    // Guard: Shared wallets are VIEW-ONLY. Prevent any mutation attempt.
    if (targetUserId !== authUserId) {
      console.warn('[Kosha] Mutation blocked: Shared wallets are view-only.')
      return false
    }

    const snapshot = snapshotLiabilityCaches(targetUserId)
    suppress('liabilities')
    // The caller's draft ID, when given, makes a retried tap reuse the same row.
    const { id: draftId, ...fields } = payload || {}
    const optimisticId = draftId || tempId
    const nowIso = new Date().toISOString()

    optimisticallyInsertPendingLiability({
      ...fields,
      id: optimisticId,
      paid: false,
      created_at: nowIso,
      __optimistic: true,
    }, targetUserId)

    const addFn = __testOverrides?.addLiability || addLiability
    const invalidateLiabilityFn = __testOverrides?.invalidateLiabilityCache || invalidateLiabilityCache

    let serverCommitted = false
    try {
      const created = await addFn(fields, optimisticId)
      serverCommitted = true
      // Lock already handled by withOptimisticGuard, no need for cancelQueries here

      optimisticallyDeleteLiabilityFromCache(optimisticId, targetUserId)
      optimisticallyInsertPendingLiability(created, targetUserId)

      hapticSuccess()

      refreshLiabilityAndTransactionCachesInBackground({
        invalidateLiabilityFn,
        invalidateTransactionFn: invalidateTransactionCache,
        scope: 'liabilities post-add refresh',
      })
      return created
    } catch (error) {
      return recoverOrRollbackOptimisticMutation({
        error,
        serverCommitted,
        snapshot,
        invalidators: [invalidateLiabilityFn, invalidateTransactionCache],
        scope: 'liabilities add',
      })
    }
  })
}

// The ledger entry the bill created when it was paid, which goes when the
// bill is deleted. A linked existing expense (payment_txn_created false) stays.
export function billPaymentTransactionId(bill) {
  if (!bill?.linked_transaction_id || bill.payment_txn_created === false) return null
  return bill.linked_transaction_id
}

export const LIABILITY_TO_TXN_MODE = { card: 'credit_card', bank: 'net_banking', upi: 'upi', cash: 'cash' }

// Accepts the bill itself, or `{ liability, paidOn, amount, paymentMode }` when
// the payment differs from the bill. The bill's own amount stays for next time.
export async function markLiabilityPaidMutation(input, __testOverrides = null) {
  const { liability, paidOn = null, amount = null, paymentMode = null } = input?.liability ? input : { liability: input }
  return withOptimisticGuard(['liabilities'], async (tempId) => {
    const authUserId = getAuthUserId()
    const targetUserId = getActiveWalletUserId()

    // Guard: Shared wallets are VIEW-ONLY. Prevent any mutation attempt.
    if (targetUserId !== authUserId) {
      console.warn('[Kosha] Mutation blocked: Shared wallets are view-only.')
      return false
    }

    await queryClient.cancelQueries({ queryKey: ['transactions'] })
    await queryClient.cancelQueries({ queryKey: ['transactionsRecent'] })

    const snapshot = snapshotLiabilityCaches(targetUserId)
    const markPaidFn = __testOverrides?.markPaid || markPaid
    const invalidateLiabilityFn = __testOverrides?.invalidateLiabilityCache || invalidateLiabilityCache
    const invalidateTransactionFn = __testOverrides?.invalidateTransactionCache || invalidateTransactionCache
    let serverCommitted = false

    try {
      const result = await markPaidFn(liability, { paidOn, amount, paymentMode })
      serverCommitted = true
      suppress('liabilities')
      suppress('transactions')
      await queryClient.cancelQueries({ queryKey: ['transactions'] })
      await queryClient.cancelQueries({ queryKey: ['transactionsRecent'] })

      const rpcRow = Array.isArray(result) ? result[0] : result
      const txnId = rpcRow?.transaction_id || tempId

      optimisticallyMarkLiabilityPaid(
        {
          ...(paidOn ? { ...liability, paid_at: paidOn } : liability),
          linked_transaction_id: txnId,
          payment_txn_created: true,
        },
        targetUserId,
        { optimistic: false }
      )

      optimisticallyUpsertTransactionInCache({
        id: txnId,
        date: paidOn || todayStr(),
        created_at: new Date().toISOString(),
        type: 'expense',
        amount: Number(amount ?? liability.amount ?? 0),
        description: liability.description || 'Bill Payment',
        category: liability.category || 'bills',
        payment_mode: paymentMode || LIABILITY_TO_TXN_MODE[liability.payment_mode] || 'other',
        linked_bill_id: liability.id,
        notes: `Paid bill: ${liability.description}`,
        investment_vehicle: null,
        is_repayment: false,
        is_recurring: false,
        recurrence: null,
        next_run_date: null,
        source_transaction_id: null,
        is_auto_generated: false,
      }, targetUserId)

      hapticSuccess()

      refreshLiabilityAndTransactionCachesInBackground({
        invalidateLiabilityFn,
        invalidateTransactionFn,
        scope: 'liabilities post-mark-paid refresh',
      })

      return result
    } catch (error) {
      return recoverOrRollbackOptimisticMutation({
        error,
        serverCommitted,
        snapshot,
        invalidators: [invalidateLiabilityFn, invalidateTransactionFn],
        scope: 'markLiabilityPaid',
      })
    }
  })
}

export async function linkTransactionToBillMutation({ bill, transactionId, paidOn }) {
  const authUserId = getAuthUserId()
  const targetUserId = getActiveWalletUserId()
  if (targetUserId !== authUserId) {
    console.warn('[Kosha] Mutation blocked: Shared wallets are view-only.')
    return null
  }
  if (!bill?.id || !transactionId) throw new Error('Bill and transaction are required.')

  return withOptimisticGuard(['liabilities'], async () => {
    const result = await markPaid(bill, { transactionId, paidOn })
    suppress('liabilities')
    suppress('transactions')
    optimisticallyMarkLiabilityPaid(
      {
        ...bill,
        paid_at: paidOn || null,
        linked_transaction_id: transactionId,
        payment_txn_created: false,
      },
      targetUserId,
      { optimistic: false }
    )
    refreshLiabilityAndTransactionCachesInBackground({
      invalidateLiabilityFn: invalidateLiabilityCache,
      invalidateTransactionFn: invalidateTransactionCache,
      scope: 'liabilities post-link refresh',
    })
    return result
  })
}

// Moves a paid bill back to pending. The server removes the payment entry it
// created (an expense you linked yourself is kept) and the next bill it added.
export async function undoLiabilityPaymentMutation(liabilityId) {
  const authUserId = getAuthUserId()
  const targetUserId = getActiveWalletUserId()
  if (targetUserId !== authUserId) {
    console.warn('[Kosha] Mutation blocked: Shared wallets are view-only.')
    return null
  }
  if (!liabilityId) throw new Error('Bill is required.')

  return withOptimisticGuard(['liabilities'], async () => {
    const result = await undoLiabilityPayment(liabilityId)
    suppress('liabilities')
    suppress('transactions')

    if (result?.transaction_deleted && result?.transaction_id) {
      optimisticallyDeleteTransactionFromCache(result.transaction_id, targetUserId)
    }
    const cached = getLiabilityFromCacheById(liabilityId, targetUserId)
    if (cached && !result?.already_unpaid) {
      optimisticallyDeleteLiabilityFromCache(liabilityId, targetUserId)
      optimisticallyInsertPendingLiability({ ...cached, paid_at: null, linked_transaction_id: null }, targetUserId)
    }

    refreshLiabilityAndTransactionCachesInBackground({
      invalidateLiabilityFn: invalidateLiabilityCache,
      invalidateTransactionFn: invalidateTransactionCache,
      scope: 'liabilities post-undo refresh',
    })
    return result
  })
}

export async function updateLiabilityMutation(id, updates) {
  const authUserId = getAuthUserId()
  const targetUserId = getActiveWalletUserId()

  // Guard: Shared wallets are VIEW-ONLY. Prevent any mutation attempt.
  if (targetUserId !== authUserId) {
    console.warn('[Kosha] Mutation blocked: Shared wallets are view-only.')
    return null
  }

  return withOptimisticGuard(['liabilities'], async () => {
    const snapshot = snapshotLiabilityCaches(targetUserId)
    suppress('liabilities')
    const pendingData = queryClient.getQueryData(LIABILITY_PENDING_QUERY_KEY(targetUserId))
    if (Array.isArray(pendingData)) {
      queryClient.setQueryData(
        LIABILITY_PENDING_QUERY_KEY(targetUserId),
        sortLiabilitiesByDueDateAsc(pendingData.map(row => row?.id === id ? { ...row, ...updates } : row))
      )
    }

    let serverCommitted = false
    try {
      const updated = await updateLiability(id, updates)
      serverCommitted = true
      await queryClient.cancelQueries({ queryKey: ['liabilities'] })

      // Replace optimistic row with server row
      const latestPending = queryClient.getQueryData(LIABILITY_PENDING_QUERY_KEY(targetUserId))
      if (Array.isArray(latestPending)) {
        queryClient.setQueryData(
          LIABILITY_PENDING_QUERY_KEY(targetUserId),
          sortLiabilitiesByDueDateAsc(latestPending.map(row => row?.id === id ? updated : row))
        )
      }

      refreshLiabilityAndTransactionCachesInBackground({
        invalidateLiabilityFn: invalidateLiabilityCache,
        invalidateTransactionFn: invalidateTransactionCache,
        scope: 'liabilities post-update refresh',
      })
      return updated
    } catch (error) {
      return recoverOrRollbackOptimisticMutation({
        error,
        serverCommitted,
        snapshot,
        invalidators: [invalidateLiabilityCache, invalidateTransactionCache],
        scope: 'liabilities update',
      })
    }
  })
}

export function stageBillDeleteInCache(bill, walletUserId) {
  if (!bill?.id || !walletUserId) return new Set()
  optimisticallyDeleteLiabilityFromCache(bill.id, walletUserId)
  return optimisticallyDeleteTransactionsByBillId(bill.id, walletUserId, billPaymentTransactionId(bill)) || new Set()
}

export function restoreBillDeleteInCache(bill, walletUserId, txnIds = []) {
  if (!bill) return
  if (bill.paid) optimisticallyMarkLiabilityPaid(bill, walletUserId, { optimistic: false })
  else optimisticallyInsertPendingLiability(bill, walletUserId)
  for (const txnId of txnIds) inFlightDeletedTxnIds.delete(txnId)
  void invalidateTransactionCache()
}

export async function deleteLiabilityMutation(id, __testOverrides = null) {
  return withOptimisticGuard(['liabilities'], async () => {
    const authUserId = getAuthUserId()
    const targetUserId = getActiveWalletUserId()

    // Guard: Shared wallets are VIEW-ONLY. Prevent any mutation attempt.
    if (targetUserId !== authUserId) {
      console.warn('[Kosha] Mutation blocked: Shared wallets are view-only.')
      return false
    }

    await queryClient.cancelQueries({ queryKey: ['transactions'] })
    await queryClient.cancelQueries({ queryKey: ['transactionsRecent'] })

    const cachedBill = getLiabilityFromCacheById(id, targetUserId)
    const paymentTxnId = billPaymentTransactionId(cachedBill)
    const snapshot = snapshotLiabilityCaches(targetUserId)
    suppress('liabilities')
    suppress('transactions')
    optimisticallyDeleteLiabilityFromCache(id, targetUserId)
    const deletedTxnIds = optimisticallyDeleteTransactionsByBillId(id, targetUserId, paymentTxnId)

    const deleteFn = __testOverrides?.deleteLiability || deleteLiability
    const invalidateLiabilityFn = __testOverrides?.invalidateLiabilityCache || invalidateLiabilityCache
    let serverCommitted = false

    try {
      await deleteFn(id, cachedBill)
      serverCommitted = true
      await queryClient.cancelQueries({ queryKey: ['transactions'] })
      await queryClient.cancelQueries({ queryKey: ['transactionsRecent'] })

      optimisticallyDeleteLiabilityFromCache(id, targetUserId)
      optimisticallyDeleteTransactionsByBillId(id, targetUserId, paymentTxnId)

      hapticSuccess()

      refreshLiabilityAndTransactionCachesInBackground({
        invalidateLiabilityFn,
        invalidateTransactionFn: invalidateTransactionCache,
        scope: 'liabilities post-delete refresh',
      })
      return true
    } catch (error) {
      return recoverOrRollbackOptimisticMutation({
        error,
        serverCommitted,
        snapshot,
        onRollback: () => {
          if (deletedTxnIds) {
            for (const txnId of deletedTxnIds) inFlightDeletedTxnIds.delete(txnId)
          }
        },
        invalidators: [invalidateLiabilityFn, invalidateTransactionCache],
        scope: 'liabilities delete',
      })
    }
  })
}

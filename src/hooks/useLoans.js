import { useQueries } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { queryClient } from '../lib/queryClient'
import {
  runInBackground,
  refreshCachesInBackground,
  snapshotEntityAndTransactionCaches,
  recoverOrRollbackOptimisticMutation,
} from '../lib/queryCacheHelpers'
import { getAuthUserId } from '../lib/authStore';
import { getActiveWalletUserId, useActiveWallet } from '../lib/walletStore'
import { suppress, withOptimisticGuard } from '../lib/mutationGuard'
import { fromRupees, toRupees } from '../lib/paise'
import { traceQuery } from '../lib/queryTrace'
import { FINANCIAL_EVENT_ACTIONS, logFinancialEvent } from '../lib/auditLog'
import {
  invalidateCache as invalidateTransactionCache,
  optimisticallyUpsertTransactionInCache,
  optimisticallyDeleteTransactionFromCache,
  optimisticallyDeleteTransactionsByLoanId,
  inFlightDeletedTxnIds,
  balanceAsOfKey,
  ALL_TIME_BALANCE_DATE,
} from './useTransactions'
import { todayStr } from '../lib/utils'
import { hapticSuccess } from '../lib/haptics'

export const LOAN_INVALIDATION_KEYS = [['loans']]

export const LOAN_ACTIVE_GIVEN_KEY = (targetUserId) => ['loans', 'active', 'given', targetUserId]
export const LOAN_ACTIVE_TAKEN_KEY = (targetUserId) => ['loans', 'active', 'taken', targetUserId]
export const LOAN_SETTLED_KEY = (targetUserId) => ['loans', 'settled', targetUserId]
const LOAN_COLUMNS =
  'id, direction, counterparty, amount, amount_settled, interest_rate, loan_date, due_date, note, settled, created_at'

async function invalidateLoanCache() {
  suppress('loans')
  await queryClient.invalidateQueries({ queryKey: ['loans'], refetchType: 'active' })
}

export async function fetchLoans(direction, settledValue, targetUserId, signal) {
  const label = settledValue ? 'settled' : `active:${direction}`
  return traceQuery(`loans:${label}`, async () => {
    let query = supabase
      .from('loans')
      .select(LOAN_COLUMNS)
      .eq('user_id', targetUserId)
      .eq('settled', settledValue)

    if (!settledValue && direction) {
      query = query.eq('direction', direction)
    }

    query = query.order('created_at', { ascending: false }).abortSignal(signal)

    const { data: rows, error } = await query
    if (error) throw error
    return rows || []
  })
}

export function useLoans({ enabled = true } = {}) {
  const targetUserId = useActiveWallet()

  const [givenQuery, takenQuery, settledQuery] = useQueries({
    queries: [
      {
        queryKey: LOAN_ACTIVE_GIVEN_KEY(targetUserId),
        queryFn: ({ signal }) => fetchLoans('given', false, targetUserId, signal),
        enabled: enabled && !!targetUserId,
        refetchOnMount: true,
        placeholderData: (prev, query) =>
          query?.queryKey?.[3] === targetUserId ? prev : undefined,
      },
      {
        queryKey: LOAN_ACTIVE_TAKEN_KEY(targetUserId),
        queryFn: ({ signal }) => fetchLoans('taken', false, targetUserId, signal),
        enabled: enabled && !!targetUserId,
        refetchOnMount: true,
        placeholderData: (prev, query) =>
          query?.queryKey?.[3] === targetUserId ? prev : undefined,
      },
      {
        queryKey: LOAN_SETTLED_KEY(targetUserId),
        queryFn: ({ signal }) => fetchLoans(null, true, targetUserId, signal),
        enabled: enabled && !!targetUserId,
        refetchOnMount: true,
        placeholderData: (prev, query) =>
          query?.queryKey?.[2] === targetUserId ? prev : undefined,
      },
    ],
  })

  return {
    given: givenQuery.data || [],
    taken: takenQuery.data || [],
    settled: settledQuery.data || [],
    loading: givenQuery.isLoading || takenQuery.isLoading,
    settledLoading: settledQuery.isLoading,
    error: givenQuery.error || takenQuery.error || settledQuery.error || null,
    // Set only when a list failed and there is nothing cached to show.
    loadError: [givenQuery, takenQuery, settledQuery]
      .find((q) => q.data === undefined && q.error)?.error || null,
    refetch: () => Promise.all([givenQuery.refetch(), takenQuery.refetch(), settledQuery.refetch()]),
  }
}

// ── CRUD helpers ──────────────────────────────────────────────────────────

async function addLoan(payload) {
  const userId = getActiveWalletUserId()

  const counterparty = String(payload.counterparty || '').trim()
  if (!counterparty) throw new Error('Counterparty name is required')

  if (!payload.id) console.warn('[Kosha] addLoan called without an idempotency id')
  const id = payload.id ?? crypto.randomUUID()

  // Use the atomic RPC so the disbursement transaction is created in the same
  // DB transaction as the loan row, guaranteeing referential consistency.
  const { data: result, error } = await supabase.rpc('create_loan', {
    p_id: id,
    p_user_id: userId,
    p_direction: payload.direction,
    p_counterparty: counterparty,
    p_amount: payload.amount,
    p_interest_rate: payload.interest_rate ?? 0,
    p_loan_date: payload.loan_date || null,
    p_due_date: payload.due_date || null,
    p_note: payload.note || null,
  })

  if (error) throw error

  // Shape the RPC response into the same LOAN_COLUMNS shape the rest of the
  // app expects (the RPC returns a json object, not a row).
  const data = {
    id: result.loan_id,
    direction: result.direction,
    counterparty: result.counterparty,
    amount: result.amount,
    amount_settled: result.amount_settled,
    interest_rate: result.interest_rate,
    loan_date: result.loan_date,
    due_date: result.due_date,
    note: result.note,
    settled: result.settled,
    created_at: result.created_at,
    // Stash the disbursement transaction id for the optimistic cache update.
    _disbursement_txn_id: result.transaction_id,
  }

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.LOAN_ADD,
      entityType: 'loan',
      entityId: data.id,
      metadata: {
        direction: data.direction,
        counterparty: data.counterparty,
        amount: data.amount,
        interest_rate: data.interest_rate,
        loan_date: data.loan_date,
        due_date: data.due_date,
        transaction_id: data._disbursement_txn_id,
      },
    }),
    'loan add audit'
  )

  return data
}

async function recordPayment(loanId, amount, id, paidOn = null, paymentMode = null) {
  const userId = getActiveWalletUserId()
  if (!id) console.warn('[Kosha] recordPayment called without an idempotency id')
  const rpcId = id ?? crypto.randomUUID()
  const { data: result, error } = await supabase.rpc('record_loan_payment', {
    p_id: rpcId,
    p_loan_id: loanId,
    p_user_id: userId,
    p_amount: amount,
    p_paid_on: paidOn || todayStr(),
    ...(paymentMode ? { p_payment_mode: paymentMode } : {}),
  })

  if (error) throw error

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.LOAN_PAYMENT,
      entityType: 'loan',
      entityId: loanId,
      metadata: { payment_amount: amount, rpc_result: result || null },
    }),
    'loan payment audit'
  )

  return result
}

async function updateLoan(id, updates) {
  const userId = getActiveWalletUserId()
  const { data: result, error } = await supabase.rpc('update_loan', {
    p_loan_id: id,
    p_user_id: userId,
    p_direction: updates.direction,
    p_counterparty: updates.counterparty,
    p_amount: updates.amount,
    p_interest_rate: updates.interest_rate ?? 0,
    p_loan_date: updates.loan_date || null,
    p_due_date: updates.due_date || null,
    p_note: updates.note || null,
  })

  if (error) throw error
  const data = Array.isArray(result) ? result[0] : result

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.LOAN_UPDATE,
      entityType: 'loan',
      entityId: id,
      metadata: updates,
    }),
    'loan update audit'
  )

  return data
}

async function deleteLoan(id, _cachedLoan = null) {
  // Migration 004: single SECURITY DEFINER RPC handles
  //   (a) the owner check (server-side, can't be bypassed by a malicious
  //       client calling the table directly),
  //   (b) the loan DELETE (cascades to transactions via the existing
  //       transactions.linked_loan_id ON DELETE CASCADE FK),
  //   (c) the audit-log write (via the trigger on `loans`).
  const { data, error } = await supabase.rpc('delete_loan_with_txns', {
    p_id: id
  })
  if (error) throw error
  return data === true
}

// ── Cache helpers ─────────────────────────────────────────────────────────

function snapshotLoanCaches(targetUserId) {
  return snapshotEntityAndTransactionCaches({
    primaryKeys: [
      LOAN_ACTIVE_GIVEN_KEY(targetUserId),
      LOAN_ACTIVE_TAKEN_KEY(targetUserId),
      LOAN_SETTLED_KEY(targetUserId),
    ],
    targetUserId,
    balanceKey: balanceAsOfKey(ALL_TIME_BALANCE_DATE, targetUserId),
  })
}

export function optimisticallyInsertLoan(loan, targetUserId) {
  if (!loan?.id || !targetUserId) return
  if (loan.settled) {
    // Undoing the delete of a settled loan puts it back in the settled list,
    // if that list is loaded; otherwise the next fetch brings it back.
    const settledKey = LOAN_SETTLED_KEY(targetUserId)
    const settledPrev = queryClient.getQueryData(settledKey)
    if (Array.isArray(settledPrev)) {
      queryClient.setQueryData(settledKey, [loan, ...settledPrev.filter((row) => row?.id !== loan.id)])
    }
    return
  }
  const key = loan.direction === 'given' ? LOAN_ACTIVE_GIVEN_KEY(targetUserId) : LOAN_ACTIVE_TAKEN_KEY(targetUserId)
  const prev = queryClient.getQueryData(key)
  const base = Array.isArray(prev) ? prev : []
  const deduped = base.filter((row) => row?.id !== loan.id)
  queryClient.setQueryData(key, [{ ...loan, settled: false }, ...deduped])
}

export function optimisticallyDeleteLoan(id, targetUserId) {
  if (!id || !targetUserId) return
  for (const key of [LOAN_ACTIVE_GIVEN_KEY(targetUserId), LOAN_ACTIVE_TAKEN_KEY(targetUserId), LOAN_SETTLED_KEY(targetUserId)]) {
    const data = queryClient.getQueryData(key)
    if (Array.isArray(data)) {
      queryClient.setQueryData(key, data.filter((row) => row?.id !== id))
    }
  }
}

function getLoanFromCacheById(id, targetUserId) {
  if (!id || !targetUserId) return null
  for (const key of [LOAN_ACTIVE_GIVEN_KEY(targetUserId), LOAN_ACTIVE_TAKEN_KEY(targetUserId), LOAN_SETTLED_KEY(targetUserId)]) {
    const data = queryClient.getQueryData(key)
    if (Array.isArray(data)) {
      const found = data.find((row) => row?.id === id)
      if (found) return found
    }
  }
  return null
}

function refreshLoanAndTransactionCachesInBackground({ invalidateLoanFn, invalidateTransactionFn, scope }) {
  refreshCachesInBackground([invalidateLoanFn, invalidateTransactionFn], scope)
}

// ── Mutation wrappers with optimistic updates ─────────────────────────────

export async function addLoanMutation(payload) {
  const authUserId = getAuthUserId()
  const targetUserId = getActiveWalletUserId()

  // Guard: Shared wallets are VIEW-ONLY. Prevent any mutation attempt.
  if (targetUserId !== authUserId) {
    console.warn('[Kosha] addLoanMutation blocked: Shared wallets are view-only.')
    return null
  }

  return withOptimisticGuard(['loans'], async (tempId) => {
    await queryClient.cancelQueries({ queryKey: ['transactions'] })
    await queryClient.cancelQueries({ queryKey: ['transactionsRecent'] })

    const snapshot = snapshotLoanCaches(targetUserId)
    suppress('loans')
    suppress('transactions')
    const optimisticId = payload?.id ?? tempId
    const optimisticTxnId = crypto.randomUUID()
    const nowIso = new Date().toISOString()
    const today = todayStr()

    // ── Optimistic: loan card appears immediately ────────────────────────────
    optimisticallyInsertLoan({
      ...payload,
      id: optimisticId,
      amount_settled: 0,
      settled: false,
      created_at: nowIso,
      __optimistic: true,
    }, targetUserId)

    // ── Optimistic: disbursement transaction appears immediately ─────────────
    optimisticallyUpsertTransactionInCache({
      id: optimisticTxnId,
      date: payload.loan_date || today,
      created_at: nowIso,
      type: payload.direction === 'given' ? 'expense' : 'income',
      linked_loan_id: optimisticId,
      amount: payload.amount,
      description: payload.direction === 'given'
        ? `Loan given to ${payload.counterparty}`
        : `Loan taken from ${payload.counterparty}`,
      category: 'loans',
      investment_vehicle: null,
      is_repayment: false,
      payment_mode: 'other',
      notes: payload.note || null,
      is_recurring: false,
      recurrence: null,
      next_run_date: null,
      source_transaction_id: null,
      is_auto_generated: false,
      __optimistic: true,
    }, targetUserId)

    let serverCommitted = false
    try {
      // create_loan RPC atomically creates the loan + disbursement transaction
      const created = await addLoan({ ...payload, id: optimisticId })
      serverCommitted = true
      await queryClient.cancelQueries({ queryKey: ['loans'] })
      await queryClient.cancelQueries({ queryKey: ['transactions'] })
      await queryClient.cancelQueries({ queryKey: ['transactionsRecent'] })

      // Replace optimistic loan with real row
      optimisticallyDeleteLoan(optimisticId, targetUserId)
      optimisticallyInsertLoan(created, targetUserId)

      // Clean up the optimistic disbursement txn so there is no ghost entry.
      optimisticallyDeleteTransactionFromCache(optimisticTxnId, targetUserId)
      optimisticallyDeleteTransactionsByLoanId(optimisticId, targetUserId)

      // Insert real transaction if one was returned
      const realTxnId = created._disbursement_txn_id
      if (realTxnId) {
        optimisticallyUpsertTransactionInCache({
          id: realTxnId,
          date: payload.loan_date || today,
          created_at: nowIso,
          type: payload.direction === 'given' ? 'expense' : 'income',
          linked_loan_id: created.id,
          amount: payload.amount,
          description: payload.direction === 'given'
            ? `Loan given to ${payload.counterparty}`
            : `Loan taken from ${payload.counterparty}`,
          category: 'loans',
          investment_vehicle: null,
          is_repayment: false,
          payment_mode: 'other',
          notes: payload.note || null,
          is_recurring: false,
          recurrence: null,
          next_run_date: null,
          source_transaction_id: null,
          is_auto_generated: false,
        }, targetUserId)
      }

      refreshLoanAndTransactionCachesInBackground({
        invalidateLoanFn: invalidateLoanCache,
        invalidateTransactionFn: invalidateTransactionCache,
        scope: 'loans post-add refresh',
      })
      return created
    } catch (error) {
      return recoverOrRollbackOptimisticMutation({
        error,
        serverCommitted,
        snapshot,
        invalidators: [invalidateLoanCache, invalidateTransactionCache],
        scope: 'loans add',
      })
    }
  })
}

export async function recordLoanPaymentMutation({ loan, paymentAmount, id, paidOn = null, paymentMode = null }) {
  const authUserId = getAuthUserId()
  const targetUserId = getActiveWalletUserId()

  // Guard: Shared wallets are VIEW-ONLY. Prevent any mutation attempt.
  if (targetUserId !== authUserId) {
    console.warn('[Kosha] Loan payment blocked: Shared wallets are view-only.')
    return null
  }

  return withOptimisticGuard(['loans'], async (tempId) => {
    await queryClient.cancelQueries({ queryKey: ['transactions'] })
    await queryClient.cancelQueries({ queryKey: ['transactionsRecent'] })

    const snapshot = snapshotLoanCaches(targetUserId)
    suppress('loans')
    suppress('transactions')
    const key = loan.direction === 'given' ? LOAN_ACTIVE_GIVEN_KEY(targetUserId) : LOAN_ACTIVE_TAKEN_KEY(targetUserId)
    const prev = queryClient.getQueryData(key)
    if (Array.isArray(prev)) {
      queryClient.setQueryData(key, prev.map((row) =>
        row?.id === loan.id
          ? {
              ...row,
              amount_settled: toRupees(fromRupees(row.amount_settled) + fromRupees(paymentAmount)),
              __optimistic: true,
            }
          : row
      ))
    }

    let serverCommitted = false
    try {
      const result = await recordPayment(loan.id, paymentAmount, id, paidOn, paymentMode)
      serverCommitted = true
      suppress('loans')
      suppress('transactions')
      await queryClient.cancelQueries({ queryKey: ['loans'] })
      await queryClient.cancelQueries({ queryKey: ['transactions'] })
      await queryClient.cancelQueries({ queryKey: ['transactionsRecent'] })

      const rpcRow = Array.isArray(result) ? result[0] : result
      const fullSettled = rpcRow?.fully_settled

      // If fully settled, move from active to settled cache
      if (fullSettled) {
        const activeData = queryClient.getQueryData(key)
        if (Array.isArray(activeData)) {
          queryClient.setQueryData(key, activeData.filter((row) => row?.id !== loan.id))
        }
        const settledData = queryClient.getQueryData(LOAN_SETTLED_KEY(targetUserId))
        if (Array.isArray(settledData)) {
          queryClient.setQueryData(LOAN_SETTLED_KEY(targetUserId), [
            { ...loan, amount_settled: loan.amount, settled: true },
            ...settledData.filter((row) => row?.id !== loan.id),
          ])
        }
      } else {
        // Update the settled amount with server value
        const activeData = queryClient.getQueryData(key)
        if (Array.isArray(activeData)) {
          queryClient.setQueryData(key, activeData.map((row) =>
            row?.id === loan.id
              ? { ...row, amount_settled: rpcRow?.new_amount_settled ?? row.amount_settled, __optimistic: false }
              : row
          ))
        }
      }

      // Optimistically inject the created transaction
      const txnId = rpcRow?.transaction_id || tempId
      optimisticallyUpsertTransactionInCache({
        id: txnId,
        date: paidOn || todayStr(),
        created_at: new Date().toISOString(),
        type: loan.direction === 'given' ? 'income' : 'expense',
        linked_loan_id: loan.id,
        amount: paymentAmount,
        description: `Loan payment: ${loan.counterparty}`,
        category: 'loans',
        investment_vehicle: null,
        is_repayment: true,
        payment_mode: paymentMode || 'other',
        notes: null,
        is_recurring: false,
        recurrence: null,
        next_run_date: null,
        source_transaction_id: null,
        is_auto_generated: false,
      }, targetUserId)

      hapticSuccess()

      refreshLoanAndTransactionCachesInBackground({
        invalidateLoanFn: invalidateLoanCache,
        invalidateTransactionFn: invalidateTransactionCache,
        scope: 'loans post-payment refresh',
      })

      return result
    } catch (error) {
      return recoverOrRollbackOptimisticMutation({
        error,
        serverCommitted,
        snapshot,
        invalidators: [invalidateLoanCache, invalidateTransactionCache],
        scope: 'loans recordPayment',
      })
    }
  })
}

// Removes one repayment entry and takes its amount off what has been repaid.
export async function undoLoanPaymentMutation(transactionId) {
  const authUserId = getAuthUserId()
  const targetUserId = getActiveWalletUserId()
  if (targetUserId !== authUserId) {
    console.warn('[Kosha] Loan payment undo blocked: Shared wallets are view-only.')
    return null
  }
  if (!transactionId) throw new Error('Payment is required.')

  return withOptimisticGuard(['loans'], async () => {
    const { data: result, error } = await supabase.rpc('undo_loan_payment', {
      p_transaction_id: transactionId,
      p_user_id: targetUserId,
    })
    if (error) throw error

    suppress('loans')
    suppress('transactions')
    optimisticallyDeleteTransactionFromCache(transactionId, targetUserId)
    refreshLoanAndTransactionCachesInBackground({
      invalidateLoanFn: invalidateLoanCache,
      invalidateTransactionFn: invalidateTransactionCache,
      scope: 'loans post-undo refresh',
    })
    return result
  })
}

export async function updateLoanMutation(id, updates) {
  const authUserId = getAuthUserId()
  const targetUserId = getActiveWalletUserId()

  // Guard: Shared wallets are VIEW-ONLY. Prevent any mutation attempt.
  if (targetUserId !== authUserId) {
    console.warn('[Kosha] Loan update blocked: Shared wallets are view-only.')
    return null
  }

  return withOptimisticGuard(['loans'], async () => {
    const snapshot = snapshotLoanCaches(targetUserId)
    suppress('loans')

    // Optimistic: update in the correct cache bucket
    const cachedLoan = getLoanFromCacheById(id, targetUserId)
    if (cachedLoan) {
      const key = cachedLoan.direction === 'given' ? LOAN_ACTIVE_GIVEN_KEY(targetUserId) : LOAN_ACTIVE_TAKEN_KEY(targetUserId)
      const prev = queryClient.getQueryData(key)
      if (Array.isArray(prev)) {
        queryClient.setQueryData(key, prev.map(row => row?.id === id ? { ...row, ...updates } : row))
      }
    }

    let serverCommitted = false
    try {
      const updated = await updateLoan(id, updates)
      serverCommitted = true
      await queryClient.cancelQueries({ queryKey: ['loans'] })

      const oldKey = cachedLoan?.direction === 'given' ? LOAN_ACTIVE_GIVEN_KEY(targetUserId) : LOAN_ACTIVE_TAKEN_KEY(targetUserId)
      const newKey = updated.direction === 'given' ? LOAN_ACTIVE_GIVEN_KEY(targetUserId) : LOAN_ACTIVE_TAKEN_KEY(targetUserId)

      if (updated.settled) {
        optimisticallyDeleteLoan(id, targetUserId)
      } else if (oldKey !== newKey) {
        const oldData = queryClient.getQueryData(oldKey)
        if (Array.isArray(oldData)) queryClient.setQueryData(oldKey, oldData.filter(row => row?.id !== id))
        optimisticallyInsertLoan(updated, targetUserId)
      } else {
        const data = queryClient.getQueryData(newKey)
        if (Array.isArray(data)) queryClient.setQueryData(newKey, data.map(row => row?.id === id ? updated : row))
      }

      refreshLoanAndTransactionCachesInBackground({
        invalidateLoanFn: invalidateLoanCache,
        invalidateTransactionFn: invalidateTransactionCache,
        scope: 'loans post-update refresh',
      })
      return updated
    } catch (error) {
      return recoverOrRollbackOptimisticMutation({
        error,
        serverCommitted,
        snapshot,
        invalidators: [invalidateLoanCache, invalidateTransactionCache],
        scope: 'loans update',
      })
    }
  })
}

export function stageLoanDeleteInCache(loanId, walletUserId) {
  if (!loanId || !walletUserId) return new Set()
  optimisticallyDeleteLoan(loanId, walletUserId)
  return optimisticallyDeleteTransactionsByLoanId(loanId, walletUserId) || new Set()
}

export function restoreLoanDeleteInCache(loan, walletUserId, txnIds = []) {
  if (!loan) return
  optimisticallyInsertLoan(loan, walletUserId)
  for (const txnId of txnIds) inFlightDeletedTxnIds.delete(txnId)
  void invalidateTransactionCache()
}

export async function deleteLoanMutation(id) {
  const authUserId = getAuthUserId()
  const targetUserId = getActiveWalletUserId()

  // Guard: Shared wallets are VIEW-ONLY. Prevent any mutation attempt.
  if (targetUserId !== authUserId) {
    console.warn('[Kosha] Loan delete blocked: Shared wallets are view-only.')
    return false
  }

  return withOptimisticGuard(['loans'], async () => {
    await queryClient.cancelQueries({ queryKey: ['transactions'] })
    await queryClient.cancelQueries({ queryKey: ['transactionsRecent'] })

    const cachedLoan = getLoanFromCacheById(id, targetUserId)
    const snapshot = snapshotLoanCaches(targetUserId)
    suppress('loans')
    suppress('transactions')
    optimisticallyDeleteLoan(id, targetUserId)
    const deletedTxnIds = optimisticallyDeleteTransactionsByLoanId(id, targetUserId)

    let serverCommitted = false
    try {
      await deleteLoan(id, cachedLoan)
      serverCommitted = true
      await queryClient.cancelQueries({ queryKey: ['loans'] })
      optimisticallyDeleteLoan(id, targetUserId)
      optimisticallyDeleteTransactionsByLoanId(id, targetUserId)

      refreshLoanAndTransactionCachesInBackground({
        invalidateLoanFn: invalidateLoanCache,
        invalidateTransactionFn: invalidateTransactionCache,
        scope: 'loans post-delete refresh',
      })
      return true
    } catch (error) {
      return recoverOrRollbackOptimisticMutation({
        error,
        serverCommitted,
        snapshot,
        onRollback: () => {
          for (const txnId of (deletedTxnIds || [])) inFlightDeletedTxnIds.delete(txnId)
        },
        invalidators: [invalidateLoanCache, invalidateTransactionCache],
        scope: 'loans delete',
      })
    }
  })
}

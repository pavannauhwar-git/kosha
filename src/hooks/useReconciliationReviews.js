import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { supabase } from '../lib/supabase'
import { getAuthUserId } from '../lib/authStore'
import { useActiveWallet, getActiveWalletUserId } from '../lib/walletStore'
import { fetchAllPages } from '../lib/fetchAllPages'
import { queryClient } from '../lib/queryClient'
import { isRejected, reviewIdSets } from '../lib/reconciliationMetrics'

const REVIEW_COLUMNS = 'transaction_id, status, statement_line, updated_at'

export function isMissingTableError(error) {
  const message = String(error?.message || '').toLowerCase()
  const details = String(error?.details || '').toLowerCase()
  const hint = String(error?.hint || '').toLowerCase()
  const code = String(error?.code || '').toUpperCase()
  const status = Number(error?.status || 0)

  return (
    message.includes('reconciliation_reviews') ||
    details.includes('reconciliation_reviews') ||
    hint.includes('reconciliation_reviews') ||
    (message.includes('relation') && message.includes('does not exist')) ||
    (details.includes('relation') && details.includes('does not exist')) ||
    code === '42P01' || // PostgreSQL undefined_table
    code === 'PGRST205' || // PostgREST relation not found
    status === 404
  )
}

export const reviewListKey = (targetUserId) => ['reconciliationReviews', targetUserId]

export function useReconciliationReviews(options = {}) {
  const { enabled = true } = options
  const targetUserId = useActiveWallet()
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: reviewListKey(targetUserId),
    enabled: enabled && !!targetUserId,
    queryFn: async ({ signal }) => {
      const userId = targetUserId
      try {
        const rows = await fetchAllPages(() => supabase
          .from('reconciliation_reviews')
          .select(REVIEW_COLUMNS)
          .eq('user_id', userId)
          .order('transaction_id', { ascending: true })
          .abortSignal(signal))
        return { rows, unavailable: false }
      } catch (queryError) {
        if (isMissingTableError(queryError)) {
          return { rows: [], unavailable: true }
        }
        throw queryError
      }
    },
  })

  const rows = useMemo(() => data?.rows || [], [data?.rows])
  const unavailable = !!data?.unavailable

  const { reviewedIdSet, linkedIdSet } = useMemo(() => reviewIdSets(rows), [rows])

  return {
    rows,
    reviewedIdSet,
    linkedIdSet,
    unavailable,
    loading: isLoading,
    error,
    refetch,
  }
}

export async function upsertReconciliationReview({ transactionId, status = 'reviewed', statementLine = null }) {
  const authUserId = getAuthUserId()
  const userId = getActiveWalletUserId()

  if (userId !== authUserId) {
    throw new Error('Shared wallets are view-only. You cannot update reconciliation state here.')
  }

  const payload = {
    user_id: userId,
    transaction_id: transactionId,
    status,
    statement_line: statementLine,
    updated_at: new Date().toISOString(),
  }

  const { data, error } = await supabase
    .from('reconciliation_reviews')
    .upsert(payload, { onConflict: 'user_id,transaction_id' })
    .select(REVIEW_COLUMNS)
    .single()

  if (error) {
    if (isMissingTableError(error)) return { unavailable: true }
    throw error
  }

  return { unavailable: false, row: data }
}

export async function clearLearnedReconciliationAliases() {
  const authUserId = getAuthUserId()
  const userId = getActiveWalletUserId()

  if (userId !== authUserId) {
    throw new Error('Shared wallets are view-only. You cannot reset aliases here.')
  }

  const { error } = await supabase
    .from('reconciliation_reviews')
    .update({ statement_line: null, updated_at: new Date().toISOString() })
    .eq('user_id', userId)
    .eq('status', 'linked')
    .not('statement_line', 'is', null)

  if (error) {
    if (isMissingTableError(error)) return { unavailable: true }
    throw error
  }

  return { unavailable: false }
}

export async function reportReconciliationFalsePositive({ transactionId, statementLine = null }) {
  const authUserId = getAuthUserId()
  const userId = getActiveWalletUserId()

  if (userId !== authUserId) {
    throw new Error('Shared wallets are view-only. You cannot report false positives here.')
  }

  // One row per entry: a rejection must not overwrite a real review or link.
  const existing = (queryClient.getQueryData(reviewListKey(userId))?.rows || [])
    .find((row) => row?.transaction_id === transactionId)
  if (existing && !isRejected(existing)) {
    return { unavailable: false, skipped: true, row: existing }
  }

  const payload = {
    user_id: userId,
    transaction_id: transactionId,
    status: 'reviewed',
    statement_line: statementLine ? `REJECTED:${statementLine}` : 'REJECTED:unknown',
    updated_at: new Date().toISOString(),
  }

  const { data, error } = await supabase
    .from('reconciliation_reviews')
    .upsert(payload, { onConflict: 'user_id,transaction_id' })
    .select(REVIEW_COLUMNS)
    .single()

  if (error) {
    if (isMissingTableError(error)) return { unavailable: true }
    throw error
  }

  return { unavailable: false, row: data }
}
import { useMemo } from 'react'
import { useQueries } from '@tanstack/react-query'
import { supabase } from '../lib/supabase.js'
import { queryClient } from '../lib/queryClient.js'
import { getAuthUserId } from '../lib/authStore.js'
import { useActiveWallet, getActiveWalletUserId } from '../lib/walletStore.js'
import { suppress } from '../lib/mutationGuard.js'
import { traceQuery } from '../lib/queryTrace.js'
import { FINANCIAL_EVENT_ACTIONS, logFinancialEvent } from '../lib/auditLog.js'
import { round2 } from '../lib/paise.js'
import { createDebouncedTask } from '../lib/debouncedTask.js'
import {
  buildEqualSplits,
  buildExactSplits,
  buildPercentSplits,
  buildShareSplits,
  buildSimplifiedTransfers,
  computeMemberBalances,
} from '../lib/splitwiseMath.js'

export {
  round2,
  buildEqualSplits,
  buildExactSplits,
  buildPercentSplits,
  buildShareSplits,
  buildSimplifiedTransfers,
}

export const SPLITWISE_INVALIDATION_KEYS = [['splitwise']]

const splitGroupsKey = (userId) => ['splitwise', 'groups', userId || 'anon']
const splitGroupAccessKey = (userId) => ['splitwise', 'group-access', userId || 'anon']
const splitGroupMembersAccessKey = (groupId) => ['splitwise', 'group-member-access', groupId || 'none']
const splitMembersKey = (groupId) => ['splitwise', 'members', groupId || 'none']
const splitExpensesKey = (groupId) => ['splitwise', 'expenses', groupId || 'none']
const splitSettlementsKey = (groupId) => ['splitwise', 'settlements', groupId || 'none']

const GROUP_COLUMNS = 'id, name, created_at, updated_at, user_id, is_archived, banner_id'
const ACCESS_COLUMNS = 'group_id, role'
const GROUP_ACCESS_COLUMNS = 'id, group_id, user_id, role'
const MEMBER_COLUMNS = 'id, group_id, display_name, is_self, linked_user_id, user_id, created_at, archived_at, left_at'
const EXPENSE_COLUMNS =
  'id, group_id, paid_by_member_id, description, amount, expense_date, split_method, notes, created_at, split_expense_splits(id, member_id, share, percent, shares), transactions!linked_transaction_id(category, linked_bill_id, user_id)'
const SETTLEMENT_COLUMNS =
  'id, group_id, payer_member_id, payee_member_id, amount, settled_at, note, created_at'
const EMPTY_ROWS = []

function runInBackground(promise, scope) {
  void promise.catch((error) => {
    console.warn(`[Kosha] ${scope} background refresh failed`, error)
  })
}

async function resolveMutationUserId() {
  let storeUserId = null
  try {
    storeUserId = getAuthUserId()
  } catch {
    storeUserId = null
  }

  const { data, error } = await supabase.auth.getUser()
  const liveUserId = data?.user?.id || null

  if (liveUserId) return liveUserId
  if (storeUserId) return storeUserId
  if (error) throw error
  throw new Error('Not signed in')
}

async function fetchGroups(signal) {
  return traceQuery('splitwise:groups', async () => {
    let q = supabase
      .from('split_groups')
      .select(GROUP_COLUMNS)
      .order('updated_at', { ascending: false })
    if (signal && typeof q.abortSignal === 'function') q = q.abortSignal(signal)

    const { data, error } = await q
    if (error) throw error
    return data || []
  })
}

async function fetchGroupAccess(signal) {
  let userId = null
  try {
    userId = getAuthUserId()
  } catch {
    return []
  }
  if (!userId) return []

  return traceQuery('splitwise:group-access', async () => {
    let q = supabase
      .from('split_group_access')
      .select(ACCESS_COLUMNS)
      .eq('user_id', userId)
    if (signal && typeof q.abortSignal === 'function') q = q.abortSignal(signal)

    const { data, error } = await q
    if (error) throw error
    return data || []
  })
}

async function fetchGroupMemberAccess(groupId, signal) {
  if (!groupId) return []

  return traceQuery('splitwise:group-member-access', async () => {
    let q = supabase
      .from('split_group_access')
      .select(GROUP_ACCESS_COLUMNS)
      .eq('group_id', groupId)
    if (signal && typeof q.abortSignal === 'function') q = q.abortSignal(signal)

    const { data, error } = await q
    if (error) throw error
    return data || []
  })
}

async function fetchMembers(groupId, signal) {
  if (!groupId) return []
  return traceQuery('splitwise:members', async () => {
    let q = supabase
      .from('split_group_members')
      .select(MEMBER_COLUMNS)
      .eq('group_id', groupId)
      .order('created_at', { ascending: true })
    if (signal && typeof q.abortSignal === 'function') q = q.abortSignal(signal)

    const { data, error } = await q
    if (error) throw error
    return data || []
  })
}

async function fetchExpenses(groupId, signal) {
  if (!groupId) return []
  return traceQuery('splitwise:expenses', async () => {
    let q = supabase
      .from('split_expenses')
      .select(EXPENSE_COLUMNS)
      .eq('group_id', groupId)
      .order('expense_date', { ascending: false })
      .order('created_at', { ascending: false })
    if (signal && typeof q.abortSignal === 'function') q = q.abortSignal(signal)

    const { data, error } = await q
    if (error) throw error
    return (data || []).filter((e) => !pendingDeletedSplitExpenseIds.has(e.id))
  })
}

async function fetchSettlements(groupId, signal) {
  if (!groupId) return []
  return traceQuery('splitwise:settlements', async () => {
    let q = supabase
      .from('split_settlements')
      .select(SETTLEMENT_COLUMNS)
      .eq('group_id', groupId)
      .order('settled_at', { ascending: false })
      .order('created_at', { ascending: false })
    if (signal && typeof q.abortSignal === 'function') q = q.abortSignal(signal)

    const { data, error } = await q
    if (error) throw error
    return (data || []).filter((s) => !pendingDeletedSplitSettlementIds.has(s.id))
  })
}

const pendingDeletedSplitExpenseIds = new Set()
const pendingDeletedSplitSettlementIds = new Set()

const scheduleSplitwiseRefresh = createDebouncedTask(async () => {
  suppress('splitwise')
  await queryClient.invalidateQueries({ queryKey: ['splitwise'], refetchType: 'active' })
}, 300)

export async function invalidateSplitwiseCache() {
  // Fire transactions cache invalidation immediately in parallel — don't wait for
  // the splitwise 300 ms debounce.
  import('./useTransactions.js').then(m => m.invalidateCache()).catch(() => { })
  return scheduleSplitwiseRefresh()
}

export function optimisticallyInsertSplitGroup(group, userId) {
  if (!userId) return
  const key = splitGroupsKey(userId)
  queryClient.setQueryData(key, (old) => {
    if (!old) return [group]
    if (old.some(g => g.id === group.id)) return old
    return [group, ...old]
  })
}

// Returns a function that puts the group back if the server call fails.
export function optimisticallyDeleteSplitGroup(groupId, userId) {
  if (!userId) return () => { }
  const key = splitGroupsKey(userId)
  const previous = queryClient.getQueryData(key)
  queryClient.setQueryData(key, (old) => {
    if (!old) return []
    return old.filter(g => g.id !== groupId)
  })
  return () => {
    if (previous !== undefined) queryClient.setQueryData(key, previous)
  }
}

export function optimisticallyDeleteSplitExpense(groupId, expenseId) {
  if (!groupId || !expenseId) return
  pendingDeletedSplitExpenseIds.add(expenseId)
  const key = splitExpensesKey(groupId)
  queryClient.setQueryData(key, (old) => {
    if (!old) return []
    return old.filter(e => e.id !== expenseId)
  })
}

export function optimisticallyInsertSplitExpense(groupId, expense) {
  if (!groupId || !expense) return
  pendingDeletedSplitExpenseIds.delete(expense.id)
  const key = splitExpensesKey(groupId)
  queryClient.setQueryData(key, (old) => {
    if (!old) return [expense]
    if (old.some(e => e.id === expense.id)) {
      return old.map(e => {
        if (e.id !== expense.id) return e
        return expense.transactions === undefined && e.transactions !== undefined
          ? { ...expense, transactions: e.transactions }
          : expense
      })
    }
    return [expense, ...old]
  })
}

export function optimisticallyDeleteSplitSettlement(groupId, settlementId) {
  if (!groupId || !settlementId) return
  pendingDeletedSplitSettlementIds.add(settlementId)
  const key = splitSettlementsKey(groupId)
  queryClient.setQueryData(key, (old) => {
    if (!old) return []
    return old.filter(s => s.id !== settlementId)
  })
}

export function optimisticallyInsertSplitSettlement(groupId, settlement) {
  if (!groupId || !settlement) return
  pendingDeletedSplitSettlementIds.delete(settlement.id)
  const key = splitSettlementsKey(groupId)
  queryClient.setQueryData(key, (old) => {
    if (!old) return [settlement]
    if (old.some(s => s.id === settlement.id)) {
      return old.map(s => s.id === settlement.id ? settlement : s)
    }
    return [settlement, ...old]
  })
}


export function useSplitwise({ groupId, enabled = true } = {}) {
  const userId = useActiveWallet()

  let authUserId = null
  try {
    authUserId = getAuthUserId()
  } catch {
    authUserId = null
  }
  // Split groups belong to the signed-in user (RLS checks auth.uid()), not to
  // the wallet being viewed, so a partner's wallet has none to show.
  const ownWallet = !!userId && userId === authUserId
  const groupEnabled = enabled && ownWallet && !!groupId

  // No previous-data placeholders: every key is per wallet or per trip, so a
  // placeholder would show another wallet's or trip's balances under this one.
  const [groupsQuery, accessQuery, groupAccessQuery, membersQuery, expensesQuery, settlementsQuery] = useQueries({
    queries: [
      {
        queryKey: splitGroupsKey(userId),
        queryFn: ({ signal }) => fetchGroups(signal),
        enabled: enabled && ownWallet,
        refetchOnMount: true,
      },
      {
        queryKey: splitGroupAccessKey(userId),
        queryFn: ({ signal }) => fetchGroupAccess(signal),
        enabled: enabled && ownWallet,
        refetchOnMount: true,
      },
      {
        queryKey: splitGroupMembersAccessKey(groupId),
        queryFn: ({ signal }) => fetchGroupMemberAccess(groupId, signal),
        enabled: groupEnabled,
        refetchOnMount: true,
      },
      {
        queryKey: splitMembersKey(groupId),
        queryFn: ({ signal }) => fetchMembers(groupId, signal),
        enabled: groupEnabled,
        refetchOnMount: true,
      },
      {
        queryKey: splitExpensesKey(groupId),
        queryFn: ({ signal }) => fetchExpenses(groupId, signal),
        enabled: groupEnabled,
        refetchOnMount: true,
      },
      {
        queryKey: splitSettlementsKey(groupId),
        queryFn: ({ signal }) => fetchSettlements(groupId, signal),
        enabled: groupEnabled,
        refetchOnMount: true,
      },
    ],
  })

  const rawGroups = ownWallet ? (groupsQuery.data ?? EMPTY_ROWS) : EMPTY_ROWS
  const accessRows = ownWallet ? (accessQuery.data ?? EMPTY_ROWS) : EMPTY_ROWS
  const accessByGroupId = useMemo(
    () => new Map((accessRows || []).map((row) => [row.group_id, row.role])),
    [accessRows]
  )

  const groups = useMemo(
    () => (rawGroups || []).map((group) => {
      const role = accessByGroupId.get(group.id)
      return {
        ...group,
        // Only the access row counts: a creator can be demoted or removed.
        // `group.my_role` is the optimistic value set right after creating.
        my_role: role || group.my_role || null,
      }
    }),
    [rawGroups, accessByGroupId]
  )

  const members = ownWallet ? (membersQuery.data ?? EMPTY_ROWS) : EMPTY_ROWS
  const groupAccessRows = ownWallet ? (groupAccessQuery.data ?? EMPTY_ROWS) : EMPTY_ROWS
  const expenses = ownWallet ? (expensesQuery.data ?? EMPTY_ROWS) : EMPTY_ROWS
  const settlements = ownWallet ? (settlementsQuery.data ?? EMPTY_ROWS) : EMPTY_ROWS

  const balances = useMemo(() => {
    const memberMap = new Map((members || []).map((member) => [member.id, member]))
    const balanceMap = computeMemberBalances(members, expenses, settlements)

    return [...balanceMap.entries()]
      .map(([memberId, net]) => ({
        member: memberMap.get(memberId) || { id: memberId, display_name: 'Deleted User', is_deleted: true },
        net: round2(net),
      }))
      .sort((a, b) => Number(b.net) - Number(a.net))
  }, [members, expenses, settlements])

  const suggestedTransfers = useMemo(() => buildSimplifiedTransfers(balances), [balances])

  return {
    groups,
    members,
    groupAccessRows,
    expenses,
    settlements,
    balances,
    suggestedTransfers,
    loading: groupsQuery.isLoading || accessQuery.isLoading || groupAccessQuery.isLoading || membersQuery.isLoading || expensesQuery.isLoading || settlementsQuery.isLoading,
    groupsLoading: groupsQuery.isLoading,
    accessLoading: accessQuery.isLoading,
    groupAccessLoading: groupAccessQuery.isLoading,
    membersLoading: membersQuery.isLoading,
    expensesLoading: expensesQuery.isLoading,
    settlementsLoading: settlementsQuery.isLoading,
    error: groupsQuery.error || accessQuery.error || groupAccessQuery.error || membersQuery.error || expensesQuery.error || settlementsQuery.error || null,
    // Set only when a query failed and has nothing to show.
    loadError: [groupsQuery, accessQuery, groupAccessQuery, membersQuery, expensesQuery, settlementsQuery]
      .find((query) => query.error && query.data === undefined)?.error || null,
    refetch: () => queryClient.refetchQueries({ queryKey: ['splitwise'], type: 'active' }),
  }
}

// Ledger entries other members keep (unlinked) if the caller deletes this trip.
export async function fetchSplitGroupOthersEntryCount(groupId) {
  if (!groupId) return 0
  const { data, error } = await supabase.rpc('split_group_others_entry_count', { p_group_id: groupId })
  if (error) throw error
  return Number(data) || 0
}

export async function createSplitGroupMutation({ name, selfDisplayName = 'You', id }) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot create Splitwise groups here.')
  }
  const userId = await resolveMutationUserId()
  const cleanName = String(name || '').trim()
  const cleanSelfName = String(selfDisplayName || '').trim() || 'You'
  if (!cleanName) throw new Error('Group name is required.')

  if (!id) console.warn('[Kosha] createSplitGroup called without an idempotency id')
  const rpcId = id ?? crypto.randomUUID()
  const { data: rpcGroup, error: rpcError } = await supabase.rpc('split_create_group', {
    p_id: rpcId,
    p_name: cleanName,
    p_self_display_name: cleanSelfName,
  })

  if (!rpcError && rpcGroup?.id) {
    runInBackground(
      logFinancialEvent({
        userId,
        action: FINANCIAL_EVENT_ACTIONS.SPLITWISE_GROUP_ADD,
        entityType: 'split_group',
        entityId: rpcGroup.id,
        metadata: { name: cleanName },
      }),
      'splitwise group audit'
    )

    const createdGroup = { ...rpcGroup, my_role: rpcGroup.my_role || 'admin' }
    optimisticallyInsertSplitGroup(createdGroup, userId)
    runInBackground(invalidateSplitwiseCache(), 'split_create_group invalidation')
    return createdGroup
  }

  const rpcMessage = String(rpcError?.message || '').toLowerCase()
  const rpcMissing =
    rpcMessage.includes('could not find the function public.split_create_group') ||
    rpcMessage.includes('function public.split_create_group')

  if (rpcMissing) {
    throw new Error('Splitwise schema is outdated. Run latest supabase/schema.sql so split_create_group is available, then retry.')
  }

  if (rpcError) {
    if (rpcMessage.includes('row-level security') || rpcMessage.includes('permission policy')) {
      throw new Error('Could not create group due to permission policy. Please sign out/in once and ensure latest splitwise schema is applied in Supabase.')
    }
    throw rpcError
  }

  throw new Error('Could not create group. Please ensure latest splitwise schema is applied in Supabase and retry.')
}

export async function addSplitMemberMutation({ groupId, displayName, linkedUserId = null, isSelf = false }) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot add members here.')
  }
  const userId = getAuthUserId()
  const cleanName = String(displayName || '').trim()
  if (!groupId) throw new Error('Group is required.')
  if (!cleanName) throw new Error('Member name is required.')

  const { data, error } = await supabase
    .from('split_group_members')
    .insert({
      group_id: groupId,
      display_name: cleanName,
      linked_user_id: linkedUserId,
      is_self: !!isSelf,
      user_id: userId,
    })
    .select(MEMBER_COLUMNS)
    .single()

  if (error) throw error

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.SPLITWISE_MEMBER_ADD,
      entityType: 'split_group_member',
      entityId: data.id,
      metadata: { group_id: groupId, display_name: cleanName },
    }),
    'splitwise member audit'
  )

  await invalidateSplitwiseCache()
  return data
}

export async function deleteSplitMemberMutation(memberId) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot remove members here.')
  }
  if (!memberId) throw new Error('Member is required.')

  const { error } = await supabase.rpc('split_archive_member', { p_member_id: memberId })
  if (error) throw error
  await invalidateSplitwiseCache()
  return true
}

export async function deleteSplitGroupMutation(groupId) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot delete groups here.')
  }
  const userId = getAuthUserId()
  if (!groupId) throw new Error('Group is required.')

  const { data, error } = await supabase
    .from('split_groups')
    .delete()
    .eq('id', groupId)
    .select('id')

  if (error) throw error
  if (!data?.length) throw new Error('Only a trip admin can delete this trip.')

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.SPLITWISE_GROUP_DELETE,
      entityType: 'split_group',
      entityId: groupId,
      metadata: null,
    }),
    'splitwise group delete audit'
  )

  runInBackground(invalidateSplitwiseCache(), 'split_delete_group invalidation')
  return true
}

export async function updateSplitGroupBannerMutation(groupId, bannerId) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot change group settings here.')
  }
  if (!groupId) throw new Error('Group is required.')
  if (!bannerId) throw new Error('Banner selection is required.')

  const { error } = await supabase
    .from('split_groups')
    .update({ banner_id: bannerId, updated_at: new Date().toISOString() })
    .eq('id', groupId)

  if (error) throw error
  await invalidateSplitwiseCache()
  return true
}

export async function updateSplitGroupMutation({ groupId, name }) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot modify groups here.')
  }
  const userId = getAuthUserId()
  if (!groupId) throw new Error('Group is required.')
  const cleanName = String(name || '').trim()
  if (!cleanName) throw new Error('Name is required.')

  const { error } = await supabase
    .from('split_groups')
    .update({ name: cleanName, updated_at: new Date().toISOString() })
    .eq('id', groupId)

  if (error) throw error

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.SPLITWISE_GROUP_UPDATE,
      entityType: 'split_group',
      entityId: groupId,
      metadata: { action: 'rename', name: cleanName },
    }),
    'splitwise group update audit'
  )

  await invalidateSplitwiseCache()
  return true
}

export async function createSplitGroupInviteMutation({ groupId, id } = {}) {
  const userId = getAuthUserId()
  if (!groupId) throw new Error('Group is required.')

  if (!id) console.warn('[Kosha] createSplitGroupInvite called without an idempotency id')
  const rpcId = id ?? crypto.randomUUID()
  const { data, error } = await supabase.rpc('split_create_group_invite', {
    p_id: rpcId,
    p_group_id: groupId,
    p_role: 'member',
  })

  if (error) throw error

  const rpcRow = Array.isArray(data) ? data[0] : data

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.SPLITWISE_INVITE_CREATE,
      entityType: 'split_group_invite',
      entityId: rpcRow?.id || groupId,
      metadata: {
        group_id: groupId,
        role: 'member',
      },
    }),
    'splitwise invite audit'
  )

  await invalidateSplitwiseCache()
  return rpcRow
}

export async function previewSplitGroupInviteMutation(inviteToken) {
  const token = String(inviteToken || '').trim()
  if (!token) throw new Error('Invite token is required.')

  const { data, error } = await supabase.rpc('split_preview_group_invite', {
    p_token: token,
  })

  if (error) throw error

  const preview = Array.isArray(data) ? data[0] : data
  let authUserId = null
  try {
    authUserId = getAuthUserId()
  } catch {
    authUserId = null
  }
  if (!preview?.group_name || (authUserId && !preview.group_id)) {
    throw new Error('Invite preview unavailable.')
  }

  return preview
}

export async function consumeSplitGroupInviteMutation(inviteToken) {
  const userId = getAuthUserId()
  const token = String(inviteToken || '').trim()
  if (!token) throw new Error('Invite token is required.')

  const { data, error } = await supabase.rpc('split_consume_group_invite', {
    p_token: token,
  })

  if (error) throw error

  const rpcRow = Array.isArray(data) ? data[0] : data

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.SPLITWISE_INVITE_CONSUME,
      entityType: 'split_group_invite',
      entityId: rpcRow?.id || userId,
      metadata: {
        token_hint: token.slice(-4),
        group_id: rpcRow?.id || null,
      },
    }),
    'splitwise invite consume audit'
  )

  await invalidateSplitwiseCache()
  return rpcRow
}

export async function setSplitGroupAccessRoleMutation({ groupId, memberUserId, role }) {
  if (!groupId) throw new Error('Group is required.')
  if (!memberUserId) throw new Error('Member account is required.')
  if (role !== 'admin' && role !== 'member' && role !== 'viewer') {
    throw new Error('Role must be admin, member, or viewer.')
  }

  const { data, error } = await supabase.rpc('split_set_group_access_role', {
    p_group_id: groupId,
    p_user_id: memberUserId,
    p_role: role,
  })

  if (error) throw error
  const rpcRow = Array.isArray(data) ? data[0] : data

  await invalidateSplitwiseCache()
  return rpcRow
}

export async function addSplitExpenseMutation({
  groupId,
  paidByMemberId,
  description,
  amount,
  expenseDate,
  splitMethod,
  notes,
  splits,
  transactionCategory,
  paymentMode = null,
  linkedBillId = null,
  id,
}) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error("You're offline. Connect to the internet and try again.")
  }

  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot add Splitwise expenses here.')
  }
  const userId = getAuthUserId()
  const safeAmount = round2(amount)
  if (!groupId) throw new Error('Group is required.')
  if (!paidByMemberId) throw new Error('Payer is required.')
  if (!String(description || '').trim()) throw new Error('Description is required.')
  if (!Number.isFinite(safeAmount) || safeAmount <= 0) throw new Error('Amount must be positive.')
  if (!Array.isArray(splits) || !splits.length) throw new Error('At least one split row is required.')

  const payloadSplits = splits.map((row) => ({
    member_id: row.member_id,
    share: round2(row.share),
    percent: row.percent == null ? null : Number(row.percent),
    shares: row.shares == null ? null : Number(row.shares),
  }))

  if (!id) console.warn('[Kosha] addSplitExpense called without an idempotency id')
  const rpcId = id ?? crypto.randomUUID()
  const { data, error } = await supabase.rpc('split_create_expense', {
    p_id: rpcId,
    p_group_id: groupId,
    p_paid_by_member_id: paidByMemberId,
    p_description: String(description).trim(),
    p_amount: safeAmount,
    p_expense_date: expenseDate || null,
    p_split_method: splitMethod || 'equal',
    p_notes: notes || null,
    p_splits: payloadSplits,
    p_transaction_category: transactionCategory || 'other',
    ...(paymentMode ? { p_payment_mode: paymentMode } : {}),
    ...(linkedBillId ? { p_linked_bill_id: linkedBillId } : {}),
  })

  if (error) throw error

  const rpcRow = Array.isArray(data) ? data[0] : data

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.SPLITWISE_EXPENSE_ADD,
      entityType: 'split_expense',
      entityId: rpcRow?.id || groupId,
      metadata: {
        group_id: groupId,
        paid_by_member_id: paidByMemberId,
        amount: safeAmount,
        split_method: splitMethod,
      },
    }),
    'splitwise expense audit'
  )

  optimisticallyInsertSplitExpense(groupId, {
    ...rpcRow,
    split_expense_splits: payloadSplits,
  })
  await invalidateSplitwiseCache()
  return rpcRow
}

export async function updateSplitExpenseMutation({
  expenseId,
  groupId,
  paidByMemberId,
  description,
  amount,
  expenseDate,
  splitMethod,
  notes,
  splits,
  transactionCategory,
}) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot edit Splitwise expenses here.')
  }
  const userId = getAuthUserId()
  const safeAmount = round2(amount)
  if (!expenseId) throw new Error('Expense is required.')
  if (!groupId) throw new Error('Group is required.')
  if (!paidByMemberId) throw new Error('Payer is required.')
  if (!String(description || '').trim()) throw new Error('Description is required.')
  if (!Number.isFinite(safeAmount) || safeAmount <= 0) throw new Error('Amount must be positive.')
  if (!Array.isArray(splits) || !splits.length) throw new Error('At least one split row is required.')

  const payloadSplits = splits.map((row) => ({
    member_id: row.member_id,
    share: round2(row.share),
    percent: row.percent == null ? null : Number(row.percent),
    shares: row.shares == null ? null : Number(row.shares),
  }))

  // Atomic server-side edit (split_update_expense). Replaces the previous
  // delete-then-create flow whose re-create failure could drop the original.
  const { data, error } = await supabase.rpc('split_update_expense', {
    p_expense_id: expenseId,
    p_paid_by_member_id: paidByMemberId,
    p_description: String(description).trim(),
    p_amount: safeAmount,
    p_expense_date: expenseDate || null,
    p_split_method: splitMethod || 'equal',
    p_notes: notes || null,
    p_splits: payloadSplits,
    p_transaction_category: transactionCategory || null,
  })

  if (error) throw error

  const rpcRow = Array.isArray(data) ? data[0] : data

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.SPLITWISE_EXPENSE_EDIT,
      entityType: 'split_expense',
      entityId: rpcRow?.id || expenseId,
      metadata: {
        group_id: groupId,
        paid_by_member_id: paidByMemberId,
        amount: safeAmount,
        split_method: splitMethod,
      },
    }),
    'splitwise expense edit audit'
  )

  optimisticallyInsertSplitExpense(groupId, {
    ...rpcRow,
    split_expense_splits: payloadSplits,
  })
  await invalidateSplitwiseCache()
  return rpcRow
}

export async function deleteSplitExpenseMutation(expenseId) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot delete Splitwise expenses here.')
  }
  if (!expenseId) throw new Error('Expense is required.')

  // The RPC deletes the expense and the caller's own ledger entry in one
  // transaction. Other members keep theirs, unlinked, with a note.
  const queries = queryClient.getQueriesData({ queryKey: ['splitwise', 'expenses'] })
  const snapshot = []
  for (const [key, expenses] of queries) {
    if (Array.isArray(expenses) && expenses.some(e => e.id === expenseId)) {
      snapshot.push([key, expenses])
      const gid = key[2]
      optimisticallyDeleteSplitExpense(gid, expenseId)
    }
  }

  pendingDeletedSplitExpenseIds.add(expenseId)
  const { data, error } = await supabase.rpc('delete_split_expense_atomic', { p_id: expenseId })
  if (error) {
    pendingDeletedSplitExpenseIds.delete(expenseId)
    for (const [key, expenses] of snapshot) queryClient.setQueryData(key, expenses)
    throw error
  }

  try {
    await invalidateSplitwiseCache()
  } finally {
    pendingDeletedSplitExpenseIds.delete(expenseId)
  }
  return data === true
}

export function findSelfMember(members, authUserId) {
  const rows = Array.isArray(members) ? members : []
  return rows.find((m) => authUserId && m.linked_user_id === authUserId)
    || rows.find((m) => m.is_self && (!m.user_id || m.user_id === authUserId))
    || null
}

export async function recordSplitSettlementMutation({ groupId, payerMemberId, payeeMemberId, amount, settledAt, note, id }) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot record settlements here.')
  }
  const userId = getAuthUserId()
  const safeAmount = round2(amount)

  if (!groupId) throw new Error('Group is required.')
  if (!payerMemberId || !payeeMemberId) throw new Error('Both members are required.')
  if (!Number.isFinite(safeAmount) || safeAmount <= 0) throw new Error('Settlement amount must be positive.')

  if (!id) console.warn('[Kosha] recordSplitSettlement called without an idempotency id')
  const rpcId = id ?? crypto.randomUUID()
  const { data, error } = await supabase.rpc('split_record_settlement', {
    p_id: rpcId,
    p_group_id: groupId,
    p_payer_member_id: payerMemberId,
    p_payee_member_id: payeeMemberId,
    p_amount: safeAmount,
    p_settled_at: settledAt || null,
    p_note: note || null,
  })

  if (error) throw error

  const rpcRow = Array.isArray(data) ? data[0] : data

  runInBackground(
    logFinancialEvent({
      userId,
      action: FINANCIAL_EVENT_ACTIONS.SPLITWISE_SETTLEMENT_ADD,
      entityType: 'split_settlement',
      entityId: rpcRow?.id || groupId,
      metadata: {
        group_id: groupId,
        payer_member_id: payerMemberId,
        payee_member_id: payeeMemberId,
        amount: safeAmount,
      },
    }),
    'splitwise settlement audit'
  )

  await invalidateSplitwiseCache()
  return rpcRow
}

export async function updateSplitSettlementMutation({ settlementId, payerMemberId, payeeMemberId, amount, settledAt, note }) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot edit settlements here.')
  }
  const safeAmount = round2(amount)
  if (!settlementId) throw new Error('Settlement is required.')
  if (!payerMemberId || !payeeMemberId) throw new Error('Both members are required.')
  if (!Number.isFinite(safeAmount) || safeAmount <= 0) throw new Error('Settlement amount must be positive.')

  const { data, error } = await supabase.rpc('split_update_settlement', {
    p_settlement_id: settlementId,
    p_payer_member_id: payerMemberId,
    p_payee_member_id: payeeMemberId,
    p_amount: safeAmount,
    p_settled_at: settledAt || null,
    p_note: note || null,
  })
  if (error) throw error

  await invalidateSplitwiseCache()
  return Array.isArray(data) ? data[0] : data
}

export async function deleteSplitSettlementMutation(settlementId) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot delete settlements here.')
  }
  if (!settlementId) throw new Error('Settlement is required.')

  // The RPC deletes the settlement and the caller's own ledger entries in one
  // transaction. The other side keeps theirs, unlinked, with a note.
  pendingDeletedSplitSettlementIds.add(settlementId)
  const { data, error } = await supabase.rpc('delete_split_settlement_atomic', { p_id: settlementId })
  if (error) {
    pendingDeletedSplitSettlementIds.delete(settlementId)
    throw error
  }

  try {
    await invalidateSplitwiseCache()
  } finally {
    pendingDeletedSplitSettlementIds.delete(settlementId)
  }
  return data === true
}

export async function leaveSplitGroupMutation(groupId) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot leave groups here.')
  }
  if (!groupId) throw new Error('Group ID is required.')

  const { error } = await supabase.rpc('split_leave_group', { p_group_id: groupId })
  if (error) throw error

  await invalidateSplitwiseCache()
  return true
}

export async function toggleArchiveSplitGroupMutation(groupId, isArchived) {
  if (getActiveWalletUserId() !== getAuthUserId()) {
    throw new Error('Shared wallets are view-only. You cannot archive groups here.')
  }
  if (!groupId) throw new Error('Group ID is required.')

  const { error } = await supabase
    .from('split_groups')
    .update({ is_archived: isArchived })
    .eq('id', groupId)

  if (error) throw error
  await invalidateSplitwiseCache()
  return true
}

import { useEffect, useMemo, useRef, useState, useCallback } from 'react'
import { useSearchParams, useLocation, useNavigate } from 'react-router-dom'
import { useAppToast } from '../context/ToastContext'
import { toToastMessage } from '../lib/errorTaxonomy'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabase'
import { useActiveWallet } from '../lib/walletStore'
import {
  addSplitExpenseMutation,
  addSplitMemberMutation,
  findSelfMember,
  consumeSplitGroupInviteMutation,
  createSplitGroupMutation,
  createSplitGroupInviteMutation,
  deleteSplitExpenseMutation,
  deleteSplitGroupMutation,
  deleteSplitMemberMutation,
  deleteSplitSettlementMutation,
  previewSplitGroupInviteMutation,
  recordSplitSettlementMutation,
  useSplitwise,
  optimisticallyInsertSplitGroup,
  optimisticallyDeleteSplitGroup,
  optimisticallyDeleteSplitExpense,
  optimisticallyInsertSplitExpense,
  optimisticallyDeleteSplitSettlement,
  optimisticallyInsertSplitSettlement,
  leaveSplitGroupMutation,
  toggleArchiveSplitGroupMutation,
  updateSplitExpenseMutation,
  updateSplitSettlementMutation,
  updateSplitGroupMutation,
  updateSplitGroupBannerMutation,
  setSplitGroupAccessRoleMutation,
} from './useSplitwise'
import { useAppMutation } from './useAppMutation'
import { useUndoableDelete } from './useUndoableDelete'
import { getCategoriesForType } from '../lib/categories'
import { clearPendingInvite, readPendingInvite, PENDING_SPLIT_INVITE_KEY } from '../lib/invites'
import { useUserCategories } from './useUserCategories'
import { todayStr } from '../lib/utils'
import { downloadCsv, toCsv } from '../lib/csv'
import { buildSplitsFromInputs } from '../lib/splitwiseMath'
import { shareLink } from '../lib/share'
import { readLocalStorage, writeLocalStorage, removeLocalStorage } from '../lib/safeStorage'
import { fromRupees, round2, toRupees } from '../lib/paise'
import {
  expenseMemberOptions,
  expensePaidOwnBill,
  isActiveMember,
  memberStatusSuffix,
  settlementMemberOptions,
} from '../lib/tripMembers'
import useWindowedList from './useWindowedList'

const BILL_PAYMENT_LOCKED = 'This expense paid one of your bills. Undo the payment in Bills first.'

const BANNERS = [
  { id: 'goa', name: 'Goa (Beaches)', src: '/banners/goa.webp' },
  { id: 'karnataka', name: 'Karnataka (Hampi)', src: '/banners/karnataka.webp' },
  { id: 'kerala', name: 'Kerala (Backwaters)', src: '/banners/kerala.webp' },
  { id: 'meghalaya', name: 'Waterfalls', src: '/banners/meghalaya.webp' },
  { id: 'rajasthan', name: 'Rajasthan (Palace)', src: '/banners/rajasthan.webp' },
  { id: 'uttarakhand', name: 'Himalayas', src: '/banners/uttarakhand.webp' },
  { id: 'himachal', name: 'Himachal (Mountains)', src: '/banners/himachal.webp' },
  { id: 'maharashtra', name: 'Maharashtra (Sahyadri)', src: '/banners/maharashtra.webp' },
  { id: 'tamil_nadu', name: 'Tamil Nadu (Temples)', src: '/banners/tamil_nadu.webp' },
  { id: 'punjab', name: 'Punjab (Golden Fields)', src: '/banners/punjab.webp' },
  { id: 'sikkim', name: 'Sikkim (Monasteries)', src: '/banners/sikkim.webp' },
]

const SPLIT_METHOD_OPTIONS = [
  { key: 'equal', label: 'Equal' },
  { key: 'exact', label: 'Exact' },
  { key: 'percent', label: 'Percent' },
  { key: 'shares', label: 'Shares' },
]

function memberName(member, profilesByUserId = null) {
  const direct = String(member?.display_name || '').trim()
  if (direct) return direct

  const profileName = String(
    profilesByUserId?.[member?.linked_user_id]?.display_name || ''
  ).trim()
  if (profileName) return profileName

  return 'Member'
}

function memberAvatarUrl(member, profilesByUserId = null) {
  const avatar = String(
    profilesByUserId?.[member?.linked_user_id]?.avatar_url || ''
  ).trim()
  return avatar || null
}

function memberInitial(name) {
  const label = String(name || '').trim()
  return (label[0] || 'M').toUpperCase()
}

export function defaultSplitInput() {
  return {
    enabled: true,
    exact: '',
    percent: '',
    shares: '',
  }
}

// `kosha:` prefix so sign-out's purgeUserScopedKeys() clears it.
function bannerStorageKey(groupId) {
  return `kosha:trip-banner:${groupId}`
}

const legacyBannerStorageKey = (groupId) => `kosha-trip-banner-${groupId}`

export function readBannerFromStorage(groupId) {
  if (!groupId || typeof window === 'undefined') return null
  const current = readLocalStorage(bannerStorageKey(groupId), null)
  if (current) return current
  const legacy = readLocalStorage(legacyBannerStorageKey(groupId), null)
  if (legacy) {
    writeLocalStorage(bannerStorageKey(groupId), legacy)
    removeLocalStorage(legacyBannerStorageKey(groupId))
  }
  return legacy
}

function writeBannerToStorage(groupId, bannerId) {
  if (!groupId || typeof window === 'undefined') return
  writeLocalStorage(bannerStorageKey(groupId), bannerId)
}

export function useSplitwiseLogic() {
  const { user, profile } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const navigate = useNavigate()

  const { mutateAsync: createGroupAsync } = useAppMutation(createSplitGroupMutation, { context: 'splitwise:createGroupAsync' })
  const { mutateAsync: addMemberAsync } = useAppMutation(addSplitMemberMutation, { context: 'splitwise:addMemberAsync' })
  const { mutateAsync: addExpenseAsync } = useAppMutation(addSplitExpenseMutation, { context: 'splitwise:addExpenseAsync' })
  const { mutateAsync: recordSettlementAsync } = useAppMutation(recordSplitSettlementMutation, { context: 'splitwise:settle' })
  const { mutateAsync: deleteSettlementAsync } = useAppMutation(deleteSplitSettlementMutation, { context: 'splitwise:deleteSettlementAsync' })
  const { mutateAsync: deleteExpenseAsync } = useAppMutation(deleteSplitExpenseMutation, { context: 'splitwise:deleteExpenseAsync' })
  const { mutateAsync: createGroupInviteAsync } = useAppMutation(createSplitGroupInviteMutation, { context: 'splitwise:createInvite' })
  const { mutateAsync: deleteGroupAsync } = useAppMutation(deleteSplitGroupMutation, { context: 'splitwise:deleteGroupAsync' })
  const { mutateAsync: deleteMemberAsync } = useAppMutation(deleteSplitMemberMutation, { context: 'splitwise:deleteMemberAsync' })
  const { mutateAsync: leaveGroupAsync } = useAppMutation(leaveSplitGroupMutation, { context: 'splitwise:leaveGroupAsync' })
  const { mutateAsync: toggleArchiveGroupAsync } = useAppMutation(
    ({ groupId, isArchived }) => toggleArchiveSplitGroupMutation(groupId, isArchived), 
    { context: 'splitwise:toggleArchive' }
  )

  const { mutateAsync: consumeGroupInviteAsync } = useAppMutation(consumeSplitGroupInviteMutation, { context: 'splitwise:consumeInvite' })
  const { mutateAsync: updateExpenseAsync } = useAppMutation(updateSplitExpenseMutation, { context: 'splitwise:updateExpenseAsync' })
  const { mutateAsync: updateSettlementAsync } = useAppMutation(updateSplitSettlementMutation, { context: 'splitwise:updateSettlementAsync' })
  const { mutateAsync: updateGroupAsync } = useAppMutation(updateSplitGroupMutation, { context: 'splitwise:updateGroupAsync' })
  const { mutateAsync: updateGroupBannerAsync } = useAppMutation(
    ({ groupId, bannerId }) => updateSplitGroupBannerMutation(groupId, bannerId), 
    { context: 'splitwise:updateBanner' }
  )
  const { mutateAsync: setMemberRoleAsync } = useAppMutation(setSplitGroupAccessRoleMutation, { context: 'splitwise:setMemberRoleAsync' })

  const [activeGroupId, setActiveGroupId] = useState('')
  const authUserId = user?.id || null
  const activeWalletUserId = useActiveWallet()
  const isViewingPartner = !!activeWalletUserId && !!authUserId && activeWalletUserId !== authUserId

  const {
    groups,
    members,
    groupAccessRows,
    expenses,
    settlements,
    balances,
    suggestedTransfers,
    loading,
    groupsLoading,
    error,
    loadError: splitwiseLoadError,
    refetch: retryLoad,
  } = useSplitwise({ groupId: activeGroupId, enabled: true })

  useUserCategories()
  const expenseCategoryOptions = getCategoriesForType('expense')

  // Deep-link from transaction info sheet: open a specific group
  useEffect(() => {
    const openGroupId = location.state?.openGroupId
    if (!openGroupId) return

    setActiveGroupId(openGroupId)

    const nextState = { ...(location.state || {}) }
    delete nextState.openGroupId

    navigate(
      {
        pathname: location.pathname,
        search: location.search,
        hash: location.hash,
      },
      {
        replace: true,
        state: Object.keys(nextState).length ? nextState : null,
      }
    )
  }, [location.hash, location.pathname, location.search, location.state, navigate])

  const [showCreateGroup, setShowCreateGroup] = useState(false)
  const [showAddExpense, setShowAddExpense] = useState(false)
  const [showSettlement, setShowSettlement] = useState(false)
  const [showAddMember, setShowAddMember] = useState(false)
  const [newMemberName, setNewMemberName] = useState('')

  const { pushToast, dismissToast } = useAppToast()
  const [saving, setSaving] = useState('')
  const [consumingInvite, setConsumingInvite] = useState(false)
  const [invitePreview, setInvitePreview] = useState(null)
  const [memberProfilesByUserId, setMemberProfilesByUserId] = useState({})
  const [editExpense, setEditExpense] = useState(null)
  const [editSettlement, setEditSettlement] = useState(null)

  const [showBannerPicker, setShowBannerPicker] = useState(false)
  const [savedBannerId, setSavedBannerId] = useState('goa')

  const [showEditGroup, setShowEditGroup] = useState(false)
  const [editGroupForm, setEditGroupForm] = useState({ name: '' })
  const [showArchived, setShowArchived] = useState(false)

  const groupFormObj = {
    name: '',
  }
  const [groupForm, setGroupForm] = useState(groupFormObj)

  const [expenseForm, setExpenseForm] = useState({
    description: '',
    amount: '',
    expense_date: todayStr(),
    paid_by_member_id: '',
    split_method: 'equal',
    notes: '',
    transaction_category: 'other',
  })
  const [splitInputs, setSplitInputs] = useState({})
  const actionGuard = useRef(false)
  // One ID per open sheet, so a retry after a lost response can't save twice.
  const groupDraftIdRef = useRef(null)
  const expenseDraftIdRef = useRef(null)
  const settlementDraftIdRef = useRef(null)
  useEffect(() => { if (!showCreateGroup) groupDraftIdRef.current = null }, [showCreateGroup])
  useEffect(() => { if (!showAddExpense) expenseDraftIdRef.current = null }, [showAddExpense])
  useEffect(() => { if (!showSettlement) settlementDraftIdRef.current = null }, [showSettlement])
  const expenseUndo = useUndoableDelete({
    commit: (id) => deleteExpenseAsync(id),
    restore: ({ groupId, expense }) => optimisticallyInsertSplitExpense(groupId, expense),
    onError: (err) => pushToast(toToastMessage(err, 'Could not delete expense.')),
    windowMs: 7000,
  })
  const settlementUndo = useUndoableDelete({
    commit: (id) => deleteSettlementAsync(id),
    restore: ({ groupId, settlement }) => optimisticallyInsertSplitSettlement(groupId, settlement),
    onError: (err) => pushToast(toToastMessage(err, 'Could not delete settlement.')),
    windowMs: 7000,
  })


  const [settlementForm, setSettlementForm] = useState({
    payer_member_id: '',
    payee_member_id: '',
    amount: '',
    settled_at: todayStr(),
    note: '',
  })


  useEffect(() => {
    if (groupsLoading) return
    if (!groups.length) {
      if (activeGroupId) {
        setActiveGroupId('')
      }
      return
    }

    if (activeGroupId && !groups.some((group) => group.id === activeGroupId)) {
      setActiveGroupId('')
    } else if (activeGroupId) {
      const activeGroupObj = groups.find(g => g.id === activeGroupId)
      if (activeGroupObj?.banner_id) {
        setSavedBannerId(activeGroupObj.banner_id)
      } else {
        const stored = readBannerFromStorage(activeGroupId)
        setSavedBannerId(stored || 'goa')
      }
    }
  }, [groups, groupsLoading, activeGroupId])

  const changeBanner = async (id) => {
    setSavedBannerId(id)
    if (activeGroupId) {
      writeBannerToStorage(activeGroupId, id)
      try {
        await updateGroupBannerAsync({ groupId: activeGroupId, bannerId: id })
      } catch (error) {
        console.error('Could not sync banner to database', error)
      }
    }
    setShowBannerPicker(false)
  }

  const activeBanner = useMemo(() => BANNERS.find(b => b.id === savedBannerId) || BANNERS[0], [savedBannerId])
  const visibleGroups = useMemo(
    () => groups.filter((group) => (showArchived ? group.is_archived : !group.is_archived)),
    [groups, showArchived]
  )

  const handleUpdateGroup = async () => {
    if (saving || actionGuard.current) return
    if (!editGroupForm.name.trim()) return pushToast('Name is required.')
    actionGuard.current = true
    try {
      setSaving('group-edit')
      await updateGroupAsync({ groupId: activeGroupId, name: editGroupForm.name })
      pushToast('Trip updated.')
      setShowEditGroup(false)
    } catch (error) {
      pushToast(toToastMessage(error, 'Operation failed.'))
    } finally {
      setSaving('')
      actionGuard.current = false
    }
  }

  const handleToggleArchive = async (e, groupId, currentStatus) => {
    if (e) { e.preventDefault(); e.stopPropagation(); }
    if (saving || actionGuard.current) return
    actionGuard.current = true
    setSaving('archive')
    try {
      await toggleArchiveGroupAsync({ groupId, isArchived: !currentStatus })
      if (!currentStatus) setShowEditGroup(false)
      pushToast(!currentStatus ? 'Trip archived (Read Only).' : 'Trip restored.')
    } catch (err) {
      pushToast(toToastMessage(err, 'Could not toggle archive status.'))
    } finally {
      setSaving('')
      actionGuard.current = false
    }
  }

  const handleExportLedger = () => {
    if (!expenses.length && !settlements.length) return
    const headers = ['Type', 'Date', 'Description', 'Amount', 'Paid_By', 'Paid_To']
    const rows = []
    expenses.forEach(e => {
      rows.push([
        'Expense',
        e.expense_date || '',
        e.description || '',
        e.amount || 0,
        members.find(m => m.id === e.paid_by_member_id)?.display_name || 'Unknown',
        ''
      ])
    })
    settlements.forEach(e => {
      rows.push([
        'Settlement',
        e.settled_at || '',
        'Settlement Payment',
        e.amount || 0,
        members.find(m => m.id === e.payer_member_id)?.display_name || 'Unknown',
        members.find(m => m.id === e.payee_member_id)?.display_name || 'Unknown'
      ])
    })
    const safeName = String(activeGroup?.name || 'ledger').replace(/[^a-z0-9-_]+/gi, '_').slice(0, 60)
    void downloadCsv(`kosha-trip-${safeName}.csv`, toCsv(headers, rows))
  }

  const memberById = useMemo(() => {
    const map = new Map()
    for (const member of members) {
      map.set(member.id, member)
    }
    return map
  }, [members])

  const roleByUserId = useMemo(() => {
    const map = new Map()
    for (const row of groupAccessRows || []) {
      if (row?.user_id) {
        map.set(row.user_id, row.role || 'viewer')
      }
    }
    return map
  }, [groupAccessRows])

  const accountDisplayName = useMemo(() => {
    const profileName = String(profile?.display_name || '').trim()
    if (profileName) return profileName

    const fullName = String(user?.user_metadata?.full_name || '').trim()
    if (fullName) return fullName

    const email = String(user?.email || '').trim()
    if (email.includes('@')) return email.split('@')[0]

    return 'My Account'
  }, [profile?.display_name, user?.user_metadata?.full_name, user?.email])

  useEffect(() => {
    const linkedUserIds = [...new Set(
      (members || []).map((member) => member?.linked_user_id).filter(Boolean)
    )]

    if (!activeGroupId || !linkedUserIds.length) {
      setMemberProfilesByUserId((prev) => (Object.keys(prev).length ? {} : prev))
      return
    }

    let cancelled = false

    async function loadMemberProfiles() {
      const { data, error: profileError } = await supabase.rpc('split_group_member_profiles', {
        p_group_id: activeGroupId,
      })

      if (cancelled || profileError) return

      const next = {}
      for (const row of data || []) {
        if (row?.user_id) {
          next[row.user_id] = row
        }
      }
      setMemberProfilesByUserId(next)
    }

    void loadMemberProfiles()
    return () => {
      cancelled = true
    }
  }, [members, activeGroupId])

  const resolveMemberName = (member, { withStatus = true } = {}) => {
    const base = memberName(member, memberProfilesByUserId)
    return withStatus ? `${base}${memberStatusSuffix(member)}` : base
  }
  const resolveMemberAvatar = (member) => memberAvatarUrl(member, memberProfilesByUserId)

  const selfMember = useMemo(
    () => findSelfMember(members, authUserId),
    [members, authUserId]
  )

  const selfNet = useMemo(() => {
    if (!selfMember?.id) return 0
    const row = balances.find((entry) => entry?.member?.id === selfMember.id)
    return round2(row?.net || 0)
  }, [balances, selfMember])

  const totalExpenses = useMemo(() => {
    const totalP = (expenses || []).reduce((sum, expense) => sum + fromRupees(expense?.amount), 0n)
    return toRupees(totalP)
  }, [expenses])

  const groupStats = useMemo(() => {
    let adminActive = 0
    let adminArchived = 0
    let memberActive = 0
    let memberArchived = 0

    groups.forEach((group) => {
      const isAdmin = group.my_role === 'admin'
      if (isAdmin) {
        if (group.is_archived) adminArchived++
        else adminActive++
      } else {
        if (group.is_archived) memberArchived++
        else memberActive++
      }
    })

    return { adminActive, adminArchived, memberActive, memberArchived }
  }, [groups])

  const loadError = splitwiseLoadError || null
  const activeGroup = groups.find((group) => group.id === activeGroupId) || null

  const activeMembers = useMemo(() => (members || []).filter(isActiveMember), [members])
  const expenseMembers = useMemo(() => expenseMemberOptions(members, editExpense), [members, editExpense])
  const settlementMembers = useMemo(
    () => settlementMemberOptions(members, balances, editSettlement),
    [members, balances, editSettlement]
  )

  useEffect(() => {
    if (!members.length) {
      setExpenseForm((prev) => (prev.paid_by_member_id ? { ...prev, paid_by_member_id: '' } : prev))
      setSettlementForm((prev) => {
        if (!prev.payer_member_id && !prev.payee_member_id) return prev
        return { ...prev, payer_member_id: '', payee_member_id: '' }
      })
      setSplitInputs((prev) => (Object.keys(prev).length ? {} : prev))
      return
    }

    const preferredPayer = activeMembers.find((member) => member.linked_user_id === authUserId)?.id || activeMembers[0]?.id || ''
    const preferredPayee = activeMembers.find((member) => member.linked_user_id !== authUserId)?.id || activeMembers[0]?.id || ''

    setExpenseForm((prev) => {
      const nextPaidBy = prev.paid_by_member_id && expenseMembers.some((member) => member.id === prev.paid_by_member_id)
        ? prev.paid_by_member_id
        : preferredPayer
      if (nextPaidBy === prev.paid_by_member_id) return prev
      return {
        ...prev,
        paid_by_member_id: nextPaidBy,
      }
    })

    setSettlementForm((prev) => {
      const nextPayer = prev.payer_member_id && settlementMembers.some((member) => member.id === prev.payer_member_id)
        ? prev.payer_member_id
        : preferredPayer
      const nextPayee = prev.payee_member_id && settlementMembers.some((member) => member.id === prev.payee_member_id)
        ? prev.payee_member_id
        : preferredPayee
      if (nextPayer === prev.payer_member_id && nextPayee === prev.payee_member_id) return prev
      return {
        ...prev,
        payer_member_id: nextPayer,
        payee_member_id: nextPayee,
      }
    })

    setSplitInputs((prev) => {
      const next = {}
      const memberIds = new Set()
      const activeMemberIds = new Set(activeMembers.map((member) => member.id))
      let changed = false

      for (const member of members) {
        memberIds.add(member.id)
        if (prev[member.id]) {
          next[member.id] = prev[member.id]
        } else {
          next[member.id] = activeMemberIds.has(member.id) ? defaultSplitInput() : { ...defaultSplitInput(), enabled: false }
          changed = true
        }
      }

      if (!changed) {
        for (const memberId of Object.keys(prev)) {
          if (!memberIds.has(memberId)) {
            changed = true
            break
          }
        }
      }

      return changed ? next : prev
    })
  }, [members, authUserId, activeMembers, expenseMembers, settlementMembers])

  const isGroupAdmin = !!activeGroup && !isViewingPartner && activeGroup.my_role === 'admin'
  // If a group is archived, NO ONE can manage expenses/members unless they unarchive it first
  const canManageGroup = !!activeGroup && !activeGroup.is_archived && !isViewingPartner && (activeGroup.my_role === 'admin' || activeGroup.my_role === 'member')
  const isViewOnly = isViewingPartner || (!!activeGroup && !canManageGroup)
  const inviteTokenFromQuery = String(searchParams.get('splitInvite') || '').trim()

  const previewAttemptRef = useRef('')

  const clearPendingSplitInviteToken = useCallback(() => {
    clearPendingInvite(PENDING_SPLIT_INVITE_KEY)

    if (inviteTokenFromQuery) {
      const next = new URLSearchParams(searchParams)
      next.delete('splitInvite')
      setSearchParams(next, { replace: true })
    }
  }, [inviteTokenFromQuery, searchParams, setSearchParams])

  useEffect(() => {
    let inviteToken = inviteTokenFromQuery
    if (!inviteToken) {
      inviteToken = String(readPendingInvite(PENDING_SPLIT_INVITE_KEY) || '').trim()
    }
    if (!inviteToken || consumingInvite || invitePreview?.token === inviteToken) return
    if (previewAttemptRef.current === inviteToken) return
    previewAttemptRef.current = inviteToken

    previewSplitGroupInviteMutation(inviteToken)
      .then((preview) => {
        if (previewAttemptRef.current !== inviteToken) return
        setInvitePreview({
          token: inviteToken,
          groupId: preview.group_id,
          groupName: preview.group_name,
          invitedRole: preview.invited_role || 'viewer',
        })
      })
      .catch((previewError) => {
        if (previewAttemptRef.current !== inviteToken) return
        pushToast(toToastMessage(previewError, 'Could not open shared group invite.'))
        // Only discard the pending invite token on permanent invalid/expired/used errors;
        // keep it across transient network/offline failures so retry works.
        const msg = String(previewError?.message || '')
        const isPermanent = /not found|already used|expired|invalid|unavailable|archived/i.test(msg)
        if (isPermanent) clearPendingSplitInviteToken()
      })
  }, [inviteTokenFromQuery, consumingInvite, invitePreview?.token, clearPendingSplitInviteToken, pushToast])

  function closeSheets() {
    if (saving || actionGuard.current) return
    setShowCreateGroup(false)
    setShowAddExpense(false)
    setShowSettlement(false)
    setShowAddMember(false)
    setShowEditGroup(false)
    setShowBannerPicker(false)
    setEditExpense(null)
    setEditSettlement(null)
    setGroupForm({ name: '' })
    setNewMemberName('')
    setSettlementForm((prev) => ({
      ...prev,
      amount: '',
      settled_at: todayStr(),
      note: '',
    }))
  }

  async function handleCreateGroup() {
    if (saving || actionGuard.current) return
    const name = String(groupForm.name || '').trim()

    if (!name) {
      pushToast('Group name is required.')
      return
    }

    actionGuard.current = true
    setSaving('group')
    try {
      groupDraftIdRef.current ||= crypto.randomUUID()
      const created = await createGroupAsync({ name, selfDisplayName: accountDisplayName, id: groupDraftIdRef.current })
      optimisticallyInsertSplitGroup({ ...created, my_role: 'admin' }, activeWalletUserId)
      setActiveGroupId(created.id)
      setGroupForm({ name: '' })
      setShowCreateGroup(false)
    } catch (createError) {
      pushToast(toToastMessage(createError, 'Could not create group.'))
    } finally {
      setSaving('')
      actionGuard.current = false
    }
  }

  async function handleCreateGroupInvite() {
    if (!activeGroupId || !isGroupAdmin || saving || actionGuard.current) return

    actionGuard.current = true
    setSaving('group-invite')
    try {
      const invite = await createGroupInviteAsync({ groupId: activeGroupId, id: crypto.randomUUID() })
      const url = `${window.location.origin}/splitwise/join/${invite.token}`

      const result = await shareLink({
        title: 'Join Trip on Kosha',
        text: 'This invite link works for one person. Ask me for another if someone else needs to join.',
        url: url,
      })

      if (result.success) {
        pushToast(result.method === 'share'
          ? 'One-time link shared. Tap Invite again for each person.'
          : 'One-time link copied. Tap Invite again for each person.')
      } else if (!result.aborted) {
        pushToast(`One-time link (one person only): ${url}`)
      }
    } catch (inviteError) {
      pushToast(toToastMessage(inviteError, 'Could not create group invite.'))
    } finally {
      setSaving('')
      actionGuard.current = false
    }
  }

  function handleSettleUpClick() {
    if (!canManageGroup) return
    resetSettlementForm()

    // Find if the current user owes something in the suggested transfers
    const myDebt = suggestedTransfers.find(t => t.from?.linked_user_id === authUserId)
    if (myDebt) {
      applySuggestedTransfer(myDebt)
      return
    }

    // Fallback: just open the sheet if no specific debt detected
    setShowSettlement(true)
  }

  async function handleConfirmInviteJoin() {
    if (!invitePreview?.token || consumingInvite) return

    setConsumingInvite(true)
    let clearToken = false
    try {
      const joinedGroup = await consumeGroupInviteAsync(invitePreview.token)
      clearToken = true
      if (joinedGroup?.id) setActiveGroupId(joinedGroup.id)
      pushToast(`Joined ${joinedGroup?.name || invitePreview.groupName} as ${accountDisplayName}.`)
    } catch (consumeError) {
      pushToast(toToastMessage(consumeError, 'Could not join shared group invite.'))
      const msg = String(consumeError?.message || '')
      if (/not found|already used|expired|invalid|archived/i.test(msg)) clearToken = true
    } finally {
      setConsumingInvite(false)
      if (clearToken) {
        setInvitePreview(null)
        clearPendingSplitInviteToken()
      }
    }
  }

  function handleDismissInvitePreview() {
    if (consumingInvite) return
    setInvitePreview(null)
    clearPendingSplitInviteToken()
  }

  async function handleDeleteGroup() {
    if (!activeGroupId || !isGroupAdmin || saving || actionGuard.current) return

    const groupId = activeGroupId
    actionGuard.current = true
    setSaving('group-delete')
    try {
      await deleteGroupAsync(groupId)
      optimisticallyDeleteSplitGroup(groupId, activeWalletUserId)
      pushToast('Trip deleted.')
      setActiveGroupId('')
      setShowEditGroup(false)
      setShowCreateGroup(false)
      setShowAddExpense(false)
      setShowSettlement(false)
      setShowAddMember(false)
      setShowBannerPicker(false)
    } catch (deleteError) {
      pushToast(toToastMessage(deleteError, 'Could not delete group.'))
    } finally {
      setSaving('')
      actionGuard.current = false
    }
  }

  async function handleSetMemberRole(member, role) {
    if (!isGroupAdmin || activeGroup?.is_archived) {
      pushToast('Only admins can change member roles.')
      return
    }

    if (!activeGroupId || !member?.linked_user_id) return

    setSaving(`member-role-${member.id}`)
    try {
      await setMemberRoleAsync({
        groupId: activeGroupId,
        memberUserId: member.linked_user_id,
        role,
      })
      pushToast(role === 'admin' ? 'Member promoted to admin.' : role === 'member' ? 'Changed to member.' : 'Changed to viewer.')
    } catch (roleError) {
      pushToast(toToastMessage(roleError, 'Could not update member role.'))
    } finally {
      setSaving('')
    }
  }

  const [confirmState, setConfirmState] = useState({ open: false, kind: null, memberId: null })

  function dismissConfirm() {
    if (saving) return
    setConfirmState((prev) => ({ ...prev, open: false }))
  }

  async function executeDeleteMember(memberId) {
    if (!isGroupAdmin || activeGroup?.is_archived || saving) return
    setSaving(`delete-${memberId}`)
    try {
      await deleteMemberAsync(memberId)
      pushToast('Member removed.')
      setConfirmState((prev) => ({ ...prev, open: false }))
    } catch (err) {
      pushToast(toToastMessage(err, 'Could not remove member.'))
    } finally {
      setSaving('')
    }
  }

  async function handleDeleteMember(memberId) {
    if (!isGroupAdmin || activeGroup?.is_archived || saving) return

    const balance = balances.find((b) => b?.member?.id === memberId)
    if (balance && Math.abs(round2(balance.net || 0)) >= 0.01) {
      pushToast('This member still has an unsettled balance. Settle up first.')
      return
    }
    setConfirmState({ open: true, kind: 'remove-member', memberId })
  }

  async function executeLeaveGroup() {
    if (!activeGroupId || saving || actionGuard.current || isViewingPartner) return
    const groupId = activeGroupId
    actionGuard.current = true
    setSaving('group-leave')
    try {
      await leaveGroupAsync(groupId)
      optimisticallyDeleteSplitGroup(groupId, activeWalletUserId)
      pushToast('Left group.')
      setConfirmState((prev) => ({ ...prev, open: false }))
      setActiveGroupId('')
      setShowEditGroup(false)
      setShowCreateGroup(false)
      setShowAddExpense(false)
      setShowSettlement(false)
      setShowAddMember(false)
      setShowBannerPicker(false)
    } catch (err) {
      pushToast(toToastMessage(err, 'Could not leave group.'))
    } finally {
      setSaving('')
      actionGuard.current = false
    }
  }

  async function handleLeaveGroup() {
    if (!activeGroupId || saving || actionGuard.current || isViewingPartner) return

    if (activeMembers.length <= 1) {
      setConfirmState({ open: true, kind: 'delete-last-member-group', memberId: null })
      return
    }

    const otherAdmins = groupAccessRows.filter((row) => row.role === 'admin' && row.user_id !== authUserId)
    if (isGroupAdmin && otherAdmins.length === 0) {
      pushToast('You’re the only admin. Tap “Make Admin” next to another member first, or delete the trip.', { duration: 6000 })
      return
    }

    if (Math.abs(selfNet) >= 0.01) {
      pushToast('Settle your balance in this trip before leaving.')
      return
    }

    setConfirmState({ open: true, kind: 'leave-group', memberId: null })
  }

  async function executePendingConfirm() {
    if (!confirmState.open || saving) return
    if (confirmState.kind === 'remove-member' && confirmState.memberId) {
      await executeDeleteMember(confirmState.memberId)
    } else if (confirmState.kind === 'delete-last-member-group') {
      setConfirmState((prev) => ({ ...prev, open: false }))
      await handleDeleteGroup()
    } else if (confirmState.kind === 'leave-group') {
      await executeLeaveGroup()
    }
  }

  async function handleAddMember() {
    if (!isGroupAdmin || saving || actionGuard.current) return
    const name = String(newMemberName || '').trim()
    if (!name) {
      pushToast('Name is required.')
      return
    }
    const nameTaken = `Someone in this trip is already called ${name}. Use a different name.`
    if (activeMembers.some((member) => String(member.display_name || '').trim().toLowerCase() === name.toLowerCase())) {
      pushToast(nameTaken)
      return
    }

    actionGuard.current = true
    setSaving('add-member')
    try {
      await addMemberAsync({ groupId: activeGroupId, displayName: name })
      pushToast('Member added.')
      setShowAddMember(false)
      setNewMemberName('')
    } catch (err) {
      pushToast(err?.code === '23505' ? nameTaken : toToastMessage(err, 'Could not add member.'))
    } finally {
      setSaving('')
      actionGuard.current = false
    }
  }

  function buildSplitsPayload(method, amount) {
    const allowedIds = new Set(expenseMembers.map((member) => member.id))
    const memberIds = members
      .filter((member) => allowedIds.has(member.id))
      .map((member) => member.id)
    return buildSplitsFromInputs(method, amount, memberIds, splitInputs)
  }

  async function handleAddExpense() {
    if (!canManageGroup || saving) {
      if (saving) return
      pushToast('You have view-only access for this group.')
      return
    }

    if (!activeGroupId) {
      pushToast('Select a group first.')
      return
    }

    const description = String(expenseForm.description || '').trim()
    const amount = round2(expenseForm.amount)

    if (!description) {
      pushToast('Expense description is required.')
      return
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      pushToast('Expense amount must be positive.')
      return
    }
    if (!expenseForm.paid_by_member_id) {
      pushToast('Select who paid for this expense.')
      return
    }
    if (editExpense && expensePaidOwnBill(editExpense, authUserId)
      && (amount !== round2(editExpense.amount) || expenseForm.paid_by_member_id !== editExpense.paid_by_member_id)) {
      pushToast(BILL_PAYMENT_LOCKED)
      return
    }

    let splits
    try {
      splits = buildSplitsPayload(expenseForm.split_method, amount)
    } catch (splitError) {
      pushToast(toToastMessage(splitError, 'Invalid split configuration.'))
      return
    }

    if (actionGuard.current) return
    actionGuard.current = true

    setSaving(editExpense ? 'expense-edit' : 'expense')
    try {
      if (editExpense) {
        // Atomic edit: a single RPC updates the expense, its splits, and the
        // linked transaction in one Postgres transaction. The old
        // delete-then-create path could permanently drop the original if the
        // re-create failed.
        await updateExpenseAsync({
          expenseId: editExpense.id,
          groupId: activeGroupId,
          paidByMemberId: expenseForm.paid_by_member_id,
          description,
          amount,
          expenseDate: expenseForm.expense_date,
          splitMethod: expenseForm.split_method,
          notes: expenseForm.notes,
          splits,
          transactionCategory: expenseForm.transaction_category,
        })
      } else {
        await addExpenseAsync({
          groupId: activeGroupId,
          paidByMemberId: expenseForm.paid_by_member_id,
          description,
          amount,
          expenseDate: expenseForm.expense_date,
          splitMethod: expenseForm.split_method,
          notes: expenseForm.notes,
          splits,
          transactionCategory: expenseForm.transaction_category,
          id: (expenseDraftIdRef.current ||= crypto.randomUUID()),
        })
      }

      setExpenseForm((prev) => ({
        ...prev,
        description: '',
        amount: '',
        notes: '',
        transaction_category: 'other',
      }))
      setShowAddExpense(false)
      setEditExpense(null)
      pushToast(editExpense ? 'Expense updated.' : 'Expense added.')
    } catch (expenseError) {
      pushToast(toToastMessage(expenseError, 'Could not save expense.'))
    } finally {
      setSaving('')
      actionGuard.current = false
    }
  }

  async function handleRecordSettlement() {
    if (!canManageGroup || saving) {
      if (saving) return
      pushToast('You have view-only access for this group.')
      return
    }

    if (!activeGroupId) {
      pushToast('Select a group first.')
      return
    }

    const amount = round2(settlementForm.amount)
    if (!settlementForm.payer_member_id || !settlementForm.payee_member_id) {
      pushToast('Select both payer and payee.')
      return
    }
    if (settlementForm.payer_member_id === settlementForm.payee_member_id) {
      pushToast('Payer and payee cannot be the same.')
      return
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      pushToast('Settlement amount must be positive.')
      return
    }

    if (actionGuard.current) return
    actionGuard.current = true

    const isEdit = !!editSettlement
    setSaving(isEdit ? 'settlement-edit' : 'settlement')
    try {
      if (isEdit) {
        await updateSettlementAsync({
          settlementId: editSettlement.id,
          payerMemberId: settlementForm.payer_member_id,
          payeeMemberId: settlementForm.payee_member_id,
          amount,
          settledAt: settlementForm.settled_at,
          note: settlementForm.note,
        })
      } else {
        await recordSettlementAsync({
          groupId: activeGroupId,
          payerMemberId: settlementForm.payer_member_id,
          payeeMemberId: settlementForm.payee_member_id,
          amount,
          settledAt: settlementForm.settled_at,
          note: settlementForm.note,
          id: (settlementDraftIdRef.current ||= crypto.randomUUID()),
        })
      }
      setSettlementForm((prev) => ({
        ...prev,
        amount: '',
        settled_at: todayStr(),
        note: '',
      }))
      setShowSettlement(false)
      setEditSettlement(null)
      pushToast(isEdit ? 'Settlement updated.' : 'Settlement recorded.')
    } catch (settlementError) {
      pushToast(toToastMessage(settlementError, isEdit ? 'Could not update settlement.' : 'Could not record settlement.'))
    } finally {
      setSaving('')
      actionGuard.current = false
    }
  }

  function openAddExpense() {
    if (!canManageGroup) return
    const payer = activeMembers.find((member) => member.linked_user_id === authUserId)?.id || activeMembers[0]?.id || ''
    setEditExpense(null)
    setExpenseForm({
      description: '',
      amount: '',
      expense_date: todayStr(),
      paid_by_member_id: payer,
      split_method: 'equal',
      notes: '',
      transaction_category: 'other',
    })
    const activeIds = new Set(activeMembers.map((member) => member.id))
    const nextSplits = {}
    members.forEach((member) => {
      nextSplits[member.id] = { ...defaultSplitInput(), enabled: activeIds.has(member.id) }
    })
    setSplitInputs(nextSplits)
    setShowAddExpense(true)
  }

  function resetSettlementForm() {
    const payer = activeMembers.find((member) => member.linked_user_id === authUserId)?.id || activeMembers[0]?.id || ''
    const payee = activeMembers.find((member) => member.linked_user_id !== authUserId)?.id || activeMembers[0]?.id || ''
    setEditSettlement(null)
    setSettlementForm({ payer_member_id: payer, payee_member_id: payee, amount: '', settled_at: todayStr(), note: '' })
  }

  function openEditExpense(expense) {
    if (!canManageGroup) return
    setEditExpense(expense)
    setExpenseForm({
      description: expense.description || '',
      amount: String(expense.amount || ''),
      expense_date: expense.expense_date || todayStr(),
      paid_by_member_id: expense.paid_by_member_id || '',
      split_method: expense.split_method || 'equal',
      notes: expense.notes || '',
      transaction_category: expense.transactions?.category || '',
    })

    const nextSplits = {}
    members.forEach((m) => {
      const split = expense.split_expense_splits?.find((s) => s.member_id === m.id)
      nextSplits[m.id] = {
        enabled: !!split,
        exact: split?.share ? String(split.share) : '',
        percent: split?.percent ? String(split.percent) : '',
        shares: split?.shares ? String(split.shares) : '',
      }
    })
    setSplitInputs(nextSplits)
    setShowAddExpense(true)
  }

  function openEditSettlement(s) {
    if (!canManageGroup) return
    setEditSettlement(s)
    setSettlementForm({
      payer_member_id: s.payer_member_id || '',
      payee_member_id: s.payee_member_id || '',
      amount: String(s.amount || ''),
      settled_at: s.settled_at || todayStr(),
      note: s.note || '',
    })
    setShowSettlement(true)
  }


  async function handleDeleteExpense(expenseId) {
    if (!canManageGroup) {
      pushToast('You have view-only access for this group.')
      return
    }
    if (!expenseId) return

    const expense = expenses.find(e => e.id === expenseId)
    if (!expense) return
    if (expensePaidOwnBill(expense, authUserId)) {
      pushToast(BILL_PAYMENT_LOCKED)
      return
    }

    const gid = activeGroupId
    optimisticallyDeleteSplitExpense(gid, expenseId)

    const splitCount = expense.split_expense_splits?.length ?? 0
    const toastId = pushToast(splitCount > 1 ? 'Expense deleted. Other members keep their own entries.' : 'Expense deleted.', {
      action: () => { expenseUndo.undo(expenseId) },
      actionLabel: 'Undo',
      duration: 7500,
    })
    expenseUndo.schedule(expenseId, { groupId: gid, expense }, () => dismissToast(toastId))
  }

  async function handleDeleteSettlement(settlementId) {
    if (!canManageGroup) {
      pushToast('You have view-only access for this group.')
      return
    }
    if (!settlementId) return

    const settlement = settlements.find(s => s.id === settlementId)
    if (!settlement) return

    const gid = activeGroupId
    optimisticallyDeleteSplitSettlement(gid, settlementId)

    const toastId = pushToast('Settlement deleted.', {
      action: () => { settlementUndo.undo(settlementId) },
      actionLabel: 'Undo',
      duration: 7500,
    })
    settlementUndo.schedule(settlementId, { groupId: gid, settlement }, () => dismissToast(toastId))
  }


  function applySuggestedTransfer(transfer) {
    if (!canManageGroup) return
    if (!transfer?.from?.id || !transfer?.to?.id || !transfer?.amount) return
    setEditSettlement(null)
    setSettlementForm({
      payer_member_id: transfer.from.id,
      payee_member_id: transfer.to.id,
      amount: String(round2(transfer.amount)),
      settled_at: todayStr(),
      note: '',
    })
    setShowSettlement(true)
  }

  const methodLabel = useMemo(() => {
    const found = SPLIT_METHOD_OPTIONS.find((option) => option.key === expenseForm.split_method)
    return found?.label || 'Equal'
  }, [expenseForm.split_method])

  const transactions = useMemo(() => {
    const list = [
      ...(expenses || []).map(e => ({ ...e, type: 'expense', sortValue: new Date(e.expense_date || e.created_at).getTime() })),
      ...(settlements || []).map(s => ({ ...s, type: 'settlement', sortValue: new Date(s.settled_at || s.created_at).getTime() }))
    ]
    return list.sort((a, b) => {
      if (b.sortValue !== a.sortValue) return b.sortValue - a.sortValue
      const createdDiff = new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
      if (createdDiff !== 0) return createdDiff
      return String(b.id || '').localeCompare(String(a.id || ''))
    })
  }, [expenses, settlements])

  const memberSpendingStats = useMemo(() => {
    if (!activeMembers.length) return []
    const totalExpensesP = fromRupees(totalExpenses)
    return activeMembers.map(member => {
      const spentP = (expenses || [])
        .filter(e => e.paid_by_member_id === member.id)
        .reduce((sum, e) => sum + fromRupees(e.amount), 0n)
      const spent = toRupees(spentP)
      const percent = totalExpensesP > 0n ? (Number(spentP) / Number(totalExpensesP)) * 100 : 0
      return { member, spent, percent }
    })
  }, [activeMembers, expenses, totalExpenses])

  const {
    containerRef: txnsListRef,
    startIndex: txnsStartIndex,
    endIndex: txnsEndIndex,
    topPadding: txnsTopPadding,
    bottomPadding: txnsBottomPadding,
    measureElement: measureTxnElement,
  } = useWindowedList({
    count: transactions.length,
    estimateSize: 76,
    overscan: 10,
    enabled: false,
    resetKey: `${activeGroupId}`,
  })

  const renderedTransactions = useMemo(
    () => transactions.slice(txnsStartIndex, txnsEndIndex),
    [transactions, txnsStartIndex, txnsEndIndex]
  )

  return {
    activeGroupId, setActiveGroupId, groups, members, expenses, settlements, balances, suggestedTransfers, loading, groupsLoading, error,
    loadError, retryLoad, activeGroup, activeMembers, expenseMembers, settlementMembers, isGroupAdmin, canManageGroup, isViewOnly, isViewingPartner, methodLabel,
    showCreateGroup, setShowCreateGroup, showAddExpense, setShowAddExpense, showSettlement, setShowSettlement, showAddMember, setShowAddMember,
    newMemberName, setNewMemberName, saving, consumingInvite, invitePreview, editExpense, setEditExpense, editSettlement, setEditSettlement,
    showBannerPicker, setShowBannerPicker, savedBannerId, setSavedBannerId, showEditGroup, setShowEditGroup, editGroupForm, setEditGroupForm,
    showArchived, setShowArchived, groupForm, setGroupForm, expenseForm, setExpenseForm, splitInputs, setSplitInputs, settlementForm, setSettlementForm,
    accountDisplayName, activeBanner, visibleGroups, groupStats, totalExpenses, selfNet, selfMember, expenseCategoryOptions,
    changeBanner, handleUpdateGroup, handleToggleArchive, handleExportLedger, closeSheets, handleCreateGroup, handleCreateGroupInvite,
    handleSettleUpClick, handleConfirmInviteJoin, handleDismissInvitePreview, handleDeleteGroup, handleSetMemberRole, handleDeleteMember,
    handleLeaveGroup, handleAddMember, handleAddExpense, handleDeleteExpense, handleRecordSettlement, handleDeleteSettlement,
    applySuggestedTransfer,
    resolveMemberName, resolveMemberAvatar, memberInitial, BANNERS, SPLIT_METHOD_OPTIONS,
    activeWalletUserId, authUserId,
    roleByUserId, memberById, openAddExpense, openEditExpense, openEditSettlement, memberSpendingStats, txnsListRef,
    txnsTopPadding, txnsBottomPadding, measureTxnElement, renderedTransactions, txnsStartIndex,
    transactions, confirmState, dismissConfirm, executePendingConfirm
  }
}

import { useState, useEffect } from 'react'
import GroupList from '../components/splitwise/GroupList'
import ActiveGroupView from '../components/splitwise/ActiveGroupView'
import { round2, fetchSplitGroupOthersEntryCount } from '../hooks/useSplitwise'
import LoadErrorCard from '../components/common/LoadErrorCard'
import { useSplitwiseLogic, readBannerFromStorage, defaultSplitInput } from '../hooks/useSplitwiseLogic'
import { fmtDate, fmt } from '../lib/utils'

import { Plus, LinkSimple, CaretLeft, SlidersHorizontal, Archive, ArrowUUpLeft } from '@phosphor-icons/react'
import PageHeaderPage from '../components/layout/PageHeaderPage'
import Input from '../components/ui/Input'
import Select from '../components/ui/Select'
import Button from '../components/ui/Button'
import PixelDatePicker from '../components/ui/PixelDatePicker'
import EmptyState from '../components/common/EmptyState'
import SkeletonLayout from '../components/common/SkeletonLayout'
import Sheet from '../components/ui/Sheet'
import PartnerViewBanner from '../components/common/PartnerViewBanner'
export default function Splitwise() {
  const {
    activeGroupId, setActiveGroupId, groups, members, expenses, settlements, groupsLoading,
    loadError, retryLoad, activeGroup, expenseMembers, settlementMembers, isGroupAdmin, canManageGroup, isViewOnly, isViewingPartner, methodLabel,
    showCreateGroup, setShowCreateGroup, showAddExpense, showSettlement, showAddMember, setShowAddMember,
    newMemberName, setNewMemberName, saving, consumingInvite, invitePreview, editExpense, setEditExpense, editSettlement, setEditSettlement,
    showBannerPicker, setShowBannerPicker, savedBannerId, showEditGroup, setShowEditGroup, editGroupForm, setEditGroupForm,
    showArchived, setShowArchived, groupForm, setGroupForm, expenseForm, setExpenseForm, splitInputs, setSplitInputs, settlementForm, setSettlementForm,
    accountDisplayName, activeBanner, visibleGroups, groupStats, totalExpenses, selfNet, expenseCategoryOptions,
    changeBanner, handleUpdateGroup, handleToggleArchive, handleExportLedger, closeSheets, handleCreateGroup, handleCreateGroupInvite,
    handleSettleUpClick, handleConfirmInviteJoin, handleDismissInvitePreview, handleDeleteGroup, handleSetMemberRole, handleDeleteMember,
    handleLeaveGroup, handleAddMember, handleAddExpense, handleDeleteExpense, handleRecordSettlement, handleDeleteSettlement,
    resolveMemberName, resolveMemberAvatar, memberInitial, BANNERS, SPLIT_METHOD_OPTIONS, authUserId,
    balances, suggestedTransfers, loading, applySuggestedTransfer, memberById, openAddExpense, openEditExpense,
    openEditSettlement, memberSpendingStats, roleByUserId, txnsListRef, txnsTopPadding, txnsBottomPadding,
    measureTxnElement, renderedTransactions, txnsStartIndex, transactions,
    confirmState, dismissConfirm, executePendingConfirm
  } = useSplitwiseLogic()

  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [othersEntryCount, setOthersEntryCount] = useState(null)
  useEffect(() => {
    setDeleteConfirmText('')
    setOthersEntryCount(null)
    if (!showEditGroup || !activeGroupId) return undefined
    let cancelled = false
    fetchSplitGroupOthersEntryCount(activeGroupId)
      .then((count) => { if (!cancelled) setOthersEntryCount(count) })
      .catch(() => { })
    return () => { cancelled = true }
  }, [showEditGroup, activeGroupId])

  const showLoadError = !!loadError

  return (
    <PageHeaderPage title="Splitwise">
      <div className="page-stack">
      {!(showLoadError && !activeGroup) && (
        <div>
          {activeGroup ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    closeSheets()
                    setActiveGroupId('')
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-ink-3 whitespace-nowrap"
                >
                  <CaretLeft size={13} /> All groups
                </button>

                <div className="flex shrink-0 items-center gap-1.5">
                  {isGroupAdmin && !!activeGroupId && !activeGroup?.is_archived && (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<LinkSimple size={13} />}
                      onClick={() => { void handleCreateGroupInvite() }}
                      loading={saving === 'group-invite'}
                    >
                      Invite
                    </Button>
                  )}

                  {isGroupAdmin && !!activeGroupId && (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<SlidersHorizontal size={13} />}
                      onClick={() => {
                        setEditGroupForm({ name: activeGroup.name })
                        setShowEditGroup(true)
                      }}
                    >
                      Settings
                    </Button>
                  )}

                  {!!activeGroupId && !activeGroup?.is_archived && !isViewingPartner && (
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => { void handleLeaveGroup() }}
                      loading={saving === 'group-leave'}
                    >
                      Leave
                    </Button>
                  )}
                </div>
              </div>
              <p className="truncate text-[18px] font-bold text-ink leading-tight">{activeGroup.name}</p>
            </div>
          ) : (
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-ink-3">Split groups</p>
                <p className="mt-1 text-[15px] font-semibold text-ink">
                  {(() => {
                    const activeCount = groups.filter(g => !g.is_archived).length
                    return activeCount ? `${activeCount} active group${activeCount === 1 ? '' : 's'}` : 'Start your first group'
                  })()}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {!activeGroupId && !isViewingPartner && (
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Plus size={14} />}
                    onClick={() => setShowCreateGroup(true)}
                  >
                    Group
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {activeGroup && (
        <p className={`mb-3 text-[11px] ${activeGroup.is_archived ? 'text-warning-text font-medium' : isViewOnly ? 'text-warning-text' : 'text-ink-3'}`}>
          {activeGroup.is_archived
            ? 'This trip is archived and read-only.'
            : isViewOnly
              ? 'View-only group access. Ask an admin to make changes.'
              : isGroupAdmin
                ? 'You can manage this group as admin.'
                : 'You can add expenses and settlements in this group.'}
        </p>
      )}

      {showLoadError ? (
        <LoadErrorCard title={activeGroup ? 'Couldn’t load this trip' : 'Couldn’t load your trips'} onRetry={retryLoad} />
      ) : groupsLoading ? (
        <SkeletonLayout
          className="space-y-3"
          sections={[
            { type: 'block', height: 'h-[96px]' },
            { type: 'block', height: 'h-[96px]' },
            { type: 'block', height: 'h-[120px]' },
          ]}
        />
      ) : groups.length === 0 ? (
        <EmptyState
          className="py-10"
          imageUrl="/illustrations/splitwise_group.webp"
          title="No split group yet"
          description={isViewingPartner ? "Split groups aren't shared between linked wallets. Switch to your own wallet to see yours." : "Create a group, invite Kosha users, and split expenses together."}
          actionLabel={isViewingPartner ? undefined : "Create group"}
          onAction={isViewingPartner ? undefined : () => setShowCreateGroup(true)}
        />
      ) : !activeGroup ? (
          <GroupList
            groupStats={groupStats}
            showArchived={showArchived}
            setShowArchived={setShowArchived}
            visibleGroups={visibleGroups}
            authUserId={authUserId}
            BANNERS={BANNERS}
            readBannerFromStorage={readBannerFromStorage}
            setActiveGroupId={setActiveGroupId}
            fmtDate={fmtDate}
            _isViewingPartner={isViewingPartner}
          />
      ) : (
          <ActiveGroupView
            activeGroup={activeGroup}
            activeBanner={activeBanner}
            canManageGroup={canManageGroup}
            isGroupAdmin={isGroupAdmin}
            setShowBannerPicker={setShowBannerPicker}
            setShowEditGroup={setShowEditGroup}
            setEditGroupForm={setEditGroupForm}
            handleExportLedger={handleExportLedger}
            handleCreateGroupInvite={handleCreateGroupInvite}
            setShowAddMember={setShowAddMember}
            members={members}
            resolveMemberAvatar={resolveMemberAvatar}
            memberInitial={memberInitial}
            resolveMemberName={resolveMemberName}
            handleDeleteMember={handleDeleteMember}
            handleSetMemberRole={handleSetMemberRole}
            authUserId={authUserId}
            selfNet={selfNet}
            handleSettleUpClick={handleSettleUpClick}
            openAddExpense={openAddExpense}
            totalExpenses={totalExpenses}
            expenses={expenses}
            settlements={settlements}
            editExpense={editExpense}
            setEditExpense={setEditExpense}
            setExpenseForm={setExpenseForm}
            setSplitInputs={setSplitInputs}
            defaultSplitInput={defaultSplitInput}
            handleDeleteExpense={handleDeleteExpense}
            editSettlement={editSettlement}
            setEditSettlement={setEditSettlement}
            setSettlementForm={setSettlementForm}
            handleDeleteSettlement={handleDeleteSettlement}
            saving={saving}
            balances={balances}
            roleByUserId={roleByUserId}
            fmt={fmt}
            memberSpendingStats={memberSpendingStats}
            suggestedTransfers={suggestedTransfers}
            applySuggestedTransfer={applySuggestedTransfer}
            transactions={transactions}
            loading={loading}
            txnsListRef={txnsListRef}
            txnsTopPadding={txnsTopPadding}
            renderedTransactions={renderedTransactions}
            txnsStartIndex={txnsStartIndex}
            measureTxnElement={measureTxnElement}
            memberById={memberById}
            fmtDate={fmtDate}
            openEditExpense={openEditExpense}
            openEditSettlement={openEditSettlement}
            round2={round2}
            txnsBottomPadding={txnsBottomPadding}

          />
      )}
      </div>

      <Sheet
          open={!!invitePreview}
          onClose={handleDismissInvitePreview}
          dismissOnBackdrop={!consumingInvite}
          showClose={!consumingInvite}
          title="Join Shared Trip"
          contentClassName="px-5 pt-2"
        >
                <div className="relative mb-4 overflow-hidden rounded-card">
                  <div className="h-32 w-full bg-kosha-surface-2">
                    <img
                      src={(BANNERS.find(b => b.id === (readBannerFromStorage(invitePreview?.groupId) || 'goa')) || BANNERS[0]).src}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent" />
                  </div>
                  <div className="absolute bottom-3 left-3 right-3 text-white">
                    <p className="text-[11px] opacity-80 mb-0.5 tracking-wider uppercase">Trip Invitation</p>
                    <h2 className="text-[20px] font-bold truncate leading-tight">{invitePreview?.groupName || 'Shared group'}</h2>
                  </div>
                </div>

                <div className="list-card mb-3">
                  <div className="list-row w-full">
                    <span className="text-[14px] text-ink-3">Join As</span>
                    <span className="text-[14px] text-ink font-semibold">{accountDisplayName}</span>
                  </div>
                </div>

                <p className="mb-4 text-[12px] text-ink-3">
                  You join as a member first. An admin can promote you later.
                </p>

                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    size="lg"
                    onClick={handleDismissInvitePreview}
                    disabled={consumingInvite}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    size="lg"
                    onClick={() => { void handleConfirmInviteJoin() }}
                    disabled={consumingInvite}
                    loading={consumingInvite}
                  >
                    Join Group
                  </Button>
                </div>
        </Sheet>

      <Sheet
          open={showCreateGroup}
          onClose={closeSheets}
          dismissOnBackdrop={!saving}
          showClose={!saving}
          title="Create Group"
          contentClassName="px-5 pt-2 overflow-y-auto"
        >
                <div className="mb-3"><Input label="Group Name" value={groupForm.name} onChange={(event) => setGroupForm((prev) => ({ ...prev, name: event.target.value }))} placeholder="Trip to Goa" disabled={!!saving} /></div>

                <p className="mb-4 text-[12px] text-ink-3">
                  Your Kosha account name ({accountDisplayName}) will be used automatically.
                </p>

                <Button
                  variant="primary"
                  size="xl"
                  fullWidth
                  onClick={() => { void handleCreateGroup() }}
                  disabled={!!saving}
                  loading={saving === 'group'}
                >
                  Create Group
                </Button>
        </Sheet>

      <Sheet
          open={showAddMember}
          onClose={closeSheets}
          dismissOnBackdrop={!saving}
          showClose={!saving}
          title="Add Member"
          contentClassName="px-5 pt-2 overflow-y-auto"
        >
                <div className="mb-4"><Input label="Name" value={newMemberName} onChange={(event) => setNewMemberName(event.target.value)} placeholder="Jane Doe" disabled={!!saving} /></div>

                <Button
                  variant="primary"
                  size="xl"
                  fullWidth
                  onClick={() => { void handleAddMember() }}
                  disabled={!!saving}
                  loading={saving === 'add-member'}
                >
                  Add Member
                </Button>
        </Sheet>

      <Sheet
          open={showAddExpense}
          onClose={closeSheets}
          dismissOnBackdrop={!saving}
          showClose={!saving}
          title={editExpense ? 'Edit Expense' : 'Add Expense'}
          contentClassName="px-5 pt-2 overflow-y-auto"
        >

                <div className="mb-3"><Input label="Description" value={expenseForm.description} onChange={(event) => setExpenseForm((prev) => ({ ...prev, description: event.target.value }))} placeholder="Dinner" /></div>

                <div className="mb-3"><Input label="Amount" type="text" inputMode="decimal" pattern="[0-9.]*" value={expenseForm.amount} onChange={(event) => setExpenseForm((prev) => ({ ...prev, amount: event.target.value }))} placeholder="0" /></div>

                <div className="list-card mb-3">
                  <div className="list-row w-full">
                    <span className="text-[14px] text-ink-3">Date</span>
                    <PixelDatePicker
                      name="splitwise-expense-date"
                      value={expenseForm.expense_date}
                      onChange={(nextDate) => setExpenseForm((prev) => ({ ...prev, expense_date: nextDate }))}
                      sheetTitle="Select expense date"
                    />
                  </div>
                </div>

                <div className="mb-3">
                  <Select
                    label="Category"
                    value={expenseForm.transaction_category}
                    onChange={(event) => setExpenseForm((prev) => ({ ...prev, transaction_category: event.target.value }))}
                    options={[
                      ...(editExpense && !expenseForm.transaction_category
                        ? [{ value: '', label: "Keep payer's category" }]
                        : []),
                      ...expenseCategoryOptions.map((cat) => ({
                        value: cat.id,
                        label: cat.label,
                      })),
                    ]}
                  />
                </div>

                <div className="mb-3">
                  <Select
                    label="Paid By"
                    value={expenseForm.paid_by_member_id}
                    onChange={(event) => setExpenseForm((prev) => ({ ...prev, paid_by_member_id: event.target.value }))}
                    options={expenseMembers.map((member) => ({
                      value: member.id,
                      label: resolveMemberName(member),
                    }))}
                  />
                </div>

                <div className="mb-3 grid grid-cols-4 gap-2">
                  {SPLIT_METHOD_OPTIONS.map((option) => (
                    <button
                      key={option.key}
                      type="button"
                      onClick={() => setExpenseForm((prev) => ({ ...prev, split_method: option.key }))}
                      className={`h-9 rounded-card border text-[11px] font-semibold ${expenseForm.split_method === option.key
                        ? 'border-brand-dark bg-brand-dark text-brand-on'
                        : 'border-kosha-border bg-kosha-surface text-ink-3'
                        }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>

                <div className="card p-3 mb-3">
                  <p className="text-[11px] text-ink-3 mb-2">Participants ({methodLabel} split)</p>
                  <div className="space-y-2">
                    {expenseMembers.map((member) => {
                      const current = splitInputs[member.id] || defaultSplitInput()
                      return (
                        <div key={member.id} className="mini-panel px-2 py-2 flex items-center gap-2">
                          <label className="inline-flex items-center gap-2 flex-1 min-w-0">
                            <input
                              type="checkbox"
                              checked={!!current.enabled}
                              onChange={(event) => setSplitInputs((prev) => ({
                                ...prev,
                                [member.id]: {
                                  ...(prev[member.id] || defaultSplitInput()),
                                  enabled: event.target.checked,
                                },
                              }))}
                            />
                            <span className="text-[12px] text-ink truncate">{resolveMemberName(member)}</span>
                          </label>

                          {expenseForm.split_method === 'exact' && (
                            <input
                              type="text"
                              inputMode="decimal"
                              pattern="[0-9.]*"
                              className="w-[92px] rounded-pill border border-kosha-border bg-kosha-surface px-2 py-1 text-right text-[12px] text-ink"
                              placeholder="Amount"
                              aria-label={`Amount for ${resolveMemberName(member)}`}
                              value={current.exact}
                              onChange={(event) => setSplitInputs((prev) => ({
                                ...prev,
                                [member.id]: {
                                  ...(prev[member.id] || defaultSplitInput()),
                                  exact: event.target.value,
                                },
                              }))}
                              disabled={!current.enabled}
                            />
                          )}

                          {expenseForm.split_method === 'percent' && (
                            <input
                              type="text"
                              inputMode="decimal"
                              pattern="[0-9.]*"
                              className="w-[92px] rounded-pill border border-kosha-border bg-kosha-surface px-2 py-1 text-right text-[12px] text-ink"
                              placeholder="%"
                              aria-label={`Percent for ${resolveMemberName(member)}`}
                              value={current.percent}
                              onChange={(event) => setSplitInputs((prev) => ({
                                ...prev,
                                [member.id]: {
                                  ...(prev[member.id] || defaultSplitInput()),
                                  percent: event.target.value,
                                },
                              }))}
                              disabled={!current.enabled}
                            />
                          )}

                          {expenseForm.split_method === 'shares' && (
                            <input
                              type="text"
                              inputMode="decimal"
                              pattern="[0-9.]*"
                              className="w-[92px] rounded-pill border border-kosha-border bg-kosha-surface px-2 py-1 text-right text-[12px] text-ink"
                              placeholder="Shares"
                              aria-label={`Shares for ${resolveMemberName(member)}`}
                              value={current.shares}
                              onChange={(event) => setSplitInputs((prev) => ({
                                ...prev,
                                [member.id]: {
                                  ...(prev[member.id] || defaultSplitInput()),
                                  shares: event.target.value,
                                },
                              }))}
                              disabled={!current.enabled}
                            />
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>

                <div className="mb-4">
                  <Input
                    label="Note"
                    value={expenseForm.notes}
                    onChange={(event) => setExpenseForm((prev) => ({ ...prev, notes: event.target.value }))}
                    placeholder="Optional"
                  />
                </div>

                <Button
                  variant="primary"
                  size="xl"
                  fullWidth
                  onClick={() => { void handleAddExpense() }}
                  disabled={!!saving}
                  loading={saving === 'expense' || saving === 'expense-edit'}
                >
                  {editExpense ? (saving === 'expense-edit' ? 'Updating…' : 'Update Expense') : (saving === 'expense' ? 'Adding…' : 'Add Expense')}
                </Button>
        </Sheet>

      <Sheet
          open={showSettlement}
          onClose={closeSheets}
          dismissOnBackdrop={!saving}
          showClose={!saving}
          title={editSettlement ? 'Edit Settlement' : 'Record Settlement'}
          contentClassName="px-5 pt-2 overflow-y-auto"
        >

                <div className="mb-3">
                  <Select
                    label="Payer"
                    value={settlementForm.payer_member_id}
                    onChange={(event) => setSettlementForm((prev) => ({ ...prev, payer_member_id: event.target.value }))}
                    options={settlementMembers.map((member) => ({
                      value: member.id,
                      label: resolveMemberName(member),
                    }))}
                  />
                </div>

                <div className="mb-3">
                  <Select
                    label="Payee"
                    value={settlementForm.payee_member_id}
                    onChange={(event) => setSettlementForm((prev) => ({ ...prev, payee_member_id: event.target.value }))}
                    options={settlementMembers.map((member) => ({
                      value: member.id,
                      label: resolveMemberName(member),
                    }))}
                  />
                </div>

                <div className="mb-3">
                  <Input
                    label="Amount"
                    type="text"
                    inputMode="decimal"
                    pattern="[0-9.]*"
                    icon="₹"
                    value={settlementForm.amount}
                    onChange={(event) => setSettlementForm((prev) => ({ ...prev, amount: event.target.value }))}
                    placeholder="0"
                  />
                </div>

                <div className="list-card mb-3">
                  <div className="list-row w-full">
                    <span className="text-[14px] text-ink-3">Date</span>
                    <PixelDatePicker
                      name="splitwise-settlement-date"
                      value={settlementForm.settled_at}
                      onChange={(nextDate) => setSettlementForm((prev) => ({ ...prev, settled_at: nextDate }))}
                      sheetTitle="Select settlement date"
                    />
                  </div>
                </div>

                <div className="mb-4">
                  <Input
                    label="Note"
                    value={settlementForm.note}
                    onChange={(event) => setSettlementForm((prev) => ({ ...prev, note: event.target.value }))}
                    placeholder="Optional"
                  />
                </div>

                <Button
                  variant="primary"
                  size="xl"
                  fullWidth
                  onClick={() => { void handleRecordSettlement() }}
                  disabled={!!saving}
                  loading={saving === 'settlement' || saving === 'settlement-edit'}
                >
                  {editSettlement ? (saving === 'settlement-edit' ? 'Updating…' : 'Update Settlement') : (saving === 'settlement' ? 'Recording…' : 'Record Settlement')}
                </Button>
        </Sheet>

      <Sheet
          open={showBannerPicker}
          onClose={() => setShowBannerPicker(false)}
          title="Trip Banner"
          contentClassName="px-5 pt-2 pb-8 overflow-y-auto max-h-[85vh]"
        >
                <div className="grid grid-cols-2 gap-3">
                  {BANNERS.map((banner) => (
                    <button
                      key={banner.id}
                      type="button"
                      onClick={() => changeBanner(banner.id)}
                      className={`relative flex flex-col items-start gap-1 p-1 overflow-hidden transition-[box-shadow,transform] duration-200 ease-[cubic-bezier(0.2,0,0,1)] active:scale-[0.98] rounded-card ${savedBannerId === banner.id ? 'ring-2 ring-brand ring-offset-1' : ''}`}
                    >
                      <div className="h-20 w-full rounded-card overflow-hidden bg-kosha-surface-2 border border-kosha-border object-cover">
                        <img src={banner.src} alt={banner.name} className="h-full w-full object-cover" loading="lazy" />
                      </div>
                      <span className="text-[11px] font-semibold text-ink px-1 truncate">{banner.name}</span>
                    </button>
                  ))}
                </div>
        </Sheet>

      <Sheet
          open={showEditGroup}
          onClose={() => { if (!saving) setShowEditGroup(false) }}
          dismissOnBackdrop={!saving}
          showClose={!saving}
          title="Trip Settings"
          contentClassName="px-5 pt-2 pb-8 overflow-y-auto max-h-[85vh]"
        >

                {!activeGroup?.is_archived && (
                  <>
                    <div className="mb-4">
                      <Input
                        label="Trip Name"
                        value={editGroupForm.name}
                        onChange={(e) => setEditGroupForm((prev) => ({ ...prev, name: e.target.value }))}
                        placeholder="e.g. Goa 2026"
                        maxLength={50}
                        disabled={!!saving}
                      />
                    </div>

                    <Button
                      variant="primary"
                      size="xl"
                      fullWidth
                      onClick={() => { void handleUpdateGroup() }}
                      disabled={!!saving}
                      loading={saving === 'group-edit'}
                      className="mb-4"
                    >
                      Update Name
                    </Button>
                  </>
                )}

                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={(e) => void handleToggleArchive(e, activeGroupId, activeGroup?.is_archived)}
                    disabled={!!saving}
                    className={`flex w-full items-center gap-3 rounded-xl border p-4 text-left transition-colors ${activeGroup?.is_archived
                        ? 'border-brand/20 bg-brand/10 hover:bg-brand/20'
                        : 'border-warning-text/20 bg-warning-text/10 hover:bg-warning-text/20'
                      }`}
                  >
                    {activeGroup?.is_archived ? (
                      <ArrowUUpLeft size={20} className="text-brand shrink-0" />
                    ) : (
                      <Archive size={20} className="text-warning-text shrink-0" />
                    )}
                    <div>
                      <p className={`text-[14px] font-bold ${activeGroup?.is_archived ? 'text-brand' : 'text-warning-text'}`}>
                        {activeGroup?.is_archived ? 'Restore from Archive' : 'Archive Trip'}
                      </p>
                      <p className={`mt-0.5 text-[12px] leading-tight ${activeGroup?.is_archived ? 'text-brand/80' : 'text-warning-text/80'}`}>
                        {activeGroup?.is_archived
                          ? 'Make this trip active again to add expenses and new members.'
                          : 'Lock this trip. Prevents adding new expenses or members.'}
                      </p>
                    </div>
                  </button>

                  <p className="text-[12px] text-ink-3">
                    This permanently deletes the trip with every expense and settlement, and removes the matching entries from your own transactions. It can&apos;t be undone. To keep the history, use Archive Trip instead.
                  </p>
                  <p className="text-[12px] text-ink-3">
                    {othersEntryCount === null
                      ? 'Other members keep their own entries, with a note that you deleted the trip.'
                      : othersEntryCount === 0
                        ? 'No other member has entries from this trip in their transactions.'
                        : `Other members keep ${othersEntryCount} ${othersEntryCount === 1 ? 'entry' : 'entries'} in their own transactions, with a note that you deleted the trip.`}
                  </p>
                  <Input
                    label="Type the trip name to confirm"
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    disabled={!!saving}
                  />
                  <Button
                    variant="danger"
                    size="xl"
                    fullWidth
                    onClick={() => { void handleDeleteGroup() }}
                    loading={saving === 'group-delete'}
                    disabled={!!saving || deleteConfirmText.trim() !== String(activeGroup?.name || '').trim()}
                  >
                    Delete Trip Forever
                  </Button>
                </div>
        </Sheet>

      <Sheet
        open={confirmState.open}
        onClose={dismissConfirm}
        variant="center"
        title={
          confirmState.kind === 'remove-member'
            ? 'Remove member?'
            : confirmState.kind === 'delete-last-member-group'
              ? 'Delete group?'
              : 'Leave trip?'
        }
        dismissOnBackdrop={!saving}
        showClose={!saving}
      >
        <p className="text-[13px] text-ink-2 leading-relaxed mb-5">
          {confirmState.kind === 'remove-member'
            ? 'Remove this member from the group? This cannot be undone.'
            : confirmState.kind === 'delete-last-member-group'
              ? 'You are the last member in this group. Would you like to delete the group entirely?'
              : `Leave “${activeGroup?.name || 'this trip'}”? Your own entries stay in your transactions, but you won’t see this trip any more.`}
        </p>
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={dismissConfirm} disabled={!!saving}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            size="sm"
            loading={!!saving}
            onClick={() => { void executePendingConfirm() }}
          >
            {confirmState.kind === 'remove-member'
              ? 'Remove'
              : confirmState.kind === 'delete-last-member-group'
                ? 'Delete'
                : 'Leave'}
          </Button>
        </div>
      </Sheet>

      
      <PartnerViewBanner />
    </PageHeaderPage>
  )
}

import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { CaretRight, Warning } from '@phosphor-icons/react'
import PageHeaderPage from '../components/layout/PageHeaderPage'
import { useLiabilities } from '../hooks/useLiabilities'
import { useLoans } from '../hooks/useLoans'
import { fmt, daysUntil } from '../lib/utils'
import { fromRupees, toRupees } from '../lib/paise'
import { getAuthUserId } from '../lib/authStore'
import { useActiveWallet } from '../lib/walletStore'
import { summarizeBillBuckets } from '../lib/billBuckets'
import PartnerViewBanner from '../components/common/PartnerViewBanner'
import LoadErrorCard from '../components/common/LoadErrorCard'
import Button from '../components/ui/Button'
import Card from '../components/ui/Card'

function safeDays(dateValue) {
  if (!dateValue) return null
  try {
    const d = daysUntil(dateValue)
    return Number.isFinite(d) ? d : null
  } catch { return null }
}

export default function Obligations() {
  const navigate = useNavigate()
  const activeWalletUserId = useActiveWallet()
  const isViewingPartner = !!activeWalletUserId && activeWalletUserId !== getAuthUserId()

  const { pending, paid, loading: billsLoading, loadError: billsLoadError, refetch: refetchBills } = useLiabilities({ includePaid: true })
  const { given, taken, settled, loading: loansLoading, loadError: loansLoadError, refetch: refetchLoans } = useLoans()

  // ── Bills metrics ─────────────────────────────────────────────────────
  const { totalPending, overdueCount, dueSoonCount, recurringCount, billsUrgent, billsAllClear } = useMemo(() => {
    const buckets = summarizeBillBuckets(pending, (bill) => safeDays(bill.due_date))
    const totalPending = buckets.total.amount
    const overdueCount = buckets.overdue.count
    const dueSoonCount = buckets.dueSoon.count
    const recurringCount = pending.filter((bill) => bill.is_recurring).length

    const billsUrgent = overdueCount > 0
    const billsAllClear = pending.length > 0 && overdueCount === 0 && dueSoonCount === 0

    return { totalPending, overdueCount, dueSoonCount, recurringCount, billsUrgent, billsAllClear }
  }, [pending])

  // ── Loans metrics ─────────────────────────────────────────────────────
  const { totalGiven, totalTaken } = useMemo(() => {
    let totalGivenP = 0n
    for (let i = 0; i < given.length; i++) {
      totalGivenP += fromRupees(given[i].amount) - fromRupees(given[i].amount_settled)
    }

    let totalTakenP = 0n
    for (let i = 0; i < taken.length; i++) {
      totalTakenP += fromRupees(taken[i].amount) - fromRupees(taken[i].amount_settled)
    }

    return { totalGiven: toRupees(totalGivenP), totalTaken: toRupees(totalTakenP) }
  }, [given, taken])

  const isLoading = billsLoading || loansLoading
  const loadFailed = !isLoading && !!(billsLoadError || loansLoadError)
  const hasHistory = paid.length > 0 || settled.length > 0
  const allEmpty = !isLoading && !loadFailed && pending.length === 0 && given.length === 0 && taken.length === 0 && !hasHistory
  const showCards = !isLoading && !loadFailed && !allEmpty

  function go(path) {
    import('../lib/haptics').then(m => m.hapticTap())
    navigate(path)
  }

  return (
    <PageHeaderPage title="Obligations">
      <div className="page-stack">
        {/* ── Loading skeleton ────────────────────────────────────────── */}
        {isLoading && (
          <div className="fade-up fade-up-2 flex flex-col gap-3">
            <div className="card p-4 overflow-hidden">
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="flex-1 pt-1 space-y-2">
                  <div className="h-2.5 w-16 rounded-full shimmer opacity-60" />
                  <div className="h-5 w-32 rounded-full shimmer opacity-75" />
                </div>
                <div className="w-20 h-20 rounded-card shimmer opacity-50 shrink-0" />
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[1, 2, 3].map(i => (
                  <div key={i} className="mini-panel px-2.5 py-2 space-y-1.5">
                    <div className="h-2 w-10 rounded-full shimmer opacity-55" />
                    <div className="h-3.5 w-6 rounded-full shimmer opacity-70" />
                  </div>
                ))}
              </div>
            </div>
            <div className="card p-4 overflow-hidden">
              <div className="flex items-start justify-between gap-3 mb-4">
                <div className="flex-1 pt-1 space-y-2">
                  <div className="h-2.5 w-12 rounded-full shimmer opacity-60" />
                  <div className="h-5 w-28 rounded-full shimmer opacity-75" />
                </div>
                <div className="w-20 h-20 rounded-card shimmer opacity-50 shrink-0" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[1, 2].map(i => (
                  <div key={i} className="mini-panel px-2.5 py-2 space-y-1.5">
                    <div className="h-2 w-14 rounded-full shimmer opacity-55" />
                    <div className="h-3.5 w-16 rounded-full shimmer opacity-70" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {loadFailed && (
          <LoadErrorCard
            className="fade-up fade-up-2"
            title="Couldn’t load your bills and loans"
            onRetry={() => Promise.all([refetchBills(), refetchLoans()])}
          />
        )}

        {/* ── All-empty hero state ───────────────────────────────────── */}
        {allEmpty && (
          <div className="fade-up fade-up-2 card p-6 flex flex-col items-center text-center">
            <img
              src="/illustrations/all_done.webp"
              alt="No obligations"
              className="w-52 h-auto illustration mb-4"
            />
            <p className="text-[19px] font-bold text-ink tracking-tight mb-1">
              {isViewingPartner ? "No active obligations" : "You're all clear"}
            </p>
            <p className="text-[13px] text-ink-3 leading-relaxed max-w-[260px] mb-5">
              {isViewingPartner
                ? "This partner has no pending bills or active loans right now."
                : "No pending bills or active loans. Add obligations to track what you owe and what's owed to you."}
            </p>
            {!isViewingPartner && (
              <div className="flex gap-2 flex-wrap justify-center">
                <Button variant="primary" size="sm" onClick={() => go('/bills')}>
                  Add a bill
                </Button>
                <Button variant="secondary" size="sm" onClick={() => go('/loans')}>
                  Log a loan
                </Button>
              </div>
            )}
          </div>
        )}

        {/* ── Bills card ─────────────────────────────────────────────── */}
        {showCards && (
          <div className="fade-up fade-up-2">
            <Card
              variant="elevated"
              padding="none"
              pressable
              onClick={() => go('/bills')}
              className="w-full text-left overflow-hidden"
              aria-label="Open Bills & Dues"
            >
              {/* Header with illustration */}
              <div className="px-4 pt-4 pb-3 flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0 pt-1">
                  <p className="section-label mb-1.5">Bills &amp; Dues</p>
                  {pending.length > 0 ? (
                    <p className={`text-[20px] font-bold tabular-nums leading-tight tracking-tight ${billsUrgent ? 'text-expense-text' : 'text-ink'}`}>
                      {fmt(totalPending)}
                    </p>
                  ) : (
                    <p className="text-[15px] font-semibold text-ink-2">No pending bills</p>
                  )}
                </div>
                <img
                  src="/illustrations/coffee_chill.webp"
                  alt="Bills"
                  className="w-20 h-20 object-contain illustration shrink-0 -mt-1"
                />
              </div>

              {/* Stats — only when bills exist */}
              {pending.length > 0 && (
                <div className="px-4 pb-4">
                  <div className="grid grid-cols-3 gap-2 mb-2.5">
                    <div className="mini-panel px-2.5 py-2">
                      <p className="text-[11px] text-ink-3 uppercase tracking-wide mb-1">Overdue</p>
                      <p className={`text-label font-semibold tabular-nums ${overdueCount > 0 ? 'text-expense-text' : 'text-ink-3'}`}>
                        {overdueCount}
                      </p>
                    </div>
                    <div className="mini-panel px-2.5 py-2">
                      <p className="text-[11px] text-ink-3 uppercase tracking-wide mb-1">Due soon</p>
                      <p className={`text-label font-semibold tabular-nums ${dueSoonCount > 0 ? 'text-warning-text' : 'text-ink-3'}`}>
                        {dueSoonCount}
                      </p>
                    </div>
                    <div className="mini-panel px-2.5 py-2">
                      <p className="text-[11px] text-ink-3 uppercase tracking-wide mb-1">Recurring</p>
                      <p className="text-label font-semibold tabular-nums text-ink">
                        {recurringCount}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {overdueCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-expense-bg text-expense-text border border-expense-border px-2 py-0.5 rounded-pill">
                        <Warning size={11} weight="fill" />
                        {overdueCount} overdue
                      </span>
                    )}
                    {dueSoonCount > 0 && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-warning-bg text-warning-text border border-warning-border px-2 py-0.5 rounded-pill">
                        {dueSoonCount} due this week
                      </span>
                    )}
                    {(!billsLoading && billsAllClear) && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-income-bg text-income-text border border-income-border px-2 py-0.5 rounded-pill">
                        All on schedule
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Empty hint */}
              {pending.length === 0 && (
                <div className="px-4 pb-4">
                  <p className="text-caption text-ink-3">
                    {paid.length > 0
                      ? `You have ${paid.length} paid bill${paid.length > 1 ? 's' : ''} in your history.`
                      : 'Add bills to track due dates and cashflow.'}
                  </p>
                </div>
              )}

              {/* Footer row */}
              <div className="px-4 py-2.5 border-t border-kosha-border flex items-center justify-between bg-kosha-card-header">
                <span className="text-caption font-semibold text-ink-3">
                  {pending.length > 0
                    ? `${pending.length} bill${pending.length !== 1 ? 's' : ''} pending`
                    : paid.length > 0 ? 'View history' : isViewingPartner ? 'Open bills' : 'Add a bill'}
                </span>
                <CaretRight size={15} className="text-ink-4 ml-auto" />
              </div>
            </Card>
          </div>
        )}

        {/* ── Loans card ─────────────────────────────────────────────── */}
        {showCards && (
          <div className="fade-up fade-up-3">
            <Card
              variant="elevated"
              padding="none"
              pressable
              onClick={() => go('/loans')}
              className="w-full text-left overflow-hidden"
              aria-label="Open Loans"
            >
              {/* Header with illustration */}
              <div className="px-4 pt-4 pb-3 flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0 pt-1">
                  <p className="section-label mb-1.5">Loans</p>
                  {(given.length + taken.length) > 0 ? (
                    totalGiven >= totalTaken ? (
                      <p className="text-[20px] font-bold amt-income tabular-nums leading-tight tracking-tight">
                        {fmt(totalGiven)}
                        <span className="text-caption text-ink-3 font-normal ml-1.5">owed to you</span>
                      </p>
                    ) : (
                      <p className="text-[20px] font-bold amt-expense tabular-nums leading-tight tracking-tight">
                        {fmt(totalTaken)}
                        <span className="text-caption text-ink-3 font-normal ml-1.5">you owe</span>
                      </p>
                    )
                  ) : (
                    <p className="text-[15px] font-semibold text-ink-2">No active loans</p>
                  )}
                </div>
                <img
                  src="/illustrations/empty_loans.webp"
                  alt="Loans"
                  className="w-20 h-20 object-contain illustration shrink-0 -mt-1"
                />
              </div>

              {/* Mini-panel grid */}
              {(given.length > 0 || taken.length > 0) && (
                <div className="px-4 pb-4">
                  <div className="grid grid-cols-2 gap-2">
                    <div className="mini-panel px-2.5 py-2">
                      <p className="text-caption text-ink-3 mb-1">You&apos;re owed</p>
                      <p className="text-label font-semibold amt-income tabular-nums">{fmt(totalGiven)}</p>
                      <p className="text-caption text-ink-3 mt-0.5">{given.length} loan{given.length !== 1 ? 's' : ''}</p>
                    </div>
                    <div className="mini-panel px-2.5 py-2">
                      <p className="text-caption text-ink-3 mb-1">You owe</p>
                      <p className="text-label font-semibold amt-expense tabular-nums">{fmt(totalTaken)}</p>
                      <p className="text-caption text-ink-3 mt-0.5">{taken.length} loan{taken.length !== 1 ? 's' : ''}</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Empty hint */}
              {given.length === 0 && taken.length === 0 && (
                <div className="px-4 pb-4">
                  <p className="text-caption text-ink-3">
                    {settled.length > 0
                      ? `You have ${settled.length} settled loan${settled.length > 1 ? 's' : ''} in your history.`
                      : 'Log money lent or borrowed to track repayments.'}
                  </p>
                </div>
              )}

              {/* Footer row */}
              <div className="px-4 py-2.5 border-t border-kosha-border flex items-center justify-between bg-kosha-card-header">
                <span className="text-caption font-semibold text-ink-3">
                  {(given.length + taken.length) > 0
                    ? `${given.length + taken.length} active loan${(given.length + taken.length) !== 1 ? 's' : ''}`
                    : settled.length > 0 ? 'View history' : isViewingPartner ? 'Open loans' : 'Log a loan'}
                </span>
                <CaretRight size={15} className="text-ink-4 ml-auto" />
              </div>
            </Card>
          </div>
        )}

      </div>
      <PartnerViewBanner />
    </PageHeaderPage>
  )
}

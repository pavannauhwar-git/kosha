import { fromRupees, toRupees } from './paise.js'

// One set of due-date buckets for every bills screen.
//   overdue: due date has passed (days < 0)
//   dueSoon: due today or within the next 7 days (0..7)
//   later:   everything else, including bills with no usable due date
export const DUE_SOON_DAYS = 7

export function billBucket(days) {
  if (days === null || days === undefined || !Number.isFinite(days)) return 'later'
  if (days < 0) return 'overdue'
  if (days <= DUE_SOON_DAYS) return 'dueSoon'
  return 'later'
}

export function summarizeBillBuckets(bills, getDays) {
  const buckets = {
    overdue: { count: 0, paise: 0n },
    dueSoon: { count: 0, paise: 0n },
    later: { count: 0, paise: 0n },
    total: { count: 0, paise: 0n },
  }
  for (const bill of Array.isArray(bills) ? bills : []) {
    const paise = fromRupees(bill?.amount)
    const bucket = buckets[billBucket(getDays(bill))]
    bucket.count += 1
    bucket.paise += paise
    buckets.total.count += 1
    buckets.total.paise += paise
  }
  return {
    overdue: { count: buckets.overdue.count, amount: toRupees(buckets.overdue.paise) },
    dueSoon: { count: buckets.dueSoon.count, amount: toRupees(buckets.dueSoon.paise) },
    later: { count: buckets.later.count, amount: toRupees(buckets.later.paise) },
    total: { count: buckets.total.count, amount: toRupees(buckets.total.paise) },
  }
}

// 0..100. An overdue bill weighs twice a bill due this week; 100 means every
// pending bill is overdue.
export function duePressureScore({ overdue = 0, dueSoon = 0, total = 0 } = {}) {
  if (!(total > 0)) return 0
  const weighted = (overdue * 2) + dueSoon
  return Math.min(100, Math.max(0, Math.round((weighted / (total * 2)) * 100)))
}

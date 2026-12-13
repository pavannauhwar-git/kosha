import { fromRupees, toRupees } from './paise.js'

// Savings rate = (income − expenses) ÷ income. Investments count as saved;
// repayments are not income. Returns null when there is no income.
export function savingsRate(income, expense) {
  const incPaise = fromRupees(income)
  if (incPaise <= 0n) return null
  const expPaise = fromRupees(expense)
  return Math.min(100, Math.round((Number(incPaise - expPaise) / Number(incPaise)) * 100))
}

export function formatSavingsRate(rate) {
  if (rate == null) return '—'
  if (rate < 0) return 'Overspent'
  return `${rate}%`
}

export function averageSavingsRate(monthlyRows) {
  const rates = (Array.isArray(monthlyRows) ? monthlyRows : [])
    .map((row) => savingsRate(row?.income, row?.expense))
    .filter((rate) => rate != null)
  if (!rates.length) return null
  return Math.round(rates.reduce((sum, rate) => sum + rate, 0) / rates.length)
}

// Net = income + repayments received − expenses − investments.
export function netCashflow({ income = 0, repayments = 0, expense = 0, investment = 0 } = {}) {
  return toRupees(
    fromRupees(income) + fromRupees(repayments) - fromRupees(expense) - fromRupees(investment)
  )
}

export function endOfMonthISO(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth() + 1, 0)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Unpaid bills that are overdue or due on/before the last day of `now`'s month.
export function billsDueByMonthEnd(bills, now = new Date()) {
  const cutoff = endOfMonthISO(now)
  return (Array.isArray(bills) ? bills : []).filter(
    (bill) => bill && !bill.paid && bill.due_date && String(bill.due_date).slice(0, 10) <= cutoff
  )
}

export function sumAmounts(rows) {
  const totalPaise = (Array.isArray(rows) ? rows : []).reduce(
    (sum, row) => sum + fromRupees(row?.amount),
    0n
  )
  return toRupees(totalPaise)
}

export const FIXED_EXPENSE_CATEGORIES = new Set([
  'rent', 'emi', 'insurance', 'bills', 'subscription', 'utilities',
  'internet', 'mobile_recharge', 'taxes', 'loans', 'credit_card', 'education',
])

export const PROJECTION_MIN_DAYS = 7

export function projectMonthClose({
  income = 0,
  repayments = 0,
  expense = 0,
  investment = 0,
  byCategory = {},
  unpaidBillsDue = 0,
  daysElapsed = 1,
  daysInMonth = 30,
} = {}) {
  const days = Math.max(1, Number(daysInMonth) || 1)
  const elapsed = Math.min(days, Math.max(1, Number(daysElapsed) || 1))
  let fixedPaise = 0n
  for (const [categoryId, amount] of Object.entries(byCategory || {})) {
    if (FIXED_EXPENSE_CATEGORIES.has(categoryId)) fixedPaise += fromRupees(amount)
  }
  const expensePaise = fromRupees(expense)
  const variablePaise = expensePaise > fixedPaise ? expensePaise - fixedPaise : 0n
  const projectedVariablePaise = BigInt(Math.round((Number(variablePaise) * days) / elapsed))
  const projectedOutflowPaise =
    fixedPaise + fromRupees(investment) + projectedVariablePaise + fromRupees(unpaidBillsDue)
  const inflowPaise = fromRupees(income) + fromRupees(repayments)
  return {
    inflow: toRupees(inflowPaise),
    fixedSpent: toRupees(fixedPaise),
    variableSpent: toRupees(variablePaise),
    projectedOutflow: toRupees(projectedOutflowPaise),
    netAtClose: toRupees(inflowPaise - projectedOutflowPaise),
    early: elapsed < PROJECTION_MIN_DAYS,
  }
}

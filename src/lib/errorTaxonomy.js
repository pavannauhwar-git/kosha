/**
 * Canonical error classification for the whole app. One source of truth that
 * both monitoring (what to report to Sentry) and UX (what to show the user)
 * read from, so the two never drift.
 */

export const ERROR_KIND = Object.freeze({
  VALIDATION: 'validation', // user input / business rule we threw — show message, don't report
  PERMISSION: 'permission', // 401/403 auth or RLS denial — handled by guards, don't report
  BUSY: 'busy',             // OPTIMISTIC_BUSY double-tap guard — ignore
  CONFLICT: 'conflict',     // 409 unique/constraint — show message, don't report
  NOT_FOUND: 'notFound',    // 404 incl. PGRST202 missing RPC — real gap, report
  NETWORK: 'network',       // fetch/TypeError incl. Safari "Load failed" — report
  OFFLINE: 'offline',       // OFFLINE explicit error — don't report
  SERVER: 'server',         // 5xx — report
  UNKNOWN: 'unknown',       // backend error we didn't special-case — report
})

// Kinds that are NORMAL outcomes (not bugs). Everything else is reported.
// To keep reporting 409s (F1's original behavior), remove ERROR_KIND.CONFLICT here.
const EXPECTED_KINDS = new Set([
  ERROR_KIND.VALIDATION,
  ERROR_KIND.PERMISSION,
  ERROR_KIND.BUSY,
  ERROR_KIND.CONFLICT,
  ERROR_KIND.OFFLINE,
])

const TECHNICAL_P0001_RE = /invite_limit_reached|\bmember_id\b|\bresolved_at\b|Updating the (?:id|created_at) column/i

export function classifyError(error) {
  if (error?.message === 'OPTIMISTIC_BUSY') return ERROR_KIND.BUSY
  if (error?.name === 'AbortError') return ERROR_KIND.BUSY
  if (error?.name === 'OfflineError' || error?.code === 'OFFLINE') return ERROR_KIND.OFFLINE

  const code = error?.code
  const status = Number(error?.status)

  // PostgREST/Postgres SQLSTATE codes (string) — not HTTP statuses.
  if (code === '23505') return ERROR_KIND.CONFLICT       // unique_violation
  if (code === '42501') return ERROR_KIND.PERMISSION     // insufficient_privilege
  if (code === 'PGRST202') return ERROR_KIND.NOT_FOUND   // missing RPC
  if (code === 'P0001' && !TECHNICAL_P0001_RE.test(String(error?.message || ''))) {
    return ERROR_KIND.VALIDATION                         // raise exception business rule
  }

  if (status === 401 || status === 403) return ERROR_KIND.PERMISSION
  if (status === 409) return ERROR_KIND.CONFLICT
  if (status === 404) return ERROR_KIND.NOT_FOUND
  if (Number.isFinite(status) && status >= 500) return ERROR_KIND.SERVER
  if (error instanceof TypeError) return ERROR_KIND.NETWORK

  // A backend error carrying a status/code we didn't special-case above.
  if (error?.status != null || error?.code != null) return ERROR_KIND.UNKNOWN

  // A plain Error with no backend signature is one of our own validation
  // messages. ReferenceError, RangeError and anything that isn't an Error
  // at all are bugs, so they get reported.
  if (error instanceof Error && error.name === 'Error') return ERROR_KIND.VALIDATION
  return ERROR_KIND.UNKNOWN
}

export function isExpectedError(error) {
  return EXPECTED_KINDS.has(classifyError(error))
}

const GENERIC_MESSAGE = 'Something went wrong. Please try again.'

/**
 * User-safe toast text. For kinds we deliberately surface (validation,
 * permission, conflict) we trust `error.message`. For unexpected kinds we
 * return the caller-supplied fallback (or a generic message) so raw technical
 * strings (e.g. "PGRST202…") never reach the user.
 */
export function toToastMessage(error, fallback) {
  const kind = classifyError(error)
  if (kind === ERROR_KIND.VALIDATION || kind === ERROR_KIND.PERMISSION || kind === ERROR_KIND.CONFLICT || kind === ERROR_KIND.OFFLINE) {
    return error?.message || fallback || GENERIC_MESSAGE
  }
  return fallback || GENERIC_MESSAGE
}

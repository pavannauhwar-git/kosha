export function safeNumber(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

export function clampNumber(value, min, max) {
  return Math.min(max, Math.max(min, safeNumber(value, min)))
}

/**
 * Motion system — Material 3 Expressive springs, curves, and route helpers.
 */

// M3 Emphasized Decelerate (elements entering & settling cleanly)
export const M3_EASE_DECELERATE = [0.05, 0.7, 0.1, 1.0]

// M3 Emphasized Accelerate (elements exiting cleanly)
export const M3_EASE_ACCELERATE = [0.3, 0.0, 0.8, 0.15]

// Default timing for createFadeUp matching M3 Expressive CSS (.fade-up)
const DUR_EXPRESSIVE_IN = 0.26

// Pixel / M3 Expressive spring presets
export const M3_SPRING_SNAPPY = {
  type: 'spring',
  stiffness: 560,
  damping: 36,
  mass: 0.85,
}

// Expressive spatial spring with playful subtle overshoot (cards, hero, pills, icons)
export const M3_SPRING_SPATIAL = {
  type: 'spring',
  stiffness: 380,
  damping: 24,
  mass: 0.9,
}

const SUB_ROUTE_PREFIXES = [
  '/bills',
  '/loans',
  '/settings',
  '/guide',
  '/about',
  '/report-bug',
  '/reconciliation',
]

export function isSubRoute(pathname = '') {
  return SUB_ROUTE_PREFIXES.some((prefix) => pathname.startsWith(prefix))
}

/**
 * Classifies route transition direction between two pathnames:
 * - 'none' on initial cold load
 * - 'push' when navigating into a detail/sub-page
 * - 'pop' when returning from a sub-page to a main tab or browser back
 * - 'tab' for top-level tab switches
 */
export function classifyRouteTransition(prevPathname, nextPathname, navType = 'PUSH') {
  if (!prevPathname || prevPathname === nextPathname) return 'none'
  if (navType === 'POP') return 'pop'
  const fromSub = isSubRoute(prevPathname)
  const toSub = isSubRoute(nextPathname)
  if (!fromSub && toSub) return 'push'
  if (fromSub && !toSub) return 'pop'
  if (fromSub && toSub) return 'push'
  return 'tab'
}

/**
 * Page-level fade + slide variant.
 * @param {number} y  — translate offset in px
 * @param {number} duration — in seconds
 */
export function createFadeUp(y = 10, duration = DUR_EXPRESSIVE_IN) {
  return {
    hidden: { opacity: 0, y },
    show: {
      opacity: 1, y: 0,
      transition: { duration, ease: M3_EASE_DECELERATE },
    },
  }
}

/**
 * Stagger parent variant — children animate sequentially.
 * @param {number} staggerChildren — delay between children (s)
 * @param {number} delayChildren — initial delay before first child (s)
 */
export function createStagger(staggerChildren = 0.03, delayChildren = 0.0) {
  return {
    hidden: {},
    show: { transition: { staggerChildren, delayChildren } },
  }
}

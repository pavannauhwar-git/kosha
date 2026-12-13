/**
 * Motion system — Material 3 Expressive springs, curves, and route helpers.
 */

// M3 Emphasized Decelerate (elements entering & settling cleanly)
export const M3_EASE_DECELERATE = [0.05, 0.7, 0.1, 1.0]

// Default `ease` for createFadeUp (MD3 Standard Decelerate)
const EASE_STANDARD_DECELERATE = [0.0, 0.0, 0.0, 1.0]

// Default `duration` for createFadeUp (MD3 medium4 = 0.4s)
const DUR_MEDIUM4 = 0.4

// Pixel / M3 Expressive spring presets
export const M3_SPRING_EXPRESSIVE = {
  type: 'spring',
  stiffness: 420,
  damping: 30,
  mass: 0.9,
}

export const M3_SPRING_SNAPPY = {
  type: 'spring',
  stiffness: 560,
  damping: 36,
  mass: 0.85,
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
 * - 'push' when navigating into a detail/sub-page
 * - 'pop' when returning from a sub-page to a main tab
 * - 'tab' for top-level tab switches and initial entry
 */
export function classifyRouteTransition(prevPathname, nextPathname) {
  if (!prevPathname || prevPathname === nextPathname) return 'tab'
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
export function createFadeUp(y = 12, duration = DUR_MEDIUM4) {
  return {
    hidden: { opacity: 0, y },
    show: {
      opacity: 1, y: 0,
      transition: { duration, ease: EASE_STANDARD_DECELERATE },
    },
  }
}

/**
 * Stagger parent variant — children animate sequentially.
 * @param {number} staggerChildren — delay between children (s)
 * @param {number} delayChildren — initial delay before first child (s)
 */
export function createStagger(staggerChildren = 0.05, delayChildren = 0.0) {
  return {
    hidden: {},
    show: { transition: { staggerChildren, delayChildren } },
  }
}

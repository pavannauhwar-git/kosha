---
name: codebase-sweeper
description: >-
  Use for scheduled or on-demand codebase health sweeps in Kosha to locate and
  fix one concrete bug, reliability issue, test gap, or eslint suppression item
  in a small, focused PR.
---

# Kosha Codebase Bug-Sweeper

Keeps Kosha clean and reliable through **small, bounded PRs** (typically 1–4 files). Never open sweeping 30-file refactors in one PR.

## Target Selection (Pick One Per Run)

Choose **one** concrete improvement from `origin/main`:
1. **Bug / Edge-Case Fix:** Unhandled null/loading/error state, stale cache invalidation, race condition, or date/timezone boundary bug in `src/hooks/`, `src/lib/`, or `src/pages/`.
2. **Lint Suppression Cleanup:** Resolve all suppressed violations in **one** file listed in `eslint-suppressions.json`, then run `npm run lint:prune` and `npm run lint`.
3. **Test Gap:** Add missing unit tests in `scripts/tests/unit/` for critical financial, splitwise, reconciliation, or UI flows.

## Steps

1. Branch from `origin/main` (e.g., `fix/sweep-<short-topic>`).
2. For bug fixes, write or reproduce the failing unit test first under `scripts/tests/unit/`.
3. Apply the minimal, clean fix respecting `AGENTS.md`, `src/AGENTS.md`, and `supabase/AGENTS.md`.
4. Run full local verification:
   - `npm run lint`
   - `npm run test:unit -- --run`
   - `npm run test:no-network`
   - `npm run build`
5. Run the `pr-judge` skill before opening the PR.
6. Open a PR summarizing the bug/risk found, how it affects users, regression tests added, and exact verification results. Do not merge.

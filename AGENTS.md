# AGENTS.md

Operating guide for coding, upgrade, UI, and backend agents working in **Kosha** (React + Vite PWA, Supabase Postgres/Auth/Realtime/Edge Functions, Vercel).

Human maintainers govern direction and merge PRs. Agents work only on feature/chore branches created from `origin/main` and submit PRs for review.

## Repo Map

- `src/pages/`, `src/components/` — Mobile-first PWA views and UI components. Use `<Sheet>` from `src/components/ui/Sheet.jsx` for drawers/modals (enforced by `eslint.config.js`).
- `src/hooks/`, `src/lib/` — React Query hooks, BigInt paise money math (`src/lib/paise.js`), optimistic mutation guards (`src/lib/mutationGuard.js`), Sentry scrubbing (`src/lib/errorReporting.js`), reconciliation/splitwise math.
- `supabase/migrations/`, `supabase/functions/` — Postgres schema, RLS policies, RPCs, and Edge Functions.
- `scripts/tests/unit/` — Vitest unit tests (never place test files inside `src/`).
- `scripts/tests/` & `scripts/ops/` — No-network integration scripts, live Supabase runtime checks, and readiness/release scripts.
- `.github/workflows/ci.yml` — Authoritative CI pipeline (`lint`, `unit-tests`, `version-changelog-check`, `build`, `deploy-readiness`, `runtime-verification`).
- `.agents/skills/` — Role runbooks (`product-owner`, `pr-judge`, `dependency-upgrade`, `codebase-sweeper`, `weekly-maintenance`). Directory-scoped rules live in `src/AGENTS.md` and `supabase/AGENTS.md`.

## Required Verification Commands

Run these locally before committing or opening a PR:

```bash
npm ci
npm run lint
npm run test:unit -- --run
npm run test:no-network
npm run build
npm audit --omit=dev --audit-level=high
```

- `npm run lint` runs `eslint src scripts --max-warnings 0` (must exit with 0 problems).
- `npm run build` must succeed and generate `dist/sw.js` and `dist/workbox-*.js`.
- Only report checks as passing if you ran them after your final edit and observed all cases pass.

## Hard Boundaries

- **Never push to `main` or merge PRs.** Always branch from `origin/main`, commit cleanly, push your branch, and open a PR following `.github/pull_request_template.md`.
- **Never run live Supabase tests, SQL, or deploys locally** (`test:join-flow`, `test:rls-*`, `test:deploy-readiness`, `test:liabilities-realtime`, `test:mutation-stress`, `test:reconciliation-*`, `test:splitwise-viewer-invite-flow`) unless explicitly authorized for a live verification run. CI runs those in `runtime-verification`.
- **Protected files (do not edit unless the task explicitly asks for it):** `AGENTS.md`, `CLAUDE.md`, `src/AGENTS.md`, `supabase/AGENTS.md`, `.agents/`, `.github/CODEOWNERS`, `.github/workflows/`, `package.json`'s `"version"`, `src/lib/changelog.js`, and `eslint-suppressions.json` (only prune via `npm run lint:prune` when fixing suppressed violations).
- **Never weaken checks:** Do not delete, `.skip`, or relax test assertions or ESLint rules to make a PR pass.
- **Git hygiene:** Stage files by name (`git add <file>`). Never run `git add -A` or `git add .`, and never commit `.env*`, `.cursor/`, `node_modules/`, or `.vitest/`.

## Domain & UI Invariants

- **Money math:** Keep all monetary calculations in integer `BigInt` paise via `src/lib/paise.js`. Never introduce floating-point rupee arithmetic.
- **Security & RLS:** Preserve Supabase RLS partner isolation, `mutationGuard.js` protections, and PII/token redaction in `src/lib/errorReporting.js`.
- **UI & PWA checks:** For UI changes, verify both light and dark modes at mobile and desktop widths, preserve `prefers-reduced-motion` support, and attach Vercel Preview / visual verification notes in the PR.

## Dependency & Upgrade Ownership

- **Minor & patch bumps:** Managed weekly by Dependabot (`.github/dependabot.yml`).
- **Major upgrades & high/critical audit fixes** (e.g., `react`, `vite`, `react-router-dom`, `tailwindcss`, `framer-motion`, `@sentry/*`, `vitest`): Managed by an Upgrade Agent (scheduled or triggered when `npm audit` fails).
  - Keep **one major package family per PR** (e.g., Vite + Vite plugins together; React + React DOM together).
  - Never run `npm audit fix --force` blindly; inspect peer dependencies, update deprecated APIs, verify all checks above, and document risks/rollback in the PR body.

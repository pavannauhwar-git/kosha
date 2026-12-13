---
name: weekly-maintenance
description: >-
  Use whenever the user asks to run weekly or periodic maintenance in Kosha
  (e.g., "Run weekly maintenance", "Run maintenance sweep", or
  "@weekly-maintenance") to run both a dependency-upgrade/audit check and a
  focused codebase-sweeper pass on demand and open PRs for owner review.
---

# Kosha On-Demand Weekly Maintenance

Runs the full periodic health check in one command whenever the owner is at their laptop in Antigravity (once every 1–2 weeks, or on demand).

## Rules

- Always start from fresh `origin/main`. Never push to `main` and never merge PRs.
- Check `gh pr list --state open` first so you never duplicate an open upgrade or sweeper PR.
- Keep dependency upgrades and bug/health sweeps in **separate, small PRs** (branching each independently from `origin/main`).
- Run full verification (`npm ci`, `npm run lint`, `npm run test:unit -- --run`, `npm run test:no-network`, `npm run build`, `npm audit --omit=dev --audit-level=high`) and a read-only `pr-judge` review on every PR before presenting it.

## Steps

1. **Sync & Audit Baseline:**
   - `git fetch origin`, `gh pr list --state open`, `npm ci`, `npm audit --omit=dev --audit-level=high`, and `npm outdated`.
2. **Pass 1 — Dependency & Security Check (`.agents/skills/dependency-upgrade/SKILL.md`):**
   - If a production `npm audit` vulnerability exists, fix it cleanly on a new branch from `origin/main`.
   - Otherwise, if a clean single major package-family upgrade is ready (skipping minor/patch bumps handled by Dependabot), apply and verify it on its own branch from `origin/main`.
   - Run `pr-judge`, push, and open the PR. Skip if an upgrade PR is already open or nothing needs upgrading.
3. **Pass 2 — Codebase Health Sweep (`.agents/skills/codebase-sweeper/SKILL.md`):**
   - On a separate branch from `origin/main`, pick one bounded target (one bug/edge case with a regression test, one file's entries in `eslint-suppressions.json` via `npm run lint:prune`, or one unit test gap).
   - Verify all checks, run `pr-judge`, push, and open the PR.
4. **Return Clean Owner Summary:**
   - Report the open PR URLs, what changed in plain language, and exact check results.

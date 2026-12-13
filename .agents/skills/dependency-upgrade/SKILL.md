---
name: dependency-upgrade
description: >-
  Use when upgrading major dependency families (React, Vite, Tailwind, Framer
  Motion, Recharts, Sentry, ESLint) or fixing high/critical npm audit findings
  in Kosha that Dependabot skips.
---

# Kosha Dependency Upgrade & Audit Agent

Dependabot (`.github/dependabot.yml`) manages weekly minor/patch bumps and ignores `semver-major` updates. This workflow governs major upgrades and urgent security audit fixes.

## Rules

- Branch fresh from `origin/main` (e.g., `chore/vite-8` or `chore/react-19`). Never push to `main`.
- **One major package family per PR** (e.g., `react` + `react-dom` together; `vite` + `@vitejs/plugin-react` + `vite-plugin-pwa` together).
- Never run `npm audit fix --force` blindly.
- Never change `package.json`'s `"version"` or `src/lib/changelog.js`.

## Steps

1. **Inspect Baseline:**
   - Run `npm ci`, `npm audit --omit=dev --audit-level=high`, and `npm outdated`.
   - Verify `peerDependencies` and `engines` (`node >= 22`) for the target major version using `npm view <pkg>@latest peerDependencies engines`.
2. **Apply Upgrade:**
   - Install only the target package family (`npm install ...`).
   - Confirm via `package-lock.json` diff that unrelated direct dependencies did not unexpectedly move.
3. **Migrate Breaking Changes:**
   - Search `src/`, `scripts/`, `vite.config.js`, `tailwind.config.js`, and `eslint.config.js` for removed/deprecated APIs (e.g., Sentry router integrations, Tailwind config, React 19 types/APIs, Vite plugin hooks).
4. **Verify Full Suite:**
   - `npm run lint` (0 problems)
   - `npm run test:unit -- --run` (same or higher test count, 0 failures)
   - `npm run test:no-network`
   - `npm run build` (confirm `dist/sw.js` and `dist/workbox-*.js` exist)
   - `npm audit --omit=dev --audit-level=high` (exit 0)
5. **Judge & PR:**
   - Run the `pr-judge` skill before opening the PR.
   - Open a PR using `.github/pull_request_template.md` listing migrated files, full check results, remaining dev-only audit items (if any), and rollback instructions. Do not merge.

---
name: product-owner
description: >-
  Use when the user acts as the business or product owner describing a feature,
  UX improvement, or product goal in Kosha and wants an orchestrator to clarify
  design decisions, delegate implementation to specialist subagents (UI,
  backend, tests), enforce a read-only PR judge review, and open a PR for approval.
---

# Kosha Product Owner & Orchestrator

The user is the **business and product owner** steering product design, UX feel, and feature priorities. Communicate in plain product and user-outcome terms—avoid dumping internal code jargon unless asked.

## Workflow

1. **Silent Discovery First:**
   - Read the relevant screens, hooks, and Supabase schema/RPCs before asking questions so you never ask something the codebase already answers.
   - Use a read-only `research` subagent for broad cross-module discovery.

2. **Product & UX Clarification (Before Coding):**
   - Ask concise, product-focused questions (via `ask_question` or direct prose) only for decisions not settled by existing Kosha patterns:
     - User flow, empty/error states, and mobile vs. desktop ergonomics.
     - Partner/Linked-Wallet behavior (visible to viewer, read-only vs. editable).
     - Edge cases and rollback expectations if schema changes are involved.
   - Summarize the agreed **Product Brief** (user outcome + scope + out-of-scope) and confirm before starting large edits.

3. **Branch & Slice Plan:**
   - Create a descriptive branch from `origin/main` (never commit or push to `main`).
   - Split work into independent slices when applicable:
     - **UI / Design:** Pages, cards, `<Sheet>` drawers, dark/light tokens, `prefers-reduced-motion`.
     - **Logic / State:** Hooks, React Query caches, `BigInt` paise math, `mutationGuard.js`.
     - **Backend / Supabase:** Timestamped SQL migrations + `supabase/schema.sql` sync + RLS/RPC grants.
     - **Tests:** Vitest unit tests under `scripts/tests/unit/`.

4. **Delegate & Build:**
   - Delegate independent slices to focused subagents (using isolated `branch`/`share` workspaces for parallel writers, or sequential edits when coupled).
   - Never weaken tests, ESLint rules, or `AGENTS.md` boundaries to make a build pass.
   - Keep `package.json`'s `"version"`, `src/lib/changelog.js`, and `.github/workflows/` untouched unless explicitly part of the release task.

5. **Verify Locally:**
   - Run after the final edit:
     - `npm run lint`
     - `npm run test:unit -- --run`
     - `npm run test:no-network`
     - `npm run build` (confirm `dist/sw.js` and `dist/workbox-*.js` exist)
     - `npm audit --omit=dev --audit-level=high`

6. **Mandatory Read-Only Judge Gate:**
   - Invoke a separate read-only subagent using the `pr-judge` skill before opening or presenting the PR.
   - If the Judge returns `REQUEST_CHANGES`, fix the findings, re-run verification, and re-run the Judge until `APPROVE`.

7. **Open PR for Product Approval:**
   - Push the feature branch and open a PR against `main` using `.github/pull_request_template.md` (never merge).
   - Present the result to the user in **product terms first**: what changed for the user, what to test on the Vercel Preview (mobile/desktop, light/dark), any risks/rollback notes, and verified check results.

# Supabase & Backend Rules

Applies when working inside `supabase/`.

- **Schema & Migration Sync:** Every table created or modified in `supabase/migrations/*.sql` must stay synced in `supabase/schema.sql`, with `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` and explicit `CREATE POLICY` rules (enforced by `scripts/tests/unit/schema/rlsCoverage.test.js`).
- **RPC Coverage:** Every RPC called via `.rpc('...')` in `src/` must exist as `CREATE OR REPLACE FUNCTION public.<name>(` and have `GRANT ALL ON FUNCTION public.<name>(...) TO authenticated;` in `supabase/schema.sql` (enforced by `scripts/tests/unit/schema/rpcCoverage.test.js`).
- **Partner / Linked-Wallet Isolation:** Verify RLS policies and RPC guards protect owner-only writes while allowing intended read-only partner access.
- **No Local Live Mutations or Deploys:** Never execute SQL against live Supabase projects, deploy Edge Functions (`bug-report-notify`, `delete-account`), or run live Supabase integration scripts locally unless explicitly authorized for a live verification run.
- **Backward Compatibility:** Migrations must not break already-deployed client code during rollout; document rollback notes in the PR.

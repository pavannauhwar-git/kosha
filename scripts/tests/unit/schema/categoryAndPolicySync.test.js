import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { CATEGORIES } from '../../../../src/lib/categories'

const ROOT = path.resolve(import.meta.dirname, '../../../../')
const SCHEMA_SQL = fs.readFileSync(path.join(ROOT, 'supabase/schema.sql'), 'utf8')
const MIGRATION_SQL = fs.readFileSync(
  path.join(ROOT, 'supabase/migrations/20261227000100_pr3_privacy_roles_categories.sql'),
  'utf8',
)

function extractAggregateCategories(sql) {
  const fnMatch = sql.match(
    /CREATE OR REPLACE FUNCTION public\.get_transaction_signal_aggregates[\s\S]*?from\s*\(\s*values([\s\S]*?)\)\s*as\s*c\(id,\s*label\)/i,
  )
  if (!fnMatch) throw new Error('Could not locate category VALUES list in get_transaction_signal_aggregates')
  const pairs = new Map()
  const pairRe = /\('((?:''|[^'])*)',\s*'((?:''|[^'])*)'\)/g
  let m
  while ((m = pairRe.exec(fnMatch[1])) !== null) {
    pairs.set(m[1].replace(/''/g, "'"), m[2].replace(/''/g, "'"))
  }
  return pairs
}

describe('PR 3 database invariants', () => {
  it('keeps SQL search built-in categories in sync with src/lib/categories.js (M14)', () => {
    const schemaCats = extractAggregateCategories(SCHEMA_SQL)
    const migCats = extractAggregateCategories(MIGRATION_SQL)

    expect(schemaCats.size).toBe(CATEGORIES.length)
    expect(migCats.size).toBe(CATEGORIES.length)

    for (const cat of CATEGORIES) {
      expect(schemaCats.get(cat.id), `schema.sql mismatch for ${cat.id}`).toBe(cat.label)
      expect(migCats.get(cat.id), `migration mismatch for ${cat.id}`).toBe(cat.label)
    }
  })

  it('hides all 5 split entity_type values from linked wallet partners in financial_events policy (H4)', () => {
    for (const [name, sql] of [['schema.sql', SCHEMA_SQL], ['migration', MIGRATION_SQL]]) {
      const policyMatch = sql.match(
        /CREATE POLICY "financial_events: select own"[\s\S]*?;/i,
      )
      expect(policyMatch, `${name} policy missing`).toBeTruthy()
      const policy = policyMatch[0]
      expect(policy).toContain('user_id = (select auth.uid())')
      expect(policy).toContain('public.is_linked(user_id)')
      for (const entityType of [
        'split_group',
        'split_group_member',
        'split_expense',
        'split_settlement',
        'split_group_invite',
      ]) {
        expect(policy, `${name} missing ${entityType}`).toContain(`'${entityType}'`)
      }
    }
  })

  it('enforces the 15-category limit on INSERT and un-archive/user_id UPDATE (M21)', () => {
    for (const sql of [SCHEMA_SQL, MIGRATION_SQL]) {
      expect(sql).toContain(
        'CREATE OR REPLACE TRIGGER enforce_user_category_limit BEFORE INSERT OR UPDATE OF archived, user_id ON public.user_categories',
      )
      expect(sql).toContain('pg_advisory_xact_lock')
    }
  })

  it('guards user_id and is_self in guard_split_member_link (M22)', () => {
    for (const sql of [SCHEMA_SQL, MIGRATION_SQL]) {
      expect(sql).toContain('new.user_id is distinct from old.user_id or new.is_self is distinct from old.is_self')
      expect(sql).toContain('new.user_id is distinct from auth.uid() or coalesce(new.is_self, false)')
    }
  })

  it('ranks roles and skips member row creation for viewers in split_consume_group_invite (H6)', () => {
    for (const sql of [SCHEMA_SQL, MIGRATION_SQL]) {
      expect(sql).toContain("when 'admin' then 3 when 'member' then 2 else 1")
      expect(sql).toContain("if v_effective_role <> 'viewer' then")
      expect(sql).toContain('return v_group;')
    }
  })

  it('revokes default ALL privileges from authenticated on future objects (L15)', () => {
    for (const sql of [SCHEMA_SQL, MIGRATION_SQL]) {
      expect(sql).toContain('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated;')
      expect(sql).toContain('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM authenticated;')
      expect(sql).toContain('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated;')
    }
  })

  it('removes dead group-banners bucket from schema.sql (L17)', () => {
    expect(SCHEMA_SQL).not.toContain("'group-banners'")
  })
})

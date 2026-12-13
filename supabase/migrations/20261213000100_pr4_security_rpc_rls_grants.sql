-- PR 4: Backend Security, RLS, RPC Idempotency/Auth & Grant Hardening
--
-- Covers:
--  1. guard_split_member_link: block unlinking (NULLing linked_user_id),
--     moving members between groups, and direct writes on archived groups.
--  2. split_group_members / split_group_access / split_group_invites RLS:
--     allow co-admins to update member rows without failing auth.uid() = user_id,
--     block direct self-removal via split_group_access, and block direct writes
--     when the parent trip is archived.
--  3. split_archive_member: unlink archived member's own transactions (matching
--     split_leave_group) so personal edits cannot mutate the group later.
--  4. split_leave_group: take the per-group admin advisory lock before checking
--     last-admin count so concurrent leaves cannot leave no admin / promote
--     viewers; set search_path TO ''.
--  5. split_record_settlement / split_create_expense / split_create_group_invite /
--     create_loan: use RETURNING * on ON CONFLICT DO NOTHING, reject cross-group
--     or cross-user UUID collisions, return updated txn IDs on settlement insert,
--     and fail cleanly if p_linked_bill_id was already paid.
--  6. mark_liability_paid / record_loan_payment: require auth.uid() = p_user_id
--     before row reads/locks; validate linked_loan_id & is_repayment on retry.
--  7. sync_transaction_to_split / sync_split_to_transaction: block sync onto
--     archived trips or removed/viewer users; always reset kosha.syncing_split.
--  8. get_transaction_signal_aggregates: unify p_search category matching and
--     p_type/p_category filtering across agg, pm, and ec subqueries.
--  9. consume_wallet_invite: lock both user IDs to serialize concurrent joins.
-- 10. Harden GRANT/REVOKE across public tables (revoke anon & TRUNCATE/TRIGGER/
--     REFERENCES/MAINTAIN from authenticated) and set search_path TO ''.

-- 1. guard_split_member_link
CREATE OR REPLACE FUNCTION public.guard_split_member_link() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
begin
  if current_user not in ('authenticated', 'anon')
     or current_setting('kosha.trusted_write', true) = 'true' then
    return new;
  end if;

  if tg_op = 'UPDATE' and new.group_id is distinct from old.group_id then
    raise exception using errcode = '42501',
      message = 'Cannot move a member to another group.';
  end if;

  if exists (select 1 from public.split_groups where id = new.group_id and is_archived) then
    raise exception using errcode = '42501',
      message = 'This group is archived (read-only).';
  end if;

  if tg_op = 'UPDATE' and old.linked_user_id is not null and new.linked_user_id is null then
    raise exception using errcode = '42501',
      message = 'Unlinking members is managed by leaving or removing from the group';
  end if;

  if new.linked_user_id is not null
     and new.linked_user_id is distinct from auth.uid()
     and (tg_op = 'INSERT' or new.linked_user_id is distinct from old.linked_user_id) then
    raise exception using errcode = '42501',
      message = 'A member can only be linked to your own account. Others join with an invite.';
  end if;

  if (tg_op = 'INSERT' and (new.left_at is not null or new.archived_at is not null))
     or (tg_op = 'UPDATE' and (new.left_at is distinct from old.left_at
                               or new.archived_at is distinct from old.archived_at)) then
    raise exception using errcode = '42501',
      message = 'Leaving and removing members are managed by the server';
  end if;

  return new;
end;
$$;

-- 2. RLS policy hardening for Splitwise membership, access, and invites
DROP POLICY IF EXISTS "split_group_members: update own" ON public.split_group_members;
CREATE POLICY "split_group_members: update own" ON public.split_group_members FOR UPDATE TO authenticated
  USING (public.is_split_group_owner(group_id))
  WITH CHECK (public.is_split_group_owner(group_id));

DROP POLICY IF EXISTS "split_group_access: delete owner" ON public.split_group_access;
CREATE POLICY "split_group_access: delete owner" ON public.split_group_access FOR DELETE TO authenticated
  USING (
    public.is_split_group_owner(group_id)
    AND user_id IS DISTINCT FROM (SELECT auth.uid() AS uid)
    AND NOT EXISTS (SELECT 1 FROM public.split_groups g WHERE g.id = group_id AND g.is_archived)
  );

DROP POLICY IF EXISTS "split_group_access: insert owner" ON public.split_group_access;
CREATE POLICY "split_group_access: insert owner" ON public.split_group_access FOR INSERT TO authenticated
  WITH CHECK (
    ((SELECT auth.uid() AS uid) = user_id)
    AND (role = ANY (ARRAY['admin'::text, 'member'::text, 'viewer'::text]))
    AND public.is_split_group_owner(group_id)
    AND NOT EXISTS (SELECT 1 FROM public.split_groups g WHERE g.id = group_id AND g.is_archived)
  );

DROP POLICY IF EXISTS "split_group_access: update owner" ON public.split_group_access;
CREATE POLICY "split_group_access: update owner" ON public.split_group_access FOR UPDATE TO authenticated
  USING (
    public.is_split_group_owner(group_id)
    AND NOT EXISTS (SELECT 1 FROM public.split_groups g WHERE g.id = group_id AND g.is_archived)
  )
  WITH CHECK (
    (role = ANY (ARRAY['admin'::text, 'member'::text, 'viewer'::text]))
    AND public.is_split_group_owner(group_id)
    AND NOT EXISTS (SELECT 1 FROM public.split_groups g WHERE g.id = group_id AND g.is_archived)
  );

DROP POLICY IF EXISTS "split_group_invites: delete owner" ON public.split_group_invites;
CREATE POLICY "split_group_invites: delete owner" ON public.split_group_invites FOR DELETE TO authenticated
  USING (
    public.is_split_group_owner(group_id)
    AND NOT EXISTS (SELECT 1 FROM public.split_groups g WHERE g.id = group_id AND g.is_archived)
  );

DROP POLICY IF EXISTS "split_group_invites: insert owner" ON public.split_group_invites;
CREATE POLICY "split_group_invites: insert owner" ON public.split_group_invites FOR INSERT TO authenticated
  WITH CHECK (
    ((SELECT auth.uid() AS uid) = created_by)
    AND (role = ANY (ARRAY['viewer'::text, 'member'::text, 'admin'::text]))
    AND public.is_split_group_owner(group_id)
    AND NOT EXISTS (SELECT 1 FROM public.split_groups g WHERE g.id = group_id AND g.is_archived)
  );

DROP POLICY IF EXISTS "split_group_invites: update owner" ON public.split_group_invites;
CREATE POLICY "split_group_invites: update owner" ON public.split_group_invites FOR UPDATE TO authenticated
  USING (
    public.is_split_group_owner(group_id)
    AND NOT EXISTS (SELECT 1 FROM public.split_groups g WHERE g.id = group_id AND g.is_archived)
  )
  WITH CHECK (
    (role = ANY (ARRAY['viewer'::text, 'member'::text, 'admin'::text]))
    AND public.is_split_group_owner(group_id)
    AND NOT EXISTS (SELECT 1 FROM public.split_groups g WHERE g.id = group_id AND g.is_archived)
  );

-- 3. split_archive_member: also unlink removed member's personal ledger entries
CREATE OR REPLACE FUNCTION public.split_archive_member(p_member_id uuid) RETURNS public.split_group_members
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
  v_member public.split_group_members%rowtype;
  v_balance numeric;
begin
  if v_uid is null then raise exception using errcode = '28000', message = 'unauthenticated'; end if;

  select * into v_member from public.split_group_members where id = p_member_id for update;
  if not found then raise exception 'Member not found'; end if;

  perform 1 from public.split_groups where id = v_member.group_id for update;

  if not public.is_split_group_owner(v_member.group_id, v_uid) then
    raise exception using errcode = '42501', message = 'Only a group admin can remove members.';
  end if;
  if exists (select 1 from public.split_groups where id = v_member.group_id and is_archived) then
    raise exception using errcode = '42501', message = 'This group is archived (read-only).';
  end if;
  if v_member.archived_at is not null then return v_member; end if;
  if v_member.linked_user_id = v_uid then
    raise exception 'Use "Leave group" to remove yourself.';
  end if;

  v_balance := public.split_member_net_balance(p_member_id);
  if v_balance <> 0 then
    raise exception using errcode = 'P0001',
      message = format('This member still has an unsettled balance of %s. Settle up first.', v_balance);
  end if;

  update public.split_group_members set archived_at = now()
  where id = p_member_id
  returning * into v_member;

  if v_member.linked_user_id is not null then
    delete from public.split_group_access
    where group_id = v_member.group_id and user_id = v_member.linked_user_id;

    -- Keep the removed member's personal ledger entries intact, but unlink them
    -- so later personal edits cannot rewrite group records via triggers.
    update public.split_expenses e
    set linked_transaction_id = null
    from public.transactions t
    where e.group_id = v_member.group_id
      and t.id = e.linked_transaction_id
      and t.user_id = v_member.linked_user_id;

    update public.transactions t
    set linked_split_expense_id = null
    from public.split_expenses e
    where e.group_id = v_member.group_id
      and t.linked_split_expense_id = e.id
      and t.user_id = v_member.linked_user_id;

    update public.split_settlements s
    set payer_transaction_id = null
    from public.transactions t
    where s.group_id = v_member.group_id
      and t.id = s.payer_transaction_id
      and t.user_id = v_member.linked_user_id;

    update public.split_settlements s
    set payee_transaction_id = null
    from public.transactions t
    where s.group_id = v_member.group_id
      and t.id = s.payee_transaction_id
      and t.user_id = v_member.linked_user_id;

    update public.transactions t
    set linked_split_settlement_id = null
    from public.split_settlements s
    where s.group_id = v_member.group_id
      and t.linked_split_settlement_id = s.id
      and t.user_id = v_member.linked_user_id;
  end if;

  return v_member;
end;
$$;

-- 4. split_leave_group: serialize admin-count check and pin search_path TO ''
CREATE OR REPLACE FUNCTION public.split_leave_group(p_group_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
  v_owner_count integer := 0;
  v_has_access boolean := false;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kosha.split_admins:' || p_group_id::text, 0));

  select exists (
    select 1
    from public.split_group_access
    where group_id = p_group_id and user_id = v_uid
  ) into v_has_access;

  if not v_has_access then
    raise exception 'You do not have access to this group';
  end if;

  select count(*)::integer into v_owner_count
  from public.split_group_access
  where group_id = p_group_id and role = 'admin';

  if v_owner_count = 1 and exists (
    select 1
    from public.split_group_access
    where group_id = p_group_id and user_id = v_uid and role = 'admin'
  ) then
    raise exception 'You must assign another admin or delete the group first';
  end if;

  if exists (
    select 1
    from public.split_group_members m
    where m.group_id = p_group_id
      and m.linked_user_id = v_uid
      and public.split_member_net_balance(m.id) <> 0
  ) then
    raise exception 'Settle your balance in this trip before leaving.';
  end if;

  delete from public.split_group_access
  where group_id = p_group_id
    and user_id = v_uid;

  update public.split_group_members
  set linked_user_id = null,
      left_at = now()
  where group_id = p_group_id
    and linked_user_id = v_uid;

  -- The leaver's own ledger rows stay theirs. Unlink them so later edits or
  -- deletes in the group can't rewrite or remove them.
  update public.split_expenses e
  set linked_transaction_id = null
  from public.transactions t
  where e.group_id = p_group_id
    and t.id = e.linked_transaction_id
    and t.user_id = v_uid;

  update public.transactions t
  set linked_split_expense_id = null
  from public.split_expenses e
  where e.group_id = p_group_id
    and t.linked_split_expense_id = e.id
    and t.user_id = v_uid;

  update public.split_settlements s
  set payer_transaction_id = null
  from public.transactions t
  where s.group_id = p_group_id
    and t.id = s.payer_transaction_id
    and t.user_id = v_uid;

  update public.split_settlements s
  set payee_transaction_id = null
  from public.transactions t
  where s.group_id = p_group_id
    and t.id = s.payee_transaction_id
    and t.user_id = v_uid;

  update public.transactions t
  set linked_split_settlement_id = null
  from public.split_settlements s
  where s.group_id = p_group_id
    and t.linked_split_settlement_id = s.id
    and t.user_id = v_uid;
end;
$$;

-- 5a. split_record_settlement: safe idempotency, rounded amount, updated return row
CREATE OR REPLACE FUNCTION public.split_record_settlement(p_group_id uuid, p_payer_member_id uuid, p_payee_member_id uuid, p_amount numeric, p_settled_at date DEFAULT CURRENT_DATE, p_note text DEFAULT NULL::text, p_sync_transaction boolean DEFAULT true, p_id uuid DEFAULT NULL::uuid) RETURNS public.split_settlements
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
  v_row public.split_settlements%rowtype;
  v_amount numeric := round(p_amount, 2);
  v_payer_uid uuid;
  v_payee_uid uuid;
  v_payer_txn_id uuid;
  v_payee_txn_id uuid;
  v_payer_name text;
  v_payee_name text;
begin
  perform pg_catalog.set_config('kosha.trusted_write', 'true', true);
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'Settlement amount must be positive';
  end if;

  if p_payer_member_id is null or p_payee_member_id is null then
    raise exception 'Payer and payee are required';
  end if;

  if p_payer_member_id = p_payee_member_id then
    raise exception 'Payer and payee cannot be the same';
  end if;

  if not public.is_split_group_member_or_above(p_group_id, v_uid) then
    raise exception 'Split group not found';
  end if;

  if exists (select 1 from public.split_groups where id = p_group_id and is_archived) then
    raise exception using errcode = '42501', message = 'This group is archived (read-only).';
  end if;

  -- Members who left can still settle what they owe; removed members can't.
  select linked_user_id, display_name into v_payer_uid, v_payer_name
  from public.split_group_members where id = p_payer_member_id and group_id = p_group_id and archived_at is null;
  if not found then
    raise exception 'Payer is not in this group';
  end if;

  select linked_user_id, display_name into v_payee_uid, v_payee_name
  from public.split_group_members where id = p_payee_member_id and group_id = p_group_id and archived_at is null;
  if not found then
    raise exception 'Payee is not in this group';
  end if;

  p_id := coalesce(p_id, gen_random_uuid());

  insert into public.split_settlements (
    id,
    group_id,
    payer_member_id,
    payee_member_id,
    amount,
    settled_at,
    note,
    user_id
  ) values (
    p_id,
    p_group_id,
    p_payer_member_id,
    p_payee_member_id,
    v_amount,
    coalesce(p_settled_at, current_date),
    nullif(btrim(coalesce(p_note, '')), ''),
    v_uid
  ) on conflict (id) do nothing
  returning * into v_row;

  if not found then
    select * into v_row
    from public.split_settlements
    where id = p_id and group_id = p_group_id and user_id = v_uid;
    if not found then
      raise exception using errcode = '42501', message = 'Conflict on settlement ID';
    end if;
    return v_row;
  end if;

  if p_sync_transaction then
    -- Payer sees: "Settled with [payee name]"
    if v_payer_uid is not null and v_payer_uid = v_uid and not exists (
      select 1 from public.transactions
      where linked_split_settlement_id = v_row.id
        and user_id = v_payer_uid
    ) then
      insert into public.transactions (date, type, description, amount, category, user_id, is_repayment, linked_split_settlement_id, notes)
      values (coalesce(p_settled_at, current_date), 'expense', 'Settled with ' || coalesce(v_payee_name, 'member'), v_amount, 'other', v_uid, true, v_row.id, nullif(btrim(coalesce(p_note, '')), ''))
      returning id into v_payer_txn_id;
    end if;

    -- Payee sees: "Received from [payer name]"
    if v_payee_uid is not null and v_payee_uid = v_uid and not exists (
      select 1 from public.transactions
      where linked_split_settlement_id = v_row.id
        and user_id = v_payee_uid
    ) then
      insert into public.transactions (date, type, description, amount, category, user_id, is_repayment, linked_split_settlement_id, notes)
      values (coalesce(p_settled_at, current_date), 'income', 'Received from ' || coalesce(v_payer_name, 'member'), v_amount, 'other', v_uid, true, v_row.id, nullif(btrim(coalesce(p_note, '')), ''))
      returning id into v_payee_txn_id;
    end if;

    if v_payer_txn_id is not null or v_payee_txn_id is not null then
      update public.split_settlements
      set payer_transaction_id = coalesce(v_payer_txn_id, payer_transaction_id),
          payee_transaction_id = coalesce(v_payee_txn_id, payee_transaction_id)
      where id = v_row.id
      returning * into v_row;
    end if;
  end if;

  return v_row;
end;
$$;

-- 5b. split_create_expense: safe idempotency, fail on already-paid bill link, search_path TO ''
CREATE OR REPLACE FUNCTION public.split_create_expense(p_group_id uuid, p_paid_by_member_id uuid, p_description text, p_amount numeric, p_expense_date date DEFAULT CURRENT_DATE, p_split_method text DEFAULT 'equal'::text, p_notes text DEFAULT NULL::text, p_splits jsonb DEFAULT '[]'::jsonb, p_sync_transaction boolean DEFAULT true, p_transaction_category text DEFAULT 'other'::text, p_id uuid DEFAULT NULL::uuid, p_payment_mode text DEFAULT NULL::text, p_linked_bill_id uuid DEFAULT NULL::uuid) RETURNS public.split_expenses
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
  v_group public.split_groups%rowtype;
  v_expense public.split_expenses%rowtype;
  v_sum numeric := 0;
  v_item jsonb;
  v_member_id uuid;
  v_share numeric;
  v_percent numeric;
  v_shares numeric;
  v_payer_uid uuid;
  v_txn_id uuid;
  v_bill_result json;
begin
  perform pg_catalog.set_config('kosha.trusted_write', 'true', true);
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if exists (select 1 from public.split_groups where id = p_group_id and is_archived) then
    raise exception using errcode = '42501', message = 'This group is archived (read-only).';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Expense amount must be positive';
  end if;

  if p_description is null or btrim(p_description) = '' then
    raise exception 'Expense description is required';
  end if;

  if p_split_method not in ('equal', 'exact', 'percent', 'shares') then
    raise exception 'Invalid split method';
  end if;

  if p_payment_mode is not null
     and p_payment_mode not in ('upi', 'credit_card', 'debit_card', 'cash', 'net_banking', 'wallet', 'other') then
    raise exception 'Unknown payment mode';
  end if;

  select * into v_group
  from public.split_groups
  where id = p_group_id;

  if not found then
    raise exception 'Split group not found';
  end if;

  if not public.is_split_group_member_or_above(p_group_id, v_uid) then
    raise exception 'Split group not found';
  end if;

  select linked_user_id into v_payer_uid
  from public.split_group_members m
  where m.id = p_paid_by_member_id
    and m.group_id = p_group_id
    and m.archived_at is null
    and m.left_at is null;

  if not found then
    raise exception 'Payer must be a member of the group';
  end if;

  if p_linked_bill_id is not null and not (p_sync_transaction and v_payer_uid = v_uid) then
    raise exception 'Only the person who paid can link a bill to this expense';
  end if;

  if p_splits is null or jsonb_typeof(p_splits) <> 'array' or jsonb_array_length(p_splits) = 0 then
    raise exception 'At least one split row is required';
  end if;

  p_id := coalesce(p_id, gen_random_uuid());

  insert into public.split_expenses (
    id,
    group_id,
    paid_by_member_id,
    description,
    amount,
    expense_date,
    split_method,
    notes,
    user_id
  ) values (
    p_id,
    p_group_id,
    p_paid_by_member_id,
    btrim(p_description),
    p_amount,
    coalesce(p_expense_date, current_date),
    p_split_method,
    nullif(btrim(coalesce(p_notes, '')), ''),
    v_uid
  ) on conflict (id) do nothing
  returning * into v_expense;

  if not found then
    select * into v_expense
    from public.split_expenses
    where id = p_id and group_id = p_group_id and user_id = v_uid;
    if not found then
      raise exception using errcode = '42501', message = 'Conflict on expense ID';
    end if;
    if exists (select 1 from public.split_expense_splits where expense_id = v_expense.id) then
      return v_expense;
    end if;
  end if;

  for v_item in select * from jsonb_array_elements(p_splits)
  loop
    v_member_id := nullif(v_item->>'member_id', '')::uuid;
    v_share := round(coalesce((v_item->>'share')::numeric, 0), 2);
    v_percent := nullif(v_item->>'percent', '')::numeric;
    v_shares := nullif(v_item->>'shares', '')::numeric;

    if v_member_id is null then
      raise exception 'split member_id is required';
    end if;

    if v_share < 0 then
      raise exception 'split share cannot be negative';
    end if;

    if not exists (
      select 1
      from public.split_group_members m
      where m.id = v_member_id
        and m.group_id = p_group_id
        and m.archived_at is null
        and m.left_at is null
    ) then
      raise exception 'Split includes a member outside this group';
    end if;

    insert into public.split_expense_splits (
      expense_id,
      member_id,
      share,
      percent,
      shares,
      user_id
    ) values (
      v_expense.id,
      v_member_id,
      v_share,
      v_percent,
      v_shares,
      v_uid
    );

    v_sum := v_sum + v_share;
  end loop;

  if v_sum <> round(p_amount, 2) then
    raise exception 'Split total (%) does not match amount (%)', v_sum, p_amount;
  end if;

  if p_sync_transaction and v_payer_uid = v_uid then
    insert into public.transactions (
      date, type, description, amount, category, payment_mode, user_id, linked_split_expense_id, notes
    ) values (
      coalesce(p_expense_date, current_date),
      'expense',
      btrim(p_description),
      p_amount,
      coalesce(p_transaction_category, 'other'),
      coalesce(p_payment_mode, 'upi'),
      v_uid,
      v_expense.id,
      nullif(btrim(coalesce(p_notes, '')), '')
    ) returning id into v_txn_id;

    update public.split_expenses
    set linked_transaction_id = v_txn_id
    where id = v_expense.id
    returning * into v_expense;

    if p_linked_bill_id is not null then
      v_bill_result := public.mark_liability_paid(p_linked_bill_id, v_uid, coalesce(p_expense_date, current_date), v_txn_id);
      if coalesce((v_bill_result->>'already_paid')::boolean, false) then
        raise exception 'This bill is already marked as paid.';
      end if;
    end if;
  end if;

  return v_expense;
end;
$$;

-- 5c. split_create_group_invite: normalize role + safe idempotency + search_path TO ''
CREATE OR REPLACE FUNCTION public.split_create_group_invite(p_group_id uuid, p_role text DEFAULT 'member'::text, p_id uuid DEFAULT NULL::uuid) RETURNS public.split_group_invites
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
  v_role text := lower(btrim(coalesce(p_role, 'member')));
  v_invite public.split_group_invites%rowtype;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if v_role not in ('viewer', 'member', 'admin') then
    raise exception 'Invalid invite role';
  end if;

  if not public.is_split_group_owner(p_group_id, v_uid) then
    raise exception 'Split group not found';
  end if;

  if exists (select 1 from public.split_groups where id = p_group_id and is_archived) then
    raise exception using errcode = '42501', message = 'This group is archived (read-only).';
  end if;

  p_id := coalesce(p_id, gen_random_uuid());

  insert into public.split_group_invites (
    id,
    group_id,
    role,
    created_by
  ) values (
    p_id,
    p_group_id,
    v_role,
    v_uid
  ) on conflict (id) do nothing
  returning * into v_invite;

  if not found then
    select * into v_invite
    from public.split_group_invites
    where id = p_id and group_id = p_group_id and created_by = v_uid;
    if not found then
      raise exception using errcode = '42501', message = 'Conflict on invite ID';
    end if;
  end if;

  return v_invite;
end;
$$;

-- 5d. create_loan: safe idempotency, round(p_amount, 2), search_path TO ''
CREATE OR REPLACE FUNCTION public.create_loan(p_user_id uuid, p_direction text, p_counterparty text, p_amount numeric, p_interest_rate numeric DEFAULT 0, p_loan_date date DEFAULT CURRENT_DATE, p_due_date date DEFAULT NULL::date, p_note text DEFAULT NULL::text, p_id uuid DEFAULT NULL::uuid) RETURNS json
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_loan   public.loans%rowtype;
  v_amount numeric := round(p_amount, 2);
  v_txn_id uuid;
  v_txn_type  text;
  v_description  text;
begin
  perform pg_catalog.set_config('kosha.trusted_write', 'true', true);
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception 'Authentication required';
  end if;

  if v_amount is null or v_amount <= 0 then
    raise exception 'Loan amount must be positive';
  end if;

  if p_direction not in ('given', 'taken') then
    raise exception 'Direction must be given or taken';
  end if;

  if p_counterparty is null or btrim(p_counterparty) = '' then
    raise exception 'Counterparty name is required';
  end if;

  v_txn_type := case p_direction when 'given' then 'expense' else 'income' end;

  v_description := case p_direction
    when 'given' then 'Loan given to ' || btrim(p_counterparty)
    else              'Loan taken from ' || btrim(p_counterparty)
  end;

  p_id := coalesce(p_id, gen_random_uuid());

  insert into public.loans (
    id, direction, counterparty, amount, interest_rate,
    loan_date, due_date, note, settled, amount_settled, user_id
  ) values (
    p_id,
    p_direction,
    btrim(p_counterparty),
    v_amount,
    coalesce(p_interest_rate, 0),
    coalesce(p_loan_date, current_date),
    p_due_date,
    nullif(btrim(coalesce(p_note, '')), ''),
    false,
    0,
    p_user_id
  )
  on conflict (id) do nothing
  returning * into v_loan;

  if not found then
    select * into v_loan from public.loans where id = p_id and user_id = p_user_id;
    if not found then
      raise exception using errcode = '42501', message = 'Conflict on loan ID';
    end if;
  end if;

  insert into public.transactions (
    date, type, description, amount, category,
    is_repayment, payment_mode, user_id,
    linked_loan_id, notes
  )
  select
    coalesce(p_loan_date, current_date),
    v_txn_type,
    v_description,
    v_amount,
    'loans',
    false,
    'other',
    p_user_id,
    v_loan.id,
    nullif(btrim(coalesce(p_note, '')), '')
  where not exists (
    select 1 from public.transactions where linked_loan_id = v_loan.id and is_repayment = false and user_id = p_user_id
  )
  returning id into v_txn_id;

  if v_txn_id is null then
    select id into v_txn_id
    from public.transactions
    where linked_loan_id = v_loan.id and is_repayment = false and user_id = p_user_id
    limit 1;
  end if;

  return json_build_object(
    'loan_id',        v_loan.id,
    'transaction_id', v_txn_id,
    'direction',      v_loan.direction,
    'counterparty',   v_loan.counterparty,
    'amount',         v_loan.amount,
    'interest_rate',  v_loan.interest_rate,
    'loan_date',      v_loan.loan_date,
    'due_date',       v_loan.due_date,
    'note',           v_loan.note,
    'settled',        v_loan.settled,
    'amount_settled', v_loan.amount_settled,
    'created_at',     v_loan.created_at
  );
end;
$$;

-- 6a. mark_liability_paid: enforce caller ownership & search_path TO ''
CREATE OR REPLACE FUNCTION public.mark_liability_paid(p_liability_id uuid, p_user_id uuid, p_paid_on date DEFAULT NULL::date, p_transaction_id uuid DEFAULT NULL::uuid, p_amount numeric DEFAULT NULL::numeric, p_payment_mode text DEFAULT NULL::text) RETURNS json
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_liability public.liabilities%rowtype;
  v_txn public.transactions%rowtype;
  v_txn_id uuid;
  v_next_due date;
  v_txn_mode text;
  v_amount numeric;
  v_paid_on date := least(greatest(coalesce(p_paid_on, current_date), current_date - 366), current_date + 1);
  v_anchor date;
  v_step int;
  v_k int;
begin
  perform pg_catalog.set_config('kosha.trusted_write', 'true', true);
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception using errcode = '28000', message = 'Authentication required';
  end if;

  select * into v_liability from public.liabilities
  where id = p_liability_id and user_id = p_user_id
  for update;
  if not found then raise exception 'Liability not found or access denied'; end if;

  if v_liability.paid then
    -- Idempotent: a retry after a lost response returns the original result.
    return json_build_object(
      'transaction_id', v_liability.linked_transaction_id,
      'liability_id', p_liability_id,
      'next_due_date', null,
      'already_paid', true
    );
  end if;

  if p_payment_mode is not null
     and p_payment_mode not in ('upi', 'credit_card', 'debit_card', 'cash', 'net_banking', 'wallet', 'other') then
    raise exception 'Unknown payment mode';
  end if;

  if p_transaction_id is not null then
    select * into v_txn from public.transactions
    where id = p_transaction_id and user_id = p_user_id
    for update;
    if not found then raise exception 'Transaction not found or access denied'; end if;
    if v_txn.type <> 'expense' then
      raise exception 'Only an expense can be linked to a bill';
    end if;
    if v_txn.linked_bill_id is not null and v_txn.linked_bill_id <> p_liability_id then
      raise exception 'This transaction is already linked to another bill';
    end if;
    if v_txn.linked_split_settlement_id is not null
       or v_txn.linked_loan_id is not null then
      raise exception 'This transaction is managed by Splitwise or a loan and cannot be linked to a bill';
    end if;

    if v_txn.linked_bill_id is distinct from p_liability_id then
      update public.transactions set linked_bill_id = p_liability_id where id = p_transaction_id;
    end if;
    v_txn_id := p_transaction_id;
    v_paid_on := v_txn.date;
  else
    v_amount := round(coalesce(p_amount, v_liability.amount), 2);
    if v_amount is null or v_amount <= 0 then raise exception 'Payment amount must be positive'; end if;

    v_txn_mode := coalesce(p_payment_mode, case v_liability.payment_mode
      when 'card' then 'credit_card'
      when 'bank' then 'net_banking'
      when 'upi' then 'upi'
      when 'cash' then 'cash'
      else 'other'
    end);

    insert into public.transactions (date, type, description, amount, category, is_repayment, payment_mode, user_id, linked_bill_id)
    values (v_paid_on, 'expense', v_liability.description, v_amount, 'bills', false, v_txn_mode, p_user_id, p_liability_id)
    returning id into v_txn_id;
  end if;

  update public.liabilities
  set paid = true, linked_transaction_id = v_txn_id, paid_at = v_paid_on,
      payment_txn_created = (p_transaction_id is null)
  where id = p_liability_id;

  if v_liability.is_recurring and v_liability.recurrence is not null then
    v_step := case v_liability.recurrence when 'quarterly' then 3 when 'yearly' then 12 else 1 end;
    v_anchor := coalesce(v_liability.recurrence_anchor, v_liability.due_date);
    v_k := ((extract(year from v_liability.due_date) - extract(year from v_anchor)) * 12
          + (extract(month from v_liability.due_date) - extract(month from v_anchor)))::int + v_step;
    v_next_due := (v_anchor + make_interval(months => v_k))::date;

    insert into public.liabilities (description, amount, due_date, is_recurring, recurrence, paid, payment_mode, user_id, recurrence_anchor)
    values (v_liability.description, v_liability.amount, v_next_due, true, v_liability.recurrence, false,
            v_liability.payment_mode, p_user_id, v_anchor);
  end if;

  return json_build_object('transaction_id', v_txn_id, 'liability_id', p_liability_id, 'next_due_date', v_next_due);
end;
$$;

-- 6b. record_loan_payment: enforce caller ownership, verify p_id is this loan's repayment, search_path TO ''
CREATE OR REPLACE FUNCTION public.record_loan_payment(p_loan_id uuid, p_user_id uuid, p_amount numeric, p_id uuid DEFAULT NULL::uuid, p_paid_on date DEFAULT NULL::date, p_payment_mode text DEFAULT NULL::text) RETURNS json
    LANGUAGE plpgsql
    SET search_path TO ''
    AS $$
declare
  v_loan public.loans%rowtype;
  v_existing public.transactions%rowtype;
  v_new_settled numeric;
  v_fully_settled boolean;
  v_txn_type text;
  v_paid_on date := least(greatest(coalesce(p_paid_on, current_date), current_date - 366), current_date + 1);
begin
  perform pg_catalog.set_config('kosha.trusted_write', 'true', true);
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception using errcode = '28000', message = 'Authentication required';
  end if;

  p_amount := round(p_amount, 2);
  if p_amount is null or p_amount <= 0 then raise exception 'Payment amount must be positive'; end if;
  if p_payment_mode is not null
     and p_payment_mode not in ('upi', 'credit_card', 'debit_card', 'cash', 'net_banking', 'wallet', 'other') then
    raise exception 'Unknown payment mode';
  end if;

  select * into v_loan from public.loans
  where id = p_loan_id and user_id = p_user_id
  for update;
  if not found then raise exception 'Loan not found or access denied'; end if;

  -- Idempotency first: a retry with the same repayment id returns the original outcome.
  if p_id is not null then
    select * into v_existing from public.transactions where id = p_id and user_id = p_user_id;
    if found then
      if v_existing.linked_loan_id is distinct from p_loan_id or v_existing.is_repayment is not true then
        raise exception using errcode = '42501', message = 'Conflict on payment transaction ID';
      end if;
      return json_build_object(
        'transaction_id', p_id, 'loan_id', p_loan_id, 'payment_amount', v_existing.amount,
        'new_amount_settled', v_loan.amount_settled, 'fully_settled', v_loan.settled
      );
    end if;
  end if;

  if v_loan.settled then raise exception 'Loan is already fully settled'; end if;

  v_new_settled := v_loan.amount_settled + p_amount;
  if v_new_settled > v_loan.amount then
    raise exception 'Payment exceeds remaining balance (remaining: %)', (v_loan.amount - v_loan.amount_settled);
  end if;
  v_fully_settled := v_new_settled >= v_loan.amount;
  v_txn_type := case v_loan.direction when 'given' then 'income' else 'expense' end;

  insert into public.transactions (id, date, type, description, amount, category, is_repayment, payment_mode, user_id, linked_loan_id)
  values (coalesce(p_id, gen_random_uuid()), v_paid_on, v_txn_type, 'Loan payment: ' || v_loan.counterparty,
          p_amount, 'loans', true, coalesce(p_payment_mode, 'other'), p_user_id, p_loan_id)
  returning id into p_id;

  update public.loans set amount_settled = v_new_settled, settled = v_fully_settled where id = p_loan_id;

  return json_build_object('transaction_id', p_id, 'loan_id', p_loan_id, 'payment_amount', p_amount,
                           'new_amount_settled', v_new_settled, 'fully_settled', v_fully_settled);
end;
$$;

-- 7. sync_split_to_transaction & sync_transaction_to_split hardening
CREATE OR REPLACE FUNCTION public.sync_split_to_transaction() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.linked_transaction_id is not null then
    perform pg_catalog.set_config('kosha.syncing_split', 'true', true);
    begin
      update public.transactions
         set amount      = new.amount,
             description = new.description,
             date        = new.expense_date
       where id = new.linked_transaction_id
         and linked_split_expense_id = new.id
         and (amount      is distinct from new.amount
           or description is distinct from new.description
           or date        is distinct from new.expense_date);
      perform pg_catalog.set_config('kosha.syncing_split', 'false', true);
    exception when others then
      perform pg_catalog.set_config('kosha.syncing_split', 'false', true);
      raise;
    end;
  end if;
  return new;
end;
$$;

CREATE OR REPLACE FUNCTION public.sync_transaction_to_split() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if new.linked_split_expense_id is not null then
    if new.amount is distinct from old.amount then
      if current_setting('kosha.syncing_split', true) is distinct from 'true' then
        raise exception 'Cannot change the amount of a shared expense directly. Please edit it in the Splitwise group instead.';
      end if;
    end if;
    if nullif(btrim(coalesce(new.description, '')), '') is not null then
      update public.split_expenses e
         set description  = btrim(new.description),
             expense_date = new.date
       where e.id = new.linked_split_expense_id
         and e.linked_transaction_id = new.id
         and exists (
           select 1 from public.split_groups g
           where g.id = e.group_id and not g.is_archived
         )
         and exists (
           select 1 from public.split_group_access a
           where a.group_id = e.group_id
             and a.user_id = new.user_id
             and a.role in ('admin', 'member')
         )
         and (e.description  is distinct from btrim(new.description)
           or e.expense_date is distinct from new.date);
    end if;
  end if;
  return new;
end;
$$;

-- 8. get_transaction_signal_aggregates: consistent filtering + search_path TO ''
CREATE OR REPLACE FUNCTION public.get_transaction_signal_aggregates(p_user_id uuid, p_type text DEFAULT NULL::text, p_category text DEFAULT NULL::text, p_payment_mode text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_start_date date DEFAULT NULL::date, p_end_date date DEFAULT NULL::date, p_linked_loan_id uuid DEFAULT NULL::uuid, p_linked_bill_id uuid DEFAULT NULL::uuid, p_linked_split_expense_id uuid DEFAULT NULL::uuid, p_linked_split_settlement_id uuid DEFAULT NULL::uuid) RETURNS json
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
declare
  v_needle text;
  v_result json;
begin
  -- Normalise the search needle the same way the JS client does
  v_needle := lower(trim(regexp_replace(coalesce(p_search, ''), '[,%()]', ' ', 'g')));
  if v_needle = '' then
    v_needle := null;
  end if;

  with matched_categories as (
    select c.id
    from (
      values
        ('food','food'),('transport','transport'),('shopping','shopping'),
        ('entertainment','entertainment'),('health','health'),('utilities','utilities'),
        ('travel','travel'),('education','education'),('personal','personal'),
        ('home','home'),('insurance','insurance'),('taxes','taxes'),
        ('gifts','gifts'),('investments','investments'),('salary','salary'),
        ('freelance','freelance'),('business','business'),('rental','rental'),
        ('dividends','dividends'),('loans','loans'),('bills','bills'),('other','other')
    ) as c(id, label)
    where v_needle is not null
      and lower(c.label) like '%' || v_needle || '%'
    union
    select uc.id
    from public.user_categories uc
    where v_needle is not null
      and uc.user_id = p_user_id
      and lower(uc.label) like '%' || v_needle || '%'
  ),
  filtered as (
    select t.date, t.type, t.category, t.payment_mode
    from public.transactions t
    where t.user_id = p_user_id
      and (p_type         is null or t.type         = p_type)
      and (p_category     is null or t.category     = p_category)
      and (p_payment_mode is null or t.payment_mode = p_payment_mode)
      and (p_start_date   is null or t.date        >= p_start_date)
      and (p_end_date     is null or t.date        <= p_end_date)
      and (p_linked_loan_id is null or t.linked_loan_id = p_linked_loan_id)
      and (p_linked_bill_id is null or t.linked_bill_id = p_linked_bill_id)
      and (p_linked_split_expense_id is null or t.linked_split_expense_id = p_linked_split_expense_id)
      and (p_linked_split_settlement_id is null or t.linked_split_settlement_id = p_linked_split_settlement_id)
      and (
        v_needle is null
        or lower(t.description) like '%' || v_needle || '%'
        or lower(coalesce(t.notes, '')) like '%' || v_needle || '%'
        or t.category in (select mc.id from matched_categories mc)
      )
  )
  select json_build_object(
    'rowCount',              coalesce(agg.row_count, 0),
    'activeDays',            coalesce(agg.active_days, 0),
    'minDate',               agg.min_date,
    'maxDate',               agg.max_date,
    'expenseCount',          coalesce(agg.expense_count, 0),
    'paymentModeCounts',     coalesce(pm.counts, '{}'::json),
    'expenseCategoryCounts', coalesce(ec.counts, '{}'::json)
  )
  into v_result
  from (
    select
      count(*)                                 as row_count,
      count(distinct date)                     as active_days,
      min(date)::text                          as min_date,
      max(date)::text                          as max_date,
      count(*) filter (where type = 'expense') as expense_count
    from filtered
  ) agg
  cross join lateral (
    select json_object_agg(payment_mode, cnt) as counts
    from (
      select coalesce(f.payment_mode, 'other') as payment_mode, count(*) as cnt
      from filtered f
      group by coalesce(f.payment_mode, 'other')
    ) s
  ) pm
  cross join lateral (
    select json_object_agg(category, cnt) as counts
    from (
      select coalesce(f.category, 'other') as category, count(*) as cnt
      from filtered f
      where f.type = 'expense'
      group by coalesce(f.category, 'other')
    ) s
  ) ec;

  return coalesce(v_result, json_build_object(
    'rowCount', 0, 'activeDays', 0, 'minDate', null, 'maxDate', null,
    'expenseCount', 0, 'paymentModeCounts', '{}'::json, 'expenseCategoryCounts', '{}'::json
  ));
end;
$$;

-- 9. consume_wallet_invite: lock both participants in canonical order + search_path TO ''
CREATE OR REPLACE FUNCTION public.consume_wallet_invite(p_token text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
  v_invite_id uuid;
  v_invite_creator uuid;
  v_invite_expires_at timestamptz;
  v_invite_used_by uuid;
  v_rows_updated integer;
  v_first text;
  v_second text;
begin
  if v_uid is null then
    return jsonb_build_object('consumed', false, 'reason', 'unauthenticated');
  end if;

  select id, created_by, expires_at, used_by
    into v_invite_id, v_invite_creator, v_invite_expires_at, v_invite_used_by
  from public.invites
  where token = p_token
  for update;

  if not found then
    return jsonb_build_object('consumed', false, 'reason', 'invite-not-found-or-used');
  end if;

  if v_invite_used_by is not null then
    return jsonb_build_object('consumed', false, 'reason', 'invite-not-found-or-used');
  end if;

  if v_invite_creator = v_uid then
    return jsonb_build_object('consumed', false, 'reason', 'cannot-consume-own-invite');
  end if;

  v_first := least(v_uid::text, v_invite_creator::text);
  v_second := greatest(v_uid::text, v_invite_creator::text);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kosha.wallet_link:' || v_first, 0));
  if v_second <> v_first then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kosha.wallet_link:' || v_second, 0));
  end if;

  -- 1:1 partner model: reject if either party is already linked to someone.
  if exists (
    select 1 from public.invites
    where used_by is not null
      and (created_by = v_uid or used_by = v_uid
        or created_by = v_invite_creator or used_by = v_invite_creator)
  ) then
    return jsonb_build_object('consumed', false, 'reason', 'already-linked');
  end if;

  if v_invite_expires_at is not null and v_invite_expires_at <= now() then
    return jsonb_build_object('consumed', false, 'reason', 'invite-expired');
  end if;

  update public.invites
     set used_by = v_uid, used_at = now()
   where id = v_invite_id
     and used_by is null;
  get diagnostics v_rows_updated = row_count;

  if v_rows_updated = 0 then
    return jsonb_build_object('consumed', false, 'reason', 'invite-not-found-or-used');
  end if;

  return jsonb_build_object('consumed', true, 'inviteId', v_invite_id);
end;
$$;

-- 10. Pin search_path TO '' on remaining SECURITY DEFINER helper/trigger functions
CREATE OR REPLACE FUNCTION public.check_user_category_limit() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if (
    select count(*) from public.user_categories
    where user_id = NEW.user_id and archived = false
  ) >= 15 then
    raise exception 'Maximum 15 custom categories allowed per user';
  end if;
  return NEW;
end;
$$;

CREATE OR REPLACE FUNCTION public.cleanup_access_after_member_delete() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if old.linked_user_id is not null then
    delete from public.split_group_access
    where group_id = old.group_id
      and user_id = old.linked_user_id;
  end if;
  return old;
end;
$$;

CREATE OR REPLACE FUNCTION public.has_split_group_access(p_group_id uuid, p_user_id uuid DEFAULT auth.uid()) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1
    from public.split_group_access a
    where a.group_id = p_group_id
      and a.user_id = p_user_id
      and (auth.uid() is null or p_user_id = auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION public.is_split_group_member_or_above(p_group_id uuid, p_user_id uuid DEFAULT auth.uid()) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1
    from public.split_group_access a
    where a.group_id = p_group_id
      and a.user_id = p_user_id
      and a.role in ('admin', 'member')
      and (auth.uid() is null or p_user_id = auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION public.is_split_group_owner(p_group_id uuid, p_user_id uuid DEFAULT auth.uid()) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select exists (
    select 1
    from public.split_group_access a
    where a.group_id = p_group_id
      and a.user_id = p_user_id
      and a.role = 'admin'
      and (auth.uid() is null or p_user_id = auth.uid())
  );
$$;

CREATE OR REPLACE FUNCTION public.split_group_member_profiles(p_group_id uuid) RETURNS TABLE(user_id uuid, display_name text, avatar_url text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select distinct
    p.id as user_id,
    p.display_name,
    p.avatar_url
  from public.split_group_members m
  join public.profiles p on p.id = m.linked_user_id
  where m.group_id = p_group_id
    and public.has_split_group_access(p_group_id, auth.uid());
$$;

-- 11. Tighten table and default privileges: remove anon & unnecessary DDL/TRUNCATE grants
REVOKE ALL ON TABLE
  public.bug_reports,
  public.category_budgets,
  public.financial_events,
  public.invites,
  public.liabilities,
  public.loans,
  public.monthly_net_changes,
  public.profiles,
  public.reconciliation_reviews,
  public.split_expense_splits,
  public.split_expenses,
  public.split_group_access,
  public.split_group_invites,
  public.split_group_members,
  public.split_groups,
  public.split_settlements,
  public.transactions,
  public.user_categories
FROM anon;

REVOKE TRUNCATE, REFERENCES, TRIGGER, MAINTAIN ON TABLE
  public.bug_reports,
  public.category_budgets,
  public.financial_events,
  public.invites,
  public.liabilities,
  public.loans,
  public.monthly_net_changes,
  public.profiles,
  public.reconciliation_reviews,
  public.split_expense_splits,
  public.split_expenses,
  public.split_group_access,
  public.split_group_invites,
  public.split_group_members,
  public.split_groups,
  public.split_settlements,
  public.transactions,
  public.user_categories
FROM authenticated;

REVOKE INSERT, UPDATE, DELETE ON TABLE
  public.financial_events,
  public.monthly_net_changes
FROM authenticated;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.bug_reports FROM authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon;

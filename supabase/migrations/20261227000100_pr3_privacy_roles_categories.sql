-- PR 3: Database privacy, invite role upgrades, member identity guards,
-- category search/limit fixes, row locks, duplicate index cleanup, and default privilege hardening.
-- Synced with supabase/schema.sql.
-- Note: Existing function grants are preserved by CREATE OR REPLACE FUNCTION.

BEGIN;

-- H4: Hide split events from linked wallet partners (covers all 5 split entity_type values).
DROP POLICY IF EXISTS "financial_events: select own" ON public.financial_events;
CREATE POLICY "financial_events: select own" ON public.financial_events FOR SELECT TO authenticated USING (
  user_id = (select auth.uid())
  OR (
    public.is_linked(user_id)
    AND entity_type NOT IN (
      'split_group',
      'split_group_member',
      'split_expense',
      'split_settlement',
      'split_group_invite'
    )
  )
);

-- Function: public.check_user_category_limit()
CREATE OR REPLACE FUNCTION public.check_user_category_limit() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if tg_op = 'UPDATE' then
    if NEW.archived = true then
      return NEW;
    end if;
    if OLD.archived = false and NEW.user_id = OLD.user_id then
      return NEW;
    end if;
  end if;

  if NEW.archived = true then
    return NEW;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('kosha.user_categories:' || NEW.user_id::text, 0)
  );

  if (
    select count(*) from public.user_categories
    where user_id = NEW.user_id
      and archived = false
      and (tg_op = 'INSERT' or id is distinct from NEW.id)
  ) >= 15 then
    raise exception 'Maximum 15 custom categories allowed per user';
  end if;
  return NEW;
end;
$$;

-- Function: public.delete_loan_with_txns(uuid)
CREATE OR REPLACE FUNCTION public.delete_loan_with_txns(p_id uuid) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_rows integer;
begin
  if v_uid is null then
    raise exception using errcode = '28000', message = 'unauthenticated';
  end if;
  if p_id is null then
    raise exception using errcode = '22023', message = 'p_id is required';
  end if;

  select user_id into v_owner from public.loans where id = p_id for update;
  if v_owner is null then return false; end if;
  if v_owner <> v_uid then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;

  delete from public.loans where id = p_id and user_id = v_uid;
  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

-- Function: public.get_transaction_signal_aggregates(uuid,text,text,text,text,date,date,uuid,uuid,uuid,uuid)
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
        ('food','Food & Dining'),
        ('groceries','Groceries'),
        ('vehicle','Vehicle'),
        ('fuel','Fuel'),
        ('travel','Travel'),
        ('electronics','Electronics'),
        ('medical','Medical'),
        ('utilities','Utilities'),
        ('personal','Personal'),
        ('cigarette','Cigarettes & Tobacco'),
        ('entertainment','Entertainment'),
        ('education','Education'),
        ('shopping','Shopping'),
        ('dining_out','Dining Out'),
        ('insurance','Insurance'),
        ('credit_card','Credit Card'),
        ('rent','Rent'),
        ('subscription','Subscriptions'),
        ('transfer','Transfer'),
        ('gift','Gift'),
        ('charity','Charity'),
        ('taxes','Taxes'),
        ('bills','Bills'),
        ('salon','Salon & Grooming'),
        ('gym','Gym & Fitness'),
        ('pets','Pets'),
        ('baby','Baby & Kids'),
        ('home','Home Maintenance'),
        ('internet','Internet & WiFi'),
        ('laundry','Laundry'),
        ('parking','Parking & Tolls'),
        ('emi','EMI'),
        ('clothing','Clothing'),
        ('household','Household Supplies'),
        ('mobile_recharge','Mobile Recharge'),
        ('public_transport','Public Transport'),
        ('office_expense','Office Expense'),
        ('fees_penalties','Fees & Penalties'),
        ('legal','Legal'),
        ('events','Events & Occasions'),
        ('party_expense','Party & Celebration'),
        ('other','Other'),
        ('salary','Salary'),
        ('rent_income','Rent'),
        ('dividend','Dividend'),
        ('share_market','Share Market'),
        ('business_profit','Business Profit'),
        ('interest','Interest'),
        ('freelance','Freelance'),
        ('bonus','Bonus'),
        ('refund','Refund'),
        ('side_hustle','Side Hustle'),
        ('cashback','Cashback'),
        ('loans','Loans')
    ) as c(id, label)
    where v_needle is not null
      and lower(c.label) like '%' || v_needle || '%'
    union
    select uc.slug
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

-- Function: public.guard_split_member_link()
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

  if tg_op = 'UPDATE' and (new.user_id is distinct from old.user_id or new.is_self is distinct from old.is_self) then
    raise exception using errcode = '42501',
      message = 'Cannot change a member''s identity columns directly.';
  end if;

  if tg_op = 'INSERT' and (new.user_id is distinct from auth.uid() or coalesce(new.is_self, false)) then
    raise exception using errcode = '42501',
      message = 'Invalid member identity values.';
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

-- Function: public.mark_liability_paid(uuid,uuid,date,uuid,numeric,text)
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
  v_paid_on date := coalesce(p_paid_on, current_date);
  v_anchor date;
  v_step int;
  v_k int;
begin
  perform pg_catalog.set_config('kosha.trusted_write', 'true', true);
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception using errcode = '28000', message = 'Authentication required';
  end if;

  if p_transaction_id is null
     and p_paid_on is not null
     and (p_paid_on < current_date - 366 or p_paid_on > current_date + 1) then
    raise exception 'Payment date is out of allowed range';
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

    if not exists (
      select 1 from public.liabilities
      where user_id = p_user_id
        and is_recurring = true
        and recurrence = v_liability.recurrence
        and coalesce(recurrence_anchor, due_date) = v_anchor
        and due_date = v_next_due
        and description = v_liability.description
    ) then
      insert into public.liabilities (description, amount, due_date, is_recurring, recurrence, paid, payment_mode, user_id, recurrence_anchor)
      values (v_liability.description, v_liability.amount, v_next_due, true, v_liability.recurrence, false,
              v_liability.payment_mode, p_user_id, v_anchor);
    end if;
  end if;

  return json_build_object('transaction_id', v_txn_id, 'liability_id', p_liability_id, 'next_due_date', v_next_due);
end;
$$;

-- Function: public.record_loan_payment(uuid,uuid,numeric,uuid,date,text)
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
  v_paid_on date := coalesce(p_paid_on, current_date);
begin
  perform pg_catalog.set_config('kosha.trusted_write', 'true', true);
  if auth.uid() is null or auth.uid() is distinct from p_user_id then
    raise exception using errcode = '28000', message = 'Authentication required';
  end if;

  if p_paid_on is not null and (p_paid_on < current_date - 366 or p_paid_on > current_date + 1) then
    raise exception 'Payment date is out of allowed range';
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

-- Function: public.split_archive_member(uuid)
CREATE OR REPLACE FUNCTION public.split_archive_member(p_member_id uuid) RETURNS public.split_group_members
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
  v_group_id uuid;
  v_member public.split_group_members%rowtype;
  v_balance numeric;
begin
  if v_uid is null then raise exception using errcode = '28000', message = 'unauthenticated'; end if;

  -- Lock group (advisory lock + FOR UPDATE) before the member row to match
  -- split_leave_group's lock order and avoid AB-BA deadlocks.
  select group_id into v_group_id from public.split_group_members where id = p_member_id;
  if v_group_id is null then raise exception 'Member not found'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kosha.split_admins:' || v_group_id::text, 0));
  perform 1 from public.split_groups where id = v_group_id for update;

  if not public.is_split_group_owner(v_group_id, v_uid) then
    raise exception using errcode = '42501', message = 'Only a group admin can remove members.';
  end if;
  if exists (select 1 from public.split_groups where id = v_group_id and is_archived) then
    raise exception using errcode = '42501', message = 'This group is archived (read-only).';
  end if;

  select * into v_member from public.split_group_members
  where id = p_member_id and group_id = v_group_id for update;
  if not found then raise exception 'Member not found'; end if;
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

-- Function: public.split_consume_group_invite(text)
CREATE OR REPLACE FUNCTION public.split_consume_group_invite(p_token text) RETURNS public.split_groups
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_invite split_group_invites%rowtype;
  v_group split_groups%rowtype;
  v_invite_role text;
  v_existing_role text;
  v_effective_role text;
  v_invite_rank int;
  v_existing_rank int;
  v_has_active_member boolean := false;
  v_account_name text;
  v_existing_member_id uuid;
  v_member_name text;
  v_suffix int;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if p_token is null or btrim(p_token) = '' then
    raise exception 'Invite token is required';
  end if;

  select * into v_invite
  from split_group_invites i
  where i.token = btrim(p_token)
    and i.revoked_at is null
    and i.consumed_by is null
    and (i.expires_at is null or i.expires_at > now())
  for update;

  if not found then
    raise exception 'Invite not found, already used or expired';
  end if;

  select * into v_group
  from split_groups g
  where g.id = v_invite.group_id
  for update;

  if not found then
    raise exception 'Split group not found';
  end if;

  if v_group.is_archived then
    raise exception using errcode = '42501', message = 'This group is archived (read-only).';
  end if;

  v_invite_role := coalesce(v_invite.role, 'member');
  v_invite_rank := case v_invite_role when 'admin' then 3 when 'member' then 2 else 1 end;

  select a.role into v_existing_role
  from split_group_access a
  where a.group_id = v_invite.group_id
    and a.user_id = v_uid
  for update;

  v_existing_rank := case v_existing_role when 'admin' then 3 when 'member' then 2 when 'viewer' then 1 else 0 end;
  v_effective_role := case when v_invite_rank > v_existing_rank then v_invite_role else v_existing_role end;

  if v_effective_role <> 'viewer' then
    select exists (
      select 1 from split_group_members m
      where m.group_id = v_invite.group_id
        and m.linked_user_id = v_uid
        and m.archived_at is null
        and m.left_at is null
    ) into v_has_active_member;
  end if;

  -- If the caller already has an equal or higher role (and an active member row
  -- when not a viewer), return the group without consuming the invite.
  if v_existing_role is not null
     and v_existing_rank >= v_invite_rank
     and (v_effective_role = 'viewer' or v_has_active_member) then
    return v_group;
  end if;

  insert into split_group_access (
    group_id,
    user_id,
    role
  ) values (
    v_invite.group_id,
    v_uid,
    v_invite_role
  )
  on conflict (group_id, user_id) do update
    set role = case
      when (case excluded.role when 'admin' then 3 when 'member' then 2 else 1 end)
         > (case split_group_access.role when 'admin' then 3 when 'member' then 2 else 1 end)
        then excluded.role
      else split_group_access.role
    end
  returning role into v_effective_role;

  -- Viewers are read-only observers and do not get a split_group_members row.
  if v_effective_role <> 'viewer' then
    select nullif(btrim(p.display_name), '') into v_account_name
    from profiles p
    where p.id = v_uid;

    if v_account_name is null then
      select nullif(
        btrim(
          coalesce(
            u.raw_user_meta_data ->> 'full_name',
            split_part(u.email, '@', 1)
          )
        ),
        ''
      )
      into v_account_name
      from auth.users u
      where u.id = v_uid;
    end if;

    v_account_name := coalesce(v_account_name, 'Member');

    -- A removed member keeps their account link; joining again reopens that row.
    select m.id into v_existing_member_id
    from split_group_members m
    where m.group_id = v_invite.group_id
      and m.linked_user_id = v_uid
    for update;

    if v_existing_member_id is null then
      -- Your own row from when you left, else a guest no account was ever linked to.
      select m.id into v_existing_member_id
      from split_group_members m
      where m.group_id = v_invite.group_id
        and m.linked_user_id is null
        and m.archived_at is null
        and (
          (m.left_at is not null and m.user_id = v_uid)
          or (m.left_at is null and lower(m.display_name) = lower(v_account_name))
        )
      order by (m.left_at is not null) desc, m.created_at
      limit 1
      for update;
    end if;

    -- Names are unique among current members; add a number if yours is taken.
    v_member_name := v_account_name;
    v_suffix := 1;
    while exists (
      select 1 from split_group_members o
      where o.group_id = v_invite.group_id
        and o.archived_at is null
        and o.left_at is null
        and o.id is distinct from v_existing_member_id
        and lower(o.display_name) = lower(v_member_name)
    ) loop
      v_suffix := v_suffix + 1;
      if v_suffix > 20 then
        raise exception 'Could not add you to this group: too many members named %', v_account_name;
      end if;
      v_member_name := v_account_name || ' (' || v_suffix || ')';
    end loop;

    if v_existing_member_id is not null then
      update split_group_members
      set display_name = v_member_name,
          user_id = v_uid,
          linked_user_id = v_uid,
          archived_at = null,
          left_at = null
      where id = v_existing_member_id;
    else
      insert into split_group_members (group_id, display_name, is_self, linked_user_id, user_id)
      values (v_invite.group_id, v_member_name, false, v_uid, v_uid);
    end if;
  end if;

  update split_group_invites
  set consumed_by = v_uid,
      consumed_at = now()
  where id = v_invite.id
    and consumed_by is null;

  return v_group;
end;
$$;

-- Function: public.split_create_expense(uuid,uuid,text,numeric,date,text,text,jsonb,boolean,text,uuid,text,uuid)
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

  perform 1 from public.split_groups where id = p_group_id for share;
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

-- Function: public.split_create_group_invite(uuid,text,uuid)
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

  perform 1 from public.split_groups where id = p_group_id for share;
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

-- Function: public.split_leave_group(uuid)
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
  perform 1 from public.split_groups where id = p_group_id for update;

  select exists (
    select 1
    from public.split_group_access
    where group_id = p_group_id and user_id = v_uid
  ) into v_has_access;

  if not v_has_access then
    raise exception 'You do not have access to this group';
  end if;

  if exists (select 1 from public.split_groups where id = p_group_id and is_archived) then
    raise exception using errcode = '42501', message = 'This group is archived (read-only).';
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

-- Function: public.split_record_settlement(uuid,uuid,uuid,numeric,date,text,boolean,uuid)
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

  perform 1 from public.split_groups where id = p_group_id for share;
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

-- Function: public.split_set_group_access_role(uuid,uuid,text)
CREATE OR REPLACE FUNCTION public.split_set_group_access_role(p_group_id uuid, p_user_id uuid, p_role text) RETURNS public.split_group_access
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
declare
  v_uid uuid := auth.uid();
  v_target split_group_access%rowtype;
  v_admin_count integer := 0;
  v_role text := lower(coalesce(nullif(btrim(p_role), ''), 'member'));
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  if v_role not in ('admin', 'member', 'viewer') then
    raise exception 'Role must be admin, member, or viewer';
  end if;

  if not public.is_split_group_owner(p_group_id, v_uid) then
    raise exception 'Split group not found';
  end if;

  perform 1 from public.split_groups where id = p_group_id for update;
  if exists (select 1 from public.split_groups where id = p_group_id and is_archived) then
    raise exception using errcode = '42501', message = 'This group is archived (read-only).';
  end if;

  select * into v_target
  from split_group_access a
  where a.group_id = p_group_id
    and a.user_id = p_user_id
  for update;

  if not found then
    raise exception 'Member access not found';
  end if;

  -- Prevent removing the last admin
  if v_target.role = 'admin' and v_role <> 'admin' then
    select count(*)::integer into v_admin_count
    from split_group_access a
    where a.group_id = p_group_id
      and a.role = 'admin';

    if v_admin_count <= 1 then
      raise exception 'At least one admin is required';
    end if;
  end if;

  update split_group_access
  set role = v_role
  where id = v_target.id
  returning * into v_target;

  return v_target;
end;
$$;

-- Function: public.split_update_expense(uuid,uuid,text,numeric,date,text,text,jsonb,boolean,text)
CREATE OR REPLACE FUNCTION public.split_update_expense(p_expense_id uuid, p_paid_by_member_id uuid, p_description text, p_amount numeric, p_expense_date date, p_split_method text, p_notes text, p_splits jsonb, p_sync_transaction boolean DEFAULT true, p_transaction_category text DEFAULT 'other'::text) RETURNS public.split_expenses
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare
  v_uid uuid := auth.uid();
  v_expense public.split_expenses%rowtype;
  v_group_id uuid;
  v_linked_txn uuid;
  v_existing_owner uuid;
  v_keep_txn boolean := false;
  v_pays_bill boolean := false;
  v_payer_uid uuid;
  v_old_members uuid[];
  v_sum numeric := 0;
  v_item jsonb;
  v_member_id uuid;
  v_share numeric;
  v_percent numeric;
  v_shares numeric;
begin
  if v_uid is null then
    raise exception using errcode = '28000', message = 'unauthenticated';
  end if;
  if p_expense_id is null then
    raise exception using errcode = '22023', message = 'p_expense_id is required';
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
  if p_splits is null or jsonb_typeof(p_splits) <> 'array' or jsonb_array_length(p_splits) = 0 then
    raise exception 'At least one split row is required';
  end if;

  -- Lock the expense so concurrent edits / deletes serialise.
  select * into v_expense
  from public.split_expenses
  where id = p_expense_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Split expense not found';
  end if;

  v_group_id := v_expense.group_id;
  v_linked_txn := v_expense.linked_transaction_id;

  -- Authorisation: caller must be a member of the group (or above).
  if not public.is_split_group_member_or_above(v_group_id, v_uid) then
    raise exception using errcode = '42501', message = 'forbidden';
  end if;
  perform 1 from public.split_groups where id = v_group_id for share;
  if exists (select 1 from public.split_groups where id = v_group_id and is_archived) then
    raise exception using errcode = '42501', message = 'This group is archived (read-only).';
  end if;

  -- Payer must belong to the group, and still be in it unless they already
  -- paid this expense; capture the app user it maps to (if any).
  select linked_user_id into v_payer_uid
  from public.split_group_members m
  where m.id = p_paid_by_member_id
    and m.group_id = v_group_id;

  if not exists (
    select 1 from public.split_group_members m
    where m.id = p_paid_by_member_id and m.group_id = v_group_id
      and ((m.archived_at is null and m.left_at is null) or m.id = v_expense.paid_by_member_id)
  ) then
    raise exception 'Payer must be a member of the group';
  end if;

  -- The linked ledger row belongs to whoever paid. Decide its fate before the
  -- expense row changes, because the sync trigger on split_expenses rewrites
  -- any row that is still linked. Someone else's row is only kept in sync
  -- while they are still the payer and still in the group, and only its owner
  -- can delete it; otherwise it is unlinked and left in their ledger.
  if v_linked_txn is not null then
    select user_id, linked_bill_id is not null into v_existing_owner, v_pays_bill
    from public.transactions
    where id = v_linked_txn and linked_split_expense_id = p_expense_id;
  end if;

  v_keep_txn := v_existing_owner is not null
    and v_existing_owner = v_payer_uid
    and exists (
      select 1 from public.split_group_access a
      where a.group_id = v_group_id and a.user_id = v_existing_owner
    )
    and (v_existing_owner <> v_uid or coalesce(p_sync_transaction, true));

  -- A row that paid a bill is never deleted or given a new amount here.
  if coalesce(v_pays_bill, false)
     and ((v_keep_txn and round(p_amount, 2) <> round(v_expense.amount, 2))
          or (not v_keep_txn and v_existing_owner = v_uid)) then
    if v_existing_owner = v_uid then
      raise exception 'This expense paid one of your bills. Undo the payment in Bills first.';
    end if;
    v_keep_txn := false;
  end if;

  if v_linked_txn is not null and not v_keep_txn then
    if v_existing_owner = v_uid then
      delete from public.transactions where id = v_linked_txn and linked_split_expense_id = p_expense_id;
    elsif v_existing_owner is not null then
      update public.transactions
      set linked_split_expense_id = null
      where id = v_linked_txn and linked_split_expense_id = p_expense_id;
    end if;
    update public.split_expenses set linked_transaction_id = null where id = p_expense_id;
    v_linked_txn := null;
  end if;

  -- Update the expense row. Preserve the original owner (user_id) and id.
  update public.split_expenses
  set
    paid_by_member_id = p_paid_by_member_id,
    description       = btrim(p_description),
    amount            = p_amount,
    expense_date      = coalesce(p_expense_date, current_date),
    split_method      = p_split_method,
    notes             = nullif(btrim(coalesce(p_notes, '')), '')
  where id = p_expense_id;

  -- Replace the splits. Members already on this expense stay allowed.
  select coalesce(array_agg(member_id), '{}') into v_old_members
  from public.split_expense_splits where expense_id = p_expense_id;

  delete from public.split_expense_splits where expense_id = p_expense_id;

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
      select 1 from public.split_group_members m
      where m.id = v_member_id and m.group_id = v_group_id
        and ((m.archived_at is null and m.left_at is null) or m.id = any(v_old_members))
    ) then
      raise exception 'Split includes a member outside this group';
    end if;

    insert into public.split_expense_splits (
      expense_id, member_id, share, percent, shares, user_id
    ) values (
      p_expense_id, v_member_id, v_share, v_percent, v_shares, v_expense.user_id
    );

    v_sum := v_sum + v_share;
  end loop;

  if v_sum <> round(p_amount, 2) then
    raise exception 'Split total (%) does not match amount (%)', v_sum, p_amount;
  end if;

  if v_keep_txn then
    update public.transactions
    set
      date        = coalesce(p_expense_date, current_date),
      type        = 'expense',
      description = btrim(p_description),
      amount      = p_amount,
      category    = coalesce(p_transaction_category, category, 'other'),
      notes       = nullif(btrim(coalesce(p_notes, '')), ''),
      linked_split_expense_id = p_expense_id
    where id = v_linked_txn;
  elsif coalesce(p_sync_transaction, true) and v_payer_uid = v_uid then
    -- Only ever create a row in the editor's own ledger.
    insert into public.transactions (
      date, type, description, amount, category, user_id, linked_split_expense_id, notes
    ) values (
      coalesce(p_expense_date, current_date),
      'expense',
      btrim(p_description),
      p_amount,
      coalesce(p_transaction_category, 'other'),
      v_uid,
      p_expense_id,
      nullif(btrim(coalesce(p_notes, '')), '')
    ) returning id into v_linked_txn;
    update public.split_expenses set linked_transaction_id = v_linked_txn where id = p_expense_id;
  end if;

  select * into v_expense from public.split_expenses where id = p_expense_id;
  return v_expense;
end;
$$;

-- M21: Enforce 15-category limit on both INSERT and un-archive/user_id UPDATE.
DROP TRIGGER IF EXISTS enforce_user_category_limit ON public.user_categories;
CREATE OR REPLACE TRIGGER enforce_user_category_limit BEFORE INSERT OR UPDATE OF archived, user_id ON public.user_categories FOR EACH ROW EXECUTE FUNCTION public.check_user_category_limit();

-- Sec 4: Drop exact UNIQUE-duplicate and redundant partial indexes.
DROP INDEX IF EXISTS public.idx_invite_token;
DROP INDEX IF EXISTS public.idx_liab_linked_txn;
DROP INDEX IF EXISTS public.idx_reconciliation_reviews_user_txn;
DROP INDEX IF EXISTS public.idx_split_group_invites_token;

-- L15: Revoke default ALL privileges for authenticated on future objects.
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated;

COMMIT;

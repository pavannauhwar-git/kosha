CREATE OR REPLACE FUNCTION public.get_transaction_signal_aggregates(p_user_id uuid, p_type text DEFAULT NULL::text, p_category text DEFAULT NULL::text, p_payment_mode text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_start_date date DEFAULT NULL::date, p_end_date date DEFAULT NULL::date, p_linked_loan_id uuid DEFAULT NULL::uuid, p_linked_bill_id uuid DEFAULT NULL::uuid, p_linked_split_expense_id uuid DEFAULT NULL::uuid, p_linked_split_settlement_id uuid DEFAULT NULL::uuid) RETURNS json
    LANGUAGE plpgsql STABLE
    SET search_path TO ''
    AS $$
declare
  v_needle text;
  v_result json;
begin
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

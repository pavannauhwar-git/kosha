-- The public-schema default privileges revoke EXECUTE from PUBLIC, so this
-- newly-created RPC needs an explicit grant for signed-in transaction views.
REVOKE ALL ON FUNCTION public.get_transaction_signal_aggregates(
  p_user_id uuid,
  p_type text,
  p_category text,
  p_payment_mode text,
  p_search text,
  p_start_date date,
  p_end_date date,
  p_linked_loan_id uuid,
  p_linked_bill_id uuid,
  p_linked_split_expense_id uuid,
  p_linked_split_settlement_id uuid
) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.get_transaction_signal_aggregates(
  p_user_id uuid,
  p_type text,
  p_category text,
  p_payment_mode text,
  p_search text,
  p_start_date date,
  p_end_date date,
  p_linked_loan_id uuid,
  p_linked_bill_id uuid,
  p_linked_split_expense_id uuid,
  p_linked_split_settlement_id uuid
) TO authenticated, service_role;

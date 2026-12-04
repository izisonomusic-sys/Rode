-- NOVESTRA financial rules: welcome bonus, withdrawal lifecycle and compact project catalogue.
-- Staged for review. Do not apply to production until sandbox tests and payment provider approval pass.

alter table public.profiles
  add column if not exists welcome_bonus_credited_at timestamptz;

-- Backfill the welcome bonus once for existing members who still have it locked.
do $$
declare
  r record;
  v_tx uuid;
  v_after numeric;
begin
  for r in
    select id, welcome_bonus_locked
    from public.profiles
    where coalesce(welcome_bonus_locked, 0) > 0
      and welcome_bonus_credited_at is null
    for update
  loop
    update public.profiles
      set balance = balance + r.welcome_bonus_locked,
          welcome_bonus_credited_at = now()
      where id = r.id
      returning balance into v_after;

    insert into public.transactions(user_id, type, amount, status, metadata)
      values (r.id, 'commission', r.welcome_bonus_locked, 'completed',
        jsonb_build_object('kind', 'welcome_bonus', 'credited_at_signup', true, 'backfill', true))
      returning id into v_tx;

    insert into public.wallet_ledger(user_id, transaction_id, direction, amount, balance_after, reason)
      values (r.id, v_tx, 'credit', r.welcome_bonus_locked, v_after,
        'Bonus de bienvenue crédité au portefeuille principal (bloqué pour retrait)');
  end loop;
end $$;

-- A new member receives the bonus in the main balance immediately.
-- welcome_bonus_locked tracks the portion unavailable for withdrawal until
-- the member has both a confirmed first deposit and at least one investment.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  referrer uuid;
  ref_code text;
  v_tx uuid;
  v_after numeric;
  v_bonus numeric := 1000;
begin
  ref_code := upper(nullif(trim(coalesce(new.raw_user_meta_data->>'referral_code','')), ''));
  if ref_code is not null then
    select id into referrer from public.profiles where referral_code = ref_code;
    if referrer is null then raise exception 'Code de parrainage invalide'; end if;
  end if;

  insert into public.profiles (
    id, phone, referred_by, balance, welcome_bonus_locked, welcome_bonus_credited_at
  ) values (
    new.id, new.phone, referrer, v_bonus, v_bonus, now()
  )
  on conflict (id) do update
    set phone = excluded.phone,
        referred_by = coalesce(public.profiles.referred_by, excluded.referred_by);

  if not exists (
    select 1 from public.transactions
    where user_id = new.id
      and metadata->>'kind' = 'welcome_bonus'
  ) then
    insert into public.transactions(user_id, type, amount, status, metadata)
      values (new.id, 'commission', v_bonus, 'completed',
        jsonb_build_object('kind', 'welcome_bonus', 'credited_at_signup', true))
      returning id into v_tx;

    select balance into v_after from public.profiles where id = new.id for update;
    insert into public.wallet_ledger(user_id, transaction_id, direction, amount, balance_after, reason)
      values (new.id, v_tx, 'credit', v_bonus, v_after,
        'Bonus de bienvenue crédité au portefeuille principal (bloqué pour retrait)');
  end if;

  return new;
end;
$function$;

-- Deposits unlock the bonus only if the user has already invested.
-- Referral rewards remain triggered only by the first confirmed deposit.
create or replace function public.confirm_deposit(p_request_id uuid, p_provider_reference text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_req public.deposit_requests%rowtype;
  v_balance numeric;
  v_referrer uuid;
  v_ref_tx uuid;
  v_child_tx uuid;
  v_after numeric;
  v_locked numeric;
  v_has_investment boolean;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then
    raise exception 'Accès serveur uniquement';
  end if;

  select * into v_req from public.deposit_requests where id = p_request_id for update;
  if not found then raise exception 'Demande de dépôt introuvable'; end if;
  if v_req.status = 'completed' then return true; end if;
  if v_req.status <> 'pending' then raise exception 'Demande non payable'; end if;
  if p_provider_reference is null or length(trim(p_provider_reference)) < 4 then
    raise exception 'Référence prestataire requise';
  end if;

  update public.deposit_requests
    set status = 'completed', provider_reference = trim(p_provider_reference), completed_at = now()
    where id = p_request_id;
  update public.transactions
    set status = 'completed', provider_reference = trim(p_provider_reference), completed_at = now()
    where id = v_req.transaction_id and status = 'pending';

  select balance, referred_by, welcome_bonus_locked
    into v_balance, v_referrer, v_locked
    from public.profiles where id = v_req.user_id for update;

  update public.profiles
    set balance = balance + v_req.amount,
        total_deposits = total_deposits + v_req.amount,
        first_deposit_completed_at = coalesce(first_deposit_completed_at, now())
    where id = v_req.user_id
    returning balance into v_after;

  insert into public.wallet_ledger(user_id, transaction_id, direction, amount, balance_after, reason)
    values (v_req.user_id, v_req.transaction_id, 'credit', v_req.amount, v_after,
      'Dépôt confirmé par le prestataire');

  select exists(select 1 from public.user_investments where user_id = v_req.user_id)
    into v_has_investment;

  if coalesce(v_locked, 0) > 0 and v_has_investment then
    update public.profiles
      set welcome_bonus_locked = 0,
          welcome_bonus_unlocked_at = coalesce(welcome_bonus_unlocked_at, now())
      where id = v_req.user_id;
  end if;

  if v_referrer is not null
     and not exists (
       select 1 from public.referral_commissions
       where from_user_id = v_req.user_id and level = 1
     ) then
    update public.profiles set balance = balance + 300
      where id = v_referrer returning balance into v_after;

    insert into public.transactions(user_id, type, amount, status, metadata)
      values (v_referrer, 'commission', 300, 'completed',
        jsonb_build_object('kind', 'referral_reward', 'referred_user', v_req.user_id))
      returning id into v_ref_tx;

    insert into public.wallet_ledger(user_id, transaction_id, direction, amount, balance_after, reason)
      values (v_referrer, v_ref_tx, 'credit', 300, v_after,
        'Prime de parrainage après premier dépôt confirmé du filleul');

    insert into public.referral_commissions(user_id, from_user_id, level, amount, transaction_id)
      values (v_referrer, v_req.user_id, 1, 300, v_ref_tx);

    update public.profiles set balance = balance + 300
      where id = v_req.user_id returning balance into v_after;

    insert into public.transactions(user_id, type, amount, status, metadata)
      values (v_req.user_id, 'commission', 300, 'completed',
        jsonb_build_object('kind', 'referral_welcome_reward', 'sponsor', v_referrer))
      returning id into v_child_tx;

    insert into public.wallet_ledger(user_id, transaction_id, direction, amount, balance_after, reason)
      values (v_req.user_id, v_child_tx, 'credit', 300, v_after,
        'Prime filleul après premier dépôt confirmé');
  end if;

  return true;
end;
$function$;

-- Purchases may use the main balance (including the welcome bonus).
-- The locked bonus becomes withdrawable only after a confirmed first deposit
-- AND at least one investment exist.
create or replace function public.purchase_product(p_product_id bigint)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_price numeric;
  v_yield numeric;
  v_days integer;
  v_balance numeric;
  v_after numeric;
  v_tx uuid;
  v_locked numeric;
  v_first_deposit timestamptz;
begin
  if v_uid is null then raise exception 'Authentification requise'; end if;

  select price, daily_yield, duration_days
    into v_price, v_yield, v_days
    from public.products
    where id = p_product_id and is_active = true and returns_verified = true;
  if v_price is null then raise exception 'Ce projet n’est pas disponible à l’achat'; end if;

  select balance, welcome_bonus_locked, first_deposit_completed_at
    into v_balance, v_locked, v_first_deposit
    from public.profiles where id = v_uid for update;
  if v_balance < v_price then raise exception 'Solde insuffisant. Effectuez un dépôt avant d’acheter.'; end if;

  v_after := v_balance - v_price;
  update public.profiles set balance = v_after where id = v_uid;

  insert into public.transactions(user_id, type, amount, status, metadata)
    values (v_uid, 'purchase', v_price, 'completed',
      jsonb_build_object('product_id', p_product_id))
    returning id into v_tx;

  insert into public.user_investments(user_id, product_id, amount_paid, daily_return, start_date, end_date, status)
    values (v_uid, p_product_id, v_price, v_yield, now(), now() + make_interval(days => v_days), 'active');

  insert into public.wallet_ledger(user_id, transaction_id, direction, amount, balance_after, reason)
    values (v_uid, v_tx, 'debit', v_price, v_after, 'Achat / investissement produit');

  if coalesce(v_locked, 0) > 0 and v_first_deposit is not null then
    update public.profiles
      set welcome_bonus_locked = 0,
          welcome_bonus_unlocked_at = coalesce(welcome_bonus_unlocked_at, now())
      where id = v_uid;
  end if;

  return v_tx;
end;
$function$;

-- Track a payout as a separate lifecycle: admin approval is NOT payment success.
alter table public.withdrawal_requests
  drop constraint if exists withdrawal_requests_status_check;
alter table public.withdrawal_requests
  add constraint withdrawal_requests_status_check
  check (status = any (array['pending','approved','processing','paid','rejected','failed']));

alter table public.withdrawal_requests
  add column if not exists payout_id text,
  add column if not exists payout_idempotency_key text,
  add column if not exists approved_by uuid references auth.users(id),
  add column if not exists approved_at timestamptz,
  add column if not exists failure_reason text;

create unique index if not exists withdrawal_requests_payout_id_key
  on public.withdrawal_requests(payout_id)
  where payout_id is not null;

-- Admin approval only authorizes the payout request. It never marks it paid.
create or replace function public.resolve_withdrawal(
  p_request_id uuid,
  p_approved boolean,
  p_provider_reference text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_req public.withdrawal_requests%rowtype;
  v_after numeric;
  v_tx uuid;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then
    raise exception 'Accès serveur uniquement';
  end if;

  select * into v_req from public.withdrawal_requests where id = p_request_id for update;
  if not found then raise exception 'Demande de retrait introuvable'; end if;
  if v_req.status <> 'pending' then
    return v_req.status in ('approved','processing','paid');
  end if;

  if p_approved then
    update public.withdrawal_requests
      set status = 'approved', provider_reference = null, approved_at = now(), resolved_at = now()
      where id = p_request_id;
    -- Keep transaction pending until SasPay confirms the payout.
  else
    update public.withdrawal_requests
      set status = 'rejected', resolved_at = now(), failure_reason = 'Refusé par l’administration'
      where id = p_request_id;
    update public.transactions
      set status = 'failed', completed_at = now()
      where id = v_req.transaction_id and status = 'pending';
    update public.profiles
      set balance = balance + v_req.amount
      where id = v_req.user_id returning balance into v_after;
    insert into public.transactions(user_id, type, amount, status, metadata)
      values (v_req.user_id, 'refund', v_req.amount, 'completed',
        jsonb_build_object('kind', 'withdrawal_reversal', 'request_id', p_request_id))
      returning id into v_tx;
    insert into public.wallet_ledger(user_id, transaction_id, direction, amount, balance_after, reason)
      values (v_req.user_id, v_tx, 'credit', v_req.amount, v_after,
        'Remboursement du retrait refusé par l’administration');
  end if;
  return p_approved;
end;
$function$;

-- Called only by the trusted payout worker after an approved request is sent.
create or replace function public.mark_withdrawal_processing(
  p_request_id uuid,
  p_payout_id text,
  p_idempotency_key text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare v_req public.withdrawal_requests%rowtype;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then
    raise exception 'Accès serveur uniquement';
  end if;
  if nullif(trim(p_payout_id), '') is null or nullif(trim(p_idempotency_key), '') is null then
    raise exception 'Référence de reversement et clé idempotente requises';
  end if;
  select * into v_req from public.withdrawal_requests where id = p_request_id for update;
  if not found then raise exception 'Demande de retrait introuvable'; end if;
  if v_req.status = 'processing' and v_req.payout_id = p_payout_id then return true; end if;
  if v_req.status <> 'approved' then raise exception 'La demande doit être approuvée avant le reversement'; end if;
  update public.withdrawal_requests
    set status = 'processing', payout_id = trim(p_payout_id),
        payout_idempotency_key = trim(p_idempotency_key)
    where id = p_request_id;
  return true;
end;
$function$;

-- Only a verified SasPay success webhook may mark the withdrawal as paid.
create or replace function public.complete_withdrawal(
  p_request_id uuid,
  p_provider_reference text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare v_req public.withdrawal_requests%rowtype;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then
    raise exception 'Accès serveur uniquement';
  end if;
  select * into v_req from public.withdrawal_requests where id = p_request_id for update;
  if not found then raise exception 'Demande de retrait introuvable'; end if;
  if v_req.status = 'paid' then return true; end if;
  if v_req.status not in ('approved','processing') then raise exception 'Demande non autorisée au paiement'; end if;
  if nullif(trim(p_provider_reference), '') is null then raise exception 'Référence prestataire requise'; end if;

  update public.withdrawal_requests
    set status = 'paid', provider_reference = trim(p_provider_reference),
        resolved_at = coalesce(resolved_at, now())
    where id = p_request_id;
  update public.transactions
    set status = 'completed', provider_reference = trim(p_provider_reference), completed_at = now()
    where id = v_req.transaction_id and status = 'pending';
  update public.profiles
    set total_withdrawals = total_withdrawals + v_req.amount
    where id = v_req.user_id;
  return true;
end;
$function$;

-- A definitive provider failure releases the reserved amount exactly once.
create or replace function public.fail_withdrawal(
  p_request_id uuid,
  p_failure_reason text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_req public.withdrawal_requests%rowtype;
  v_after numeric;
  v_tx uuid;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then
    raise exception 'Accès serveur uniquement';
  end if;
  select * into v_req from public.withdrawal_requests where id = p_request_id for update;
  if not found then raise exception 'Demande de retrait introuvable'; end if;
  if v_req.status in ('failed','rejected') then return true; end if;
  if v_req.status = 'paid' then raise exception 'Un retrait payé ne peut pas être remboursé automatiquement'; end if;
  if v_req.status not in ('approved','processing') then raise exception 'Demande non autorisée au remboursement'; end if;

  update public.withdrawal_requests
    set status = 'failed', failure_reason = left(coalesce(p_failure_reason, 'Échec du reversement'), 500),
        resolved_at = now()
    where id = p_request_id;
  update public.transactions
    set status = 'failed', completed_at = now()
    where id = v_req.transaction_id and status = 'pending';
  update public.profiles
    set balance = balance + v_req.amount
    where id = v_req.user_id returning balance into v_after;
  insert into public.transactions(user_id, type, amount, status, metadata)
    values (v_req.user_id, 'refund', v_req.amount, 'completed',
      jsonb_build_object('kind', 'withdrawal_reversal', 'request_id', p_request_id))
    returning id into v_tx;
  insert into public.wallet_ledger(user_id, transaction_id, direction, amount, balance_after, reason)
    values (v_req.user_id, v_tx, 'credit', v_req.amount, v_after,
      'Remboursement après échec confirmé du reversement');
  return true;
end;
$function$;

-- The amount, daily gain and duration define the total gain; name/description
-- become optional so the member catalogue can be image + figures only.
alter table public.products
  alter column name drop not null,
  alter column description drop not null;
alter table public.products
  add column if not exists total_gain numeric
  generated always as (daily_yield * duration_days) stored;

-- Trusted backend functions are not directly callable by browser roles.
revoke all on function public.confirm_deposit(uuid, text) from public, anon, authenticated;
grant execute on function public.confirm_deposit(uuid, text) to service_role;
revoke all on function public.resolve_withdrawal(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.resolve_withdrawal(uuid, boolean, text) to service_role;
revoke all on function public.mark_withdrawal_processing(uuid, text, text) from public, anon, authenticated;
grant execute on function public.mark_withdrawal_processing(uuid, text, text) to service_role;
revoke all on function public.complete_withdrawal(uuid, text) from public, anon, authenticated;
grant execute on function public.complete_withdrawal(uuid, text) to service_role;
revoke all on function public.fail_withdrawal(uuid, text) from public, anon, authenticated;
grant execute on function public.fail_withdrawal(uuid, text) to service_role;

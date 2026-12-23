-- Configurable earn rate + KES-proportional awards using the invoice locked rate.
--
-- Canonical storage: invoices.total_amount is stored in KES (converted at creation
-- time with the locked USD->KES rate). Points must be proportional to that KES amount.
-- The locked rate (invoices.exchange_rate) is therefore:
--   * NOT re-applied to stored KES totals (would double-count), but
--   * USED in the backfill to derive the display-currency equivalent for audit and to
--     detect rows historically awarded on the foreign display amount instead of KES,
--   * USED as a fallback converter when the caller passes a display-currency total
--     (e.g. USD display) instead of an already-converted KES total.
--
-- Earn rule (per company, like kes_per_point):
--   earned_points = floor(total_kes / kes_per_earn_point), default 100 KES = 1 pt.

-- 1) Configurable earn threshold (KES required to earn one point).
alter table public.loyalty_settings
  add column if not exists kes_per_earn_point numeric(14, 2) not null default 100.00;
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'loyalty_settings_earn_rate_check'
  ) then
    alter table public.loyalty_settings
      add constraint loyalty_settings_earn_rate_check check (kes_per_earn_point > 0);
  end if;
end $$;

-- 2) Award sync: authoritative stored KES total + configurable earn rate.
--    Keeps the (p_invoice_id, p_company_id, p_customer_id, p_total_kes) signature so
--    existing clients keep working. p_total_kes is treated as a KES total; when the
--    invoice row carries a locked USD rate and the caller value looks like an
--    unconverted USD display total, it is converted with the LOCKED rate (never live).
create or replace function public.loyalty_sync_invoice_points(
  p_invoice_id uuid, p_company_id uuid, p_customer_id uuid, p_total_kes numeric
)
returns void language plpgsql security definer set search_path = public as $$
declare
  invoice_row public.invoices;
  v_earn_rate numeric(14, 2);
  v_locked_rate numeric;
  v_currency text;
  v_total_kes numeric(14, 2);
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and company_id = p_company_id) then
    raise exception 'Company access is required';
  end if;

  select * into invoice_row from public.invoices
  where id = p_invoice_id and company_id = p_company_id and customer_id = p_customer_id for update;
  if not found then raise exception 'Invoice does not belong to this company and customer'; end if;

  -- Configurable earn threshold, default 100 KES = 1 pt (back-compat with hardcoded /100).
  select coalesce(kes_per_earn_point, 100) into v_earn_rate
  from public.loyalty_settings where company_id = p_company_id;
  v_earn_rate := coalesce(nullif(v_earn_rate, 0), 100);
  if v_earn_rate <= 0 then v_earn_rate := 100; end if;

  v_locked_rate := coalesce(nullif(invoice_row.exchange_rate, 0), 1);
  v_currency := coalesce(invoice_row.currency_code, 'KES');

  -- Authoritative KES total is the stored invoice total (already converted at creation
  -- with the locked rate). Fall back to the caller value only when the row has none.
  v_total_kes := round(coalesce(invoice_row.total_amount, p_total_kes, 0), 2);

  -- Defensive locked-rate conversion: caller passed a foreign display total for a USD
  -- invoice while the stored row has no usable KES total. Convert with the LOCKED rate.
  if invoice_row.total_amount is null
     and v_currency = 'USD' and v_locked_rate > 1
     and coalesce(p_total_kes, 0) > 0 then
    v_total_kes := round(coalesce(p_total_kes, 0) * v_locked_rate, 2);
  end if;

  delete from public.loyalty_point_transactions
  where invoice_id = p_invoice_id and event_type = 'invoice_award';

  if greatest(0, floor(v_total_kes / v_earn_rate)) > 0 then
    insert into public.loyalty_point_transactions
      (company_id, customer_id, invoice_id, points_delta, event_type, calculation_kes, created_by, reason)
    values
      (p_company_id, p_customer_id, p_invoice_id,
       greatest(0, floor(v_total_kes / v_earn_rate)),
       'invoice_award', v_total_kes, auth.uid(),
       'Invoice award @ ' || v_earn_rate::text || ' KES/pt');
  end if;
  perform public.loyalty_refresh_customer_snapshots(p_customer_id);
end;
$$;

-- 3) Backfill + audit using the LOCKED rate (never a live rate).
--    For each invoice in the company it reports:
--      total_kes      = stored total (canonical KES)
--      display_total  = total_kes converted back with the LOCKED rate (USD invoices)
--      old_points     = current invoice_award delta (0 when missing)
--      expected_points= floor(total_kes / earn_rate)
--    Rows where old_points = floor(display_total / earn_rate) but != expected were
--    historically awarded on the foreign display amount instead of KES.
--    p_apply = true rewrites those awards (delete + insert) and refreshes snapshots.
create or replace function public.loyalty_backfill_invoice_points(
  p_company_id uuid, p_apply boolean default false
)
returns table (
  invoice_id uuid,
  invoice_number text,
  currency_code text,
  locked_rate numeric,
  total_kes numeric,
  display_total numeric,
  earn_rate numeric,
  old_points integer,
  expected_points integer,
  action_taken text
)
language plpgsql security definer set search_path = public as $$
declare
  r record;
  v_earn numeric(14, 2);
  v_locked numeric;
  v_currency text;
  v_total_kes numeric(14, 2);
  v_display numeric(14, 2);
  v_expected integer;
  v_old integer;
  v_action text;
  v_customers uuid[] := '{}';
begin
  if not public.loyalty_is_admin(p_company_id) then
    raise exception 'Only company administrators can backfill loyalty points';
  end if;

  select coalesce(kes_per_earn_point, 100) into v_earn
  from public.loyalty_settings where company_id = p_company_id;
  v_earn := coalesce(nullif(v_earn, 0), 100);
  if v_earn <= 0 then v_earn := 100; end if;

  for r in
    select i.id, i.invoice_number, i.total_amount, i.currency_code, i.exchange_rate, i.customer_id
    from public.invoices i
    where i.company_id = p_company_id
    order by i.invoice_date, i.created_at, i.id
  loop
    v_locked := coalesce(nullif(r.exchange_rate, 0), 1);
    v_currency := coalesce(r.currency_code, 'KES');
    -- Canonical KES total (converted at creation with this locked rate).
    v_total_kes := round(coalesce(r.total_amount, 0), 2);
    -- Display equivalent via the LOCKED rate (audit only, never a live rate).
    if v_currency = 'USD' and v_locked > 0 then
      v_display := round(v_total_kes / v_locked, 2);
    else
      v_display := v_total_kes;
    end if;
    v_expected := greatest(0, floor(v_total_kes / v_earn));

    select coalesce(sum(points_delta), 0)::integer into v_old
    from public.loyalty_point_transactions
    where loyalty_point_transactions.invoice_id = r.id and event_type = 'invoice_award';

    if v_old is distinct from v_expected then
      if p_apply then
        delete from public.loyalty_point_transactions
        where loyalty_point_transactions.invoice_id = r.id and event_type = 'invoice_award';
        if v_expected > 0 then
          insert into public.loyalty_point_transactions
            (company_id, customer_id, invoice_id, points_delta, event_type, calculation_kes, created_by, reason)
          values
            (p_company_id, r.customer_id, r.id, v_expected, 'invoice_award', v_total_kes, auth.uid(),
             'Backfill award @ ' || v_earn::text || ' KES/pt (locked rate ' || v_locked::text || ')');
        end if;
        v_action := 'applied';
        v_customers := v_customers || r.customer_id;
      else
        -- Flag rows that match the foreign-display bug pattern for review.
        if v_currency = 'USD' and v_old = greatest(0, floor(v_display / v_earn)) then
          v_action := 'dry-run: awarded on USD display, needs KES fix';
        elsif v_currency = 'USD' and v_locked <= 1 then
          v_action := 'dry-run: USD with missing locked rate, verify manually';
        else
          v_action := 'dry-run: would update';
        end if;
      end if;
    else
      v_action := 'ok';
    end if;

    invoice_id := r.id;
    invoice_number := r.invoice_number;
    currency_code := v_currency;
    locked_rate := v_locked;
    total_kes := v_total_kes;
    display_total := v_display;
    earn_rate := v_earn;
    old_points := v_old;
    expected_points := v_expected;
    action_taken := v_action;
    return next;
  end loop;

  if p_apply then
    for r in select distinct unnest(v_customers) as customer_id loop
      perform public.loyalty_refresh_customer_snapshots(r.customer_id);
    end loop;
  end if;
  return;
end;
$$;

revoke all on function public.loyalty_backfill_invoice_points(uuid, boolean) from public;
grant execute on function public.loyalty_backfill_invoice_points(uuid, boolean) to authenticated;

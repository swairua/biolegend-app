-- Standardize exchange_rate as USD->KES (1 USD = X KES, always > 1 for USD docs).
--
-- The quotation modals historically stored the inverted KES->USD rate (~0.0077),
-- which then propagated onto invoices created from quotations and broke both
-- display amounts and KES-proportional loyalty points. The app code now stores
-- USD->KES everywhere; this migration repairs rows written with the old convention.
--
-- Run the CUST001-style duplicate cleanup BEFORE applying if it has not been done,
-- otherwise the unique constraint below is skipped (see guard).

-- 1) Repair inverted rates: a USD->KES rate below 1 is never valid, invert it back.
update public.quotations
set exchange_rate = round(1 / nullif(exchange_rate, 0), 6)
where coalesce(currency_code, 'KES') = 'USD'
  and coalesce(exchange_rate, 0) > 0
  and exchange_rate < 1;

-- Safety net for any invoice rows still carrying the old convention.
update public.invoices
set exchange_rate = round(1 / nullif(exchange_rate, 0), 6)
where coalesce(currency_code, 'KES') = 'USD'
  and coalesce(exchange_rate, 0) > 0
  and exchange_rate < 1;

-- 2) Flag USD documents that still have no usable locked rate (rate <= 1 means
--    "never locked"; points/display for these need manual review, not automation).
--    Run this select after migrating to list them:
--      select 'quotation' as doc, quotation_number as number, exchange_rate
--      from public.quotations
--      where coalesce(currency_code, 'KES') = 'USD' and coalesce(exchange_rate, 0) <= 1
--      union all
--      select 'invoice', invoice_number, exchange_rate
--      from public.invoices
--      where coalesce(currency_code, 'KES') = 'USD' and coalesce(exchange_rate, 0) <= 1;

-- 3) Prevent duplicate customer codes per company (count-based generation reused
--    codes after deletions, e.g. two CUST001 rows). Added only when the data is
--    clean so the migration itself never fails; clean first, then (re-)apply.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'customers_company_code_unique'
  ) and not exists (
    select company_id, customer_code
    from public.customers
    where customer_code is not null
    group by company_id, customer_code
    having count(*) > 1
  ) then
    alter table public.customers
      add constraint customers_company_code_unique unique (company_id, customer_code);
  end if;
end $$;

-- One-off data repair for BIOLEGEND SCIENTIFIC LTD (9b4b3704-0dba-4880-b9d4-7a0fc4f330eb).
-- Run once in the Supabase SQL editor. The block is a single statement (atomic:
-- any error rolls everything back). Every branch reports via RAISE NOTICE and
-- leaves data untouched unless its guards pass.
--
--  A) BIO-INV-2026-0007 (Gichuki Simon): stored as USD 15.50 unconverted
--     (KES 15.50 / $0.12 display is not a plausible real invoice). Restores KES
--     items + totals with the invoice's own locked rate and awards points.
--     Guards: items must reconcile to the total AND no payments may exist.
--  B) INV-2026-0002 (3BROS): points already correct (150); only the missing
--     locked rate (1.0) is repaired by borrowing the nearest-in-time sibling
--     USD rate from the same company. No amounts or points touched.
--  C) Reverses the +10 "Test" manual adjustment on Gichuki Simon with an
--     audited -10 entry (history preserved). Skips if already reversed.

DO $$
DECLARE
  v_company_id uuid := '9b4b3704-0dba-4880-b9d4-7a0fc4f330eb';
  v_earn_rate numeric(14,2) := 100.00; -- must match loyalty_settings.kes_per_earn_point
  inv record;
  src record;
  v_gichuki_id uuid;
  n_items integer;
  items_sum numeric(14,2);
  v_rate numeric;
  v_new_sub numeric(14,2);
  v_new_tax numeric(14,2);
  v_new_total numeric(14,2);
  v_expected integer;
  v_test_net integer;
BEGIN
  -- ================= A) Gichuki BIO-INV-2026-0007 =================
  SELECT * INTO inv FROM public.invoices
  WHERE invoice_number = 'BIO-INV-2026-0007' AND company_id = v_company_id;

  IF NOT FOUND THEN
    RAISE NOTICE 'A: 0007 not found, skipped';
  ELSE
    SELECT COUNT(*), ROUND(COALESCE(SUM(line_total), 0), 2)
      INTO n_items, items_sum
    FROM public.invoice_items WHERE invoice_id = inv.id;
    v_rate := COALESCE(NULLIF(inv.exchange_rate, 0), 1);

    IF n_items = 0 OR ABS(items_sum - ROUND(COALESCE(inv.total_amount, 0), 2)) > 0.05 THEN
      RAISE NOTICE 'A: 0007 items sum (%) does not reconcile to total (%), left untouched', items_sum, inv.total_amount;
    ELSIF COALESCE(inv.paid_amount, 0) > 0 THEN
      RAISE NOTICE 'A: 0007 has payments recorded, left untouched for manual review';
    ELSIF COALESCE(inv.total_amount, 0) >= 100 OR v_rate <= 1 THEN
      RAISE NOTICE 'A: 0007 does not match the USD-mangled pattern (total %, rate %), left untouched', inv.total_amount, v_rate;
    ELSE
      -- Restore KES amounts with the invoice's own locked rate (app precision:
      -- unit_price 4dp, tax/line 2dp, matching the modals' toFixed calls).
      UPDATE public.invoice_items
      SET unit_price = ROUND(unit_price * v_rate, 4),
          tax_amount = ROUND(COALESCE(tax_amount, 0) * v_rate, 4),
          line_total = ROUND(line_total * v_rate, 2)
      WHERE invoice_id = inv.id;

      v_new_sub   := ROUND(COALESCE(inv.subtotal, 0) * v_rate, 2);
      v_new_tax   := ROUND(COALESCE(inv.tax_amount, 0) * v_rate, 2);
      v_new_total := ROUND(COALESCE(inv.total_amount, 0) * v_rate, 2);

      UPDATE public.invoices
      SET subtotal = v_new_sub,
          tax_amount = v_new_tax,
          total_amount = v_new_total,
          balance_due = GREATEST(0, v_new_total - COALESCE(paid_amount, 0) - COALESCE(loyalty_credit_amount, 0))
      WHERE id = inv.id;

      v_expected := GREATEST(0, FLOOR(v_new_total / v_earn_rate));
      DELETE FROM public.loyalty_point_transactions
      WHERE loyalty_point_transactions.invoice_id = inv.id AND event_type = 'invoice_award';
      IF v_expected > 0 THEN
        INSERT INTO public.loyalty_point_transactions
          (company_id, customer_id, invoice_id, points_delta, event_type, calculation_kes, reason)
        VALUES
          (v_company_id, inv.customer_id, inv.id, v_expected, 'invoice_award', v_new_total,
           'USD-mangled restore @ locked rate ' || v_rate::text);
      END IF;
      PERFORM public.loyalty_refresh_customer_snapshots(inv.customer_id);
      RAISE NOTICE 'A: 0007 restored: total % -> % KES, awarded % pts (rate %)',
        inv.total_amount, v_new_total, v_expected, v_rate;
    END IF;
  END IF;

  -- ================= B) INV-2026-0002 missing locked rate =================
  SELECT * INTO inv FROM public.invoices
  WHERE invoice_number = 'INV-2026-0002' AND company_id = v_company_id;

  IF NOT FOUND THEN
    RAISE NOTICE 'B: INV-2026-0002 not found, skipped';
  ELSIF COALESCE(inv.exchange_rate, 0) > 1 THEN
    RAISE NOTICE 'B: INV-2026-0002 already has locked rate %, nothing to do', inv.exchange_rate;
  ELSE
    SELECT exchange_rate, invoice_number, invoice_date INTO src
    FROM public.invoices
    WHERE company_id = v_company_id
      AND COALESCE(currency_code, 'KES') = 'USD'
      AND COALESCE(exchange_rate, 0) > 1
    ORDER BY ABS(invoice_date - inv.invoice_date), created_at
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE NOTICE 'B: no sibling USD rate available, left at 1.0 for manual review';
    ELSE
      UPDATE public.invoices SET exchange_rate = src.exchange_rate WHERE id = inv.id;
      RAISE NOTICE 'B: INV-2026-0002 rate 1.0 -> % (borrowed from % dated %)',
        src.exchange_rate, src.invoice_number, src.invoice_date;
    END IF;
  END IF;

  -- ================= C) Reverse Gichuki +10 test adjustment =================
  SELECT id INTO v_gichuki_id FROM public.customers
  WHERE company_id = v_company_id AND name = 'Gichuki Simon' AND customer_code = 'CUST001';

  IF NOT FOUND THEN
    RAISE NOTICE 'C: Gichuki Simon (CUST001) not found, skipped';
  ELSE
    SELECT COALESCE(SUM(points_delta), 0)::integer INTO v_test_net
    FROM public.loyalty_point_transactions
    WHERE customer_id = v_gichuki_id
      AND event_type = 'manual_adjustment'
      AND reason ILIKE '%test%';

    IF v_test_net > 0 THEN
      INSERT INTO public.loyalty_point_transactions
        (company_id, customer_id, points_delta, event_type, reason)
      VALUES
        (v_company_id, v_gichuki_id, -v_test_net, 'manual_adjustment',
         'Reversal of test adjustment(s) from 2026-09-13');
      RAISE NOTICE 'C: reversed % test point(s) on Gichuki Simon', v_test_net;
    ELSE
      RAISE NOTICE 'C: no outstanding test balance (net %), nothing to do', v_test_net;
    END IF;
  END IF;
END $$;

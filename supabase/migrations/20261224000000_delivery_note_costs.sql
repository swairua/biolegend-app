-- Delivery-note costs linked to expenses for P&L reporting.
-- Idempotent: safe to re-run.

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Cost fields on delivery notes
-- -----------------------------------------------------------------------------
ALTER TABLE public.delivery_notes
  ADD COLUMN IF NOT EXISTS delivery_cost_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS delivery_cost_tax_amount NUMERIC(15,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS currency_code VARCHAR(3) NOT NULL DEFAULT 'KES';

ALTER TABLE public.delivery_notes
  DROP CONSTRAINT IF EXISTS delivery_notes_cost_non_negative;

ALTER TABLE public.delivery_notes
  ADD CONSTRAINT delivery_notes_cost_non_negative
  CHECK (delivery_cost_amount >= 0 AND delivery_cost_tax_amount >= 0);

ALTER TABLE public.delivery_notes
  DROP COLUMN IF EXISTS delivery_cost_total;

ALTER TABLE public.delivery_notes
  ADD COLUMN delivery_cost_total NUMERIC(15,2)
  GENERATED ALWAYS AS (delivery_cost_amount + delivery_cost_tax_amount) STORED;

-- -----------------------------------------------------------------------------
-- 2. Link expenses to their source delivery note (one expense per delivery note)
-- -----------------------------------------------------------------------------
ALTER TABLE public.expenses
  ADD COLUMN IF NOT EXISTS delivery_note_id UUID
  REFERENCES public.delivery_notes(id) ON DELETE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS expenses_delivery_note_id_unique
  ON public.expenses (delivery_note_id)
  WHERE delivery_note_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_expenses_delivery_note_id
  ON public.expenses (delivery_note_id);

-- -----------------------------------------------------------------------------
-- 3. Only admins / accountants may set a non-zero delivery cost
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_delivery_cost_privileges()
RETURNS TRIGGER AS $$
BEGIN
  IF (NEW.delivery_cost_amount <> 0 OR NEW.delivery_cost_tax_amount <> 0)
     AND NOT public.has_company_role(NEW.company_id, ARRAY['admin', 'accountant']) THEN
    RAISE EXCEPTION 'Only an admin or accountant can record delivery costs';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_enforce_delivery_cost_privileges ON public.delivery_notes;
CREATE TRIGGER trg_enforce_delivery_cost_privileges
  BEFORE INSERT OR UPDATE OF delivery_cost_amount, delivery_cost_tax_amount
  ON public.delivery_notes
  FOR EACH ROW EXECUTE FUNCTION public.enforce_delivery_cost_privileges();

-- -----------------------------------------------------------------------------
-- 4. Keep the linked posted expense in sync with delivery-note costs
--    (single source of truth: no parallel calculation, no double counting)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_delivery_note_expense()
RETURNS TRIGGER AS $$
DECLARE
  v_expense_id      UUID;
  v_period_id       UUID;
  v_category_id     UUID;
  v_expense_number  TEXT;
  v_customer_name   TEXT;
  v_expense_period  RECORD;
BEGIN
  SELECT id INTO v_expense_id
  FROM public.expenses
  WHERE delivery_note_id = NEW.id
  LIMIT 1;

  -- Cost cleared: remove the linked expense
  IF COALESCE(NEW.delivery_cost_total, 0) <= 0 THEN
    IF v_expense_id IS NOT NULL THEN
      DELETE FROM public.expenses WHERE id = v_expense_id;
    END IF;
    RETURN NEW;
  END IF;

  -- Find an open accounting period covering the delivery date
  SELECT id INTO v_period_id
  FROM public.accounting_periods
  WHERE company_id = NEW.company_id
    AND status = 'open'
    AND NEW.delivery_date >= start_date
    AND NEW.delivery_date <= end_date
  ORDER BY start_date DESC
  LIMIT 1;

  -- Without an open period the cost stays on the delivery note, unposted to P&L
  IF v_period_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Ensure the Delivery & Transport category exists for this company
  SELECT id INTO v_category_id
  FROM public.expense_categories
  WHERE company_id = NEW.company_id
    AND name = 'Delivery & Transport'
  LIMIT 1;

  IF v_category_id IS NULL THEN
    INSERT INTO public.expense_categories (company_id, name, is_active, is_system)
    VALUES (NEW.company_id, 'Delivery & Transport', TRUE, FALSE)
    RETURNING id INTO v_category_id;
  END IF;

  SELECT name INTO v_customer_name
  FROM public.customers
  WHERE id = NEW.customer_id;

  IF v_expense_id IS NOT NULL THEN
    -- Only modify the linked expense while its period is still open
    SELECT p.id, p.status INTO v_expense_period
    FROM public.expenses e
    JOIN public.accounting_periods p ON p.id = e.period_id
    WHERE e.id = v_expense_id;

    IF v_expense_period.status = 'open' THEN
      UPDATE public.expenses
      SET period_id = v_period_id,
          category_id = v_category_id,
          expense_date = NEW.delivery_date,
          payee = v_customer_name,
          description = 'Delivery cost for ' || COALESCE(NEW.delivery_number, NEW.id::TEXT),
          amount = NEW.delivery_cost_amount,
          tax_amount = NEW.delivery_cost_tax_amount,
          total_amount = NEW.delivery_cost_total,
          base_amount = NEW.delivery_cost_total,
          currency_code = COALESCE(NEW.currency_code, 'KES'),
          exchange_rate = 1,
          source_type = 'delivery_note',
          source_id = NEW.id,
          updated_at = NOW()
      WHERE id = v_expense_id;
    END IF;
  ELSE
    v_expense_number := public.generate_expense_number(NEW.company_id);

    INSERT INTO public.expenses (
      company_id, category_id, period_id, expense_number, expense_date,
      payee, description, amount, tax_amount, total_amount,
      currency_code, exchange_rate, base_amount,
      source_type, source_id, delivery_note_id, status, created_by
    ) VALUES (
      NEW.company_id, v_category_id, v_period_id, v_expense_number, NEW.delivery_date,
      v_customer_name, 'Delivery cost for ' || COALESCE(NEW.delivery_number, NEW.id::TEXT),
      NEW.delivery_cost_amount, NEW.delivery_cost_tax_amount, NEW.delivery_cost_total,
      COALESCE(NEW.currency_code, 'KES'), 1, NEW.delivery_cost_total,
      'delivery_note', NEW.id, NEW.id, 'posted', NEW.created_by
    );
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_sync_delivery_note_expense ON public.delivery_notes;
CREATE TRIGGER trg_sync_delivery_note_expense
  AFTER INSERT OR UPDATE OF delivery_cost_amount, delivery_cost_tax_amount,
                         currency_code, delivery_date, delivery_number, customer_id
  ON public.delivery_notes
  FOR EACH ROW EXECUTE FUNCTION public.sync_delivery_note_expense();

COMMIT;

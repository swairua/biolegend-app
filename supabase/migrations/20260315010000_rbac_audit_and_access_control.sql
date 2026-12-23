-- RBAC / access-control hardening (first pass)
-- Assumptions (adjust to your policy):
--   admin: full access within company
--   accountant: manage finance (invoices/payments/credit_notes/expenses/periods/reports data), read master data
--   stock_manager: manage inventory/products/stock movements/delivery/LPOs, read customers
--   user: create/read sales docs (quotations/customers) and read products; no settings/admin/expense posting
-- NOTE: Verify existing RLS policies on legacy tables in Supabase. This migration is defensive and focuses on
-- helpers + audit + expenses-module tightening + optional role policies for known tables.

-- -----------------------------------------------------------------------------
-- Helper functions (SECURITY DEFINER, scoped to company)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_company_member(company_uuid UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.company_id = company_uuid
      AND COALESCE(p.status::text, 'active') <> 'inactive'
  );
$$;

CREATE OR REPLACE FUNCTION public.has_company_role(company_uuid UUID, allowed_roles TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.company_id = company_uuid
      AND COALESCE(p.status::text, 'active') <> 'inactive'
      AND p.role::text = ANY(allowed_roles)
  );
$$;

CREATE OR REPLACE FUNCTION public.is_company_admin(company_uuid UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_company_role(company_uuid, ARRAY['admin']);
$$;

REVOKE ALL ON FUNCTION public.is_company_member(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_company_role(UUID, TEXT[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_company_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_company_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_company_role(UUID, TEXT[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_company_admin(UUID) TO authenticated;

-- -----------------------------------------------------------------------------
-- Audit log (financial / sensitive actions)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  company_id UUID REFERENCES public.companies(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES auth.users(id),
  action TEXT NOT NULL, -- INSERT/UPDATE/DELETE/VOID/CLOSE/LOCK/etc
  table_name TEXT NOT NULL,
  record_id UUID,
  old_data JSONB,
  new_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_company_id ON public.audit_logs(company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_table_record ON public.audit_logs(table_name, record_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON public.audit_logs(actor_user_id, created_at DESC);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS audit_logs_select ON public.audit_logs;
CREATE POLICY audit_logs_select ON public.audit_logs
  FOR SELECT TO authenticated
  USING (public.has_company_role(company_id, ARRAY['admin','accountant']));

-- No direct insert/update/delete by clients; triggers insert.
DROP POLICY IF EXISTS audit_logs_no_client_insert ON public.audit_logs;
CREATE POLICY audit_logs_no_client_insert ON public.audit_logs
  FOR INSERT TO authenticated
  WITH CHECK (false);

CREATE OR REPLACE FUNCTION public.log_audit_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company_id UUID;
  v_record_id UUID;
  v_action TEXT;
  v_old JSONB;
  v_new JSONB;
BEGIN
  v_action := TG_OP;
  IF TG_OP = 'DELETE' THEN
    v_old := to_jsonb(OLD);
    v_new := NULL;
    v_company_id := COALESCE((v_old->>'company_id')::uuid, NULL);
    v_record_id := COALESCE((v_old->>'id')::uuid, NULL);
  ELSIF TG_OP = 'INSERT' THEN
    v_old := NULL;
    v_new := to_jsonb(NEW);
    v_company_id := COALESCE((v_new->>'company_id')::uuid, NULL);
    v_record_id := COALESCE((v_new->>'id')::uuid, NULL);
  ELSE
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);
    v_company_id := COALESCE((v_new->>'company_id')::uuid, (v_old->>'company_id')::uuid, NULL);
    v_record_id := COALESCE((v_new->>'id')::uuid, (v_old->>'id')::uuid, NULL);
    -- mark void/close transitions as explicit actions
    IF TG_TABLE_NAME = 'expenses' AND COALESCE(OLD.status::text,'') <> COALESCE(NEW.status::text,'') AND NEW.status::text = 'void' THEN
      v_action := 'VOID';
    ELSIF TG_TABLE_NAME = 'accounting_periods' AND COALESCE(OLD.status::text,'') <> COALESCE(NEW.status::text,'') THEN
      v_action := UPPER(NEW.status::text); -- OPEN/CLOSED/LOCKED
    END IF;
  END IF;

  INSERT INTO public.audit_logs(company_id, actor_user_id, action, table_name, record_id, old_data, new_data)
  VALUES (v_company_id, auth.uid(), v_action, TG_TABLE_NAME, v_record_id, v_old, v_new);

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

-- Attach audit triggers to financial tables (idempotent)
DROP TRIGGER IF EXISTS audit_expenses ON public.expenses;
CREATE TRIGGER audit_expenses
AFTER INSERT OR UPDATE OR DELETE ON public.expenses
FOR EACH ROW EXECUTE FUNCTION public.log_audit_event();

DROP TRIGGER IF EXISTS audit_accounting_periods ON public.accounting_periods;
CREATE TRIGGER audit_accounting_periods
AFTER INSERT OR UPDATE OR DELETE ON public.accounting_periods
FOR EACH ROW EXECUTE FUNCTION public.log_audit_event();

-- -----------------------------------------------------------------------------
-- Expenses module: replace permissive company-member policies with role-aware ones
-- -----------------------------------------------------------------------------
-- accounting_periods
DROP POLICY IF EXISTS accounting_periods_company_access ON public.accounting_periods;
DROP POLICY IF EXISTS accounting_periods_select ON public.accounting_periods;
DROP POLICY IF EXISTS accounting_periods_insert ON public.accounting_periods;
DROP POLICY IF EXISTS accounting_periods_update ON public.accounting_periods;
DROP POLICY IF EXISTS accounting_periods_delete ON public.accounting_periods;

CREATE POLICY accounting_periods_select ON public.accounting_periods
  FOR SELECT TO authenticated
  USING (public.is_company_member(company_id));

CREATE POLICY accounting_periods_insert ON public.accounting_periods
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, ARRAY['admin','accountant']));

CREATE POLICY accounting_periods_update ON public.accounting_periods
  FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, ARRAY['admin','accountant']))
  WITH CHECK (public.has_company_role(company_id, ARRAY['admin','accountant']));

CREATE POLICY accounting_periods_delete ON public.accounting_periods
  FOR DELETE TO authenticated
  USING (public.is_company_admin(company_id));

-- expense_categories
DROP POLICY IF EXISTS expense_categories_company_access ON public.expense_categories;
DROP POLICY IF EXISTS expense_categories_select ON public.expense_categories;
DROP POLICY IF EXISTS expense_categories_insert ON public.expense_categories;
DROP POLICY IF EXISTS expense_categories_update ON public.expense_categories;
DROP POLICY IF EXISTS expense_categories_delete ON public.expense_categories;

CREATE POLICY expense_categories_select ON public.expense_categories
  FOR SELECT TO authenticated
  USING (public.is_company_member(company_id));

CREATE POLICY expense_categories_insert ON public.expense_categories
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, ARRAY['admin','accountant']));

CREATE POLICY expense_categories_update ON public.expense_categories
  FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, ARRAY['admin','accountant']))
  WITH CHECK (public.has_company_role(company_id, ARRAY['admin','accountant']));

CREATE POLICY expense_categories_delete ON public.expense_categories
  FOR DELETE TO authenticated
  USING (public.is_company_admin(company_id));

-- expenses
DROP POLICY IF EXISTS expenses_company_access ON public.expenses;
DROP POLICY IF EXISTS expenses_select ON public.expenses;
DROP POLICY IF EXISTS expenses_insert ON public.expenses;
DROP POLICY IF EXISTS expenses_update ON public.expenses;
DROP POLICY IF EXISTS expenses_delete ON public.expenses;

CREATE POLICY expenses_select ON public.expenses
  FOR SELECT TO authenticated
  USING (public.is_company_member(company_id));

CREATE POLICY expenses_insert ON public.expenses
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_role(company_id, ARRAY['admin','accountant']));

CREATE POLICY expenses_update ON public.expenses
  FOR UPDATE TO authenticated
  USING (public.has_company_role(company_id, ARRAY['admin','accountant']))
  WITH CHECK (public.has_company_role(company_id, ARRAY['admin','accountant']));

CREATE POLICY expenses_delete ON public.expenses
  FOR DELETE TO authenticated
  USING (public.is_company_admin(company_id));

-- -----------------------------------------------------------------------------
-- Optional role-aware policies for known business tables (applied only if table exists
-- AND has a company_id column). Child tables without company_id are skipped here and
-- should be handled with parent-table checks (or verified manually).
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  t TEXT;
  has_company BOOLEAN;
BEGIN
  -- Finance-managed tables: admin/accountant write, company members read
  FOREACH t IN ARRAY ARRAY['invoices','invoice_items','payments','payment_allocations','credit_notes','credit_note_items','receipts','receipt_items','proforma_invoices','proforma_items'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=t) THEN
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name=t AND column_name='company_id'
      ) INTO has_company;
      IF has_company THEN
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_member', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert_finance', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update_finance', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete_admin', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_company_member(company_id))', t || '_select_member', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.has_company_role(company_id, ARRAY[''admin'',''accountant'']))', t || '_insert_finance', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.has_company_role(company_id, ARRAY[''admin'',''accountant''])) WITH CHECK (public.has_company_role(company_id, ARRAY[''admin'',''accountant'']))', t || '_update_finance', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.is_company_admin(company_id))', t || '_delete_admin', t);
      ELSE
        RAISE NOTICE 'Skipping RBAC policy for %.% (no company_id column); add parent-based policy manually', 'public', t;
      END IF;
    END IF;
  END LOOP;

  -- Sales/master tables: admin/accountant/user can write (basic), stock_manager read; adjust as needed
  FOREACH t IN ARRAY ARRAY['quotations','quotation_items','customers'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=t) THEN
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name=t AND column_name='company_id'
      ) INTO has_company;
      IF has_company THEN
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_member', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert_sales', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update_sales', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete_admin', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_company_member(company_id))', t || '_select_member', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.has_company_role(company_id, ARRAY[''admin'',''accountant'',''user'']))', t || '_insert_sales', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.has_company_role(company_id, ARRAY[''admin'',''accountant'',''user''])) WITH CHECK (public.has_company_role(company_id, ARRAY[''admin'',''accountant'',''user'']))', t || '_update_sales', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.has_company_role(company_id, ARRAY[''admin'']))', t || '_delete_admin', t);
      ELSE
        RAISE NOTICE 'Skipping RBAC policy for %.% (no company_id column); add parent-based policy manually', 'public', t;
      END IF;
    END IF;
  END LOOP;

  -- Inventory tables: admin/stock_manager (and accountant for visibility) write; members read
  FOREACH t IN ARRAY ARRAY['products','stock_movements','lpos','lpo_items','delivery_notes'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=t) THEN
      SELECT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema='public' AND table_name=t AND column_name='company_id'
      ) INTO has_company;
      IF has_company THEN
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_member', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert_inventory', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update_inventory', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete_admin', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_company_member(company_id))', t || '_select_member', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.has_company_role(company_id, ARRAY[''admin'',''stock_manager'',''accountant'']))', t || '_insert_inventory', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.has_company_role(company_id, ARRAY[''admin'',''stock_manager'',''accountant''])) WITH CHECK (public.has_company_role(company_id, ARRAY[''admin'',''stock_manager'',''accountant'']))', t || '_update_inventory', t);
        EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.has_company_role(company_id, ARRAY[''admin'']))', t || '_delete_admin', t);
      ELSE
        RAISE NOTICE 'Skipping RBAC policy for %.% (no company_id column); add parent-based policy manually', 'public', t;
      END IF;
    END IF;
  END LOOP;
END $$;

-- IMPORTANT:
-- 1) Review the role matrix above before applying (it may restrict users who currently have access).
-- 2) This does NOT replace all legacy policies on all tables; verify in Supabase policy list.
-- 3) Frontend route/action gating should also be added to match this matrix.

CREATE TABLE IF NOT EXISTS public.role_permissions (
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'accountant', 'stock_manager', 'user')),
  permission_key TEXT NOT NULL,
  allowed BOOLEAN NOT NULL DEFAULT false,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (company_id, role, permission_key)
);

ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.role_permissions TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_profile_role_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('request.jwt.claim.role', true) = 'service_role' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF NOT public.is_company_admin(OLD.company_id) THEN
      RAISE EXCEPTION 'Only a company admin can delete a user';
    END IF;
    IF OLD.role::text = 'admin' AND NOT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.company_id = OLD.company_id AND p.role::text = 'admin' AND p.id <> OLD.id
    ) THEN
      RAISE EXCEPTION 'A company must retain at least one admin';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.role::text = 'admin' AND NOT public.is_company_admin(NEW.company_id) THEN
      RAISE EXCEPTION 'Only a company admin can assign the admin role';
    END IF;
  ELSIF (NEW.role::text IS DISTINCT FROM OLD.role::text OR NEW.company_id IS DISTINCT FROM OLD.company_id)
    AND NOT public.is_company_admin(OLD.company_id) THEN
    RAISE EXCEPTION 'Only a company admin can change a user''s role or company';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.role::text = 'admin'
    AND (NEW.role::text IS DISTINCT FROM OLD.role::text OR NEW.company_id IS DISTINCT FROM OLD.company_id)
    AND NOT EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.company_id = OLD.company_id AND p.role::text = 'admin' AND p.id <> OLD.id
    ) THEN
    RAISE EXCEPTION 'A company must retain at least one admin';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_profile_role_changes ON public.profiles;
CREATE TRIGGER guard_profile_role_changes
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.guard_profile_role_changes();
DROP TRIGGER IF EXISTS guard_profile_role_deletes ON public.profiles;
CREATE TRIGGER guard_profile_role_deletes
BEFORE DELETE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.guard_profile_role_changes();
REVOKE ALL ON FUNCTION public.guard_profile_role_changes() FROM PUBLIC;

DROP POLICY IF EXISTS role_permissions_select_member ON public.role_permissions;
CREATE POLICY role_permissions_select_member ON public.role_permissions
  FOR SELECT TO authenticated
  USING (public.is_company_member(company_id));

DROP POLICY IF EXISTS role_permissions_insert_admin ON public.role_permissions;
CREATE POLICY role_permissions_insert_admin ON public.role_permissions
  FOR INSERT TO authenticated
  WITH CHECK (role <> 'admin' AND public.is_company_admin(company_id));

DROP POLICY IF EXISTS role_permissions_update_admin ON public.role_permissions;
CREATE POLICY role_permissions_update_admin ON public.role_permissions
  FOR UPDATE TO authenticated
  USING (role <> 'admin' AND public.is_company_admin(company_id))
  WITH CHECK (role <> 'admin' AND public.is_company_admin(company_id));

DROP POLICY IF EXISTS role_permissions_delete_admin ON public.role_permissions;
CREATE POLICY role_permissions_delete_admin ON public.role_permissions
  FOR DELETE TO authenticated
  USING (role <> 'admin' AND public.is_company_admin(company_id));

CREATE OR REPLACE FUNCTION public.has_company_permission(company_uuid UUID, requested_permission TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.company_id = company_uuid
      AND COALESCE(p.status::text, 'active') <> 'inactive'
      AND (
        p.role::text = 'admin'
        OR EXISTS (
          SELECT 1
          FROM public.role_permissions rp
          WHERE rp.company_id = company_uuid
            AND rp.role = p.role::text
            AND rp.permission_key = requested_permission
            AND rp.allowed
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.has_company_any_permission(company_uuid UUID, requested_permissions TEXT[])
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.company_id = company_uuid
      AND COALESCE(p.status::text, 'active') <> 'inactive'
      AND (
        p.role::text = 'admin'
        OR EXISTS (
          SELECT 1
          FROM public.role_permissions rp
          WHERE rp.company_id = company_uuid
            AND rp.role = p.role::text
            AND rp.permission_key = ANY(requested_permissions)
            AND rp.allowed
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.seed_company_role_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.role_permissions (company_id, role, permission_key, allowed)
  SELECT NEW.id, role_matrix.role, capabilities.permission_key,
    CASE role_matrix.role
      WHEN 'admin' THEN true
      WHEN 'accountant' THEN capabilities.permission_key = ANY(ARRAY['dashboard','quotations','invoices','payments','creditNotes','proforma','customers','customersManage','inventory','deliveryNotes','lpos','reports','expensesRead','expenses','accountingPeriods'])
      WHEN 'stock_manager' THEN capabilities.permission_key = ANY(ARRAY['dashboard','customers','inventory','deliveryNotes','lpos','reports','expensesRead'])
      WHEN 'user' THEN capabilities.permission_key = ANY(ARRAY['dashboard','quotations','proforma','customers','customersManage'])
    END
  FROM (VALUES ('admin'), ('accountant'), ('stock_manager'), ('user')) AS role_matrix(role)
  CROSS JOIN (VALUES
    ('dashboard'), ('quotations'), ('invoices'), ('payments'), ('creditNotes'), ('proforma'),
    ('customers'), ('customersManage'), ('inventory'), ('deliveryNotes'), ('lpos'), ('reports'), ('expensesRead'),
    ('expenses'), ('accountingPeriods')
  ) AS capabilities(permission_key)
  ON CONFLICT (company_id, role, permission_key) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS seed_company_role_permissions_after_insert ON public.companies;
CREATE TRIGGER seed_company_role_permissions_after_insert
AFTER INSERT ON public.companies
FOR EACH ROW EXECUTE FUNCTION public.seed_company_role_permissions();

REVOKE ALL ON FUNCTION public.seed_company_role_permissions() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_company_permission(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.has_company_any_permission(UUID, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.has_company_permission(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_company_any_permission(UUID, TEXT[]) TO authenticated;

INSERT INTO public.role_permissions (company_id, role, permission_key, allowed)
SELECT company_ids.company_id, role_matrix.role, capabilities.permission_key,
  CASE role_matrix.role
    WHEN 'admin' THEN true
    WHEN 'accountant' THEN capabilities.permission_key = ANY(ARRAY['dashboard','quotations','invoices','payments','creditNotes','proforma','customers','customersManage','inventory','deliveryNotes','lpos','reports','expensesRead','expenses','accountingPeriods'])
    WHEN 'stock_manager' THEN capabilities.permission_key = ANY(ARRAY['dashboard','customers','inventory','deliveryNotes','lpos','reports','expensesRead'])
    WHEN 'user' THEN capabilities.permission_key = ANY(ARRAY['dashboard','quotations','proforma','customers','customersManage'])
  END
FROM (SELECT id AS company_id FROM public.companies) AS company_ids
CROSS JOIN (VALUES ('admin'), ('accountant'), ('stock_manager'), ('user')) AS role_matrix(role)
CROSS JOIN (VALUES
  ('dashboard'), ('quotations'), ('invoices'), ('payments'), ('creditNotes'), ('proforma'),
  ('customers'), ('customersManage'), ('inventory'), ('deliveryNotes'), ('lpos'), ('reports'), ('expensesRead'),
  ('expenses'), ('accountingPeriods')
) AS capabilities(permission_key)
ON CONFLICT (company_id, role, permission_key) DO NOTHING;

DO $$
DECLARE
  item RECORD;
  policy_name TEXT;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('quotations', 'quotations', 'quotations'), ('customers', 'customers', 'customersManage'),
      ('invoices', 'invoices', 'invoices'), ('payments', 'payments', 'payments'), ('receipts', 'payments', 'payments'),
      ('credit_notes', 'creditNotes', 'creditNotes'), ('proforma_invoices', 'proforma', 'proforma'),
      ('products', 'inventory', 'inventory'), ('stock_movements', 'inventory', 'inventory'), ('product_categories', 'inventory', 'inventory'),
      ('lpos', 'lpos', 'lpos'), ('delivery_notes', 'deliveryNotes', 'deliveryNotes')
    ) AS modules(table_name, read_permission, write_permission)
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = item.table_name AND column_name = 'company_id'
    ) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', item.table_name);
      policy_name := item.table_name || '_role_permission_member';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_company_member(company_id)) WITH CHECK (public.is_company_member(company_id))', policy_name, item.table_name);

      policy_name := item.table_name || '_role_permission_select';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (public.has_company_any_permission(company_id, ARRAY[%L, %L, ''reports'']))', policy_name, item.table_name, item.read_permission, item.write_permission);

      policy_name := item.table_name || '_role_permission_insert';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.has_company_permission(company_id, %L))', policy_name, item.table_name, item.write_permission);

      policy_name := item.table_name || '_role_permission_update';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.has_company_permission(company_id, %L)) WITH CHECK (public.has_company_permission(company_id, %L))', policy_name, item.table_name, item.write_permission, item.write_permission);

      policy_name := item.table_name || '_role_permission_delete';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (public.has_company_permission(company_id, %L) AND public.is_company_admin(company_id))', policy_name, item.table_name, item.write_permission);
    END IF;
  END LOOP;

  FOR item IN
    SELECT * FROM (VALUES
      ('quotation_items', 'quotations', 'quotation_id', 'quotations'),
      ('invoice_items', 'invoices', 'invoice_id', 'invoices'),
      ('proforma_items', 'proforma_invoices', 'proforma_id', 'proforma'),
      ('credit_note_items', 'credit_notes', 'credit_note_id', 'creditNotes'),
      ('credit_note_allocations', 'credit_notes', 'credit_note_id', 'creditNotes'),
      ('lpo_items', 'lpos', 'lpo_id', 'lpos'),
      ('payment_allocations', 'payments', 'payment_id', 'payments'),
      ('receipt_items', 'receipts', 'receipt_id', 'payments'),
      ('delivery_note_items', 'delivery_notes', 'delivery_note_id', 'deliveryNotes'),
      ('remittance_advice_items', 'remittance_advice', 'remittance_advice_id', 'payments')
    ) AS children(table_name, parent_table, parent_id, permission_key)
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = item.table_name)
       AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.table_name AND column_name = item.parent_id)
       AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.parent_table AND column_name = 'company_id') THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', item.table_name);
      policy_name := item.table_name || '_role_permission_member';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (EXISTS (SELECT 1 FROM public.%I parent WHERE parent.id = %I AND public.is_company_member(parent.company_id))) WITH CHECK (EXISTS (SELECT 1 FROM public.%I parent WHERE parent.id = %I AND public.is_company_member(parent.company_id)))', policy_name, item.table_name, item.parent_table, item.parent_id, item.parent_table, item.parent_id);

      policy_name := item.table_name || '_role_permission_select';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.%I parent WHERE parent.id = %I AND public.has_company_any_permission(parent.company_id, ARRAY[%L, ''reports''])))', policy_name, item.table_name, item.parent_table, item.parent_id, item.permission_key);

      policy_name := item.table_name || '_role_permission_insert';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (EXISTS (SELECT 1 FROM public.%I parent WHERE parent.id = %I AND public.has_company_permission(parent.company_id, %L)))', policy_name, item.table_name, item.parent_table, item.parent_id, item.permission_key);

      policy_name := item.table_name || '_role_permission_update';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (EXISTS (SELECT 1 FROM public.%I parent WHERE parent.id = %I AND public.has_company_permission(parent.company_id, %L))) WITH CHECK (EXISTS (SELECT 1 FROM public.%I parent WHERE parent.id = %I AND public.has_company_permission(parent.company_id, %L)))', policy_name, item.table_name, item.parent_table, item.parent_id, item.permission_key, item.parent_table, item.parent_id, item.permission_key);

      policy_name := item.table_name || '_role_permission_delete';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (EXISTS (SELECT 1 FROM public.%I parent WHERE parent.id = %I AND public.has_company_permission(parent.company_id, %L) AND public.is_company_admin(parent.company_id)))', policy_name, item.table_name, item.parent_table, item.parent_id, item.permission_key);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE
  item RECORD;
  policy_name TEXT;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('accounting_periods', 'accountingPeriods', 'accountingPeriods'),
      ('expense_categories', 'expensesRead', 'expenses'),
      ('expenses', 'expensesRead', 'expenses')
    ) AS settings(table_name, read_permission, write_permission)
  LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = item.table_name AND column_name = 'company_id') THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', item.table_name);
      policy_name := item.table_name || '_role_permission_member';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO authenticated USING (public.is_company_member(company_id)) WITH CHECK (public.is_company_member(company_id))', policy_name, item.table_name);

      policy_name := item.table_name || '_role_permission_select';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (public.has_company_any_permission(company_id, ARRAY[%L, %L, ''reports'']))', policy_name, item.table_name, item.read_permission, item.write_permission);

      policy_name := item.table_name || '_role_permission_insert';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.has_company_permission(company_id, %L))', policy_name, item.table_name, item.write_permission);

      policy_name := item.table_name || '_role_permission_update';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (public.has_company_permission(company_id, %L)) WITH CHECK (public.has_company_permission(company_id, %L))', policy_name, item.table_name, item.write_permission, item.write_permission);

      policy_name := item.table_name || '_role_permission_delete';
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, item.table_name);
      EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (public.has_company_permission(company_id, %L) AND public.is_company_admin(company_id))', policy_name, item.table_name, item.write_permission);
    END IF;
  END LOOP;
END $$;

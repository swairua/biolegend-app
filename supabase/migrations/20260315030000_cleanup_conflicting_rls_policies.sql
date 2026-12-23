-- Cleanup conflicting legacy/permissive RLS policies.
-- Reviewed against live pg_policies output. Drops known legacy policies that conflict with role-aware policies.
-- Idempotent (DROP POLICY IF EXISTS).

BEGIN;

-- invoices / payments / quotations / products / delivery_notes / delivery_note_items / payment_allocations / remittance_advice / tax_settings
DROP POLICY IF EXISTS "Enable all access for invoices" ON public.invoices;
DROP POLICY IF EXISTS "Enable all access for payments" ON public.payments;
DROP POLICY IF EXISTS "Enable all access for quotations" ON public.quotations;
DROP POLICY IF EXISTS "Enable all access for users" ON public.products;
DROP POLICY IF EXISTS "Enable all access for delivery_notes" ON public.delivery_notes;
DROP POLICY IF EXISTS "Enable all access for delivery_note_items" ON public.delivery_note_items;
DROP POLICY IF EXISTS "payment_allocations_policy" ON public.payment_allocations;
DROP POLICY IF EXISTS "Enable all access for remittance_advice" ON public.remittance_advice;
DROP POLICY IF EXISTS "Enable all access for remittance_advice_items" ON public.remittance_advice_items;
DROP POLICY IF EXISTS "Enable all access for tax_settings" ON public.tax_settings;

-- customers (legacy anon/permissive + duplicate)
DROP POLICY IF EXISTS "Enable read access for anon users" ON public.customers;
DROP POLICY IF EXISTS "Enable insert access for anon users" ON public.customers;
DROP POLICY IF EXISTS "Enable read access for authenticated users" ON public.customers;
DROP POLICY IF EXISTS "Enable insert access for authenticated users" ON public.customers;
DROP POLICY IF EXISTS "Enable update access for authenticated users" ON public.customers;
DROP POLICY IF EXISTS "Enable delete access for authenticated users" ON public.customers;

-- companies (overly permissive legacy)
DROP POLICY IF EXISTS "Enable read access for all users" ON public.companies;
DROP POLICY IF EXISTS "Enable insert for authenticated users" ON public.companies;
DROP POLICY IF EXISTS "Enable update for authenticated users" ON public.companies;
-- Keep "Users can access their company data" ONLY if it is intended; safer to replace with explicit policies below.

-- profiles (overly permissive; keep "Users can manage their own profile" if you rely on it, but remove wide-open adminless rules)
DROP POLICY IF EXISTS "Allow authenticated users to delete profiles" ON public.profiles;
DROP POLICY IF EXISTS "Allow authenticated users to insert profiles" ON public.profiles;
DROP POLICY IF EXISTS "Allow authenticated users to update profiles" ON public.profiles;

-- quotations / quotation_items old duplicates (replaced by role-aware policies)
DROP POLICY IF EXISTS "Users can delete quotations from their company" ON public.quotations;
DROP POLICY IF EXISTS "Users can insert quotations for their company" ON public.quotations;
DROP POLICY IF EXISTS "Users can view quotations from their company" ON public.quotations;
DROP POLICY IF EXISTS "Users can update quotations from their company" ON public.quotations;
DROP POLICY IF EXISTS "Users can delete quotation items from their company" ON public.quotation_items;
DROP POLICY IF EXISTS "Users can insert quotation items for their company" ON public.quotation_items;
DROP POLICY IF EXISTS "Users can view quotation items from their company" ON public.quotation_items;
DROP POLICY IF EXISTS "Users can update quotation items from their company" ON public.quotation_items;

-- proforma old/duplicate policies (keep role-aware *_finance/_member)
DROP POLICY IF EXISTS "Users can delete proformas from their company" ON public.proforma_invoices;
DROP POLICY IF EXISTS "Users can insert proformas for their company" ON public.proforma_invoices;
DROP POLICY IF EXISTS "Users can view proformas from their company" ON public.proforma_invoices;
DROP POLICY IF EXISTS "Users can update proformas from their company" ON public.proforma_invoices;
DROP POLICY IF EXISTS "proforma_invoices_ins" ON public.proforma_invoices;
DROP POLICY IF EXISTS "proforma_invoices_select" ON public.proforma_invoices;
DROP POLICY IF EXISTS "Users can delete proforma items from their company" ON public.proforma_items;
DROP POLICY IF EXISTS "Users can insert proforma items for their company" ON public.proforma_items;
DROP POLICY IF EXISTS "Users can view proforma items from their company" ON public.proforma_items;
DROP POLICY IF EXISTS "Users can update proforma items from their company" ON public.proforma_items;
DROP POLICY IF EXISTS "proforma_items_ins" ON public.proforma_items;
DROP POLICY IF EXISTS "proforma_items_select" ON public.proforma_items;

-- delivery_note_items: replace ALL with parent-based role-aware policies
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='delivery_note_items')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='delivery_note_items' AND column_name='delivery_note_id')
     AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='delivery_notes') THEN
    ALTER TABLE public.delivery_note_items ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS delivery_note_items_select_member ON public.delivery_note_items;
    DROP POLICY IF EXISTS delivery_note_items_insert_inventory ON public.delivery_note_items;
    DROP POLICY IF EXISTS delivery_note_items_update_inventory ON public.delivery_note_items;
    DROP POLICY IF EXISTS delivery_note_items_delete_admin ON public.delivery_note_items;
    CREATE POLICY delivery_note_items_select_member ON public.delivery_note_items FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.delivery_notes p WHERE p.id = delivery_note_id AND public.is_company_member(p.company_id)));
    CREATE POLICY delivery_note_items_insert_inventory ON public.delivery_note_items FOR INSERT TO authenticated
      WITH CHECK (EXISTS (SELECT 1 FROM public.delivery_notes p WHERE p.id = delivery_note_id AND public.has_company_role(p.company_id, ARRAY['admin','stock_manager','accountant'])));
    CREATE POLICY delivery_note_items_update_inventory ON public.delivery_note_items FOR UPDATE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.delivery_notes p WHERE p.id = delivery_note_id AND public.has_company_role(p.company_id, ARRAY['admin','stock_manager','accountant'])))
      WITH CHECK (EXISTS (SELECT 1 FROM public.delivery_notes p WHERE p.id = delivery_note_id AND public.has_company_role(p.company_id, ARRAY['admin','stock_manager','accountant'])));
    CREATE POLICY delivery_note_items_delete_admin ON public.delivery_note_items FOR DELETE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.delivery_notes p WHERE p.id = delivery_note_id AND public.is_company_admin(p.company_id)));
  END IF;
END $$;

-- remittance_advice / remittance_advice_items: role-aware (finance)
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['remittance_advice','remittance_advice_items'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=t)
       AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=t AND column_name='company_id') THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_member', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert_finance', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update_finance', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete_admin', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING (public.is_company_member(company_id))', t || '_select_member', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK (public.has_company_role(company_id, ARRAY[''admin'',''accountant'']))', t || '_insert_finance', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING (public.has_company_role(company_id, ARRAY[''admin'',''accountant''])) WITH CHECK (public.has_company_role(company_id, ARRAY[''admin'',''accountant'']))', t || '_update_finance', t);
      EXECUTE format('CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING (public.is_company_admin(company_id))', t || '_delete_admin', t);
    END IF;
  END LOOP;
END $$;

-- tax_settings: admin manage, members read (if company-scoped) / authenticated read fallback
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='tax_settings') THEN
    ALTER TABLE public.tax_settings ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS tax_settings_select_member ON public.tax_settings;
    DROP POLICY IF EXISTS tax_settings_manage_admin ON public.tax_settings;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='tax_settings' AND column_name='company_id') THEN
      CREATE POLICY tax_settings_select_member ON public.tax_settings FOR SELECT TO authenticated USING (public.is_company_member(company_id));
      CREATE POLICY tax_settings_manage_admin ON public.tax_settings FOR ALL TO authenticated
        USING (public.has_company_role(company_id, ARRAY['admin','accountant']))
        WITH CHECK (public.has_company_role(company_id, ARRAY['admin','accountant']));
    ELSE
      CREATE POLICY tax_settings_select_member ON public.tax_settings FOR SELECT TO authenticated USING (true);
      CREATE POLICY tax_settings_manage_admin ON public.tax_settings FOR ALL TO authenticated
        USING (public.has_company_role((SELECT company_id FROM public.profiles WHERE id = auth.uid()), ARRAY['admin','accountant']))
        WITH CHECK (public.has_company_role((SELECT company_id FROM public.profiles WHERE id = auth.uid()), ARRAY['admin','accountant']));
    END IF;
  END IF;
END $$;

COMMIT;

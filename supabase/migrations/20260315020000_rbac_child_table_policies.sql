-- Child-table RLS policies (tables without company_id) using parent ownership checks.
-- Safe/idempotent. Applies only when table+columns exist.

DO $$
BEGIN
  -- invoice_items -> invoices
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='invoice_items')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='invoice_items' AND column_name='invoice_id')
     AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='invoices') THEN
    ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS invoice_items_select_member ON public.invoice_items;
    DROP POLICY IF EXISTS invoice_items_insert_finance ON public.invoice_items;
    DROP POLICY IF EXISTS invoice_items_update_finance ON public.invoice_items;
    DROP POLICY IF EXISTS invoice_items_delete_admin ON public.invoice_items;
    CREATE POLICY invoice_items_select_member ON public.invoice_items FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.invoices p WHERE p.id = invoice_id AND public.is_company_member(p.company_id)));
    CREATE POLICY invoice_items_insert_finance ON public.invoice_items FOR INSERT TO authenticated
      WITH CHECK (EXISTS (SELECT 1 FROM public.invoices p WHERE p.id = invoice_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant'])));
    CREATE POLICY invoice_items_update_finance ON public.invoice_items FOR UPDATE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.invoices p WHERE p.id = invoice_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant'])))
      WITH CHECK (EXISTS (SELECT 1 FROM public.invoices p WHERE p.id = invoice_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant'])));
    CREATE POLICY invoice_items_delete_admin ON public.invoice_items FOR DELETE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.invoices p WHERE p.id = invoice_id AND public.is_company_admin(p.company_id)));
  END IF;

  -- quotation_items -> quotations
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='quotation_items')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='quotation_items' AND column_name='quotation_id')
     AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='quotations') THEN
    ALTER TABLE public.quotation_items ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS quotation_items_select_member ON public.quotation_items;
    DROP POLICY IF EXISTS quotation_items_insert_sales ON public.quotation_items;
    DROP POLICY IF EXISTS quotation_items_update_sales ON public.quotation_items;
    DROP POLICY IF EXISTS quotation_items_delete_admin ON public.quotation_items;
    CREATE POLICY quotation_items_select_member ON public.quotation_items FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.quotations p WHERE p.id = quotation_id AND public.is_company_member(p.company_id)));
    CREATE POLICY quotation_items_insert_sales ON public.quotation_items FOR INSERT TO authenticated
      WITH CHECK (EXISTS (SELECT 1 FROM public.quotations p WHERE p.id = quotation_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant','user'])));
    CREATE POLICY quotation_items_update_sales ON public.quotation_items FOR UPDATE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.quotations p WHERE p.id = quotation_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant','user'])))
      WITH CHECK (EXISTS (SELECT 1 FROM public.quotations p WHERE p.id = quotation_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant','user'])));
    CREATE POLICY quotation_items_delete_admin ON public.quotation_items FOR DELETE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.quotations p WHERE p.id = quotation_id AND public.is_company_admin(p.company_id)));
  END IF;

  -- proforma_items -> proforma_invoices
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='proforma_items')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='proforma_items' AND column_name='proforma_id')
     AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='proforma_invoices') THEN
    ALTER TABLE public.proforma_items ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS proforma_items_select_member ON public.proforma_items;
    DROP POLICY IF EXISTS proforma_items_insert_finance ON public.proforma_items;
    DROP POLICY IF EXISTS proforma_items_update_finance ON public.proforma_items;
    DROP POLICY IF EXISTS proforma_items_delete_admin ON public.proforma_items;
    CREATE POLICY proforma_items_select_member ON public.proforma_items FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.proforma_invoices p WHERE p.id = proforma_id AND public.is_company_member(p.company_id)));
    CREATE POLICY proforma_items_insert_finance ON public.proforma_items FOR INSERT TO authenticated
      WITH CHECK (EXISTS (SELECT 1 FROM public.proforma_invoices p WHERE p.id = proforma_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant'])));
    CREATE POLICY proforma_items_update_finance ON public.proforma_items FOR UPDATE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.proforma_invoices p WHERE p.id = proforma_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant'])))
      WITH CHECK (EXISTS (SELECT 1 FROM public.proforma_invoices p WHERE p.id = proforma_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant'])));
    CREATE POLICY proforma_items_delete_admin ON public.proforma_items FOR DELETE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.proforma_invoices p WHERE p.id = proforma_id AND public.is_company_admin(p.company_id)));
  END IF;

  -- credit_note_items -> credit_notes
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='credit_note_items')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='credit_note_items' AND column_name='credit_note_id')
     AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='credit_notes') THEN
    ALTER TABLE public.credit_note_items ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS credit_note_items_select_member ON public.credit_note_items;
    DROP POLICY IF EXISTS credit_note_items_insert_finance ON public.credit_note_items;
    DROP POLICY IF EXISTS credit_note_items_update_finance ON public.credit_note_items;
    DROP POLICY IF EXISTS credit_note_items_delete_admin ON public.credit_note_items;
    CREATE POLICY credit_note_items_select_member ON public.credit_note_items FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.credit_notes p WHERE p.id = credit_note_id AND public.is_company_member(p.company_id)));
    CREATE POLICY credit_note_items_insert_finance ON public.credit_note_items FOR INSERT TO authenticated
      WITH CHECK (EXISTS (SELECT 1 FROM public.credit_notes p WHERE p.id = credit_note_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant'])));
    CREATE POLICY credit_note_items_update_finance ON public.credit_note_items FOR UPDATE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.credit_notes p WHERE p.id = credit_note_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant'])))
      WITH CHECK (EXISTS (SELECT 1 FROM public.credit_notes p WHERE p.id = credit_note_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant'])));
    CREATE POLICY credit_note_items_delete_admin ON public.credit_note_items FOR DELETE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.credit_notes p WHERE p.id = credit_note_id AND public.is_company_admin(p.company_id)));
  END IF;

  -- lpo_items -> lpos
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='lpo_items')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='lpo_items' AND column_name='lpo_id')
     AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='lpos') THEN
    ALTER TABLE public.lpo_items ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS lpo_items_select_member ON public.lpo_items;
    DROP POLICY IF EXISTS lpo_items_insert_inventory ON public.lpo_items;
    DROP POLICY IF EXISTS lpo_items_update_inventory ON public.lpo_items;
    DROP POLICY IF EXISTS lpo_items_delete_admin ON public.lpo_items;
    CREATE POLICY lpo_items_select_member ON public.lpo_items FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.lpos p WHERE p.id = lpo_id AND public.is_company_member(p.company_id)));
    CREATE POLICY lpo_items_insert_inventory ON public.lpo_items FOR INSERT TO authenticated
      WITH CHECK (EXISTS (SELECT 1 FROM public.lpos p WHERE p.id = lpo_id AND public.has_company_role(p.company_id, ARRAY['admin','stock_manager','accountant'])));
    CREATE POLICY lpo_items_update_inventory ON public.lpo_items FOR UPDATE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.lpos p WHERE p.id = lpo_id AND public.has_company_role(p.company_id, ARRAY['admin','stock_manager','accountant'])))
      WITH CHECK (EXISTS (SELECT 1 FROM public.lpos p WHERE p.id = lpo_id AND public.has_company_role(p.company_id, ARRAY['admin','stock_manager','accountant'])));
    CREATE POLICY lpo_items_delete_admin ON public.lpo_items FOR DELETE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.lpos p WHERE p.id = lpo_id AND public.is_company_admin(p.company_id)));
  END IF;

  -- payment_allocations -> payments
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='payment_allocations')
     AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='payment_allocations' AND column_name='payment_id')
     AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='payments') THEN
    ALTER TABLE public.payment_allocations ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS payment_allocations_select_member ON public.payment_allocations;
    DROP POLICY IF EXISTS payment_allocations_insert_finance ON public.payment_allocations;
    DROP POLICY IF EXISTS payment_allocations_update_finance ON public.payment_allocations;
    DROP POLICY IF EXISTS payment_allocations_delete_admin ON public.payment_allocations;
    CREATE POLICY payment_allocations_select_member ON public.payment_allocations FOR SELECT TO authenticated
      USING (EXISTS (SELECT 1 FROM public.payments p WHERE p.id = payment_id AND public.is_company_member(p.company_id)));
    CREATE POLICY payment_allocations_insert_finance ON public.payment_allocations FOR INSERT TO authenticated
      WITH CHECK (EXISTS (SELECT 1 FROM public.payments p WHERE p.id = payment_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant'])));
    CREATE POLICY payment_allocations_update_finance ON public.payment_allocations FOR UPDATE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.payments p WHERE p.id = payment_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant'])))
      WITH CHECK (EXISTS (SELECT 1 FROM public.payments p WHERE p.id = payment_id AND public.has_company_role(p.company_id, ARRAY['admin','accountant'])));
    CREATE POLICY payment_allocations_delete_admin ON public.payment_allocations FOR DELETE TO authenticated
      USING (EXISTS (SELECT 1 FROM public.payments p WHERE p.id = payment_id AND public.is_company_admin(p.company_id)));
  END IF;
END $$;

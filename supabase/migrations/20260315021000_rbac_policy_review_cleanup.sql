-- RBAC policy review / cleanup helper
-- Run in Supabase SQL editor. Review results before dropping anything.

-- 1) List all policies on public tables (look for permissive/duplicate legacy policies)
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 2) Example: drop obviously conflicting legacy permissive policies (EDIT table/policy names after review)
-- DROP POLICY IF EXISTS "Enable read access for all users" ON public.invoices;
-- DROP POLICY IF EXISTS "Enable insert for authenticated users only" ON public.invoices;
-- DROP POLICY IF EXISTS "Enable update for authenticated users only" ON public.invoices;
-- DROP POLICY IF EXISTS "Enable delete for authenticated users only" ON public.invoices;

-- 3) After cleanup, verify only intended policies remain
SELECT tablename, policyname, cmd
FROM pg_policies
WHERE schemaname='public'
ORDER BY tablename, cmd, policyname;

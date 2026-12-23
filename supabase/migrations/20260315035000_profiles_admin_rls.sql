-- Migration: Add company-scoped admin RLS policies for profiles table
-- Keeps existing "Users can manage their own profile" policy (id = auth.uid())
-- Adds: Admins can manage company members' profiles

-- Create policy: Admins can update company profiles
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'profiles_update_admin_company') THEN
    CREATE POLICY profiles_update_admin_company ON public.profiles
    FOR UPDATE TO authenticated
    USING (public.has_company_role(company_id, ARRAY['admin'::text, 'accountant'::text]))
    WITH CHECK (public.has_company_role(company_id, ARRAY['admin'::text, 'accountant'::text]));
  END IF;
END $$;

-- Create policy: Admins can insert profiles for company members
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'profiles_insert_admin_company') THEN
    CREATE POLICY profiles_insert_admin_company ON public.profiles
    FOR INSERT TO authenticated
    WITH CHECK (public.has_company_role(company_id, ARRAY['admin'::text, 'accountant'::text]));
  END IF;
END $$;

-- Create policy: Admins can delete company profiles (soft delete via status)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'profiles_delete_admin_company') THEN
    CREATE POLICY profiles_delete_admin_company ON public.profiles
    FOR DELETE TO authenticated
    USING (public.has_company_role(company_id, ARRAY['admin'::text]));
  END IF;
END $$;

-- Note: The existing policy "Users can manage their own profile" (id = auth.uid())
-- remains in place and takes precedence for self-management.

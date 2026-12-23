-- Migration: Create roles table for dynamic role management
-- Keeps existing 4 built-in roles (admin, accountant, stock_manager, user)
-- Adds capability to create new custom roles

-- Create roles table
CREATE TABLE IF NOT EXISTS public.roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(50) NOT NULL UNIQUE,
  description TEXT,
  is_builtin BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Enable RLS
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;

-- Insert the 4 built-in roles
INSERT INTO public.roles (id, name, description, is_builtin) VALUES
  ('00000000-0000-0000-0000-000000000001'::UUID, 'admin', 'Full system access', true),
  ('00000000-0000-0000-0000-000000000002'::UUID, 'accountant', 'Financial data access', true),
  ('00000000-0000-0000-0000-000000000003'::UUID, 'stock_manager', 'Inventory and stock access', true),
  ('00000000-0000-0000-0000-000000000004'::UUID, 'user', 'Basic system access', true);

-- Create policy: Everyone can read roles (for display purposes)
CREATE POLICY "roles_select_public" ON public.roles
FOR SELECT TO public
USING (true);

-- Create policy: Admins can manage all roles
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE policyname = 'roles_manage_admin') THEN
    CREATE POLICY roles_manage_admin ON public.roles
    FOR ALL TO authenticated
    USING (public.is_company_admin(company_id))
    WITH CHECK (public.is_company_admin(company_id));
  END IF;
END $$;

-- Create policy: Company members can read roles
CREATE POLICY roles_select_member ON public.roles
FOR SELECT TO authenticated
USING (true);

-- Add role_id to profiles table (if not already added by earlier migration)
-- This migration assumes profiles table has a role_id column added
-- If not, you may need to run: ALTER TABLE public.profiles ADD COLUMN role_id UUID REFERENCES public.roles(id);

-- Update existing profiles to have the built-in role based on their string role
DO $$
DECLARE
  v_admin_id UUID := '00000000-0000-0000-0000-000000000001'::UUID;
  v_accountant_id UUID := '00000000-0000-0000-0000-000000000002'::UUID;
  v_stock_manager_id UUID := '00000000-0000-0000-0000-000000000003'::UUID;
  v_user_id UUID := '00000000-0000-0000-0000-000000000004'::UUID;
BEGIN
  -- Update admin profiles
  UPDATE public.profiles
  SET role_id = v_admin_id
  WHERE role::text = 'admin';

  -- Update accountant profiles
  UPDATE public.profiles
  SET role_id = v_accountant_id
  WHERE role::text = 'accountant';

  -- Update stock_manager profiles
  UPDATE public.profiles
  SET role_id = v_stock_manager_id
  WHERE role::text = 'stock_manager';

  -- Update user profiles
  UPDATE public.profiles
  SET role_id = v_user_id
  WHERE role::text = 'user';
END $$;

-- Add comment
COMMENT ON TABLE public.roles IS 'System roles - built-in roles can be extended by admins';
COMMENT ON COLUMN public.roles.is_builtin IS 'Whether this is a pre-built role or a custom created role';
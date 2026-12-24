import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Max-Age': '86400',
};

interface CreateUserPayload {
  email: string;
  password: string;
  full_name?: string;
  role: 'admin' | 'accountant' | 'stock_manager' | 'user';
  phone?: string;
  department?: string;
  position?: string;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return new Response(JSON.stringify({ error: 'Missing Supabase configuration' }), { status: 500, headers: corsHeaders });
    }

    const authorization = req.headers.get('Authorization');
    if (!authorization) {
      return new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401, headers: corsHeaders });
    }

    const supabaseUser = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: userData, error: userError } = await supabaseUser.auth.getUser();
    if (userError || !userData.user) {
      return new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401, headers: corsHeaders });
    }

    const { data: profile, error: adminProfileError } = await supabaseUser
      .from('profiles')
      .select('role, company_id')
      .eq('id', userData.user.id)
      .single();
    if (adminProfileError || profile?.role !== 'admin' || !profile.company_id) {
      return new Response(JSON.stringify({ error: 'Admin access required' }), { status: 403, headers: corsHeaders });
    }

    const payload: CreateUserPayload = await req.json();
    const allowedRoles = ['admin', 'accountant', 'stock_manager', 'user'];
    if (
      typeof payload.email !== 'string' ||
      !payload.email.trim() ||
      typeof payload.password !== 'string' ||
      !payload.password ||
      !allowedRoles.includes(payload.role)
    ) {
      return new Response(JSON.stringify({ error: 'Valid email, password, and role are required' }), { status: 400, headers: corsHeaders });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const email = payload.email.trim().toLowerCase();
    const { data: existingProfile, error: existingProfileError } = await supabaseAdmin
      .from('profiles')
      .select('id, company_id')
      .ilike('email', email)
      .maybeSingle();

    if (existingProfileError) {
      return new Response(JSON.stringify({ error: existingProfileError.message }), { status: 500, headers: corsHeaders });
    }

    if (existingProfile) {
      if (existingProfile.company_id) {
        return new Response(JSON.stringify({ error: 'User with this email already belongs to a company' }), { status: 409, headers: corsHeaders });
      }

      const { data: updatedProfile, error: updateProfileError } = await supabaseAdmin
        .from('profiles')
        .update({
          full_name: payload.full_name,
          role: payload.role,
          phone: payload.phone,
          department: payload.department,
          position: payload.position,
          company_id: profile.company_id,
          status: 'active',
        })
        .eq('id', existingProfile.id)
        .is('company_id', null)
        .select('id')
        .maybeSingle();

      if (updateProfileError) {
        return new Response(JSON.stringify({ error: `Failed to assign existing profile: ${updateProfileError.message}` }), { status: 500, headers: corsHeaders });
      }
      if (!updatedProfile) {
        return new Response(JSON.stringify({ error: 'User profile changed during setup. Please try again.' }), { status: 409, headers: corsHeaders });
      }

      return new Response(JSON.stringify({ success: true, user: { id: updatedProfile.id } }), { status: 200, headers: corsHeaders });
    }

    const { data, error } = await supabaseAdmin.auth.admin.createUser({
      email,
      password: payload.password,
      email_confirm: true,
      user_metadata: { full_name: payload.full_name },
    });

    if (error) {
      return new Response(JSON.stringify({ error: error.message }), { status: 400, headers: corsHeaders });
    }

    const { error: profileCreationError } = await supabaseAdmin.from('profiles').upsert({
      id: data.user.id,
      email: data.user.email ?? email,
      full_name: payload.full_name,
      role: payload.role,
      phone: payload.phone,
      department: payload.department,
      position: payload.position,
      company_id: profile.company_id,
      status: 'active',
    }, { onConflict: 'id' });

    if (profileCreationError) {
      const { error: cleanupError } = await supabaseAdmin.auth.admin.deleteUser(data.user.id);
      if (cleanupError) {
        console.error('Failed to remove Auth user after profile creation failed:', cleanupError);
      }
      return new Response(JSON.stringify({ error: `Failed to create user profile: ${profileCreationError.message}` }), { status: 500, headers: corsHeaders });
    }

    return new Response(JSON.stringify({ success: true, user: { id: data.user.id } }), { status: 200, headers: corsHeaders });
  } catch (error) {
    return new Response(JSON.stringify({ error: error instanceof Error ? error.message : 'Unknown error' }), { status: 500, headers: corsHeaders });
  }
});

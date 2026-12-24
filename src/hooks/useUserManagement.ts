import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth, UserProfile, UserRole, UserStatus } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import { parseErrorMessage, parseErrorMessageWithCodes } from '@/utils/errorHelpers';

export interface UserInvitation {
  id: string;
  email: string;
  role: UserRole;
  company_id: string;
  invited_by: string;
  invited_at: string;
  expires_at: string;
  accepted_at?: string;
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
  invitation_token: string;
}

export interface CreateUserData {
  email: string;
  full_name?: string;
  role: UserRole;
  phone?: string;
  department?: string;
  position?: string;
  password?: string; // Admin-created password (optional, for manual creation)
}

export interface UpdateUserData {
  full_name?: string;
  role?: UserRole;
  status?: UserStatus;
  phone?: string;
  department?: string;
  position?: string;
}

export const useUserManagement = () => {
  const { profile: currentUser, isAdmin } = useAuth();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [invitations, setInvitations] = useState<UserInvitation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fetch all users in the same company
  const fetchUsers = async () => {
    if (!currentUser?.company_id || !isAdmin) {
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('company_id', currentUser.company_id)
        .order('created_at', { ascending: false });

      if (error) {
        throw error;
      }

      setUsers(data || []);
    } catch (err) {
      const errorMessage = parseErrorMessage(err);
      console.error('Error fetching users:', err);
      setError(`Failed to fetch users: ${errorMessage}`);
      toast.error(`Error fetching users: ${errorMessage}`);
    } finally {
      setLoading(false);
    }
  };

  // Fetch pending invitations
  const fetchInvitations = async () => {
    if (!currentUser?.company_id || !isAdmin) {
      return;
    }

    try {
      const { data, error } = await supabase
        .from('user_invitations')
        .select('*')
        .eq('company_id', currentUser.company_id)
        .order('invited_at', { ascending: false });

      if (error) {
        throw error;
      }

      setInvitations(data || []);
    } catch (err) {
      console.error('Error fetching invitations:', err);

      // Ensure we get a proper string error message
      let errorMessage = 'Unknown error occurred';
      try {
        errorMessage = parseErrorMessage(err);
        // Double-check that it's actually a string
        if (typeof errorMessage !== 'string') {
          errorMessage = String(errorMessage);
        }
      } catch (parseErr) {
        console.error('Error parsing error message:', parseErr);
        errorMessage = err?.message || err?.toString() || 'Failed to parse error';
      }

      setError(`Failed to fetch invitations: ${errorMessage}`);
      toast.error(`Error fetching invitations: ${errorMessage}`);
    }
  };

  // Create a new user (admin only)
  const createUser = async (userData: CreateUserData): Promise<{ success: boolean; error?: string }> => {
    if (!isAdmin || !currentUser?.company_id) {
      return { success: false, error: 'Unauthorized' };
    }

    setLoading(true);

    try {
      // Check if user already exists in profiles
      const { data: existingUser } = await supabase
        .from('profiles')
        .select('id')
        .eq('email', userData.email)
        .single();

      if (existingUser) {
        return { success: false, error: 'User with this email already exists' };
      }

      // Create auth user with admin password
      // NOTE: supabase.auth.admin.createUser requires service_role key or server-side execution.
      // From browser client with anon key, this will fail with insufficient privileges.
      // Fall back to the create-auth-user edge function (service_role) when it does.
      const { data: authData, error: authError } = await supabase.auth.admin.createUser({
        email: userData.email,
        password: userData.password || generateTemporaryPassword(),
        email_confirm: true,
        user_metadata: {
          full_name: userData.full_name,
        },
      });

      let authUserId = authData?.user?.id;

      // Handle auth creation result
      if (authError) {
        const isPrivilegeError =
          authError.message?.includes('inadequate privilege') ||
          authError.message?.includes('privileges') ||
          authError.message?.includes('User not allowed') ||
          authError.status === 403;

        if (isPrivilegeError) {
          // Fall back to edge function that uses service_role to create the auth user
          try {
            const supabaseUrl = Deno.env?.('SUPABASE_URL') ?? import.meta.env.VITE_SUPABASE_URL;
            const serviceRoleKey = Deno.env?.('SUPABASE_SERVICE_ROLE_KEY') ?? import.meta.env.VITE_SUPABASE_SERVICE_ROLE_KEY;

            if (!supabaseUrl || !serviceRoleKey) {
              throw new Error('Admin user creation requires service role privileges. Create the auth user via Supabase Dashboard → Authentication → Users, then retry.');
            }

            const edgeResponse = await fetch(`${supabaseUrl}/functions/v1/create-auth-user`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${serviceRoleKey}`,
              },
              body: JSON.stringify({
                email: userData.email,
                password: userData.password || generateTemporaryPassword(),
                full_name: userData.full_name,
              }),
            });

            const edgeResult = await edgeResponse.json();
            if (!edgeResponse.ok || edgeResult.error) {
              throw new Error(edgeResult.error || 'Failed to create auth user via edge function');
            }

            authUserId = edgeResult.user?.id;
          } catch (edgeErr) {
            const edgeErrorMsg = edgeErr instanceof Error ? edgeErr.message : String(edgeErr);
            toast.error(`Auth user creation failed: ${edgeErrorMsg}`);
            return { success: false, error: edgeErrorMsg };
          }
        } else {
          throw authError;
        }
      }

      // Update or create profile with the requested role and company
      const profileData = {
        full_name: userData.full_name,
        role: userData.role,
        phone: userData.phone,
        company_id: currentUser.company_id,
        department: userData.department,
        position: userData.position,
        status: authUserId ? 'active' : 'pending',
      };

      // If auth user was created, update their profile
      if (authUserId) {
        const { error: profileError } = await supabase
          .from('profiles')
          .upsert({
            id: authUserId,
            ...profileData,
            email: userData.email,
          }, { onConflict: 'id' });

        if (profileError) {
          throw profileError;
        }
      } else {
        throw new Error('Auth user ID is required to create profile');
      }

      // Always refresh users list
      await fetchUsers();

      const successMessage = authData?.user?.id
        ? 'User created successfully with auth account and profile.'
        : 'Profile created. Admin must create auth user via Supabase Dashboard → Authentication → Users.';

      toast.success(successMessage);
      return { success: true, authCreated: !!authData?.user?.id };
    } catch (err) {
      const errorMessage = parseErrorMessageWithCodes(err, 'user creation');
      console.error('Error creating user:', err);
      toast.error(`Failed to create user: ${errorMessage}`);
      return { success: false, error: errorMessage };
    } finally {
      setLoading(false);
    }
  };

  // Update user (admin only)
  const updateUser = async (userId: string, userData: UpdateUserData): Promise<{ success: boolean; error?: string }> => {
    if (!isAdmin || !currentUser?.company_id) {
      return { success: false, error: 'Unauthorized' };
    }

    setLoading(true);

    try {
      const { data, error } = await supabase
        .from('profiles')
        .update(userData)
        .eq('id', userId)
        .eq('company_id', currentUser.company_id)
        .select('id')
        .maybeSingle();

      if (error) {
        throw error;
      }
      if (!data) {
        throw new Error('User was not updated. Check your permissions and try again.');
      }

      toast.success('User updated successfully');
      await fetchUsers();
      return { success: true };
    } catch (err) {
      const errorMessage = parseErrorMessageWithCodes(err, 'user update');
      console.error('Error updating user:', err);
      toast.error(`Failed to update user: ${errorMessage}`);
      return { success: false, error: errorMessage };
    } finally {
      setLoading(false);
    }
  };

  // Delete user (admin only)
  const deleteUser = async (userId: string): Promise<{ success: boolean; error?: string }> => {
    if (!isAdmin || userId === currentUser?.id) {
      return { success: false, error: 'Cannot delete yourself or unauthorized' };
    }

    setLoading(true);

    try {
      // Delete from auth (this will cascade to profiles due to foreign key)
      // NOTE: supabase.auth.admin.deleteUser requires service_role key or server-side execution.
      // From browser client, this will fail with insufficient privileges.
      const { error: authError } = await supabase.auth.admin.deleteUser(userId);

      if (authError) {
        // Provide helpful error message
        if (authError.message?.includes('inadequate privilege') || authError.message?.includes('privileges')) {
          throw new Error('Admin user deletion requires service role privileges. Please use a server endpoint or contact your Supabase admin.');
        }
        throw authError;
      }

      toast.success('User deleted successfully');
      await fetchUsers();
      return { success: true };
    } catch (err) {
      const errorMessage = parseErrorMessageWithCodes(err, 'user deletion');
      console.error('Error deleting user:', err);
      toast.error(`Failed to delete user: ${errorMessage}`);
      return { success: false, error: errorMessage };
    } finally {
      setLoading(false);
    }
  };

  // Invite user via email
  const inviteUser = async (email: string, role: UserRole): Promise<{ success: boolean; error?: string }> => {
    if (!isAdmin || !currentUser?.company_id) {
      return { success: false, error: 'Unauthorized' };
    }

    setLoading(true);

    try {
      // Check if user already exists or has pending invitation
      const { data: existingUser } = await supabase
        .from('profiles')
        .select('id')
        .eq('email', email)
        .single();

      if (existingUser) {
        return { success: false, error: 'User with this email already exists' };
      }

      const { data: existingInvitation } = await supabase
        .from('user_invitations')
        .select('id')
        .eq('email', email)
        .eq('company_id', currentUser.company_id)
        .eq('status', 'pending')
        .single();

      if (existingInvitation) {
        return { success: false, error: 'Invitation already sent to this email' };
      }

      // Create invitation
      const { error } = await supabase
        .from('user_invitations')
        .insert({
          email,
          role,
          company_id: currentUser.company_id,
          invited_by: currentUser.id,
        });

      if (error) {
        throw error;
      }

      // TODO: Send invitation email (would integrate with your email service)
      
      toast.success('User invitation sent successfully');
      await fetchInvitations();
      return { success: true };
    } catch (err) {
      const errorMessage = parseErrorMessageWithCodes(err, 'invitation');
      console.error('Error sending invitation:', err);
      toast.error(`Failed to send invitation: ${errorMessage}`);
      return { success: false, error: errorMessage };
    } finally {
      setLoading(false);
    }
  };

  // Revoke invitation
  const revokeInvitation = async (invitationId: string): Promise<{ success: boolean; error?: string }> => {
    if (!isAdmin) {
      return { success: false, error: 'Unauthorized' };
    }

    setLoading(true);

    try {
      const { error } = await supabase
        .from('user_invitations')
        .update({ status: 'revoked' })
        .eq('id', invitationId);

      if (error) {
        throw error;
      }

      toast.success('Invitation revoked successfully');
      await fetchInvitations();
      return { success: true };
    } catch (err) {
      const errorMessage = parseErrorMessageWithCodes(err, 'invitation revocation');
      console.error('Error revoking invitation:', err);
      toast.error(`Failed to revoke invitation: ${errorMessage}`);
      return { success: false, error: errorMessage };
    } finally {
      setLoading(false);
    }
  };

  // Accept invitation (for invited users)
  const acceptInvitation = async (token: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const { data: invitation, error: fetchError } = await supabase
        .from('user_invitations')
        .select('*')
        .eq('invitation_token', token)
        .eq('status', 'pending')
        .single();

      if (fetchError || !invitation) {
        return { success: false, error: 'Invalid or expired invitation' };
      }

      // Check if invitation has expired
      if (new Date(invitation.expires_at) < new Date()) {
        await supabase
          .from('user_invitations')
          .update({ status: 'expired' })
          .eq('id', invitation.id);
        
        return { success: false, error: 'Invitation has expired' };
      }

      // Mark invitation as accepted
      const { error: updateError } = await supabase
        .from('user_invitations')
        .update({ 
          status: 'accepted',
          accepted_at: new Date().toISOString()
        })
        .eq('id', invitation.id);

      if (updateError) {
        throw updateError;
      }

      return { success: true };
    } catch (err) {
      const errorMessage = parseErrorMessageWithCodes(err, 'invitation acceptance');
      console.error('Error accepting invitation:', err);
      return { success: false, error: errorMessage };
    }
  };

  // Get user statistics
  const getUserStats = () => {
    const totalUsers = users.length;
    const activeUsers = users.filter(u => u.status === 'active').length;
    const pendingUsers = users.filter(u => u.status === 'pending').length;
    const inactiveUsers = users.filter(u => u.status === 'inactive').length;
    
    const adminUsers = users.filter(u => u.role === 'admin').length;
    const accountantUsers = users.filter(u => u.role === 'accountant').length;
    const stockManagerUsers = users.filter(u => u.role === 'stock_manager').length;
    const basicUsers = users.filter(u => u.role === 'user').length;

    const pendingInvitations = invitations.filter(i => i.status === 'pending').length;

    return {
      totalUsers,
      activeUsers,
      pendingUsers,
      inactiveUsers,
      adminUsers,
      accountantUsers,
      stockManagerUsers,
      basicUsers,
      pendingInvitations,
    };
  };

  // Load data on mount
  useEffect(() => {
    if (isAdmin && currentUser?.company_id) {
      fetchUsers();
      fetchInvitations();
    }
  }, [isAdmin, currentUser?.company_id]);

  return {
    users,
    invitations,
    loading,
    error,
    fetchUsers,
    fetchInvitations,
    createUser,
    updateUser,
    deleteUser,
    inviteUser,
    revokeInvitation,
    acceptInvitation,
    getUserStats,
  };
};

// Helper function to generate temporary password
const generateTemporaryPassword = (): string => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*';
  let password = '';
  for (let i = 0; i < 12; i++) {
    password += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return password;
};

export default useUserManagement;

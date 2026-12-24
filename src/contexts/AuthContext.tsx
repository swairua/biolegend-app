import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { User, Session, AuthError } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { clearAuthTokens, safeAuthOperation } from '@/utils/authHelpers';
import { logError, getUserFriendlyErrorMessage, isErrorType } from '@/utils/errorLogger';
import type { Capability } from '@/utils/permissions';

export interface UserProfile {
  id: string;
  email: string;
  full_name?: string;
  avatar_url?: string;
  phone?: string;
  company_id?: string;
  department?: string;
  position?: string;
  role?: string;
  status?: string;
  last_login?: string;
  created_at: string;
  updated_at: string;
}

export interface AuthContextType {
  user: User | null;
  profile: UserProfile | null;
  session: Session | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: AuthError | null }>;
  signUp: (email: string, password: string, fullName?: string) => Promise<{ error: AuthError | null }>;
  signOut: () => Promise<void>;
  resetPassword: (email: string) => Promise<{ error: AuthError | null }>;
  updateProfile: (updates: Partial<UserProfile>) => Promise<{ error: Error | null }>;
  isAuthenticated: boolean;
  isAdmin: boolean;
  permissions: Capability[] | null;
  refreshProfile: () => Promise<void>;
  refreshPermissions: () => Promise<void>;
  clearTokens: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

interface AuthProviderProps {
  children: React.ReactNode;
}

export const AuthProvider: React.FC<AuthProviderProps> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [permissions, setPermissions] = useState<Capability[] | null>(null);
  const permissionsRequest = useRef(0);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  // Use refs to prevent stale closures and unnecessary re-renders
  const mountedRef = useRef(true);
  const userRef = useRef<User | null>(null);

  // Toast spam prevention
  const lastNetworkErrorToast = useRef<number>(0);
  const lastPermissionErrorToast = useRef<number>(0);
  const lastGeneralErrorToast = useRef<number>(0);
  const TOAST_COOLDOWN = 10000; // 10 seconds between similar error toasts

  // Fetch user profile from database with error handling and retry logic
  const fetchProfile = useCallback(async (userId: string): Promise<UserProfile | null> => {
    try {

      const { data: profileData, error } = await supabase
        .from('profiles')
        .select('id, email, full_name, avatar_url, phone, company_id, department, position, role, status, last_login, created_at, updated_at')
        .eq('id', userId)
        .maybeSingle(); // Use maybeSingle to handle 0 results gracefully

      if (error) {
        throw error;
      }

      if (!profileData) {
        return null;
      }


      return profileData;
    } catch (error) {
      // Use proper error logging utilities to prevent [object Object]
      logError('Exception fetching profile:', error, { userId, context: 'fetchProfile' });

      // Handle specific error types using the error type checker
      if (isErrorType(error, 'auth')) {
        console.warn('Profile fetch failed due to expired token - user may need to re-authenticate');
        return null; // Don't show error toast for auth issues
      }

      if (isErrorType(error, 'network')) {
        console.warn('Profile fetch failed due to network issue');

        // Prevent toast spam - only show network error toast every 10 seconds
        const now = Date.now();
        if (now - lastNetworkErrorToast.current > TOAST_COOLDOWN) {
          lastNetworkErrorToast.current = now;
          setTimeout(() => toast.error(
            'Network connection issue while loading profile. Please check your connection.',
            { duration: 5000 }
          ), 0);
        }
        return null;
      }

      if (isErrorType(error, 'permission')) {
        console.warn('Profile fetch failed due to permissions');

        // Prevent toast spam - only show permission error toast every 10 seconds
        const now = Date.now();
        if (now - lastPermissionErrorToast.current > TOAST_COOLDOWN) {
          lastPermissionErrorToast.current = now;
          setTimeout(() => toast.error(
            'Permission error accessing profile. Please sign in again.',
            { duration: 4000 }
          ), 0);
        }
        return null;
      }

      // Show general error message for other cases
      const friendlyMessage = getUserFriendlyErrorMessage(error);

      // Prevent toast spam - only show general error toast every 10 seconds
      const now = Date.now();
      if (now - lastGeneralErrorToast.current > TOAST_COOLDOWN) {
        lastGeneralErrorToast.current = now;
        setTimeout(() => toast.error(
          `Failed to load user profile: ${friendlyMessage}`,
          { duration: 4000 }
        ), 0);
      }

      return null;
    }
  }, []);

  // Update last login timestamp silently
  const updateLastLogin = useCallback(async (userId: string) => {
    try {
      await supabase
        .from('profiles')
        .update({ last_login: new Date().toISOString() })
        .eq('id', userId);
    } catch (error) {
      logError('Error updating last login:', error, { userId, context: 'updateLastLogin' });
    }
  }, []);

  // Apply a session to React state and load the associated profile
  const applySession = useCallback(async (newSession: Session | null, event?: string) => {
    if (!mountedRef.current) return;

    if (!newSession?.user) {
      userRef.current = null;
      setSession(null);
      setUser(null);
      setProfile(null);
      setLoading(false);
      return;
    }

    // Update auth state immediately so the app never waits on the profile query
    userRef.current = newSession.user;
    setSession(newSession);
    setUser(newSession.user);
    setLoading(false);

    try {
      const userProfile = await fetchProfile(newSession.user.id);

      // Ignore stale profile responses for a different/cleared user
      if (mountedRef.current && userRef.current?.id === newSession.user.id) {
        setProfile(userProfile);

        if (userProfile && (event === 'SIGNED_IN' || event === 'INITIAL_SESSION')) {
          updateLastLogin(newSession.user.id).catch(err =>
            logError('Sign-in last login update failed:', err, {
              userId: newSession.user.id,
              context: 'handleAuthStateChange'
            })
          );
        }
      }
    } catch (error) {
      logError('Error fetching profile on auth state change:', error, {
        event,
        userId: newSession.user.id,
        context: 'applySession'
      });

      // CRITICAL: Only clear tokens for genuine Supabase refresh token errors, NOT RLS/query errors
      if (isErrorType(error, 'refreshTokenError')) {
        console.warn('🧹 Clearing auth tokens due to invalid/expired refresh token');
        clearAuthTokens();
        userRef.current = null;
        setSession(null);
        setUser(null);
        setProfile(null);
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, [fetchProfile, updateLastLogin]);

  // Handle auth state changes with improved error handling
  const handleAuthStateChange = useCallback((event: string, newSession: Session | null) => {
    console.log('🔐 Auth state change:', event, newSession?.user ? 'authenticated' : 'signed out');
    void applySession(newSession, event);
  }, [applySession]);

  // Initialize auth state once: subscribe to auth changes first, then restore the stored session
  useEffect(() => {
    mountedRef.current = true;
    console.log('🚀 Starting auth initialization...');

    // Subscribe before getSession so INITIAL_SESSION / SIGNED_IN events are never missed
    const { data: { subscription } } = supabase.auth.onAuthStateChange(handleAuthStateChange);

    let settled = false;
    const finishInitialization = () => {
      if (settled || !mountedRef.current) return;
      settled = true;
      setLoading(false);
    };

    // Safety net: never keep the app in a permanent loading state
    const safetyTimer = setTimeout(finishInitialization, 8000);

    supabase.auth.getSession()
      .then(({ data: sessionData, error }) => {
        if (!mountedRef.current) return;

        if (error) {
          console.warn('⚠️ Session restore error:', error.message);
          if (isErrorType(error, 'refreshTokenError')) {
            console.warn('🧹 Clearing invalid tokens due to refresh token error');
            clearAuthTokens();
          }
        } else if (sessionData.session?.user) {
          console.log('✅ Restored session for:', sessionData.session.user.email);
          if (!userRef.current) {
            void applySession(sessionData.session, 'INITIAL_SESSION');
          }
        } else {
          console.log('ℹ️ No stored session found');
        }
      })
      .catch(error => {
        console.warn('⚠️ Session restore failed:', error);
        if (isErrorType(error, 'refreshTokenError')) {
          clearAuthTokens();
        }
      })
      .finally(() => {
        clearTimeout(safetyTimer);
        finishInitialization();
      });

    return () => {
      mountedRef.current = false;
      clearTimeout(safetyTimer);
      subscription.unsubscribe();
    };
  }, [applySession, handleAuthStateChange]);

  const signIn = useCallback(async (email: string, password: string) => {
    const { data, error } = await safeAuthOperation(async () => {
      setLoading(true);
      return await supabase.auth.signInWithPassword({
        email,
        password,
      });
    }, 'signIn');

    if (error) {
      setLoading(false);
      // Return error without showing toast - let the component handle it
      return { error: error as AuthError };
    }

    if (data?.error) {
      setLoading(false);
      // Return error without showing toast - let the component handle it
      return { error: data.error };
    }

    // Immediately update auth state to avoid UI waiting for onAuthStateChange
    try {
      const session = data?.data?.session;
      const signedInUser = session?.user;
      if (signedInUser) {
        userRef.current = signedInUser;
        setSession(session);
        setUser(signedInUser);
        // Fetch profile in background
        fetchProfile(signedInUser.id).then(setProfile).catch(() => {});
      }
    } catch (error) {
      logError('Error applying sign-in session:', error, { context: 'signIn' });
    }

    setLoading(false);
    setTimeout(() => toast.success('Signed in successfully'), 0);
    return { error: null };
  }, [fetchProfile]);

  const signUp = useCallback(async (email: string, password: string, fullName?: string) => {
    const { data, error } = await safeAuthOperation(async () => {
      setLoading(true);
      return await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            full_name: fullName,
          },
        },
      });
    }, 'signUp');

    if (error) {
      setLoading(false);
      // Return error without showing toast - let the component handle it
      return { error: error as AuthError };
    }

    if (data?.error) {
      setLoading(false);
      // Return error without showing toast - let the component handle it
      return { error: data.error };
    }

    setTimeout(() => toast.success('Account created successfully'), 0);
    setLoading(false);
    return { error: null };
  }, []);

  const signOut = useCallback(async () => {
    try {
      console.log('🚪 Starting sign out process...');
      setLoading(true);

      const { error } = await supabase.auth.signOut();

      if (error) {
        logError('❌ Sign out error:', error, { context: 'signOut' });
        setTimeout(() => toast.error('Error signing out'), 0);
      } else {
        console.log('✅ Supabase sign out successful');

        // Clear state immediately
        userRef.current = null;
        setUser(null);
        setProfile(null);
        setSession(null);

        // Clear local storage
        clearAuthTokens();

        setTimeout(() => toast.success('Signed out successfully'), 0);
        console.log('🎉 Sign out complete!');
      }
    } catch (error) {
      logError('❌ Sign out exception:', error, { context: 'signOut' });
      setTimeout(() => toast.error('Error signing out'), 0);
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    const { data, error } = await safeAuthOperation(async () => {
      return await supabase.auth.resetPasswordForEmail(email);
    }, 'resetPassword');

    if (error) {
      // Return error without showing toast - let the component handle it
      return { error: error as AuthError };
    }

    if (data?.error) {
      // Return error without showing toast - let the component handle it
      return { error: data.error };
    }

    setTimeout(() => toast.success('Password reset email sent'), 0);
    return { error: null };
  }, []);

  const updateProfile = useCallback(async (updates: Partial<UserProfile>) => {
    if (!user) {
      return { error: new Error('No user logged in') };
    }

    try {
      const { error } = await supabase
        .from('profiles')
        .update(updates)
        .eq('id', user.id);

      if (error) {
        logError('Error updating profile:', error, { context: 'updateProfile', userId: user.id });
        setTimeout(() => toast.error('Failed to update profile'), 0);
        return { error: new Error(error.message) };
      }

      // Refresh profile data
      await refreshProfile();
      setTimeout(() => toast.success('Profile updated successfully'), 0);
      return { error: null };
    } catch (error) {
      logError('Error updating profile exception:', error, { context: 'updateProfile', userId: user.id });
      setTimeout(() => toast.error('Failed to update profile'), 0);
      return { error: error as Error };
    }
  }, [user]);

  const refreshProfile = useCallback(async () => {
    if (!user) return;

    const userProfile = await fetchProfile(user.id);
    if (userProfile && mountedRef.current) {
      setProfile(userProfile);
    }
  }, [user, fetchProfile]);

  const loadPermissions = useCallback(async (companyId: string, role: string) => {
    const request = ++permissionsRequest.current;
    setPermissions(null);
    const { data, error } = await supabase
      .from('role_permissions')
      .select('permission_key')
      .eq('company_id', companyId)
      .eq('role', role)
      .eq('allowed', true);

    if (request !== permissionsRequest.current) return;
    if (error) {
      logError('Error loading role permissions:', error, { companyId, role });
      setPermissions([]);
      return;
    }

    setPermissions(data.map(row => row.permission_key as Capability));
  }, []);

  useEffect(() => {
    if (profile?.company_id && profile.role) {
      void loadPermissions(profile.company_id, profile.role);
    } else {
      permissionsRequest.current += 1;
      setPermissions(null);
    }
  }, [profile?.company_id, profile?.role, loadPermissions]);

  const refreshPermissions = useCallback(async () => {
    if (profile?.company_id && profile.role) {
      await loadPermissions(profile.company_id, profile.role);
    }
  }, [profile?.company_id, profile?.role, loadPermissions]);

  // Add function to manually clear tokens
  const clearTokens = useCallback(() => {
    clearAuthTokens();
    userRef.current = null;
    setUser(null);
    setProfile(null);
    setSession(null);
    toast.info('Authentication tokens cleared. Please sign in again.');
  }, []);

  // Compute derived state
  const isAuthenticated = !!user;
  const isAdmin = profile?.role === 'admin';

  const value: AuthContextType = {
    user,
    profile,
    session,
    loading,
    signIn,
    signUp,
    signOut,
    resetPassword,
    updateProfile,
    isAuthenticated,
    isAdmin,
    permissions,
    refreshProfile,
    refreshPermissions,
    clearTokens,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export default AuthProvider;

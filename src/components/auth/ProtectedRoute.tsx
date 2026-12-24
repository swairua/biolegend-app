import { ReactNode, useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { Card, CardContent } from '@/components/ui/card';
import { Shield } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '@/integrations/supabase/client';
import type { Capability } from '@/utils/permissions';
import { hasRole } from '@/utils/permissions';
import { usePermissions } from '@/hooks/usePermissions';

interface ProtectedRouteProps {
  children: ReactNode;
  fallback?: ReactNode;
  requireAuth?: boolean;
  allowedRoles?: readonly string[];
  requiredCapability?: Capability;
}

export function ProtectedRoute({
  children,
  fallback,
  requireAuth = true,
  allowedRoles,
  requiredCapability,
}: ProtectedRouteProps) {
  const { isAuthenticated, loading, profile, permissions } = useAuth();
  const { can } = usePermissions();
  const navigate = useNavigate();

  // Detect if a Supabase auth token exists in localStorage (likely already signed in)
  const hasSupabaseToken = useMemo(() => {
    try {
      const projectRef = supabase.supabaseUrl.split('//')[1]?.split('.')[0];
      const key = projectRef ? `sb-${projectRef}-auth-token` : null;
      if (key) return !!localStorage.getItem(key);
      // Fallback: scan for any sb-*-auth-token key
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        if (k.startsWith('sb-') && k.endsWith('-auth-token')) return true;
      }
      return false;
    } catch {
      return false;
    }
  }, []);

  const [grace, setGrace] = useState(true);

  useEffect(() => {
    // Extend grace period if we detect a stored session token (allow time to restore session)
    const ms = hasSupabaseToken ? 3500 : 1500;
    const t = setTimeout(() => setGrace(false), ms);
    return () => clearTimeout(t);
  }, [hasSupabaseToken]);

  const shouldRedirect = requireAuth && !loading && !isAuthenticated && !grace;
  const roleKnown = !!profile?.role;
  // If role isn't loaded yet, don't falsely deny access; DB/RLS still enforces.
  const roleAllowed = !allowedRoles || allowedRoles.length === 0 || !roleKnown || hasRole(profile?.role, allowedRoles);
  const capabilityAllowed = !requiredCapability || can(requiredCapability);
  const permissionsLoading = Boolean(requiredCapability && profile?.role && profile.role !== 'admin' && profile.company_id && permissions === null);

  useEffect(() => {
    if (shouldRedirect) {
      navigate('/login', { replace: true });
    }
  }, [navigate, shouldRedirect]);

  // Show loading while initializing or during grace period to allow session restore
  if (loading || permissionsLoading || (requireAuth && !isAuthenticated && grace)) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-4" />
          <p className="text-muted-foreground">Loading...</p>
        </div>
      </div>
    );
  }

  // Check authentication - redirect to login if not authenticated
  if (shouldRedirect) {
    return fallback || (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary mx-auto mb-4" />
          <p className="text-muted-foreground">Redirecting to login...</p>
        </div>
      </div>
    );
  }

  if (requireAuth && isAuthenticated && !grace && (!roleAllowed || !capabilityAllowed)) {
    return fallback || (
      <div className="flex items-center justify-center min-h-[400px]">
        <Card className="w-full max-w-md text-center">
          <CardContent className="pt-6">
            <Shield className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <h3 className="text-lg font-semibold mb-2">Access Denied</h3>
            <p className="text-muted-foreground">Your role does not have access to this page.</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return <>{children}</>;
}

// Higher-order component for protecting routes
export function withProtectedRoute<P extends object>(
  Component: React.ComponentType<P>,
  protection: Omit<ProtectedRouteProps, 'children'>
) {
  return function ProtectedComponent(props: P) {
    return (
      <ProtectedRoute {...protection}>
        <Component {...props} />
      </ProtectedRoute>
    );
  };
}

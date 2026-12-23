import { useAuth } from '@/contexts/AuthContext';
import { can, type Capability } from '@/utils/permissions';

export function usePermissions() {
  const { profile } = useAuth();
  const role = profile?.role;
  return {
    role,
    can: (capability: Capability) => can(role, capability),
  };
}

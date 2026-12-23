import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import useUserManagement from '@/hooks/useUserManagement';
import { AppRole, CAPABILITY_LABELS, Capability, CONFIGURABLE_CAPABILITIES, ROLE_LABELS } from '@/utils/permissions';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const ROLES = Object.keys(ROLE_LABELS) as AppRole[];
type RoleGrants = Record<AppRole, Capability[]>;

const emptyGrants = (): RoleGrants => ({
  admin: [...CONFIGURABLE_CAPABILITIES],
  accountant: [],
  stock_manager: [],
  user: [],
});

export default function RoleManagement() {
  const { profile, refreshPermissions } = useAuth();
  const { users, loading, error, updateUser } = useUserManagement();
  const [roleGrants, setRoleGrants] = useState<RoleGrants>(emptyGrants);
  const [permissionsLoading, setPermissionsLoading] = useState(true);
  const [permissionsError, setPermissionsError] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const emptyMessage = error ?? (loading ? 'Loading users...' : 'No users found');

  useEffect(() => {
    if (!profile?.company_id) {
      setPermissionsLoading(false);
      setPermissionsError(true);
      return;
    }

    let active = true;
    setPermissionsLoading(true);
    supabase
      .from('role_permissions')
      .select('role, permission_key, allowed')
      .eq('company_id', profile.company_id)
      .then(({ data, error: loadError }) => {
        if (!active) return;
        if (loadError) {
          setPermissionsError(true);
          toast.error('Unable to load role permissions');
          setPermissionsLoading(false);
          return;
        }

        const next = emptyGrants();
        for (const role of ROLES) next[role] = [];
        for (const row of data ?? []) {
          if (row.allowed && ROLES.includes(row.role as AppRole) && CONFIGURABLE_CAPABILITIES.includes(row.permission_key as Capability)) {
            next[row.role as AppRole].push(row.permission_key as Capability);
          }
        }
        next.admin = [...CONFIGURABLE_CAPABILITIES];
        setRoleGrants(next);
        setPermissionsError(false);
        setPermissionsLoading(false);
      });

    return () => { active = false; };
  }, [profile?.company_id]);

  const setPermission = async (role: AppRole, capability: Capability, allowed: boolean) => {
    if (!profile?.company_id || role === 'admin') return;

    const key = `${role}:${capability}`;
    const previous = roleGrants[role];
    setSaving(key);
    setRoleGrants(current => ({
      ...current,
      [role]: allowed
        ? [...current[role], capability]
        : current[role].filter(value => value !== capability),
    }));

    const { error: saveError } = await supabase
      .from('role_permissions')
      .upsert({
        company_id: profile.company_id,
        role,
        permission_key: capability,
        allowed,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'company_id,role,permission_key' });

    if (saveError) {
      setRoleGrants(current => ({ ...current, [role]: previous }));
      toast.error('Unable to save permission. Try again.');
    } else {
      toast.success(`${ROLE_LABELS[role]} permissions updated`);
      if (profile.role === role) await refreshPermissions();
    }
    setSaving(null);
  };

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div>
          <h2 className="text-xl font-semibold">Role permissions</h2>
          <p className="text-sm text-muted-foreground">Choose which areas each role can access. Admin access is always retained.</p>
        </div>
        {permissionsLoading ? (
          <p className="text-sm text-muted-foreground">Loading permissions...</p>
        ) : permissionsError ? (
          <p className="text-sm text-destructive">Role permissions could not be loaded. Check this user's company access and apply the role permissions database migration.</p>
        ) : (
          <div className="overflow-x-auto rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="min-w-48">Access</TableHead>
                  {ROLES.map(role => <TableHead key={role} className="min-w-32 text-center">{ROLE_LABELS[role]}</TableHead>)}
                </TableRow>
              </TableHeader>
              <TableBody>
                {CONFIGURABLE_CAPABILITIES.map(capability => (
                  <TableRow key={capability}>
                    <TableCell className="font-medium">{CAPABILITY_LABELS[capability]}</TableCell>
                    {ROLES.map(role => {
                      const key = `${role}:${capability}`;
                      return (
                        <TableCell key={role} className="text-center">
                          <Switch
                            aria-label={`${CAPABILITY_LABELS[capability]} for ${ROLE_LABELS[role]}`}
                            checked={roleGrants[role].includes(capability)}
                            disabled={permissionsLoading || role === 'admin' || saving !== null}
                            onCheckedChange={allowed => void setPermission(role, capability, allowed)}
                          />
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div>
          <h2 className="text-xl font-semibold">User roles</h2>
          <p className="text-sm text-muted-foreground">Assign a role to each user. You cannot change your own role here.</p>
        </div>
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead className="w-56">Role</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3} className="text-center text-muted-foreground">{emptyMessage}</TableCell>
                </TableRow>
              )}
              {users.map(user => (
                <TableRow key={user.id}>
                  <TableCell>{user.full_name || '-'}</TableCell>
                  <TableCell>{user.email}</TableCell>
                  <TableCell>
                    <select
                      aria-label={`Role for ${user.email}`}
                      className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={user.role}
                      disabled={loading || user.id === profile?.id}
                      onChange={event => void updateUser(user.id, { role: event.target.value as AppRole })}
                    >
                      {ROLES.map(role => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
                    </select>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
    </div>
  );
}

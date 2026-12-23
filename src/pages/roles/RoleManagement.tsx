import React, { useEffect, useState } from 'react';
import { useAuth, UserRole, RoleMetadata, UserProfile } from '@/contexts/AuthContext';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableHeader,
  TableRow,
  TableCell,
  TableBody,
  TableHead,
} from '@/components/ui/table';
import { UserRole as URType } from '@/contexts/AuthContext';

interface Role {
  id: string;
  name: string;
  description: string;
  is_builtin: boolean;
  created_at: string;
}

interface RoleManagementProps {
  companyId?: string;
}

export function RoleManagement({ companyId }: RoleManagementProps) {
  const { profile, isAdmin, getRoles, createRole, updateRole, deleteRole, assignRoleToUser, getUserRoles } = useAuth();
  const [roles, setRoles] = useState<Role[]>([]);
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDescription, setNewRoleDescription] = useState('');
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [assignDialogOpen, setAssignDialogOpen] = useState(false);
  const [assignUserId, setAssignUserId] = useState('');
  const [assignRoleId, setAssignRoleId] = useState('');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);

  // Fetch roles when component mounts
  useEffect(() => {
    fetchRoles();
    fetchUsers();
  }, [companyId, isAdmin]);

  const fetchRoles = async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const data = await getRoles(companyId);
      const transformed = data.map((r: any) => ({
        id: r.id,
        name: r.name,
        description: r.description || '',
        is_builtin: r.is_builtin || false,
        created_at: r.created_at || new Date().toISOString(),
      }));
      setRoles(transformed);
    } catch (err) {
      console.error('Failed to fetch roles:', err);
      toast.error('Failed to load roles');
    } finally {
      setLoading(false);
    }
  };

  const fetchUsers = async () => {
    if (!isAdmin) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, email, full_name, role_id, status')
        .order('full_name', { ascending: true });

      if (error) throw error;
      setUsers(data || []);
    } catch (err) {
      console.error('Failed to fetch users:', err);
      toast.error('Failed to load users');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateRole = async () => {
    if (!newRoleName.trim()) {
      toast.warning('Role name is required');
      return;
    }

    setLoading(true);
    try {
      const { success, error } = await createRole({
        name: newRoleName.trim(),
        description: newRoleDescription.trim(),
        company_id: companyId,
      });

      if (success) {
        toast.success('Role created successfully');
        setNewRoleName('');
        setNewRoleDescription('');
        await fetchRoles();
      } else {
        toast.error(error || 'Failed to create role');
      }
    } catch (err) {
      toast.error('Failed to create role');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleEditRole = async (role: Role) => {
    setEditingRole(role);
    setNewRoleName(role.name);
    setNewRoleDescription(role.description || '');
  };

  const handleSaveEditedRole = async () => {
    if (!editingRole || !newRoleName.trim()) return;

    setLoading(true);
    try {
      const { success, error } = await updateRole(editingRole.id, {
        name: newRoleName.trim(),
        description: newRoleDescription.trim(),
      });

      if (success) {
        toast.success('Role updated successfully');
        setEditingRole(null);
        setNewRoleName('');
        setNewRoleDescription('');
        await fetchRoles();
      } else {
        toast.error(error || 'Failed to update role');
      }
    } catch (err) {
      toast.error('Failed to update role');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteRole = async (role: Role) => {
    if (!confirm(`Are you sure you want to delete the role "${role.name}"?`)) return;
    if (role.is_builtin) {
      toast.error('Cannot delete built-in roles');
      return;
    }

    setLoading(true);
    try {
      const { error } = await deleteRole(role.id);
      if (error) throw error;
      toast.success('Role deleted successfully');
      await fetchRoles();
    } catch (err) {
      toast.error('Failed to delete role');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleAssignRole = async () => {
    if (!assignUserId || !assignRoleId) {
      toast.warning('Please select both a user and a role');
      return;
    }

    setLoading(true);
    try {
      const { success, error } = await assignRoleToUser(assignUserId, assignRoleId);
      if (success) {
        toast.success('Role assigned to user successfully');
        setAssignDialogOpen(false);
        setAssignUserId('');
        setAssignRoleId('');
        await fetchUsers();
      } else {
        toast.error(error || 'Failed to assign role');
      }
    } catch (err) {
      toast.error('Failed to assign role');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const companyRoles = roles.filter(r => r.is_builtin || (r.company_id === companyId));

  return (
    <div className="space-y-6">
      {/* Role Creation Section */}
      <div>
        <h2 className="text-xl font-bold text-foreground">Role Management</h2>

        {isAdmin ? (
          <>
            <div className="grid grid-cols-2 gap-4 mb-4">
              <div>
                <label className="block text-sm font-medium mb-2">New Role Name *</label>
                <Input
                  id="newRoleName"
                  placeholder="Enter role name"
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  disabled={loading}
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-2">Description</label>
                <Input
                  id="newRoleDescription"
                  placeholder="Optional description"
                  value={newRoleDescription}
                  onChange={(e) => setNewRoleDescription(e.target.value)}
                  disabled={loading}
                />
              </div>
            </div>
            <Button
              onClick={handleCreateRole}
              disabled={loading}
              variant="primary"
            >
              {loading ? 'Creating...' : 'Create Role'}
            </Button>
          </>
        ) : (
          <p className="text-muted-foreground text-sm">Admin access required to manage roles</p>
        )}
      </div>

      {/* Existing Roles Table */}
      <div>
        <h3 className="text-font-semibold mb-4">Existing Roles {companyId ? `(Company: ${companyId})` : ''}</h3>

        {loading ? (
          <p className="text-muted-foreground">Loading roles...</p>
        ) : roles.length === 0 ? (
          <p className="text-muted-foreground">No roles found</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Role Name</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {roles.map((role) => (
                <TableRow key={role.id}>
                  <TableCell>{role.name}</TableCell>
                  <TableCell>{role.description || '-'}</TableCell>
                  <TableCell>
                    {role.is_builtin ? 'Built-in' : 'Custom'}
                  </TableCell>
                  <TableCell>
                    {isAdmin ? (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => handleEditRole(role)}
                        >
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => handleDeleteRole(role)}
                        >
                          Delete
                        </Button>
                      </>
                    ) : (
                      <span className="text-xs text-muted-foreground">Admin only</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {/* Add new role after table */}
        {isAdmin && (
          <div className="mt-4 pt-4 border-t">
            <h4 className="text-sm font-medium mb-2">Add New Role</h4>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setEditingRole(null)}
            >
              Create New Role
            </Button>
          </div>
        )}
      </div>

      {/* Assign Role to User Section */}
      {isAdmin ? (
        <div className="mt-6">
          <h3 className="text-font-semibold mb-4">Assign Role to User</h3>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-2">Select User</label>
              <select
                value={assignUserId}
                onChange={(e) => setAssignUserId(e.target.value)}
                disabled={loading}
                className="w-full rounded border p-2"
              >
                <option value="">-- Select user --</option>
                {users.map((user) => (
                  <option key={user.id} value={user.id}>
                    {user.full_name || user.email || user.id.substring(0, 8)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">Select Role</label>
              <select
                value={assignRoleId}
                onChange={(e) => setAssignRoleId(e.target.value)}
                disabled={loading}
                className="w-full rounded border p-2"
              >
                <option value="">-- Select role --</option>
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name} {role.is_builtin ? '(builtin)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <Button
            onClick={handleAssignRole}
            disabled={loading || !assignUserId || !assignRoleId}
            variant="primary"
          >
            {loading ? 'Assigning...' : 'Assign Role'}
          </Button>

          {assignUserId && assignRoleId && (
            <p className="text-xs text-muted-foreground mt-2">
              Assigning {roles.find(r => r.id === assignRoleId)?.name} to {users.find(u => u.id === assignUserId)?.full_name || 'user'}
            </p>
          )}
        </div>
      ) : (
        <p className="text-muted-foreground text-sm">Admin access required to assign roles</p>
      )}
    </div>
  );
}

export default RoleManagement;
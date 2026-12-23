import { useAuth } from '@/contexts/AuthContext';
import useUserManagement from '@/hooks/useUserManagement';
import { AppRole, ROLE_LABELS } from '@/utils/permissions';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

const ROLES = Object.keys(ROLE_LABELS) as AppRole[];

export default function RoleManagement() {
  const { profile } = useAuth();
  const { users, loading, error, updateUser } = useUserManagement();

  const emptyMessage = error ?? (loading ? 'Loading users...' : 'No users found');

  return (
    <>
      <p className="mb-4 text-sm text-muted-foreground">
        Change a user's role using the dropdown. You cannot change your own role here.
      </p>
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
              <TableCell colSpan={3} className="text-center text-muted-foreground">
                {emptyMessage}
              </TableCell>
            </TableRow>
          )}
          {users.map((user) => (
            <TableRow key={user.id}>
              <TableCell>{user.full_name || '-'}</TableCell>
              <TableCell>{user.email}</TableCell>
              <TableCell>
                <Select
                  value={user.role}
                  onValueChange={(role) => updateUser(user.id, { role: role as AppRole })}
                  disabled={loading || user.id === profile?.id}
                >
                  <SelectTrigger aria-label={`Role for ${user.email}`}>
                    <SelectValue placeholder="Select role" />
                  </SelectTrigger>
                  <SelectContent>
                    {ROLES.map((role) => (
                      <SelectItem key={role} value={role}>{ROLE_LABELS[role]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

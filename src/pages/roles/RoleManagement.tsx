import { Check, Minus } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import useUserManagement from '@/hooks/useUserManagement';
import { AppRole, CAPABILITIES, Capability, ROLE_LABELS, hasRole } from '@/utils/permissions';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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

const CAPABILITY_LABELS: Record<Capability, string> = {
  dashboard: 'Dashboard',
  sales: 'Sales',
  quotations: 'Quotations',
  invoices: 'Invoices',
  payments: 'Payments',
  creditNotes: 'Credit Notes',
  proforma: 'Proforma Invoices',
  customers: 'Customers',
  inventory: 'Inventory',
  deliveryNotes: 'Delivery Notes',
  lpos: 'Purchase Orders',
  reports: 'Reports',
  expenses: 'Manage Expenses',
  expensesRead: 'View Expenses',
  accountingPeriods: 'Accounting Periods',
  settingsCompany: 'Company Settings',
  userManagement: 'User Management',
  roleManagement: 'Roles Management',
  loyaltySettings: 'Loyalty Settings',
};

export default function RoleManagement() {
  const { profile } = useAuth();
  const { users, loading, updateUser } = useUserManagement();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold text-foreground">Roles Management</h1>
        <p className="text-muted-foreground">Assign roles to users and review what each role can access</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>User Roles</CardTitle>
        </CardHeader>
        <CardContent>
          {users.length === 0 ? (
            <p className="text-muted-foreground">{loading ? 'Loading users...' : 'No users found'}</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead className="w-56">Role</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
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
          )}
          <p className="mt-3 text-xs text-muted-foreground">You cannot change your own role.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Role Permissions</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Area</TableHead>
                {ROLES.map((role) => (
                  <TableHead key={role} className="text-center">{ROLE_LABELS[role]}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {(Object.keys(CAPABILITIES) as Capability[]).map((capability) => (
                <TableRow key={capability}>
                  <TableCell className="font-medium">{CAPABILITY_LABELS[capability]}</TableCell>
                  {ROLES.map((role) => (
                    <TableCell key={role}>
                      {hasRole(role, CAPABILITIES[capability]) ? (
                        <Check className="mx-auto h-4 w-4 text-success" aria-label="Allowed" />
                      ) : (
                        <Minus className="mx-auto h-4 w-4 text-muted-foreground" aria-label="Not allowed" />
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

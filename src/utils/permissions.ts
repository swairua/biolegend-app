export type AppRole = 'admin' | 'accountant' | 'stock_manager' | 'user';

export const ROLE_LABELS: Record<AppRole, string> = {
  admin: 'Admin',
  accountant: 'Accountant',
  stock_manager: 'Stock Manager',
  user: 'User',
};

const ALL: AppRole[] = ['admin', 'accountant', 'stock_manager', 'user'];

export const CAPABILITIES = {
  dashboard: ALL,
  sales: ['admin', 'accountant', 'user'] as AppRole[],
  quotations: ['admin', 'accountant', 'user'] as AppRole[],
  invoices: ['admin', 'accountant'] as AppRole[],
  payments: ['admin', 'accountant'] as AppRole[],
  creditNotes: ['admin', 'accountant'] as AppRole[],
  proforma: ['admin', 'accountant', 'user'] as AppRole[],
  customers: ['admin', 'accountant', 'user', 'stock_manager'] as AppRole[],
  customersManage: ['admin', 'accountant', 'user'] as AppRole[],
  inventory: ['admin', 'accountant', 'stock_manager'] as AppRole[],
  deliveryNotes: ['admin', 'accountant', 'stock_manager'] as AppRole[],
  lpos: ['admin', 'accountant', 'stock_manager'] as AppRole[],
  reports: ['admin', 'accountant', 'stock_manager'] as AppRole[],
  expenses: ['admin', 'accountant'] as AppRole[],
  expensesRead: ['admin', 'accountant', 'stock_manager'] as AppRole[],
  accountingPeriods: ['admin', 'accountant'] as AppRole[],
  settingsCompany: ['admin'] as AppRole[],
  userManagement: ['admin'] as AppRole[],
  roleManagement: ['admin'] as AppRole[],
  loyaltySettings: ['admin'] as AppRole[],
} as const;

export type Capability = keyof typeof CAPABILITIES;

export const CONFIGURABLE_CAPABILITIES: Capability[] = [
  'dashboard',
  'quotations',
  'invoices',
  'payments',
  'creditNotes',
  'proforma',
  'customers',
  'customersManage',
  'inventory',
  'deliveryNotes',
  'lpos',
  'reports',
  'expensesRead',
  'expenses',
  'accountingPeriods',
];

export const CAPABILITY_LABELS: Record<Capability, string> = {
  dashboard: 'Dashboard',
  sales: 'Sales',
  quotations: 'Quotations',
  invoices: 'Invoices',
  payments: 'Payments and receipts',
  creditNotes: 'Credit notes',
  proforma: 'Pro forma invoices',
  customers: 'View customers',
  customersManage: 'Manage customers',
  inventory: 'Inventory',
  deliveryNotes: 'Delivery notes',
  lpos: 'Purchase orders',
  reports: 'Reports',
  expenses: 'Manage expenses',
  expensesRead: 'View expenses',
  accountingPeriods: 'Accounting periods',
  settingsCompany: 'Company settings',
  userManagement: 'User management',
  roleManagement: 'Role management',
  loyaltySettings: 'Loyalty settings',
};

export function hasRole(role: string | undefined | null, allowed: readonly string[]): boolean {
  if (!role) return false;
  return allowed.includes(role);
}

export function can(
  role: string | undefined | null,
  capability: Capability,
  grants: readonly Capability[] | null,
): boolean {
  if (role === 'admin') return true;
  if (!role || !grants) return false;
  if (grants.includes(capability)) return true;
  return (capability === 'customers' && grants.includes('customersManage'))
    || (capability === 'expensesRead' && grants.includes('expenses'));
}

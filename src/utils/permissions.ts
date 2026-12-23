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

export function hasRole(role: string | undefined | null, allowed: readonly string[]): boolean {
  if (!role) return false;
  return allowed.includes(role);
}

export function can(role: string | undefined | null, capability: Capability): boolean {
  return hasRole(role, CAPABILITIES[capability]);
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

const sb = supabase as any;

export type AccountingPeriodStatus = 'open' | 'closed' | 'locked';
export type ExpenseStatus = 'draft' | 'posted' | 'void';

export interface AccountingPeriod {
  id: string;
  company_id: string;
  name: string;
  start_date: string;
  end_date: string;
  status: AccountingPeriodStatus;
  notes?: string | null;
  created_at?: string;
}

export interface ExpenseCategory {
  id: string;
  company_id: string;
  name: string;
  code?: string | null;
  description?: string | null;
  is_active: boolean;
  is_system?: boolean;
}

export interface Expense {
  id: string;
  company_id: string;
  category_id: string;
  period_id: string;
  expense_number: string;
  expense_date: string;
  payee?: string | null;
  description?: string | null;
  amount: number;
  tax_amount: number;
  total_amount: number;
  currency_code?: string | null;
  exchange_rate?: number | null;
  base_amount?: number | null;
  payment_method?: string | null;
  payment_reference?: string | null;
  source_type?: string | null;
  source_id?: string | null;
  delivery_note_id?: string | null;
  status: ExpenseStatus;
  notes?: string | null;
  created_at?: string;
  expense_categories?: { name: string } | null;
  accounting_periods?: { name: string; start_date: string; end_date: string; status: AccountingPeriodStatus } | null;
}

export interface ExpenseInput {
  company_id: string;
  category_id: string;
  period_id: string;
  expense_date: string;
  payee?: string;
  description?: string;
  amount: number;
  tax_amount?: number;
  total_amount: number;
  currency_code?: string;
  exchange_rate?: number;
  base_amount?: number;
  payment_method?: string;
  payment_reference?: string;
  source_type?: string;
  source_id?: string;
  status?: ExpenseStatus;
  notes?: string;
  created_by?: string;
}

const normalizeError = (err: any): Error => {
  if (!err) return new Error('Unknown error');
  if (err instanceof Error) return err;
  if (typeof err === 'string') return new Error(err);
  if (err.message) return new Error(err.message);
  try { return new Error(JSON.stringify(err)); } catch { return new Error(String(err)); }
};

export function useAccountingPeriods(companyId?: string) {
  return useQuery({
    queryKey: ['accounting_periods', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await sb
        .from('accounting_periods')
        .select('*')
        .eq('company_id', companyId)
        .order('start_date', { ascending: false });
      if (error) throw normalizeError(error);
      return (data || []) as AccountingPeriod[];
    },
  });
}

export function useCreateAccountingPeriod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Omit<AccountingPeriod, 'id' | 'created_at'>) => {
      const { data, error } = await sb.from('accounting_periods').insert([input]).select().single();
      if (error) throw normalizeError(error);
      return data as AccountingPeriod;
    },
    onSuccess: (data) => qc.invalidateQueries({ queryKey: ['accounting_periods', data.company_id] }),
  });
}

export function useUpdateAccountingPeriod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...updates }: Partial<AccountingPeriod> & { id: string; company_id: string }) => {
      const { data, error } = await sb.from('accounting_periods').update(updates).eq('id', id).select().single();
      if (error) throw normalizeError(error);
      return data as AccountingPeriod;
    },
    onSuccess: (data) => qc.invalidateQueries({ queryKey: ['accounting_periods', data.company_id] }),
  });
}

export function useExpenseCategories(companyId?: string) {
  return useQuery({
    queryKey: ['expense_categories', companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await sb
        .from('expense_categories')
        .select('*')
        .eq('company_id', companyId)
        .order('name');
      if (error) throw normalizeError(error);
      return (data || []) as ExpenseCategory[];
    },
  });
}

export function useCreateExpenseCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { company_id: string; name: string; description?: string }) => {
      const { data, error } = await sb.from('expense_categories').insert([{ ...input, is_active: true, is_system: false }]).select().single();
      if (error) throw normalizeError(error);
      return data as ExpenseCategory;
    },
    onSuccess: (data) => qc.invalidateQueries({ queryKey: ['expense_categories', data.company_id] }),
  });
}

export function useExpenses(companyId?: string, periodId?: string) {
  return useQuery({
    queryKey: ['expenses', companyId, periodId || 'all'],
    enabled: !!companyId,
    queryFn: async () => {
      let q = sb
        .from('expenses')
        .select('*, expense_categories(name), accounting_periods(name, start_date, end_date, status)')
        .eq('company_id', companyId)
        .order('expense_date', { ascending: false })
        .order('created_at', { ascending: false });
      if (periodId && periodId !== 'all') q = q.eq('period_id', periodId);
      const { data, error } = await q;
      if (error) throw normalizeError(error);
      return (data || []) as Expense[];
    },
  });
}

export function useExpensesByDateRange(companyId?: string, startDate?: string, endDate?: string, enabled = true) {
  return useQuery({
    queryKey: ['expenses_by_date', companyId, startDate || 'none', endDate || 'none'],
    enabled: !!companyId && enabled,
    queryFn: async () => {
      let q = sb
        .from('expenses')
        .select('*, expense_categories(name), accounting_periods(name, start_date, end_date, status)')
        .eq('company_id', companyId)
        .order('expense_date', { ascending: false })
        .order('created_at', { ascending: false });
      if (startDate) q = q.gte('expense_date', startDate);
      if (endDate) q = q.lte('expense_date', endDate);
      const { data, error } = await q;
      if (error) throw normalizeError(error);
      return (data || []) as Expense[];
    },
  });
}

export function useCreateExpense() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: ExpenseInput) => {
      const { data: num, error: numErr } = await sb.rpc('generate_expense_number', { company_uuid: input.company_id });
      if (numErr) throw normalizeError(numErr);

      const payload = {
        ...input,
        expense_number: num,
        tax_amount: input.tax_amount ?? 0,
        currency_code: input.currency_code || 'KES',
        exchange_rate: input.exchange_rate ?? 1,
        base_amount: input.base_amount ?? Number((input.total_amount * (input.exchange_rate ?? 1)).toFixed(2)),
        status: input.status || 'posted',
      };

      const { data, error } = await sb.from('expenses').insert([payload]).select().single();
      if (error) throw normalizeError(error);
      return data as Expense;
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['expenses', data.company_id] });
    },
  });
}

export function useUpdateExpense() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, company_id, ...updates }: Partial<ExpenseInput> & { id: string; company_id: string }) => {
      const { data, error } = await sb.from('expenses').update(updates).eq('id', id).select().single();
      if (error) throw normalizeError(error);
      return data as Expense;
    },
    onSuccess: (data) => qc.invalidateQueries({ queryKey: ['expenses', data.company_id] }),
  });
}

export function useVoidExpense() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, company_id }: { id: string; company_id: string }) => {
      const { data, error } = await sb.from('expenses').update({ status: 'void' }).eq('id', id).select().single();
      if (error) throw normalizeError(error);
      return data as Expense;
    },
    onSuccess: (data) => qc.invalidateQueries({ queryKey: ['expenses', data.company_id] }),
  });
}

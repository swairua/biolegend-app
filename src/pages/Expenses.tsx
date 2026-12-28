import { useMemo, useState } from 'react';
import { Plus, Receipt, Ban, FileText, FileSpreadsheet, Edit } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentCompany } from '@/contexts/CompanyContext';
import { useAccountingPeriods, useCreateExpense, useCreateExpenseCategory, useExpenseCategories, useExpenses, useUpdateExpense, useVoidExpense } from '@/hooks/useExpenses';
import type { ExpenseCategory } from '@/hooks/useExpenses';
import { usePermissions } from '@/hooks/usePermissions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { generateExpensePdf } from '@/utils/expensePdfGenerator';
import { generateExpenseExcel } from '@/utils/expenseExcelGenerator';

const PAYMENT_METHODS = ['Cash', 'Bank Transfer', 'M-Pesa', 'Cheque', 'Card', 'Other'];

export default function Expenses() {
  const { profile, isAdmin } = useAuth();
  const { can } = usePermissions();
  const canManageExpenses = can('expenses');
  const canAddCategory = isAdmin || profile?.role === 'accountant';
  const { currentCompany } = useCurrentCompany();
  const companyId = currentCompany?.id;
  const { data: periods = [] } = useAccountingPeriods(companyId);
  const { data: categories = [] } = useExpenseCategories(companyId);
  const [localCategories, setLocalCategories] = useState<ExpenseCategory[]>([]);
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [periodFilter, setPeriodFilter] = useState('all');
  const { data: expenses = [], isLoading, error } = useExpenses(companyId, periodFilter);
  const createExpense = useCreateExpense();
  const updateExpense = useUpdateExpense();
  const createCategory = useCreateExpenseCategory();
  const voidExpense = useVoidExpense();
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const allCategories = useMemo(() => {
    const byId = new Map<string, ExpenseCategory>();
    for (const c of [...categories, ...localCategories]) byId.set(c.id, c);
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [categories, localCategories]);
  const openPeriods = useMemo(() => periods.filter(p => p.status === 'open'), [periods]);
  const [form, setForm] = useState({
    period_id: '',
    category_id: '',
    expense_date: new Date().toISOString().slice(0, 10),
    payee: '',
    description: '',
    amount: '',
    tax_amount: '0',
    payment_method: 'Cash',
    payment_reference: '',
    notes: '',
  });

  const amount = Number(form.amount || 0);
  const tax = Number(form.tax_amount || 0);
  const total = amount + tax;

  const reset = () => {
    setForm({
      period_id: openPeriods[0]?.id || '',
      category_id: allCategories.find(c => c.is_active)?.id || '',
      expense_date: new Date().toISOString().slice(0, 10),
      payee: '', description: '', amount: '', tax_amount: '0', payment_method: 'Cash', payment_reference: '', notes: '',
    });
    setAddingCategory(false);
    setNewCategoryName('');
    setEditingId(null);
  };

  const handleCreateCategory = async () => {
    const name = newCategoryName.trim();
    if (!companyId) return toast.error('No active company');
    if (!name) return toast.error('Enter a category name');
    try {
      const created = await createCategory.mutateAsync({ company_id: companyId, name });
      setLocalCategories(prev => [...prev, created]);
      setForm(f => ({ ...f, category_id: created.id }));
      setAddingCategory(false);
      setNewCategoryName('');
      toast.success(`Category "${created.name}" added`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to add category');
    }
  };

  const onSubmit = async () => {
    if (!companyId || !profile?.id) return toast.error('No active company/user');
    if (!form.period_id || !form.category_id || !form.expense_date || !form.description || !(amount > 0)) {
      return toast.error('Fill period, category, date, description and amount');
    }
    try {
      if (editingId) {
        await updateExpense.mutateAsync({
          id: editingId,
          company_id: companyId,
          category_id: form.category_id,
          period_id: form.period_id,
          expense_date: form.expense_date,
          payee: form.payee || undefined,
          description: form.description,
          amount,
          tax_amount: tax,
          total_amount: total,
          base_amount: total,
          payment_method: form.payment_method,
          payment_reference: form.payment_reference || undefined,
          notes: form.notes || undefined,
        } as any);
        toast.success('Expense updated');
      } else {
        await createExpense.mutateAsync({
          company_id: companyId,
          category_id: form.category_id,
          period_id: form.period_id,
          expense_date: form.expense_date,
          payee: form.payee || undefined,
          description: form.description,
          amount,
          tax_amount: tax,
          total_amount: total,
          base_amount: total,
          currency_code: currentCompany?.currency || 'KES',
          exchange_rate: 1,
          payment_method: form.payment_method,
          payment_reference: form.payment_reference || undefined,
          status: 'posted',
          notes: form.notes || undefined,
          created_by: profile.id,
        });
        toast.success('Expense recorded');
      }
      setOpen(false);
      reset();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : `Failed to ${editingId ? 'update' : 'record'} expense`);
    }
  };

  const onVoid = async (id: string) => {
    if (!companyId) return;
    if (!confirm('Void this expense? It will remain visible but excluded from totals.')) return;
    try {
      await voidExpense.mutateAsync({ id, company_id: companyId });
      toast.success('Expense voided');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to void expense');
    }
  };

  const onEdit = (e: any) => {
    setEditingId(e.id);
    setForm({
      period_id: e.period_id || '',
      category_id: e.category_id || '',
      expense_date: (e.expense_date || '').slice(0, 10),
      payee: e.payee || '',
      description: e.description || '',
      amount: String(e.amount ?? ''),
      tax_amount: String(e.tax_amount ?? 0),
      payment_method: e.payment_method || 'Cash',
      payment_reference: e.payment_reference || '',
      notes: e.notes || '',
    });
    setOpen(true);
  };

  const totals = useMemo(() => {
    const posted = expenses.filter(e => e.status === 'posted');
    return {
      count: posted.length,
      total: posted.reduce((s, e) => s + Number(e.total_amount || 0), 0),
    };
  }, [expenses]);

  const fmt = (n: number) => new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES' }).format(n);

  // Download state
  const [isDownloading, setIsDownloading] = useState<'pdf' | 'excel' | null>(null);

  const handlePdfDownload = async () => {
    if (!companyId || !currentCompany) return toast.error('No company selected');
    setIsDownloading('pdf');
    try {
      const expenseData = expenses.map(e => ({
        expense_number: e.expense_number,
        expense_date: e.expense_date,
        category: e.expense_categories?.name || '-',
        payee: e.payee || '',
        description: e.description || '-',
        amount: Number(e.amount || 0),
        tax_amount: Number(e.tax_amount || 0),
        total_amount: Number(e.total_amount || 0),
        payment_method: e.payment_method || '-',
        payment_reference: e.payment_reference || '',
        status: e.status || '',
      }));

      const doc = generateExpensePdf({
        company: {
          name: currentCompany.name || '',
          address: currentCompany.address || '',
          city: currentCompany.city || '',
          country: currentCompany.country || '',
          phone: currentCompany.phone || '',
          email: currentCompany.email || '',
          tax_number: (currentCompany as any).tax_number || '',
        },
        expenses: expenseData,
        total_expenses: totals.total,
      });
      const pdfBlob = doc.output('blob');
      const url = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `expenses_${new Date().toISOString().split('T')[0]}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success('PDF downloaded successfully');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to generate PDF');
    } finally {
      setIsDownloading(null);
    }
  };

  const handleExcelDownload = async () => {
    if (!companyId || !currentCompany) return toast.error('No company selected');
    setIsDownloading('excel');
    try {
      const expenseData = expenses.map(e => ({
        expense_number: e.expense_number,
        expense_date: e.expense_date,
        category: e.expense_categories?.name || '-',
        payee: e.payee || '',
        description: e.description || '-',
        amount: Number(e.amount || 0),
        tax_amount: Number(e.tax_amount || 0),
        total_amount: Number(e.total_amount || 0),
        payment_method: e.payment_method || '-',
        payment_reference: e.payment_reference || '',
        status: e.status || '',
      }));

      generateExpenseExcel({
        expenses: expenseData,
        total_expenses: totals.total,
      }, `expenses_${new Date().toISOString().split('T')[0]}.xls`);
      toast.success('Excel downloaded successfully');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to generate Excel');
    } finally {
      setIsDownloading(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-bold">Expenses</h1>
          <p className="text-muted-foreground">Record and track business expenses by accounting period.</p>
        </div>
        {canManageExpenses && (
          <div className="flex items-center gap-2 flex-wrap">
            {expenses.length > 0 && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handlePdfDownload}
                  disabled={isDownloading === 'pdf'}
                >
                  <FileText className="h-4 w-4 mr-1" /> {isDownloading === 'pdf' ? 'Generating...' : 'PDF'}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleExcelDownload}
                  disabled={isDownloading === 'excel'}
                >
                  <FileSpreadsheet className="h-4 w-4 mr-1" /> {isDownloading === 'excel' ? 'Generating...' : 'Excel'}
                </Button>
              </>
            )}
            <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) reset(); }}>
              <DialogTrigger asChild>
                <Button onClick={() => { reset(); setOpen(true); }}><Plus className="h-4 w-4 mr-2" />Record expense</Button>
              </DialogTrigger>
            <DialogContent className="w-[95vw] max-w-2xl max-h-[90vh] overflow-y-auto">
              <DialogHeader><DialogTitle>{editingId ? 'Edit expense' : 'Record expense'}</DialogTitle></DialogHeader>
              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                  <Label>Accounting period *</Label>
                  <Select value={form.period_id} onValueChange={(v) => setForm(f => ({ ...f, period_id: v }))}>
                    <SelectTrigger><SelectValue placeholder="Select open period" /></SelectTrigger>
                    <SelectContent>
                      {openPeriods.map(p => <SelectItem key={p.id} value={p.id}>{p.name} ({p.start_date} to {p.end_date})</SelectItem>)}
                    </SelectContent>
                  </Select>
                  {openPeriods.length === 0 && <p className="text-xs text-destructive">No open period. Create one in Settings &gt; Accounting Periods.</p>}
                </div>
                <div className="space-y-2">
                  <Label>Category *</Label>
                  <Select
                    value={form.category_id}
                    onValueChange={(v) => {
                      if (v === '__new__') {
                        setAddingCategory(true);
                        setNewCategoryName('');
                        return;
                      }
                      setForm(f => ({ ...f, category_id: v }));
                    }}
                  >
                    <SelectTrigger><SelectValue placeholder="Select category" /></SelectTrigger>
                    <SelectContent>
                      {allCategories.filter(c => c.is_active).map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                      {canAddCategory && (
                        <>
                          <SelectSeparator />
                          <SelectItem value="__new__" className="text-primary font-medium">
                            <span className="flex items-center gap-2"><Plus className="h-4 w-4" />Add new category</span>
                          </SelectItem>
                        </>
                      )}
                    </SelectContent>
                  </Select>
                  {addingCategory && (
                    <div className="rounded-md border bg-muted/30 p-3 space-y-2">
                      <Label htmlFor="new-expense-category">New category name</Label>
                      <div className="flex gap-2">
                        <Input id="new-expense-category" value={newCategoryName} onChange={(e) => setNewCategoryName(e.target.value)} placeholder="Category name" />
                        <Button type="button" variant="outline" size="sm" onClick={handleCreateCategory}>Create</Button>
                        <Button type="button" variant="ghost" size="sm" onClick={() => { setAddingCategory(false); setNewCategoryName(''); }}>Cancel</Button>
                      </div>
                    </div>
                  )}
                </div>
                <div className="space-y-2">
                  <Label>Date *</Label>
                  <Input type="date" value={form.expense_date} onChange={(e) => setForm(f => ({ ...f, expense_date: e.target.value }))} />
                </div>
                <div className="space-y-2">
                  <Label>Payee</Label>
                  <Input value={form.payee} onChange={(e) => setForm(f => ({ ...f, payee: e.target.value }))} placeholder="Payee / vendor" />
                </div>
                <div className="space-y-2 md:col-span-2">
                  <Label>Description *</Label>
                  <Input value={form.description} onChange={(e) => setForm(f => ({ ...f, description: e.target.value }))} placeholder="Expense description" />
                </div>
                <div className="space-y-2">
                  <Label>Amount (KES) *</Label>
                  <Input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm(f => ({ ...f, amount: e.target.value }))} />
                </div>
                <div className="space-y-2">
                  <Label>Tax Amount</Label>
                  <Input type="number" min="0" step="0.01" value={form.tax_amount} onChange={(e) => setForm(f => ({ ...f, tax_amount: e.target.value }))} />
                </div>
                <div className="space-y-2">
                  <Label>Payment Method</Label>
                  <Select value={form.payment_method} onValueChange={(v) => setForm(f => ({ ...f, payment_method: v }))}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="Cash">Cash</SelectItem>
                      <SelectItem value="M-Pesa">M-Pesa</SelectItem>
                      <SelectItem value="Bank Transfer">Bank Transfer</SelectItem>
                      <SelectItem value="Cheque">Cheque</SelectItem>
                      <SelectItem value="Card">Card</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Payment Reference</Label>
                  <Input value={form.payment_reference} onChange={(e) => setForm(f => ({ ...f, payment_reference: e.target.value }))} placeholder="Reference" />
                </div>
                <div className="space-y-2 md:col-span-2">
                  <Label>Notes</Label>
                  <Textarea value={form.notes} onChange={(e) => setForm(f => ({ ...f, notes: e.target.value }))} rows={2} />
                </div>
                <div className="md:col-span-2 flex items-center justify-between gap-3 pt-2 border-t">
                  <div className="text-sm text-muted-foreground">Total: <span className="font-semibold text-foreground">{fmt(total)}</span></div>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" onClick={() => { setOpen(false); reset(); }}>Cancel</Button>
                    <Button type="button" onClick={onSubmit} disabled={createExpense.isPending || updateExpense.isPending}>
                      {(createExpense.isPending || updateExpense.isPending) ? 'Saving...' : (editingId ? 'Update expense' : 'Record expense')}
                    </Button>
                  </div>
                </div>
              </div>
            </DialogContent>
          </Dialog>
          </div>
        )}
      </div>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Receipt className="h-5 w-5" />Expense records</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? <p className="text-sm text-muted-foreground">Loading expenses...</p>
            : error ? <p className="text-sm text-destructive">Failed to load expenses: {(error as Error).message}</p>
            : expenses.length === 0 ? <p className="text-sm text-muted-foreground">No expenses recorded yet.</p>
            : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>No.</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Description</TableHead>
                      <TableHead>Payee</TableHead>
                      <TableHead>Period</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {expenses.map(e => (
                      <TableRow key={e.id} className={e.status === 'void' ? 'opacity-60' : ''}>
                        <TableCell>{e.expense_date}</TableCell>
                        <TableCell className="font-medium">{e.expense_number}</TableCell>
                        <TableCell>{e.expense_categories?.name || '-'}</TableCell>
                        <TableCell>{e.description || '-'}</TableCell>
                        <TableCell>{e.payee || '-'}</TableCell>
                        <TableCell>{e.accounting_periods?.name || '-'}</TableCell>
                        <TableCell className="text-right">{fmt(Number(e.total_amount || 0))}</TableCell>
                        <TableCell>
                          <Badge variant={e.status === 'posted' ? 'default' : e.status === 'void' ? 'destructive' : 'secondary'}>{e.status}</Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          {canManageExpenses && e.status !== 'void' && (
                            <div className="flex items-center justify-end gap-1">
                              <Button variant="ghost" size="sm" onClick={() => onEdit(e)} title="Edit expense">
                                <Edit className="h-4 w-4" />
                              </Button>
                              {e.status === 'posted' && (
                                <Button variant="ghost" size="sm" onClick={() => onVoid(e.id)} disabled={voidExpense.isPending} title="Void expense">
                                  <Ban className="h-4 w-4" />
                                </Button>
                              )}
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

    </div>
  );
}
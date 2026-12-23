import { useState } from 'react';
import { CalendarRange, Plus, Lock, Unlock } from 'lucide-react';
import { toast } from 'sonner';
import { useAuth } from '@/contexts/AuthContext';
import { useCurrentCompany } from '@/contexts/CompanyContext';
import { useAccountingPeriods, useCreateAccountingPeriod, useCreateExpenseCategory, useExpenseCategories, useUpdateAccountingPeriod } from '@/hooks/useExpenses';
import { usePermissions } from '@/hooks/usePermissions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

export default function AccountingPeriods() {
  const { profile } = useAuth();
  const { can } = usePermissions();
  const canManagePeriods = can('accountingPeriods');
  const { currentCompany } = useCurrentCompany();
  const companyId = currentCompany?.id;
  const { data: periods = [], isLoading } = useAccountingPeriods(companyId);
  const { data: categories = [] } = useExpenseCategories(companyId);
  const createPeriod = useCreateAccountingPeriod();
  const updatePeriod = useUpdateAccountingPeriod();
  const createCategory = useCreateExpenseCategory();

  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [newCategory, setNewCategory] = useState('');

  const submit = async () => {
    if (!companyId || !profile?.id) return toast.error('No active company/user');
    if (!name || !startDate || !endDate) return toast.error('Name, start date and end date are required');
    try {
      await createPeriod.mutateAsync({ company_id: companyId, name, start_date: startDate, end_date: endDate, status: 'open', created_by: profile.id } as any);
      toast.success('Accounting period created');
      setName(''); setStartDate(''); setEndDate('');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to create period');
    }
  };

  const setStatus = async (id: string, status: 'open' | 'closed' | 'locked') => {
    if (!companyId) return;
    try {
      await updatePeriod.mutateAsync({ id, company_id: companyId, status } as any);
      toast.success(`Period ${status}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to update period');
    }
  };

  const addCategory = async () => {
    if (!companyId || !newCategory.trim()) return;
    try {
      await createCategory.mutateAsync({ company_id: companyId, name: newCategory.trim() });
      setNewCategory('');
      toast.success('Category added');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to add category');
    }
  };

  if (!canManagePeriods) {
    return <Card><CardContent className="pt-6">You do not have permission to manage accounting periods.</CardContent></Card>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Accounting Periods</h1>
        <p className="text-muted-foreground">Define periods for expenses and financial statements. Expenses can only be posted to open periods.</p>
      </div>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><Plus className="h-5 w-5" />Create period</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-4 items-end">
          <div className="space-y-2"><Label>Period name</Label><Input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Jan 2026 / FY2026-Q1" /></div>
          <div className="space-y-2"><Label>Start date</Label><Input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} /></div>
          <div className="space-y-2"><Label>End date</Label><Input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} /></div>
          <Button onClick={submit} disabled={createPeriod.isPending}>{createPeriod.isPending ? 'Creating...' : 'Create period'}</Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><CalendarRange className="h-5 w-5" />Periods</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? <p className="text-sm text-muted-foreground">Loading...</p> : periods.length === 0 ? <p className="text-sm text-muted-foreground">No accounting periods yet. Create one to start recording expenses.</p> : (
            <Table>
              <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Start</TableHead><TableHead>End</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {periods.map(p => (
                  <TableRow key={p.id}>
                    <TableCell className="font-medium">{p.name}</TableCell>
                    <TableCell>{p.start_date}</TableCell>
                    <TableCell>{p.end_date}</TableCell>
                    <TableCell><Badge variant={p.status === 'open' ? 'default' : p.status === 'closed' ? 'secondary' : 'destructive'}>{p.status}</Badge></TableCell>
                    <TableCell className="text-right space-x-2">
                      {p.status !== 'open' && <Button size="sm" variant="outline" onClick={() => setStatus(p.id, 'open')}><Unlock className="h-4 w-4 mr-1" />Open</Button>}
                      {p.status === 'open' && <Button size="sm" variant="outline" onClick={() => setStatus(p.id, 'closed')}><Lock className="h-4 w-4 mr-1" />Close</Button>}
                      {p.status !== 'locked' && <Button size="sm" variant="ghost" onClick={() => setStatus(p.id, 'locked')}>Lock</Button>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Expense categories</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="flex gap-2 max-w-md">
            <Input value={newCategory} onChange={e => setNewCategory(e.target.value)} placeholder="New category name (e.g. Rent)" />
            <Button onClick={addCategory} disabled={createCategory.isPending}>Add</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {categories.map(c => <Badge key={c.id} variant={c.is_active ? 'secondary' : 'outline'}>{c.name}</Badge>)}
            {categories.length === 0 && <p className="text-sm text-muted-foreground">No categories yet (they are seeded by migration; you can also add custom ones).</p>}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useCurrentCompany } from '@/contexts/CompanyContext';
import { useAccountingPeriods, useExpenses } from '@/hooks/useExpenses';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Download, FileSpreadsheet } from 'lucide-react';
import { exportReportToExcel, exportReportToPDF } from '@/utils/reportExport';

export default function ProfitAndLoss() {
  const { currentCompany } = useCurrentCompany();
  const companyId = currentCompany?.id;
  const { data: periods = [] } = useAccountingPeriods(companyId);
  const [periodId, setPeriodId] = useState('all');
  const selectedPeriod = periodId === 'all' ? null : periods.find(p => p.id === periodId);
  const effectivePeriodId = periodId === 'all' ? undefined : periodId;
  const { data: expenses = [], isLoading } = useExpenses(companyId, effectivePeriodId);

  const { data: invoices = [] } = useQuery({
    queryKey: ['pl_invoices', companyId, selectedPeriod?.start_date || 'all', selectedPeriod?.end_date || 'all'],
    enabled: !!companyId,
    queryFn: async () => {
      let q = (supabase as any)
        .from('invoices')
        .select('id, invoice_date, total_amount, status')
        .eq('company_id', companyId)
        .in('status', ['sent', 'paid', 'partial', 'overdue']);
      if (selectedPeriod?.start_date) q = q.gte('invoice_date', selectedPeriod.start_date);
      if (selectedPeriod?.end_date) q = q.lte('invoice_date', selectedPeriod.end_date);
      const { data, error } = await q;
      if (error) throw error;
      return data || [];
    },
  });

  const postedExpenses = useMemo(() => expenses.filter(e => e.status === 'posted'), [expenses]);
  const revenue = useMemo(() => (invoices as any[]).reduce((s, inv) => s + Number(inv.total_amount || 0), 0), [invoices]);
  const totalExpenses = useMemo(() => postedExpenses.reduce((s, e) => s + Number(e.total_amount || 0), 0), [postedExpenses]);
  const net = revenue - totalExpenses;

  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of postedExpenses) {
      const name = e.expense_categories?.name || 'Uncategorized';
      map.set(name, (map.get(name) || 0) + Number(e.total_amount || 0));
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [postedExpenses]);

  const fmt = (n: number) => new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES' }).format(n);
  const periodLabel = selectedPeriod ? `${selectedPeriod.name} (${selectedPeriod.start_date} to ${selectedPeriod.end_date})` : 'All periods';
  const company = {
    name: currentCompany?.name || 'Biolegend Scientific Ltd',
    address: currentCompany?.address || undefined,
    city: currentCompany?.city || undefined,
    country: currentCompany?.country || undefined,
    phone: currentCompany?.phone || undefined,
    email: currentCompany?.email || undefined,
    tax_number: currentCompany?.tax_number || undefined,
    logo_url: (currentCompany as any)?.logo_url || '/logo.png',
  };
  const exportTables = [
    {
      title: 'Profit & Loss Summary',
      columns: [{ header: 'Metric', key: 'metric' }, { header: 'Amount (KES)', key: 'amount' }],
      rows: [
        { metric: 'Revenue (invoices in period)', amount: fmt(revenue) },
        { metric: 'Expenses (posted)', amount: fmt(totalExpenses) },
        { metric: 'Net profit / (loss)', amount: fmt(net) },
      ],
    },
    {
      title: 'Expenses by Category',
      columns: [{ header: 'Category', key: 'category' }, { header: 'Amount (KES)', key: 'amount' }],
      rows: byCategory.map(([name, amount]) => ({ category: name, amount: fmt(amount) })),
    },
  ];
  const handleExportPDF = () => exportReportToPDF({
    title: 'Profit & Loss Report',
    company,
    periodLabel,
    summary: [
      { label: 'Revenue (invoices)', value: fmt(revenue) },
      { label: 'Expenses (posted)', value: fmt(totalExpenses) },
      { label: 'Net profit / (loss)', value: fmt(net) },
      { label: 'Posted expense lines', value: String(postedExpenses.length) },
    ],
    tables: exportTables,
  });
  const handleExportExcel = () => exportReportToExcel(`profit-loss-${(selectedPeriod?.name || 'all-periods').replace(/[^a-z0-9]+/gi,'-').toLowerCase()}`, exportTables, { title: 'Profit & Loss Report', periodLabel, company });

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-bold">Profit & Loss</h1>
          <p className="text-muted-foreground">Period-based financial summary (revenue from invoices minus posted expenses).</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={handleExportPDF}><Download className="h-4 w-4 mr-2" />Export PDF</Button>
          <Button variant="outline" onClick={handleExportExcel}><FileSpreadsheet className="h-4 w-4 mr-2" />Export Excel</Button>
        </div>
      </div>

      <Card>
        <CardHeader><CardTitle>Accounting period</CardTitle></CardHeader>
        <CardContent className="max-w-sm">
          <Select value={periodId} onValueChange={setPeriodId}>
            <SelectTrigger><SelectValue placeholder="Select period" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All periods</SelectItem>
              {periods.map(p => <SelectItem key={p.id} value={p.id}>{p.name} ({p.start_date} to {p.end_date})</SelectItem>)}
            </SelectContent>
          </Select>
          {periods.length === 0 && <p className="text-sm text-muted-foreground mt-2">No accounting periods found. Create one in Settings &gt; Accounting Periods.</p>}
        </CardContent>
      </Card>

      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-3">
        <Card className="min-w-0"><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Revenue (invoices in period)</CardTitle></CardHeader><CardContent><div className="text-xl sm:text-2xl font-bold break-words leading-tight">{fmt(revenue)}</div></CardContent></Card>
        <Card className="min-w-0"><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Expenses (posted)</CardTitle></CardHeader><CardContent><div className="text-xl sm:text-2xl font-bold break-words leading-tight">{fmt(totalExpenses)}</div></CardContent></Card>
        <Card className="min-w-0"><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Net profit / (loss)</CardTitle></CardHeader><CardContent><div className={`text-xl sm:text-2xl font-bold break-words leading-tight ${net < 0 ? 'text-destructive' : ''}`}>{fmt(net)}</div></CardContent></Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Expenses by category</CardTitle></CardHeader>
        <CardContent>
          {isLoading ? <p className="text-sm text-muted-foreground">Loading expenses...</p> : byCategory.length === 0 ? <p className="text-sm text-muted-foreground">No posted expenses for the selected period.</p> : (
            <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow><TableHead>Category</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
              <TableBody>
                {byCategory.map(([name, amount]) => (
                  <TableRow key={name}><TableCell>{name}</TableCell><TableCell className="text-right">{fmt(amount)}</TableCell></TableRow>
                ))}
                <TableRow>
                  <TableCell className="font-semibold">Total expenses</TableCell>
                  <TableCell className="text-right font-semibold">{fmt(totalExpenses)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
            </div>
          )}
        </CardContent>
      </Card>

      <p className="text-xs text-muted-foreground">Note: Revenue is based on invoices (sent/paid/partial/overdue) dated within the selected period. Expenses include only <strong>posted</strong> records attached to the selected accounting period.</p>
    </div>
  );
}


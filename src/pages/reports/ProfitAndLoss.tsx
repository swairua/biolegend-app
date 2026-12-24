import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useCurrentCompany } from '@/contexts/CompanyContext';
import { useAccountingPeriods, useExpensesByDateRange } from '@/hooks/useExpenses';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Download, FileSpreadsheet } from 'lucide-react';
import { exportReportToExcel, exportReportToPDF } from '@/utils/reportExport';

type DateFilterMode = 'none' | 'month' | 'year' | 'custom';

export default function ProfitAndLoss() {
  const { currentCompany } = useCurrentCompany();
  const companyId = currentCompany?.id;
  const { data: periods = [] } = useAccountingPeriods(companyId);
  const [periodId, setPeriodId] = useState('all');
  const [dateFilterMode, setDateFilterMode] = useState<DateFilterMode>('none');
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [year, setYear] = useState(() => String(new Date().getFullYear()));
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');

  const range = useMemo(() => {
    if (dateFilterMode === 'month' && month) {
      const [y, m] = month.split('-').map(Number);
      const lastDay = new Date(y, m, 0).getDate();
      const start = `${month}-01`;
      const end = `${month}-${String(lastDay).padStart(2, '0')}`;
      const label = new Date(y, m - 1, 1).toLocaleString('en-KE', { month: 'long', year: 'numeric' });
      return { start, end, label: `Month: ${label}`, slug: month, overridesPeriod: true, invalid: false };
    }
    if (dateFilterMode === 'year' && year) {
      return { start: `${year}-01-01`, end: `${year}-12-31`, label: `Year: ${year}`, slug: year, overridesPeriod: true, invalid: false };
    }
    if (dateFilterMode === 'custom') {
      if (!customStart || !customEnd) {
        return { start: undefined, end: undefined, label: 'Custom range (incomplete)', slug: 'custom', overridesPeriod: true, invalid: true };
      }
      if (customStart > customEnd) {
        return { start: undefined, end: undefined, label: 'Custom range (start after end)', slug: 'custom', overridesPeriod: true, invalid: true };
      }
      return { start: customStart, end: customEnd, label: `Custom: ${customStart} to ${customEnd}`, slug: `${customStart}-to-${customEnd}`, overridesPeriod: true, invalid: false };
    }
    const selectedPeriod = periodId === 'all' ? null : periods.find(p => p.id === periodId);
    return {
      start: selectedPeriod?.start_date,
      end: selectedPeriod?.end_date,
      label: selectedPeriod ? `${selectedPeriod.name} (${selectedPeriod.start_date} to ${selectedPeriod.end_date})` : 'All periods',
      slug: (selectedPeriod?.name || 'all-periods').replace(/[^a-z0-9]+/gi, '-').toLowerCase(),
      overridesPeriod: false,
      invalid: false,
    };
  }, [dateFilterMode, month, year, customStart, customEnd, periodId, periods]);

  const { data: expenses = [], isLoading: expensesLoading } = useExpensesByDateRange(companyId, range.start, range.end, !range.invalid);

  const { data: invoices = [], isLoading: invoicesLoading } = useQuery({
    queryKey: ['pl_invoices', companyId, range.start || 'all', range.end || 'all'],
    enabled: !!companyId && !range.invalid,
    queryFn: async () => {
      let q = (supabase as any)
        .from('invoices')
        .select('id, invoice_date, total_amount, status')
        .eq('company_id', companyId)
        .in('status', ['sent', 'paid', 'partial', 'overdue']);
      if (range.start) q = q.gte('invoice_date', range.start);
      if (range.end) q = q.lte('invoice_date', range.end);
      const { data, error } = await q;
      if (error) throw error;
      return data || [];
    },
  });

  const isLoading = expensesLoading || invoicesLoading;
  const effectiveExpenses = range.invalid ? [] : expenses;
  const effectiveInvoices = range.invalid ? [] : (invoices as any[]);
  const postedExpenses = useMemo(() => effectiveExpenses.filter(e => e.status === 'posted'), [effectiveExpenses]);
  const revenue = useMemo(() => effectiveInvoices.reduce((s, inv) => s + Number(inv.total_amount || 0), 0), [effectiveInvoices]);
  const totalExpenses = useMemo(() => postedExpenses.reduce((s, e) => s + Number(e.total_amount || 0), 0), [postedExpenses]);
  const net = revenue - totalExpenses;

  const deliveryExpenses = useMemo(
    () => postedExpenses.filter(e => e.delivery_note_id || e.source_type === 'delivery_note'),
    [postedExpenses]
  );
  const deliveryCosts = useMemo(() => deliveryExpenses.reduce((s, e) => s + Number(e.total_amount || 0), 0), [deliveryExpenses]);

  const byCategory = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of postedExpenses) {
      const name = e.expense_categories?.name || 'Uncategorized';
      map.set(name, (map.get(name) || 0) + Number(e.total_amount || 0));
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [postedExpenses]);

  const fmt = (n: number) => new Intl.NumberFormat('en-KE', { style: 'currency', currency: 'KES' }).format(n);
  const periodLabel = range.label;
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
        { metric: 'of which: delivery note costs', amount: fmt(deliveryCosts) },
        { metric: 'Net profit / (loss)', amount: fmt(net) },
      ],
    },
    {
      title: 'Expenses by Category',
      columns: [{ header: 'Category', key: 'category' }, { header: 'Amount (KES)', key: 'amount' }],
      rows: byCategory.map(([name, amount]) => ({ category: name, amount: fmt(amount) })),
    },
    ...(deliveryExpenses.length > 0 ? [{
      title: 'Delivery Note Costs',
      columns: [
        { header: 'Expense No.', key: 'number' },
        { header: 'Date', key: 'date' },
        { header: 'Description', key: 'description' },
        { header: 'Amount (KES)', key: 'amount' },
      ],
      rows: deliveryExpenses.map(e => ({
        number: e.expense_number,
        date: e.expense_date,
        description: e.description || '',
        amount: fmt(Number(e.total_amount || 0)),
      })),
    }] : []),
  ];
  const handleExportPDF = () => exportReportToPDF({
    title: 'Profit & Loss Report',
    company,
    periodLabel,
    summary: [
      { label: 'Revenue (invoices)', value: fmt(revenue) },
      { label: 'Expenses (posted)', value: fmt(totalExpenses) },
      { label: 'of which: delivery note costs', value: fmt(deliveryCosts) },
      { label: 'Net profit / (loss)', value: fmt(net) },
      { label: 'Posted expense lines', value: String(postedExpenses.length) },
    ],
    tables: exportTables,
  });
  const handleExportExcel = () => exportReportToExcel(`profit-loss-${range.slug}`, exportTables, { title: 'Profit & Loss Report', periodLabel, company });

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-3xl font-bold">Profit &amp; Loss</h1>
          <p className="text-muted-foreground">Period-based financial summary (revenue from invoices minus posted expenses, including delivery-note costs).</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={handleExportPDF}><Download className="h-4 w-4 mr-2" />Export PDF</Button>
          <Button variant="outline" onClick={handleExportExcel}><FileSpreadsheet className="h-4 w-4 mr-2" />Export Excel</Button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Accounting period</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <Select value={periodId} onValueChange={setPeriodId}>
              <SelectTrigger><SelectValue placeholder="Select period" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All periods</SelectItem>
                {periods.map(p => <SelectItem key={p.id} value={p.id}>{p.name} ({p.start_date} to {p.end_date})</SelectItem>)}
              </SelectContent>
            </Select>
            {periods.length === 0 && <p className="text-sm text-muted-foreground">No accounting periods found. Create one in Settings &gt; Accounting Periods.</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Date filter (month / year / custom)</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Select value={dateFilterMode} onValueChange={(v) => setDateFilterMode(v as DateFilterMode)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Use accounting period above</SelectItem>
                <SelectItem value="month">Month</SelectItem>
                <SelectItem value="year">Year</SelectItem>
                <SelectItem value="custom">Custom range</SelectItem>
              </SelectContent>
            </Select>
            {dateFilterMode === 'month' && (
              <div className="space-y-2">
                <Label htmlFor="pl-month">Month</Label>
                <Input id="pl-month" type="month" value={month} onChange={e => setMonth(e.target.value)} />
              </div>
            )}
            {dateFilterMode === 'year' && (
              <div className="space-y-2">
                <Label htmlFor="pl-year">Year</Label>
                <Input id="pl-year" type="number" min="2000" max="2100" value={year} onChange={e => setYear(e.target.value)} />
              </div>
            )}
            {dateFilterMode === 'custom' && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label htmlFor="pl-start">Start date</Label>
                  <Input id="pl-start" type="date" value={customStart} onChange={e => setCustomStart(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="pl-end">End date</Label>
                  <Input id="pl-end" type="date" value={customEnd} onChange={e => setCustomEnd(e.target.value)} />
                </div>
              </div>
            )}
            {range.invalid && <p className="text-xs text-destructive">Select both start and end dates with start on or before end date.</p>}
            {dateFilterMode !== 'none' && !range.invalid && (
              <p className="text-xs text-muted-foreground">Showing <strong>{periodLabel}</strong> (overrides the accounting-period selection above).</p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
        <Card className="min-w-0"><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Revenue (invoices in period)</CardTitle></CardHeader><CardContent><div className="text-xl sm:text-2xl font-bold break-words leading-tight">{fmt(revenue)}</div></CardContent></Card>
        <Card className="min-w-0"><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">Expenses (posted)</CardTitle></CardHeader><CardContent><div className="text-xl sm:text-2xl font-bold break-words leading-tight">{fmt(totalExpenses)}</div></CardContent></Card>
        <Card className="min-w-0"><CardHeader className="pb-2"><CardTitle className="text-sm text-muted-foreground">of which: delivery note costs</CardTitle></CardHeader><CardContent><div className="text-xl sm:text-2xl font-bold break-words leading-tight">{fmt(deliveryCosts)}</div></CardContent></Card>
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

      {deliveryExpenses.length > 0 && (
        <Card>
          <CardHeader><CardTitle>Delivery note costs linked to expenses</CardTitle></CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader><TableRow><TableHead>Expense No.</TableHead><TableHead>Date</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
                <TableBody>
                  {deliveryExpenses.map(e => (
                    <TableRow key={e.id}>
                      <TableCell>{e.expense_number}</TableCell>
                      <TableCell>{e.expense_date}</TableCell>
                      <TableCell>{e.description || '—'}</TableCell>
                      <TableCell className="text-right">{fmt(Number(e.total_amount || 0))}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      <p className="text-xs text-muted-foreground">Note: Revenue is based on invoices (sent/paid/partial/overdue) dated within the selected range. Expenses include only <strong>posted</strong> records dated within the range, including delivery-note costs auto-posted as Delivery &amp; Transport expenses when an open accounting period covers the delivery date.</p>
    </div>
  );
}

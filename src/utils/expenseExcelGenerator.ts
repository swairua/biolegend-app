import { formatCurrency as formatCurrencyUtil } from './formatCurrency';

export interface ExpenseExcelData {
  company_name: string;
  company_address: string;
  company_city: string;
  company_country: string;
  company_phone: string;
  company_email: string;
  expenses: Array<{
    expense_number: string;
    expense_date: string;
    category: string;
    payee?: string;
    description: string;
    amount: number;
    tax_amount: number;
    total_amount: number;
    payment_method?: string;
    payment_reference?: string;
    notes?: string;
  }>;
  total_expenses: number;
  generated_at: string;
}

const DEFAULT_COMPANY = {
  name: 'Biolegend Scientific Ltd',
  address: 'P.O. Box 85988-00200, Nairobi\nAlpha Center, Eastern Bypass, Membley',
  city: 'Nairobi',
  country: 'Kenya',
  phone: '0741207690/0780165490',
  email: 'biolegend@biolegendscientific.co.ke',
};

export const generateExpenseExcel = (data: ExpenseExcelData): string => {
  const company = { ...DEFAULT_COMPANY, ...data };

  // Build the worksheet data
  const headers = [
    'Expense #',
    'Date',
    'Category',
    'Payee',
    'Description',
    'Amount (KES)',
  ];

  const rows = data.expenses.map((exp, index) => [
    index + 1,
    new Date(exp.expense_date).toLocaleDateString('en-GB'),
    exp.category || '',
    exp.payee || '',
    exp.description.length > 50 ? exp.description.substring(0, 50) + '...' : exp.description,
    `KES ${formatCurrencyUtil(exp.total_amount)}`,
  ]);

  // Total row
  const totalRow = [
    '',
    '',
    '',
    '',
    'Total',
    `KES ${formatCurrencyUtil(data.total_expenses)}`,
  ];

  const allRows = [...rows, totalRow];

  // Create CSV content (Excel can import CSV)
  const csvRows = allRows.map(row => 
    row.map(cell => {
      const cellStr = String(cell);
      if (cellStr.includes(',') || cellStr.includes('\n') || cellStr.includes('"')) {
        return `"${cellStr.replace(/"/g, '""')}"`;
      }
      return cellStr;
    }).join(',')
  );

  const csvContent = [
    `Company: ${company.company_name || DEFAULT_COMPANY.name}`,
    `Address: ${company.company_address || DEFAULT_COMPANY.address}`,
    `Generated: ${new Date().toLocaleDateString('en-GB')}`,
    '',
    headers.join(','),
    ...csvRows
  ].join('\n');

  // Return as a data URL for download
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  return url;
};
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatCurrency as formatCurrencyUtil } from './formatCurrency';

export interface ExpensePdfData {
  company?: {
    name?: string;
    address?: string;
    city?: string;
    country?: string;
    phone?: string;
    email?: string;
    tax_number?: string;
  };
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
    status?: string;
  }>;
  total_expenses: number;
}

const DEFAULT_COMPANY = {
  name: 'Biolegend Scientific Ltd',
  tax_number: 'P051701091X',
  address: 'P.O. Box 85988-00200, Nairobi\nAlpha Center, Eastern Bypass, Membley',
  city: 'Nairobi',
  country: 'Kenya',
  phone: '0741 207 690 / 0780 165 490',
  email: 'biolegend@biolegendscientific.co.ke',
};

export const generateExpensePdf = (data: ExpensePdfData) => {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const company = { ...DEFAULT_COMPANY, ...(data.company || {}) };

  doc.setFont('helvetica');

  let yPosition = 20;
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 20;

  // Company Header (same style as invoice PDF)
  doc.setFontSize(24);
  doc.setTextColor(75, 33, 182);
  doc.text(company.name || DEFAULT_COMPANY.name, margin, yPosition);
  yPosition += 10;

  doc.setFontSize(10);
  doc.setTextColor(100, 100, 100);
  if (company.tax_number) {
    doc.text(`PIN: ${company.tax_number}`, margin, yPosition);
    yPosition += 5;
  }
  if (company.address) {
    const addressLines = String(company.address).split('\n');
    addressLines.forEach(line => {
      doc.text(line, margin, yPosition);
      yPosition += 5;
    });
  }
  if (company.city || company.country) {
    doc.text([company.city, company.country].filter(Boolean).join(', '), margin, yPosition);
    yPosition += 5;
  }
  if (company.phone) {
    doc.text(`Tel: ${company.phone}`, margin, yPosition);
    yPosition += 5;
  }
  if (company.email) {
    doc.text(`Email: ${company.email}`, margin, yPosition);
    yPosition += 5;
  }

  // Document title (right side)
  const titleY = 30;
  doc.setFontSize(20);
  doc.setTextColor(0, 0, 0);
  doc.text('EXPENSES REPORT', pageWidth - margin, titleY, { align: 'right' });
  doc.setFontSize(10);
  doc.setTextColor(100, 100, 100);
  doc.text(`Generated: ${new Date().toLocaleDateString('en-GB')}`, pageWidth - margin, titleY + 7, { align: 'right' });
  doc.text(`Total Records: ${data.expenses.length}`, pageWidth - margin, titleY + 13, { align: 'right' });

  yPosition = Math.max(yPosition, 45) + 5;

  const headers = [['#', 'Date', 'Expense No.', 'Category', 'Payee', 'Description', 'Amount (KES)']];
  const rows = data.expenses.map((exp, index) => [
    String(index + 1),
    exp.expense_date ? new Date(exp.expense_date).toLocaleDateString('en-GB') : '',
    exp.expense_number || '',
    exp.category || '',
    exp.payee || '',
    (exp.description || '').length > 45 ? (exp.description || '').substring(0, 45) + '...' : (exp.description || ''),
    formatCurrencyUtil(Number(exp.total_amount || 0), 'KES'),
  ]);

  autoTable(doc, {
    startY: yPosition,
    head: headers,
    body: rows,
    theme: 'grid',
    headStyles: { fillColor: [75, 33, 182], textColor: 255, fontStyle: 'bold', fontSize: 9 },
    bodyStyles: { fontSize: 8, cellPadding: 2.5 },
    foot: [[ '', '', '', '', '', 'Total', formatCurrencyUtil(Number(data.total_expenses || 0), 'KES') ]],
    footStyles: { fillColor: [243, 244, 246], textColor: [30, 30, 30], fontStyle: 'bold', fontSize: 9 },
    margin: { left: margin, right: margin },
  });

  const summaryY = (doc as any).lastAutoTable?.finalY || yPosition + 20;
  doc.setFontSize(10);
  doc.setTextColor(75, 33, 182);
  doc.text(`Total Expenses: ${formatCurrencyUtil(Number(data.total_expenses || 0), 'KES')}`, margin, summaryY + 10);

  return doc;
};

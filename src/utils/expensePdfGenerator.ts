import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatCurrency as formatCurrencyUtil } from './formatCurrency';

export interface ExpensePdfData {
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

export const generateExpensePdf = (data: ExpensePdfData) => {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const company = { ...DEFAULT_COMPANY, ...data };

  doc.setFont('helvetica');

  // Header section with blue background
  doc.setFillColor(59, 130, 246); // blue-500
  doc.setDrawColor(59, 130, 246);
  doc.setLineWidth(1);
  
  // Company name
  doc.setFontSize(18);
  doc.setTextColor(255, 255, 255);
  doc.text(company.name, 20, 12, { align: 'center' });
  
  // Company address
  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text(company.address, 20, 18, { align: 'center' });
  
  // Company city/country
  doc.text(`/${company.city}, ${company.country}`, 20, 24, { align: 'center' });
  
  // Company contact
  doc.text(`📞 ${company.phone}  📧 ${company.email}`, 20, 30, { align: 'center' });

  // Table headers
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
    exp.description.substring(0, 50) + (exp.description.length > 50 ? '…' : ''),
    `KES ${formatCurrencyUtil(exp.total_amount)}`,
  ]);

  // Calculate total row
  const totalRow = [
    '',
    '',
    '',
    '',
    'Total',
    `KES ${formatCurrencyUtil(data.total_expenses)}`,
  ];

  // Add the expense table
  autoTable(doc, {
    startY: 38,
    head: [headers],
    body: rows,
    theme: 'grid',
    headStyles: {
      fillColor: [91, 33, 182],
      textColor: 255,
      fontStyle: 'bold',
    },
    bodyStyles: {
      fontSize: 9,
      cellPadding: 4,
    },
    foot: [totalRow],
    footStyles: {
      fillColor: [243, 244, 246],
      textColor: [30, 30, 30],
      fontStyle: 'bold',
    },
    margin: { top: 20, bottom: 20 },
  });

  // Summary section at bottom
  const summaryY = (doc as any).lastAutoTable?.finalY || 200;
  doc.setFontSize(10);
  doc.setTextColor(59, 130, 246);
  doc.text(`Total Expenses: KES ${formatCurrencyUtil(data.total_expenses)}`, 20, summaryY + 10);
  doc.setTextColor(30, 30, 30);
  doc.text(`Generated: ${new Date().toLocaleDateString('en-GB')}`, 20, summaryY + 20);

  return doc;
};
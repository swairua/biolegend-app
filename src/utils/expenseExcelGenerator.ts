import { formatCurrency as formatCurrencyUtil } from './formatCurrency';

export interface ExpenseExcelData {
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

const escapeHtml = (v: unknown) => String(v ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

export const generateExpenseExcel = (data: ExpenseExcelData, filename: string) => {
  const rows = data.expenses.map((exp, index) => `
    <tr>
      <td>${index + 1}</td>
      <td>${escapeHtml(exp.expense_date ? new Date(exp.expense_date).toLocaleDateString('en-GB') : '')}</td>
      <td>${escapeHtml(exp.expense_number || '')}</td>
      <td>${escapeHtml(exp.category || '')}</td>
      <td>${escapeHtml(exp.payee || '')}</td>
      <td>${escapeHtml(exp.description || '')}</td>
      <td style="text-align:right;">${escapeHtml(formatCurrencyUtil(Number(exp.total_amount || 0), 'KES'))}</td>
      <td>${escapeHtml(exp.payment_method || '')}</td>
      <td>${escapeHtml(exp.payment_reference || '')}</td>
      <td>${escapeHtml(exp.status || '')}</td>
    </tr>`).join('');

  const html = `
  <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
  <head><meta charset="UTF-8"></head>
  <body>
    <table>
      <tr><th colspan="10" style="font-size:14px;font-weight:bold;text-align:left;">Expenses Report</th></tr>
      <tr><td colspan="10">Generated: ${new Date().toLocaleDateString('en-GB')}</td></tr>
      <tr><td colspan="10"></td></tr>
      <tr style="font-weight:bold;background:#4B21B6;color:#FFFFFF;">
        <th>#</th>
        <th>Date</th>
        <th>Expense No.</th>
        <th>Category</th>
        <th>Payee</th>
        <th>Description</th>
        <th>Amount</th>
        <th>Payment Method</th>
        <th>Reference</th>
        <th>Status</th>
      </tr>
      ${rows}
      <tr style="font-weight:bold;">
        <td></td><td></td><td></td><td></td><td></td>
        <td>Total</td>
        <td style="text-align:right;">${escapeHtml(formatCurrencyUtil(Number(data.total_expenses || 0), 'KES'))}</td>
        <td></td><td></td><td></td>
      </tr>
    </table>
  </body></html>`;

  const blob = new Blob(['\uFEFF', html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url;
  link.download = filename.replace(/\.csv$/i, '.xls');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

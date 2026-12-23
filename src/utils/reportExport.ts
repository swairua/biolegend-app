import { toast } from 'sonner';

export interface ReportColumn {
  header: string;
  key: string;
}

export interface ReportTable {
  title?: string;
  columns: ReportColumn[];
  rows: Array<Record<string, any>>;
}

export interface CompanyDetails {
  name: string;
  address?: string;
  city?: string;
  country?: string;
  phone?: string;
  email?: string;
  tax_number?: string;
  logo_url?: string;
}

interface ReportPdfOptions {
  title: string;
  company?: CompanyDetails;
  periodLabel?: string;
  summary?: Array<{ label: string; value: string }>;
  tables: ReportTable[];
  generatedAt?: string;
}

const DEFAULT_COMPANY: CompanyDetails = {
  name: 'Biolegend Scientific Ltd',
  address: 'P.O. Box 85988-00200, Nairobi\\nAlpha Center, Eastern Bypass, Membley',
  phone: '0741 207 690/0780 165 490',
  email: 'biolegend@biolegendscientific.co.ke/info@biolegendscientific.co.ke',
  tax_number: 'P051701091X',
  logo_url: '/logo.png',
};

const escapeHtml = (v: any) => String(v ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

export function exportReportToExcel(filename: string, tables: ReportTable[], meta?: { title?: string; periodLabel?: string; company?: CompanyDetails }) {
  try {
    const company = meta?.company || DEFAULT_COMPANY;
    const sections = tables.map((table) => {
      const header = `<tr>${table.columns.map(c => `<th style="background:#f3f4f6;border:1px solid #ddd;padding:6px;text-align:left;">${escapeHtml(c.header)}</th>`).join('')}</tr>`;
      const body = table.rows.map(row => `<tr>${table.columns.map(c => `<td style="border:1px solid #ddd;padding:6px;">${escapeHtml(row[c.key] ?? '')}</td>`).join('')}</tr>`).join('');
      return `
        ${table.title ? `<h3>${escapeHtml(table.title)}</h3>` : ''}
        <table cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%;margin-bottom:16px;">
          <thead>${header}</thead>
          <tbody>${body || `<tr><td colspan="${table.columns.length}" style="border:1px solid #ddd;padding:6px;">No data</td></tr>`}</tbody>
        </table>`;
    }).join('');

    const html = `<!doctype html><html><head><meta charset="UTF-8"></head><body>
      <h2>${escapeHtml(meta?.title || 'Report')}</h2>
      <div><strong>${escapeHtml(company.name)}</strong></div>
      ${meta?.periodLabel ? `<div>Period: ${escapeHtml(meta.periodLabel)}</div>` : ''}
      <div>Generated: ${escapeHtml(new Date().toLocaleString())}</div>
      <br/>
      ${sections}
    </body></html>`;

    const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.endsWith('.xls') ? filename : `${filename}.xls`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success('Excel export downloaded');
  } catch (e) {
    console.error('Excel export failed', e);
    toast.error('Failed to export Excel');
  }
}

export function exportReportToPDF(options: ReportPdfOptions) {
  try {
    const company = options.company || DEFAULT_COMPANY;
    const generatedAt = options.generatedAt || new Date().toLocaleString();
    const summaryHtml = (options.summary || []).map(s => `
      <div class="summary-card"><div class="label">${escapeHtml(s.label)}</div><div class="value">${escapeHtml(s.value)}</div></div>
    `).join('');

    const tablesHtml = options.tables.map(table => {
      const head = table.columns.map(c => `<th>${escapeHtml(c.header)}</th>`).join('');
      const rows = table.rows.map(r => `<tr>${table.columns.map(c => `<td>${escapeHtml(r[c.key] ?? '')}</td>`).join('')}</tr>`).join('');
      return `
        <div class="section">
          ${table.title ? `<h3>${escapeHtml(table.title)}</h3>` : ''}
          <table>
            <thead><tr>${head}</tr></thead>
            <tbody>${rows || `<tr><td colspan="${table.columns.length}" style="text-align:center;color:#666;">No data</td></tr>`}</tbody>
          </table>
        </div>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><title>${escapeHtml(options.title)}</title>
<style>
  body{font-family:Arial,sans-serif;margin:0;padding:20px;color:#333;font-size:12px;background:#fff}
  .header{margin-bottom:24px;border-bottom:2px solid #7C3AED;padding-bottom:16px}
  .logo-row{display:flex;justify-content:flex-end;margin-bottom:8px}
  .logo{width:220px;max-width:45%}.logo img{width:100%;height:auto;object-fit:contain}
  .company-name{font-size:24px;font-weight:bold;margin-bottom:5px;color:#111827}
  .company-details{font-size:12px;line-height:1.7;color:#444}
  .title-row{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;margin-top:10px}
  .report-title{font-size:24px;font-weight:bold;color:#7C3AED;margin:0}
  .meta{font-size:11px;color:#555;text-align:right;line-height:1.6}
  .summary{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:16px 0}
  .summary-card{border:1px solid #e5e7eb;border-radius:8px;padding:10px;background:#fafafa;min-width:0}
  .summary-card .label{font-size:10px;color:#666;margin-bottom:4px;line-height:1.3}
  .summary-card .value{font-size:13px;font-weight:bold;color:#111827;word-break:break-word;overflow-wrap:anywhere;line-height:1.3}
  .section{margin:18px 0}.section h3{margin:0 0 8px 0;font-size:14px;color:#111827}
  table{width:100%;border-collapse:collapse} th,td{border:1px solid #e5e7eb;padding:6px 8px;text-align:left;vertical-align:top}
  th{background:#f8fafc;font-weight:600} tr:nth-child(even){background:#fcfcfd}
  .footer{margin-top:24px;padding-top:10px;border-top:1px solid #ddd;font-size:10px;color:#666;display:flex;justify-content:space-between}
  @media print{body{padding:10px}.summary{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style></head><body>
  <div class="header">
    <div class="logo-row"><div class="logo">${company.logo_url ? `<img src="${escapeHtml(company.logo_url)}" alt="${escapeHtml(company.name)} Logo" />` : ''}</div></div>
    <div class="company-name">${escapeHtml(company.name)}</div>
    <div class="company-details">
      ${company.tax_number ? `PIN: ${escapeHtml(company.tax_number)}<br>` : ''}
      ${company.address ? `${escapeHtml(company.address).replace(/\\n/g,'<br>')}<br>` : ''}
      ${company.city ? `${escapeHtml(company.city)}` : ''}${company.country ? `, ${escapeHtml(company.country)}` : ''}<br>
      ${company.phone ? `Tel: ${escapeHtml(company.phone)}<br>` : ''}
      ${company.email ? `Email: ${escapeHtml(company.email)}` : ''}
    </div>
    <div class="title-row">
      <div><h1 class="report-title">${escapeHtml(options.title)}</h1></div>
      <div class="meta">${options.periodLabel ? `<div><strong>Period:</strong> ${escapeHtml(options.periodLabel)}</div>` : ''}<div><strong>Generated:</strong> ${escapeHtml(generatedAt)}</div></div>
    </div>
  </div>
  ${summaryHtml ? `<div class="summary">${summaryHtml}</div>` : ''}
  ${tablesHtml}
  <div class="footer"><div>${escapeHtml(company.name)}</div><div>${escapeHtml(options.title)}</div></div>
</body></html>`;

    const w = window.open('', '_blank');
    if (!w) { toast.error('Popup blocked. Allow popups to export PDF.'); return; }
    w.document.write(html);
    w.document.close();
    w.onload = () => { w.print(); };
    setTimeout(() => { try { w.print(); } catch {} }, 500);
  } catch (e) {
    console.error('PDF export failed', e);
    toast.error('Failed to export PDF');
  }
}

import { jsPDF } from 'jspdf';
import html2canvas from 'html2canvas';
import { sanitizeAndEscape } from './textSanitizer';
import { getLocaleForCurrency } from './exchangeRates';
import { formatCurrency as formatCurrencyUtil } from '@/utils/formatCurrency';
import { supabase } from '@/integrations/supabase/client';
import { normalizeInvoiceAmount } from '@/utils/currency';

// PDF Generation utility using HTML to print/PDF conversion
// Since we don't have jsPDF installed, I'll create a simple HTML-to-print function
// In a real app, you'd want to use a proper PDF library like jsPDF or react-pdf

export interface DocumentData {
  type: 'quotation' | 'invoice' | 'remittance' | 'proforma' | 'delivery' | 'statement' | 'receipt' | 'lpo' | 'credit_note';
  number: string;
  date: string;
  lpo_number?: string;
  customer: {
    name: string;
    email?: string;
    phone?: string;
    address?: string;
    city?: string;
    country?: string;
  };
  company?: CompanyDetails; // Optional company details override
  items?: Array<{
    product_code?: string;
    product_name?: string;
    description: string;
    quantity: number;
    unit_price: number;
    discount_percentage?: number;
    discount_before_vat?: number;
    discount_amount?: number;
    tax_percentage?: number;
    tax_amount?: number;
    tax_inclusive?: boolean;
    line_total: number;
    unit_of_measure?: string;
    transaction_date?: string;
    reference?: string;
    debit?: number;
    credit?: number;
    transaction_type?: string;
    balance?: number;
    days_overdue?: number;
    due_date?: string;
  }>;
  subtotal?: number;
  tax_amount?: number;
  total_amount: number;
  paid_amount?: number;
  balance_due?: number;
  notes?: string;
  terms_and_conditions?: string;
  valid_until?: string; // For proforma invoices
  due_date?: string; // For invoices
  currency_code?: 'KES' | 'USD';
  exchange_rate?: number;
  fx_date?: string;
  earned_points?: number;
  total_points?: number;
  loyalty_credit_amount?: number;
  loyalty_points_redeemed?: number;
  // Delivery note specific fields
  delivery_date?: string;
  delivery_address?: string;
  delivery_method?: string;
  carrier?: string;
  tracking_number?: string;
  delivered_by?: string;
  received_by?: string;
}

// Company details interface
interface CompanyDetails {
  name: string;
  address?: string;
  city?: string;
  country?: string;
  phone?: string;
  email?: string;
  tax_number?: string;
  registration_number?: string;
  logo_url?: string;
}

// Default company details (fallback) - logo will be determined dynamically
const DEFAULT_COMPANY: CompanyDetails = {
  name: 'Biolegend Scientific Ltd',
  address: 'P.O. Box 85988-00200, Nairobi\nAlpha Center, Eastern Bypass, Membley',
  city: 'Nairobi',
  country: 'Kenya',
  phone: '0741207690/0780165490',
  email: 'biolegend@biolegendscientific.co.ke',
  tax_number: 'P051701091X',
  logo_url: '' // Will use company settings or fallback gracefully
};

const toTrimmedString = (value: unknown): string => {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value).trim();
};

const resolveLineItemName = (item: any, index: number): string => {
  const candidates = [
    toTrimmedString(item?.product_name),
    toTrimmedString(item?.products?.name),
    toTrimmedString(item?.product_code ?? item?.products?.product_code),
    toTrimmedString(item?.description),
  ];

  for (const candidate of candidates) {
    if (candidate) {
      return candidate;
    }
  }

  // Debug: Log if we're falling back to Item N
  if (item?.product_id) {
    console.warn(`[PDF] Item ${index + 1}: No product name found for product_id ${item.product_id}`, {
      product_name: item?.product_name,
      products_name: item?.products?.name,
      product_code: item?.product_code,
      products_product_code: item?.products?.product_code
    });
  }

  return `Item ${index + 1}`;
};

const resolveLineItemDescription = (item: any, fallbackName: string): string => {
  const description = toTrimmedString(item?.description);
  // Prefer explicit description if provided
  if (description) {
    return description;
  }
  // Otherwise, try product description if available
  const productDescription = toTrimmedString(item?.products?.description);
  if (productDescription && productDescription !== fallbackName) {
    return productDescription;
  }
  // If the product name was itself resolved from the description, don't repeat it
  if (description && description === fallbackName) {
    return '';
  }
  // Finally, fall back to product code only (never product name)
  return toTrimmedString(item?.products?.product_code ?? item?.product_code) || '';
};

const resolveLineItemUnit = (item: any): string => {
  const unit = toTrimmedString(item?.unit_of_measure ?? item?.products?.unit_of_measure);
  return unit || 'pcs';
};

const formatQuantity = (value: any) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  // Remove trailing .0 for whole numbers
  return n % 1 === 0 ? String(n) : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 4 });
};

const resolveLineItemCode = (item: any): string => {
  return toTrimmedString(item?.products?.product_code ?? item?.product_code);
};

// Helper function to determine which columns have values
const analyzeColumns = (items: DocumentData['items']) => {
  if (!items || items.length === 0) return {};

  const columns = {
    discountPercentage: false,
    discountBeforeVat: false,
    discountAmount: false,
    taxPercentage: false,
    taxAmount: false,
  };

  items.forEach(item => {
    if (item.discount_percentage && item.discount_percentage > 0) {
      columns.discountPercentage = true;
    }
    if (item.discount_before_vat && item.discount_before_vat > 0) {
      columns.discountBeforeVat = true;
    }
    if (item.discount_amount && item.discount_amount > 0) {
      columns.discountAmount = true;
    }
    if (item.tax_percentage && item.tax_percentage > 0) {
      columns.taxPercentage = true;
    }
    if (item.tax_amount && item.tax_amount > 0) {
      columns.taxAmount = true;
    }
  });

  return columns;
};

// Build the full HTML (with inline CSS) for the current document design
const buildDocumentHTML = (data: DocumentData) => {
  const company = data.company || DEFAULT_COMPANY;
  const visibleColumns = (() => {
    const cols: any = analyzeColumns(data.items);
    if (data.type === 'quotation' || data.type === 'invoice' || data.type === 'proforma') {
      cols.taxPercentage = false;
      cols.taxAmount = false;
      cols.discountPercentage = false;
      cols.discountBeforeVat = false;
      cols.discountAmount = false;
    }
    return cols;
  })();
  const hasStatementLPO = data.type === 'statement' && Array.isArray(data.items) && data.items.some((i: any) => i && (i as any).lpo_number);

    const code = data.currency_code || 'KES';
  const formatCurrency = (amount: number) => formatCurrencyUtil(Number(amount) || 0, code);

  const formatDate = (date: string) => new Date(date).toLocaleDateString('en-GB', {
    day: '2-digit', month: '2-digit', year: 'numeric'
  });

  const documentTitle = data.type === 'proforma' ? 'Proforma Invoice' :
                        data.type === 'credit_note' ? 'Credit Note' :
                        data.type === 'delivery' ? 'Delivery Note' :
                        data.type === 'statement' ? 'Customer Statement' :
                        data.type === 'receipt' ? 'Payment Receipt' :
                        data.type === 'remittance' ? 'Remittance Advice' :
                        data.type === 'lpo' ? 'Purchase Order' :
                        data.type.charAt(0).toUpperCase() + data.type.slice(1);

  const htmlContent = `<!DOCTYPE html>
<html>
<head>
  <title>${documentTitle} ${data.number}</title>
  <meta charset="UTF-8">
  <style>
    @page { size: A4; margin: 15mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Arial', sans-serif; margin: 0; padding: 0; color: #333; line-height: 1.25; font-size: 12px; background: white; }
    .page { width: 210mm; min-height: 297mm; margin: 0 auto; background: white; box-shadow: 0 0 10px rgba(0,0,0,0.1); padding: 20mm; position: relative; display: flex; flex-direction: column; }
    .header { margin-bottom: 18px; padding-bottom: 12px; border-bottom: 1px solid #D1D5DB; }
    .header-rows { width: 100%; }
    .header-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .logo-row { justify-content: flex-end; }
    .party-row { margin-top: 6px; }
    .meta-row { margin-top: 6px; }
    .number-row { margin-top: 10px; }
    .party-left, .party-right { flex: 1 1 0; min-width: 0; }
    .party-right { text-align: right; }
    .document-info { text-align: right; flex: 0 0 380px; max-width: 380px; margin-left: auto; }
    .document-title { font-size: 28px; font-weight: bold; margin: 0 0 15px 0; color: #5B21B6; text-transform: uppercase; letter-spacing: 1px; }
    .document-number { font-size: 24px; font-weight: 700; color: #5B21B6; }
    .company-details { font-size: 11px; line-height: 1.6; color: #666; margin-bottom: 0; }
    .client-label { font-size: 12px; font-weight: bold; color: #5B21B6; text-transform: uppercase; margin-bottom: 4px; }
    .customer-name { font-size: 14px; font-weight: bold; margin-bottom: 5px; color: #212529; }
    .customer-details { font-size: 10px; color: #666; line-height: 1.4; }
    .company-info { flex: 1 1 auto; min-width: 0; }
    .logo { width: 75%; height: auto; max-height: 220px; margin-bottom: 15px; border-radius: 8px; overflow: hidden; }
    .logo img { width: 100%; height: auto; object-fit: contain; }
    .company-name { font-size: 24px; font-weight: bold; margin-bottom: 5px; color: #111827; }
    .company-details { font-size: 12px; line-height: 1.7; color: #444; margin-bottom: 0; }
    .document-info { text-align: right; flex: 0 0 380px; max-width: 380px; }
    .document-title { font-size: 28px; font-weight: bold; margin: 0 0 15px 0; color: #111827; text-transform: uppercase; letter-spacing: 1px; }
    .document-details { background: transparent; padding: 0; border-radius: 0; border: none; }
    .document-details table { width: 100%; border-collapse: collapse; }
    .document-details td { padding: 4px 0; border: none; }
    .document-details .label { font-weight: 600; color: #4B5563; width: 50%; font-size: 12px; }
    .document-details .value { text-align: right; color: #111827; font-size: 13px; font-weight: 700; }
    .section-title { font-size: 14px; font-weight: bold; color: #111827; margin: 0 0 15px 0; text-transform: uppercase; letter-spacing: 0.5px; }
    .customer-name { font-size: 16px; font-weight: bold; margin-bottom: 8px; color: #212529; }
    .customer-details { color: #666; line-height: 1.6; }
    .items-section { margin: 14px 0; }
    .items-table { width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 11px; border: 1px solid #E5E7EB; border-radius: 8px; overflow: hidden; }
    .items-table thead { background: #F3F4F6; color: #111827; }
    .items-table th { padding: 7px 6px; text-align: center; font-weight: bold; font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; border-right: 1px solid rgba(255,255,255,0.2); }
    .items-table th:last-child { border-right: none; }
    .items-table td { padding: 6px 6px; border-bottom: 1px solid #e9ecef; border-right: 1px solid #e9ecef; text-align: center; vertical-align: top; }
    .items-table td:last-child { border-right: none; }
    .items-table tbody tr:last-child td { border-bottom: none; }
    .items-table tbody tr:nth-child(even) { background: #f8f9fa; }
    .items-table tbody tr:hover { background: #F9FAFB; }
    .description-cell { text-align: left !important; max-width: 200px; word-wrap: break-word; }
    .amount-cell { text-align: right !important; font-weight: 500; }
    .center { text-align: center !important; }
    .totals-section { margin-top: 12px; display: flex; justify-content: flex-end; }
    .totals-table { width: 300px; border-collapse: collapse; font-size: 12px; }
    .totals-table td { padding: 4px 10px; border: none; }
    .totals-table .label { text-align: left; color: #495057; font-weight: 500; }
    .totals-table .amount { text-align: right; font-weight: 600; color: #212529; }
    .totals-table .subtotal-row { border-top: 1px solid #dee2e6; }
    .totals-table .total-row { border-top: 1px solid #111827; background: #f8f9fa; }
    .totals-table .total-row .label { font-size: 14px; font-weight: bold; color: #111827; }
    .totals-table .total-row .amount { font-size: 16px; font-weight: bold; color: #111827; }
    .notes-section { margin-top: 30px; display: flex; gap: 20px; }
    .notes, .terms { flex: 1; padding: 15px; background: #f8f9fa; border-radius: 8px; border: 1px solid #e9ecef; }
    .section-subtitle { font-size: 12px; font-weight: bold; color: #111827; margin: 0 0 10px 0; text-transform: uppercase; }
    .notes-content, .terms-content { font-size: 10px; line-height: 1.6; color: #666; white-space: pre-wrap; text-align: justify; width: 100%; max-width: 100%; word-spacing: 0.1em; hyphens: auto; page-break-inside: avoid; orphans: 3; widows: 3; }
    .terms-content p, .terms-content div { page-break-inside: avoid; margin-bottom: 8px; }
    .footer { display: none; }
    .delivery-info-section { margin: 25px 0; padding: 20px; background: #f8f9fa; border-radius: 8px; border: 1px solid #e9ecef; }
    .delivery-details { margin-top: 15px; }
    .delivery-row { display: flex; gap: 20px; margin-bottom: 12px; }
    .delivery-field { flex: 1; min-width: 0; }
    .delivery-field.full-width { flex: 100%; }
    .field-label { font-size: 10px; font-weight: bold; color: #111827; margin-bottom: 4px; text-transform: uppercase; }
    .field-value { font-size: 11px; color: #333; line-height: 1.4; word-wrap: break-word; }
    .signature-section { margin: 30px 0 20px 0; padding: 20px; border-top: 1px solid #e9ecef; }
    .signature-row { display: flex; gap: 40px; }
    .signature-box { flex: 1; text-align: center; }
    .signature-label { font-size: 11px; font-weight: bold; color: #111827; margin-bottom: 20px; text-transform: uppercase; }
    .signature-line { font-size: 12px; font-weight: bold; color: #333; border-bottom: 1px solid #333; margin-bottom: 10px; padding-bottom: 5px; min-height: 20px; }
    .signature-date { font-size: 10px; color: #666; }
    .watermark { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-45deg); font-size: 72px; color: rgba(0, 0, 0, 0.06); font-weight: bold; z-index: -1; pointer-events: none; text-transform: uppercase; letter-spacing: 5px; }
    @media print { body { background: white; } .page { box-shadow: none; margin: 0; padding: 0; } .watermark { display: ${data.type === 'proforma' ? 'block' : 'none'}; } }
    @media screen { body { background: #f5f5f5; padding: 20px; } }
    .payment-banner { background: transparent; padding: 0; margin: 0 0 10px 0; border-left: none; font-size: 10px; color: #111827; text-align: center; border-radius: 0; font-weight: 600; }
    .bank-details { position: absolute; left: 20mm; right: 20mm; bottom: 10mm; font-size: 10px; color: #111827; text-align: center; font-weight: 600; }
    .invoice-terms-section { margin: 30px 0 20px 0; page-break-inside: avoid; }
    .invoice-terms { width: 100%; padding: 20px; background: #f8f9fa; border-radius: 8px; border: 1px solid #e9ecef; margin-bottom: 20px; }
    .invoice-bank-details { margin-top: 12px; margin-bottom: 0; padding: 15px; background: #f0f0f0; border-radius: 8px; border: 1px solid #ddd; font-size: 10px; color: #111827; text-align: center; font-weight: 600; line-height: 1.4; page-break-inside: avoid; }
.invoice-bank-details .bank-line { margin: 6px 0; }
    .invoice-qr { display: flex; justify-content: center; align-items: center; margin: 10mm 0 6mm 0; }
    .invoice-qr img { width: 40mm; height: 40mm; object-fit: contain; }
    .quotation-footer { position: absolute; left: 20mm; right: 20mm; bottom: 10mm; font-size: 12px; color: #111827; text-align: center; font-weight: 600; font-style: italic; }
  </style>
</head>
<body>
  <div class="page">
    ${data.type === 'proforma' ? '<div class="watermark">Proforma</div>' : ''}
    <div class="header">
      <div class="header-rows">
        <div class="header-row logo-row">
          <div class="logo">${company.logo_url ? `<img src="${company.logo_url}" alt="${company.name} Logo" />` : ''}</div>
        </div>
        <div class="header-row party-row">
          <div class="party-left">
            <div class="client-label">${data.type === 'lpo' ? 'Supplier' : 'Client'}</div>
            <div class="customer-name">${data.customer.name}</div>
            <div class="customer-details">
              ${data.customer.email ? `${data.customer.email}<br>` : ''}
              ${data.customer.phone ? `${data.customer.phone}<br>` : ''}
              ${data.customer.address ? `${data.customer.address}<br>` : ''}
              ${data.customer.city ? `${data.customer.city}` : ''}
              ${data.customer.country ? `, ${data.customer.country}` : ''}
            </div>
          </div>
          <div class="party-right">
            <div class="company-details">
              ${company.tax_number ? `PIN: ${company.tax_number}<br>` : ''}
              ${company.address ? `${company.address}<br>` : ''}
              ${company.city ? `${company.city}` : ''}${company.country ? `, ${company.country}` : ''}<br>
              ${company.phone ? `Tel: ${company.phone}<br>` : ''}
              ${company.email ? `Email: ${company.email}` : ''}
            </div>
          </div>
        </div>
        <div class="header-row meta-row">
          <div style="flex:1"></div>
          <div class="document-info">
            <div class="document-details">
              <table>
                <tr><td class="label">${data.type === 'lpo' ? 'Order Date' : 'Date'}:</td><td class="value">${formatDate(data.date)}</td></tr>
                ${data.due_date ? `<tr><td class="label">${data.type === 'lpo' ? 'Expected Delivery' : 'Due Date'}:</td><td class="value">${formatDate(data.due_date)}</td></tr>` : ''}
                ${data.valid_until ? `<tr><td class="label">Valid Until:</td><td class="value">${formatDate(data.valid_until)}</td></tr>` : ''}
                ${data.lpo_number ? `<tr><td class="label">LPO No.:</td><td class="value">${sanitizeAndEscape(data.lpo_number)}</td></tr>` : ''}
                <tr><td class="label">${data.type === 'receipt' ? 'Amount Paid' : data.type === 'remittance' ? 'Total Payment' : data.type === 'lpo' ? 'Order Total' : 'Amount'}:</td><td class="value" style="font-weight: bold; color: #111827;">${formatCurrency(data.total_amount)}</td></tr>
              </table>
            </div>
          </div>
        </div>
        <div class="header-row number-row">
          <div class="document-number">${documentTitle} ${data.number}</div>
        </div>
      </div>
    </div>

    ${data.type === 'delivery' ? `
    <div class="delivery-info-section">
      <div class="section-title">Delivery Information</div>
      <div class="delivery-details">
        <div class="delivery-row">
          ${data.delivery_date ? `<div class="delivery-field"><div class="field-label">Delivery Date:</div><div class="field-value">${new Date(data.delivery_date).toLocaleDateString()}</div></div>` : ''}
          ${data.delivery_method ? `<div class="delivery-field"><div class="field-label">Delivery Method:</div><div class="field-value">${data.delivery_method}</div></div>` : ''}
        </div>
        ${data.delivery_address ? `<div class="delivery-row"><div class="delivery-field full-width"><div class="field-label">Delivery Address:</div><div class="field-value">${data.delivery_address}</div></div></div>` : ''}
        <div class="delivery-row">
          ${data.carrier ? `<div class="delivery-field"><div class="field-label">Carrier:</div><div class="field-value">${data.carrier}</div></div>` : ''}
          ${data.tracking_number ? `<div class="delivery-field"><div class="field-label">Tracking Number:</div><div class="field-value">${data.tracking_number}</div></div>` : ''}
        </div>
        <div class="delivery-row">
          ${data.delivered_by ? `<div class="delivery-field"><div class="field-label">Delivered By:</div><div class="field-value">${data.delivered_by}</div></div>` : ''}
          ${data.received_by ? `<div class="delivery-field"><div class="field-label">Received By:</div><div class="field-value">${data.received_by}</div></div>` : ''}
        </div>
      </div>
    </div>` : ''}

    ${data.items && data.items.length > 0 ? `
    <div class="items-section">
      <table class="items-table">
        <thead>
          <tr>
            ${data.type === 'delivery' ? `
              <th style="width: 5%;">#</th>
              <th style="width: 40%;">Item Description</th>
              <th style="width: 12%;">Ordered Qty</th>
              <th style="width: 8%;">Unit</th>
              <th style="width: 15%;">Delivered Qty</th>
              <th style="width: 10%;">Status</th>
            ` : data.type === 'statement' ? `
              <th style="width: 16%;">LPO DATE</th>
              <th style="width: 20%;">Your LPO</th>
              <th style="width: 20%;">Delivery Note</th>
              <th style="width: 20%;">Invoice No</th>
              <th style="width: 16%;">Amount</th>
            ` : data.type === 'remittance' ? `
              <th style="width: 15%;">Date</th>
              <th style="width: 15%;">Document Type</th>
              <th style="width: 20%;">Document Number</th>
              <th style="width: 16%;">Invoice Amount</th>
              <th style="width: 16%;">Credit Amount</th>
              <th style="width: 18%;">Payment Amount</th>
            ` : `
              <th style="width: 16%;">Item Number</th>
              <th style="width: 20%;">Product Name</th>
              <th style="width: 34%;">Product Description</th>
              <th style="width: 10%;">Units</th>
              <th style="width: 10%;">Unit Price</th>
              <th style="width: 10%;">Line Total</th>
            `}
          </tr>
        </thead>
        <tbody>
          ${data.items.map((item, index) => `
            <tr>
              ${data.type === 'statement' ? `
                <td>${formatDate((item as any).lpo_date || (item as any).transaction_date)}</td>
                <td class="description-cell">${(item as any).lpo_number || ''}</td>
                <td>${(item as any).delivery_note_number || ''}</td>
                <td>${(item as any).invoice_number || (item as any).reference || ''}</td>
                <td class="amount-cell">${formatCurrency((item as any).amount)}</td>
              ` : data.type === 'remittance' ? `
                <td>${formatDate((item as any).document_date)}</td>
                <td>${(item as any).description ? (item as any).description.split(':')[0] : 'Payment'}</td>
                <td>${(item as any).description ? (item as any).description.split(':')[1] || (item as any).description : ''}</td>
                <td class="amount-cell">${(item as any).invoice_amount ? formatCurrency((item as any).invoice_amount) : ''}</td>
                <td class="amount-cell">${(item as any).credit_amount ? formatCurrency((item as any).credit_amount) : ''}</td>
                <td class="amount-cell" style="font-weight: bold;">${formatCurrency(item.line_total)}</td>
              ` : `
                ${data.type === 'delivery' ? `
                  <td class="center">${index + 1}</td>
                  <td>${sanitizeAndEscape(resolveLineItemDescription(item, resolveLineItemName(item, index)))}</td>
                  <td>${formatQuantity((item as any).quantity_ordered ?? (item as any).quantity ?? 0)}</td>
                  <td>${sanitizeAndEscape(resolveLineItemUnit(item))}</td>
                  <td style="font-weight: bold; color: ${(Number((item as any).quantity_delivered ?? (item as any).quantity ?? 0) >= Number((item as any).quantity_ordered ?? 0)) ? '#10B981' : '#F59E0B'};">${formatQuantity((item as any).quantity_delivered ?? (item as any).quantity ?? 0)}</td>
                  <td style="font-size: 10px;">
                    ${(Number((item as any).quantity_delivered ?? (item as any).quantity ?? 0) >= Number((item as any).quantity_ordered ?? 0)) ? '<span style="color: #111827; font-weight: bold;">✓ Complete</span>' : '<span style="color: #111827; font-weight: bold;">⚠ Partial</span>'}
                  </td>
                ` : `
                  <td class="center">${index + 1}</td>
                  <td class="description-cell">${sanitizeAndEscape((item as any).product_name || '')}</td>
                  <td class="description-cell">${sanitizeAndEscape(item.description)}</td>
                  <td class="center">${item.quantity} ${item.unit_of_measure || 'pcs'}</td>
                  <td class="amount-cell">${formatCurrency(item.unit_price)}</td>
                  <td class="amount-cell">${formatCurrency(item.line_total)}</td>
                `}
              `}
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>` : ''}

    ${data.type !== 'delivery' ? `
    <div class="totals-section">
      <table class="totals-table">
        ${data.subtotal ? `<tr class="subtotal-row"><td class="label">Subtotal:</td><td class="amount">${formatCurrency(data.subtotal)}</td></tr>` : ''}
        ${data.tax_amount ? `<tr><td class="label">Tax Amount:</td><td class="amount">${formatCurrency(data.tax_amount)}</td></tr>` : ''}
        <tr class="total-row"><td class="label">${data.type === 'statement' ? 'TOTAL OUTSTANDING:' : data.type === 'receipt' ? 'TOTAL DUE:' : 'TOTAL:'}</td><td class="amount">${formatCurrency(data.total_amount)}</td></tr>
        ${data.type === 'invoice' && (data.earned_points || 0) > 0 ? `
          <tr><td class="label">Points earned on this invoice:</td><td class="amount">${data.earned_points}</td></tr>
        ` : ''}
        ${data.type === 'invoice' && (data.total_points || 0) > 0 ? `
          <tr><td class="label">Total points after this invoice:</td><td class="amount">${data.total_points}</td></tr>
        ` : ''}
        ${data.type === 'invoice' && (data.loyalty_credit_amount || 0) > 0 ? `
          <tr><td class="label">Loyalty points credit:</td><td class="amount">${formatCurrency(data.loyalty_credit_amount || 0)}</td></tr>
        ` : ''}
        ${data.type === 'credit_note' && (data.loyalty_points_redeemed || 0) > 0 ? `
          <tr><td class="label">Loyalty points redeemed:</td><td class="amount">${data.loyalty_points_redeemed}</td></tr>
          <tr><td class="label">Loyalty credit value:</td><td class="amount">${formatCurrency(data.loyalty_credit_amount || 0)}</td></tr>
        ` : ''}
        ${data.type === 'receipt' ? `
          <tr class="payment-info"><td class="label">Amount Tendered:</td><td class="amount" style="color: #111827;">${formatCurrency(data.paid_amount || 0)}</td></tr>
          <tr class="balance-info"><td class="label" style="font-weight: bold; color: ${Number(data.balance_due || 0) < 0 ? '#dc2626' : '#16a34a'};">Balance:</td><td class="amount" style="font-weight: bold; color: ${Number(data.balance_due || 0) < 0 ? '#dc2626' : '#16a34a'};">${formatCurrency(data.balance_due || 0)}</td></tr>
        ` : (data.type === 'invoice' || data.type === 'proforma') && data.paid_amount !== undefined ? `
          <tr class="payment-info"><td class="label">Paid Amount:</td><td class="amount" style="color: #111827;">${formatCurrency(data.paid_amount || 0)}</td></tr>
          <tr class="balance-info"><td class="label" style="font-weight: bold;">Balance Due:</td><td class="amount" style="font-weight: bold; color: #111827;">${formatCurrency(data.balance_due || 0)}</td></tr>
        ` : ''}
        ${data.type !== 'invoice' && data.type !== 'proforma' && data.currency_code === 'USD' && Number.isFinite(data.exchange_rate) && (data.exchange_rate || 0) > 0 ? `
          <tr style="border-top: 1px dashed #999; margin-top: 8px;"><td colspan="2" style="padding-top: 12px; font-size: 10px; color: #666; padding: 8px 15px 0 15px;">Exchange Rate: 1 USD = ${(data.exchange_rate || 0).toFixed(2)} KES (${data.fx_date ? new Date(data.fx_date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'N/A'})</td></tr>
        ` : ''}
      </table>
    </div>` : ''}

    ${data.type === 'delivery' ? `
    <div class="signature-section">
      <div class="signature-row">
        <div class="signature-box">
          <div class="signature-label">Delivered By:</div>
          <div class="signature-line">${data.delivered_by || '_________________________'}</div>
          <div class="signature-date">Date: ${data.delivery_date ? new Date(data.delivery_date).toLocaleDateString() : '__________'}</div>
        </div>
        <div class="signature-box">
          <div class="signature-label">Received By:</div>
          <div class="signature-line">${data.received_by || '_________________________'}</div>
          <div class="signature-date">Date: __________</div>
        </div>
      </div>
    </div>` : ''}

    ${''}

    ${data.terms_and_conditions ? `
    <div class="invoice-terms-section" style="page-break-inside: avoid;">
      <div class="invoice-terms">
        <div class="section-subtitle">${data.type === 'receipt' ? 'Thank You!' : 'Terms & Conditions'}</div>
        <div class="terms-content">${sanitizeAndEscape(data.terms_and_conditions || '')}</div>
      </div>
    </div>` : ''}

    ${(data.type === 'invoice' || data.type === 'proforma') && data.type !== 'receipt' ? `
    <div class="invoice-qr">
      <img src="https://cdn.builder.io/api/v1/image/assets%2Fff37486b4b4c4842b23aee857d4320a5%2Fe5bd57bc8bd94893b0fe529520b36c3f?format=webp&width=800" alt="Invoice QR Code" />
    </div>
    <div class="invoice-bank-details">
      <div class="bank-line"><strong>MAKE ALL PAYMENTS THROUGH BIOLEGEND SCIENTIFIC LTD:</strong></div>
      <div class="bank-line">-KCB RIVER ROAD BRANCH NUMBER: 1216348367 - SWIFT CODE; KCBLKENX - BANK CODE; 01 - BRANCH CODE; 114</div>
      <div class="bank-line">-ABSA BANK KENYA PLC: THIKA ROAD MALL BRANCH, ACC: 2051129930, BRANCH CODE; 024, SWIFT CODE; BARCKENX</div>
      <div class="bank-line">-NCBA BANK KENYA PLC: THIKA ROAD MALL (TRM) BRANCH, ACC: 1007470556, BANK CODE: 000, BRANCH CODE; 07, SWIFT CODE: CBAFKENX</div>
      <div class="bank-line">-KCB BANK KENYA LTD, BIOLEGEND SCIENTIFIC LTD USD ACCOUNT NUMBER: 1344239218 - SWIFT CODE; KCBLKENX - BANK CODE; 01</div>
    </div>` : ''}

    ${''}
  </div>
</body>
</html>`;

  return htmlContent;
};

export const generatePDF = (data: DocumentData) => {
  // Use company details from data or fall back to defaults
  const company = data.company || DEFAULT_COMPANY;

  // Analyze which columns have values
  const visibleColumns = (() => {
    const cols: any = analyzeColumns(data.items);
    if (data.type === 'quotation' || data.type === 'invoice' || data.type === 'proforma') {
      cols.taxPercentage = false;
      cols.taxAmount = false;
      cols.discountPercentage = false;
      cols.discountBeforeVat = false;
      cols.discountAmount = false;
    }
    return cols;
  })();
  const hasStatementLPO = data.type === 'statement' && Array.isArray(data.items) && data.items.some((i: any) => i && (i as any).lpo_number);

  const formatDate = (date: string) => {
    return new Date(date).toLocaleDateString('en-GB', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  };

  // Create a new window with the document content
  const printWindow = window.open('', '_blank');
  if (!printWindow) {
    throw new Error('Could not open print window. Please allow popups.');
  }

  const documentTitle = data.type === 'proforma' ? 'Proforma Invoice' :
                        data.type === 'credit_note' ? 'Credit Note' :
                        data.type === 'delivery' ? 'Delivery Note' :
                        data.type === 'statement' ? 'Customer Statement' :
                        data.type === 'receipt' ? 'Payment Receipt' :
                        data.type === 'remittance' ? 'Remittance Advice' :
                        data.type === 'lpo' ? 'Purchase Order' :
                        data.type.charAt(0).toUpperCase() + data.type.slice(1);
  
  const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
      <title>${documentTitle} ${data.number}</title>
      <meta charset="UTF-8">
      <style>
        @page {
          size: A4;
          margin: 15mm;
        }
        
        * {
          box-sizing: border-box;
        }
        
        body {
          font-family: 'Arial', sans-serif;
          margin: 0;
          padding: 0;
          color: #333;
          line-height: 1.25;
          font-size: 12px;
          background: white;
        }
        
        .page {
          width: 210mm;
          min-height: 297mm;
          margin: 0 auto;
          background: white;
          box-shadow: 0 0 10px rgba(0,0,0,0.1);
          padding: 20mm;
          position: relative;
          display: flex;
          flex-direction: column;
        }
        
        .header {
          margin-bottom: 18px;
          padding-bottom: 12px;
          border-bottom: 1px solid #D1D5DB;
        }

        .header-rows { width: 100%; }
        .header-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
        .logo-row { justify-content: flex-end; }
        .party-row { margin-top: 6px; }
        .meta-row { margin-top: 6px; }
        .number-row { margin-top: 10px; }
        .party-left, .party-right { flex: 1 1 0; min-width: 0; }
        .party-right { text-align: right; }
        .document-info { text-align: right; flex: 0 0 380px; max-width: 380px; margin-left: auto; }
        .document-title { font-size: 28px; font-weight: bold; margin: 0 0 15px 0; color: #5B21B6; text-transform: uppercase; letter-spacing: 1px; }
        .document-number { font-size: 24px; font-weight: 700; color: #5B21B6; }
        .company-details { font-size: 11px; line-height: 1.6; color: #666; margin-bottom: 0; }
        .client-label { font-size: 12px; font-weight: bold; color: #5B21B6; text-transform: uppercase; margin-bottom: 4px; }
        .customer-name { font-size: 14px; font-weight: bold; margin-bottom: 5px; color: #212529; }
        .customer-details { font-size: 10px; color: #666; line-height: 1.4; }
        
        .company-info { flex: 1 1 auto; min-width: 0; }
        
        .logo {
          width: 75%;
          height: auto;
          max-height: 220px;
          margin-bottom: 15px;
          border-radius: 8px;
          overflow: hidden;
        }
        
        .logo img {
          width: 100%;
          height: auto;
          object-fit: contain;
        }
        
        .company-name {
          font-size: 24px;
          font-weight: bold;
          margin-bottom: 5px;
          color: #111827;
        }
        
        .company-details {
          font-size: 12px;
          line-height: 1.7;
          color: #444;
          margin-bottom: 0;
        }
        
        .document-info { text-align: right; flex: 0 0 380px; max-width: 380px; }
        
        .document-title {
          font-size: 28px;
          font-weight: bold;
          margin: 0 0 15px 0;
          color: #111827;
          text-transform: uppercase;
          letter-spacing: 1px;
        }
        
        .document-details {
          background: transparent;
          padding: 0;
          border-radius: 0;
          border: none;
        }
        
        .document-details table {
          width: 100%;
          border-collapse: collapse;
        }
        
        .document-details td {
          padding: 4px 0;
          border: none;
        }
        
        .document-details .label {
          font-weight: 600;
          color: #4B5563;
          width: 50%;
          font-size: 12px;
        }
        
        .document-details .value {
          text-align: right;
          color: #111827;
          font-size: 13px;
          font-weight: 700;
        }
        
        
        .section-title {
          font-size: 14px;
          font-weight: bold;
          color: #111827;
          margin: 0 0 15px 0;
          text-transform: uppercase;
          letter-spacing: 0.5px;
        }
        
        .customer-name {
          font-size: 16px;
          font-weight: bold;
          margin-bottom: 8px;
          color: #212529;
        }
        
        .customer-details {
          color: #666;
          line-height: 1.6;
        }
        
        .items-section {
          margin: 14px 0;
        }
        
        .items-table {
          width: 100%;
          border-collapse: collapse;
          margin: 10px 0;
          font-size: 11px;
          border: 1px solid #E5E7EB;
          border-radius: 8px;
          overflow: hidden;
        }
        
        .items-table thead {
          background: #F3F4F6;
          color: #111827;
        }
        
        .items-table th {
          padding: 7px 6px;
          text-align: center;
          font-weight: bold;
          font-size: 10px;
          text-transform: uppercase;
          letter-spacing: 0.5px;
          border-right: 1px solid rgba(255,255,255,0.2);
        }
        
        .items-table th:last-child {
          border-right: none;
        }
        
        .items-table td {
          padding: 6px 6px;
          border-bottom: 1px solid #e9ecef;
          border-right: 1px solid #e9ecef;
          text-align: center;
          vertical-align: top;
        }
        
        .items-table td:last-child {
          border-right: none;
        }
        
        .items-table thead {
          display: table-row-group;
        }

        .items-table tbody tr {
          break-inside: avoid;
          page-break-inside: avoid;
        }

        .items-table tbody tr:last-child td {
          border-bottom: none;
        }
        
        .items-table tbody tr:nth-child(even) {
          background: #f8f9fa;
        }
        
        .items-table tbody tr:hover {
          background: #F9FAFB;
        }
        
        .description-cell {
          text-align: left !important;
          max-width: 200px;
          word-wrap: break-word;
        }
        
        .amount-cell {
          text-align: right !important;
          font-weight: 500;
        }

        .center {
          text-align: center !important;
        }
        
        .totals-section {
          margin-top: 12px;
          display: flex;
          justify-content: flex-end;
        }
        
        .totals-table {
          width: 300px;
          border-collapse: collapse;
          font-size: 12px;
        }
        
        .totals-table td {
          padding: 4px 10px;
          border: none;
        }
        
        .totals-table .label {
          text-align: left;
          color: #495057;
          font-weight: 500;
        }
        
        .totals-table .amount {
          text-align: right;
          font-weight: 600;
          color: #212529;
        }
        
        .totals-table .subtotal-row {
          border-top: 1px solid #dee2e6;
        }
        
        .totals-table .total-row {
          border-top: 1px solid #111827;
          background: #f8f9fa;
        }
        
        .totals-table .total-row .label {
          font-size: 14px;
          font-weight: bold;
          color: #111827;
        }
        
        .totals-table .total-row .amount {
          font-size: 16px;
          font-weight: bold;
          color: #111827;
        }
        
        .notes-section {
          margin-top: 30px;
          display: flex;
          gap: 20px;
        }
        
        .notes, .terms {
          flex: 1;
          padding: 15px;
          background: #f8f9fa;
          border-radius: 8px;
          border: 1px solid #e9ecef;
        }
        
        .section-subtitle {
          font-size: 12px;
          font-weight: bold;
          color: #111827;
          margin: 0 0 10px 0;
          text-transform: uppercase;
        }
        
        .notes-content, .terms-content {
          font-size: 10px;
          line-height: 1.6;
          color: #666;
          white-space: pre-wrap;
          text-align: justify;
          width: 100%;
          max-width: 100%;
          word-spacing: 0.1em;
          hyphens: auto;
          page-break-inside: avoid;
          orphans: 3;
          widows: 3;
        }

        .terms-content p,
        .terms-content div {
          page-break-inside: avoid;
          margin-bottom: 8px;
        }
        
        .footer { display: none; }
        
        .delivery-info-section {
          margin: 25px 0;
          padding: 20px;
          background: #f8f9fa;
          border-radius: 8px;
          border: 1px solid #e9ecef;
        }

        .delivery-details {
          margin-top: 15px;
        }

        .delivery-row {
          display: flex;
          gap: 20px;
          margin-bottom: 12px;
        }

        .delivery-field {
          flex: 1;
          min-width: 0;
        }

        .delivery-field.full-width {
          flex: 100%;
        }

        .field-label {
          font-size: 10px;
          font-weight: bold;
          color: #111827;
          margin-bottom: 4px;
          text-transform: uppercase;
        }

        .field-value {
          font-size: 11px;
          color: #333;
          line-height: 1.4;
          word-wrap: break-word;
        }

        .signature-section {
          margin: 30px 0 20px 0;
          padding: 20px;
          border-top: 1px solid #e9ecef;
        }

        .signature-row {
          display: flex;
          gap: 40px;
        }

        .signature-box {
          flex: 1;
          text-align: center;
        }

        .signature-label {
          font-size: 11px;
          font-weight: bold;
          color: #111827;
          margin-bottom: 20px;
          text-transform: uppercase;
        }

        .signature-line {
          font-size: 12px;
          font-weight: bold;
          color: #333;
          border-bottom: 1px solid #333;
          margin-bottom: 10px;
          padding-bottom: 5px;
          min-height: 20px;
        }

        .signature-date {
          font-size: 10px;
          color: #666;
        }

        .watermark {
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%) rotate(-45deg);
          font-size: 72px;
          color: rgba(0, 0, 0, 0.06);
          font-weight: bold;
          z-index: -1;
          pointer-events: none;
          text-transform: uppercase;
          letter-spacing: 5px;
        }
        
        @media print {
          body {
            background: white;
          }
          
          .page {
            box-shadow: none;
            margin: 0;
            padding: 0;
          }
          
          .watermark {
            display: ${data.type === 'proforma' ? 'block' : 'none'};
          }
        }
        
        @media screen {
          body {
            background: #f5f5f5;
            padding: 20px;
          }
        }
        \n        .payment-banner {\n          background: transparent;\n          padding: 0;\n          margin: 0 0 10px 0;\n          border-left: none;\n          font-size: 10px;\n          color: #111827;\n          text-align: center;\n          border-radius: 0;\n          font-weight: 600;\n        }\n        \n        .bank-details {\n          position: absolute;\n          left: 20mm;\n          right: 20mm;\n          bottom: 10mm;\n          font-size: 10px;\n          color: #111827;\n          text-align: center;\n          font-weight: 600;\n        }\n        \n        .invoice-terms-section {\n          margin: 30px 0 20px 0;\n          page-break-inside: avoid;\n        }\n        \n        .invoice-terms {\n          width: 100%;\n          padding: 20px;\n          background: #f8f9fa;\n          border-radius: 8px;\n          border: 1px solid #e9ecef;\n          margin-bottom: 20px;\n        }\n        \n        .invoice-bank-details {\n          margin-top: 12px;
          margin-bottom: 0;\n          padding: 15px;\n          background: #f0f0f0;\n          border-radius: 8px;\n          border: 1px solid #ddd;\n          font-size: 10px;\n          color: #111827;\n          text-align: center;\n          font-weight: 600;\n          line-height: 1.4;\n          page-break-inside: avoid;\n        }\n        \n        .quotation-footer {\n          position: absolute;\n          left: 20mm;\n          right: 20mm;\n          bottom: 10mm;\n          font-size: 12px;\n          color: #111827;\n          text-align: center;\n          font-weight: 600;\n          font-style: italic;\n        }\n      </style>
    </head>
    <body>
      <div class="page">
        <!-- Watermark for proforma invoices -->
        ${data.type === 'proforma' ? '<div class="watermark">Proforma</div>' : ''}
        
        <!-- Header Section -->
        <div class="header">
          <div class="header-rows">
            <!-- Row 1: Logo right -->
            <div class="header-row logo-row">
              <div class="logo">
                ${company.logo_url ? `<img src="${company.logo_url}" alt="${company.name} Logo" />` : ''}
              </div>
            </div>

            <!-- Row 2: Parties - Client left, Company details right -->
            <div class="header-row party-row">
              <div class="party-left">
                <div class="client-label">${data.type === 'lpo' ? 'Supplier' : 'Client'}</div>
                <div class="customer-name">${data.customer.name}</div>
                <div class="customer-details">
                  ${data.customer.email ? `${data.customer.email}<br>` : ''}
                  ${data.customer.phone ? `${data.customer.phone}<br>` : ''}
                  ${data.customer.address ? `${data.customer.address}<br>` : ''}
                  ${data.customer.city ? `${data.customer.city}` : ''}
                  ${data.customer.country ? `, ${data.customer.country}` : ''}
                </div>
              </div>
              <div class="party-right">
                <div class="company-details">
                  ${company.tax_number ? `PIN: ${company.tax_number}<br>` : ''}
                  ${company.address ? `${company.address}<br>` : ''}
                  ${company.city ? `${company.city}` : ''}${company.country ? `, ${company.country}` : ''}<br>
                  ${company.phone ? `Tel: ${company.phone}<br>` : ''}
                  ${company.email ? `Email: ${company.email}` : ''}
                </div>
              </div>
            </div>

            <!-- Row 3: Document meta right (dates and amount) -->
            <div class="header-row meta-row">
              <div style="flex:1"></div>
              <div class="document-info">
                <div class="document-details">
                  <table>
                    <tr>
                      <td class="label">${data.type === 'lpo' ? 'Order Date' : 'Date'}:</td>
                      <td class="value">${formatDate(data.date)}</td>
                    </tr>
                    ${data.due_date ? `
                    <tr>
                      <td class="label">${data.type === 'lpo' ? 'Expected Delivery' : 'Due Date'}:</td>
                      <td class="value">${formatDate(data.due_date)}</td>
                    </tr>
                    ` : ''}
                    ${data.valid_until ? `
                    <tr>
                      <td class="label">Valid Until:</td>
                      <td class="value">${formatDate(data.valid_until)}</td>
                    </tr>
                    ` : ''}
                    ${data.lpo_number ? `
                    <tr>
                      <td class="label">LPO No.:</td>
                      <td class="value">${sanitizeAndEscape(data.lpo_number)}</td>
                    </tr>
                    ` : ''}
                    <tr>
                      <td class="label">${data.type === 'receipt' ? 'Amount Paid' : data.type === 'remittance' ? 'Total Payment' : data.type === 'lpo' ? 'Order Total' : 'Amount'}:</td>
                      <td class="value" style="font-weight: bold; color: #111827;">${formatCurrency(data.total_amount)}</td>
                    </tr>
                  </table>
                </div>
              </div>
            </div>

            <!-- Row 4: Document number left -->
            <div class="header-row number-row">
              <div class="document-number">${documentTitle} ${data.number}</div>
            </div>
          </div>
        </div>

        <!-- Delivery Information Section (for delivery notes) -->
        ${data.type === 'delivery' ? `
        <div class="delivery-info-section">
          <div class="section-title">Delivery Information</div>
          <div class="delivery-details">
            <div class="delivery-row">
              ${data.delivery_date ? `
              <div class="delivery-field">
                <div class="field-label">Delivery Date:</div>
                <div class="field-value">${new Date(data.delivery_date).toLocaleDateString()}</div>
              </div>
              ` : ''}
              ${data.delivery_method ? `
              <div class="delivery-field">
                <div class="field-label">Delivery Method:</div>
                <div class="field-value">${data.delivery_method}</div>
              </div>
              ` : ''}
            </div>

            ${data.delivery_address ? `
            <div class="delivery-row">
              <div class="delivery-field full-width">
                <div class="field-label">Delivery Address:</div>
                <div class="field-value">${data.delivery_address}</div>
              </div>
            </div>
            ` : ''}

            <div class="delivery-row">
              ${data.carrier ? `
              <div class="delivery-field">
                <div class="field-label">Carrier:</div>
                <div class="field-value">${data.carrier}</div>
              </div>
              ` : ''}
              ${data.tracking_number ? `
              <div class="delivery-field">
                <div class="field-label">Tracking Number:</div>
                <div class="field-value">${data.tracking_number}</div>
              </div>
              ` : ''}
            </div>

            <div class="delivery-row">
              ${data.delivered_by ? `
              <div class="delivery-field">
                <div class="field-label">Delivered By:</div>
                <div class="field-value">${data.delivered_by}</div>
              </div>
              ` : ''}
              ${data.received_by ? `
              <div class="delivery-field">
                <div class="field-label">Received By:</div>
                <div class="field-value">${data.received_by}</div>
              </div>
              ` : ''}
            </div>
          </div>
        </div>
        ` : ''}

        <!-- Items Section -->
        ${data.items && data.items.length > 0 ? `
        <div class="items-section">
          <table class="items-table">
            <thead>
              <tr>
                ${data.type === 'delivery' ? `
                <th style="width: 5%;">#</th>
                <th style="width: 40%;">Item Description</th>
              <th style="width: 12%;">Ordered Qty</th>
              <th style="width: 8%;">Unit</th>
              <th style="width: 15%;">Delivered Qty</th>
              <th style="width: 10%;">Status</th>
                ` : data.type === 'statement' ? `
                <th style="width: 16%;">LPO DATE</th>
                <th style="width: 20%;">Your LPO</th>
                <th style="width: 20%;">Delivery Note</th>
                <th style="width: 20%;">Invoice No</th>
                <th style="width: 16%;">Amount</th>
                ` : data.type === 'remittance' ? `
                <th style="width: 15%;">Date</th>
                <th style="width: 15%;">Document Type</th>
                <th style="width: 20%;">Document Number</th>
                <th style="width: 16%;">Invoice Amount</th>
                <th style="width: 16%;">Credit Amount</th>
                <th style="width: 18%;">Payment Amount</th>
                ` : `
                <th style="width: 16%;">Item Number</th>
              <th style="width: 20%;">Product Name</th>
              <th style="width: 34%;">Product Description</th>
              <th style="width: 10%;">Units</th>
              <th style="width: 10%;">Unit Price</th>
              <th style="width: 10%;">Line Total</th>
                `}
              </tr>
            </thead>
            <tbody>
              ${data.items.map((item, index) => `
                <tr>
                  ${data.type === 'statement' ? `
                <td>${formatDate((item as any).lpo_date || (item as any).transaction_date)}</td>
                <td class="description-cell">${(item as any).lpo_number || ''}</td>
                <td>${(item as any).delivery_note_number || ''}</td>
                <td>${(item as any).invoice_number || (item as any).reference || ''}</td>
                <td class="amount-cell">${formatCurrency((item as any).amount)}</td>
              ` : data.type === 'remittance' ? `
                  <td>${formatDate((item as any).document_date)}</td>
                  <td>${(item as any).description ? (item as any).description.split(':')[0] : 'Payment'}</td>
                  <td>${(item as any).description ? (item as any).description.split(':')[1] || (item as any).description : ''}</td>
                  <td class="amount-cell">${(item as any).invoice_amount ? formatCurrency((item as any).invoice_amount) : ''}</td>
                  <td class="amount-cell">${(item as any).credit_amount ? formatCurrency((item as any).credit_amount) : ''}</td>
                  <td class="amount-cell" style="font-weight: bold;">${formatCurrency(item.line_total)}</td>
                  ` : `
                  ${data.type === 'delivery' ? `
                  <td class="center">${index + 1}</td>
                  <td>${sanitizeAndEscape(resolveLineItemDescription(item, resolveLineItemName(item, index)))}</td>
                  <td>${formatQuantity((item as any).quantity_ordered ?? (item as any).quantity ?? 0)}</td>
                  <td>${sanitizeAndEscape(resolveLineItemUnit(item))}</td>
                  <td style="font-weight: bold; color: ${(Number((item as any).quantity_delivered ?? (item as any).quantity ?? 0) >= Number((item as any).quantity_ordered ?? 0)) ? '#10B981' : '#F59E0B'};">${formatQuantity((item as any).quantity_delivered ?? (item as any).quantity ?? 0)}</td>
                  <td style="font-size: 10px;">
                    ${(Number((item as any).quantity_delivered ?? (item as any).quantity ?? 0) >= Number((item as any).quantity_ordered ?? 0))
                      ? '<span style="color: #111827; font-weight: bold;">✓ Complete</span>'
                      : '<span style="color: #111827; font-weight: bold;">⚠ Partial</span>'}
                  </td>
                  ` : `
                  <td class="center">${index + 1}</td>
                  <td class="description-cell">${sanitizeAndEscape((item as any).product_name || '')}</td>
                  <td class="description-cell">${sanitizeAndEscape(item.description)}</td>
                  <td class="center">${item.quantity} ${item.unit_of_measure || 'pcs'}</td>
                  <td class="amount-cell">${formatCurrency(item.unit_price)}</td>
                  <td class="amount-cell">${formatCurrency(item.line_total)}</td>
                  `}
                  `}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ` : ''}
        
        <!-- Totals Section (not for delivery notes) -->
        ${data.type !== 'delivery' ? `
        <div class="totals-section">
          <table class="totals-table">
            ${data.subtotal ? `
            <tr class="subtotal-row">
              <td class="label">Subtotal:</td>
              <td class="amount">${formatCurrency(data.subtotal)}</td>
            </tr>
            ` : ''}
            ${data.tax_amount ? `
            <tr>
              <td class="label">Tax Amount:</td>
              <td class="amount">${formatCurrency(data.tax_amount)}</td>
            </tr>
            ` : ''}
            <tr class="total-row">
              <td class="label">${data.type === 'statement' ? 'TOTAL OUTSTANDING:' : 'TOTAL:'}</td>
              <td class="amount">${formatCurrency(data.total_amount)}</td>
            </tr>
            ${data.type === 'invoice' && (data.earned_points || 0) > 0 ? `
            <tr><td class="label">Points earned on this invoice:</td><td class="amount">${data.earned_points}</td></tr>
            ` : ''}
            ${data.type === 'invoice' && (data.total_points || 0) > 0 ? `
            <tr><td class="label">Total points after this invoice:</td><td class="amount">${data.total_points}</td></tr>
            ` : ''}
            ${data.type === 'invoice' && (data.loyalty_credit_amount || 0) > 0 ? `
            <tr><td class="label">Loyalty points credit:</td><td class="amount">${formatCurrency(data.loyalty_credit_amount || 0)}</td></tr>
            ` : ''}
            ${data.type === 'credit_note' && (data.loyalty_points_redeemed || 0) > 0 ? `
            <tr><td class="label">Loyalty points redeemed:</td><td class="amount">${data.loyalty_points_redeemed}</td></tr>
            <tr><td class="label">Loyalty credit value:</td><td class="amount">${formatCurrency(data.loyalty_credit_amount || 0)}</td></tr>
            ` : ''}
            ${(data.type === 'invoice' || data.type === 'proforma') && data.paid_amount !== undefined ? `
            <tr class="payment-info">
              <td class="label">Paid Amount:</td>
              <td class="amount" style="color: #111827;">${formatCurrency(data.paid_amount || 0)}</td>
            </tr>
            <tr class="balance-info">
              <td class="label" style="font-weight: bold;">Balance Due:</td>
              <td class="amount" style="font-weight: bold; color: #111827;">${formatCurrency(data.balance_due || 0)}</td>
            </tr>
            ` : ''}
          </table>
          ${data.type !== 'invoice' && data.type !== 'proforma' && data.currency_code === 'USD' && Number.isFinite(data.exchange_rate) && data.exchange_rate > 0 ? `
          <div style="margin-top: 12px; padding: 8px; background: #dbeafe; border: 1px solid #60a5fa; border-radius: 4px; font-size: 11px; color: #1e40af;">
            ℹ️ Created at rate: 1 USD = ${data.exchange_rate.toFixed(2)} KES (on ${data.fx_date ? new Date(data.fx_date).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'N/A'})
          </div>
          ` : ''}
        </div>
        ` : ''}

        <!-- Signature Section (for delivery notes) -->
        ${data.type === 'delivery' ? `
        <div class="signature-section">
          <div class="signature-row">
            <div class="signature-box">
              <div class="signature-label">Delivered By:</div>
              <div class="signature-line">${data.delivered_by || '_________________________'}</div>
              <div class="signature-date">Date: ${data.delivery_date ? new Date(data.delivery_date).toLocaleDateString() : '__________'}</div>
            </div>
            <div class="signature-box">
              <div class="signature-label">Received By:</div>
              <div class="signature-line">${data.received_by || '_________________________'}</div>
              <div class="signature-date">Date: __________</div>
            </div>
          </div>
        </div>
        ` : ''}

        ${''}

        <!-- Terms Section (for invoices and proformas) -->
        ${data.terms_and_conditions && (data.type === 'invoice' || data.type === 'proforma') ? `
        <div class="invoice-terms-section" style="page-break-inside: avoid;">
          <div class="invoice-terms">
            <div class="section-subtitle">Terms & Conditions</div>
        <div class="terms-content">${sanitizeAndEscape(data.terms_and_conditions || '')}</div>
          </div>
        </div>
        ` : ''}

        <!-- QR code between Terms and Bank details -->
        ${(data.type === 'invoice' || data.type === 'proforma') ? `
        <div class="invoice-qr">
          <img src="https://cdn.builder.io/api/v1/image/assets%2Fff37486b4b4c4842b23aee857d4320a5%2Fe5bd57bc8bd94893b0fe529520b36c3f?format=webp&width=800" alt="Invoice QR Code" />
        </div>
        <div class="invoice-bank-details">
          <div class="bank-line"><strong>MAKE ALL PAYMENTS THROUGH BIOLEGEND SCIENTIFIC LTD:</strong></div>
          <div class="bank-line">-KCB RIVER ROAD BRANCH NUMBER: 1216348367 - SWIFT CODE; KCBLKENX - BANK CODE; 01 - BRANCH CODE; 114</div>
          <div class="bank-line">-ABSA BANK KENYA PLC: THIKA ROAD MALL BRANCH, ACC: 2051129930, BRANCH CODE; 024, SWIFT CODE; BARCKENX</div>
          <div class="bank-line">-NCBA BANK KENYA PLC: THIKA ROAD MALL (TRM) BRANCH, ACC: 1007470556, BANK CODE: 000, BRANCH CODE; 07, SWIFT CODE: CBAFKENX</div>
          <div class="bank-line">-KCB BANK KENYA LTD, BIOLEGEND SCIENTIFIC LTD USD ACCOUNT NUMBER: 1344239218 - SWIFT CODE; KCBLKENX - BANK CODE; 01</div>
        </div>
        ` : ''}


      </div>
    </body>
    </html>
  `;

  printWindow.document.write(htmlContent);
  printWindow.document.close();

  // Wait for content to load before printing
  printWindow.onload = () => {
    setTimeout(() => {
      printWindow.print();
    }, 500);
  };

  // Fallback if onload doesn't fire
  setTimeout(() => {
    if (printWindow && !printWindow.closed) {
      printWindow.print();
    }
  }, 1000);

  return printWindow;
};

// Direct download using html2canvas + jsPDF while preserving the exact HTML/CSS design
export const generatePDFDownload = async (data: DocumentData) => {
  const html = buildDocumentHTML(data);

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.left = '-10000px';
  iframe.style.top = '0';
  iframe.style.width = '210mm';
  iframe.style.height = '297mm';
  iframe.srcdoc = html;
  document.body.appendChild(iframe);

  await new Promise<void>((resolve) => {
    iframe.onload = () => setTimeout(resolve, 400); // allow images to load
  });

  const pageEl = iframe.contentDocument?.querySelector('.page') as HTMLElement;
  if (!pageEl) {
    document.body.removeChild(iframe);
    throw new Error('Failed to render PDF content');
  }

  // Measure Terms section position to force page break before it (for invoice/proforma)
  const termsEl = iframe.contentDocument?.querySelector('.invoice-terms-section') as HTMLElement | null;
  const pageRect = (pageEl as HTMLElement).getBoundingClientRect();
  const termsTopCssPx = termsEl ? termsEl.getBoundingClientRect().top - pageRect.top : null;

  const canvas = await html2canvas(pageEl, { scale: 2, useCORS: true, backgroundColor: '#ffffff' });

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();

  // Footer reservation (mm) for types that require a persistent bottom footer
  const footerReserveMm = (data.type === 'quotation') ? 18 : 0; // only quotations use reserved footer space

  // Helper to draw footer on each page
  const drawFooter = (pageIndex: number) => {
    if (data.type !== 'quotation' && data.type !== 'invoice' && data.type !== 'proforma') return;
    const marginMm = 20;
    const maxWidth = pageWidth - marginMm * 2;
    const text = data.type === 'quotation'
      ? 'We trust that you will look at this quote satisfactorily........, looking forward to the order. Thank you for Your business!'
      : data.type === 'invoice'
      ? ''
      : 'This is a proforma invoice. Payment confirms order. Thank you for your business.';
    pdf.setFont('helvetica', 'italic');
    pdf.setFontSize(10);
    pdf.setTextColor(17, 24, 39);
    const lines = pdf.splitTextToSize(text, maxWidth) as string[];
    const lineHeight = 4;
    const yBottom = pageHeight - 10; // 10mm from bottom baseline
    const yTop = yBottom - (lines.length - 1) * lineHeight;
    pdf.text(lines as any, marginMm, yTop, { align: 'left' });
  };

  // Convert canvas to pages
  const imgWidth = pageWidth;
  const imgHeight = (canvas.height * imgWidth) / canvas.width;
  const pageHeightPx = (canvas.width * pageHeight) / imgWidth; // pixel height per PDF page at the chosen scale

  // Add safe top/bottom margins and try to avoid splitting through text
  const topMarginMm = 8; // visible white margin at top of each PDF page
  const bottomMarginMmBase = 8; // visible white margin at bottom of each PDF page
  const bottomMarginMm = bottomMarginMmBase + footerReserveMm; // reserve footer space
  const pxPerMm = canvas.width / imgWidth;
  const topMarginPx = Math.round(topMarginMm * pxPerMm);
  const bottomMarginPx = Math.round(bottomMarginMm * pxPerMm);
  const innerPageHeightPx = Math.floor(pageHeightPx - topMarginPx - bottomMarginPx);

  if (imgHeight <= (pageHeight - topMarginMm - bottomMarginMm)) {
    const imgData = canvas.toDataURL('image/png');
    const h = (canvas.height * imgWidth) / canvas.width;
    pdf.addImage(imgData, 'PNG', 0, topMarginMm, imgWidth, h);
    // Clear footer area and draw footer
    if (footerReserveMm > 0) {
      pdf.setFillColor(255, 255, 255);
      pdf.rect(0, pageHeight - footerReserveMm - bottomMarginMmBase, pageWidth, footerReserveMm + bottomMarginMmBase, 'F');
      drawFooter(1);
    }
  } else {
    let renderedY = 0;
    const pages: { dataUrl: string; pxHeight: number }[] = [];
    const ctxAll = canvas.getContext('2d');

    const isWhiteRow = (y: number) => {
      if (!ctxAll) return false;
      const stepX = Math.max(10, Math.floor(canvas.width / 100));
      let white = 0; let count = 0;
      for (let x = 0; x < canvas.width; x += stepX) {
        const d = ctxAll.getImageData(x, y, 1, 1).data;
        if (d[0] > 245 && d[1] > 245 && d[2] > 245) white++;
        count++;
      }
      return white / Math.max(1, count) > 0.9;
    };

    const findBreak = (start: number, height: number) => {
      const target = start + height;
      const SEARCH = 24; // px around target to find a whitespace seam
      for (let dy = 0; dy <= SEARCH; dy++) {
        const up = target - dy;
        if (up > start + 10 && isWhiteRow(up)) return up;
        const down = target + dy;
        if (down < canvas.height - 1 && isWhiteRow(down)) return down;
      }
      return Math.min(target, canvas.height);
    };

    // Compute scale from CSS px to canvas px
    const scalePx = canvas.width / (pageEl as HTMLElement).clientWidth;
    const rowBounds = Array.from(pageEl.querySelectorAll('.items-table tbody tr')).map(row => {
      const rect = row.getBoundingClientRect();
      return {
        top: Math.round((rect.top - pageRect.top) * scalePx),
        bottom: Math.round((rect.bottom - pageRect.top) * scalePx),
      };
    });
    const termsTopCanvasPx = termsTopCssPx != null ? Math.round(termsTopCssPx * scalePx) : null;

    const findContentBreak = (start: number, height: number) => {
      const target = start + height;
      const crossingRow = rowBounds.find(row => row.top < target && row.bottom > target);
      if (crossingRow) {
        const previousRowBottom = rowBounds
          .map(row => row.bottom)
          .filter(bottom => bottom > start + 10 && bottom <= crossingRow.top)
          .pop();
        if (previousRowBottom !== undefined) return previousRowBottom;
      }
      return findBreak(start, height);
    };

    while (renderedY < canvas.height) {
      let breakY = findContentBreak(renderedY, innerPageHeightPx);

      // Force a break exactly before Terms section so it starts on a fresh page,
      // but only if there is a meaningful amount of content before the terms.
      if (
        (data.type === 'invoice' || data.type === 'proforma') &&
        termsTopCanvasPx != null
      ) {
        const preTermsHeight = termsTopCanvasPx - renderedY;
        const hasRoomBeforeTerms = preTermsHeight > (innerPageHeightPx * 0.15); // at least 15% of a page
        const wouldSplitThisSlice = termsTopCanvasPx > renderedY + 10 && termsTopCanvasPx < breakY - 10;
        if (wouldSplitThisSlice && hasRoomBeforeTerms) {
          breakY = findContentBreak(renderedY, preTermsHeight);
        }
      }

      const sliceHeight = Math.min(innerPageHeightPx, canvas.height - renderedY, breakY - renderedY);

      // If the remaining slice is too small, stop to avoid blank trailing page
      if (sliceHeight <= 2) break;

      const pageCanvas = document.createElement('canvas');
      pageCanvas.width = canvas.width;
      pageCanvas.height = sliceHeight;
      const ctx = pageCanvas.getContext('2d');
      if (!ctx) break;
      ctx.drawImage(canvas, 0, renderedY, canvas.width, sliceHeight, 0, 0, pageCanvas.width, pageCanvas.height);

      // Detect near-empty slices and skip them
      const stepX = Math.max(10, Math.floor(pageCanvas.width / 100));
      const stepY = Math.max(10, Math.floor(pageCanvas.height / 100));
      let white = 0; let count = 0;
      for (let y = 0; y < pageCanvas.height; y += stepY) {
        for (let x = 0; x < pageCanvas.width; x += stepX) {
          const d = ctx.getImageData(x, y, 1, 1).data;
          if (d[0] > 245 && d[1] > 245 && d[2] > 245) white++;
          count++;
        }
      }
      const whiteRatio = white / Math.max(1, count);
      const isTinySlice = sliceHeight < Math.floor(innerPageHeightPx * 0.2);
      const isBlankish = whiteRatio > 0.985;
      const shouldSkip = isBlankish || (isTinySlice && whiteRatio > 0.95);

      if (!shouldSkip) {
        pages.push({ dataUrl: pageCanvas.toDataURL('image/png'), pxHeight: sliceHeight });
      }
      renderedY += sliceHeight;
    }

    // Render pages with visible margins and reserved footer area
    pages.forEach((page, idx) => {
      if (idx > 0) pdf.addPage();
      const h = (page.pxHeight * imgWidth) / canvas.width; // map cropped height to mm
      pdf.addImage(page.dataUrl, 'PNG', 0, topMarginMm, imgWidth, h);
      if (footerReserveMm > 0) {
        pdf.setFillColor(255, 255, 255);
        pdf.rect(0, pageHeight - footerReserveMm - bottomMarginMmBase, pageWidth, footerReserveMm + bottomMarginMmBase, 'F');
        drawFooter(idx + 1);
      }
    });
  }

  const documentTitle = data.type === 'proforma' ? 'Proforma_Invoice' :
                        data.type === 'credit_note' ? 'Credit_Note' :
                        data.type === 'delivery' ? 'Delivery_Note' :
                        data.type === 'statement' ? 'Customer_Statement' :
                        data.type === 'receipt' ? 'Payment_Receipt' :
                        data.type === 'remittance' ? 'Remittance_Advice' :
                        data.type === 'lpo' ? 'Purchase_Order' :
                        data.type.charAt(0).toUpperCase() + data.type.slice(1);

  pdf.save(`${documentTitle}_${data.number}.pdf`);
  document.body.removeChild(iframe);
  return pdf;
};

// Specific function for invoice PDF generation
export const downloadInvoicePDF = async (invoice: any, documentType: 'INVOICE' | 'PROFORMA' = 'INVOICE', company?: CompanyDetails, currentRate: number = 1) => {
  let invoiceItems = invoice.invoice_items;

  if (!invoiceItems || invoiceItems.length === 0) {
    try {
      const { data, error } = await supabase
        .from('invoice_items')
        .select(`
          id,
          invoice_id,
          product_id,
          product_name,
          description,
          quantity,
          unit_price,
          discount_before_vat,
          tax_percentage,
          tax_amount,
          tax_inclusive,
          line_total,
          sort_order,
          products(id, name, description, product_code, unit_of_measure)
        `)
        .eq('invoice_id', invoice.id);

      if (!error && data) {
        invoiceItems = data;
      }
    } catch (err) {
      console.error('Error fetching invoice items:', err);
    }
  }

  // PROFORMA safety net: line items often arrive without a resolvable product name
  // (the list query does not always join products). Re-query proforma_items so the
  // PDF shows real product names instead of "Item 1", "Item 2", ...
  if (documentType === 'PROFORMA' && invoice.id) {
    const missingNameItems = (invoiceItems || []).filter(
      (item: any) => !toTrimmedString(item?.product_name) && !toTrimmedString(item?.products?.name)
    );

    if (missingNameItems.length > 0) {
      try {
        const { data: proformaRows, error: proformaError } = await supabase
          .from('proforma_items')
          .select(
            `
            id,
            proforma_id,
            product_id,
            product_name,
            description,
            quantity,
            unit_price,
            discount_percentage,
            discount_amount,
            tax_percentage,
            tax_amount,
            tax_inclusive,
            line_total,
            products(id, name, description, product_code, unit_of_measure)
          `
          )
          .eq('proforma_id', invoice.id);

        if (!proformaError && proformaRows && proformaRows.length > 0) {
          const rowsById = new Map<string, any>(proformaRows.map((row: any) => [String(row.id), row]));
          invoiceItems = invoiceItems.map((item: any) => {
            const match = item?.id ? rowsById.get(String(item.id)) : undefined;
            return match ? { ...item, ...match } : item;
          });
        }
      } catch (proformaErr) {
        console.warn('Proforma item re-fetch failed:', proformaErr);
      }
    }
  }

  const invoiceCurrencyCode = invoice.currency_code === 'USD' || invoice.currency_code === 'KES' ? invoice.currency_code : (Number(invoice.exchange_rate) && Number(invoice.exchange_rate) !== 1 ? 'USD' : 'KES');
  const invoiceRate = Number.isFinite(invoice.exchange_rate) ? invoice.exchange_rate : currentRate;

  const documentData: DocumentData = {
    type: documentType === 'PROFORMA' ? 'proforma' : 'invoice',
    number: invoice.invoice_number,
    date: invoice.invoice_date,
    due_date: invoice.due_date,
    lpo_number: invoice.lpo_number,
    company: company, // Pass company details
    customer: {
      name: invoice.customers?.name || 'Unknown Customer',
      email: invoice.customers?.email,
      phone: invoice.customers?.phone,
      address: invoice.customers?.address,
      city: invoice.customers?.city,
      country: invoice.customers?.country,
    },
    items: invoiceItems?.map((item: any, index: number) => {
      const quantity = Number(item.quantity || 0);
      const unitPrice = Number(item.unit_price || 0);
      const taxAmount = Number(item.tax_amount || 0);
      const discountAmount = Number(item.discount_amount || 0);
      const computedLineTotal = quantity * unitPrice - discountAmount + taxAmount;
      const productName = resolveLineItemName(item, index);
      const description = resolveLineItemDescription(item, productName);

      return {
        product_code: resolveLineItemCode(item),
        product_name: productName,
        description,
        quantity: quantity,
        unit_price: normalizeInvoiceAmount(unitPrice, invoiceCurrencyCode, invoiceRate, invoiceCurrencyCode, currentRate),
        discount_percentage: Number(item.discount_percentage || 0),
        discount_before_vat: Number(item.discount_before_vat || 0),
        discount_amount: normalizeInvoiceAmount(discountAmount, invoiceCurrencyCode, invoiceRate, invoiceCurrencyCode, currentRate),
        tax_percentage: Number(item.tax_percentage || 0),
        tax_amount: normalizeInvoiceAmount(taxAmount, invoiceCurrencyCode, invoiceRate, invoiceCurrencyCode, currentRate),
        tax_inclusive: item.tax_inclusive || false,
        line_total: normalizeInvoiceAmount(Number(item.line_total ?? computedLineTotal), invoiceCurrencyCode, invoiceRate, invoiceCurrencyCode, currentRate),
        unit_of_measure: resolveLineItemUnit(item),
      };
    }) || [],
    subtotal: normalizeInvoiceAmount(invoice.subtotal, invoiceCurrencyCode, invoiceRate, invoiceCurrencyCode, currentRate),
    tax_amount: normalizeInvoiceAmount(invoice.tax_amount, invoiceCurrencyCode, invoiceRate, invoiceCurrencyCode, currentRate),
    total_amount: normalizeInvoiceAmount(invoice.total_amount, invoiceCurrencyCode, invoiceRate, invoiceCurrencyCode, currentRate),
    paid_amount: normalizeInvoiceAmount(invoice.paid_amount || 0, invoiceCurrencyCode, invoiceRate, invoiceCurrencyCode, currentRate),
    balance_due: normalizeInvoiceAmount(invoice.balance_due || (invoice.total_amount - (invoice.paid_amount || 0)), invoiceCurrencyCode, invoiceRate, invoiceCurrencyCode, currentRate),
    earned_points: Number(invoice.earned_points || 0),
    total_points: Number(invoice.total_points || 0),
    loyalty_credit_amount: normalizeInvoiceAmount(invoice.loyalty_credit_amount || 0, invoiceCurrencyCode, invoiceRate, invoiceCurrencyCode, currentRate),
    notes: invoice.notes,
    currency_code: invoiceCurrencyCode,
    exchange_rate: invoice.exchange_rate,
    fx_date: invoice.fx_date,
    terms_and_conditions: (documentType === 'INVOICE' || documentType === 'PROFORMA') ? `Terms
1. PAYMENT.
Payment terms are cash on delivery, unless credit terms are established at the Seller��s sole discretion. Buyer agrees to pay Seller cost of collection of overdue invoices, including reasonable attorney���s fees. Net 30 days on all credit invoices or “Month Following invoice”. In addition, Buyer shall pay all sales, use, customs, excise or other taxes presently or hereafter payable in regards to this transaction, and Buyer shall reimburse Seller for any such taxes or charges paid by BIOLEGEND SCIENTIFIC LTD (hereafter "Seller."). Including all withholding taxes which should be remitted immediately upon payments.
2. PAYMENT, PRICE, TRANSPORTATION
Seller shall have the continuing right to approve Buyer’s credit. Seller may at any time demand advance payment, additional security or guarantee of prompt payment. If Buyer refuses to give the payment, security or guarantee demanded, Seller may terminate the Agreement, refuse to deliver any undelivered goods and Buyer shall immediately become liable to Seller for the unpaid price of all goods delivered & for damages. Buyer agrees to pay Seller cost of collection of overdue invoices, including reasonable attorney’s fees incurred by Seller in collecting said sums.
3. SERVICE CHARGE AND INTEREST
A service charge of 3% of the total invoice cost per month will be made on past due accounts unless otherwise agreed in writing by both parties.
4. FORCE MAJEURE
Seller shall not be liable for any damages resulting from: any delay or failure of performance arising from any cause not reasonably within Seller’s control; accidents to, breakdowns or mechanical failure of machinery or equipment, however caused; strikes or other labor troubles, shortage of labor, transportation, raw materials, energy sources, or failure of usual means of supply; fire; flood; war, declared or undeclared; insurrection; riots; acts of God or the public enemy; or priorities, allocations or limitations or other acts required or requested by Federal, State or local governments or any of their sub-divisions, bureaus or agencies. Seller may, at its option, cancel this Agreement or delay performance hereunder for any period reasonably necessary due to any of the foregoing, during which time this Agreement shall remain in full force and effect. Seller shall have the further right to then allocate its available goods between its own uses and its customers in such manner as Seller may consider equitable.
5. INDEMINITY
Buyer shall indemnify and hold Seller harmless from and against any and all claims, demands, lawsuits, damages, liabilities, costs and expenses (including attorney’s fees), incurred by reason of any injury to or death of any person, or damage to any property, resulting from or arising out of any act, error, omission, negligence, or misconduct by Buyer in connection with the goods sold hereunder.
6. ANY OTHER TERMS AND CONDITIONS....` : invoice.terms_and_conditions,
  };

  return generatePDFDownload(documentData);
};

// Function for credit note PDF generation (uses same format as quotation)
export const downloadCreditNotePDF = async (creditNote: any, company?: CompanyDetails, currentRate: number = 1) => {
  const creditNoteCurrencyCode = creditNote.currency_code === 'USD' || creditNote.currency_code === 'KES' ? creditNote.currency_code : (Number(creditNote.exchange_rate) && Number(creditNote.exchange_rate) !== 1 ? 'USD' : 'KES');
  const creditNoteRate = Number.isFinite(creditNote.exchange_rate) ? creditNote.exchange_rate : currentRate;

  const documentData: DocumentData = {
    type: 'credit_note',
    number: creditNote.credit_note_number,
    date: creditNote.credit_note_date,
    company: company, // Pass company details
    currency_code: creditNoteCurrencyCode,
    exchange_rate: creditNote.exchange_rate,
    fx_date: creditNote.fx_date,
    customer: {
      name: creditNote.customers?.name || 'Unknown Customer',
      email: creditNote.customers?.email,
      phone: creditNote.customers?.phone,
      address: creditNote.customers?.address,
      city: creditNote.customers?.city,
      country: creditNote.customers?.country,
    },
    items: creditNote.credit_note_items?.map((item: any, index: number) => {
      const quantity = Number(item.quantity || 0);
      const unitPrice = Number(item.unit_price || 0);
      const taxAmount = Number(item.tax_amount || 0);
      const discountAmount = Number(item.discount_amount || 0);
      const computedLineTotal = quantity * unitPrice - discountAmount + taxAmount;
      const productName = resolveLineItemName(item, index);
      const description = resolveLineItemDescription(item, productName);

      return {
        product_code: resolveLineItemCode(item),
        product_name: productName,
        description,
        quantity: quantity,
        unit_price: normalizeInvoiceAmount(unitPrice, creditNoteCurrencyCode, creditNoteRate, creditNoteCurrencyCode, currentRate),
        discount_percentage: Number(item.discount_percentage || 0),
        discount_amount: normalizeInvoiceAmount(discountAmount, creditNoteCurrencyCode, creditNoteRate, creditNoteCurrencyCode, currentRate),
        tax_percentage: Number(item.tax_percentage || 0),
        tax_amount: normalizeInvoiceAmount(taxAmount, creditNoteCurrencyCode, creditNoteRate, creditNoteCurrencyCode, currentRate),
        tax_inclusive: item.tax_inclusive || false,
        line_total: normalizeInvoiceAmount(Number(item.line_total ?? computedLineTotal), creditNoteCurrencyCode, creditNoteRate, creditNoteCurrencyCode, currentRate),
        unit_of_measure: resolveLineItemUnit(item),
      };
    }) || [],
    subtotal: normalizeInvoiceAmount(creditNote.subtotal, creditNoteCurrencyCode, creditNoteRate, creditNoteCurrencyCode, currentRate),
    tax_amount: normalizeInvoiceAmount(creditNote.tax_amount, creditNoteCurrencyCode, creditNoteRate, creditNoteCurrencyCode, currentRate),
    total_amount: normalizeInvoiceAmount(creditNote.total_amount, creditNoteCurrencyCode, creditNoteRate, creditNoteCurrencyCode, currentRate),
    loyalty_points_redeemed: Number(creditNote.loyalty_points_redeemed || 0),
    loyalty_credit_amount: normalizeInvoiceAmount(creditNote.loyalty_credit_amount || 0, creditNoteCurrencyCode, creditNoteRate, creditNoteCurrencyCode, currentRate),
    notes: creditNote.notes,
    terms_and_conditions: creditNote.terms_and_conditions,
  };

  return generatePDFDownload(documentData);
};

// Function for quotation PDF generation
export const downloadQuotationPDF = async (quotation: any, company?: CompanyDetails, currentRate: number = 1) => {
  let quotationItems = quotation.quotation_items;

  console.log(`[PDF] downloadQuotationPDF called for quotation ${quotation.quotation_number}`, {
    hasQuotationItems: !!quotationItems,
    itemCount: quotationItems?.length || 0,
    firstItem: quotationItems?.[0]
  });

  if (!quotationItems || quotationItems.length === 0) {
    try {
      console.log(`[PDF] Fetching quotation items from database for ${quotation.id}`);
      const { data, error } = await supabase
        .from('quotation_items')
        .select(`
          id,
          quotation_id,
          product_id,
          product_name,
          description,
          quantity,
          unit_price,
          discount_percentage,
          tax_percentage,
          tax_amount,
          tax_inclusive,
          line_total,
          sort_order,
          products(id, name, description, product_code, unit_of_measure)
        `)
        .eq('quotation_id', quotation.id);

      if (!error && data) {
        console.log(`[PDF] Fetched ${data.length} quotation items from database`);
        quotationItems = data;
      } else {
        console.error(`[PDF] Error fetching quotation items:`, error);
      }
    } catch (err) {
      console.error('Error fetching quotation items:', err);
    }
  } else {
    console.log(`[PDF] Using quotation_items from quotation object:`, {
      itemCount: quotationItems.length,
      items: quotationItems.map((item: any, idx: number) => ({
        index: idx,
        product_name: item.product_name,
        has_products_relationship: !!item.products,
        products_name: item.products?.name
      }))
    });
  }

  const quotationCurrencyCode = quotation.currency_code === 'USD' || quotation.currency_code === 'KES' ? quotation.currency_code : (Number(quotation.exchange_rate) && Number(quotation.exchange_rate) !== 1 ? 'USD' : 'KES');
  const quotationRate = Number.isFinite(quotation.exchange_rate) ? quotation.exchange_rate : currentRate;

  const documentData: DocumentData = {
    type: 'quotation',
    number: quotation.quotation_number,
    date: quotation.quotation_date,
    valid_until: quotation.valid_until,
    company: company, // Pass company details
    currency_code: quotationCurrencyCode,
    exchange_rate: quotation.exchange_rate,
    fx_date: quotation.fx_date,
    customer: {
      name: quotation.customers?.name || 'Unknown Customer',
      email: quotation.customers?.email,
      phone: quotation.customers?.phone,
      address: quotation.customers?.address,
      city: quotation.customers?.city,
      country: quotation.customers?.country,
    },
    items: quotationItems?.map((item: any, index: number) => {
      const quantity = Number(item.quantity || 0);
      const unitPrice = Number(item.unit_price || 0);
      const taxAmount = Number(item.tax_amount || 0);
      const discountAmount = Number(item.discount_amount || 0);
      const computedLineTotal = quantity * unitPrice - discountAmount + taxAmount;
      const productName = resolveLineItemName(item, index);
      const description = resolveLineItemDescription(item, productName);

      return {
        product_code: resolveLineItemCode(item),
        product_name: productName,
        description,
        quantity: quantity,
        unit_price: unitPrice,
        discount_percentage: Number(item.discount_percentage || 0),
        discount_amount: discountAmount,
        tax_percentage: Number(item.tax_percentage || 0),
        tax_amount: taxAmount,
        tax_inclusive: item.tax_inclusive || false,
        line_total: Number(item.line_total ?? computedLineTotal),
        unit_of_measure: resolveLineItemUnit(item),
      };
    }) || [],
    subtotal: quotation.subtotal,
    tax_amount: quotation.tax_amount,
    total_amount: quotation.total_amount,
    notes: quotation.notes,
    terms_and_conditions: quotation.terms_and_conditions,
  };

  return generatePDFDownload(documentData);
};

// Function for generating customer statement PDF
export const generateCustomerStatementPDF = async (customer: any, invoices: any[], payments: any[], statementData?: any, company?: CompanyDetails, deliveryNotes?: any[]) => {
  const today = new Date();
  const statementDate = statementData?.statement_date || today.toISOString().split('T')[0];
  const { data: redemptions, error: redemptionsError } = await supabase
    .from('loyalty_redemptions')
    .select('id, invoice_id, credit_note_id, points_redeemed, kes_value, created_at, status')
    .eq('customer_id', customer.id)
    .eq('status', 'completed')
    .lte('created_at', `${statementDate}T23:59:59.999Z`);
  if (redemptionsError && !['42P01', 'PGRST205'].includes(redemptionsError.code || '')) throw redemptionsError;
  const completedRedemptions = redemptions || [];
  const { data: creditNotes, error: creditNotesError } = await supabase
    .from('credit_notes')
    .select('id, credit_note_number, credit_note_date, total_amount, balance, status, loyalty_points_redeemed')
    .eq('customer_id', customer.id)
    .neq('status', 'cancelled')
    .lte('credit_note_date', statementDate);
  if (creditNotesError && !['42P01', 'PGRST205'].includes(creditNotesError.code || '')) throw creditNotesError;
  const invoiceOutstanding = (inv: any) => Number(inv.balance_due ?? ((inv.total_amount || 0) - (inv.paid_amount || 0) - (inv.loyalty_credit_amount || 0)));

  // Calculate outstanding amounts from the invoice balance, which already includes loyalty credits.
  const totalOutstanding = invoices.reduce((sum, inv) => sum + invoiceOutstanding(inv), 0) - (creditNotes || []).reduce((sum, note) => sum + Number(note.balance || 0), 0);

  // Calculate aging buckets
  const current = invoices.filter(inv => {
    const dueDate = new Date(inv.due_date);
    const daysOverdue = Math.floor((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
    return daysOverdue <= 0 && invoiceOutstanding(inv) > 0;
  }).reduce((sum, inv) => sum + invoiceOutstanding(inv), 0);

  const days30 = invoices.filter(inv => {
    const dueDate = new Date(inv.due_date);
    const daysOverdue = Math.floor((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
    return daysOverdue > 0 && daysOverdue <= 30 && invoiceOutstanding(inv) > 0;
  }).reduce((sum, inv) => sum + invoiceOutstanding(inv), 0);

  const days60 = invoices.filter(inv => {
    const dueDate = new Date(inv.due_date);
    const daysOverdue = Math.floor((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
    return daysOverdue > 30 && daysOverdue <= 60 && invoiceOutstanding(inv) > 0;
  }).reduce((sum, inv) => sum + invoiceOutstanding(inv), 0);

  const days90 = invoices.filter(inv => {
    const dueDate = new Date(inv.due_date);
    const daysOverdue = Math.floor((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
    return daysOverdue > 60 && daysOverdue <= 90 && invoiceOutstanding(inv) > 0;
  }).reduce((sum, inv) => sum + invoiceOutstanding(inv), 0);

  const over90 = invoices.filter(inv => {
    const dueDate = new Date(inv.due_date);
    const daysOverdue = Math.floor((today.getTime() - dueDate.getTime()) / (1000 * 60 * 60 * 24));
    return daysOverdue > 90 && invoiceOutstanding(inv) > 0;
  }).reduce((sum, inv) => sum + invoiceOutstanding(inv), 0);

  // Build quick lookup for delivery notes by invoice id
  const dnByInvoiceId = new Map((deliveryNotes || []).map((d: any) => [d.invoice_id, (d.delivery_number || d.delivery_note_number || '')]));

  // Create all transactions (invoices and payments) with running balance
  const allTransactions = [
    // Add all invoices as debits
    ...invoices.map(inv => ({
      date: inv.invoice_date,
      type: 'invoice',
      reference: inv.invoice_number,
      description: `Invoice ${inv.invoice_number}`,
      debit: inv.total_amount || 0,
      credit: 0,
      due_date: inv.due_date,
      lpo_number: inv.lpo_number || '',
      invoice_number: inv.invoice_number || '',
      delivery_note_number: dnByInvoiceId.get(inv.id) || '',
      lpo_date: inv.lpo_date || inv.invoice_date
    })),
    // Add all payments as credits
    ...(creditNotes || []).map(note => ({
      date: note.credit_note_date,
      type: 'credit_note',
      reference: note.credit_note_number,
      description: `Credit Note ${note.credit_note_number}${Number(note.loyalty_points_redeemed || 0) > 0 ? ` (${note.loyalty_points_redeemed} points)` : ''}`,
      debit: 0,
      credit: Number(note.total_amount || 0),
      due_date: null,
      lpo_number: '',
      invoice_number: '',
      delivery_note_number: '',
      lpo_date: note.credit_note_date,
      amount: -Number(note.total_amount || 0)
    })),
    ...payments.map(pay => ({
      date: pay.payment_date,
      type: 'payment',
      reference: pay.payment_number || pay.id || 'PMT',
      description: `Payment - ${pay.method || 'Cash'}`,
      debit: 0,
      credit: pay.amount || 0,
      due_date: null,
      lpo_number: '',
      invoice_number: '',
      delivery_note_number: '',
      lpo_date: pay.payment_date,
      amount: -Number(pay.amount || 0)
    })),
    ...completedRedemptions.filter(redemption => Number(redemption.kes_value || 0) > 0).map(redemption => ({
      date: redemption.created_at,
      type: 'loyalty_redemption',
      reference: redemption.id,
      description: `Loyalty points redeemed (${redemption.points_redeemed} points)`,
      debit: 0,
      credit: Number(redemption.kes_value || 0),
      due_date: null,
      lpo_number: '',
      invoice_number: invoices.find(inv => inv.id === redemption.invoice_id)?.invoice_number || '',
      delivery_note_number: '',
      lpo_date: redemption.created_at,
      amount: -Number(redemption.kes_value || 0)
    }))
  ];

  // Sort by date
  allTransactions.sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  // Calculate running balance
  let runningBalance = 0;
  const statementItems = allTransactions.map((transaction, index) => {
    runningBalance += transaction.debit - transaction.credit;

    return {
      description: transaction.description,
      quantity: 1,
      unit_price: Number(transaction.debit || transaction.credit || 0),
      tax_percentage: 0,
      tax_amount: 0,
      tax_inclusive: false,
      line_total: Number(runningBalance),
      balance: Number(runningBalance),
      transaction_date: transaction.date,
      transaction_type: transaction.type,
      reference: transaction.reference,
      debit: Number(transaction.debit || 0),
      credit: Number(transaction.credit || 0),
      amount: Number((transaction as any).amount !== undefined ? (transaction as any).amount : (transaction.debit || 0) - (transaction.credit || 0)),
      invoice_number: (transaction as any).invoice_number || '',
      delivery_note_number: (transaction as any).delivery_note_number || '',
      due_date: transaction.due_date,
      days_overdue: transaction.due_date ? Math.max(0, Math.floor((today.getTime() - new Date(transaction.due_date).getTime()) / (1000 * 60 * 60 * 24))) : 0,
      lpo_number: (transaction as any).lpo_number
    };
  });

  // Calculate final balance from last transaction
  const finalBalance = statementItems.length > 0 ? statementItems[statementItems.length - 1].line_total : 0;

  const documentData: DocumentData = {
    type: 'statement', // Use statement type for proper formatting
    number: `STMT-${customer.customer_code || customer.id}-${statementDate}`,
    date: statementDate,
    company: company, // Pass company details
    currency_code: 'KES', // Customer statements default to KES (company currency)
    customer: {
      name: customer.name,
      email: customer.email,
      phone: customer.phone,
      address: customer.address,
      city: customer.city,
      country: customer.country,
    },
    items: statementItems,
    subtotal: finalBalance,
    tax_amount: 0,
    total_amount: finalBalance,
    notes: `Statement of Account as of ${new Date(statementDate).toLocaleDateString()}\n\nThis statement shows all transactions including invoices (debits) and payments (credits) with running balance.\n\nAging Summary for Outstanding Invoices:\nCurrent: $${current.toFixed(2)}\n1-30 Days: $${days30.toFixed(2)}\n31-60 Days: $${days60.toFixed(2)}\n61-90 Days: $${days90.toFixed(2)}\nOver 90 Days: $${over90.toFixed(2)}`,
    terms_and_conditions: 'Please remit payment for any outstanding amounts. Contact us if you have any questions about this statement.',
  };

  return generatePDFDownload(documentData);
};

// Function for generating payment receipt PDF
export const generatePaymentReceiptPDF = async (payment: any, company?: CompanyDetails, currentRate: number = 1) => {
  const receiptCurrencyCode = payment.currency_code === 'USD' || payment.currency_code === 'KES'
    ? payment.currency_code
    : (Number(payment.exchange_rate) && Number(payment.exchange_rate) !== 1 ? 'USD' : 'KES');
  const receiptRate = Number.isFinite(payment.exchange_rate) ? payment.exchange_rate : currentRate;
  // Payment amount is stored in the payment's own currency (e.g. $704 USD).
  const toPaymentCurrency = (amount: number) => Number(amount) || 0;
  // Allocations/invoice balances are stored in KES; normalize to payment currency for display.
  const allocationToPaymentCurrency = (amount: number) => normalizeInvoiceAmount(Number(amount) || 0, receiptCurrencyCode, receiptRate, receiptCurrencyCode, currentRate);
  const allocations = payment.payment_allocations || [];
  const items = allocations.length > 0
    ? allocations.map((alloc: any, idx: number) => ({
        description: `Payment to Invoice ${alloc.invoice_number || alloc.invoice_id || 'N/A'}`,
        quantity: 1,
        unit_price: allocationToPaymentCurrency(alloc.allocated_amount || alloc.amount_allocated || alloc.amount || 0),
        tax_percentage: 0,
        tax_amount: 0,
        tax_inclusive: false,
        line_total: allocationToPaymentCurrency(alloc.allocated_amount || alloc.amount_allocated || alloc.amount || 0),
      }))
    : [{
        description: `Payment received${payment.reference_number ? ` (Ref: ${payment.reference_number})` : ''}`,
        quantity: 1,
        unit_price: toPaymentCurrency(typeof payment.amount === 'string'
          ? parseFloat(payment.amount.replace('$', '').replace(',', ''))
          : Number(payment.amount || 0)),
        tax_percentage: 0,
        tax_amount: 0,
        tax_inclusive: false,
        line_total: toPaymentCurrency(typeof payment.amount === 'string'
          ? parseFloat(payment.amount.replace('$', '').replace(',', ''))
          : Number(payment.amount || 0)),
      }];

  const totalAmount = toPaymentCurrency(typeof payment.amount === 'string'
    ? parseFloat(payment.amount.replace('$', '').replace(',', ''))
    : Number(payment.amount || 0));

  const documentData: DocumentData = {
    type: 'receipt', // Use receipt type for payment receipts
    number: payment.number || payment.payment_number || `REC-${Date.now()}`,
    date: payment.date || payment.payment_date || new Date().toISOString().split('T')[0],
    company: company, // Pass company details
    currency_code: receiptCurrencyCode,
    exchange_rate: payment.exchange_rate,
    fx_date: payment.fx_date,
    customer: {
      name: payment.customer || payment.customers?.name || 'Unknown Customer',
      email: payment.customers?.email,
      phone: payment.customers?.phone,
    },
    items,
    subtotal: items.reduce((sum: number, it: any) => sum + Number(it.line_total || 0), 0),
    tax_amount: 0,
    total_amount: totalAmount,
    paid_amount: totalAmount,
    balance_due: 0,
    notes: `Payment received via ${payment.payment_method?.replace('_', ' ') || payment.method?.replace('_', ' ') || 'Unknown method'}\n\nReference: ${payment.reference_number || 'N/A'}\nInvoice: ${payment.payment_allocations?.[0]?.invoice_number || 'N/A'}`,
    terms_and_conditions: 'Thank you for your payment. This receipt confirms that payment has been received and processed.',
  };

  return generatePDFDownload(documentData);
};

// Function for generating remittance advice PDF
export const downloadRemittancePDF = async (remittance: any, company?: CompanyDetails, currentRate: number = 1) => {
  const remittanceCurrencyCode = remittance.currency_code === 'USD' || remittance.currency_code === 'KES' ? remittance.currency_code : (Number(remittance.exchange_rate) && Number(remittance.exchange_rate) !== 1 ? 'USD' : 'KES');

  const documentData: DocumentData = {
    type: 'remittance',
    number: remittance.adviceNumber || remittance.advice_number || `REM-${Date.now()}`,
    date: remittance.adviceDate || remittance.advice_date || new Date().toISOString().split('T')[0],
    company: company,
    currency_code: remittanceCurrencyCode,
    customer: {
      name: remittance.customerName || remittance.customers?.name || 'Unknown Customer',
      email: remittance.customers?.email,
      phone: remittance.customers?.phone,
      address: remittance.customers?.address,
      city: remittance.customers?.city,
      country: remittance.customers?.country,
    },
    items: (remittance.remittance_advice_items || remittance.items || []).map((item: any) => ({
      description: item.document_number
        ? `${item.document_type === 'invoice' ? 'Invoice' : item.document_type === 'credit_note' ? 'Credit Note' : 'Payment'}: ${item.document_number}`
        : item.description
        || `Payment for ${item.invoiceNumber || item.creditNote || 'Document'}`,
      quantity: 1,
      unit_price: item.payment_amount || item.payment || 0,
      tax_percentage: item.tax_percentage || 0,
      tax_amount: item.tax_amount || 0,
      tax_inclusive: item.tax_inclusive || false,
      line_total: item.payment_amount || item.payment || 0,
      document_date: item.document_date || item.date,
      invoice_amount: item.invoice_amount || item.invoiceAmount || 0,
      credit_amount: item.credit_amount || item.creditAmount || 0,
    })),
    subtotal: remittance.totalPayment || remittance.total_payment || 0,
    tax_amount: 0,
    total_amount: remittance.totalPayment || remittance.total_payment || 0,
    notes: remittance.notes || 'Remittance advice for payments made',
    terms_and_conditions: 'This remittance advice details payments made to your account.',
  };

  return generatePDFDownload(documentData);
};

// Function for delivery note PDF generation
export const downloadDeliveryNotePDF = async (deliveryNote: any, company?: CompanyDetails, currentRate: number = 1) => {
  // Get invoice information for reference
  const invoiceNumber = deliveryNote.invoice_number ||
                       deliveryNote.invoices?.invoice_number ||
                       (deliveryNote.invoice_id ? `INV-${deliveryNote.invoice_id.slice(-8)}` : 'N/A');

  const deliveryNoteCurrencyCode = deliveryNote.currency_code === 'USD' || deliveryNote.currency_code === 'KES' ? deliveryNote.currency_code : (Number(deliveryNote.exchange_rate) && Number(deliveryNote.exchange_rate) !== 1 ? 'USD' : 'KES');

  const documentData: DocumentData = {
    type: 'delivery',
    number: deliveryNote.delivery_note_number || deliveryNote.delivery_number,
    date: deliveryNote.delivery_date,
    delivery_date: deliveryNote.delivery_date,
    delivery_address: deliveryNote.delivery_address,
    delivery_method: deliveryNote.delivery_method,
    carrier: deliveryNote.carrier,
    tracking_number: deliveryNote.tracking_number,
    delivered_by: deliveryNote.delivered_by,
    received_by: deliveryNote.received_by,
    // Add invoice reference for delivery notes
    lpo_number: `Related Invoice: ${invoiceNumber}`,
    company: company, // Pass company details
    currency_code: deliveryNoteCurrencyCode,
    customer: {
      name: deliveryNote.customers?.name || 'Unknown Customer',
      email: deliveryNote.customers?.email,
      phone: deliveryNote.customers?.phone,
      address: deliveryNote.customers?.address,
      city: deliveryNote.customers?.city,
      country: deliveryNote.customers?.country,
    },
    items: ((deliveryNote.delivery_note_items && deliveryNote.delivery_note_items.length > 0)
      ? deliveryNote.delivery_note_items
      : (deliveryNote.delivery_items && deliveryNote.delivery_items.length > 0)
        ? deliveryNote.delivery_items
        : [])?.map((item: any, index: number) => ({
      description: `${item.products?.name || item.product_name || item.description || 'Unknown Item'}${invoiceNumber !== 'N/A' ? ` (From Invoice: ${invoiceNumber})` : ''}`,
      quantity: item.quantity_delivered || item.quantity || 0,
      unit_price: 0, // Not relevant for delivery notes
      tax_percentage: 0,
      tax_amount: 0,
      tax_inclusive: false,
      line_total: 0,
      unit_of_measure: item.products?.unit_of_measure || item.unit_of_measure || 'pcs',
      // Add delivery-specific details
      quantity_ordered: item.quantity_ordered || item.quantity || 0,
      quantity_delivered: item.quantity_delivered || item.quantity || 0,
    })) || [],
    total_amount: 0, // Not relevant for delivery notes
    notes: deliveryNote.notes || `Items delivered as per Invoice ${invoiceNumber}`,
  };

  return generatePDFDownload(documentData);
};

// Function for LPO PDF generation
export const downloadLPOPDF = async (lpo: any, company?: CompanyDetails, currentRate: number = 1) => {
  const lpoCurrencyCode = lpo.currency_code === 'USD' || lpo.currency_code === 'KES' ? lpo.currency_code : (Number(lpo.exchange_rate) && Number(lpo.exchange_rate) !== 1 ? 'USD' : 'KES');
  const documentData: DocumentData = {
    type: 'lpo',
    number: lpo.lpo_number,
    date: lpo.lpo_date,
    due_date: lpo.delivery_date,
    delivery_date: lpo.delivery_date,
    delivery_address: lpo.delivery_address,
    company: company,
    currency_code: lpoCurrencyCode,
    customer: {
      name: lpo.suppliers?.name || 'Unknown Supplier',
      email: lpo.suppliers?.email,
      phone: lpo.suppliers?.phone,
      address: lpo.suppliers?.address,
      city: lpo.suppliers?.city,
      country: lpo.suppliers?.country,
    },
    items: lpo.lpo_items?.map((item: any) => {
      const quantity = Number(item.quantity || 0);
      const unitPrice = Number(item.unit_price || 0);
      const taxAmount = Number(item.tax_amount || 0);
      const computedLineTotal = quantity * unitPrice + taxAmount;

      return {
        description: item.description || item.products?.name || 'Unknown Item',
        quantity: quantity,
        unit_price: unitPrice,
        discount_percentage: 0,
        discount_amount: 0,
        tax_percentage: Number(item.tax_rate || 0),
        tax_amount: taxAmount,
        tax_inclusive: false,
        line_total: Number(item.line_total ?? computedLineTotal),
        unit_of_measure: item.products?.unit_of_measure || 'pcs',
      };
    }) || [],
    subtotal: lpo.subtotal || 0,
    tax_amount: lpo.tax_amount || 0,
    total_amount: lpo.total_amount || 0,
    notes: `${lpo.notes || ''}${lpo.contact_person ? `\n\nContact Person: ${lpo.contact_person}` : ''}${lpo.contact_phone ? `\nContact Phone: ${lpo.contact_phone}` : ''}`.trim(),
    terms_and_conditions: lpo.terms_and_conditions,
  };

  return generatePDFDownload(documentData);
};

// Function for receipt PDF generation (like invoice but no terms page, just thank you note)
export const downloadReceiptPDF = async (receipt: any, company?: CompanyDetails, currentRate: number = 1) => {
  const receiptCurrencyCode = receipt.currency_code === 'USD' || receipt.currency_code === 'KES' ? receipt.currency_code : (Number(receipt.exchange_rate) && Number(receipt.exchange_rate) !== 1 ? 'USD' : 'KES');
  const receiptRate = Number.isFinite(receipt.exchange_rate) ? receipt.exchange_rate : currentRate;
  const normalizeReceiptAmount = (amount: number) => normalizeInvoiceAmount(Number(amount) || 0, receiptCurrencyCode, receiptRate, receiptCurrencyCode, currentRate);
  const documentData: DocumentData = {
    type: 'receipt',
    number: receipt.invoice_number,
    date: receipt.invoice_date,
    company: company,
    customer: {
      name: receipt.customers?.name || 'Unknown Customer',
      email: receipt.customers?.email,
      phone: receipt.customers?.phone,
      address: receipt.customers?.address,
      city: receipt.customers?.city,
      country: receipt.customers?.country,
    },
    items: (() => {
      const receiptCurrencyCode = receipt.currency_code === 'USD' || receipt.currency_code === 'KES' ? receipt.currency_code : (Number(receipt.exchange_rate) && Number(receipt.exchange_rate) !== 1 ? 'USD' : 'KES');
      const receiptRate = Number.isFinite(receipt.exchange_rate) ? receipt.exchange_rate : currentRate;
      return receipt.invoice_items?.map((item: any, index: number) => {
        const quantity = Number(item.quantity || 0);
        const unitPrice = Number(item.unit_price || 0);
        const taxAmount = Number(item.tax_amount || 0);
        const discountAmount = Number(item.discount_amount || 0);
        const computedLineTotal = quantity * unitPrice - discountAmount + taxAmount;
        const productName = toTrimmedString(item?.products?.name) || toTrimmedString(item?.product_name) || `Item ${index + 1}`;
        const description = toTrimmedString(item?.products?.description) || toTrimmedString(item?.description) || '';

        return {
          product_code: resolveLineItemCode(item),
          product_name: productName,
          description,
          quantity: quantity,
          unit_price: normalizeInvoiceAmount(unitPrice, receiptCurrencyCode, receiptRate, receiptCurrencyCode, currentRate),
          discount_percentage: Number(item.discount_percentage || 0),
          discount_before_vat: Number(item.discount_before_vat || 0),
          discount_amount: normalizeInvoiceAmount(discountAmount, receiptCurrencyCode, receiptRate, receiptCurrencyCode, currentRate),
          tax_percentage: Number(item.tax_percentage || 0),
          tax_amount: normalizeInvoiceAmount(taxAmount, receiptCurrencyCode, receiptRate, receiptCurrencyCode, currentRate),
          tax_inclusive: item.tax_inclusive || false,
          line_total: normalizeInvoiceAmount(Number(item.line_total ?? computedLineTotal), receiptCurrencyCode, receiptRate, receiptCurrencyCode, currentRate),
          unit_of_measure: resolveLineItemUnit(item),
        };
      }) || [];
    })(),
    subtotal: (() => {
      const receiptCurrencyCode = receipt.currency_code === 'USD' || receipt.currency_code === 'KES' ? receipt.currency_code : (Number(receipt.exchange_rate) && Number(receipt.exchange_rate) !== 1 ? 'USD' : 'KES');
      const receiptRate = Number.isFinite(receipt.exchange_rate) ? receipt.exchange_rate : currentRate;
      return normalizeInvoiceAmount(receipt.subtotal, receiptCurrencyCode, receiptRate, receiptCurrencyCode, currentRate);
    })(),
    tax_amount: (() => {
      const receiptCurrencyCode = receipt.currency_code === 'USD' || receipt.currency_code === 'KES' ? receipt.currency_code : (Number(receipt.exchange_rate) && Number(receipt.exchange_rate) !== 1 ? 'USD' : 'KES');
      const receiptRate = Number.isFinite(receipt.exchange_rate) ? receipt.exchange_rate : currentRate;
      return normalizeInvoiceAmount(receipt.tax_amount, receiptCurrencyCode, receiptRate, receiptCurrencyCode, currentRate);
    })(),
    total_amount: (() => {
      const receiptCurrencyCode = receipt.currency_code === 'USD' || receipt.currency_code === 'KES' ? receipt.currency_code : (Number(receipt.exchange_rate) && Number(receipt.exchange_rate) !== 1 ? 'USD' : 'KES');
      const receiptRate = Number.isFinite(receipt.exchange_rate) ? receipt.exchange_rate : currentRate;
      return normalizeInvoiceAmount(receipt.total_amount, receiptCurrencyCode, receiptRate, receiptCurrencyCode, currentRate);
    })(),
    paid_amount: (() => {
      const receiptCurrencyCode = receipt.currency_code === 'USD' || receipt.currency_code === 'KES' ? receipt.currency_code : (Number(receipt.exchange_rate) && Number(receipt.exchange_rate) !== 1 ? 'USD' : 'KES');
      const receiptRate = Number.isFinite(receipt.exchange_rate) ? receipt.exchange_rate : currentRate;
      return normalizeInvoiceAmount(receipt.paid_amount || receipt.total_amount || 0, receiptCurrencyCode, receiptRate, receiptCurrencyCode, currentRate);
    })(),
    balance_due: (() => {
      const receiptCurrencyCode = receipt.currency_code === 'USD' || receipt.currency_code === 'KES' ? receipt.currency_code : (Number(receipt.exchange_rate) && Number(receipt.exchange_rate) !== 1 ? 'USD' : 'KES');
      const receiptRate = Number.isFinite(receipt.exchange_rate) ? receipt.exchange_rate : currentRate;
      return receipt.balance_due !== undefined ? normalizeInvoiceAmount(receipt.balance_due, receiptCurrencyCode, receiptRate, receiptCurrencyCode, currentRate) : 0;
    })(),
    notes: receipt.notes,
    currency_code: receiptCurrencyCode,
    exchange_rate: receipt.exchange_rate,
    fx_date: receipt.fx_date,
    terms_and_conditions: 'Thank you for your purchase. This is a sales receipt confirming payment has been received.',
  };

  return generatePDFDownload(documentData);
};

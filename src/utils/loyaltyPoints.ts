import { supabase } from '@/integrations/supabase/client';
import { toKesForPoints } from '@/utils/currency';

export const syncInvoicePoints = async ({
  invoiceId,
  customerId,
  companyId,
  totalKes,
  currencyCode,
  exchangeRate,
  totalIsDisplayCurrency = false,
}: {
  invoiceId: string;
  customerId: string;
  companyId: string;
  totalKes: number;
  currencyCode?: string | null;
  exchangeRate?: number | null;
  totalIsDisplayCurrency?: boolean;
}) => {
  // Points are proportional to the KES amount. Stored invoice totals are already KES
  // (converted at creation with the locked rate); display totals are converted here
  // with the locked rate so the RPC always receives KES.
  const kes = toKesForPoints(totalKes, currencyCode ?? undefined, exchangeRate ?? undefined, totalIsDisplayCurrency);
  const { error } = await supabase.rpc('loyalty_sync_invoice_points', {
    p_invoice_id: invoiceId,
    p_company_id: companyId,
    p_customer_id: customerId,
    p_total_kes: kes,
  });
  if (error) throw error;
};

export const removeInvoicePoints = async (invoiceId: string, _customerId: string) => {
  const { error } = await supabase.rpc('loyalty_remove_invoice_points', {
    p_invoice_id: invoiceId,
  });
  if (error) throw error;
};

export const reverseInvoiceRedemptions = async (invoiceId: string) => {
  const { error } = await supabase.rpc('loyalty_reverse_invoice_redemptions', {
    p_invoice_id: invoiceId,
  });
  if (error) throw error;
};

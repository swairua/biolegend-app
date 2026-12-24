import { useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { syncInvoicePoints } from '@/utils/loyaltyPoints';

// Helper to normalize Supabase/PostgREST errors into Error instances with readable messages
const normalizeError = (err: any): Error => {
  if (!err) return new Error('Unknown error');
  if (typeof err === 'string') return new Error(err);
  if (err instanceof Error) return err;
  if ((err as any).message) return new Error((err as any).message);
  try {
    return new Error(JSON.stringify(err));
  } catch (e) {
    return new Error(String(err));
  }
};

export interface QuotationItem {
  quotation_id: string;
  product_id?: string;
  description: string;
  quantity: number;
  unit_price: number;
  tax_setting_id?: string;
  tax_percentage?: number;
  tax_amount?: number;
  tax_inclusive?: boolean;
  line_total: number;
  sort_order?: number;
}

export interface InvoiceItem {
  invoice_id: string;
  product_id?: string;
  description: string;
  quantity: number;
  unit_price: number;
  discount_percentage?: number;
  discount_before_vat?: number;
  tax_setting_id?: string;
  tax_percentage?: number;
  tax_amount?: number;
  tax_inclusive?: boolean;
  line_total: number;
  sort_order?: number;
}

// Calculate line item totals with tax
export const calculateLineItemTotal = (item: {
  quantity: number;
  unit_price: number;
  discount_percentage?: number;
  tax_percentage?: number;
  tax_inclusive?: boolean;
}) => {
  const { quantity, unit_price, discount_percentage = 0, tax_percentage = 0, tax_inclusive = false } = item;
  
  const baseAmount = quantity * unit_price;
  const discountAmount = baseAmount * (discount_percentage / 100);
  const afterDiscount = baseAmount - discountAmount;
  
  let taxAmount = 0;
  let lineTotal = 0;
  
  if (tax_inclusive) {
    // Tax is already included in the unit price
    lineTotal = afterDiscount;
    taxAmount = afterDiscount - (afterDiscount / (1 + tax_percentage / 100));
  } else {
    // Tax is added on top
    taxAmount = afterDiscount * (tax_percentage / 100);
    lineTotal = afterDiscount + taxAmount;
  }
  
  return {
    line_total: lineTotal,
    tax_amount: taxAmount,
    subtotal: afterDiscount,
    discount_amount: discountAmount
  };
};

// Hook for restocking inventory
export const useRestockProduct = () => {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async ({ 
      productId, 
      quantity, 
      costPerUnit, 
      companyId, 
      supplier, 
      notes 
    }: {
      productId: string;
      quantity: number;
      costPerUnit?: number;
      companyId: string;
      supplier?: string;
      notes?: string;
    }) => {
      // Create stock movement record
      const { data: movement, error: movementError } = await supabase
        .from('stock_movements')
        .insert([{
          company_id: companyId,
          product_id: productId,
          movement_type: 'IN',
          reference_type: 'RESTOCK',
          quantity: quantity,
          cost_per_unit: costPerUnit,
          notes: notes || `Restock from ${supplier || 'supplier'}`
        }])
        .select()
        .single();
      
      if (movementError) throw normalizeError(movementError);
      
      // Update product stock quantity
      const { error: stockError } = await supabase.rpc('update_product_stock', {
        product_uuid: productId,
        movement_type: 'IN',
        quantity: quantity
      });
      
      if (stockError) throw normalizeError(stockError);
      
      return movement;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['stock_movements'] });
    },
  });
};

export const useCreateQuotationWithItems = () => {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async ({ quotation, items }: { quotation: any; items: QuotationItem[] }) => {
      // First create the quotation
      const { data: quotationData, error: quotationError } = await supabase
        .from('quotations')
        .insert([quotation])
        .select()
        .single();
      
      if (quotationError) throw normalizeError(quotationError);
      
      // Then create the quotation items if any
      if (items.length > 0) {
        const quotationItems = items.map((item, index) => ({
          ...item,
          quotation_id: quotationData.id,
          sort_order: index + 1
        }));
        
        const { error: itemsError } = await supabase
          .from('quotation_items')
          .insert(quotationItems);
        
        if (itemsError) throw normalizeError(itemsError);
      }
      
      return quotationData;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quotations'] });
    },
  });
};

// Convert quotation to invoice
export const useConvertQuotationToInvoice = () => {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async (quotationId: string) => {
      // Get quotation data
      const { data: quotation, error: quotationError } = await supabase
        .from('quotations')
        .select(`
          *,
          quotation_items(*)
        `)
        .eq('id', quotationId)
        .single();
      
      if (quotationError) throw normalizeError(quotationError);
      
      // Generate invoice number
      const { data: invoiceNumber } = await supabase.rpc('generate_invoice_number', {
        company_uuid: quotation.company_id
      });
      
      // Stock check (prevent silent overselling)
      const qItems = (quotation.quotation_items || []).filter((it: any) => it.product_id && Number(it.quantity) > 0);
      if (qItems.length > 0) {
        const productIds = [...new Set(qItems.map((it: any) => it.product_id))];
        const { data: stockRows, error: stockErr } = await supabase.from('products').select('id,name,stock_quantity').in('id', productIds);
        if (stockErr) throw normalizeError(stockErr);
        const stockMap = new Map((stockRows || []).map((p: any) => [p.id, p]));
        const shortages = qItems.filter((it: any) => { const sq = stockMap.get(it.product_id)?.stock_quantity; return sq !== null && sq !== undefined && Number(it.quantity) > Number(sq); })
          .map((it: any) => {
            const p = stockMap.get(it.product_id);
            return `${p?.name || 'Product'} (need ${it.quantity}, available ${Number(p?.stock_quantity ?? 0)})`;
          });
        if (shortages.length > 0) {
          throw new Error(`Insufficient stock: ${shortages.slice(0, 3).join('; ')}${shortages.length > 3 ? '...' : ''}`);
        }
      }

      // Create invoice from quotation
      const quotationRate = (quotation as any).exchange_rate || 1;
      const quotationCurrency = (quotation as any).currency_code || 'KES';
      const conversionFactor = quotationCurrency === 'USD' ? quotationRate : 1;
      const invoiceData = {
        company_id: quotation.company_id,
        customer_id: quotation.customer_id,
        quotation_id: quotation.id,
        invoice_number: invoiceNumber,
        invoice_date: new Date().toISOString().split('T')[0],
        due_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
        status: 'draft',
        subtotal: Number(quotation.subtotal || 0) * conversionFactor,
        tax_amount: Number(quotation.tax_amount || 0) * conversionFactor,
        total_amount: Number(quotation.total_amount || 0) * conversionFactor,
        notes: quotation.notes,
        terms_and_conditions: quotation.terms_and_conditions,
        affects_inventory: true,
        currency_code: quotationCurrency,
        exchange_rate: quotationRate || 1,
        fx_date: (quotation as any).quotation_date || new Date().toISOString().split('T')[0]
      };
      
      const { data: invoice, error: invoiceError } = await supabase
        .from('invoices')
        .insert([invoiceData])
        .select()
        .single();
      
      if (invoiceError) throw normalizeError(invoiceError);
      
      // Create invoice items from quotation items
      if (quotation.quotation_items && quotation.quotation_items.length > 0) {
        const invoiceItems = quotation.quotation_items.map((item: any) => ({
          invoice_id: invoice.id,
          product_id: item.product_id,
          product_name: item.product_name?.substring(0, 255) || '',
          description: item.description,
          quantity: item.quantity,
          unit_price: Number(item.unit_price || 0) * conversionFactor,
          discount_percentage: item.discount_percentage || 0,
          discount_before_vat: item.discount_before_vat || 0,
          tax_setting_id: item.tax_setting_id,
          tax_percentage: item.tax_percentage,
          tax_amount: Number(item.tax_amount || 0) * conversionFactor,
          tax_inclusive: item.tax_inclusive,
          line_total: Number(item.line_total || 0) * conversionFactor,
          sort_order: item.sort_order
        }));
        
        const { error: itemsError } = await supabase
          .from('invoice_items')
          .insert(invoiceItems);
        
        if (itemsError) throw normalizeError(itemsError);
        
        // Create stock movements
        const stockMovements = invoiceItems
          .filter(item => item.product_id && item.quantity > 0)
          .map(item => ({
            company_id: invoice.company_id,
            product_id: item.product_id,
            movement_type: 'OUT' as const,
            reference_type: 'INVOICE' as const,
            reference_id: invoice.id,
            quantity: item.quantity,
            cost_per_unit: item.unit_price,
            notes: `Stock reduction for invoice ${invoice.invoice_number} (converted from quotation ${quotation.quotation_number})`
          }));

        if (stockMovements.length > 0) {
          await supabase.from('stock_movements').insert(stockMovements);

          // Update product stock quantities in parallel
          const stockUpdatePromises = stockMovements.map(movement =>
            supabase.rpc('update_product_stock', {
              product_uuid: movement.product_id,
              movement_type: movement.movement_type,
              quantity: Math.abs(movement.quantity)
            })
          );

          const stockUpdateResults = await Promise.allSettled(stockUpdatePromises);

          // Log any failed stock updates
          stockUpdateResults.forEach((result, index) => {
            if (result.status === 'rejected') {
              console.error('Failed to update stock for product:', stockMovements[index].product_id, result.reason);
            } else if (result.value.error) {
              console.error('Stock update error for product:', stockMovements[index].product_id, result.value.error);
            }
          });
        }
      }

      await syncInvoicePoints({
        invoiceId: invoice.id,
        customerId: invoice.customer_id,
        companyId: invoice.company_id,
        totalKes: Number(invoice.total_amount || 0),
        currencyCode: (invoice as any).currency_code ?? quotationCurrency,
        exchangeRate: (invoice as any).exchange_rate ?? quotationRate,
      });

      // Update quotation status
      await supabase
        .from('quotations')
        .update({ status: 'converted' })
        .eq('id', quotationId);
      
      return invoice;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['quotations'] });
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['stock_movements'] });
    },
  });
};

export const useCreateInvoiceWithItems = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ invoice, items }: { invoice: any; items: InvoiceItem[] }) => {
      // Stock check (prevent silent overselling)
      const stockItems = (items || []).filter((it: any) => it.product_id && Number(it.quantity) > 0);
      if (stockItems.length > 0) {
        const productIds = [...new Set(stockItems.map((it: any) => it.product_id))];
        const { data: stockRows, error: stockErr } = await supabase.from('products').select('id,name,stock_quantity').in('id', productIds);
        if (stockErr) throw normalizeError(stockErr);
        const stockMap = new Map((stockRows || []).map((p: any) => [p.id, p]));
        const shortages = stockItems.filter((it: any) => { const sq = stockMap.get(it.product_id)?.stock_quantity; return sq !== null && sq !== undefined && Number(it.quantity) > Number(sq); })
          .map((it: any) => {
            const p = stockMap.get(it.product_id);
            return `${p?.name || 'Product'} (need ${it.quantity}, available ${Number(p?.stock_quantity ?? 0)})`;
          });
        if (shortages.length > 0) {
          throw new Error(`Insufficient stock: ${shortages.slice(0, 3).join('; ')}${shortages.length > 3 ? '...' : ''}`);
        }
      }

      // First create the invoice
      let { data: invoiceData, error: invoiceError } = await supabase
        .from('invoices')
        .insert([invoice])
        .select()
        .single();

      // Fallback if schema lacks currency columns (currency_code/exchange_rate/fx_date)
      if (invoiceError) {
        const msg = (invoiceError.message || JSON.stringify(invoiceError)).toLowerCase();
        const code = (invoiceError as any).code || '';
        if (code === 'PGRST204' || msg.includes('currency_code') || msg.includes('exchange_rate') || msg.includes('fx_date') || msg.includes('column') && msg.includes('does not exist')) {
          const { currency_code, exchange_rate, fx_date, ...coreInvoice } = invoice || {};
          const retry = await supabase
            .from('invoices')
            .insert([coreInvoice])
            .select()
            .single();
          invoiceData = retry.data as any;
          invoiceError = retry.error as any;
        }
      }

      if (invoiceError) throw normalizeError(invoiceError);

      // Then create the invoice items if any
      if (items.length > 0) {
        const invoiceItems = items.map((item, index) => ({
          ...item,
          invoice_id: invoiceData.id,
          sort_order: index + 1
        }));

        const { error: itemsError } = await supabase
          .from('invoice_items')
          .insert(invoiceItems);

        if (itemsError) throw normalizeError(itemsError);

        // Create stock movements for products that affect inventory
        if (invoice.affects_inventory !== false) {
          const stockMovements = items
            .filter(item => item.product_id && item.quantity > 0)
            .map(item => ({
              company_id: invoice.company_id,
              product_id: item.product_id!,
              movement_type: 'OUT' as const,
              reference_type: 'INVOICE' as const,
              reference_id: invoiceData.id,
              quantity: item.quantity, // Positive quantity, movement_type determines direction
              cost_per_unit: item.unit_price,
              notes: `Stock reduction for invoice ${invoice.invoice_number}`
            }));

          if (stockMovements.length > 0) {
            // Use the robust stock movements creation utility
            const { createStockMovements } = await import('@/utils/initializeStockMovements');
            const { data: stockData, error: stockError } = await createStockMovements(stockMovements);

            if (stockError) {
              console.error('Failed to create stock movements:', stockError);

              // Check if this is a constraint violation error
              if (stockError.message && stockError.message.includes('check constraint violation')) {
                console.error('Stock movements constraint error detected. The database constraints may need to be fixed.');
                throw new Error('Invoice creation failed due to stock movements constraint error. Please contact your system administrator to fix the database constraints.');
              }

              // Don't throw for other errors - invoice was created successfully, stock inconsistency can be fixed later
              console.warn(`Stock movements creation failed for invoice ${invoice.invoice_number}. Invoice created successfully but inventory may not be updated.`);
            } else {
              console.log(`Created ${stockData?.length || 0} stock movements for invoice ${invoice.invoice_number}`);
            }

            // Update product stock quantities in parallel for better performance
            const stockUpdatePromises = stockMovements.map(movement =>
              supabase.rpc('update_product_stock', {
                product_uuid: movement.product_id,
                movement_type: movement.movement_type,
                quantity: Math.abs(movement.quantity) // Use absolute value since movement_type determines direction
              })
            );

            const stockUpdateResults = await Promise.allSettled(stockUpdatePromises);

            // Check for any failed stock updates
            const failedUpdates = stockUpdateResults.filter((result, index) => {
              if (result.status === 'rejected') {
                console.error('Failed to update stock for product:', stockMovements[index].product_id, result.reason);
                return true;
              }
              if (result.status === 'fulfilled' && result.value.error) {
                console.error('Stock update error for product:', stockMovements[index].product_id, result.value.error);
                return true;
              }
              return false;
            });

            if (failedUpdates.length > 0) {
              console.warn(`${failedUpdates.length} out of ${stockMovements.length} stock updates failed`);
              // Don't throw - invoice was created successfully, stock inconsistencies can be fixed later
            }
          }
        }
      }

      await syncInvoicePoints({
        invoiceId: invoiceData.id,
        customerId: invoiceData.customer_id,
        companyId: invoiceData.company_id,
        totalKes: Number(invoiceData.total_amount || 0),
        currencyCode: (invoiceData as any).currency_code,
        exchangeRate: (invoiceData as any).exchange_rate,
      });

      return invoiceData;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['stock_movements'] });
    },
  });
};

export const useUpdateInvoiceWithItems = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ invoiceId, invoice, items }: { invoiceId: string; invoice: any; items: InvoiceItem[] }) => {
      // First, reverse any existing stock movements for this invoice
      const { data: existingMovements } = await supabase
        .from('stock_movements')
        .select('*')
        .eq('reference_id', invoiceId)
        .eq('reference_type', 'INVOICE');

      if (existingMovements && existingMovements.length > 0) {
        // Create reverse movements
        const reverseMovements = existingMovements.map(movement => ({
          company_id: movement.company_id,
          product_id: movement.product_id,
          movement_type: movement.movement_type === 'OUT' ? 'IN' : 'OUT' as const,
          reference_type: 'ADJUSTMENT' as const,
          reference_id: invoiceId,
          quantity: -movement.quantity,
          notes: `Reversal for updated invoice ${invoice.invoice_number}`
        }));

        await supabase.from('stock_movements').insert(reverseMovements);

        // Update product stock quantities in parallel for reverse movements
        const reverseUpdatePromises = reverseMovements.map(movement =>
          supabase.rpc('update_product_stock', {
            product_uuid: movement.product_id,
            movement_type: movement.movement_type,
            quantity: Math.abs(movement.quantity)
          })
        );

        const reverseUpdateResults = await Promise.allSettled(reverseUpdatePromises);

        // Log any failed reverse stock updates
        reverseUpdateResults.forEach((result, index) => {
          if (result.status === 'rejected') {
            console.error('Failed to reverse stock for product:', reverseMovements[index].product_id, result.reason);
          } else if (result.value.error) {
            console.error('Reverse stock update error for product:', reverseMovements[index].product_id, result.value.error);
          }
        });
      }

      // Update the invoice
      let { data: invoiceData, error: invoiceError } = await supabase
        .from('invoices')
        .update(invoice)
        .eq('id', invoiceId)
        .select()
        .single();

      // Fallback update without currency fields if schema is missing them
      if (invoiceError) {
        const msg = (invoiceError.message || JSON.stringify(invoiceError)).toLowerCase();
        const code = (invoiceError as any).code || '';
        if (code === 'PGRST204' || msg.includes('currency_code') || msg.includes('exchange_rate') || msg.includes('fx_date') || msg.includes('column') && msg.includes('does not exist')) {
          const { currency_code, exchange_rate, fx_date, ...coreInvoice } = invoice || {};
          const retry = await supabase
            .from('invoices')
            .update(coreInvoice)
            .eq('id', invoiceId)
            .select()
            .single();
          invoiceData = retry.data as any;
          invoiceError = retry.error as any;
        }
      }

      if (invoiceError) throw normalizeError(invoiceError);

      // Delete existing invoice items
      const { error: deleteError } = await supabase
        .from('invoice_items')
        .delete()
        .eq('invoice_id', invoiceId);

      if (deleteError) throw normalizeError(deleteError);

      // Create new invoice items
      if (items.length > 0) {
        const invoiceItems = items.map((item, index) => ({
          ...item,
          invoice_id: invoiceId,
          sort_order: index + 1
        }));

        const { error: itemsError } = await supabase
          .from('invoice_items')
          .insert(invoiceItems);

        if (itemsError) throw normalizeError(itemsError);

        // Create new stock movements if affects inventory
        if (invoice.affects_inventory !== false) {
          const stockMovements = items
            .filter(item => item.product_id && item.quantity > 0)
            .map(item => ({
              company_id: invoice.company_id,
              product_id: item.product_id!,
              movement_type: 'OUT' as const,
              reference_type: 'INVOICE' as const,
              reference_id: invoiceId,
              quantity: -item.quantity,
              cost_per_unit: item.unit_price,
              notes: `Stock reduction for updated invoice ${invoice.invoice_number}`
            }));

          if (stockMovements.length > 0) {
            await supabase.from('stock_movements').insert(stockMovements);

            // Update product stock quantities in parallel for new movements
            const newStockUpdatePromises = stockMovements.map(movement =>
              supabase.rpc('update_product_stock', {
                product_uuid: movement.product_id,
                movement_type: movement.movement_type,
                quantity: Math.abs(movement.quantity)
              })
            );

            const newStockUpdateResults = await Promise.allSettled(newStockUpdatePromises);

            // Log any failed new stock updates
            newStockUpdateResults.forEach((result, index) => {
              if (result.status === 'rejected') {
                console.error('Failed to update stock for product:', stockMovements[index].product_id, result.reason);
              } else if (result.value.error) {
                console.error('Stock update error for product:', stockMovements[index].product_id, result.value.error);
              }
            });
          }
        }
      }

      await syncInvoicePoints({
        invoiceId: invoiceData.id,
        customerId: invoiceData.customer_id,
        companyId: invoiceData.company_id,
        totalKes: Number(invoiceData.total_amount || 0),
        currencyCode: (invoiceData as any).currency_code,
        exchangeRate: (invoiceData as any).exchange_rate,
      });

      return invoiceData;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['stock_movements'] });
    },
  });
};

// Create proforma invoice
export const useCreateProformaWithItems = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ proforma, items }: { proforma: any; items: any[] }) => {
      // First create the proforma invoice
      const { data: proformaData, error: proformaError } = await supabase
        .from('proforma_invoices')
        .insert([proforma])
        .select()
        .single();

      if (proformaError) throw normalizeError(proformaError);

      // Then create the proforma items if any
      if (items.length > 0) {
        // Validate for duplicate products before insertion
        const productIds = items.map(item => item.product_id).filter(Boolean);
        if (new Set(productIds).size !== productIds.length) {
          const uniqueDuplicates = [...new Set(
            productIds.filter((id: string, index: number) => productIds.indexOf(id) !== index)
          )];
          await supabase.from('proforma_invoices').delete().eq('id', proformaData.id);
          throw new Error(`Duplicate products detected in items: ${uniqueDuplicates.join(', ')}. Please add each product only once.`);
        }

        const proformaItems = items.map((item, index) => ({
          proforma_id: proformaData.id,
          product_id: item.product_id,
          description: item.description,
          quantity: item.quantity,
          unit_price: item.unit_price,
          discount_percentage: item.discount_percentage || 0,
          discount_amount: item.discount_amount || 0,
          tax_percentage: item.tax_percentage || 0,
          tax_amount: item.tax_amount || 0,
          tax_inclusive: !!item.tax_inclusive,
          line_total: item.line_total,
          sort_order: index + 1
        }));

        const { error: itemsError } = await supabase
          .from('proforma_items')
          .insert(proformaItems);

        if (itemsError) {
          const msg = (itemsError.message || JSON.stringify(itemsError)).toLowerCase();
          if (msg.includes('discount_percentage')) {
            const minimalItems = proformaItems.map(({ discount_percentage, ...rest }) => rest);
            const retry = await supabase.from('proforma_items').insert(minimalItems);
            if (retry.error) throw normalizeError(retry.error);
          } else {
            throw itemsError;
          }
        }

        // Post-insert verification: ensure no duplicate product_ids were created
        const { data: insertedItems, error: verifyError } = await supabase
          .from('proforma_items')
          .select('product_id')
          .eq('proforma_id', proformaData.id);

        if (verifyError) {
          console.warn('Warning: Could not verify proforma items after creation:', verifyError);
        } else if (insertedItems) {
          const insertedProductIds = insertedItems.map((item: any) => item.product_id);
          if (new Set(insertedProductIds).size !== insertedProductIds.length) {
            const uniqueDuplicates = [...new Set(
              insertedProductIds.filter((id: string, index: number) => insertedProductIds.indexOf(id) !== index)
            )];
            console.error('Data integrity error: Duplicate items were created for proforma', proformaData.id);
            throw new Error(`Data integrity error: Duplicate products found in created proforma: ${uniqueDuplicates.join(', ')}. Please contact support.`);
          }
        }
      }

      return proformaData;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['proforma_invoices'] });
    },
  });
};

// Create delivery note (affects inventory without creating invoice)
export const useCreateDeliveryNote = () => {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async ({ deliveryNote, items }: { deliveryNote: any; items: any[] }) => {
      // Validate that delivery note is backed by a sale (invoice)
      if (!deliveryNote.invoice_id) {
        throw new Error('Delivery note must be linked to an existing invoice or sale.');
      }

      // Verify the invoice exists and belongs to the same company
      const { data: invoice, error: invoiceError } = await supabase
        .from('invoices')
        .select('id, customer_id, company_id')
        .eq('id', deliveryNote.invoice_id)
        .eq('company_id', deliveryNote.company_id)
        .single();

      if (invoiceError || !invoice) {
        throw new Error('Related invoice not found or does not belong to this company.');
      }

      // Verify customer matches
      if (invoice.customer_id !== deliveryNote.customer_id) {
        throw new Error('Delivery note customer must match the invoice customer.');
      }

      // Verify delivery items correspond to invoice items
      if (items.length > 0) {
        const { data: invoiceItems } = await supabase
          .from('invoice_items')
          .select('product_id, quantity')
          .eq('invoice_id', deliveryNote.invoice_id);

        const invoiceProductMap = new Map();
        (invoiceItems || []).forEach((item: any) => {
          invoiceProductMap.set(item.product_id, item.quantity);
        });

        // Check that all delivery items exist in the invoice
        for (const item of items) {
          if (!invoiceProductMap.has(item.product_id)) {
            throw new Error(`Product in delivery note is not included in the related invoice.`);
          }

          const invoiceQuantity = invoiceProductMap.get(item.product_id);
          const deliveredQuantity = item.quantity_delivered ?? item.quantity ?? 0;
          const orderedQuantity = item.quantity_ordered ?? invoiceQuantity ?? item.quantity ?? 0;

          if (deliveredQuantity > invoiceQuantity) {
            throw new Error(`Delivery quantity (${deliveredQuantity}) cannot exceed invoice quantity (${invoiceQuantity}) for product.`);
          }

          if (deliveredQuantity > orderedQuantity) {
            console.warn(`Delivery quantity (${deliveredQuantity}) exceeds ordered quantity (${orderedQuantity}) for product ${item.product_id}`);
          }
        }
      }

      // Create delivery note with retry on duplicate delivery number
      const insertDeliveryNoteWithRetry = async (note: any, attempts = 5) => {
        let lastError: any = null;
        for (let attempt = 0; attempt < attempts; attempt++) {
          const { data: deliveryData, error: deliveryError } = await supabase
            .from('delivery_notes')
            .insert([note])
            .select()
            .single();

          if (!deliveryError && deliveryData) {
            return { data: deliveryData };
          }

          lastError = deliveryError;
          const msg = (deliveryError && (deliveryError.message || JSON.stringify(deliveryError)) || '').toString().toLowerCase();

          // If the schema is missing delivery_note_number/delivery_number columns, ensure we set a valid delivery_number and retry
          if ((msg.includes('could not find') || msg.includes('does not exist') || msg.includes('schema cache')) && (msg.includes('delivery_note_number') || msg.includes('delivery_number'))) {
            try {
              const { data: latest, error: latestError } = await supabase
                .from('delivery_notes')
                .select('delivery_number, delivery_note_number, created_at')
                .eq('company_id', note.company_id)
                .order('created_at', { ascending: false })
                .limit(1);

              // Try to compute a next delivery number
              let nextNum = Number(note.delivery_number) || Number(note.delivery_note_number) || NaN;

              if (!Number.isFinite(nextNum)) {
                if (!latestError && latest && latest.length > 0) {
                  const latestVal = latest[0].delivery_number || latest[0].delivery_note_number || '';
                  const match = String(latestVal).match(/(\d+)/g);
                  const lastNumeric = match && match.length > 0 ? parseInt(match[match.length - 1], 10) : NaN;
                  const base = 500;
                  nextNum = Number.isFinite(lastNumeric) ? Math.max(base, lastNumeric + 1) : base;
                } else {
                  nextNum = 500;
                }
              } else {
                nextNum = nextNum + 1;
              }

              note.delivery_number = String(nextNum);
              note.delivery_note_number = String(nextNum);
            } catch (e) {
              const currentNum = Number(note.delivery_number) || Number(note.delivery_note_number) || 500;
              note.delivery_number = String(currentNum || 500);
              note.delivery_note_number = String(currentNum || 500);
            }

            // brief pause before retry
            await new Promise(res => setTimeout(res, 100));
            continue;
          }

          // If it's a duplicate key on delivery number, try to generate a new number and retry
          if (msg.includes('duplicate') || msg.includes('delivery_notes_delivery_number_key') || (deliveryError && (deliveryError.code === '23505' || deliveryError.code === 'pgrst116' || deliveryError.code === 'PGRST116')) ) {
            try {
              const { data: latest, error: latestError } = await supabase
                .from('delivery_notes')
                .select('delivery_number, delivery_note_number, created_at')
                .eq('company_id', note.company_id)
                .order('created_at', { ascending: false })
                .limit(1);

              if (!latestError && latest && latest.length > 0) {
                const latestVal = latest[0].delivery_number || latest[0].delivery_note_number || '';
                const match = String(latestVal).match(/(\d+)/g);
                const lastNumeric = match && match.length > 0 ? parseInt(match[match.length - 1], 10) : NaN;
                const base = Number(note.delivery_note_number) || 500;
                const next = Number.isFinite(lastNumeric) ? Math.max(base, lastNumeric + 1) : base;
                // Increment by attempt to avoid race
                note.delivery_note_number = String(next + attempt + 1);
              } else {
                // Fallback increment using current value
                const currentNum = Number(note.delivery_note_number) || 500;
                note.delivery_note_number = String(currentNum + attempt + 1);
              }
            } catch (e) {
              // ignore and retry with increment
              const currentNum = Number(note.delivery_note_number) || 500;
              note.delivery_note_number = String(currentNum + attempt + 1);
            }

            // small pause to reduce race collisions
            await new Promise(res => setTimeout(res, 100 * (attempt + 1)));
            continue; // retry
          }

          // If it's not a handled error, throw normalized error
          throw normalizeError(deliveryError);
        }

        throw normalizeError(lastError);
      };

      const { data: deliveryData } = await insertDeliveryNoteWithRetry(deliveryNote);
      
      // Create delivery note items
      if (items.length > 0) {
        const deliveryItems = items.map((item, index) => ({
          ...item,
          delivery_note_id: deliveryData.id,
          sort_order: index + 1
        }));
        
        const { error: itemsError } = await supabase
          .from('delivery_note_items')
          .insert(deliveryItems);
        
        if (itemsError) throw normalizeError(itemsError);
        
        // Create stock movements for delivered items
        const stockMovements = items
          .filter(item => {
            const deliveredQuantity = item.quantity_delivered ?? item.quantity ?? 0;
            return item.product_id && deliveredQuantity > 0;
          })
          .map(item => {
            const deliveredQuantity = item.quantity_delivered ?? item.quantity ?? 0;
            return {
              company_id: deliveryNote.company_id,
              product_id: item.product_id,
              movement_type: 'OUT' as const,
              reference_type: 'DELIVERY_NOTE' as const,
              reference_id: deliveryData.id,
              quantity: -deliveredQuantity, // Use delivered quantity for stock movement
              notes: `Stock delivery for delivery note ${deliveryNote.delivery_number || deliveryNote.delivery_note_number}`
            };
          });
        
        if (stockMovements.length > 0) {
          await supabase.from('stock_movements').insert(stockMovements);
          
          // Update product stock quantities
          for (const movement of stockMovements) {
            await supabase.rpc('update_product_stock', {
              product_uuid: movement.product_id,
              movement_type: movement.movement_type,
              quantity: Math.abs(movement.quantity)
            });
          }
        }
      }
      
      return deliveryData;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['delivery_notes'] });
      queryClient.invalidateQueries({ queryKey: ['delivery_notes-optimized'] });
      queryClient.invalidateQueries({ queryKey: ['products'] });
      queryClient.invalidateQueries({ queryKey: ['stock_movements'] });
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      queryClient.invalidateQueries({ queryKey: ['expenses_by_date'] });
    },
  });
};

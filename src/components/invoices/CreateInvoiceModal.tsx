import { useState, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Plus,
  Trash2,
  Calculator,
  Receipt,
  Loader2
} from 'lucide-react';
import { useCustomers, useGenerateDocumentNumber, useTaxSettings, useCompanies } from '@/hooks/useDatabase';
import { useOptimizedProductSearch, usePopularProducts } from '@/hooks/useOptimizedProducts';
import { useCreateInvoiceWithItems } from '@/hooks/useQuotationItems';
import { useAuth } from '@/contexts/AuthContext';
import { toast } from 'sonner';
import { getExchangeRate, getLocaleForCurrency } from '@/utils/exchangeRates';
import { useCurrency } from '@/contexts/CurrencyContext';
import { formatCurrency as formatCurrencyUtil } from '@/utils/formatCurrency';
import { ensureInvoiceCurrencyColumns } from '@/utils/ensureInvoiceCurrencyColumns';
import { ItemAutocomplete, type AutocompleteItem, type NewItemData } from '@/components/ui/item-autocomplete';
import { useNewItemsAutoSave } from '@/hooks/useNewItemsAutoSave';
import { DeleteConfirmationModal } from '@/components/DeleteConfirmationModal';

interface InvoiceItem {
  id: string;
  product_id: string;
  product_name: string;
  description: string;
  quantity: number;
  unit_price: number;
  discount_before_vat?: number;
  tax_percentage: number;
  tax_amount: number;
  tax_inclusive: boolean;
  line_total: number;
  stock_quantity?: number;
}

interface CreateInvoiceModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
  preSelectedCustomer?: any;
  initialItems?: InvoiceItem[];
  initialNotes?: string;
  initialTerms?: string;
  initialLpoNumber?: string;
  initialInvoiceDate?: string;
  initialDueDate?: string;
  sourceQuotationId?: string;
  initialCurrencyCode?: 'KES' | 'USD';
  initialExchangeRate?: number;
  initialFxDate?: string;
}

export function CreateInvoiceModal({ open, onOpenChange, onSuccess, preSelectedCustomer, initialItems, initialNotes, initialTerms, initialLpoNumber, initialInvoiceDate, initialDueDate, sourceQuotationId, initialCurrencyCode, initialExchangeRate, initialFxDate }: CreateInvoiceModalProps) {
  const [selectedCustomerId, setSelectedCustomerId] = useState(preSelectedCustomer?.id || '');
  const [invoiceDate, setInvoiceDate] = useState(new Date().toISOString().split('T')[0]);
  const [dueDate, setDueDate] = useState(
    new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
  );
  const [lpoNumber, setLpoNumber] = useState('');
  const { currency: globalCurrency } = useCurrency();
  const [currencyCode, setCurrencyCode] = useState<'KES' | 'USD'>(initialCurrencyCode || globalCurrency || 'KES');
  const [exchangeRate, setExchangeRate] = useState<number>(initialExchangeRate || 1);
  const previousRateRef = useRef<number>(1);
  const [notes, setNotes] = useState('');
  const [termsAndConditions, setTermsAndConditions] = useState('Payment due within 30 days of invoice date.');
  
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitProgress, setSubmitProgress] = useState<{
    step: string;
    current: number;
    total: number;
  } | null>(null);
  const [itemToDelete, setItemToDelete] = useState<InvoiceItem | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Get current user and company from context
  const { profile, loading: authLoading } = useAuth();
  const { data: companies } = useCompanies();
  const currentCompany = companies?.[0];
  const { data: customers, isLoading: loadingCustomers } = useCustomers(currentCompany?.id);
  const {
    data: searchedProducts,
    isLoading: loadingProducts,
    searchTerm: searchProduct,
    setSearchTerm: setSearchProduct,
    isSearching
  } = useOptimizedProductSearch(currentCompany?.id, open);
  const { data: popularProducts } = usePopularProducts(currentCompany?.id, 10);
  const { data: taxSettings } = useTaxSettings(currentCompany?.id);
  const createInvoiceWithItems = useCreateInvoiceWithItems();
  const generateDocNumber = useGenerateDocumentNumber();
  const { newItems, tempIdToActualIdMap, addNewItem, saveAllNewItems, clearNewItems } = useNewItemsAutoSave();

  // Get default tax rate
  const defaultTax = taxSettings?.find(tax => tax.is_default && tax.is_active);
  const defaultTaxRate = defaultTax?.rate || 16; // Fallback to 16% if no default is set

  // Handle pre-selected customer and initial prefill from quotation
  useEffect(() => {
    if (open) {
      console.log('📂 CreateInvoiceModal opened with props:', {
        open,
        hasPreSelectedCustomer: !!preSelectedCustomer,
        preSelectedCustomerId: preSelectedCustomer?.id,
        hasInitialItems: !!initialItems,
        initialItemsCount: initialItems?.length || 0,
        initialItems,
        initialNotes,
        initialTerms,
        initialCurrencyCode,
        initialExchangeRate
      });

      if (preSelectedCustomer) {
        console.log('✅ Setting preSelectedCustomer:', preSelectedCustomer.id);
        setSelectedCustomerId(preSelectedCustomer.id);
      }
      if (initialItems && initialItems.length > 0) {
        const mappedItems = initialItems.map((it, idx) => ({ ...it, id: it.id || `init-${idx}` }));
        console.log('✅ Setting initial items in modal:', {
          count: mappedItems.length,
          mappedItems
        });
        setItems(mappedItems);
      } else {
        console.log('⚠️ No initial items provided or items array is empty');
      }
      if (typeof initialNotes === 'string') {
        console.log('✅ Setting notes:', initialNotes);
        setNotes(initialNotes);
      }
      if (typeof initialTerms === 'string') {
        console.log('✅ Setting terms:', initialTerms);
        setTermsAndConditions(initialTerms);
      }
      if (typeof initialLpoNumber === 'string') setLpoNumber(initialLpoNumber);
      if (typeof initialInvoiceDate === 'string') {
        console.log('✅ Setting invoice date:', initialInvoiceDate);
        setInvoiceDate(initialInvoiceDate);
      } else if (typeof initialFxDate === 'string') {
        setInvoiceDate(initialFxDate);
      }
      if (typeof initialDueDate === 'string') {
        console.log('✅ Setting due date:', initialDueDate);
        setDueDate(initialDueDate);
      }
      // Initialize previousRateRef with the initial exchange rate to ensure correct currency conversions
      if (typeof initialExchangeRate === 'number') {
        console.log('✅ Setting previousRateRef to:', initialExchangeRate);
        previousRateRef.current = initialExchangeRate;
      }
    }
  }, [open, preSelectedCustomer, initialItems, initialNotes, initialTerms, initialLpoNumber, initialInvoiceDate, initialDueDate, initialExchangeRate, initialFxDate]);

  // Inherit global currency selection when opening the modal (unless initial currency was specified)
  useEffect(() => {
    if (!open) return;
    // Only change currency if no initial currency was provided and global currency differs
    if (!initialCurrencyCode && globalCurrency && globalCurrency !== currencyCode) {
      // Use existing handler to fetch and lock rate for the invoice date and convert existing item prices
      handleCurrencyChange(globalCurrency);
    }
  }, [open, globalCurrency, initialCurrencyCode]);

  // Use optimized search results or popular products when no search term
  const displayProducts = searchProduct.trim() ? searchedProducts : popularProducts;

  // Convert products to AutocompleteItem format
  const autocompleteItems: AutocompleteItem[] = (displayProducts || []).map(product => ({
    id: product.id,
    name: product.name,
    product_code: product.product_code,
    selling_price: product.selling_price || product.unit_price,
    stock_quantity: product.stock_quantity,
    description: product.description || `${product.name} - Product details`,
    category_name: product.category_name,
  }));

  const convertItemsByFactor = (factor: number) => {
    setItems(prev => prev.map(item => {
      const newUnit = parseFloat((item.unit_price * factor).toFixed(4));
      const { lineTotal, taxAmount } = calculateLineTotal(item, undefined, newUnit);
      return { ...item, unit_price: newUnit, line_total: lineTotal, tax_amount: taxAmount };
    }));
  };

  const handleCurrencyChange = async (newCurrency: 'KES' | 'USD') => {
    try {
      if (newCurrency === currencyCode) return;
      let newRate = 1;
      if (newCurrency === 'USD') {
        toast.info('Fetching USD/KES exchange rate...');
        newRate = await getExchangeRate('USD', 'KES', invoiceDate);
        if (!newRate || newRate <= 0) throw new Error('Invalid rate');
        toast.success(`Rate locked: 1 USD = ${newRate.toFixed(2)} KES`);
      } else {
        newRate = 1;
      }
      const factor = newRate / previousRateRef.current;
      convertItemsByFactor(factor);
      previousRateRef.current = newRate;
      setExchangeRate(newRate);
      setCurrencyCode(newCurrency);
    } catch (e: any) {
      console.error('Currency change failed:', e);
      toast.error(e?.message || 'Failed to change currency');
    }
  };

  const fetchAndSetRate = async () => {
    try {
      toast.info('Fetching exchange rate...');
      const rate = currencyCode === 'USD'
        ? await getExchangeRate('USD', 'KES', invoiceDate)
        : 1;
      if (!rate || rate <= 0) throw new Error('Invalid exchange rate');
      const factor = rate / exchangeRate;
      convertItemsByFactor(factor);
      previousRateRef.current = rate;
      setExchangeRate(rate);
      const msg = currencyCode === 'USD'
        ? `Rate updated: 1 USD = ${rate.toFixed(2)} KES`
        : 'Currency set to KES (no conversion needed)';
      toast.success(msg);
    } catch (e: any) {
      console.error('Failed to fetch rate:', e);
      toast.error(e?.message || 'Failed to fetch exchange rate');
    }
  };

  const addItem = (product: AutocompleteItem) => {
    const existingItem = items.find(item => item.product_id === product.id);
    const availableStockRaw = (product as any).stock_quantity; const availableStock = Number(availableStockRaw ?? 0); const hasStockInfo = availableStockRaw !== undefined && availableStockRaw !== null;

    if (existingItem) {
      const nextQty = existingItem.quantity + 1;
      if (hasStockInfo && availableStock <= 0) {
        toast.warning(`"${product.name}" is out of stock (available: ${availableStock}).`);
      } else if (hasStockInfo && nextQty > availableStock) {
        toast.warning(`"${product.name}" quantity (${nextQty}) exceeds available stock (${availableStock}).`);
      }
      updateItemQuantity(existingItem.id, nextQty);
      return;
    }

    // Use defensive price fallback - try selling_price first, then unit_price
    const priceBase = Number(product.selling_price || 0);
    if (isNaN(priceBase) || priceBase === 0) {
      console.warn('Product price missing or invalid for product:', product);
      toast.warning(`Product \"${product.name}\" has no price set`);
    }
    // Convert KES product price to USD if invoice is in USD
    const price = currencyCode === 'USD' && exchangeRate > 1 ? priceBase / exchangeRate : priceBase;

    // Auto-populate with product details and smart defaults
    const newItem: InvoiceItem = {
      id: `temp-${Date.now()}`,
      product_id: product.id,
      product_name: product.name, // Store product name for historical record
      description: product.description || '',
      quantity: 1,
      unit_price: price,
      discount_before_vat: 0,
      tax_percentage: defaultTaxRate, // Auto-apply default tax rate
      tax_amount: 0,
      tax_inclusive: true, // Default to tax inclusive for easier pricing
      line_total: price,
      stock_quantity: availableStock,
    };

    // Calculate initial tax and line total with default tax
    const { lineTotal, taxAmount } = calculateLineTotal(newItem);
    newItem.line_total = lineTotal;
    newItem.tax_amount = taxAmount;

    setItems([...items, newItem]);
    setSearchProduct('');

    if (hasStockInfo && availableStock <= 0) {
      toast.warning(`"${product.name}" is out of stock (available: ${availableStock}).`);
    }

    // Show success message with calculated totals
    toast.success(`Added "${product.name}" - ${formatCurrency(lineTotal)} (incl. tax)`);
  };

  const handleCreateNewItem = async (itemData: NewItemData): Promise<AutocompleteItem> => {
    // Create temporary ID for this item
    const tempId = `new-${Date.now()}`;

    // Add to new items queue for auto-save
    addNewItem(itemData, tempId);

    // Return immediately with a temporary item that can be used in the form
    return {
      id: tempId,
      name: itemData.name,
      product_code: itemData.product_code,
      selling_price: itemData.selling_price,
      description: itemData.description,
      stock_quantity: 0,
    };
  };

  const calculateLineTotal = (item: InvoiceItem, quantity?: number, unitPrice?: number, discountPercentage?: number, taxPercentage?: number, taxInclusive?: boolean) => {
    const qty = quantity ?? item.quantity;
    const price = unitPrice ?? item.unit_price;
    const discount = discountPercentage ?? item.discount_before_vat ?? 0;
    const tax = taxPercentage ?? item.tax_percentage;
    const inclusive = taxInclusive ?? item.tax_inclusive;

    // Calculate base amount after discount
    const baseAmount = qty * price;
    const discountAmount = baseAmount * (discount / 100);
    const afterDiscountAmount = baseAmount - discountAmount;

    let taxAmount = 0;
    let lineTotal = 0;

    if (tax === 0 || !inclusive) {
      // No tax or tax checkbox unchecked
      lineTotal = afterDiscountAmount;
      taxAmount = 0;
    } else {
      // Tax checkbox checked: add tax to the discounted amount
      taxAmount = afterDiscountAmount * (tax / 100);
      lineTotal = afterDiscountAmount + taxAmount;
    }

    return { lineTotal, taxAmount, discountAmount };
  };

  const updateItemQuantity = (itemId: string, quantity: number) => {
    if (quantity <= 0) {
      removeItem(itemId);
      return;
    }

    setItems(items.map(item => {
      if (item.id === itemId) {
        const availableStockRaw = item.stock_quantity;
        const availableStock = Number(availableStockRaw ?? 0);
        const hasStockInfo = availableStockRaw !== undefined && availableStockRaw !== null;
        if (hasStockInfo && item.product_id && availableStock <= 0) {
          toast.warning(`"${item.product_name}" is out of stock (available: ${availableStock}).`);
        } else if (hasStockInfo && item.product_id && quantity > availableStock) {
          toast.warning(`"${item.product_name}" quantity (${quantity}) exceeds available stock (${availableStock}).`);
        }
        const { lineTotal, taxAmount } = calculateLineTotal(item, quantity);
        return { ...item, quantity, line_total: lineTotal, tax_amount: taxAmount };
      }
      return item;
    }));
  };

  const updateItemPrice = (itemId: string, unitPrice: number) => {
    setItems(items.map(item => {
      if (item.id === itemId) {
        const { lineTotal, taxAmount } = calculateLineTotal(item, undefined, unitPrice);
        return { ...item, unit_price: unitPrice, line_total: lineTotal, tax_amount: taxAmount };
      }
      return item;
    }));
  };

  const updateItemVAT = (itemId: string, vatPercentage: number) => {
    setItems(items.map(item => {
      if (item.id === itemId) {
        const { lineTotal, taxAmount } = calculateLineTotal(item, undefined, undefined, 0, vatPercentage);
        return { ...item, tax_percentage: vatPercentage, line_total: lineTotal, tax_amount: taxAmount };
      }
      return item;
    }));
  };

  const updateItemTax = (itemId: string, taxPercentage: number) => {
    setItems(items.map(item => {
      if (item.id === itemId) {
        const { lineTotal, taxAmount } = calculateLineTotal(item, undefined, undefined, undefined, taxPercentage);
        return { ...item, tax_percentage: taxPercentage, line_total: lineTotal, tax_amount: taxAmount };
      }
      return item;
    }));
  };

  const updateItemDiscountBeforeVat = (itemId: string, discountBeforeVat: number) => {
    setItems(items.map(item => {
      if (item.id === itemId) {
        const { lineTotal, taxAmount } = calculateLineTotal(item, undefined, undefined, discountBeforeVat);
        return { ...item, discount_before_vat: discountBeforeVat, line_total: lineTotal, tax_amount: taxAmount };
      }
      return item;
    }));
  };

  const updateItemTaxInclusive = (itemId: string, taxInclusive: boolean) => {
    setItems(items.map(item => {
      if (item.id === itemId) {
        // When checking VAT Inclusive, auto-apply default tax rate if no VAT is set
        let newTaxPercentage = item.tax_percentage;
        if (taxInclusive && item.tax_percentage === 0) {
          newTaxPercentage = defaultTaxRate;
        }
        // When unchecking VAT Inclusive, reset VAT to 0
        if (!taxInclusive) {
          newTaxPercentage = 0;
        }

        const { lineTotal, taxAmount } = calculateLineTotal(item, undefined, undefined, undefined, newTaxPercentage, taxInclusive);
        return { ...item, tax_inclusive: taxInclusive, tax_percentage: newTaxPercentage, line_total: lineTotal, tax_amount: taxAmount };
      }
      return item;
    }));
  };

  const removeItem = (itemId: string) => {
    const item = items.find(i => i.id === itemId);
    if (item) {
      setItemToDelete(item);
      setShowDeleteConfirm(true);
    }
  };

  const handleConfirmDeleteItem = () => {
    if (itemToDelete) {
      setItems(items.filter(item => item.id !== itemToDelete.id));
      setItemToDelete(null);
      setShowDeleteConfirm(false);
    }
  };


  const formatCurrency = (amount: number) => formatCurrencyUtil(Number(amount) || 0, currencyCode || 'KES');

  const subtotal = items.reduce((sum, item) => {
    // Calculate subtotal as base amount minus discounts
    const baseAmount = item.quantity * item.unit_price;
    const discountAmount = baseAmount * ((item.discount_before_vat || 0) / 100);
    return sum + (baseAmount - discountAmount);
  }, 0);
  const totalDiscountAmount = items.reduce((sum, item) => {
    const baseAmount = item.quantity * item.unit_price;
    return sum + (baseAmount * ((item.discount_before_vat || 0) / 100));
  }, 0);
  const taxAmount = items.reduce((sum, item) => sum + (item.tax_amount || 0), 0);
  const totalAmount = items.reduce((sum, item) => sum + item.line_total, 0);
  const balanceDue = totalAmount; // Full amount due initially

  const handleSubmit = async () => {
    if (!selectedCustomerId) {
      toast.error('Please select a customer');
      return;
    }

    if (items.length === 0) {
      toast.error('Please add at least one item');
      return;
    }

    const stockIssues = items.filter(item => item.product_id && item.stock_quantity !== undefined && item.stock_quantity !== null && Number(item.quantity) > Number(item.stock_quantity ?? 0));
    if (stockIssues.length > 0) {
      const names = stockIssues.map(i => `${i.product_name} (need ${i.quantity}, available ${Number(i.stock_quantity ?? 0)})`).slice(0, 3).join('; ');
      toast.error(`Insufficient stock: ${names}${stockIssues.length > 3 ? '...' : ''}`);
      return;
    }

    // Validate required fields
    if (!currentCompany?.id) {
      toast.error('No company selected. Please ensure you are associated with a company.');
      return;
    }

    // Check if auth is still loading
    if (authLoading) {
      toast.info('Please wait, authenticating user...');
      return;
    }

    // Check if user is authenticated and has profile
    if (!profile?.id) {
      toast.error('User not authenticated. Please sign in and try again.');
      return;
    }

    // Save any new items before submitting the invoice
    if (newItems.length > 0) {
      try {
        await saveAllNewItems(currentCompany.id);

        // Update items array with actual product IDs
        setItems(prevItems => prevItems.map(item => {
          const actualId = tempIdToActualIdMap.get(item.product_id);
          if (actualId) {
            return { ...item, product_id: actualId };
          }
          return item;
        }));
      } catch (error) {
        toast.error('Failed to save new items. Please try again.');
        return;
      }
    }

    setIsSubmitting(true);
    setSubmitProgress({
      step: 'Preparing invoice data...',
      current: 1,
      total: 4
    });

    try {
      // Step 1: Generate invoice number
      setSubmitProgress({
        step: 'Generating invoice number...',
        current: 1,
        total: 4
      });

      const invoiceNumber = await generateDocNumber.mutateAsync({
        companyId: currentCompany.id,
        type: 'invoice'
      });

      // Step 2: Prepare invoice data
      setSubmitProgress({
        step: 'Preparing invoice data...',
        current: 2,
        total: 4
      });

      // Ensure DB has currency columns (safe no-op if already present)
      await ensureInvoiceCurrencyColumns();

      // Lock exchange rate at creation time (USD→KES conversion)
      let effectiveRate = 1;
      if (currencyCode === 'USD') {
        effectiveRate = exchangeRate;
        if (!Number.isFinite(effectiveRate) || effectiveRate <= 0) {
          toast.info('Fetching exchange rate for invoice date...');
          effectiveRate = await getExchangeRate('USD', 'KES', invoiceDate);
          if (!effectiveRate || effectiveRate <= 0) {
            throw new Error('Unable to fetch exchange rate for the selected date');
          }
        }
      }

      // Convert all amounts from USD to KES (if USD invoice)
      // Items are stored in display currency; convert to KES for database storage
      const adjustedItems = items.map(item => ({
        product_id: item.product_id,
        product_name: item.product_name,
        description: item.description,
        quantity: item.quantity,
        unit_price: currencyCode === 'USD' ? Number(item.unit_price) * effectiveRate : Number(item.unit_price),
        discount_before_vat: item.discount_before_vat || 0,
        tax_percentage: item.tax_percentage,
        tax_amount: currencyCode === 'USD' ? Number(item.tax_amount || 0) * effectiveRate : Number(item.tax_amount || 0),
        tax_inclusive: item.tax_inclusive,
        line_total: currencyCode === 'USD' ? Number(item.line_total) * effectiveRate : Number(item.line_total)
      }));

      const adjustedSubtotal = currencyCode === 'USD' ? subtotal * effectiveRate : subtotal;
      const adjustedTaxAmount = currencyCode === 'USD' ? taxAmount * effectiveRate : taxAmount;
      const adjustedTotalAmount = currencyCode === 'USD' ? totalAmount * effectiveRate : totalAmount;
      const adjustedBalanceDue = adjustedTotalAmount;

      const invoiceData = {
        company_id: currentCompany.id,
        customer_id: selectedCustomerId,
        invoice_number: invoiceNumber,
        invoice_date: invoiceDate,
        due_date: dueDate,
        lpo_number: lpoNumber || null,
        quotation_id: sourceQuotationId || null,
        status: 'draft',
        subtotal: adjustedSubtotal,
        tax_amount: adjustedTaxAmount,
        total_amount: adjustedTotalAmount,
        paid_amount: 0,
        balance_due: adjustedBalanceDue,
        terms_and_conditions: termsAndConditions,
        notes: notes,
        created_by: profile?.id,
        currency_code: currencyCode,
        exchange_rate: effectiveRate,
        fx_date: invoiceDate
      };

      const invoiceItems = adjustedItems;

      // Step 3: Create invoice and items
      setSubmitProgress({
        step: `Creating invoice with ${items.length} items...`,
        current: 3,
        total: 4
      });

      await createInvoiceWithItems.mutateAsync({
        invoice: invoiceData,
        items: invoiceItems
      });

      // Step 4: Finalizing
      setSubmitProgress({
        step: 'Finalizing invoice creation...',
        current: 4,
        total: 4
      });

      toast.success(`Invoice ${invoiceNumber} created successfully!`);
      onSuccess();
      onOpenChange(false);
      resetForm();
    } catch (error) {
      console.error('Error creating invoice:', error);
      console.error('Error type:', typeof error);
      console.error('Error details:', JSON.stringify(error, null, 2));

      let errorMessage = 'Unknown error occurred';

      if (error instanceof Error) {
        errorMessage = error.message;
      } else if (error && typeof error === 'object') {
        const supabaseError = error as any;
        if (supabaseError.message) {
          errorMessage = supabaseError.message;
        } else if (supabaseError.details) {
          errorMessage = supabaseError.details;
        } else if (supabaseError.hint) {
          errorMessage = supabaseError.hint;
        } else if (supabaseError.error?.message) {
          errorMessage = supabaseError.error.message;
        } else {
          errorMessage = 'Database operation failed. Please check your data and try again.';
        }
      } else if (typeof error === 'string') {
        errorMessage = error;
      }

      toast.error(`Failed to create invoice: ${errorMessage}`);
    } finally {
      setIsSubmitting(false);
      setSubmitProgress(null);
    }
  };

  const resetForm = () => {
    setSelectedCustomerId('');
    setInvoiceDate(new Date().toISOString().split('T')[0]);
    setDueDate(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]);
    setLpoNumber('');
    setNotes('');
    setTermsAndConditions('Payment due within 30 days of invoice date.');
    setItems([]);
    setSearchProduct('');
    clearNewItems();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-6xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center space-x-2">
            <Receipt className="h-5 w-5 text-primary" />
            <span>Create New Invoice</span>
          </DialogTitle>
          <DialogDescription>
            Create a detailed invoice with multiple items for your customer
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left Column - Invoice Details */}
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Invoice Details</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {/* Customer Selection */}
                <div className="space-y-2">
                  <Label htmlFor="customer">Customer *</Label>
                  <Select value={selectedCustomerId} onValueChange={setSelectedCustomerId}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select a customer" />
                    </SelectTrigger>
                    <SelectContent>
                      {loadingCustomers ? (
                        <div className="px-2 py-1.5 text-sm text-muted-foreground">Loading customers...</div>
                      ) : (
                        customers?.map((customer) => (
                          <SelectItem key={customer.id} value={customer.id}>
                            {customer.name} ({customer.customer_code})
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                </div>

                {/* Currency */}
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="currency">Currency *</Label>
                    <Select value={currencyCode} onValueChange={(v) => handleCurrencyChange(v as 'KES' | 'USD')}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select currency" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="KES">KES (Kenyan Shilling)</SelectItem>
                        <SelectItem value="USD">USD (US Dollar)</SelectItem>
                      </SelectContent>
                    </Select>
                    {currencyCode === 'USD' && (
                      <p className="text-xs text-muted-foreground mt-1">
                        Amounts will be converted to KES at the locked rate
                      </p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="rate">Exchange Rate</Label>
                    <div className="flex items-center gap-2">
                      <Input
                        id="rate"
                        value={currencyCode === 'USD' ? `1 USD = ${exchangeRate.toFixed(2)} KES` : `KES (baseline)`}
                        readOnly
                      />
                      <Button type="button" variant="outline" onClick={fetchAndSetRate} disabled={currencyCode === 'KES'}>
                        <Calculator className="h-4 w-4 mr-1" />
                        Fetch
                      </Button>
                    </div>
                  </div>
                </div>

                {/* Dates */}
                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="invoice_date">Invoice Date *</Label>
                    <Input
                      id="invoice_date"
                      type="date"
                      value={invoiceDate}
                      onChange={(e) => setInvoiceDate(e.target.value)}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="due_date">Due Date *</Label>
                    <Input
                      id="due_date"
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                    />
                  </div>
                </div>

                {/* LPO Number */}
                <div className="space-y-2">
                  <Label htmlFor="lpo_number">LPO Number (Optional)</Label>
                  <Input
                    id="lpo_number"
                    type="text"
                    value={lpoNumber}
                    onChange={(e) => setLpoNumber(e.target.value)}
                    placeholder="Enter LPO reference number"
                  />
                </div>

                {/* Notes */}
                <div className="space-y-2">
                  <Label htmlFor="notes">Notes</Label>
                  <Textarea
                    id="notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    rows={3}
                    placeholder="Additional notes for this invoice..."
                  />
                </div>

                {/* Terms and Conditions */}
                <div className="space-y-2">
                  <Label htmlFor="terms">Terms and Conditions</Label>
                  <Textarea
                    id="terms"
                    value={termsAndConditions}
                    onChange={(e) => setTermsAndConditions(e.target.value)}
                    rows={3}
                  />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Right Column - Product Selection */}
          <div className="space-y-4">
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">Add Products</CardTitle>
              </CardHeader>
              <CardContent>
                <ItemAutocomplete
                  items={autocompleteItems}
                  isLoading={loadingProducts || isSearching}
                  onSelectItem={addItem}
                  onCreateNewItem={handleCreateNewItem}
                  placeholder="Search products by name or code..."
                  allowNew={true}
                  showPrices={true}
                  currencyCode={currencyCode}
                />
                {newItems.length > 0 && (
                  <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-lg">
                    <p className="text-sm text-blue-700">
                      {newItems.length} new product(s) will be added to your inventory when you submit.
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </div>

        {/* Items Table */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              <span>Invoice Items</span>
              <Badge variant="outline">{items.length} items</Badge>
            </CardTitle>
          </CardHeader>
          <CardContent>
            {items.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                No items added yet. Search and select products to add them.
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12 text-center">Item #</TableHead>
                    <TableHead className="min-w-[150px]">Name</TableHead>
                    <TableHead className="flex-1">Description</TableHead>
                    <TableHead>Qty</TableHead>
                    <TableHead>Unit Price</TableHead>
                    <TableHead>Disc. Before VAT</TableHead>
                    <TableHead>VAT %</TableHead>
                    <TableHead>VAT Incl.</TableHead>
                    <TableHead>Line Total</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item, index) => (
                    <TableRow key={item.id}>
                      <TableCell className="w-12 text-center">{index + 1}</TableCell>
                      <TableCell className="font-medium">{item.product_name}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{item.description || '-'}</TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          value={item.quantity}
                          onChange={(e) => updateItemQuantity(item.id, parseInt(e.target.value) || 0)}
                          className="w-20"
                          min="1"
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          value={item.unit_price}
                          onChange={(e) => updateItemPrice(item.id, parseFloat(e.target.value) || 0)}
                          className="w-24"
                          step="0.01"
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          value={item.discount_before_vat || 0}
                          onChange={(e) => updateItemDiscountBeforeVat(item.id, parseFloat(e.target.value) || 0)}
                          className="w-24"
                          step="0.01"
                          placeholder="0.00"
                        />
                      </TableCell>
                      <TableCell>
                        <Input
                          type="number"
                          value={item.tax_percentage}
                          onChange={(e) => updateItemTax(item.id, parseFloat(e.target.value) || 0)}
                          className="w-20"
                          min="0"
                          max="100"
                          step="0.1"
                          placeholder="0"
                          disabled={item.tax_inclusive}
                        />
                      </TableCell>
                      <TableCell>
                        <Checkbox
                          checked={item.tax_inclusive}
                          onCheckedChange={(checked) => updateItemTaxInclusive(item.id, !!checked)}
                        />
                      </TableCell>
                      <TableCell className="font-semibold">
                        {formatCurrency(item.line_total)}
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => removeItem(item.id)}
                          className="h-8 w-8 sm:h-9 sm:w-9 text-destructive hover:text-destructive hover:bg-destructive/10"
                        >
                          <Trash2 className="h-3.5 sm:h-4 w-3.5 sm:w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}

            {/* Totals */}
            {items.length > 0 && (
              <div className="mt-6 border-t pt-4">
                <div className="flex justify-end">
                  <div className="w-80 space-y-2">
                    <div className="flex justify-between">
                      <span>Subtotal:</span>
                      <span className="font-semibold">{formatCurrency(items.reduce((sum, item) => sum + (item.quantity * item.unit_price), 0))}</span>
                    </div>
                    {totalDiscountAmount > 0 && (
                      <div className="flex justify-between text-destructive">
                        <span>Discount:</span>
                        <span className="font-semibold">-{formatCurrency(totalDiscountAmount)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span>After Discount:</span>
                      <span className="font-semibold">{formatCurrency(subtotal)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>VAT:</span>
                      <span className="font-semibold">{formatCurrency(taxAmount)}</span>
                    </div>
                    <div className="flex justify-between text-lg border-t pt-2">
                      <span className="font-bold">Total:</span>
                      <span className="font-bold text-primary">{formatCurrency(totalAmount)}</span>
                    </div>
                    <div className="flex justify-between text-sm text-muted-foreground">
                      <span>Items: {items.length}</span>
                      <span>Balance Due: {formatCurrency(balanceDue)}</span>
                    </div>
                    {currencyCode === 'USD' && Number.isFinite(exchangeRate) && exchangeRate > 0 && (
                      <div className="mt-3 p-2 bg-blue-50 border border-blue-200 rounded text-xs text-blue-700">
                        ℹ️ Amounts converted at locked rate: 1 USD = {exchangeRate.toFixed(2)} KES (on {invoiceDate})
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Progress Indicator */}
        {submitProgress && (
          <Card className="bg-blue-50 border-blue-200">
            <CardContent className="pt-6">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-blue-900">
                    {submitProgress.step}
                  </span>
                  <span className="text-xs text-blue-700">
                    {submitProgress.current} of {submitProgress.total}
                  </span>
                </div>
                <div className="w-full bg-blue-200 rounded-full h-2">
                  <div
                    className="bg-blue-600 h-2 rounded-full transition-all duration-300"
                    style={{ width: `${(submitProgress.current / submitProgress.total) * 100}%` }}
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isSubmitting}
            className="h-9 sm:h-10 px-3 sm:px-4"
          >
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={isSubmitting || !selectedCustomerId || items.length === 0}
            className="h-9 sm:h-10 px-3 sm:px-4 w-full sm:w-auto"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                <span className="hidden sm:inline">{submitProgress ? 'Processing...' : 'Creating...'}</span>
                <span className="sm:hidden text-xs">{submitProgress ? 'Processing' : 'Creating'}</span>
              </>
            ) : (
              <>
                <Receipt className="mr-1 sm:mr-2 h-4 w-4" />
                <span className="hidden sm:inline">Create Invoice</span>
                <span className="sm:hidden text-xs">Create</span>
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>

      <DeleteConfirmationModal
        open={showDeleteConfirm}
        onOpenChange={setShowDeleteConfirm}
        onConfirm={handleConfirmDeleteItem}
        title="Delete Line Item"
        description="This line item will be removed from the invoice. This action cannot be undone."
        itemName={itemToDelete?.product_name}
      />
    </Dialog>
  );
}

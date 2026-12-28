import { useState, useEffect } from 'react';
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
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { 
  DollarSign,
  CreditCard,
  Calendar,
  Receipt,
  User,
  AlertTriangle
} from 'lucide-react';
import { toast } from 'sonner';
import { useCurrency } from '@/contexts/CurrencyContext';
import { convertAmount } from '@/utils/currency';
import { parseErrorMessageWithCodes } from '@/utils/errorHelpers';
import { useCreatePayment } from '@/hooks/useDatabase';
import { useInvoicesFixed as useInvoices } from '@/hooks/useInvoicesFixed';
import { useCurrentCompany } from '@/contexts/CompanyContext';
import { useAuth } from '@/contexts/AuthContext';
import { useLoyaltyCustomer } from '@/hooks/useLoyalty';
import { PaymentAllocationQuickFix } from './PaymentAllocationQuickFix';
import { formatCurrency as formatCurrencyUtil } from '@/utils/formatCurrency';
import { normalizeInvoiceAmount } from '@/utils/currency';

interface RecordPaymentModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
  invoice?: any;
}

export function RecordPaymentModal({ open, onOpenChange, onSuccess, invoice }: RecordPaymentModalProps) {
  const [paymentData, setPaymentData] = useState({
    invoice_id: invoice?.id || '',
    amount: invoice?.balance_due || 0,
    payment_date: new Date().toISOString().split('T')[0],
    payment_method: 'bank_transfer',
    reference_number: '',
    notes: '',
    customer_name: invoice?.customers?.name || ''
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [allocationFailed, setAllocationFailed] = useState(false);
  const [pointsToRedeem, setPointsToRedeem] = useState(0);

  // Reset allocation failed state when modal closes
  useEffect(() => {
    if (!open) {
      setAllocationFailed(false);
    }
  }, [open]);

  // Fetch all available invoices for selection
  const { currentCompany } = useCurrentCompany();
  const { isAdmin } = useAuth();
  const { data: invoices = [] } = useInvoices(currentCompany?.id);
  const createPaymentMutation = useCreatePayment();
  
  // Include all invoices for manual payment adjustments (including fully paid ones)
  const availableInvoices = invoices.filter(inv =>
    inv.total_amount !== null && inv.total_amount !== undefined
  );
  const selectedInvoice = invoice || availableInvoices.find(inv => inv.id === paymentData.invoice_id);
  const { data: loyaltyCustomer } = useLoyaltyCustomer(selectedInvoice?.customer_id);
  const invoiceCurrency = (selectedInvoice?.currency_code as 'KES' | 'USD') || 'KES';
  const invoiceRate = Number(selectedInvoice?.exchange_rate) || 1;
  const availablePoints = Number(loyaltyCustomer?.available || 0);
  const kesPerPoint = Number(loyaltyCustomer?.value || 0) / Math.max(availablePoints, 1);
  const currentBalance = Number(selectedInvoice?.balance_due ?? (selectedInvoice?.total_amount || 0) - (selectedInvoice?.paid_amount || 0));
  // Loyalty points are valued in KES; convert invoice balance/payment to KES for comparison when needed
  const balanceInKes = invoiceCurrency === 'USD' ? currentBalance * invoiceRate : currentBalance;
  const paymentInKes = invoiceCurrency === 'USD' ? (Number(paymentData.amount) || 0) * invoiceRate : (Number(paymentData.amount) || 0);
  const maxApplicablePoints = Math.max(
    0,
    Math.min(
      availablePoints,
      Math.floor((Math.max(0, balanceInKes - Math.max(0, paymentInKes)) + 0.000001) / Math.max(kesPerPoint, 0.000001))
    )
  );
  const appliedPoints = Math.min(pointsToRedeem, maxApplicablePoints);
  const pointsValue = appliedPoints * kesPerPoint;

  const { currency, rate, format } = useCurrency();
  // Invoice amounts are stored in KES. Normalize to the invoice's own currency for display.
  const formatStored = (amount: number) => {
    const normalized = normalizeInvoiceAmount(Number(amount) || 0, invoiceCurrency, invoiceRate, invoiceCurrency, rate);
    return formatCurrencyUtil(normalized, invoiceCurrency);
  };
  // For values already in the invoice currency (user-entered amounts)
  const formatEntered = (amount: number) => formatCurrencyUtil(Number(amount) || 0, invoiceCurrency);
  const formatKes = (amount: number) => formatCurrencyUtil(Number(amount) || 0, 'KES');
  const toDisplayCurrency = (storedKesAmount: number) =>
    normalizeInvoiceAmount(Number(storedKesAmount) || 0, invoiceCurrency, invoiceRate, invoiceCurrency, rate);

  useEffect(() => {
    if (open && invoice) {
      const rawBalance = Number(invoice.balance_due ?? (invoice.total_amount || 0) - (invoice.paid_amount || 0));
      const displayBalance = normalizeInvoiceAmount(rawBalance, (invoice.currency_code === 'USD' ? 'USD' : 'KES'), Number(invoice.exchange_rate) || 1, (invoice.currency_code === 'USD' ? 'USD' : 'KES'), rate);
      setPaymentData(prev => ({
        ...prev,
        invoice_id: invoice.id,
        amount: displayBalance,
        customer_name: invoice.customers?.name || ''
      }));
    }
  }, [open, invoice?.id, invoice?.balance_due, rate]);

  const handleInputChange = (field: string, value: any) => {
    setPaymentData(prev => ({
      ...prev,
      [field]: value
    }));
  };

  const handleSubmit = async () => {
    // Validate that an invoice is selected
    if (!paymentData.invoice_id) {
      toast.error('Please select an invoice. Payments can only be made against invoices.');
      return;
    }

    if (!paymentData.amount || paymentData.amount === 0) {
      toast.error('Please enter a valid payment amount (can be negative for refunds/adjustments)');
      return;
    }

    // Allow manual adjustments: warn about overpayments but don't prevent them
    if (paymentData.amount > currentBalance && currentBalance > 0) {
      console.warn(`Payment amount (${paymentData.amount}) exceeds outstanding balance (${currentBalance}) - this will create an overpayment`);
    }

    if (!paymentData.payment_method) {
      toast.error('Please select a payment method');
      return;
    }

    if (pointsToRedeem > 0) {
      if (!isAdmin) {
        toast.error('Only administrators can apply loyalty points');
        return;
      }
      if (!Number.isInteger(pointsToRedeem) || pointsToRedeem > availablePoints) {
        toast.error('Selected loyalty points exceed the customer balance');
        return;
      }
      if (paymentData.amount <= 0) {
        toast.error('A positive payment is required when applying loyalty points');
        return;
      }
      if (appliedPoints <= 0) {
        toast.error('The invoice balance cannot accept any loyalty points after this payment');
        return;
      }
    }

    if (!currentCompany?.id) {
      toast.error('Company not found. Please refresh and try again.');
      return;
    }

    setIsSubmitting(true);
    try {
      // Generate payment number
      const paymentNumber = `PAY-${Date.now()}`;

      // Map UI payment method values to database enum values
      const mapPaymentMethod = (method: string) => {
        switch (method) {
          case 'mpesa':
            return 'mobile_money';
          default:
            return method;
        }
      };

      // Amount is entered in the invoice's currency (USD/KES).
      // Send the currency amount as entered; the hook converts to KES for invoice balance/allocation math.
      const paymentRecord = {
        company_id: selectedInvoice?.company_id || currentCompany.id,
        customer_id: selectedInvoice?.customer_id || null,
        invoice_id: paymentData.invoice_id, // Required for payment allocation
        payment_number: paymentNumber,
        payment_date: paymentData.payment_date,
        amount: Number(paymentData.amount) || 0,
        payment_method: mapPaymentMethod(paymentData.payment_method),
        reference_number: paymentData.reference_number || paymentNumber,
        notes: paymentData.notes,
        currency_code: invoiceCurrency,
        exchange_rate: invoiceRate,
        fx_date: selectedInvoice?.fx_date || paymentData.payment_date
      };

      const result = await createPaymentMutation.mutateAsync(appliedPoints > 0
        ? { ...paymentRecord, points_to_redeem: appliedPoints }
        : paymentRecord);

      // Check if payment was recorded but allocation might have failed
      if (result.fallback_used) {
        if (result.allocation_failed) {
          setAllocationFailed(true);
          toast.success(`Payment of ${formatEntered(paymentData.amount)} recorded successfully!`, {
            description: "However, payment allocation failed. See the fix options below."
          });
        } else {
          toast.success(`Payment of ${formatEntered(paymentData.amount)} recorded successfully!`, {
            description: "Payment allocation may require manual setup. Check the payments list."
          });
        }
      } else {
        toast.success(`Payment of ${formatEntered(paymentData.amount)} recorded successfully!`);
        setAllocationFailed(false);
      }
      onSuccess();
      onOpenChange(false);
      resetForm();
    } catch (error) {
      console.error('Error recording payment:', error);
      console.error('Error details:', JSON.stringify(error, null, 2));

      const errorMessage = parseErrorMessageWithCodes(error, 'payment');

      toast.error(errorMessage, {
        duration: 6000,
        description: 'Check the console for technical details'
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetForm = () => {
    const inv = invoice || null;
    const rawBalance = Number(inv?.balance_due ?? (inv?.total_amount || 0) - (inv?.paid_amount || 0));
    const invCurrency = (inv?.currency_code === 'USD' ? 'USD' : 'KES') as 'USD' | 'KES';
    const invRate = Number(inv?.exchange_rate) || 1;
    const displayBalance = inv ? normalizeInvoiceAmount(rawBalance, invCurrency, invRate, invCurrency, rate) : 0;
    setPaymentData({
      invoice_id: inv?.id || '',
      amount: displayBalance,
      payment_date: new Date().toISOString().split('T')[0],
      payment_method: 'bank_transfer',
      reference_number: '',
      notes: '',
      customer_name: inv?.customers?.name || ''
    });
    setPointsToRedeem(0);
    setAllocationFailed(false);
  };

  const getMethodIcon = (method: string) => {
    switch (method) {
      case 'cash':
        return <DollarSign className="h-4 w-4" />;
      case 'bank_transfer':
        return <CreditCard className="h-4 w-4" />;
      case 'mpesa':
        return <DollarSign className="h-4 w-4" />;
      case 'cheque':
        return <Receipt className="h-4 w-4" />;
      default:
        return <DollarSign className="h-4 w-4" />;
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center space-x-2">
            <DollarSign className="h-5 w-5 text-success" />
            <span>Record Payment</span>
          </DialogTitle>
          <DialogDescription>
            Record a payment against an invoice. All payments must be linked to an invoice.
          </DialogDescription>
          {!invoice && (
            <div className="bg-warning-light border border-warning/20 rounded-lg p-3 mt-2">
              <div className="flex items-center space-x-2">
                <AlertTriangle className="h-4 w-4 text-warning" />
                <span className="text-sm font-medium text-warning">Invoice Required</span>
              </div>
              <p className="text-xs text-warning mt-1">
                Payments can only be recorded against existing invoices. Please select an invoice below.
              </p>
            </div>
          )}
        </DialogHeader>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Invoice Selection and Information */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center space-x-2">
                <Receipt className="h-4 w-4" />
                <span>Invoice Information</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {!invoice && (
                <div className="space-y-2">
                  <Label htmlFor="invoice_select">Select Invoice *</Label>
                  <Select 
                    value={paymentData.invoice_id} 
                    onValueChange={(value) => {
                      const selectedInv = availableInvoices.find(inv => inv.id === value);
                      const rawBalance = Number(selectedInv?.balance_due || selectedInv?.total_amount || 0);
                      const invCurrency = (selectedInv?.currency_code === 'USD' ? 'USD' : 'KES') as 'USD' | 'KES';
                      const invRate = Number(selectedInv?.exchange_rate) || rate;
                      const displayBalance = normalizeInvoiceAmount(rawBalance, invCurrency, invRate, invCurrency, rate);
                      handleInputChange('invoice_id', value);
                      handleInputChange('amount', displayBalance);
                      handleInputChange('customer_name', selectedInv?.customers?.name || '');
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Choose an invoice to pay" />
                    </SelectTrigger>
                    <SelectContent>
                      {availableInvoices.map((inv) => (
                        <SelectItem key={inv.id} value={inv.id}>
                          <div className="flex justify-between items-center w-full">
                            <span>{inv.invoice_number} - {inv.customers?.name}</span>
                            <span className="ml-2 text-sm text-muted-foreground">
                              {formatCurrencyUtil(Number(inv.balance_due || inv.total_amount || 0), (inv.currency_code as 'KES' | 'USD') || 'KES')}
                            </span>
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {availableInvoices.length === 0 && (
                    <p className="text-sm text-muted-foreground">
                      No invoices found.
                    </p>
                  )}
                </div>
              )}
              
              {(invoice || paymentData.invoice_id) && (() => {
                const displayInvoice = invoice || availableInvoices.find(inv => inv.id === paymentData.invoice_id);
                return (
                  <>
                    <div className="grid grid-cols-2 gap-4 text-sm">
                      <div>
                        <span className="text-muted-foreground">Invoice Number:</span>
                        <div className="font-medium">{displayInvoice?.invoice_number}</div>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Customer:</span>
                        <div className="font-medium">{displayInvoice?.customers?.name}</div>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Invoice Date:</span>
                        <div className="font-medium">
                          {displayInvoice?.invoice_date ? new Date(displayInvoice.invoice_date).toLocaleDateString() : 'N/A'}
                        </div>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Due Date:</span>
                        <div className="font-medium">
                          {displayInvoice?.due_date ? new Date(displayInvoice.due_date).toLocaleDateString() : 'N/A'}
                        </div>
                      </div>
                    </div>

                    <div className="border-t pt-4">
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <span className="text-muted-foreground text-sm">Total Amount:</span>
                          <div className="font-bold text-lg">{formatStored(displayInvoice?.total_amount || 0)}</div>
                        </div>
                        <div>
                          <span className="text-muted-foreground text-sm">Paid Amount:</span>
                          <div className="font-bold text-lg text-success">{formatStored(displayInvoice?.paid_amount || 0)}</div>
                        </div>
                        <div className="col-span-2">
                          <span className="text-muted-foreground text-sm">Balance Due:</span>
                          <div className="font-bold text-xl text-destructive">{formatStored(displayInvoice?.balance_due || (displayInvoice?.total_amount || 0) - (displayInvoice?.paid_amount || 0))}</div>
                        </div>
                      </div>
                    </div>
                  </>
                );
              })()}
            </CardContent>
          </Card>

          {/* Payment Details */}
          <Card>
            <CardHeader>
              <CardTitle className="text-lg flex items-center space-x-2">
                <CreditCard className="h-4 w-4" />
                <span>Payment Details</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Payment Amount */}
              <div className="space-y-2">
                <Label htmlFor="amount">Payment Amount ({invoiceCurrency}) *</Label>
                <Input
                  id="amount"
                  type="number"
                  value={paymentData.amount}
                  onChange={(e) => handleInputChange('amount', parseFloat(e.target.value) || 0)}
                  min="0"
                  max={undefined}
                  step="0.01"
                  placeholder="0.00"
                  disabled={!paymentData.invoice_id}
                />
                <div className="text-xs text-muted-foreground">
                  {paymentData.invoice_id ? (
                    <>Outstanding: {formatStored((() => {
                      const selectedInv = invoice || availableInvoices.find(inv => inv.id === paymentData.invoice_id);
                      return selectedInv?.balance_due || (selectedInv?.total_amount || 0) - (selectedInv?.paid_amount || 0);
                    })())} • Use negative amounts for refunds/adjustments</>
                  ) : (
                    'Select an invoice first'
                  )}
                </div>
              </div>

              {isAdmin && selectedInvoice?.customer_id && availablePoints > 0 && (
                <div className="space-y-2 rounded-lg border border-primary/20 bg-primary/5 p-3">
                  <Label htmlFor="points_to_redeem">Apply loyalty points</Label>
                  <Input
                    id="points_to_redeem"
                    type="number"
                    min="0"
                    max={availablePoints}
                    step="1"
                    value={pointsToRedeem || ''}
                    onChange={(event) => setPointsToRedeem(Math.max(0, Number(event.target.value) || 0))}
                    placeholder="0"
                  />
                  <p className="text-xs text-muted-foreground">
                    Available: {availablePoints} points ({formatKes(availablePoints * kesPerPoint)}). Applied: {appliedPoints} points ({formatKes(pointsValue)}).
                  </p>
                  {pointsToRedeem > maxApplicablePoints && (
                    <p className="text-xs text-warning">
                      This payment can apply up to {maxApplicablePoints} points. The excess will remain available.
                    </p>
                  )}
                </div>
              )}

              {/* Payment Date */}
              <div className="space-y-2">
                <Label htmlFor="payment_date">Payment Date *</Label>
                <Input
                  id="payment_date"
                  type="date"
                  value={paymentData.payment_date}
                  onChange={(e) => handleInputChange('payment_date', e.target.value)}
                />
              </div>

              {/* Payment Method */}
              <div className="space-y-2">
                <Label htmlFor="payment_method">Payment Method *</Label>
                <Select value={paymentData.payment_method} onValueChange={(value) => handleInputChange('payment_method', value)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select payment method" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">
                      <div className="flex items-center space-x-2">
                        <DollarSign className="h-4 w-4" />
                        <span>Cash</span>
                      </div>
                    </SelectItem>
                    <SelectItem value="bank_transfer">
                      <div className="flex items-center space-x-2">
                        <CreditCard className="h-4 w-4" />
                        <span>Bank Transfer</span>
                      </div>
                    </SelectItem>
                    <SelectItem value="mpesa">
                      <div className="flex items-center space-x-2">
                        <DollarSign className="h-4 w-4" />
                        <span>M-Pesa</span>
                      </div>
                    </SelectItem>
                    <SelectItem value="cheque">
                      <div className="flex items-center space-x-2">
                        <Receipt className="h-4 w-4" />
                        <span>Cheque</span>
                      </div>
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Reference Number */}
              <div className="space-y-2">
                <Label htmlFor="reference_number">Reference Number</Label>
                <Input
                  id="reference_number"
                  value={paymentData.reference_number}
                  onChange={(e) => handleInputChange('reference_number', e.target.value)}
                  placeholder="Transaction ID, Cheque number, etc."
                />
              </div>

              {/* Notes */}
              <div className="space-y-2">
                <Label htmlFor="notes">Notes</Label>
                <Textarea
                  id="notes"
                  value={paymentData.notes}
                  onChange={(e) => handleInputChange('notes', e.target.value)}
                  rows={3}
                  placeholder="Additional notes about this payment..."
                />
              </div>

              {/* Payment Summary */}
              {paymentData.invoice_id && (
                <div className="border-t pt-4 bg-muted/50 p-4 rounded-lg">
                  <h4 className="font-medium mb-2">Payment Summary</h4>
                  <div className="space-y-1 text-sm">
                    <div className="flex justify-between">
                      <span>Payment Amount:</span>
                      <span className="font-semibold">{formatEntered(paymentData.amount)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Remaining Balance:</span>
                      <span className="font-semibold">
                        {formatEntered((() => {
                          const selectedInv = invoice || availableInvoices.find(inv => inv.id === paymentData.invoice_id);
                          const balanceStored = Number(selectedInv?.balance_due ?? (selectedInv?.total_amount || 0) - (selectedInv?.paid_amount || 0));
                          const balanceInDisplay = toDisplayCurrency(balanceStored);
                          const pointsValueInInvoiceCurrency = invoiceCurrency === 'USD' ? (pointsValue / Math.max(invoiceRate, 0.000001)) : pointsValue;
                          return Math.max(0, balanceInDisplay - (Number(paymentData.amount) || 0) - pointsValueInInvoiceCurrency);
                        })())}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Payment Method:</span>
                      <div className="flex items-center space-x-1">
                        {getMethodIcon(paymentData.payment_method)}
                        <span className="font-semibold capitalize">
                          {paymentData.payment_method.replace('_', ' ')}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Show quick fix if allocation failed */}
        {allocationFailed && (
          <PaymentAllocationQuickFix className="mt-4" />
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={isSubmitting || !paymentData.amount || paymentData.amount === 0 || !paymentData.invoice_id}
            className="bg-success hover:bg-success/90"
          >
            <DollarSign className="h-4 w-4 mr-2" />
            {isSubmitting ? 'Recording...' : !paymentData.invoice_id ? 'Select Invoice First' : paymentData.amount < 0 ? 'Record Adjustment/Refund' : 'Record Payment'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

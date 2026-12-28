import { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { toast } from 'sonner';
import { useUpdatePayment } from '@/hooks/useDatabase';
import { useAuth } from '@/contexts/AuthContext';

interface Payment {
  id: string;
  payment_number: string;
  payment_date: string;
  amount: number;
  payment_method: string;
  reference_number?: string;
  notes?: string;
  currency_code?: string;
  exchange_rate?: number;
  customers?: { name: string; email?: string };
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payment: Payment | null;
  onSuccess: () => void;
}

export function EditPaymentModal({ open, onOpenChange, payment, onSuccess }: Props) {
  const { isAdmin } = useAuth();
  const updatePayment = useUpdatePayment();
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    payment_date: '',
    amount: 0,
    payment_method: 'bank_transfer',
    reference_number: '',
    notes: '',
  });

  useEffect(() => {
    if (payment && open) {
      setForm({
        payment_date: payment.payment_date?.slice(0, 10) || '',
        amount: Number(payment.amount) || 0,
        payment_method: payment.payment_method || 'bank_transfer',
        reference_number: payment.reference_number || '',
        notes: payment.notes || '',
      });
    }
  }, [payment, open]);

  if (!isAdmin) return null;

  const currency = (payment?.currency_code === 'USD' || payment?.currency_code === 'KES') ? payment?.currency_code : 'KES';

  const handleSave = async () => {
    if (!payment) return;
    if (!form.payment_date) { toast.error('Payment date is required'); return; }
    if (form.amount === 0) { toast.error('Amount cannot be zero'); return; }
    setSaving(true);
    try {
      await updatePayment.mutateAsync({
        id: payment.id,
        oldAmount: Number(payment.amount) || 0,
        currency_code: payment.currency_code,
        exchange_rate: payment.exchange_rate,
        payment_date: form.payment_date,
        amount: form.amount,
        payment_method: form.payment_method as any,
        reference_number: form.reference_number || null as any,
        notes: form.notes || null as any,
      });
      toast.success('Payment updated successfully');
      onSuccess();
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e?.message || 'Failed to update payment');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[95vw] sm:max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Payment</DialogTitle>
          <DialogDescription>
            Update payment details{payment ? ` for ${payment.payment_number}` : ''}. Amount is in {currency}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Payment Date</Label>
              <Input type="date" value={form.payment_date} onChange={(e) => setForm(f => ({ ...f, payment_date: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label>Amount Tendered ({currency})</Label>
              <Input type="number" step="0.01" value={form.amount} onChange={(e) => setForm(f => ({ ...f, amount: parseFloat(e.target.value) || 0 }))} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label>Payment Method</Label>
              <Select value={form.payment_method} onValueChange={(v) => setForm(f => ({ ...f, payment_method: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Cash</SelectItem>
                  <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                  <SelectItem value="cheque">Cheque</SelectItem>
                  <SelectItem value="mpesa">M-Pesa</SelectItem>
                  
                  
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Reference Number</Label>
              <Input value={form.reference_number} onChange={(e) => setForm(f => ({ ...f, reference_number: e.target.value }))} placeholder="Reference" />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Notes</Label>
            <Textarea value={form.notes} onChange={(e) => setForm(f => ({ ...f, notes: e.target.value }))} rows={3} />
          </div>
        </div>
        <DialogFooter className="flex-col sm:flex-row gap-2">
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving}>{saving ? 'Saving...' : 'Save Changes'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

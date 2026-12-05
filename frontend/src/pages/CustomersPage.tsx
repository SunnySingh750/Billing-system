import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search, Pencil, BookOpen, CreditCard, X } from 'lucide-react';
import { api, formatCurrency, formatDateTime } from '../lib/api';
import { Customer, Payment, ReturnRecord, Sale } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

interface CustomerLedger extends Customer {
  invoices: Sale[];
  payments: Payment[];
  returns: ReturnRecord[];
}

const emptyForm = { name: '', phone: '', whatsapp_number: '', address: '', gstin: '', notes: '' };

export default function CustomersPage() {
  const { settings } = useAuth();
  const { showToast } = useToast();
  const sym = settings?.currency_symbol || '₹';

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [onlyOutstanding, setOnlyOutstanding] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState(emptyForm);

  const [ledger, setLedger] = useState<CustomerLedger | null>(null);
  const [payModal, setPayModal] = useState<Customer | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('Cash');

  const loadCustomers = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (onlyOutstanding) qs.set('onlyOutstanding', 'true');
      const rows = await api<Customer[]>(`/api/parties/customers?${qs.toString()}`);
      setCustomers(rows);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load customers', 'error');
    }
  }, [search, onlyOutstanding, showToast]);

  useEffect(() => {
    loadCustomers();
  }, [loadCustomers]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) {
        await api(`/api/parties/customers/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        showToast('Customer updated', 'success');
      } else {
        await api('/api/parties/customers', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        showToast('Customer added', 'success');
      }
      setModalOpen(false);
      setEditing(null);
      setForm(emptyForm);
      loadCustomers();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to save customer', 'error');
    }
  };

  const openLedger = async (id: number) => {
    try {
      const data = await api<CustomerLedger>(`/api/parties/customers/${id}`);
      setLedger(data);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load ledger', 'error');
    }
  };

  const handlePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal) return;
    try {
      await api(`/api/parties/customers/${payModal.id}/payment`, {
        method: 'POST',
        body: JSON.stringify({ amount: Number(payAmount), payment_method: payMethod }),
      });
      showToast('Payment received & ledger updated', 'success');
      setPayModal(null);
      setPayAmount('');
      loadCustomers();
      if (ledger && ledger.id === payModal.id) {
        openLedger(payModal.id);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Payment failed', 'error');
    }
  };

  const totalDue = customers.reduce((s, c) => s + Number(c.outstanding_balance || 0), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Customers &amp; Udhar Ledger</h1>
          <p className="text-sm text-slate-500">
            Track customer purchases, payments, and outstanding credit ({formatCurrency(totalDue, sym)} total due)
          </p>
        </div>
        <button
          onClick={() => {
            setEditing(null);
            setForm(emptyForm);
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" /> Add Customer
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer by name or mobile..."
            className="w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-sm"
          />
        </div>
        <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
          <input
            type="checkbox"
            checked={onlyOutstanding}
            onChange={(e) => setOnlyOutstanding(e.target.checked)}
            className="rounded border-slate-300"
          />
          Show only customers with balance due
        </label>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Mobile / WhatsApp</th>
                <th className="px-4 py-3">Address</th>
                <th className="px-4 py-3 text-right">Bills</th>
                <th className="px-4 py-3 text-right">Total Purchases</th>
                <th className="px-4 py-3 text-right">Total Paid</th>
                <th className="px-4 py-3 text-right">Balance Due</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                    No customers found.
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-900">{c.name}</td>
                    <td className="px-4 py-3 text-slate-600">{c.phone || '-'}</td>
                    <td className="px-4 py-3 text-xs text-slate-500 max-w-xs truncate">{c.address || '-'}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{c.invoice_count ?? 0}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatCurrency(c.total_purchases, sym)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-700">
                      {formatCurrency(c.total_payments, sym)}
                    </td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums">
                      <span className={(c.outstanding_balance || 0) > 0 ? 'text-rose-600' : 'text-slate-600'}>
                        {formatCurrency(c.outstanding_balance, sym)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => openLedger(c.id)}
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                          title="Customer Ledger"
                        >
                          <BookOpen className="h-4 w-4" />
                        </button>
                        {(c.outstanding_balance || 0) > 0 && (
                          <button
                            onClick={() => {
                              setPayModal(c);
                              setPayAmount(String(c.outstanding_balance));
                            }}
                            className="rounded-lg p-1.5 text-emerald-600 hover:bg-emerald-50"
                            title="Collect Payment"
                          >
                            <CreditCard className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          onClick={() => {
                            setEditing(c);
                            setForm({
                              name: c.name,
                              phone: c.phone || '',
                              whatsapp_number: c.whatsapp_number || '',
                              address: c.address || '',
                              gstin: c.gstin || '',
                              notes: c.notes || '',
                            });
                            setModalOpen(true);
                          }}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                          title="Edit Customer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add/Edit Customer Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{editing ? 'Edit Customer' : 'Add Customer'}</h2>
              <button onClick={() => setModalOpen(false)} className="rounded-lg p-1 text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700">Customer Name *</label>
                <input
                  required
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-semibold text-slate-700">Mobile Number</label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">WhatsApp Number</label>
                  <input
                    type="tel"
                    value={form.whatsapp_number}
                    onChange={(e) => setForm({ ...form, whatsapp_number: e.target.value })}
                    placeholder="Same as mobile if blank"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700">Address</label>
                <input
                  type="text"
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700">GSTIN (Optional)</label>
                <input
                  type="text"
                  value={form.gstin}
                  onChange={(e) => setForm({ ...form, gstin: e.target.value })}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm"
                >
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white">
                  Save Customer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Customer Ledger Modal */}
      {ledger && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-3xl rounded-2xl bg-white p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Customer Ledger — {ledger.name}</h2>
                <div className="text-xs text-slate-500">
                  {ledger.phone} {ledger.address ? `• ${ledger.address}` : ''}
                </div>
              </div>
              <button onClick={() => setLedger(null)} className="rounded-lg p-1 text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-3 text-sm">
              <div className="rounded-xl bg-slate-50 p-3">
                <div className="text-xs text-slate-500">Total Purchases</div>
                <div className="font-bold text-slate-900">{formatCurrency(ledger.total_purchases, sym)}</div>
              </div>
              <div className="rounded-xl bg-emerald-50 p-3">
                <div className="text-xs text-emerald-700">Total Paid</div>
                <div className="font-bold text-emerald-700">{formatCurrency(ledger.total_payments, sym)}</div>
              </div>
              <div className="rounded-xl bg-rose-50 p-3">
                <div className="text-xs text-rose-700">Outstanding Balance</div>
                <div className="font-bold text-rose-700">{formatCurrency(ledger.outstanding_balance, sym)}</div>
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-sm font-bold text-slate-900">Previous Invoices</h3>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500 uppercase">
                  <tr>
                    <th className="py-2">Invoice #</th>
                    <th className="py-2">Date</th>
                    <th className="py-2 text-right">Total</th>
                    <th className="py-2 text-right">Paid</th>
                    <th className="py-2 text-right">Balance</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledger.invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="py-2 font-semibold">{inv.invoice_number}</td>
                      <td className="py-2 text-slate-500">{formatDateTime(inv.sale_date)}</td>
                      <td className="py-2 text-right">{formatCurrency(inv.grand_total, sym)}</td>
                      <td className="py-2 text-right text-emerald-700">{formatCurrency(inv.paid_amount, sym)}</td>
                      <td className="py-2 text-right font-semibold text-rose-600">{formatCurrency(inv.balance_due, sym)}</td>
                      <td className="py-2 capitalize">{inv.status === 'cancelled' ? 'Cancelled' : inv.payment_status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <h3 className="mb-2 text-sm font-bold text-slate-900">Payment History</h3>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500 uppercase">
                  <tr>
                    <th className="py-2">Date</th>
                    <th className="py-2">Method</th>
                    <th className="py-2">Notes</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledger.payments.map((pm) => (
                    <tr key={pm.id}>
                      <td className="py-2 text-slate-500">{formatDateTime(pm.payment_date)}</td>
                      <td className="py-2">{pm.payment_method}</td>
                      <td className="py-2 text-slate-600">{pm.notes}</td>
                      <td className={`py-2 text-right font-semibold ${pm.direction === 'in' ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {pm.direction === 'in' ? '+' : '-'}{formatCurrency(pm.amount, sym)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Collect Ledger Payment Modal */}
      {payModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-slate-900">Receive Customer Payment</h2>
            <p className="mt-1 text-xs text-slate-500">
              {payModal.name} • Total Due: {formatCurrency(payModal.outstanding_balance, sym)}
            </p>
            <form onSubmit={handlePayment} className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700">Amount Received ({sym})</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={payModal.outstanding_balance}
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700">Payment Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Card">Card</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayModal(null)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm"
                >
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
                  Confirm Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

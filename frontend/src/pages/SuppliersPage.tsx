import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search, Pencil, BookOpen, CreditCard, X } from 'lucide-react';
import { api, formatCurrency, formatDateTime } from '../lib/api';
import { Payment, Purchase, Supplier } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

interface SupplierLedger extends Supplier {
  purchases: Purchase[];
  payments: Payment[];
}

const emptyForm = { name: '', phone: '', email: '', address: '', gstin: '', notes: '' };

export default function SuppliersPage() {
  const { settings } = useAuth();
  const { showToast } = useToast();
  const sym = settings?.currency_symbol || '₹';

  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [search, setSearch] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [form, setForm] = useState(emptyForm);

  const [ledger, setLedger] = useState<SupplierLedger | null>(null);
  const [payModal, setPayModal] = useState<Supplier | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('Cash');

  const loadSuppliers = useCallback(async () => {
    try {
      const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      const rows = await api<Supplier[]>(`/api/parties/suppliers${qs}`);
      setSuppliers(rows);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load suppliers', 'error');
    }
  }, [search, showToast]);

  useEffect(() => {
    loadSuppliers();
  }, [loadSuppliers]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editing) {
        await api(`/api/parties/suppliers/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        showToast('Supplier updated', 'success');
      } else {
        await api('/api/parties/suppliers', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        showToast('Supplier added', 'success');
      }
      setModalOpen(false);
      setEditing(null);
      setForm(emptyForm);
      loadSuppliers();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to save supplier', 'error');
    }
  };

  const openLedger = async (id: number) => {
    try {
      const data = await api<SupplierLedger>(`/api/parties/suppliers/${id}`);
      setLedger(data);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load supplier ledger', 'error');
    }
  };

  const handlePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModal) return;
    try {
      await api(`/api/parties/suppliers/${payModal.id}/payment`, {
        method: 'POST',
        body: JSON.stringify({ amount: Number(payAmount), payment_method: payMethod }),
      });
      showToast('Supplier payment recorded', 'success');
      setPayModal(null);
      setPayAmount('');
      loadSuppliers();
      if (ledger && ledger.id === payModal.id) {
        openLedger(payModal.id);
      }
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Payment failed', 'error');
    }
  };

  const totalPayable = suppliers.reduce((s, sup) => s + Number(sup.outstanding_balance || 0), 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Suppliers &amp; Payable Ledger</h1>
          <p className="text-sm text-slate-500">
            Track hardware distributors, purchase history, and pending balances ({formatCurrency(totalPayable, sym)} payable)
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
          <Plus className="h-4 w-4" /> Add Supplier
        </button>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4">
        <div className="relative max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search supplier by name, phone, or GSTIN..."
            className="w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-sm"
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Supplier Name</th>
                <th className="px-4 py-3">Contact</th>
                <th className="px-4 py-3">Address</th>
                <th className="px-4 py-3 text-right">Purchases</th>
                <th className="px-4 py-3 text-right">Total Billed</th>
                <th className="px-4 py-3 text-right">Paid</th>
                <th className="px-4 py-3 text-right">Payable Balance</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {suppliers.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                    No suppliers added yet.
                  </td>
                </tr>
              ) : (
                suppliers.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-900">{s.name}</td>
                    <td className="px-4 py-3 text-slate-600">{s.phone || s.email || '-'}</td>
                    <td className="px-4 py-3 text-xs text-slate-500 max-w-xs truncate">{s.address || '-'}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{s.purchase_count ?? 0}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatCurrency(s.total_purchases, sym)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-700">
                      {formatCurrency(s.total_payments, sym)}
                    </td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums">
                      <span className={(s.outstanding_balance || 0) > 0 ? 'text-rose-600' : 'text-slate-600'}>
                        {formatCurrency(s.outstanding_balance, sym)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => openLedger(s.id)}
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                          title="Supplier Ledger"
                        >
                          <BookOpen className="h-4 w-4" />
                        </button>
                        {(s.outstanding_balance || 0) > 0 && (
                          <button
                            onClick={() => {
                              setPayModal(s);
                              setPayAmount(String(s.outstanding_balance));
                            }}
                            className="rounded-lg p-1.5 text-emerald-600 hover:bg-emerald-50"
                            title="Pay Supplier"
                          >
                            <CreditCard className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          onClick={() => {
                            setEditing(s);
                            setForm({
                              name: s.name,
                              phone: s.phone || '',
                              email: s.email || '',
                              address: s.address || '',
                              gstin: s.gstin || '',
                              notes: s.notes || '',
                            });
                            setModalOpen(true);
                          }}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                          title="Edit Supplier"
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

      {/* Add/Edit Supplier Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">{editing ? 'Edit Supplier' : 'Add Supplier'}</h2>
              <button onClick={() => setModalOpen(false)} className="rounded-lg p-1 text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700">Supplier Name *</label>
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
                  <label className="text-xs font-semibold text-slate-700">Phone</label>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">Email</label>
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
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
                <label className="text-xs font-semibold text-slate-700">GSTIN</label>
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
                  Save Supplier
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Supplier Ledger Modal */}
      {ledger && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-3xl rounded-2xl bg-white p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Supplier Ledger — {ledger.name}</h2>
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
                <div className="text-xs text-slate-500">Total Purchased</div>
                <div className="font-bold text-slate-900">{formatCurrency(ledger.total_purchases, sym)}</div>
              </div>
              <div className="rounded-xl bg-emerald-50 p-3">
                <div className="text-xs text-emerald-700">Total Paid</div>
                <div className="font-bold text-emerald-700">{formatCurrency(ledger.total_payments, sym)}</div>
              </div>
              <div className="rounded-xl bg-rose-50 p-3">
                <div className="text-xs text-rose-700">Payable Balance</div>
                <div className="font-bold text-rose-700">{formatCurrency(ledger.outstanding_balance, sym)}</div>
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-sm font-bold text-slate-900">Purchase History</h3>
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500 uppercase">
                  <tr>
                    <th className="py-2">Purchase #</th>
                    <th className="py-2">Date</th>
                    <th className="py-2 text-right">Total</th>
                    <th className="py-2 text-right">Paid</th>
                    <th className="py-2 text-right">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ledger.purchases.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 font-semibold">{p.purchase_number}</td>
                      <td className="py-2 text-slate-500">{formatDateTime(p.purchase_date)}</td>
                      <td className="py-2 text-right">{formatCurrency(p.total_amount, sym)}</td>
                      <td className="py-2 text-right text-emerald-700">{formatCurrency(p.paid_amount, sym)}</td>
                      <td className="py-2 text-right font-semibold text-rose-600">{formatCurrency(p.balance_due, sym)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div>
              <h3 className="mb-2 text-sm font-bold text-slate-900">Payments Made</h3>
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
                      <td className="py-2 text-right font-semibold text-slate-900">{formatCurrency(pm.amount, sym)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Pay Supplier Modal */}
      {payModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-slate-900">Pay Supplier</h2>
            <p className="mt-1 text-xs text-slate-500">
              {payModal.name} • Payable: {formatCurrency(payModal.outstanding_balance, sym)}
            </p>
            <form onSubmit={handlePayment} className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700">Amount Paid ({sym})</label>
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
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Card">Card</option>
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

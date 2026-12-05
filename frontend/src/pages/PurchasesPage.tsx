import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Eye, CreditCard, X } from 'lucide-react';
import { api, formatCurrency, formatDateTime, formatQty } from '../lib/api';
import { Product, Purchase, Supplier } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

interface PurchaseRow {
  product_id: string;
  quantity: string;
  purchase_price: string;
  gst_percent: string;
}

export default function PurchasesPage() {
  const { settings } = useAuth();
  const { showToast } = useToast();
  const sym = settings?.currency_symbol || '₹';

  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [viewPurchase, setViewPurchase] = useState<Purchase | null>(null);
  const [payPurchase, setPayPurchase] = useState<Purchase | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('Cash');

  // New purchase form
  const [supplierId, setSupplierId] = useState('');
  const [quickSupName, setQuickSupName] = useState('');
  const [quickSupPhone, setQuickSupPhone] = useState('');
  const [showQuickSup, setShowQuickSup] = useState(false);

  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState('');
  const [discountAmount, setDiscountAmount] = useState('0');
  const [paidAmount, setPaidAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [notes, setNotes] = useState('');
  const [rows, setRows] = useState<PurchaseRow[]>([{ product_id: '', quantity: '1', purchase_price: '', gst_percent: '0' }]);
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const [purs, sups, prods] = await Promise.all([
        api<Purchase[]>('/api/purchases'),
        api<Supplier[]>('/api/parties/suppliers'),
        api<Product[]>('/api/catalog/products'),
      ]);
      setPurchases(purs);
      setSuppliers(sups);
      setProducts(prods);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load purchases', 'error');
    }
  }, [showToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleQuickSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const sup = await api<Supplier>('/api/parties/suppliers', {
        method: 'POST',
        body: JSON.stringify({ name: quickSupName, phone: quickSupPhone }),
      });
      setSuppliers((prev) => [...prev, sup]);
      setSupplierId(String(sup.id));
      setQuickSupName('');
      setQuickSupPhone('');
      setShowQuickSup(false);
      showToast('Supplier added', 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to add supplier', 'error');
    }
  };

  const selectProductInRow = (index: number, prodId: string) => {
    const prod = products.find((p) => String(p.id) === prodId);
    setRows((prev) =>
      prev.map((r, i) =>
        i === index
          ? {
              ...r,
              product_id: prodId,
              purchase_price: prod ? String(prod.purchase_price) : r.purchase_price,
              gst_percent: prod ? String(prod.gst_percent) : r.gst_percent,
            }
          : r
      )
    );
  };

  const updateRow = (index: number, patch: Partial<PurchaseRow>) => {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  };

  const computedTotal = rows.reduce((sum, r) => {
    const q = Number(r.quantity) || 0;
    const p = Number(r.purchase_price) || 0;
    const g = Number(r.gst_percent) || 0;
    const sub = q * p;
    return sum + sub + (sub * g) / 100;
  }, 0);
  const netTotal = Math.max(0, computedTotal - (Number(discountAmount) || 0));

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    const validRows = rows.filter((r) => r.product_id && Number(r.quantity) > 0);
    if (!supplierId || validRows.length === 0) {
      showToast('Select supplier and at least one product with valid quantity', 'error');
      return;
    }

    setSaving(true);
    try {
      await api('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          supplier_id: Number(supplierId),
          supplier_invoice_no: supplierInvoiceNo,
          discount_amount: Number(discountAmount || 0),
          paid_amount: paidAmount === '' ? netTotal : Number(paidAmount),
          payment_method: paymentMethod,
          notes,
          items: validRows.map((r) => ({
            product_id: Number(r.product_id),
            quantity: Number(r.quantity),
            purchase_price: Number(r.purchase_price || 0),
            gst_percent: Number(r.gst_percent || 0),
          })),
        }),
      });
      showToast('Purchase recorded and inventory updated!', 'success');
      setShowNew(false);
      setSupplierId('');
      setSupplierInvoiceNo('');
      setDiscountAmount('0');
      setPaidAmount('');
      setNotes('');
      setRows([{ product_id: '', quantity: '1', purchase_price: '', gst_percent: '0' }]);
      loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to save purchase', 'error');
    } finally {
      setSaving(false);
    }
  };

  const openDetail = async (id: number) => {
    try {
      const full = await api<Purchase>(`/api/purchases/${id}`);
      setViewPurchase(full);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load purchase details', 'error');
    }
  };

  const handlePayBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payPurchase) return;
    try {
      await api(`/api/purchases/${payPurchase.id}/payment`, {
        method: 'POST',
        body: JSON.stringify({ amount: Number(payAmount), payment_method: payMethod }),
      });
      showToast('Supplier payment recorded', 'success');
      setPayPurchase(null);
      setPayAmount('');
      loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Payment failed', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Purchases &amp; Stock Inward</h1>
          <p className="text-sm text-slate-500">Record supplier purchases and automatically increase inventory</p>
        </div>
        <button
          onClick={() => setShowNew(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" /> New Purchase
        </button>
      </div>

      {/* Purchase History Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Purchase No</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Supplier Bill #</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3 text-right">Paid</th>
                <th className="px-4 py-3 text-right">Balance</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {purchases.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                    No purchases recorded yet. Click "New Purchase" to restock products.
                  </td>
                </tr>
              ) : (
                purchases.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-900">{p.purchase_number}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(p.purchase_date)}</td>
                    <td className="px-4 py-3 font-medium text-slate-800">{p.supplier_name}</td>
                    <td className="px-4 py-3 text-slate-500">{p.supplier_invoice_no || '-'}</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">{formatCurrency(p.total_amount, sym)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-700">{formatCurrency(p.paid_amount, sym)}</td>
                    <td className="px-4 py-3 text-right tabular-nums font-semibold text-rose-600">
                      {formatCurrency(p.balance_due, sym)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${
                          p.payment_status === 'paid'
                            ? 'bg-emerald-100 text-emerald-700'
                            : p.payment_status === 'partial'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-700'
                        }`}
                      >
                        {p.payment_status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => openDetail(p.id)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          title="View Details"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {p.balance_due > 0 && p.status === 'completed' && (
                          <button
                            onClick={() => {
                              setPayPurchase(p);
                              setPayAmount(String(p.balance_due));
                            }}
                            className="rounded-lg p-1.5 text-emerald-600 hover:bg-emerald-50"
                            title="Record Payment"
                          >
                            <CreditCard className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* New Purchase Modal */}
      {showNew && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-4xl rounded-2xl bg-white p-6 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-bold text-slate-900">Record New Purchase</h2>
              <button onClick={() => setShowNew(false)} className="rounded-lg p-1 text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>

            {showQuickSup && (
              <form onSubmit={handleQuickSupplier} className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 flex flex-wrap gap-2 items-center">
                <input
                  required
                  type="text"
                  value={quickSupName}
                  onChange={(e) => setQuickSupName(e.target.value)}
                  placeholder="New Supplier Name"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm flex-1 min-w-[160px]"
                />
                <input
                  type="tel"
                  value={quickSupPhone}
                  onChange={(e) => setQuickSupPhone(e.target.value)}
                  placeholder="Phone"
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                />
                <button type="submit" className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white">
                  Save Supplier
                </button>
                <button type="button" onClick={() => setShowQuickSup(false)} className="text-xs text-slate-600 px-2">
                  Cancel
                </button>
              </form>
            )}

            <form onSubmit={handleCreatePurchase} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700">Supplier *</label>
                    <button
                      type="button"
                      onClick={() => setShowQuickSup(true)}
                      className="text-[11px] font-semibold text-amber-600 hover:underline"
                    >
                      + Quick Add
                    </button>
                  </div>
                  <select
                    required
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="">Select Supplier</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700">Supplier Invoice No.</label>
                  <input
                    type="text"
                    value={supplierInvoiceNo}
                    onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                    placeholder="Optional bill no."
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700">Payment Method</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Card">Card</option>
                    <option value="Credit">Credit</option>
                  </select>
                </div>
              </div>

              {/* Items Table */}
              <div className="rounded-xl border border-slate-200 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="p-2.5">Product</th>
                      <th className="p-2.5 w-28">Qty</th>
                      <th className="p-2.5 w-32">Purchase Rate</th>
                      <th className="p-2.5 w-24">GST %</th>
                      <th className="p-2.5 text-right">Line Total</th>
                      <th className="p-2.5 w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r, idx) => {
                      const prod = products.find((p) => String(p.id) === r.product_id);
                      const sub = (Number(r.quantity) || 0) * (Number(r.purchase_price) || 0);
                      const lineTotal = sub + (sub * (Number(r.gst_percent) || 0)) / 100;
                      return (
                        <tr key={idx}>
                          <td className="p-2">
                            <select
                              required
                              value={r.product_id}
                              onChange={(e) => selectProductInRow(idx, e.target.value)}
                              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                            >
                              <option value="">Select Product</option>
                              {products.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.unit_symbol})
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-2">
                            <div className="flex items-center gap-1">
                              <input
                                required
                                type="number"
                                step={prod?.unit_allow_decimal ? '0.001' : '1'}
                                min={prod?.unit_allow_decimal ? '0.001' : '1'}
                                value={r.quantity}
                                onChange={(e) => updateRow(idx, { quantity: e.target.value })}
                                className="w-20 rounded-lg border border-slate-300 px-2 py-1.5 text-right text-sm"
                              />
                              <span className="text-xs text-slate-500">{prod?.unit_symbol}</span>
                            </div>
                          </td>
                          <td className="p-2">
                            <input
                              required
                              type="number"
                              step="0.01"
                              min="0"
                              value={r.purchase_price}
                              onChange={(e) => updateRow(idx, { purchase_price: e.target.value })}
                              className="w-28 rounded-lg border border-slate-300 px-2 py-1.5 text-right text-sm"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={r.gst_percent}
                              onChange={(e) => updateRow(idx, { gst_percent: e.target.value })}
                              className="w-20 rounded-lg border border-slate-300 px-2 py-1.5 text-right text-sm"
                            />
                          </td>
                          <td className="p-2 text-right font-semibold tabular-nums">{formatCurrency(lineTotal, sym)}</td>
                          <td className="p-2 text-right">
                            {rows.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                                className="text-slate-400 hover:text-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <button
                type="button"
                onClick={() =>
                  setRows((prev) => [...prev, { product_id: '', quantity: '1', purchase_price: '', gst_percent: '0' }])
                }
                className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 hover:underline"
              >
                <Plus className="h-4 w-4" /> Add Another Product Row
              </button>

              <div className="grid grid-cols-1 gap-4 rounded-xl bg-slate-50 p-4 sm:grid-cols-4">
                <div>
                  <label className="text-xs font-semibold text-slate-700">Discount ({sym})</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={discountAmount}
                    onChange={(e) => setDiscountAmount(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">
                    Paid Amount ({sym}) <span className="font-normal text-slate-400">(blank = full)</span>
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(e.target.value)}
                    placeholder={netTotal.toFixed(2)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">Notes</label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional notes"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                  />
                </div>
                <div className="flex flex-col justify-center text-right">
                  <div className="text-xs text-slate-500">Net Purchase Total</div>
                  <div className="text-xl font-bold text-slate-900">{formatCurrency(netTotal, sym)}</div>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowNew(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Purchase & Update Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Purchase Detail Modal */}
      {viewPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{viewPurchase.purchase_number}</h2>
                <div className="text-xs text-slate-500">
                  Supplier: {viewPurchase.supplier_name} • {formatDateTime(viewPurchase.purchase_date)}
                </div>
              </div>
              <button onClick={() => setViewPurchase(null)} className="rounded-lg p-1 text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2">Product</th>
                  <th className="py-2 text-right">Qty</th>
                  <th className="py-2 text-right">Rate</th>
                  <th className="py-2 text-right">GST</th>
                  <th className="py-2 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(viewPurchase.items || []).map((item) => (
                  <tr key={item.id}>
                    <td className="py-2 font-medium">{item.product_name}</td>
                    <td className="py-2 text-right">
                      {formatQty(item.quantity)} {item.unit_symbol}
                    </td>
                    <td className="py-2 text-right">{formatCurrency(item.purchase_price, sym)}</td>
                    <td className="py-2 text-right">
                      {item.gst_percent}% ({formatCurrency(item.gst_amount, sym)})
                    </td>
                    <td className="py-2 text-right font-semibold">{formatCurrency(item.line_total, sym)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="mt-4 border-t border-slate-200 pt-3 text-sm space-y-1 text-right">
              <div>
                Total: <strong>{formatCurrency(viewPurchase.total_amount, sym)}</strong>
              </div>
              <div>
                Paid: <span className="text-emerald-700 font-semibold">{formatCurrency(viewPurchase.paid_amount, sym)}</span>
              </div>
              <div>
                Balance Due: <span className="text-rose-600 font-bold">{formatCurrency(viewPurchase.balance_due, sym)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pay Balance Modal */}
      {payPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <h2 className="text-lg font-bold text-slate-900">Record Supplier Payment</h2>
            <p className="mt-1 text-xs text-slate-500">
              {payPurchase.purchase_number} • Balance Due: {formatCurrency(payPurchase.balance_due, sym)}
            </p>
            <form onSubmit={handlePayBalance} className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-semibold text-slate-700">Payment Amount ({sym})</label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={payPurchase.balance_due}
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
                  onClick={() => setPayPurchase(null)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm"
                >
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white">
                  Save Payment
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

import React, { useCallback, useEffect, useState } from 'react';
import { RotateCcw, Plus, X } from 'lucide-react';
import { api, formatCurrency, formatDateTime, formatQty } from '../lib/api';
import { Purchase, ReturnRecord, Sale } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

export default function ReturnsPage() {
  const { settings } = useAuth();
  const { showToast } = useToast();
  const sym = settings?.currency_symbol || '₹';

  const [returns, setReturns] = useState<ReturnRecord[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);

  const [mode, setMode] = useState<'sale' | 'purchase' | null>(null);
  const [selectedSaleId, setSelectedSaleId] = useState('');
  const [selectedSaleDetail, setSelectedSaleDetail] = useState<Sale | null>(null);
  const [selectedPurchaseId, setSelectedPurchaseId] = useState('');
  const [selectedPurchaseDetail, setSelectedPurchaseDetail] = useState<Purchase | null>(null);

  const [returnQtys, setReturnQtys] = useState<Record<number, string>>({});
  const [reason, setReason] = useState('');
  const [refundMethod, setRefundMethod] = useState('Cash');
  const [submitting, setSubmitting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [retRows, saleRows, purRows] = await Promise.all([
        api<ReturnRecord[]>('/api/returns'),
        api<Sale[]>('/api/sales?status=completed'),
        api<Purchase[]>('/api/purchases'),
      ]);
      setReturns(retRows);
      setSales(saleRows);
      setPurchases(purRows.filter((p) => p.status === 'completed'));
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load returns', 'error');
    }
  }, [showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleSelectSale = async (id: string) => {
    setSelectedSaleId(id);
    setReturnQtys({});
    if (!id) {
      setSelectedSaleDetail(null);
      return;
    }
    const detail = await api<Sale>(`/api/sales/${id}`);
    setSelectedSaleDetail(detail);
  };

  const handleSelectPurchase = async (id: string) => {
    setSelectedPurchaseId(id);
    setReturnQtys({});
    if (!id) {
      setSelectedPurchaseDetail(null);
      return;
    }
    const detail = await api<Purchase>(`/api/purchases/${id}`);
    setSelectedPurchaseDetail(detail);
  };

  const submitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    const items = Object.entries(returnQtys)
      .filter(([, q]) => Number(q) > 0)
      .map(([productId, q]) => ({ product_id: Number(productId), quantity: Number(q) }));

    if (items.length === 0) {
      showToast('Enter a positive return quantity for at least one item', 'error');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'sale') {
        await api('/api/returns/sale', {
          method: 'POST',
          body: JSON.stringify({
            sale_id: Number(selectedSaleId),
            items,
            reason,
            refund_method: refundMethod,
          }),
        });
        showToast('Customer return confirmed & stock restored!', 'success');
      } else if (mode === 'purchase') {
        await api('/api/returns/purchase', {
          method: 'POST',
          body: JSON.stringify({
            purchase_id: Number(selectedPurchaseId),
            items,
            reason,
            refund_method: refundMethod,
          }),
        });
        showToast('Purchase return recorded & stock deducted!', 'success');
      }
      setMode(null);
      setSelectedSaleId('');
      setSelectedSaleDetail(null);
      setSelectedPurchaseId('');
      setSelectedPurchaseDetail(null);
      setReturnQtys({});
      setReason('');
      loadAll();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Return failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Returns &amp; Cancellations</h1>
          <p className="text-sm text-slate-500">Handle customer returns, supplier returns, and reversal records</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => {
              setMode('sale');
              setReturnQtys({});
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <Plus className="h-4 w-4" /> Customer Sales Return
          </button>
          <button
            onClick={() => {
              setMode('purchase');
              setReturnQtys({});
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50"
          >
            <RotateCcw className="h-4 w-4" /> Supplier Purchase Return
          </button>
        </div>
      </div>

      {/* History */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Return #</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Ref Bill / Purchase</th>
                <th className="px-4 py-3">Party</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3 text-right">Return Value</th>
                <th className="px-4 py-3 text-right">Refund</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {returns.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                    No returns or cancellations recorded yet.
                  </td>
                </tr>
              ) : (
                returns.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-900">{r.return_number}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          r.return_type === 'sale_return'
                            ? 'bg-emerald-100 text-emerald-700'
                            : r.return_type === 'purchase_return'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-rose-100 text-rose-700'
                        }`}
                      >
                        {r.return_type.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">{r.invoice_number || r.purchase_number || '-'}</td>
                    <td className="px-4 py-3">{r.party_name || 'Walk-in'}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(r.return_date)}</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">{formatCurrency(r.total_amount, sym)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatCurrency(r.refund_amount, sym)}</td>
                    <td className="px-4 py-3 capitalize text-xs font-medium">{r.refund_status}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">{r.reason || '-'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Return Modal */}
      {mode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-bold text-slate-900">
                {mode === 'sale' ? 'Confirm Customer Sales Return' : 'Confirm Supplier Purchase Return'}
              </h2>
              <button onClick={() => setMode(null)} className="rounded-lg p-1 text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={submitReturn} className="space-y-4">
              {mode === 'sale' ? (
                <div>
                  <label className="text-xs font-semibold text-slate-700">Select Invoice *</label>
                  <select
                    required
                    value={selectedSaleId}
                    onChange={(e) => handleSelectSale(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="">Choose completed invoice</option>
                    {sales.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.invoice_number} — {s.customer_name} ({formatCurrency(s.grand_total, sym)})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="text-xs font-semibold text-slate-700">Select Purchase *</label>
                  <select
                    required
                    value={selectedPurchaseId}
                    onChange={(e) => handleSelectPurchase(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="">Choose purchase</option>
                    {purchases.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.purchase_number} — {p.supplier_name} ({formatCurrency(p.total_amount, sym)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(selectedSaleDetail?.items || selectedPurchaseDetail?.items) && (
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                      <tr>
                        <th className="p-2.5">Product</th>
                        <th className="p-2.5 text-right">Original Qty</th>
                        <th className="p-2.5 text-right">Return Qty</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(mode === 'sale' ? selectedSaleDetail?.items || [] : selectedPurchaseDetail?.items || []).map(
                        (item) => (
                          <tr key={item.id}>
                            <td className="p-2.5 font-medium">{item.product_name}</td>
                            <td className="p-2.5 text-right">
                              {formatQty(item.quantity)} {item.unit_symbol}
                            </td>
                            <td className="p-2.5 text-right">
                              <input
                                type="number"
                                step={item.unit_allow_decimal ? '0.001' : '1'}
                                min="0"
                                max={item.quantity}
                                value={returnQtys[item.product_id] || ''}
                                onChange={(e) =>
                                  setReturnQtys((prev) => ({ ...prev, [item.product_id]: e.target.value }))
                                }
                                placeholder="0"
                                className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-right text-sm"
                              />
                            </td>
                          </tr>
                        )
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-semibold text-slate-700">Refund / Settlement Method</label>
                  <select
                    value={refundMethod}
                    onChange={(e) => setRefundMethod(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">Reason</label>
                  <input
                    type="text"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Defective, wrong size, excess qty..."
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMode(null)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {submitting ? 'Processing...' : 'Confirm Return & Adjust Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

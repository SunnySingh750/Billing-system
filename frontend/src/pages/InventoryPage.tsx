import React, { useCallback, useEffect, useState } from 'react';
import { SlidersHorizontal, ArrowUpRight, ArrowDownLeft, X } from 'lucide-react';
import { api, formatCurrency, formatDateTime, formatQty } from '../lib/api';
import { Product, StockMovement } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

interface InventorySummary {
  total_products: number;
  total_stock_qty: number;
  total_stock_cost_value: number;
  total_stock_retail_value: number;
  out_of_stock_count: number;
  low_stock_count: number;
  alerts: Array<{
    id: number;
    product_code: string;
    name: string;
    available_qty: number;
    min_stock_alert: number;
    unit_symbol: string;
    category_name: string;
  }>;
}

export default function InventoryPage() {
  const { settings } = useAuth();
  const { showToast } = useToast();
  const sym = settings?.currency_symbol || '₹';

  const [summary, setSummary] = useState<InventorySummary | null>(null);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [filterProductId, setFilterProductId] = useState('');
  const [filterType, setFilterType] = useState('');

  const [adjustModal, setAdjustModal] = useState(false);
  const [adjProductId, setAdjProductId] = useState('');
  const [adjQty, setAdjQty] = useState('');
  const [adjNotes, setAdjNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (filterProductId) qs.set('productId', filterProductId);
      if (filterType) qs.set('movementType', filterType);

      const [sum, mov, prods] = await Promise.all([
        api<InventorySummary>('/api/inventory/summary'),
        api<StockMovement[]>(`/api/inventory/movements?${qs.toString()}`),
        api<Product[]>('/api/catalog/products'),
      ]);
      setSummary(sum);
      setMovements(mov);
      setProducts(prods);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load inventory', 'error');
    }
  }, [filterProductId, filterType, showToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api('/api/inventory/adjust', {
        method: 'POST',
        body: JSON.stringify({
          product_id: Number(adjProductId),
          quantity_change: Number(adjQty),
          notes: adjNotes,
        }),
      });
      showToast('Stock adjusted successfully', 'success');
      setAdjustModal(false);
      setAdjProductId('');
      setAdjQty('');
      setAdjNotes('');
      loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Adjustment failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Inventory &amp; Stock Movements</h1>
          <p className="text-sm text-slate-500">Live stock levels, alerts, and complete audit trail</p>
        </div>
        <button
          onClick={() => setAdjustModal(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
        >
          <SlidersHorizontal className="h-4 w-4" /> Manual Stock Adjustment
        </button>
      </div>

      {summary && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="text-xs text-slate-500">Products</div>
            <div className="mt-1 text-xl font-bold text-slate-900">{summary.total_products}</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="text-xs text-slate-500">Stock Cost Value</div>
            <div className="mt-1 text-xl font-bold text-slate-900">{formatCurrency(summary.total_stock_cost_value, sym)}</div>
          </div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="text-xs text-slate-500">Stock Retail Value</div>
            <div className="mt-1 text-xl font-bold text-emerald-700">{formatCurrency(summary.total_stock_retail_value, sym)}</div>
          </div>
          <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
            <div className="text-xs text-amber-800">Low Stock Items</div>
            <div className="mt-1 text-xl font-bold text-amber-700">{summary.low_stock_count}</div>
          </div>
          <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-4">
            <div className="text-xs text-rose-800">Out of Stock</div>
            <div className="mt-1 text-xl font-bold text-rose-700">{summary.out_of_stock_count}</div>
          </div>
        </div>
      )}

      {/* Alerts */}
      {summary && summary.alerts.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/40 p-5">
          <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-amber-900">
            Low &amp; Out-of-Stock Alerts ({summary.alerts.length})
          </h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {summary.alerts.map((a) => (
              <div key={a.id} className="flex items-center justify-between rounded-xl border border-amber-200 bg-white p-3 text-sm">
                <div className="min-w-0 pr-2">
                  <div className="truncate font-semibold text-slate-900">{a.name}</div>
                  <div className="text-xs text-slate-500">
                    {a.product_code} • Min: {formatQty(a.min_stock_alert)} {a.unit_symbol}
                  </div>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                    a.available_qty <= 0 ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {formatQty(a.available_qty)} {a.unit_symbol}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Movement History */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">Stock Movement History</h2>
          <div className="flex flex-wrap gap-2">
            <select
              value={filterProductId}
              onChange={(e) => setFilterProductId(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
            >
              <option value="">All Products</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.product_code})
                </option>
              ))}
            </select>
            <select
              value={filterType}
              onChange={(e) => setFilterType(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
            >
              <option value="">All Movement Types</option>
              <option value="opening">Opening Stock</option>
              <option value="purchase">Purchase (+)</option>
              <option value="sale">Sale (-)</option>
              <option value="sale_cancel">Sale Cancelled (+)</option>
              <option value="sale_return">Customer Return (+)</option>
              <option value="purchase_return">Purchase Return (-)</option>
              <option value="adjustment">Manual Adjustment</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="py-2.5 pr-3">Date &amp; Time</th>
                <th className="py-2.5 pr-3">Product</th>
                <th className="py-2.5 pr-3">Type</th>
                <th className="py-2.5 pr-3">Reference</th>
                <th className="py-2.5 pr-3 text-right">Change</th>
                <th className="py-2.5 pr-3 text-right">Before</th>
                <th className="py-2.5 pr-3 text-right">After</th>
                <th className="py-2.5">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {movements.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-400">
                    No stock movements recorded yet.
                  </td>
                </tr>
              ) : (
                movements.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 text-xs text-slate-500 whitespace-nowrap">{formatDateTime(m.created_at)}</td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-900">{m.product_name}</div>
                      <div className="text-xs text-slate-400">{m.product_code}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-medium capitalize text-slate-700">
                        {m.movement_type.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-xs text-slate-600">{m.reference_number || '-'}</td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
                      <span className={m.quantity_change >= 0 ? 'text-emerald-600' : 'text-rose-600'}>
                        {m.quantity_change >= 0 ? (
                          <ArrowUpRight className="inline h-3.5 w-3.5 mr-0.5" />
                        ) : (
                          <ArrowDownLeft className="inline h-3.5 w-3.5 mr-0.5" />
                        )}
                        {m.quantity_change > 0 ? `+${formatQty(m.quantity_change)}` : formatQty(m.quantity_change)}{' '}
                        {m.unit_symbol}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-right tabular-nums text-slate-500">{formatQty(m.stock_before)}</td>
                    <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-slate-900">
                      {formatQty(m.stock_after)} {m.unit_symbol}
                    </td>
                    <td className="py-2.5 text-xs text-slate-600">{m.notes}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Adjust Modal */}
      {adjustModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">Manual Stock Adjustment</h2>
              <button onClick={() => setAdjustModal(false)} className="rounded-lg p-1 text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleAdjust} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Product *</label>
                <select
                  required
                  value={adjProductId}
                  onChange={(e) => setAdjProductId(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">Select Product</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — Current: {formatQty(p.available_qty)} {p.unit_symbol}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Quantity Change * <span className="font-normal text-slate-400">(use negative e.g. -2.5 to deduct)</span>
                </label>
                <input
                  required
                  type="number"
                  step={products.find((p) => String(p.id) === adjProductId)?.unit_allow_decimal ? '0.001' : '1'}
                  value={adjQty}
                  onChange={(e) => setAdjQty(e.target.value)}
                  placeholder="e.g. 10.5 or -3"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Reason / Notes</label>
                <input
                  type="text"
                  value={adjNotes}
                  onChange={(e) => setAdjNotes(e.target.value)}
                  placeholder="e.g., Physical stock count correction / Damaged"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdjustModal(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {saving ? 'Applying...' : 'Apply Adjustment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Search, Pencil, Trash2, X, Check } from 'lucide-react';
import { api, formatCurrency, formatQty } from '../lib/api';
import { Product, Unit } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import ConfirmModal from '../components/ConfirmModal';

const emptyForm = {
  name: '',
  selling_price: '',
  opening_qty: '0',
  unit_id: '',
  product_code: '',
  purchase_price: '0',
  gst_percent: '0',
};

export default function ProductsPage() {
  const { settings } = useAuth();
  const { showToast } = useToast();
  const sym = settings?.currency_symbol || '₹';

  const [products, setProducts] = useState<Product[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Inline quantity edit state
  const [qtyEditId, setQtyEditId] = useState<number | null>(null);
  const [qtyEditValue, setQtyEditValue] = useState('');

  // Add/Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [showExtra, setShowExtra] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const selectedUnit = units.find((unit) => String(unit.id) === form.unit_id);

  const loadAll = useCallback(async () => {
    try {
      const qs = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : '';
      const [prods, uns] = await Promise.all([
        api<Product[]>(`/api/catalog/products${qs}`),
        api<Unit[]>('/api/catalog/units'),
      ]);
      setProducts(prods);
      setUnits(uns);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load products', 'error');
    } finally {
      setLoading(false);
    }
  }, [search, showToast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const openCreate = () => {
    setEditing(null);
    setShowExtra(false);
    setForm({
      ...emptyForm,
      unit_id: String(settings?.default_unit_id || units[0]?.id || ''),
    });
    setModalOpen(true);
  };

  const openEdit = (p: Product) => {
    setEditing(p);
    setShowExtra(false);
    setForm({
      name: p.name,
      selling_price: String(p.selling_price),
      opening_qty: String(p.available_qty),
      unit_id: String(p.unit_id),
      product_code: p.product_code,
      purchase_price: String(p.purchase_price),
      gst_percent: String(p.gst_percent),
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const openingQty = Number(form.opening_qty || 0);
    if (
      selectedUnit &&
      !selectedUnit.allow_decimal &&
      !Number.isInteger(openingQty) &&
      (!editing || openingQty !== editing.available_qty)
    ) {
      showToast(`Opening quantity for ${selectedUnit.name} must be a whole number`, 'error');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        selling_price: Number(form.selling_price || 0),
        opening_qty: Number(form.opening_qty || 0),
        unit_id: Number(form.unit_id),
        product_code: form.product_code.trim(),
        purchase_price: Number(form.purchase_price || 0),
        gst_percent: Number(form.gst_percent || 0),
      };

      if (editing) {
        await api(`/api/catalog/products/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        if (Number(form.opening_qty) !== editing.available_qty) {
          await api(`/api/catalog/products/${editing.id}/quantity`, {
            method: 'PATCH',
            body: JSON.stringify({ quantity: Number(form.opening_qty || 0) }),
          });
        }
        showToast('Product updated', 'success');
      } else {
        await api('/api/catalog/products', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        showToast('Product added', 'success');
      }
      setModalOpen(false);
      loadAll();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to save product', 'error');
    } finally {
      setSaving(false);
    }
  };

  const quickAdjustQty = async (product: Product, delta: number) => {
    try {
      const updated = await api<Product>(`/api/catalog/products/${product.id}/quantity`, {
        method: 'PATCH',
        body: JSON.stringify({ delta }),
      });
      setProducts((prev) => prev.map((p) => (p.id === product.id ? updated : p)));
      showToast(`Updated ${product.name} stock to ${formatQty(updated.available_qty)} ${updated.unit_symbol}`, 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Quantity update failed', 'error');
    }
  };

  const saveInlineQty = async (product: Product) => {
    try {
      const updated = await api<Product>(`/api/catalog/products/${product.id}/quantity`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity: Number(qtyEditValue || 0) }),
      });
      setProducts((prev) => prev.map((p) => (p.id === product.id ? updated : p)));
      setQtyEditId(null);
      showToast(`Updated ${product.name} stock to ${formatQty(updated.available_qty)} ${updated.unit_symbol}`, 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Quantity update failed', 'error');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await api<{ message: string }>(`/api/catalog/products/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      showToast(res.message || 'Product removed', 'success');
      setDeleteTarget(null);
      loadAll();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Products &amp; Stock</h1>
          <p className="text-xs text-slate-500">Add products, set prices, and update quantities anytime</p>
        </div>
        <button
          onClick={openCreate}
          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800"
        >
          <Plus className="h-4 w-4" /> Add Product
        </button>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search product by name or code..."
          className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-sm focus:border-amber-500 focus:outline-hidden"
        />
      </div>

      {/* Product List */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3 text-right">Price</th>
                <th className="px-4 py-3 text-center">Available Quantity</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-slate-400">
                    Loading products...
                  </td>
                </tr>
              ) : products.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-slate-400">
                    No products yet. Click <strong>Add Product</strong> to add your first item.
                  </td>
                </tr>
              ) : (
                products.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{p.name}</div>
                      <div className="text-xs text-slate-400">
                        {p.unit_name} ({p.unit_symbol})
                        {p.product_code ? ` • ${p.product_code}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900">
                      {formatCurrency(p.selling_price, sym)}
                      <span className="ml-1 text-xs font-normal text-slate-400">/ {p.unit_symbol}</span>
                    </td>
                    <td className="px-4 py-3">
                      {qtyEditId === p.id ? (
                        <div className="flex items-center justify-center gap-1.5">
                          <input
                            type="number"
                            step={p.unit_allow_decimal ? 'any' : '1'}
                            min="0"
                            autoFocus
                            value={qtyEditValue}
                            onChange={(e) => setQtyEditValue(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') saveInlineQty(p);
                              if (e.key === 'Escape') setQtyEditId(null);
                            }}
                            className="w-24 rounded-lg border border-amber-500 px-2 py-1 text-right text-sm font-semibold"
                          />
                          <button
                            onClick={() => saveInlineQty(p)}
                            className="rounded-lg bg-emerald-600 p-1.5 text-white hover:bg-emerald-700"
                            title="Save Quantity"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => setQtyEditId(null)}
                            className="rounded-lg border border-slate-300 p-1.5 text-slate-500 hover:bg-slate-100"
                            title="Cancel"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-center gap-2">
                          <button
                            onClick={() => quickAdjustQty(p, -1)}
                            className="h-7 w-7 rounded-lg border border-slate-300 bg-white font-bold text-slate-700 hover:bg-slate-100"
                            title="Decrease by 1"
                          >
                            -
                          </button>
                          <button
                            onClick={() => {
                              setQtyEditId(p.id);
                              setQtyEditValue(String(p.available_qty));
                            }}
                            title="Click to enter exact quantity"
                            className={`min-w-[85px] rounded-full px-3 py-1 text-xs font-bold tabular-nums transition ${
                              p.available_qty <= 0
                                ? 'bg-rose-100 text-rose-700 hover:bg-rose-200'
                                : p.available_qty <= p.min_stock_alert
                                  ? 'bg-amber-100 text-amber-800 hover:bg-amber-200'
                                  : 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'
                            }`}
                          >
                            {formatQty(p.available_qty)} {p.unit_symbol}
                          </button>
                          <button
                            onClick={() => quickAdjustQty(p, 1)}
                            className="h-7 w-7 rounded-lg border border-slate-300 bg-white font-bold text-slate-700 hover:bg-slate-100"
                            title="Increase by 1"
                          >
                            +
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => openEdit(p)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          title="Edit Product"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => setDeleteTarget(p)}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                          title="Delete Product"
                        >
                          <Trash2 className="h-4 w-4" />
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

      {/* Simple Add/Edit Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-lg font-bold text-slate-900">{editing ? 'Edit Product' : 'Add Product'}</h2>
              <button onClick={() => setModalOpen(false)} className="rounded-lg p-1 text-slate-400 hover:text-slate-700">
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Product Name *</label>
                <input
                  required
                  autoFocus
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g. PVC Pipe 1 inch"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:outline-hidden"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Price ({sym}) *</label>
                  <input
                    required
                    type="number"
                    step="0.01"
                    min="0"
                    value={form.selling_price}
                    onChange={(e) => setForm({ ...form, selling_price: e.target.value })}
                    placeholder="0.00"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:outline-hidden"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Unit *</label>
                  <select
                    required
                    value={form.unit_id}
                    onChange={(e) => setForm({ ...form, unit_id: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:outline-hidden"
                  >
                    {units.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name} ({u.symbol})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Quantity *</label>
                <input
                  required
                  type="number"
                  step={selectedUnit?.allow_decimal ? 'any' : '1'}
                  min="0"
                  value={form.opening_qty}
                  onChange={(e) => setForm({ ...form, opening_qty: e.target.value })}
                  placeholder="e.g. 100 or 10.5"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm focus:border-amber-500 focus:outline-hidden"
                />
              </div>

              <button
                type="button"
                onClick={() => setShowExtra(!showExtra)}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 underline"
              >
                {showExtra ? 'Hide optional fields' : '+ Optional fields (Code, Purchase Price, GST)'}
              </button>

              {showExtra && (
                <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600">SKU Code</label>
                    <input
                      type="text"
                      value={form.product_code}
                      onChange={(e) => setForm({ ...form, product_code: e.target.value })}
                      placeholder="Auto"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600">Cost ({sym})</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.purchase_price}
                      onChange={(e) => setForm({ ...form, purchase_price: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-600">GST (%)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={form.gst_percent}
                      onChange={(e) => setForm({ ...form, gst_percent: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Add Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={!!deleteTarget}
        title="Delete Product"
        message={`Remove "${deleteTarget?.name}"?`}
        confirmLabel="Remove"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

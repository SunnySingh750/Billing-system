import React, { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2, Pencil } from 'lucide-react';
import { api } from '../lib/api';
import { Category, Unit } from '../types';
import { useToast } from '../context/ToastContext';
import ConfirmModal from '../components/ConfirmModal';

export default function CategoriesUnitsPage() {
  const { showToast } = useToast();
  const [categories, setCategories] = useState<Category[]>([]);
  const [units, setUnits] = useState<Unit[]>([]);

  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [editingCat, setEditingCat] = useState<Category | null>(null);

  const [unitName, setUnitName] = useState('');
  const [unitSymbol, setUnitSymbol] = useState('');
  const [unitDecimal, setUnitDecimal] = useState(true);

  const [deleteCat, setDeleteCat] = useState<Category | null>(null);
  const [deleteUnit, setDeleteUnit] = useState<Unit | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [cats, uns] = await Promise.all([
        api<Category[]>('/api/catalog/categories'),
        api<Unit[]>('/api/catalog/units'),
      ]);
      setCategories(cats);
      setUnits(uns);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load data', 'error');
    }
  }, [showToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const saveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingCat) {
        await api(`/api/catalog/categories/${editingCat.id}`, {
          method: 'PUT',
          body: JSON.stringify({ name: catName, description: catDesc }),
        });
        showToast('Category updated', 'success');
      } else {
        await api('/api/catalog/categories', {
          method: 'POST',
          body: JSON.stringify({ name: catName, description: catDesc }),
        });
        showToast('Category added', 'success');
      }
      setCatName('');
      setCatDesc('');
      setEditingCat(null);
      loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to save category', 'error');
    }
  };

  const saveUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/catalog/units', {
        method: 'POST',
        body: JSON.stringify({ name: unitName, symbol: unitSymbol, allow_decimal: unitDecimal }),
      });
      showToast('Custom measurement unit added', 'success');
      setUnitName('');
      setUnitSymbol('');
      setUnitDecimal(true);
      loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to add unit', 'error');
    }
  };

  const confirmDeleteCat = async () => {
    if (!deleteCat) return;
    try {
      await api(`/api/catalog/categories/${deleteCat.id}`, { method: 'DELETE' });
      showToast('Category deleted', 'success');
      setDeleteCat(null);
      loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Cannot delete category', 'error');
      setDeleteCat(null);
    }
  };

  const confirmDeleteUnit = async () => {
    if (!deleteUnit) return;
    try {
      await api(`/api/catalog/units/${deleteUnit.id}`, { method: 'DELETE' });
      showToast('Unit deleted', 'success');
      setDeleteUnit(null);
      loadData();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Cannot delete unit', 'error');
      setDeleteUnit(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Categories &amp; Measurement Units</h1>
        <p className="text-sm text-slate-500">Organize hardware items and configure decimal-ready measurement units</p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Categories */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
          <h2 className="text-lg font-bold text-slate-900">Product Categories</h2>
          <form onSubmit={saveCategory} className="space-y-3 rounded-xl bg-slate-50 p-3.5 border border-slate-200">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                required
                type="text"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Category name (e.g. Pipes & Fittings)"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-amber-500 focus:outline-hidden"
              />
              <input
                type="text"
                value={catDesc}
                onChange={(e) => setCatDesc(e.target.value)}
                placeholder="Description (optional)"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-amber-500 focus:outline-hidden"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" />
                {editingCat ? 'Update Category' : 'Add Category'}
              </button>
              {editingCat && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingCat(null);
                    setCatName('');
                    setCatDesc('');
                  }}
                  className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-600"
                >
                  Cancel
                </button>
              )}
            </div>
          </form>

          <div className="divide-y divide-slate-100">
            {categories.length === 0 ? (
              <div className="py-6 text-center text-sm text-slate-400">No categories yet. Add one above.</div>
            ) : (
              categories.map((c) => (
                <div key={c.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div>
                    <div className="font-semibold text-slate-900">{c.name}</div>
                    <div className="text-xs text-slate-500">
                      {c.product_count ?? 0} product(s){c.description ? ` • ${c.description}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => {
                        setEditingCat(c);
                        setCatName(c.name);
                        setCatDesc(c.description || '');
                      }}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => setDeleteCat(c)}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Measurement Units */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs space-y-4">
          <h2 className="text-lg font-bold text-slate-900">Measurement Units</h2>
          <form onSubmit={saveUnit} className="space-y-3 rounded-xl bg-slate-50 p-3.5 border border-slate-200">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                required
                type="text"
                value={unitName}
                onChange={(e) => setUnitName(e.target.value)}
                placeholder="Custom unit (e.g. Bundle)"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-amber-500 focus:outline-hidden"
              />
              <input
                required
                type="text"
                value={unitSymbol}
                onChange={(e) => setUnitSymbol(e.target.value)}
                placeholder="Short symbol (e.g. bdl)"
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:border-amber-500 focus:outline-hidden"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={unitDecimal}
                  onChange={(e) => setUnitDecimal(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Allow decimal quantities (e.g. 10.5, 15.75)
              </label>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" /> Add Custom Unit
              </button>
            </div>
          </form>

          <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100">
            {units.map((u) => (
              <div key={u.id} className="flex items-center justify-between py-2.5 text-sm">
                <div className="flex items-center gap-2.5">
                  <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-xs font-bold text-slate-800">
                    {u.symbol}
                  </span>
                  <div>
                    <div className="font-semibold text-slate-900">{u.name}</div>
                    <div className="text-xs text-slate-500">
                      {u.allow_decimal ? 'Decimal supported' : 'Whole numbers'} • {u.product_count ?? 0} product(s)
                    </div>
                  </div>
                </div>
                {!u.is_default ? (
                  <button
                    onClick={() => setDeleteUnit(u)}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                    title="Delete custom unit"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : (
                  <span className="text-[11px] font-medium text-slate-400">Built-in</span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      <ConfirmModal
        open={!!deleteCat}
        title="Delete Category"
        message={`Delete category "${deleteCat?.name}"?`}
        confirmLabel="Delete"
        onConfirm={confirmDeleteCat}
        onCancel={() => setDeleteCat(null)}
      />
      <ConfirmModal
        open={!!deleteUnit}
        title="Delete Measurement Unit"
        message={`Delete unit "${deleteUnit?.name}" (${deleteUnit?.symbol})?`}
        confirmLabel="Delete"
        onConfirm={confirmDeleteUnit}
        onCancel={() => setDeleteUnit(null)}
      />
    </div>
  );
}

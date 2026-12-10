import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { api } from '../lib/api';
import { Product, Sale } from '../types';
import { useToast } from '../context/ToastContext';

interface EditSaleModalProps {
  sale: Sale;
  currencySymbol: string;
  onClose: () => void;
  onSaved: (updatedSale: Sale) => void;
}

interface EditableItem {
  rowKey: string;
  product_id: number;
  quantity: string;
  selling_price: string;
  gst_percent: number;
  product_name: string;
  unit_symbol: string;
  unit_allow_decimal: number;
}

interface ProductPickerProps {
  item: EditableItem;
  products: Product[];
  onSelect: (product: Product) => void;
  onClear: () => void;
}

function ProductPicker({ item, products, onSelect, onClear }: ProductPickerProps) {
  const [query, setQuery] = useState(item.product_name);
  const [open, setOpen] = useState(false);
  const filteredProducts = useMemo(() => {
    const search = query.trim().toLowerCase();
    if (!search) return products;
    return products.filter((product) =>
      product.name.toLowerCase().includes(search) ||
      product.product_code.toLowerCase().includes(search) ||
      product.barcode?.toLowerCase().includes(search)
    );
  }, [products, query]);

  return (
    <div className="relative min-w-0">
      <input
        type="text"
        required
        role="combobox"
        aria-label="Search product"
        aria-expanded={open}
        aria-autocomplete="list"
        value={query}
        placeholder="Search products..."
        onFocus={(event) => {
          event.currentTarget.select();
          setOpen(true);
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          if (item.product_id > 0) onClear();
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
        }}
        className="w-full rounded-lg border border-slate-300 px-2 py-2 text-sm"
      />
      {open && (
        <div role="listbox" className="absolute left-0 right-0 top-full z-20 mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {filteredProducts.length === 0 ? (
            <div className="px-3 py-2 text-sm text-slate-500">No products found</div>
          ) : filteredProducts.map((product) => (
            <button
              key={product.id}
              type="button"
              role="option"
              aria-selected={product.id === item.product_id}
              disabled={!product.is_active && product.id !== item.product_id}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onSelect(product);
                setQuery(product.name);
                setOpen(false);
              }}
              className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {product.name} · {product.product_code}{product.is_active ? '' : ' (inactive)'}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function EditSaleModal({ sale, currencySymbol, onClose, onSaved }: EditSaleModalProps) {
  const { showToast } = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const nextItemKey = React.useRef(sale.items?.length ?? 0);
  const [items, setItems] = useState<EditableItem[]>(
    (sale.items || []).map((item, index) => ({
      rowKey: String(index),
      product_id: item.product_id,
      quantity: String(item.quantity),
      selling_price: String(item.selling_price),
      gst_percent: item.gst_percent,
      product_name: item.product_name,
      unit_symbol: item.unit_symbol,
      unit_allow_decimal: item.unit_allow_decimal ?? 1,
    }))
  );
  const [customerName, setCustomerName] = useState(sale.customer_name);
  const [customerPhone, setCustomerPhone] = useState(sale.customer_phone || '');
  const [discountType, setDiscountType] = useState<'flat' | 'percent'>(sale.discount_type);
  const [discountValue, setDiscountValue] = useState(String(sale.discount_value));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<Product[]>('/api/catalog/products?includeInactive=true')
      .then(setProducts)
      .catch((err: unknown) => {
        showToast(err instanceof Error ? err.message : 'Failed to load products', 'error');
      });
  }, [showToast]);

  const updateItem = (index: number, patch: Partial<EditableItem>) => {
    setItems((previous) => previous.map((item, current) => current === index ? { ...item, ...patch } : item));
  };

  const selectProduct = (index: number, productId: number) => {
    const product = products.find((candidate) => candidate.id === productId);
    if (!product) return;
    updateItem(index, {
      product_id: product.id,
      product_name: product.name,
      unit_symbol: product.unit_symbol,
      unit_allow_decimal: product.unit_allow_decimal,
      selling_price: String(product.selling_price),
      gst_percent: product.gst_percent,
    });
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (items.some((item) => item.product_id <= 0 || !Number(item.quantity) || Number(item.quantity) <= 0)) {
      showToast('Choose a product and enter a valid quantity for every row', 'error');
      return;
    }
    if (items.some((item) => !item.unit_allow_decimal && !Number.isInteger(Number(item.quantity)))) {
      showToast('Enter a whole number quantity for products that do not allow decimal units', 'error');
      return;
    }

    setSaving(true);
    try {
      const updatedSale = await api<Sale>(`/api/sales/${sale.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          customer_name: customerName,
          customer_phone: customerPhone,
          discount_type: discountType,
          discount_value: Number(discountValue || 0),
          gst_enabled: sale.gst_enabled,
          notes: sale.notes,
          items: items.map((item) => ({
            product_id: item.product_id,
            quantity: Number(item.quantity),
            selling_price: Number(item.selling_price || 0),
            gst_percent: item.gst_percent,
          })),
        }),
      });
      showToast(`Bill ${sale.invoice_number} updated`, 'success');
      onSaved(updatedSale);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update bill', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-5">
      <div className="max-h-[95vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
          <div>
            <h2 className="font-bold text-slate-900">Edit Bill {sale.invoice_number}</h2>
            <p className="text-xs text-slate-500">Paid amount is retained; the new total cannot be less than it.</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-slate-600">
              Customer name
              <input value={customerName} onChange={(event) => setCustomerName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal text-slate-900" />
            </label>
            <label className="text-xs font-semibold text-slate-600">
              Customer phone
              <input value={customerPhone} onChange={(event) => setCustomerPhone(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal text-slate-900" />
            </label>
          </div>

          <div className="space-y-2">
            {items.map((item, index) => (
              <div key={item.rowKey} className="grid gap-2 rounded-xl border border-slate-200 p-3 sm:grid-cols-[minmax(0,1fr)_100px_125px_36px]">
                <ProductPicker
                  item={item}
                  products={products}
                  onSelect={(product) => selectProduct(index, product.id)}
                  onClear={() => updateItem(index, {
                    product_id: 0,
                    product_name: '',
                    unit_symbol: '',
                    unit_allow_decimal: 0,
                    selling_price: '0',
                    gst_percent: 0,
                  })}
                />
                <input
                  type="number"
                  required
                  min={item.unit_allow_decimal ? '0.001' : '1'}
                  step={item.unit_allow_decimal ? '0.001' : '1'}
                  aria-label="Quantity"
                  value={item.quantity}
                  onChange={(event) => updateItem(index, { quantity: event.target.value })}
                  className="rounded-lg border border-slate-300 px-2 py-2 text-sm"
                />
                <input
                  type="number"
                  required
                  min="0"
                  step="0.01"
                  aria-label="Selling price"
                  value={item.selling_price}
                  onChange={(event) => updateItem(index, { selling_price: event.target.value })}
                  className="rounded-lg border border-slate-300 px-2 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setItems((previous) => previous.filter((_, current) => current !== index))}
                  disabled={items.length === 1}
                  className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                  aria-label="Remove item"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
                <div className="text-[11px] text-slate-500 sm:col-span-4">
                  {item.product_name || 'Select product'}{item.unit_symbol ? ` · ${item.unit_symbol}` : ''} · Price per unit ({currencySymbol})
                </div>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setItems((previous) => [...previous, {
                rowKey: String(nextItemKey.current++),
                product_id: 0,
                quantity: '1',
                selling_price: '0',
                gst_percent: 0,
                product_name: '',
                unit_symbol: '',
                unit_allow_decimal: 0,
              }])}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Plus className="h-4 w-4" /> Add item
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-semibold text-slate-600">
              Discount type
              <select value={discountType} onChange={(event) => setDiscountType(event.target.value as 'flat' | 'percent')} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal text-slate-900">
                <option value="flat">Flat ({currencySymbol})</option>
                <option value="percent">Percent (%)</option>
              </select>
            </label>
            <label className="text-xs font-semibold text-slate-600">
              Discount
              <input type="number" min="0" step="0.01" value={discountValue} onChange={(event) => setDiscountValue(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal text-slate-900" />
            </label>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700">
              Close
            </button>
            <button type="submit" disabled={saving} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
              {saving ? 'Saving...' : 'Save changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, Plus, Trash2, CheckCircle2, RotateCcw } from 'lucide-react';
import { api, formatCurrency, formatQty } from '../lib/api';
import { Product, Sale } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import InvoiceModal from '../components/InvoiceModal';
import EditSaleModal from '../components/EditSaleModal';

interface CartItem {
  product: Product;
  quantity: string;
  selling_price: string;
}

function makeIdempotencyKey() {
  return `pos-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export default function BillingPage() {
  const { settings } = useAuth();
  const { showToast } = useToast();
  const sym = settings?.currency_symbol || '₹';

  const [products, setProducts] = useState<Product[]>([]);
  const [search, setSearch] = useState('');
  const productSearchRef = useRef<HTMLInputElement>(null);
  const [cart, setCart] = useState<CartItem[]>([]);

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [discount, setDiscount] = useState('0');
  const [paymentMethod, setPaymentMethod] = useState('Cash');

  const [idempotencyKey, setIdempotencyKey] = useState(makeIdempotencyKey);
  const [submitting, setSubmitting] = useState(false);
  const [generatedSale, setGeneratedSale] = useState<Sale | null>(null);
  const [editingSale, setEditingSale] = useState<Sale | null>(null);

  const loadProducts = useCallback(async () => {
    try {
      const prods = await api<Product[]>('/api/catalog/products');
      setProducts(prods);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load products', 'error');
    }
  }, [showToast]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.product_code.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q))
    );
  }, [products, search]);

  const addToCart = (product: Product) => {
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.product.id === product.id);
      if (idx >= 0) {
        const next = [...prev];
        const currQty = Number(next[idx].quantity || 0);
        next[idx] = { ...next[idx], quantity: String(Number((currQty + 1).toFixed(3))) };
        return next;
      }
      return [...prev, { product, quantity: '1', selling_price: String(product.selling_price) }];
    });
  };

  const subtotal = useMemo(
    () =>
      cart.reduce((sum, item) => {
        const q = Math.max(0, Number(item.quantity) || 0);
        const r = Math.max(0, Number(item.selling_price) || 0);
        return sum + q * r;
      }, 0),
    [cart]
  );

  const discAmt = Math.min(subtotal, Math.max(0, Number(discount) || 0));
  const grandTotal = Math.max(0, subtotal - discAmt);

  const resetBill = () => {
    setCart([]);
    setCustomerName('');
    setCustomerPhone('');
    setDiscount('0');
    setPaymentMethod('Cash');
    setIdempotencyKey(makeIdempotencyKey());
  };

  const handleGenerateBill = async () => {
    if (cart.length === 0) {
      showToast('Add at least one product to the bill', 'error');
      return;
    }
    for (const item of cart) {
      if (!Number(item.quantity) || Number(item.quantity) <= 0) {
        showToast(`Enter valid quantity for ${item.product.name}`, 'error');
        return;
      }
    }

    setSubmitting(true);
    try {
      const sale = await api<Sale>('/api/sales', {
        method: 'POST',
        body: JSON.stringify({
          idempotency_key: idempotencyKey,
          customer_name: customerName.trim() || 'Walk-in Customer',
          customer_phone: customerPhone.trim(),
          customer_whatsapp: customerPhone.trim(),
          discount_type: 'flat',
          discount_value: discAmt,
          gst_enabled: false,
          payment_method: paymentMethod,
          paid_amount: grandTotal,
          items: cart.map((c) => ({
            product_id: c.product.id,
            quantity: Number(c.quantity),
            selling_price: Number(c.selling_price),
            gst_percent: 0,
          })),
        }),
      });

      showToast(`Bill ${sale.invoice_number} created & stock updated!`, 'success');
      setGeneratedSale(sale);
      resetBill();
      loadProducts();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to create bill', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditGeneratedSale = async () => {
    if (!generatedSale) return;
    try {
      const fullSale = await api<Sale>(`/api/sales/${generatedSale.id}`);
      setGeneratedSale(null);
      setEditingSale(fullSale);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load bill for editing', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Simple Billing</h1>
          <p className="text-xs text-slate-500">Pick products, enter quantity, and generate your bill</p>
        </div>
        {cart.length > 0 && (
          <button
            onClick={resetBill}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Clear Bill
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Product Picker */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              autoFocus
              ref={productSearchRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products..."
              className="w-full rounded-xl border border-slate-300 py-2 pl-9 pr-3 text-sm focus:border-amber-500 focus:outline-hidden"
            />
          </div>

          <div className="max-h-[460px] overflow-y-auto divide-y divide-slate-100">
            {filteredProducts.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-400">
                No products found. Go to the <strong>Products</strong> tab to add products.
              </div>
            ) : (
              filteredProducts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => addToCart(p)}
                  className="flex w-full items-center justify-between py-2.5 px-2 text-left rounded-xl hover:bg-amber-50/60 transition"
                >
                  <div className="min-w-0 pr-2">
                    <div className="font-semibold text-sm text-slate-900 truncate">{p.name}</div>
                    <div className="text-xs text-slate-500">
                      Stock:{' '}
                      <span className={p.available_qty <= 0 ? 'font-bold text-rose-600' : 'font-semibold text-emerald-700'}>
                        {formatQty(p.available_qty)} {p.unit_symbol}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-bold text-sm text-slate-900">
                      {formatCurrency(p.selling_price, sym)}
                    </span>
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-slate-900 text-white">
                      <Plus className="h-4 w-4" />
                    </span>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Bill Table + Total */}
        <div className="lg:col-span-7 space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <input
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Customer Name (optional)"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              type="tel"
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value)}
              placeholder="Customer Phone / WhatsApp (optional)"
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-800">Bill items</h2>
              <button
                type="button"
                onClick={() => productSearchRef.current?.focus()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add item
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2 pr-2">Product</th>
                    <th className="py-2 px-2">Qty</th>
                    <th className="py-2 px-2">Unit</th>
                    <th className="py-2 px-2 text-right">Rate ({sym})</th>
                    <th className="py-2 px-2 text-right">Amount</th>
                    <th className="py-2 pl-2"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cart.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400">
                        Click a product on the left to add it to the bill.
                      </td>
                    </tr>
                  ) : (
                    cart.map((item, idx) => {
                      const amt = (Number(item.quantity) || 0) * (Number(item.selling_price) || 0);
                      return (
                        <tr key={item.product.id}>
                          <td className="py-2.5 pr-2 font-semibold text-slate-900">{item.product.name}</td>
                          <td className="py-2.5 px-2">
                            <input
                              type="number"
                              step={item.product.unit_allow_decimal ? 'any' : '1'}
                              min={item.product.unit_allow_decimal ? '0.001' : '1'}
                              value={item.quantity}
                              onChange={(e) =>
                                setCart((prev) =>
                                  prev.map((c, i) => (i === idx ? { ...c, quantity: e.target.value } : c))
                                )
                              }
                              className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-right text-sm font-semibold"
                            />
                          </td>
                          <td className="py-2.5 px-2 text-slate-600">{item.product.unit_symbol}</td>
                          <td className="py-2.5 px-2 text-right">
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={item.selling_price}
                              onChange={(e) =>
                                setCart((prev) =>
                                  prev.map((c, i) => (i === idx ? { ...c, selling_price: e.target.value } : c))
                                )
                              }
                              className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-right text-sm"
                            />
                          </td>
                          <td className="py-2.5 px-2 text-right font-bold tabular-nums">{formatCurrency(amt, sym)}</td>
                          <td className="py-2.5 pl-2 text-right">
                            <button
                              onClick={() => setCart((prev) => prev.filter((_, i) => i !== idx))}
                              className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600">Discount ({sym})</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600">Payment</label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="Cash">Cash</option>
                  <option value="UPI">UPI</option>
                  <option value="Card">Card</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                </select>
              </div>
            </div>

            <div className="flex flex-col items-end gap-2">
              <div className="text-right">
                <span className="text-xs text-slate-500">Grand Total</span>
                <div className="text-2xl font-bold text-slate-900 tabular-nums">{formatCurrency(grandTotal, sym)}</div>
              </div>
              <button
                type="button"
                disabled={submitting || cart.length === 0}
                onClick={handleGenerateBill}
                className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-6 py-3 text-sm font-bold text-slate-950 shadow-sm hover:bg-amber-400 disabled:opacity-50"
              >
                <CheckCircle2 className="h-5 w-5" />
                {submitting ? 'Generating...' : 'Generate Bill'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {generatedSale && settings && (
        <InvoiceModal
          sale={generatedSale}
          settings={settings}
          onClose={() => setGeneratedSale(null)}
          onEdit={handleEditGeneratedSale}
        />
      )}
      {editingSale && (
        <EditSaleModal
          sale={editingSale}
          currencySymbol={sym}
          onClose={() => setEditingSale(null)}
          onSaved={(updatedSale) => {
            setEditingSale(null);
            setGeneratedSale(updatedSale);
            loadProducts();
          }}
        />
      )}
    </div>
  );
}

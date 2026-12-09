import React, { useState } from 'react';
import { Printer, Download, MessageCircle, X, FileText, Receipt, Pencil, Plus } from 'lucide-react';
import { Sale, ShopSettings } from '../types';
import { formatCurrency, formatDateTime, formatQty } from '../lib/api';
import { buildInvoicePdf, shareInvoiceOnWhatsApp } from '../lib/invoicePdf';
import { useToast } from '../context/ToastContext';

interface InvoiceModalProps {
  sale: Sale | null;
  settings: ShopSettings;
  onClose: () => void;
  onEdit?: () => void;
}

export default function InvoiceModal({ sale, settings, onClose, onEdit }: InvoiceModalProps) {
  const { showToast } = useToast();
  const [format, setFormat] = useState<'a4' | '80mm' | '58mm'>(settings.default_print_format || 'a4');
  const [waPhone, setWaPhone] = useState(sale?.customer_whatsapp || sale?.customer_phone || '');
  const [sharing, setSharing] = useState(false);

  if (!sale) return null;

  const sym = settings.currency_symbol || '₹';
  const items = sale.items || [];

  const handlePrint = () => {
    window.print();
  };

  const handleDownloadPdf = () => {
    const { doc, filename } = buildInvoicePdf(sale, settings);
    doc.save(filename);
    showToast(`Downloaded ${filename}`, 'success');
  };

  const handleWhatsAppShare = async () => {
    setSharing(true);
    try {
      const res = await shareInvoiceOnWhatsApp(sale, settings, waPhone);
      showToast(res.message, 'success');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'WhatsApp share failed', 'error');
    } finally {
      setSharing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-2 sm:p-4 overflow-y-auto">
      <div className="relative flex max-h-[95vh] w-full max-w-4xl flex-col rounded-2xl bg-white shadow-2xl overflow-hidden">
        {/* Toolbar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-slate-900">Invoice {sale.invoice_number}</span>
            <div className="ml-2 inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setFormat('a4')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
                  format === 'a4' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <FileText className="h-3.5 w-3.5" /> A4
              </button>
              <button
                type="button"
                onClick={() => setFormat('80mm')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
                  format === '80mm' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Receipt className="h-3.5 w-3.5" /> 80mm
              </button>
              <button
                type="button"
                onClick={() => setFormat('58mm')}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 ${
                  format === '58mm' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Receipt className="h-3.5 w-3.5" /> 58mm
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
              >
                <Pencil className="h-4 w-4" /> Edit Bill
              </button>
            )}
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              <Printer className="h-4 w-4" /> Print Bill
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Download className="h-4 w-4" /> Download PDF
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-800"
              aria-label="Close"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* WhatsApp Bar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-emerald-200 bg-emerald-50/70 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-900">
            <MessageCircle className="h-4 w-4 text-emerald-600 shrink-0" />
            <span className="font-semibold">WhatsApp Share:</span>
            <input
              type="tel"
              value={waPhone}
              onChange={(e) => setWaPhone(e.target.value)}
              placeholder="Customer WhatsApp mobile"
              className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-emerald-500 focus:outline-hidden"
            />
            <span className="text-emerald-700 hidden sm:inline">
              Opens native share on mobile or downloads PDF + opens WhatsApp chat.
            </span>
          </div>
          <button
            type="button"
            disabled={sharing}
            onClick={handleWhatsAppShare}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            <MessageCircle className="h-4 w-4" />
            {sharing ? 'Preparing...' : 'Share on WhatsApp'}
          </button>
        </div>

        {/* Printable Invoice Preview */}
        <div className="flex-1 overflow-y-auto bg-slate-100 p-4 sm:p-6 flex justify-center">
          <div
            id="invoice-print-root"
            className={`bg-white text-slate-900 shadow-sm border border-slate-200 ${
              format === 'a4'
                ? 'print-a4 w-full max-w-[210mm] p-6 sm:p-8 rounded-lg'
                : format === '80mm'
                  ? 'print-80mm w-[80mm] p-3 font-mono text-xs rounded'
                  : 'print-58mm w-[58mm] p-2 font-mono text-[11px] rounded'
            }`}
          >
            {format === 'a4' ? (
              /* A4 INVOICE LAYOUT */
              <div>
                <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
                  <div className="flex items-start gap-3">
                    {settings.shop_logo && (
                      <img src={settings.shop_logo} alt="Logo" className="h-14 w-14 rounded-lg object-contain border border-slate-200" />
                    )}
                    <div>
                      <h1 className="text-xl font-bold text-slate-900">{settings.shop_name}</h1>
                      {settings.shop_address && <p className="text-xs text-slate-600 mt-0.5">{settings.shop_address}</p>}
                      <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap gap-x-3">
                        {settings.shop_phone && <span>Ph: {settings.shop_phone}</span>}
                        {settings.gstin && <span>GSTIN: {settings.gstin}</span>}
                      </div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm font-bold uppercase tracking-wider text-blue-700">
                      {sale.gst_enabled ? 'Tax Invoice' : 'Retail Bill'}
                    </div>
                    <div className="mt-1 text-sm font-bold">{sale.invoice_number}</div>
                    <div className="text-xs text-slate-600">{formatDateTime(sale.sale_date)}</div>
                    {sale.status === 'cancelled' && (
                      <span className="mt-1 inline-block rounded bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">
                        CANCELLED
                      </span>
                    )}
                  </div>
                </div>

                <div className="my-4 grid grid-cols-2 gap-4 text-xs">
                  <div className="rounded-lg bg-slate-50 p-3">
                    <div className="font-semibold text-slate-500 uppercase text-[10px]">Bill To</div>
                    <div className="mt-1 font-bold text-slate-900 text-sm">{sale.customer_name}</div>
                    {sale.customer_phone && <div className="text-slate-600">Mobile: {sale.customer_phone}</div>}
                    {sale.customer_address && <div className="text-slate-600">{sale.customer_address}</div>}
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3 text-right">
                    <div className="font-semibold text-slate-500 uppercase text-[10px]">Payment Details</div>
                    <div className="mt-1 font-semibold text-slate-900">{sale.payment_method}</div>
                    <div className="text-slate-600 capitalize">Status: {sale.payment_status}</div>
                  </div>
                </div>

                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-y border-slate-300 bg-slate-100 text-slate-700">
                      <th className="py-2 px-2 text-left">#</th>
                      <th className="py-2 px-2 text-left">Product</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 px-2 text-left">Unit</th>
                      <th className="py-2 px-2 text-right">Rate</th>
                      {sale.gst_enabled ? <th className="py-2 px-2 text-right">GST</th> : null}
                      <th className="py-2 px-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, idx) => (
                      <tr key={item.id || idx} className="border-b border-slate-200">
                        <td className="py-2 px-2 text-slate-500">{idx + 1}</td>
                        <td className="py-2 px-2 font-medium text-slate-900">{item.product_name}</td>
                        <td className="py-2 px-2 text-right tabular-nums">{formatQty(item.quantity)}</td>
                        <td className="py-2 px-2">{item.unit_symbol}</td>
                        <td className="py-2 px-2 text-right tabular-nums">{formatCurrency(item.selling_price, sym)}</td>
                        {sale.gst_enabled ? (
                          <td className="py-2 px-2 text-right tabular-nums text-slate-600">
                            {item.gst_percent}% ({formatCurrency(item.gst_amount, sym)})
                          </td>
                        ) : null}
                        <td className="py-2 px-2 text-right font-semibold tabular-nums">
                          {formatCurrency(item.line_total, sym)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {onEdit && (
                  <div className="no-print mt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={onEdit}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add product
                    </button>
                  </div>
                )}

                <div className="mt-4 flex justify-end">
                  <div className="w-64 space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-slate-600">Subtotal</span>
                      <span className="font-medium tabular-nums">{formatCurrency(sale.subtotal, sym)}</span>
                    </div>
                    {sale.discount_amount > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>Discount</span>
                        <span className="tabular-nums">-{formatCurrency(sale.discount_amount, sym)}</span>
                      </div>
                    )}
                    {sale.gst_enabled && sale.gst_amount > 0 && (
                      <div className="flex justify-between">
                        <span className="text-slate-600">GST</span>
                        <span className="tabular-nums">{formatCurrency(sale.gst_amount, sym)}</span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-slate-300 pt-2 text-sm font-bold">
                      <span>Grand Total</span>
                      <span className="tabular-nums">{formatCurrency(sale.grand_total, sym)}</span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>Amount Paid</span>
                      <span className="tabular-nums">{formatCurrency(sale.paid_amount, sym)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-rose-700">
                      <span>Balance Due</span>
                      <span className="tabular-nums">{formatCurrency(sale.balance_due, sym)}</span>
                    </div>
                  </div>
                </div>

                <div className="mt-6 border-t border-slate-200 pt-4 text-[11px] text-slate-600">
                  {settings.terms_and_conditions && (
                    <p className="mb-2">
                      <strong className="text-slate-800">Terms:</strong> {settings.terms_and_conditions}
                    </p>
                  )}
                  <p className="text-center font-semibold text-slate-800">{settings.invoice_footer}</p>
                </div>
              </div>
            ) : (
              /* THERMAL 80mm / 58mm RECEIPT LAYOUT */
              <div className="leading-tight">
                <div className="text-center border-b border-dashed border-slate-400 pb-2 mb-2">
                  {settings.shop_logo && (
                    <img src={settings.shop_logo} alt="Logo" className="mx-auto mb-1 h-10 w-10 object-contain" />
                  )}
                  <div className="font-bold text-sm uppercase">{settings.shop_name}</div>
                  {settings.shop_address && <div className="text-[10px]">{settings.shop_address}</div>}
                  {settings.shop_phone && <div className="text-[10px]">Ph: {settings.shop_phone}</div>}
                  {settings.gstin && <div className="text-[10px]">GSTIN: {settings.gstin}</div>}
                </div>

                <div className="border-b border-dashed border-slate-400 pb-1.5 mb-2 text-[10px] space-y-0.5">
                  <div className="flex justify-between">
                    <span>Bill: {sale.invoice_number}</span>
                    <span>{sale.status === 'cancelled' ? 'CANCELLED' : sale.payment_method}</span>
                  </div>
                  <div>Date: {formatDateTime(sale.sale_date)}</div>
                  <div>Cust: {sale.customer_name}</div>
                  {sale.customer_phone && <div>Ph: {sale.customer_phone}</div>}
                </div>

                <table className="w-full border-collapse text-[10px]">
                  <thead>
                    <tr className="border-b border-dashed border-slate-400">
                      <th className="py-1 text-left">Item</th>
                      <th className="py-1 text-right">Qty</th>
                      <th className="py-1 text-right">Rate</th>
                      <th className="py-1 text-right">Amt</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item, idx) => (
                      <tr key={item.id || idx} className="border-b border-dotted border-slate-300">
                        <td className="py-1 pr-1">{item.product_name}</td>
                        <td className="py-1 text-right whitespace-nowrap">
                          {formatQty(item.quantity)} {item.unit_symbol}
                        </td>
                        <td className="py-1 text-right">{Number(item.selling_price).toFixed(2)}</td>
                        <td className="py-1 text-right font-semibold">{Number(item.line_total).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {onEdit && (
                  <div className="no-print mt-2 flex justify-end">
                    <button
                      type="button"
                      onClick={onEdit}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Plus className="h-3 w-3" /> Add product
                    </button>
                  </div>
                )}

                <div className="mt-2 border-t border-dashed border-slate-400 pt-1.5 space-y-0.5 text-[10px]">
                  <div className="flex justify-between">
                    <span>Subtotal</span>
                    <span>{formatCurrency(sale.subtotal, sym)}</span>
                  </div>
                  {sale.discount_amount > 0 && (
                    <div className="flex justify-between">
                      <span>Discount</span>
                      <span>-{formatCurrency(sale.discount_amount, sym)}</span>
                    </div>
                  )}
                  {sale.gst_enabled && sale.gst_amount > 0 && (
                    <div className="flex justify-between">
                      <span>GST</span>
                      <span>{formatCurrency(sale.gst_amount, sym)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-bold text-xs border-t border-dashed border-slate-400 pt-1">
                    <span>TOTAL</span>
                    <span>{formatCurrency(sale.grand_total, sym)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Paid</span>
                    <span>{formatCurrency(sale.paid_amount, sym)}</span>
                  </div>
                  {sale.balance_due > 0 && (
                    <div className="flex justify-between font-bold">
                      <span>Balance Due</span>
                      <span>{formatCurrency(sale.balance_due, sym)}</span>
                    </div>
                  )}
                </div>

                <div className="mt-3 border-t border-dashed border-slate-400 pt-2 text-center text-[10px]">
                  <div>{settings.invoice_footer}</div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

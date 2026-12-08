import React, { useCallback, useEffect, useState } from 'react';
import { Search, Eye, Ban, Pencil, Trash2, ArchiveRestore } from 'lucide-react';
import { api, formatCurrency, formatDateTime } from '../lib/api';
import { Sale } from '../types';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import InvoiceModal from '../components/InvoiceModal';
import EditSaleModal from '../components/EditSaleModal';
import ConfirmModal from '../components/ConfirmModal';

export default function SalesHistoryPage() {
  const { settings, user } = useAuth();
  const { showToast } = useToast();
  const sym = settings?.currency_symbol || '₹';

  const [sales, setSales] = useState<Sale[]>([]);
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [editingSale, setEditingSale] = useState<Sale | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Sale | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Sale | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadSales = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (showArchived) params.set('archivedOnly', 'true');
      const query = params.toString();
      const rows = await api<Sale[]>(`/api/sales${query ? `?${query}` : ''}`);
      setSales(rows);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load bills', 'error');
    }
  }, [search, showArchived, showToast]);

  useEffect(() => {
    loadSales();
  }, [loadSales]);

  const openInvoice = async (id: number) => {
    try {
      const full = await api<Sale>(`/api/sales/${id}`);
      setSelectedSale(full);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load bill', 'error');
    }
  };

  const handleCancelSale = async () => {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      await api(`/api/sales/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by user', refund_method: 'Cash' }),
      });
      showToast(`Bill ${cancelTarget.invoice_number} cancelled & stock restored`, 'success');
      setCancelTarget(null);
      loadSales();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Cancellation failed', 'error');
    } finally {
      setCancelling(false);
    }
  };

  const openEdit = async (id: number) => {
    try {
      const full = await api<Sale>(`/api/sales/${id}`);
      if (full.status !== 'completed') {
        showToast('Cancelled bills cannot be edited', 'error');
        return;
      }
      if ((full.returns || []).length > 0) {
        showToast('Bills with returns cannot be edited', 'error');
        return;
      }
      setEditingSale(full);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load bill for editing', 'error');
    }
  };

  const handleDeleteSale = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    const successMessage =
      deleteTarget.status === 'completed'
        ? `Bill ${deleteTarget.invoice_number} voided and archived`
        : `Bill ${deleteTarget.invoice_number} archived`;
    try {
      await api(`/api/sales/${deleteTarget.id}`, { method: 'DELETE' });
      showToast(successMessage, 'success');
      setDeleteTarget(null);
      loadSales();
    } catch (err: unknown) {
      if (err instanceof TypeError) {
        const params = new URLSearchParams({
          archivedOnly: 'true',
          search: deleteTarget.invoice_number,
        });
        try {
          const archivedSales = await api<Sale[]>(`/api/sales?${params.toString()}`);
          if (archivedSales.some((sale) => sale.id === deleteTarget.id)) {
            showToast(successMessage, 'success');
            setDeleteTarget(null);
            loadSales();
            return;
          }
        } catch (verificationError: unknown) {
          showToast(
            verificationError instanceof Error
              ? `Could not confirm bill status: ${verificationError.message}`
              : 'Could not confirm bill status',
            'error'
          );
          return;
        }
      }
      showToast(err instanceof Error ? err.message : 'Failed to delete bill', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const restoreSale = async (sale: Sale) => {
    try {
      await api(`/api/sales/${sale.id}/restore`, { method: 'POST' });
      showToast(`Bill ${sale.invoice_number} restored to history`, 'success');
      loadSales();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to restore bill', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Bills History</h1>
          <p className="text-xs text-slate-500">View bills, edit eligible invoices, and safely archive records</p>
        </div>
        {user?.role === 'owner' && (
          <button
            type="button"
            onClick={() => setShowArchived((value) => !value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {showArchived ? 'Hide archived bills' : 'Show archived bills'}
          </button>
        )}
      </div>

      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by bill number or customer name..."
          className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-10 pr-4 text-sm"
        />
      </div>

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Bill #</th>
                <th className="px-4 py-3">Date &amp; Time</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Payment</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sales.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                    {showArchived ? 'No archived bills found.' : 'No bills generated yet.'}
                  </td>
                </tr>
              ) : (
                sales.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-slate-900">{s.invoice_number}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(s.sale_date)}</td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-800">{s.customer_name}</div>
                      {s.customer_phone && <div className="text-xs text-slate-400">{s.customer_phone}</div>}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{s.payment_method}</td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums">{formatCurrency(s.grand_total, sym)}</td>
                    <td className="px-4 py-3">
                      {s.status === 'cancelled' ? (
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700">
                          Cancelled
                        </span>
                      ) : (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">
                          Completed
                        </span>
                      )}
                      {s.archived_at && <div className="mt-1 text-[10px] font-medium text-slate-400">Archived</div>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          onClick={() => openInvoice(s.id)}
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          title="Print / PDF / WhatsApp"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        {!s.archived_at && s.status === 'completed' && Number(s.return_count || 0) === 0 && (
                          <button
                            onClick={() => openEdit(s.id)}
                            className="rounded-lg p-1.5 text-blue-600 hover:bg-blue-50"
                            title="Edit Bill"
                            aria-label={`Edit bill ${s.invoice_number}`}
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                        {!s.archived_at && (s.status !== 'completed' || Number(s.return_count || 0) > 0) && (
                          <button
                            type="button"
                            disabled
                            className="cursor-not-allowed rounded-lg p-1.5 text-slate-300"
                            title={s.status === 'cancelled' ? 'Cancelled bills cannot be edited' : 'Bills with returns cannot be edited'}
                            aria-label={`Edit unavailable for bill ${s.invoice_number}`}
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                        )}
                        {!s.archived_at && s.status === 'completed' && (
                          <button
                            onClick={() => setCancelTarget(s)}
                            className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                            title="Cancel Bill & Restore Stock"
                          >
                            <Ban className="h-4 w-4" />
                          </button>
                        )}
                        {user?.role === 'owner' && (
                          s.archived_at ? (
                            <button
                              onClick={() => restoreSale(s)}
                              className="rounded-lg p-1.5 text-emerald-700 hover:bg-emerald-50"
                              title="Restore Bill"
                              aria-label={`Restore bill ${s.invoice_number}`}
                            >
                              <ArchiveRestore className="h-4 w-4" />
                            </button>
                          ) : (
                            <button
                              onClick={() => setDeleteTarget(s)}
                              className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                              title="Delete / Archive Bill"
                              aria-label={`Delete bill ${s.invoice_number}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )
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

      {selectedSale && settings && (
        <InvoiceModal sale={selectedSale} settings={settings} onClose={() => setSelectedSale(null)} />
      )}
      {editingSale && (
        <EditSaleModal
          sale={editingSale}
          currencySymbol={sym}
          onClose={() => setEditingSale(null)}
          onSaved={() => {
            setEditingSale(null);
            loadSales();
          }}
        />
      )}

      <ConfirmModal
        open={!!cancelTarget}
        title="Cancel Bill & Restore Stock"
        message={`Cancel bill ${cancelTarget?.invoice_number}? Stock quantities will be restored automatically.`}
        confirmLabel="Cancel Bill"
        loading={cancelling}
        onConfirm={handleCancelSale}
        onCancel={() => setCancelTarget(null)}
      />
      <ConfirmModal
        open={!!deleteTarget}
        title={deleteTarget?.status === 'completed' ? 'Void & Archive Bill' : 'Archive Bill'}
        message={
          deleteTarget?.status === 'completed'
            ? `Void bill ${deleteTarget.invoice_number}? Stock will be restored, and the bill will be hidden from the normal history. The record remains available in archived bills.`
            : `Archive cancelled bill ${deleteTarget?.invoice_number}? It will be hidden from normal history but retained in records and can be restored.`
        }
        confirmLabel="Delete / Archive"
        loading={deleting}
        onConfirm={handleDeleteSale}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

import React, { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, Plus } from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { api, formatCurrency, formatDateOnly, formatQty } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

interface ReportSummary {
  profit: {
    gross_sales: number;
    returned_sales: number;
    net_sales_ex_gst: number;
    total_discounts: number;
    total_gst: number;
    cogs: number;
    gross_profit: number;
    expenses: number;
    net_profit: number;
  };
  dailySales: Array<Record<string, unknown>>;
  weeklySales: Array<Record<string, unknown>>;
  monthlySales: Array<Record<string, unknown>>;
  yearlySales: Array<Record<string, unknown>>;
  productWiseSales: Array<Record<string, unknown>>;
  categoryWiseSales: Array<Record<string, unknown>>;
  purchases: Array<Record<string, unknown>>;
  stockReport: Array<Record<string, unknown>>;
  lowStockReport: Array<Record<string, unknown>>;
  customerOutstanding: Array<Record<string, unknown>>;
  paymentsReport: Array<Record<string, unknown>>;
}

const REPORT_TABS = [
  { id: 'profit', label: 'Profit & Expenses' },
  { id: 'daily', label: 'Daily Sales' },
  { id: 'weekly', label: 'Weekly Sales' },
  { id: 'monthly', label: 'Monthly Sales' },
  { id: 'yearly', label: 'Yearly Sales' },
  { id: 'product', label: 'Product-wise' },
  { id: 'category', label: 'Category-wise' },
  { id: 'purchases', label: 'Purchases' },
  { id: 'stock', label: 'Stock Report' },
  { id: 'low_stock', label: 'Low Stock' },
  { id: 'outstanding', label: 'Customer Dues' },
  { id: 'payments', label: 'Payments' },
] as const;

type TabId = (typeof REPORT_TABS)[number]['id'];

export default function ReportsPage() {
  const { settings } = useAuth();
  const { showToast } = useToast();
  const sym = settings?.currency_symbol || '₹';

  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [activeTab, setActiveTab] = useState<TabId>('profit');
  const [data, setData] = useState<ReportSummary | null>(null);
  const [expenses, setExpenses] = useState<Array<{ id: number; title: string; category: string; amount: number; expense_date: string }>>([]);

  const [expTitle, setExpTitle] = useState('');
  const [expCat, setExpCat] = useState('Shop Rent / Utilities');
  const [expAmt, setExpAmt] = useState('');

  const loadReports = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);
      const [rep, exps] = await Promise.all([
        api<ReportSummary>(`/api/reports/summary?${qs.toString()}`),
        api<Array<{ id: number; title: string; category: string; amount: number; expense_date: string }>>('/api/reports/expenses'),
      ]);
      setData(rep);
      setExpenses(exps);
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to load reports', 'error');
    }
  }, [fromDate, toDate, showToast]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const addExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api('/api/reports/expenses', {
        method: 'POST',
        body: JSON.stringify({ title: expTitle, category: expCat, amount: Number(expAmt) }),
      });
      showToast('Expense recorded', 'success');
      setExpTitle('');
      setExpAmt('');
      loadReports();
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to add expense', 'error');
    }
  };

  const getActiveTableRows = (): { title: string; headers: string[]; rows: Array<Array<string | number>> } => {
    if (!data) return { title: 'Report', headers: [], rows: [] };
    switch (activeTab) {
      case 'profit':
        return {
          title: 'Profit & Loss Summary',
          headers: ['Metric', 'Amount (INR)'],
          rows: [
            ['Gross Sales (Incl. GST)', data.profit.gross_sales],
            ['Sales Returns', data.profit.returned_sales],
            ['Total Discounts', data.profit.total_discounts],
            ['Total GST Collected', data.profit.total_gst],
            ['Net Sales (Excl. GST & Returns)', data.profit.net_sales_ex_gst],
            ['Cost of Goods Sold (COGS)', data.profit.cogs],
            ['Gross Profit', data.profit.gross_profit],
            ['Shop Expenses', data.profit.expenses],
            ['Net Profit', data.profit.net_profit],
          ],
        };
      case 'daily':
        return {
          title: 'Daily Sales Report',
          headers: ['Date', 'Invoices', 'Subtotal', 'Discounts', 'GST', 'Total Sales', 'Collected', 'Due'],
          rows: data.dailySales.map((r) => [
            String(r.period),
            Number(r.invoice_count),
            Number(r.subtotal),
            Number(r.discounts),
            Number(r.gst),
            Number(r.total_sales),
            Number(r.collected),
            Number(r.outstanding),
          ]),
        };
      case 'weekly':
        return {
          title: 'Weekly Sales Report',
          headers: ['Week', 'From', 'To', 'Invoices', 'Total Sales', 'Collected', 'Due'],
          rows: data.weeklySales.map((r) => [
            String(r.period),
            String(r.week_start),
            String(r.week_end),
            Number(r.invoice_count),
            Number(r.total_sales),
            Number(r.collected),
            Number(r.outstanding),
          ]),
        };
      case 'monthly':
        return {
          title: 'Monthly Sales Report',
          headers: ['Month', 'Invoices', 'Subtotal', 'Discounts', 'GST', 'Total Sales', 'Collected', 'Due'],
          rows: data.monthlySales.map((r) => [
            String(r.period),
            Number(r.invoice_count),
            Number(r.subtotal),
            Number(r.discounts),
            Number(r.gst),
            Number(r.total_sales),
            Number(r.collected),
            Number(r.outstanding),
          ]),
        };
      case 'yearly':
        return {
          title: 'Yearly Sales Report',
          headers: ['Year', 'Invoices', 'Total Sales', 'Collected', 'Due'],
          rows: data.yearlySales.map((r) => [
            String(r.period),
            Number(r.invoice_count),
            Number(r.total_sales),
            Number(r.collected),
            Number(r.outstanding),
          ]),
        };
      case 'product':
        return {
          title: 'Product-wise Sales Report',
          headers: ['Code', 'Product', 'Qty Sold', 'Unit', 'Gross Sales', 'GST', 'Total', 'Est. Profit'],
          rows: data.productWiseSales.map((r) => [
            String(r.product_code),
            String(r.product_name),
            Number(r.total_qty),
            String(r.unit_symbol),
            Number(r.gross_amount),
            Number(r.gst_amount),
            Number(r.total_amount),
            Number(r.est_profit),
          ]),
        };
      case 'category':
        return {
          title: 'Category-wise Sales Report',
          headers: ['Category', 'Invoices', 'Total Qty', 'Total Sales'],
          rows: data.categoryWiseSales.map((r) => [
            String(r.category_name),
            Number(r.invoice_count),
            Number(r.total_qty),
            Number(r.total_amount),
          ]),
        };
      case 'purchases':
        return {
          title: 'Purchase Report',
          headers: ['Purchase #', 'Date', 'Supplier', 'Total', 'Paid', 'Balance', 'Status'],
          rows: data.purchases.map((r) => [
            String(r.purchase_number),
            String(r.purchase_date),
            String(r.supplier_name),
            Number(r.total_amount),
            Number(r.paid_amount),
            Number(r.balance_due),
            String(r.payment_status),
          ]),
        };
      case 'stock':
        return {
          title: 'Stock Valuation Report',
          headers: ['Code', 'Product', 'Category', 'Available Qty', 'Unit', 'Cost Value', 'Retail Value'],
          rows: data.stockReport.map((r) => [
            String(r.product_code),
            String(r.name),
            String(r.category_name),
            Number(r.available_qty),
            String(r.unit_symbol),
            Number(r.stock_cost_value),
            Number(r.stock_retail_value),
          ]),
        };
      case 'low_stock':
        return {
          title: 'Low Stock Alert Report',
          headers: ['Code', 'Product', 'Category', 'Available', 'Min Alert', 'Unit'],
          rows: data.lowStockReport.map((r) => [
            String(r.product_code),
            String(r.name),
            String(r.category_name),
            Number(r.available_qty),
            Number(r.min_stock_alert),
            String(r.unit_symbol),
          ]),
        };
      case 'outstanding':
        return {
          title: 'Customer Outstanding Report',
          headers: ['Customer', 'Phone', 'Unpaid Bills', 'Total Billed', 'Paid', 'Outstanding Due'],
          rows: data.customerOutstanding.map((r) => [
            String(r.name),
            String(r.phone),
            Number(r.unpaid_invoices),
            Number(r.total_billed),
            Number(r.total_paid),
            Number(r.outstanding_balance),
          ]),
        };
      case 'payments':
        return {
          title: 'Payments Report',
          headers: ['Date', 'Party Type', 'Party Name', 'Direction', 'Method', 'Amount', 'Notes'],
          rows: data.paymentsReport.map((r) => [
            String(r.payment_date),
            String(r.party_type),
            String(r.party_name),
            String(r.direction),
            String(r.payment_method),
            Number(r.amount),
            String(r.notes),
          ]),
        };
    }
  };

  const exportPdf = () => {
    const { title, headers, rows } = getActiveTableRows();
    const doc = new jsPDF({ orientation: headers.length > 6 ? 'landscape' : 'portrait' });
    doc.setFontSize(14);
    doc.text(`${settings?.shop_name || 'Hardware Shop'} — ${title}`, 14, 15);
    doc.setFontSize(9);
    doc.text(`Range: ${fromDate || 'All time'} to ${toDate || 'Today'}`, 14, 21);
    autoTable(doc, {
      startY: 26,
      head: [headers],
      body: rows.map((row) => row.map((c) => String(c))),
      styles: { fontSize: 8.5 },
    });
    doc.save(`${activeTab}-report.pdf`);
    showToast('PDF report downloaded', 'success');
  };

  const exportExcel = () => {
    const { title, headers, rows } = getActiveTableRows();
    const sheetData = [headers, ...rows];
    const ws = XLSX.utils.aoa_to_sheet(sheetData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, title.slice(0, 31));
    XLSX.writeFile(wb, `${activeTab}-report.xlsx`);
    showToast('Excel report downloaded', 'success');
  };

  const tableInfo = getActiveTableRows();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Business Reports &amp; Analytics</h1>
          <p className="text-sm text-slate-500">Sales, purchases, profit, stock valuation, dues &amp; payment reports</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={exportPdf}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" /> Export PDF
          </button>
          <button
            onClick={exportExcel}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <FileSpreadsheet className="h-4 w-4" /> Export Excel
          </button>
        </div>
      </div>

      {/* Date Filters */}
      <div className="flex flex-wrap items-end gap-3 rounded-2xl border border-slate-200 bg-white p-4">
        <div>
          <label className="block text-xs font-semibold text-slate-600">From Date</label>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="mt-1 rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-600">To Date</label>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="mt-1 rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
          />
        </div>
        {(fromDate || toDate) && (
          <button
            onClick={() => {
              setFromDate('');
              setToDate('');
            }}
            className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
          >
            Clear Dates
          </button>
        )}
      </div>

      {/* Report Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {REPORT_TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setActiveTab(t.id)}
            className={`rounded-xl px-3 py-2 text-xs font-semibold transition ${
              activeTab === t.id
                ? 'bg-slate-900 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Profit Summary Cards + Expenses form when on profit tab */}
      {activeTab === 'profit' && data && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
            <h2 className="text-base font-bold text-slate-900">Profit &amp; Loss Breakdown</h2>
            <div className="divide-y divide-slate-100 text-sm">
              <div className="flex justify-between py-2">
                <span className="text-slate-600">Gross Sales (Incl. GST)</span>
                <span className="font-semibold">{formatCurrency(data.profit.gross_sales, sym)}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-slate-600">Discounts Allowed</span>
                <span className="text-amber-700">-{formatCurrency(data.profit.total_discounts, sym)}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-slate-600">Sales Returns</span>
                <span className="text-rose-600">-{formatCurrency(data.profit.returned_sales, sym)}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-slate-600">GST Collected</span>
                <span>{formatCurrency(data.profit.total_gst, sym)}</span>
              </div>
              <div className="flex justify-between py-2 font-medium">
                <span>Net Sales (Excl. GST &amp; Returns)</span>
                <span>{formatCurrency(data.profit.net_sales_ex_gst, sym)}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-slate-600">Purchase Cost of Sold Goods (COGS)</span>
                <span className="text-rose-600">-{formatCurrency(data.profit.cogs, sym)}</span>
              </div>
              <div className="flex justify-between py-2 font-bold text-emerald-700">
                <span>Gross Profit</span>
                <span>{formatCurrency(data.profit.gross_profit, sym)}</span>
              </div>
              <div className="flex justify-between py-2">
                <span className="text-slate-600">Shop Expenses</span>
                <span className="text-rose-600">-{formatCurrency(data.profit.expenses, sym)}</span>
              </div>
              <div className="flex justify-between pt-3 text-base font-bold text-slate-900">
                <span>Net Profit</span>
                <span className={data.profit.net_profit >= 0 ? 'text-emerald-700' : 'text-rose-600'}>
                  {formatCurrency(data.profit.net_profit, sym)}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <h2 className="text-base font-bold text-slate-900">Shop Expenses</h2>
            <form onSubmit={addExpense} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                required
                type="text"
                value={expTitle}
                onChange={(e) => setExpTitle(e.target.value)}
                placeholder="Expense (e.g. Electricity)"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                value={expAmt}
                onChange={(e) => setExpAmt(e.target.value)}
                placeholder={`Amount (${sym})`}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="submit"
                className="inline-flex items-center justify-center gap-1 rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" /> Add Expense
              </button>
            </form>
            <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 text-sm">
              {expenses.length === 0 ? (
                <div className="py-6 text-center text-slate-400 text-xs">No shop expenses logged.</div>
              ) : (
                expenses.map((ex) => (
                  <div key={ex.id} className="flex items-center justify-between py-2">
                    <div>
                      <div className="font-medium text-slate-900">{ex.title}</div>
                      <div className="text-xs text-slate-400">{formatDateOnly(ex.expense_date)}</div>
                    </div>
                    <span className="font-semibold text-rose-600">{formatCurrency(ex.amount, sym)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Report Data Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs">
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-900">
          {tableInfo.title} ({tableInfo.rows.length} rows)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase text-slate-500">
              <tr>
                {tableInfo.headers.map((h) => (
                  <th key={h} className="px-4 py-2.5">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {tableInfo.rows.length === 0 ? (
                <tr>
                  <td colSpan={tableInfo.headers.length} className="px-4 py-8 text-center text-slate-400">
                    No data for the selected period.
                  </td>
                </tr>
              ) : (
                tableInfo.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50">
                    {row.map((cell, ci) => (
                      <td key={ci} className="px-4 py-2.5 tabular-nums">
                        {typeof cell === 'number' && !Number.isInteger(cell) ? formatQty(cell) : String(cell)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

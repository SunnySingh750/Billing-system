import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Package,
  Boxes,
  IndianRupee,
  TrendingUp,
  ShoppingCart,
  AlertTriangle,
  PackageX,
  Clock,
  ReceiptText,
  Truck,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { api, formatCurrency, formatDateTime, formatQty } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';

interface DashboardData {
  total_products: number;
  total_stock_qty: number;
  total_stock_value: number;
  low_stock_count: number;
  out_of_stock_count: number;
  today_sales: number;
  today_sales_count: number;
  today_purchase: number;
  today_purchase_count: number;
  today_profit: number;
  pending_customer_payments: number;
  pending_invoice_count: number;
  recent_transactions: Array<{
    tx_type: 'sale' | 'purchase';
    id: number;
    ref_number: string;
    party_name: string;
    amount: number;
    payment_status: string;
    status: string;
    tx_date: string;
  }>;
  low_stock_list: Array<{
    id: number;
    product_code: string;
    name: string;
    available_qty: number;
    min_stock_alert: number;
    unit_symbol: string;
  }>;
  charts: {
    daily: Array<{ label: string; sales: number; invoices: number }>;
    weekly: Array<{ label: string; sales: number; invoices: number }>;
    monthly: Array<{ label: string; sales: number; invoices: number }>;
  };
}

export default function DashboardPage() {
  const { settings } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [chartMode, setChartMode] = useState<'daily' | 'weekly' | 'monthly'>('daily');

  const sym = settings?.currency_symbol || '₹';

  useEffect(() => {
    (async () => {
      try {
        const res = await api<DashboardData>('/api/reports/dashboard');
        setData(res);
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : 'Failed to load dashboard', 'error');
      } finally {
        setLoading(false);
      }
    })();
  }, [showToast]);

  if (loading) {
    return <div className="p-8 text-center text-sm text-slate-500">Loading shop dashboard...</div>;
  }

  if (!data) {
    return <div className="p-8 text-center text-sm text-rose-600">Unable to load dashboard data.</div>;
  }

  const cards = [
    {
      label: 'Total Products',
      value: String(data.total_products),
      sub: 'Active catalog items',
      icon: Package,
      color: 'bg-blue-50 text-blue-600',
      to: '/products',
    },
    {
      label: 'Total Stock Qty',
      value: formatQty(data.total_stock_qty),
      sub: 'Combined unit count',
      icon: Boxes,
      color: 'bg-indigo-50 text-indigo-600',
      to: '/inventory',
    },
    {
      label: 'Total Stock Value',
      value: formatCurrency(data.total_stock_value, sym),
      sub: 'At purchase cost',
      icon: IndianRupee,
      color: 'bg-violet-50 text-violet-600',
      to: '/inventory',
    },
    {
      label: "Today's Sales",
      value: formatCurrency(data.today_sales, sym),
      sub: `${data.today_sales_count} bill(s) today`,
      icon: ReceiptText,
      color: 'bg-emerald-50 text-emerald-600',
      to: '/sales',
    },
    {
      label: "Today's Purchase",
      value: formatCurrency(data.today_purchase, sym),
      sub: `${data.today_purchase_count} purchase(s) today`,
      icon: ShoppingCart,
      color: 'bg-cyan-50 text-cyan-600',
      to: '/purchases',
    },
    {
      label: "Today's Profit",
      value: formatCurrency(data.today_profit, sym),
      sub: 'Net sales minus cost',
      icon: TrendingUp,
      color: data.today_profit >= 0 ? 'bg-teal-50 text-teal-600' : 'bg-rose-50 text-rose-600',
      to: '/reports',
    },
    {
      label: 'Low Stock Products',
      value: String(data.low_stock_count),
      sub: 'At or below alert level',
      icon: AlertTriangle,
      color: 'bg-amber-50 text-amber-600',
      to: '/inventory',
    },
    {
      label: 'Out of Stock',
      value: String(data.out_of_stock_count),
      sub: 'Zero or negative stock',
      icon: PackageX,
      color: 'bg-rose-50 text-rose-600',
      to: '/inventory',
    },
    {
      label: 'Pending Payments',
      value: formatCurrency(data.pending_customer_payments, sym),
      sub: `${data.pending_invoice_count} unpaid/partial bill(s)`,
      icon: Clock,
      color: 'bg-orange-50 text-orange-600',
      to: '/customers',
    },
  ];

  const chartData = data.charts[chartMode];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Business Dashboard</h1>
          <p className="text-sm text-slate-500">Live overview of stock, billing, purchases, and dues</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => navigate('/purchases')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Truck className="h-4 w-4" /> Record Purchase
          </button>
          <button
            onClick={() => navigate('/billing')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <ReceiptText className="h-4 w-4" /> Open POS Billing
          </button>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <Link
              key={c.label}
              to={c.to}
              className="group flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs transition hover:border-slate-300 hover:shadow-md"
            >
              <div>
                <div className="text-xs font-medium text-slate-500">{c.label}</div>
                <div className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">{c.value}</div>
                <div className="mt-0.5 text-xs text-slate-400">{c.sub}</div>
              </div>
              <div className={`flex h-12 w-12 items-center justify-center rounded-xl ${c.color}`}>
                <Icon className="h-6 w-6" />
              </div>
            </Link>
          );
        })}
      </div>

      {/* Sales Graph + Low Stock Alerts */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">Sales Trend</h2>
              <p className="text-xs text-slate-500">Completed invoice revenue</p>
            </div>
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-medium">
              {(['daily', 'weekly', 'monthly'] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setChartMode(m)}
                  className={`rounded-lg px-3 py-1.5 capitalize transition ${
                    chartMode === m ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {chartData.length === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-xl border border-dashed border-slate-200 text-sm text-slate-400">
              No sales recorded yet for this period. Create your first bill in New Billing!
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                  <Tooltip
                    formatter={(value: number) => [formatCurrency(value, sym), 'Sales']}
                    contentStyle={{ borderRadius: '0.75rem', borderColor: '#e2e8f0' }}
                  />
                  <Bar dataKey="sales" fill="#f59e0b" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* Low Stock Alert Card */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs flex flex-col">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-bold text-slate-900">Stock Alerts</h2>
            <Link to="/inventory" className="text-xs font-semibold text-amber-600 hover:underline">
              View All
            </Link>
          </div>
          {data.low_stock_list.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-xl bg-emerald-50/60 p-6 text-center text-xs text-emerald-700">
              All products are adequately stocked!
            </div>
          ) : (
            <div className="divide-y divide-slate-100 overflow-y-auto">
              {data.low_stock_list.map((p) => (
                <div key={p.id} className="flex items-center justify-between py-2.5 text-sm">
                  <div className="min-w-0 pr-2">
                    <div className="truncate font-medium text-slate-900">{p.name}</div>
                    <div className="text-xs text-slate-400">
                      {p.product_code} • Min: {formatQty(p.min_stock_alert)} {p.unit_symbol}
                    </div>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums ${
                      p.available_qty <= 0
                        ? 'bg-rose-100 text-rose-700'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {formatQty(p.available_qty)} {p.unit_symbol}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Transactions */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">Recent Transactions</h2>
          <Link to="/sales" className="text-xs font-semibold text-amber-600 hover:underline">
            Sales History
          </Link>
        </div>
        {data.recent_transactions.length === 0 ? (
          <div className="py-8 text-center text-sm text-slate-400">No sales or purchases recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2.5 pr-3">Type</th>
                  <th className="py-2.5 pr-3">Reference</th>
                  <th className="py-2.5 pr-3">Customer / Supplier</th>
                  <th className="py-2.5 pr-3">Date</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.recent_transactions.map((tx) => (
                  <tr key={`${tx.tx_type}-${tx.id}`} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${
                          tx.tx_type === 'sale'
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-sky-100 text-sky-700'
                        }`}
                      >
                        {tx.tx_type === 'sale' ? 'Sale' : 'Purchase'}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-slate-900">{tx.ref_number}</td>
                    <td className="py-2.5 pr-3 text-slate-700">{tx.party_name}</td>
                    <td className="py-2.5 pr-3 text-xs text-slate-500">{formatDateTime(tx.tx_date)}</td>
                    <td className="py-2.5 pr-3">
                      {tx.status === 'cancelled' ? (
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs font-semibold text-rose-700">
                          Cancelled
                        </span>
                      ) : (
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${
                            tx.payment_status === 'paid'
                              ? 'bg-emerald-50 text-emerald-700'
                              : tx.payment_status === 'partial'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {tx.payment_status}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-right font-semibold tabular-nums">
                      {formatCurrency(tx.amount, sym)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

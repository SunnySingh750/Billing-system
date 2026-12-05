import { Router } from 'express';
import { getDb } from '../db';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { roundMoney, roundQty, toPositiveNumber } from '../utils/math';

const router = Router();
router.use(requireAuth);

async function computeProfitForRange(from?: string, to?: string) {
  const db = getDb();
  const conds = ["s.status = 'completed'"];
  const params: string[] = [];
  if (from) {
    conds.push('date(s.sale_date) >= date(?)');
    params.push(from);
  }
  if (to) {
    conds.push('date(s.sale_date) <= date(?)');
    params.push(to);
  }
  const whereSql = `WHERE ${conds.join(' AND ')}`;

  const saleRow = await db
    .prepare(
      `SELECT
         COALESCE(SUM(s.grand_total), 0) as gross_sales,
         COALESCE(SUM(s.subtotal - s.discount_amount), 0) as net_taxable_sales,
         COALESCE(SUM(s.discount_amount), 0) as total_discounts,
         COALESCE(SUM(s.gst_amount), 0) as total_gst
       FROM sales s
       ${whereSql}`
    )
    .get(...params) as {
    gross_sales: number;
    net_taxable_sales: number;
    total_discounts: number;
    total_gst: number;
  };

  const cogsRow = await db
    .prepare(
      `SELECT COALESCE(SUM(si.quantity * si.purchase_price_snapshot), 0) as total_cogs
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       ${whereSql}`
    )
    .get(...params) as { total_cogs: number };

  // Account for customer sales returns in the period (deduct returned net revenue and restore returned COGS)
  const retConds = ["r.return_type = 'sale_return'"];
  const retParams: string[] = [];
  if (from) {
    retConds.push('date(r.return_date) >= date(?)');
    retParams.push(from);
  }
  if (to) {
    retConds.push('date(r.return_date) <= date(?)');
    retParams.push(to);
  }
  const retWhere = `WHERE ${retConds.join(' AND ')}`;

  const retRow = await db
    .prepare(
      `SELECT
         COALESCE(SUM(ri.quantity * ri.unit_price), 0) as returned_net_sales,
         COALESCE(SUM(r.total_amount), 0) as returned_gross,
         COALESCE(SUM(ri.quantity * COALESCE(
           (SELECT si.purchase_price_snapshot FROM sale_items si WHERE si.sale_id = r.sale_id AND si.product_id = ri.product_id LIMIT 1),
           (SELECT p.purchase_price FROM products p WHERE p.id = ri.product_id)
         )), 0) as returned_cogs
       FROM returns r
       JOIN return_items ri ON ri.return_id = r.id
       ${retWhere}`
    )
    .get(...retParams) as { returned_net_sales: number; returned_gross: number; returned_cogs: number };

  const netSalesExGst = roundMoney((saleRow.net_taxable_sales || 0) - (retRow.returned_net_sales || 0));
  const netCogs = roundMoney((cogsRow.total_cogs || 0) - (retRow.returned_cogs || 0));
  const grossProfit = roundMoney(netSalesExGst - netCogs);

  return {
    gross_sales: roundMoney(saleRow.gross_sales || 0),
    returned_sales: roundMoney(retRow.returned_gross || 0),
    net_sales_ex_gst: netSalesExGst,
    total_discounts: roundMoney(saleRow.total_discounts || 0),
    total_gst: roundMoney(saleRow.total_gst || 0),
    cogs: netCogs,
    gross_profit: grossProfit,
  };
}

router.get('/dashboard', async (_req, res) => {
  const db = getDb();
  const today = new Date().toISOString().slice(0, 10);

  const inventoryStats = await db
    .prepare(
      `SELECT
         COUNT(*) as total_products,
         COALESCE(SUM(CASE WHEN available_qty > 0 THEN available_qty ELSE 0 END), 0) as total_stock_qty,
         COALESCE(SUM(CASE WHEN available_qty > 0 THEN available_qty * purchase_price ELSE 0 END), 0) as total_stock_value,
         SUM(CASE WHEN available_qty > 0 AND available_qty <= min_stock_alert THEN 1 ELSE 0 END) as low_stock_count,
         SUM(CASE WHEN available_qty <= 0 THEN 1 ELSE 0 END) as out_of_stock_count
       FROM products
       WHERE is_active = 1`
    )
    .get() as Record<string, number>;

  const todaySales = await db
    .prepare(
      `SELECT COALESCE(SUM(grand_total), 0) as total, COUNT(*) as count
       FROM sales WHERE status = 'completed' AND date(sale_date) = date('now', 'localtime')`
    )
    .get() as { total: number; count: number };

  const todayPurchases = await db
    .prepare(
      `SELECT COALESCE(SUM(total_amount), 0) as total, COUNT(*) as count
       FROM purchases WHERE status = 'completed' AND date(purchase_date) = date('now', 'localtime')`
    )
    .get() as { total: number; count: number };

  const todayProfit = await computeProfitForRange(today, today);

  const pendingPayments = await db
    .prepare(
      `SELECT COALESCE(SUM(balance_due), 0) as total, COUNT(*) as invoice_count
       FROM sales WHERE status = 'completed' AND balance_due > 0`
    )
    .get() as { total: number; invoice_count: number };

  const recentTransactions = await db
    .prepare(
      `SELECT 'sale' as tx_type, id, invoice_number as ref_number, customer_name as party_name,
              grand_total as amount, payment_status, status, sale_date as tx_date
       FROM sales
       UNION ALL
       SELECT 'purchase' as tx_type, p.id, p.purchase_number as ref_number, s.name as party_name,
              p.total_amount as amount, p.payment_status, p.status, p.purchase_date as tx_date
       FROM purchases p
       JOIN suppliers s ON s.id = p.supplier_id
       ORDER BY tx_date DESC
       LIMIT 12`
    )
    .all();

  const lowStockList = await db
    .prepare(
      `SELECT p.id, p.product_code, p.name, p.available_qty, p.min_stock_alert, u.symbol as unit_symbol
       FROM products p
       JOIN units u ON u.id = p.unit_id
       WHERE p.is_active = 1 AND p.available_qty <= p.min_stock_alert
       ORDER BY p.available_qty ASC
       LIMIT 8`
    )
    .all();

  // Charts: Daily (last 14 days), Weekly (last 8 weeks), Monthly (last 12 months)
  const dailyChart = await db
    .prepare(
      `SELECT date(sale_date) as label,
              COALESCE(SUM(grand_total), 0) as sales,
              COUNT(*) as invoices
       FROM sales
       WHERE status = 'completed' AND date(sale_date) >= date('now', 'localtime', '-13 days')
       GROUP BY date(sale_date)
       ORDER BY label ASC`
    )
    .all();

  const weeklyChart = await db
    .prepare(
      `SELECT strftime('%Y-W%W', sale_date) as label,
              COALESCE(SUM(grand_total), 0) as sales,
              COUNT(*) as invoices
       FROM sales
       WHERE status = 'completed' AND date(sale_date) >= date('now', 'localtime', '-56 days')
       GROUP BY strftime('%Y-W%W', sale_date)
       ORDER BY label ASC`
    )
    .all();

  const monthlyChart = await db
    .prepare(
      `SELECT strftime('%Y-%m', sale_date) as label,
              COALESCE(SUM(grand_total), 0) as sales,
              COUNT(*) as invoices
       FROM sales
       WHERE status = 'completed' AND date(sale_date) >= date('now', 'localtime', '-11 months')
       GROUP BY strftime('%Y-%m', sale_date)
       ORDER BY label ASC`
    )
    .all();

  res.json({
    total_products: inventoryStats.total_products || 0,
    total_stock_qty: roundQty(inventoryStats.total_stock_qty || 0),
    total_stock_value: roundMoney(inventoryStats.total_stock_value || 0),
    low_stock_count: inventoryStats.low_stock_count || 0,
    out_of_stock_count: inventoryStats.out_of_stock_count || 0,
    today_sales: roundMoney(todaySales.total || 0),
    today_sales_count: todaySales.count || 0,
    today_purchase: roundMoney(todayPurchases.total || 0),
    today_purchase_count: todayPurchases.count || 0,
    today_profit: todayProfit.gross_profit,
    pending_customer_payments: roundMoney(pendingPayments.total || 0),
    pending_invoice_count: pendingPayments.invoice_count || 0,
    recent_transactions: recentTransactions,
    low_stock_list: lowStockList,
    charts: {
      daily: dailyChart,
      weekly: weeklyChart,
      monthly: monthlyChart,
    },
  });
});

router.get('/summary', async (req, res) => {
  const { from = '', to = '' } = req.query;
  const db = getDb();

  const fromStr = String(from).trim() || undefined;
  const toStr = String(to).trim() || undefined;

  const saleConds = ["status = 'completed'"];
  const saleParams: string[] = [];
  if (fromStr) {
    saleConds.push('date(sale_date) >= date(?)');
    saleParams.push(fromStr);
  }
  if (toStr) {
    saleConds.push('date(sale_date) <= date(?)');
    saleParams.push(toStr);
  }
  const saleWhere = `WHERE ${saleConds.join(' AND ')}`;

  const purConds = ["status = 'completed'"];
  const purParams: string[] = [];
  if (fromStr) {
    purConds.push('date(purchase_date) >= date(?)');
    purParams.push(fromStr);
  }
  if (toStr) {
    purConds.push('date(purchase_date) <= date(?)');
    purParams.push(toStr);
  }
  const purWhere = `WHERE ${purConds.join(' AND ')}`;

  const expConds: string[] = [];
  const expParams: string[] = [];
  if (fromStr) {
    expConds.push('date(expense_date) >= date(?)');
    expParams.push(fromStr);
  }
  if (toStr) {
    expConds.push('date(expense_date) <= date(?)');
    expParams.push(toStr);
  }
  const expWhere = expConds.length ? `WHERE ${expConds.join(' AND ')}` : '';

  const dailySales = await db
    .prepare(
      `SELECT date(sale_date) as period, COUNT(*) as invoice_count,
              COALESCE(SUM(subtotal), 0) as subtotal,
              COALESCE(SUM(discount_amount), 0) as discounts,
              COALESCE(SUM(gst_amount), 0) as gst,
              COALESCE(SUM(grand_total), 0) as total_sales,
              COALESCE(SUM(paid_amount), 0) as collected,
              COALESCE(SUM(balance_due), 0) as outstanding
       FROM sales ${saleWhere}
       GROUP BY date(sale_date)
       ORDER BY period DESC`
    )
    .all(...saleParams);

  const weeklySales = await db
    .prepare(
      `SELECT strftime('%Y-W%W', sale_date) as period,
              MIN(date(sale_date)) as week_start,
              MAX(date(sale_date)) as week_end,
              COUNT(*) as invoice_count,
              COALESCE(SUM(grand_total), 0) as total_sales,
              COALESCE(SUM(paid_amount), 0) as collected,
              COALESCE(SUM(balance_due), 0) as outstanding
       FROM sales ${saleWhere}
       GROUP BY strftime('%Y-W%W', sale_date)
       ORDER BY period DESC`
    )
    .all(...saleParams);

  const monthlySales = await db
    .prepare(
      `SELECT strftime('%Y-%m', sale_date) as period, COUNT(*) as invoice_count,
              COALESCE(SUM(subtotal), 0) as subtotal,
              COALESCE(SUM(discount_amount), 0) as discounts,
              COALESCE(SUM(gst_amount), 0) as gst,
              COALESCE(SUM(grand_total), 0) as total_sales,
              COALESCE(SUM(paid_amount), 0) as collected,
              COALESCE(SUM(balance_due), 0) as outstanding
       FROM sales ${saleWhere}
       GROUP BY strftime('%Y-%m', sale_date)
       ORDER BY period DESC`
    )
    .all(...saleParams);

  const yearlySales = await db
    .prepare(
      `SELECT strftime('%Y', sale_date) as period, COUNT(*) as invoice_count,
              COALESCE(SUM(grand_total), 0) as total_sales,
              COALESCE(SUM(paid_amount), 0) as collected,
              COALESCE(SUM(balance_due), 0) as outstanding
       FROM sales ${saleWhere}
       GROUP BY strftime('%Y', sale_date)
       ORDER BY period DESC`
    )
    .all(...saleParams);

  const productWiseSales = await db
    .prepare(
      `SELECT si.product_id, si.product_name, si.product_code, si.unit_symbol,
              SUM(si.quantity) as total_qty,
              COALESCE(SUM(si.quantity * si.selling_price), 0) as gross_amount,
              COALESCE(SUM(si.gst_amount), 0) as gst_amount,
              COALESCE(SUM(si.line_total), 0) as total_amount,
              COALESCE(SUM(si.quantity * (si.selling_price - si.purchase_price_snapshot)), 0) as est_profit
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       ${saleWhere.replace(/sale_date/g, 's.sale_date').replace(/status/g, 's.status')}
       GROUP BY si.product_id, si.product_name, si.product_code, si.unit_symbol
       ORDER BY total_amount DESC`
    )
    .all(...saleParams);

  const categoryWiseSales = await db
    .prepare(
      `SELECT COALESCE(c.name, 'Uncategorized') as category_name,
              COUNT(DISTINCT si.sale_id) as invoice_count,
              COALESCE(SUM(si.quantity), 0) as total_qty,
              COALESCE(SUM(si.line_total), 0) as total_amount
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id
       JOIN products p ON p.id = si.product_id
       LEFT JOIN categories c ON c.id = p.category_id
       ${saleWhere.replace(/sale_date/g, 's.sale_date').replace(/status/g, 's.status')}
       GROUP BY COALESCE(c.name, 'Uncategorized')
       ORDER BY total_amount DESC`
    )
    .all(...saleParams);

  const purchases = await db
    .prepare(
      `SELECT p.*, s.name as supplier_name
       FROM purchases p
       JOIN suppliers s ON s.id = p.supplier_id
       ${purWhere.replace(/purchase_date/g, 'p.purchase_date').replace(/status/g, 'p.status')}
       ORDER BY p.purchase_date DESC`
    )
    .all(...purParams);

  const stockReport = await db
    .prepare(
      `SELECT p.id, p.product_code, p.name, COALESCE(c.name, 'Uncategorized') as category_name,
              u.symbol as unit_symbol, p.available_qty, p.min_stock_alert,
              p.purchase_price, p.selling_price,
              ROUND(MAX(p.available_qty, 0) * p.purchase_price, 2) as stock_cost_value,
              ROUND(MAX(p.available_qty, 0) * p.selling_price, 2) as stock_retail_value
       FROM products p
       JOIN units u ON u.id = p.unit_id
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.is_active = 1
       ORDER BY p.name ASC`
    )
    .all();

  const lowStockReport = await db
    .prepare(
      `SELECT p.id, p.product_code, p.name, COALESCE(c.name, 'Uncategorized') as category_name,
              u.symbol as unit_symbol, p.available_qty, p.min_stock_alert, p.purchase_price
       FROM products p
       JOIN units u ON u.id = p.unit_id
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.is_active = 1 AND p.available_qty <= p.min_stock_alert
       ORDER BY p.available_qty ASC`
    )
    .all();

  const customerOutstanding = await db
    .prepare(
      `SELECT c.id, c.name, c.phone, c.address,
              COALESCE(SUM(s.grand_total), 0) as total_billed,
              COALESCE(SUM(s.paid_amount), 0) as total_paid,
              COALESCE(SUM(s.balance_due), 0) as outstanding_balance,
              COUNT(s.id) as unpaid_invoices
       FROM customers c
       JOIN sales s ON s.customer_id = c.id AND s.status = 'completed' AND s.balance_due > 0
       GROUP BY c.id
       ORDER BY outstanding_balance DESC`
    )
    .all();

  const paymentConds: string[] = [];
  const paymentParams: string[] = [];
  if (fromStr) {
    paymentConds.push('date(pm.payment_date) >= date(?)');
    paymentParams.push(fromStr);
  }
  if (toStr) {
    paymentConds.push('date(pm.payment_date) <= date(?)');
    paymentParams.push(toStr);
  }
  const paymentWhere = paymentConds.length ? `WHERE ${paymentConds.join(' AND ')}` : '';

  const paymentsReport = await db
    .prepare(
      `SELECT pm.*,
              CASE
                WHEN pm.party_type = 'customer' AND pm.party_id > 0 THEN (SELECT name FROM customers WHERE id = pm.party_id)
                WHEN pm.party_type = 'supplier' AND pm.party_id > 0 THEN (SELECT name FROM suppliers WHERE id = pm.party_id)
                ELSE 'Walk-in Customer'
              END as party_name
       FROM payments pm
       ${paymentWhere}
       ORDER BY pm.id DESC
       LIMIT 500`
    )
    .all(...paymentParams);

  const expensesTotal = (
    await db.prepare(`SELECT COALESCE(SUM(amount), 0) as total FROM expenses ${expWhere}`).get(...expParams) as {
      total: number;
    }
  ).total;

  const profitSummary = await computeProfitForRange(fromStr, toStr);

  res.json({
    profit: {
      ...profitSummary,
      expenses: roundMoney(expensesTotal || 0),
      net_profit: roundMoney(profitSummary.gross_profit - (expensesTotal || 0)),
    },
    dailySales,
    weeklySales,
    monthlySales,
    yearlySales,
    productWiseSales,
    categoryWiseSales,
    purchases,
    stockReport,
    lowStockReport,
    customerOutstanding,
    paymentsReport,
  });
});

// Expenses
router.get('/expenses', async (_req, res) => {
  const db = getDb();
  res.json(await db.prepare('SELECT * FROM expenses ORDER BY expense_date DESC, id DESC LIMIT 200').all());
});

router.post('/expenses', async (req: AuthRequest, res) => {
  const { title, category = 'General', amount, expense_date, payment_method = 'Cash', notes = '' } = req.body ?? {};
  if (!title || !String(title).trim()) {
    res.status(400).json({ error: 'Expense title is required' });
    return;
  }
  try {
    const amt = roundMoney(toPositiveNumber(amount, 'Expense amount'));
    const db = getDb();
    const resIns = await db
      .prepare(
        'INSERT INTO expenses (title, category, amount, expense_date, payment_method, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        String(title).trim(),
        String(category).trim(),
        amt,
        expense_date || new Date().toISOString().slice(0, 10),
        String(payment_method),
        String(notes).trim(),
        req.user!.id
      );
    res.status(201).json(await db.prepare('SELECT * FROM expenses WHERE id = ?').get(resIns.lastInsertRowid));
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid expense' });
  }
});

export default router;

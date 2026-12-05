import { Router } from 'express';
import { getDb, withTransaction } from '../db';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { roundMoney, roundQty, validateUnitQuantity } from '../utils/math';

const router = Router();
router.use(requireAuth);

router.get('/summary', async (_req, res) => {
  const db = getDb();
  const stats = await db
    .prepare(
      `SELECT
         COUNT(*) as total_products,
         COALESCE(SUM(CASE WHEN available_qty > 0 THEN available_qty ELSE 0 END), 0) as total_stock_qty,
         COALESCE(SUM(CASE WHEN available_qty > 0 THEN available_qty * purchase_price ELSE 0 END), 0) as total_stock_cost_value,
         COALESCE(SUM(CASE WHEN available_qty > 0 THEN available_qty * selling_price ELSE 0 END), 0) as total_stock_retail_value,
         SUM(CASE WHEN available_qty <= 0 THEN 1 ELSE 0 END) as out_of_stock_count,
         SUM(CASE WHEN available_qty > 0 AND available_qty <= min_stock_alert THEN 1 ELSE 0 END) as low_stock_count
       FROM products
       WHERE is_active = 1`
    )
    .get() as Record<string, number>;

  const lowStockProducts = await db
    .prepare(
      `SELECT p.id, p.product_code, p.name, p.available_qty, p.min_stock_alert, p.purchase_price, p.selling_price,
              u.symbol as unit_symbol, c.name as category_name
       FROM products p
       JOIN units u ON u.id = p.unit_id
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE p.is_active = 1 AND p.available_qty <= p.min_stock_alert
       ORDER BY p.available_qty ASC, p.name ASC`
    )
    .all();

  res.json({
    ...stats,
    total_stock_qty: roundQty(stats.total_stock_qty || 0),
    total_stock_cost_value: roundMoney(stats.total_stock_cost_value || 0),
    total_stock_retail_value: roundMoney(stats.total_stock_retail_value || 0),
    alerts: lowStockProducts,
  });
});

router.get('/movements', async (req, res) => {
  const { productId, movementType, from, to, limit = '200' } = req.query;
  const db = getDb();

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (productId) {
    conditions.push('sm.product_id = ?');
    params.push(Number(productId));
  }
  if (movementType) {
    conditions.push('sm.movement_type = ?');
    params.push(String(movementType));
  }
  if (from) {
    conditions.push("date(sm.created_at) >= date(?)");
    params.push(String(from));
  }
  if (to) {
    conditions.push("date(sm.created_at) <= date(?)");
    params.push(String(to));
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const maxRows = Math.min(Math.max(Number(limit) || 200, 1), 1000);

  const rows = await db
    .prepare(
      `SELECT sm.*, p.name as product_name, p.product_code, u.symbol as unit_symbol, usr.full_name as user_name
       FROM stock_movements sm
       JOIN products p ON p.id = sm.product_id
       JOIN units u ON u.id = p.unit_id
       LEFT JOIN users usr ON usr.id = sm.created_by
       ${whereSql}
       ORDER BY sm.id DESC
       LIMIT ?`
    )
    .all(...params, maxRows);

  res.json(rows);
});

router.post('/adjust', async (req: AuthRequest, res) => {
  const { product_id, quantity_change, notes } = req.body ?? {};
  const productId = Number(product_id);
  const qtyChangeInput = Number(quantity_change);
  const qtyChange = roundQty(qtyChangeInput);

  if (!Number.isInteger(productId) || productId <= 0) {
    res.status(400).json({ error: 'Valid product is required' });
    return;
  }
  if (!Number.isFinite(qtyChangeInput) || qtyChange === 0) {
    res.status(400).json({ error: 'Quantity adjustment cannot be zero' });
    return;
  }

  const db = getDb();
  try {
    const result = await withTransaction(db, async () => {
      const settings = await db.prepare('SELECT allow_negative_stock FROM settings WHERE id = 1').get() as {
        allow_negative_stock: number;
      };
      const product = await db
        .prepare(
          `SELECT p.id, p.name, p.available_qty, u.name as unit_name, u.allow_decimal
           FROM products p
           JOIN units u ON u.id = p.unit_id
           WHERE p.id = ? AND p.is_active = 1`
        )
        .get(productId) as
        | { id: number; name: string; available_qty: number; unit_name: string; allow_decimal: number }
        | undefined;

      if (!product) {
        throw new Error('PRODUCT_NOT_FOUND');
      }
      validateUnitQuantity(qtyChangeInput, product.allow_decimal, product.unit_name, 'Quantity change');

      const stockBefore = roundQty(product.available_qty);
      const stockAfter = roundQty(stockBefore + qtyChange);
      validateUnitQuantity(stockAfter, product.allow_decimal, product.unit_name, 'Available stock');

      if (stockAfter < 0 && !settings.allow_negative_stock) {
        throw new Error(`NEGATIVE_STOCK:${product.name} has only ${stockBefore} available`);
      }

      await db.prepare("UPDATE products SET available_qty = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(
        stockAfter,
        productId
      );

      await db.prepare(
        `INSERT INTO stock_movements (
          product_id, movement_type, reference_type, reference_id, reference_number,
          quantity_change, stock_before, stock_after, notes, created_by
        ) VALUES (?, 'adjustment', 'manual', ?, 'ADJ', ?, ?, ?, ?, ?)`
      ).run(
        productId,
        productId,
        qtyChange,
        stockBefore,
        stockAfter,
        String(notes ?? 'Manual stock adjustment').trim(),
        req.user!.id
      );

      return { product_id: productId, stock_before: stockBefore, stock_after: stockAfter };
    });

    res.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Adjustment failed';
    if (msg === 'PRODUCT_NOT_FOUND') {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    if (msg.startsWith('NEGATIVE_STOCK:')) {
      res.status(400).json({ error: msg.replace('NEGATIVE_STOCK:', '') });
      return;
    }
    if (msg.includes('must be a whole number')) {
      res.status(400).json({ error: msg });
      return;
    }
    throw err;
  }
});

export default router;

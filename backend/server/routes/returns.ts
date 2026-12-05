import { Router } from 'express';
import { getDb, withTransaction } from '../db';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { roundMoney, roundQty, toPositiveNumber, validateUnitQuantity } from '../utils/math';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const { type = '', from = '', to = '' } = req.query;
  const db = getDb();
  const conditions: string[] = [];
  const params: string[] = [];

  if (type) {
    conditions.push('r.return_type = ?');
    params.push(String(type));
  }
  if (from) {
    conditions.push('date(r.return_date) >= date(?)');
    params.push(String(from));
  }
  if (to) {
    conditions.push('date(r.return_date) <= date(?)');
    params.push(String(to));
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = await db
    .prepare(
      `SELECT r.*,
              s.invoice_number,
              p.purchase_number,
              CASE
                WHEN r.party_type = 'customer' THEN (SELECT name FROM customers WHERE id = r.party_id)
                WHEN r.party_type = 'supplier' THEN (SELECT name FROM suppliers WHERE id = r.party_id)
                ELSE 'Walk-in Customer'
              END as party_name,
              (SELECT COUNT(*) FROM return_items ri WHERE ri.return_id = r.id) as item_count
       FROM returns r
       LEFT JOIN sales s ON s.id = r.sale_id
       LEFT JOIN purchases p ON p.id = r.purchase_id
       ${whereSql}
       ORDER BY r.id DESC`
    )
    .all(...params);

  res.json(rows);
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const ret = await db.prepare('SELECT * FROM returns WHERE id = ?').get(id);
  if (!ret) {
    res.status(404).json({ error: 'Return record not found' });
    return;
  }
  const items = await db.prepare('SELECT * FROM return_items WHERE return_id = ?').all(id);
  res.json({ ...ret, items });
});

router.post('/sale', async (req: AuthRequest, res) => {
  const { sale_id, items, reason = '', refund_method = 'Cash', refund_status = 'refunded' } = req.body ?? {};
  const saleId = Number(sale_id);
  const rawItems = Array.isArray(items) ? items : [];

  if (!Number.isInteger(saleId) || saleId <= 0 || rawItems.length === 0) {
    res.status(400).json({ error: 'Sale invoice and at least one return item are required' });
    return;
  }

  const db = getDb();
  try {
    const created = await withTransaction(db, async () => {
      const sale = await db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId) as
        | {
            id: number;
            invoice_number: string;
            customer_id: number | null;
            subtotal: number;
            discount_amount: number;
            gst_enabled: number;
            grand_total: number;
            paid_amount: number;
            balance_due: number;
            status: string;
          }
        | undefined;
      if (!sale) throw new Error('Sale invoice not found');
      if (sale.status === 'cancelled') throw new Error('Cannot process return on a cancelled invoice');

      const saleItems = await db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(saleId) as Array<{
        product_id: number;
        product_name: string;
        unit_symbol: string;
        quantity: number;
        selling_price: number;
        gst_percent: number;
      }>;

      const prevReturnedRows = await db
        .prepare(
          `SELECT ri.product_id, SUM(ri.quantity) as returned_qty
           FROM return_items ri
           JOIN returns r ON r.id = ri.return_id
           WHERE r.sale_id = ? AND r.return_type = 'sale_return'
           GROUP BY ri.product_id`
        )
        .all(saleId) as Array<{ product_id: number; returned_qty: number }>;

      const returnedMap = new Map<number, number>();
      for (const row of prevReturnedRows) {
        returnedMap.set(row.product_id, roundQty(row.returned_qty));
      }

      const soldMap = new Map<number, { product_name: string; unit_symbol: string; qty: number; price: number; gstPct: number }>();
      for (const si of saleItems) {
        const prev = soldMap.get(si.product_id);
        if (prev) {
          prev.qty = roundQty(prev.qty + si.quantity);
        } else {
          soldMap.set(si.product_id, {
            product_name: si.product_name,
            unit_symbol: si.unit_symbol,
            qty: roundQty(si.quantity),
            price: roundMoney(si.selling_price),
            gstPct: roundMoney(si.gst_percent),
          });
        }
      }

      const discountRatio = sale.subtotal > 0 ? Math.max(0, sale.subtotal - sale.discount_amount) / sale.subtotal : 1;

      let totalReturnAmount = 0;
      const prepared: Array<{
        product_id: number;
        product_name: string;
        unit_symbol: string;
        quantity: number;
        unit_price: number;
        gst_amount: number;
        line_total: number;
      }> = [];

      for (const item of rawItems) {
        const productId = Number(item.product_id);
        const quantityInput = toPositiveNumber(item.quantity, 'Return quantity');
        const sold = soldMap.get(productId);
        if (!sold) throw new Error(`Product ID ${productId} is not in invoice ${sale.invoice_number}`);
        const unit = await db
          .prepare(
            `SELECT u.name, u.allow_decimal, p.available_qty
             FROM products p
             JOIN units u ON u.id = p.unit_id
             WHERE p.id = ?`
          )
          .get(productId) as { name: string; allow_decimal: number; available_qty: number } | undefined;
        if (!unit) throw new Error(`Product ID ${productId} no longer exists`);
        validateUnitQuantity(quantityInput, unit.allow_decimal, unit.name, 'Return quantity');
        const qty = roundQty(quantityInput);
        validateUnitQuantity(roundQty(unit.available_qty + qty), unit.allow_decimal, unit.name, 'Available stock');

        const alreadyRet = returnedMap.get(productId) ?? 0;
        const maxReturnable = roundQty(sold.qty - alreadyRet);
        if (qty > maxReturnable) {
          throw new Error(
            `Cannot return ${qty} ${sold.unit_symbol} of ${sold.product_name}; only ${maxReturnable} ${sold.unit_symbol} remaining returnable`
          );
        }
        returnedMap.set(productId, roundQty(alreadyRet + qty));

        const netUnitPrice = roundMoney(sold.price * discountRatio);
        const baseAmt = roundMoney(qty * netUnitPrice);
        const gstAmt = sale.gst_enabled ? roundMoney((baseAmt * sold.gstPct) / 100) : 0;
        const lineTotal = roundMoney(baseAmt + gstAmt);

        totalReturnAmount = roundMoney(totalReturnAmount + lineTotal);
        prepared.push({
          product_id: productId,
          product_name: sold.product_name,
          unit_symbol: sold.unit_symbol,
          quantity: qty,
          unit_price: netUnitPrice,
          gst_amount: gstAmt,
          line_total: lineTotal,
        });
      }

      // If invoice still has balance due, adjust balance first, then refund remaining
      const adjustBalance = roundMoney(Math.min(sale.balance_due, totalReturnAmount));
      const cashRefund = roundMoney(Math.max(0, totalReturnAmount - adjustBalance));
      const newBalanceDue = roundMoney(Math.max(0, sale.balance_due - adjustBalance));
      const newPaymentStatus =
        newBalanceDue <= 0 ? 'paid' : sale.paid_amount > 0 ? 'partial' : 'unpaid';

      await db.prepare('UPDATE sales SET balance_due = ?, payment_status = ? WHERE id = ?').run(
        newBalanceDue,
        newPaymentStatus,
        saleId
      );

      const retNumber = `SR-${sale.invoice_number}-${Date.now().toString().slice(-4)}`;
      const safeRefundStatus = cashRefund > 0 ? (refund_status === 'pending' ? 'pending' : 'refunded') : 'adjusted';

      const retRes = await db
        .prepare(
          `INSERT INTO returns (
            return_number, return_type, sale_id, party_type, party_id,
            total_amount, refund_amount, refund_method, refund_status, reason, created_by
          ) VALUES (?, 'sale_return', ?, 'customer', ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          retNumber,
          saleId,
          sale.customer_id,
          totalReturnAmount,
          cashRefund,
          String(refund_method),
          safeRefundStatus,
          String(reason).trim(),
          req.user!.id
        );
      const returnId = Number(retRes.lastInsertRowid);

      for (const item of prepared) {
        await db.prepare(
          `INSERT INTO return_items (
            return_id, product_id, product_name, unit_symbol, quantity, unit_price, gst_amount, line_total
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          returnId,
          item.product_id,
          item.product_name,
          item.unit_symbol,
          item.quantity,
          item.unit_price,
          item.gst_amount,
          item.line_total
        );

        const prod = await db.prepare('SELECT available_qty FROM products WHERE id = ?').get(item.product_id) as {
          available_qty: number;
        };
        const before = roundQty(prod.available_qty);
        const after = roundQty(before + item.quantity);

        await db.prepare("UPDATE products SET available_qty = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(
          after,
          item.product_id
        );
        await db.prepare(
          `INSERT INTO stock_movements (
            product_id, movement_type, reference_type, reference_id, reference_number,
            quantity_change, stock_before, stock_after, notes, created_by
          ) VALUES (?, 'sale_return', 'return', ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          item.product_id,
          returnId,
          retNumber,
          item.quantity,
          before,
          after,
          `Customer return against ${sale.invoice_number}`,
          req.user!.id
        );
      }

      if (cashRefund > 0 && safeRefundStatus === 'refunded') {
        await db.prepare(
          `INSERT INTO payments (
            party_type, party_id, reference_type, reference_id,
            amount, payment_method, direction, notes, created_by
          ) VALUES ('customer', ?, 'refund', ?, ?, ?, 'out', ?, ?)`
        ).run(
          sale.customer_id ?? 0,
          returnId,
          cashRefund,
          String(refund_method),
          `Refund for sales return ${retNumber} (${sale.invoice_number})`,
          req.user!.id
        );
      }

      return await db.prepare('SELECT * FROM returns WHERE id = ?').get(returnId);
    });

    res.status(201).json(created);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Sales return failed' });
  }
});

router.post('/purchase', async (req: AuthRequest, res) => {
  const { purchase_id, items, reason = '', refund_method = 'Cash' } = req.body ?? {};
  const purchaseId = Number(purchase_id);
  const rawItems = Array.isArray(items) ? items : [];

  if (!Number.isInteger(purchaseId) || purchaseId <= 0 || rawItems.length === 0) {
    res.status(400).json({ error: 'Purchase record and at least one return item are required' });
    return;
  }

  const db = getDb();
  try {
    const created = await withTransaction(db, async () => {
      const settings = await db.prepare('SELECT allow_negative_stock FROM settings WHERE id = 1').get() as {
        allow_negative_stock: number;
      };
      const purchase = await db.prepare('SELECT * FROM purchases WHERE id = ?').get(purchaseId) as
        | {
            id: number;
            purchase_number: string;
            supplier_id: number;
            paid_amount: number;
            balance_due: number;
            status: string;
          }
        | undefined;
      if (!purchase) throw new Error('Purchase record not found');
      if (purchase.status === 'cancelled') throw new Error('Purchase is cancelled');

      const purItems = await db.prepare('SELECT * FROM purchase_items WHERE purchase_id = ?').all(purchaseId) as Array<{
        product_id: number;
        product_name: string;
        unit_symbol: string;
        quantity: number;
        purchase_price: number;
        gst_percent: number;
      }>;

      const prevRetRows = await db
        .prepare(
          `SELECT ri.product_id, SUM(ri.quantity) as returned_qty
           FROM return_items ri
           JOIN returns r ON r.id = ri.return_id
           WHERE r.purchase_id = ? AND r.return_type = 'purchase_return'
           GROUP BY ri.product_id`
        )
        .all(purchaseId) as Array<{ product_id: number; returned_qty: number }>;

      const returnedMap = new Map<number, number>();
      for (const r of prevRetRows) returnedMap.set(r.product_id, roundQty(r.returned_qty));

      const boughtMap = new Map<number, { product_name: string; unit_symbol: string; qty: number; price: number; gstPct: number }>();
      for (const pi of purItems) {
        const prev = boughtMap.get(pi.product_id);
        if (prev) {
          prev.qty = roundQty(prev.qty + pi.quantity);
        } else {
          boughtMap.set(pi.product_id, {
            product_name: pi.product_name,
            unit_symbol: pi.unit_symbol,
            qty: roundQty(pi.quantity),
            price: roundMoney(pi.purchase_price),
            gstPct: roundMoney(pi.gst_percent),
          });
        }
      }

      let totalReturnAmount = 0;
      const prepared: Array<{
        product_id: number;
        product_name: string;
        unit_symbol: string;
        quantity: number;
        unit_price: number;
        gst_amount: number;
        line_total: number;
      }> = [];

      for (const item of rawItems) {
        const productId = Number(item.product_id);
        const quantityInput = toPositiveNumber(item.quantity, 'Return quantity');
        const bought = boughtMap.get(productId);
        if (!bought) throw new Error(`Product ID ${productId} is not in purchase ${purchase.purchase_number}`);
        const unit = await db
          .prepare(
            `SELECT u.name, u.allow_decimal, p.available_qty
             FROM products p
             JOIN units u ON u.id = p.unit_id
             WHERE p.id = ?`
          )
          .get(productId) as { name: string; allow_decimal: number; available_qty: number } | undefined;
        if (!unit) throw new Error(`Product ID ${productId} no longer exists`);
        validateUnitQuantity(quantityInput, unit.allow_decimal, unit.name, 'Return quantity');
        const qty = roundQty(quantityInput);
        validateUnitQuantity(roundQty(unit.available_qty - qty), unit.allow_decimal, unit.name, 'Available stock');

        const alreadyRet = returnedMap.get(productId) ?? 0;
        const maxRet = roundQty(bought.qty - alreadyRet);
        if (qty > maxRet) {
          throw new Error(
            `Cannot return ${qty} ${bought.unit_symbol} of ${bought.product_name}; max returnable is ${maxRet}`
          );
        }
        returnedMap.set(productId, roundQty(alreadyRet + qty));

        const prod = await db.prepare('SELECT available_qty FROM products WHERE id = ?').get(productId) as {
          available_qty: number;
        };
        if (!settings.allow_negative_stock && roundQty(prod.available_qty - qty) < 0) {
          throw new Error(
            `Insufficient current stock of ${bought.product_name} (${prod.available_qty} ${bought.unit_symbol}) to return ${qty} ${bought.unit_symbol}`
          );
        }

        const baseAmt = roundMoney(qty * bought.price);
        const gstAmt = roundMoney((baseAmt * bought.gstPct) / 100);
        const lineTotal = roundMoney(baseAmt + gstAmt);
        totalReturnAmount = roundMoney(totalReturnAmount + lineTotal);

        prepared.push({
          product_id: productId,
          product_name: bought.product_name,
          unit_symbol: bought.unit_symbol,
          quantity: qty,
          unit_price: bought.price,
          gst_amount: gstAmt,
          line_total: lineTotal,
        });
      }

      const adjustPayable = roundMoney(Math.min(purchase.balance_due, totalReturnAmount));
      const cashRecovery = roundMoney(Math.max(0, totalReturnAmount - adjustPayable));
      const newBalanceDue = roundMoney(Math.max(0, purchase.balance_due - adjustPayable));
      const newStatus = newBalanceDue <= 0 ? 'paid' : purchase.paid_amount > 0 ? 'partial' : 'unpaid';

      await db.prepare('UPDATE purchases SET balance_due = ?, payment_status = ? WHERE id = ?').run(
        newBalanceDue,
        newStatus,
        purchaseId
      );

      const retNumber = `PR-${purchase.purchase_number}-${Date.now().toString().slice(-4)}`;
      const retRes = await db
        .prepare(
          `INSERT INTO returns (
            return_number, return_type, purchase_id, party_type, party_id,
            total_amount, refund_amount, refund_method, refund_status, reason, created_by
          ) VALUES (?, 'purchase_return', ?, 'supplier', ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          retNumber,
          purchaseId,
          purchase.supplier_id,
          totalReturnAmount,
          cashRecovery,
          String(refund_method),
          cashRecovery > 0 ? 'refunded' : 'adjusted',
          String(reason).trim(),
          req.user!.id
        );
      const returnId = Number(retRes.lastInsertRowid);

      for (const item of prepared) {
        await db.prepare(
          `INSERT INTO return_items (
            return_id, product_id, product_name, unit_symbol, quantity, unit_price, gst_amount, line_total
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          returnId,
          item.product_id,
          item.product_name,
          item.unit_symbol,
          item.quantity,
          item.unit_price,
          item.gst_amount,
          item.line_total
        );

        const prod = await db.prepare('SELECT available_qty FROM products WHERE id = ?').get(item.product_id) as {
          available_qty: number;
        };
        const before = roundQty(prod.available_qty);
        const after = roundQty(before - item.quantity);

        await db.prepare("UPDATE products SET available_qty = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(
          after,
          item.product_id
        );
        await db.prepare(
          `INSERT INTO stock_movements (
            product_id, movement_type, reference_type, reference_id, reference_number,
            quantity_change, stock_before, stock_after, notes, created_by
          ) VALUES (?, 'purchase_return', 'return', ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          item.product_id,
          returnId,
          retNumber,
          -item.quantity,
          before,
          after,
          `Returned to supplier against ${purchase.purchase_number}`,
          req.user!.id
        );
      }

      if (cashRecovery > 0) {
        await db.prepare(
          `INSERT INTO payments (
            party_type, party_id, reference_type, reference_id,
            amount, payment_method, direction, notes, created_by
          ) VALUES ('supplier', ?, 'refund', ?, ?, ?, 'in', ?, ?)`
        ).run(
          purchase.supplier_id,
          returnId,
          cashRecovery,
          String(refund_method),
          `Supplier refund for purchase return ${retNumber}`,
          req.user!.id
        );
      }

      return await db.prepare('SELECT * FROM returns WHERE id = ?').get(returnId);
    });

    res.status(201).json(created);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Purchase return failed' });
  }
});

export default router;

import { Router } from 'express';
import { getDb, withTransaction } from '../db';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { roundMoney, roundQty, toNonNegativeNumber, toPositiveNumber, validateUnitQuantity } from '../utils/math';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const { supplierId, paymentStatus, from, to, search = '' } = req.query;
  const db = getDb();
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (supplierId) {
    conditions.push('p.supplier_id = ?');
    params.push(Number(supplierId));
  }
  if (paymentStatus) {
    conditions.push('p.payment_status = ?');
    params.push(String(paymentStatus));
  }
  if (from) {
    conditions.push('date(p.purchase_date) >= date(?)');
    params.push(String(from));
  }
  if (to) {
    conditions.push('date(p.purchase_date) <= date(?)');
    params.push(String(to));
  }
  const term = String(search).trim();
  if (term) {
    conditions.push('(p.purchase_number LIKE ? OR p.supplier_invoice_no LIKE ? OR s.name LIKE ?)');
    const like = `%${term}%`;
    params.push(like, like, like);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await db
    .prepare(
      `SELECT p.*, s.name as supplier_name, s.phone as supplier_phone,
              (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = p.id) as item_count
       FROM purchases p
       JOIN suppliers s ON s.id = p.supplier_id
       ${whereSql}
       ORDER BY p.id DESC`
    )
    .all(...params);

  res.json(rows);
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const purchase = await db
    .prepare(
      `SELECT p.*, s.name as supplier_name, s.phone as supplier_phone, s.address as supplier_address, s.gstin as supplier_gstin
       FROM purchases p
       JOIN suppliers s ON s.id = p.supplier_id
       WHERE p.id = ?`
    )
    .get(id);

  if (!purchase) {
    res.status(404).json({ error: 'Purchase not found' });
    return;
  }

  const items = await db
    .prepare(
      `SELECT pi.*, pr.product_code, u.allow_decimal as unit_allow_decimal
       FROM purchase_items pi
       LEFT JOIN products pr ON pr.id = pi.product_id
       LEFT JOIN units u ON u.id = pr.unit_id
       WHERE pi.purchase_id = ?`
    )
    .all(id);

  const payments = await db
    .prepare("SELECT * FROM payments WHERE reference_type = 'purchase' AND reference_id = ? ORDER BY id DESC")
    .all(id);

  const returns = await db
    .prepare("SELECT * FROM returns WHERE purchase_id = ? ORDER BY id DESC")
    .all(id);

  res.json({ ...purchase, items, payments, returns });
});

router.post('/', async (req: AuthRequest, res) => {
  const body = req.body ?? {};
  const supplierId = Number(body.supplier_id);
  if (!Number.isInteger(supplierId) || supplierId <= 0) {
    res.status(400).json({ error: 'Supplier is required' });
    return;
  }

  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    res.status(400).json({ error: 'Add at least one product to the purchase' });
    return;
  }

  const db = getDb();
  try {
    const created = await withTransaction(db, async () => {
      const supplier = await db.prepare('SELECT id, name FROM suppliers WHERE id = ?').get(supplierId) as
        | { id: number; name: string }
        | undefined;
      if (!supplier) {
        throw new Error('VALIDATION:Selected supplier not found');
      }

      const settings = await db
        .prepare('SELECT purchase_prefix, next_purchase_number FROM settings WHERE id = 1')
        .get() as { purchase_prefix: string; next_purchase_number: number };

      const purchaseNumber = `${settings.purchase_prefix}-${settings.next_purchase_number}`;

      let subtotal = 0;
      let totalGst = 0;

      const preparedItems: Array<{
        product_id: number;
        product_name: string;
        unit_name: string;
        unit_symbol: string;
        quantity: number;
        purchase_price: number;
        gst_percent: number;
        gst_amount: number;
        line_total: number;
        stock_before: number;
        unit_allow_decimal: number;
      }> = [];

      for (const item of rawItems) {
        const productId = Number(item.product_id);
        const quantityInput = toPositiveNumber(item.quantity, 'Quantity');
        const price = roundMoney(toNonNegativeNumber(item.purchase_price, 'Purchase price'));
        const gstPercent = roundMoney(toNonNegativeNumber(item.gst_percent ?? 0, 'GST percentage'));

        const product = await db
          .prepare(
            `SELECT p.id, p.name, p.available_qty, u.name as unit_name, u.symbol as unit_symbol,
                    u.allow_decimal as unit_allow_decimal
             FROM products p
             JOIN units u ON u.id = p.unit_id
             WHERE p.id = ? AND p.is_active = 1`
          )
          .get(productId) as
          | {
              id: number;
              name: string;
              available_qty: number;
              unit_name: string;
              unit_symbol: string;
              unit_allow_decimal: number;
            }
          | undefined;

        if (!product) {
          throw new Error(`VALIDATION:Product ID ${productId} not found`);
        }
        validateUnitQuantity(quantityInput, product.unit_allow_decimal, product.unit_name);
        const qty = roundQty(quantityInput);

        const lineSub = roundMoney(qty * price);
        const gstAmt = roundMoney((lineSub * gstPercent) / 100);
        const lineTotal = roundMoney(lineSub + gstAmt);

        subtotal = roundMoney(subtotal + lineSub);
        totalGst = roundMoney(totalGst + gstAmt);

        preparedItems.push({
          product_id: product.id,
          product_name: product.name,
          unit_name: product.unit_name,
          unit_symbol: product.unit_symbol,
          quantity: qty,
          purchase_price: price,
          gst_percent: gstPercent,
          gst_amount: gstAmt,
          line_total: lineTotal,
          stock_before: roundQty(product.available_qty),
          unit_allow_decimal: product.unit_allow_decimal,
        });
      }

      const discountAmount = roundMoney(
        Math.min(subtotal + totalGst, toNonNegativeNumber(body.discount_amount ?? 0, 'Discount'))
      );
      const totalAmount = roundMoney(Math.max(0, subtotal + totalGst - discountAmount));
      const requestedPaid =
        body.paid_amount !== undefined && body.paid_amount !== ''
          ? toNonNegativeNumber(body.paid_amount, 'Paid amount')
          : body.payment_status === 'unpaid'
            ? 0
            : totalAmount;
      const paidAmount = roundMoney(Math.min(totalAmount, requestedPaid));
      const balanceDue = roundMoney(totalAmount - paidAmount);
      const paymentStatus = balanceDue <= 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid';
      const paymentMethod = String(body.payment_method || (paidAmount === 0 ? 'Credit' : 'Cash'));
      const purchaseDate = body.purchase_date
        ? String(body.purchase_date)
        : new Date().toISOString().slice(0, 19).replace('T', ' ');

      const purResult = await db
        .prepare(
          `INSERT INTO purchases (
            purchase_number, supplier_id, supplier_invoice_no, purchase_date,
            subtotal, discount_amount, gst_amount, total_amount,
            paid_amount, balance_due, payment_status, payment_method, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          purchaseNumber,
          supplierId,
          String(body.supplier_invoice_no ?? '').trim(),
          purchaseDate,
          subtotal,
          discountAmount,
          totalGst,
          totalAmount,
          paidAmount,
          balanceDue,
          paymentStatus,
          paymentMethod,
          String(body.notes ?? '').trim(),
          req.user!.id
        );

      const purchaseId = Number(purResult.lastInsertRowid);

      const insertItem = db.prepare(
        `INSERT INTO purchase_items (
          purchase_id, product_id, product_name, unit_name, unit_symbol,
          quantity, purchase_price, gst_percent, gst_amount, line_total
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const updateStock = db.prepare(
        "UPDATE products SET available_qty = ?, purchase_price = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
      );
      const insertMovement = db.prepare(
        `INSERT INTO stock_movements (
          product_id, movement_type, reference_type, reference_id, reference_number,
          quantity_change, stock_before, stock_after, notes, created_by
        ) VALUES (?, 'purchase', 'purchase', ?, ?, ?, ?, ?, ?, ?)`
      );

      // Re-read live available_qty in case same product appears multiple times in one purchase
      const runningStock = new Map<number, number>();

      for (const item of preparedItems) {
        await insertItem.run(
          purchaseId,
          item.product_id,
          item.product_name,
          item.unit_name,
          item.unit_symbol,
          item.quantity,
          item.purchase_price,
          item.gst_percent,
          item.gst_amount,
          item.line_total
        );

        const before = runningStock.has(item.product_id) ? runningStock.get(item.product_id)! : item.stock_before;
        const after = roundQty(before + item.quantity);
        validateUnitQuantity(after, item.unit_allow_decimal, item.unit_name, 'Available stock');
        runningStock.set(item.product_id, after);

        await updateStock.run(after, item.purchase_price, item.product_id);
        await insertMovement.run(
          item.product_id,
          purchaseId,
          purchaseNumber,
          item.quantity,
          before,
          after,
          `Purchase from ${supplier.name}`,
          req.user!.id
        );
      }

      if (paidAmount > 0) {
        await db.prepare(
          `INSERT INTO payments (
            party_type, party_id, reference_type, reference_id, payment_date,
            amount, payment_method, direction, notes, created_by
          ) VALUES ('supplier', ?, 'purchase', ?, ?, ?, ?, 'out', ?, ?)`
        ).run(
          supplierId,
          purchaseId,
          purchaseDate,
          paidAmount,
          paymentMethod,
          `Payment for ${purchaseNumber}`,
          req.user!.id
        );
      }

      await db.prepare('UPDATE settings SET next_purchase_number = next_purchase_number + 1 WHERE id = 1').run();

      return await db.prepare('SELECT * FROM purchases WHERE id = ?').get(purchaseId);
    });

    res.status(201).json(created);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to save purchase';
    if (msg.startsWith('VALIDATION:')) {
      res.status(400).json({ error: msg.replace('VALIDATION:', '') });
      return;
    }
    res.status(400).json({ error: msg });
  }
});

router.post('/:id/payment', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const { amount, payment_method = 'Cash', notes = '' } = req.body ?? {};
  const db = getDb();

  try {
    const payAmt = roundMoney(toPositiveNumber(amount, 'Payment amount'));
    const updated = await withTransaction(db, async () => {
      const pur = await db.prepare('SELECT * FROM purchases WHERE id = ?').get(id) as
        | {
            id: number;
            purchase_number: string;
            supplier_id: number;
            total_amount: number;
            paid_amount: number;
            balance_due: number;
            status: string;
          }
        | undefined;
      if (!pur) throw new Error('NOT_FOUND');
      if (pur.status === 'cancelled') throw new Error('Cannot pay a cancelled purchase');
      if (payAmt > roundMoney(pur.balance_due + 0.01)) {
        throw new Error(`Payment amount exceeds balance due (₹${pur.balance_due})`);
      }

      const applied = roundMoney(Math.min(payAmt, pur.balance_due));
      const newPaid = roundMoney(pur.paid_amount + applied);
      const newBalance = roundMoney(Math.max(0, pur.total_amount - newPaid));
      const newStatus = newBalance <= 0 ? 'paid' : 'partial';

      await db.prepare('UPDATE purchases SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?').run(
        newPaid,
        newBalance,
        newStatus,
        id
      );

      await db.prepare(
        `INSERT INTO payments (
          party_type, party_id, reference_type, reference_id,
          amount, payment_method, direction, notes, created_by
        ) VALUES ('supplier', ?, 'purchase', ?, ?, ?, 'out', ?, ?)`
      ).run(
        pur.supplier_id,
        id,
        applied,
        String(payment_method),
        String(notes || `Balance payment for ${pur.purchase_number}`),
        req.user!.id
      );

      return await db.prepare('SELECT * FROM purchases WHERE id = ?').get(id);
    });

    res.json(updated);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Payment failed';
    if (msg === 'NOT_FOUND') {
      res.status(404).json({ error: 'Purchase not found' });
      return;
    }
    res.status(400).json({ error: msg });
  }
});

export default router;

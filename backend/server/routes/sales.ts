import { Router } from 'express';
import { getDb, withTransaction, type Database } from '../db';
import { AuthRequest, requireAuth, requireOwner } from '../middleware/auth';
import { roundMoney, roundQty, toNonNegativeNumber, toPositiveNumber, validateUnitQuantity } from '../utils/math';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  const { search = '', customerId, status, paymentStatus, from, to, limit = '200' } = req.query;
  const db = getDb();

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (customerId) {
    conditions.push('s.customer_id = ?');
    params.push(Number(customerId));
  }
  if (status) {
    conditions.push('s.status = ?');
    params.push(String(status));
  }
  if (paymentStatus) {
    conditions.push('s.payment_status = ?');
    params.push(String(paymentStatus));
  }
  if (from) {
    conditions.push('date(s.sale_date) >= date(?)');
    params.push(String(from));
  }
  if (to) {
    conditions.push('date(s.sale_date) <= date(?)');
    params.push(String(to));
  }
  const term = String(search).trim();
  if (term) {
    conditions.push('(s.invoice_number LIKE ? OR s.customer_name LIKE ? OR s.customer_phone LIKE ?)');
    const like = `%${term}%`;
    params.push(like, like, like);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const maxRows = Math.min(Math.max(Number(limit) || 200, 1), 1000);

  const rows = await db
    .prepare(
      `SELECT s.*,
              CAST((SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) AS INTEGER) as item_count,
              CAST((SELECT COUNT(*) FROM returns r WHERE r.sale_id = s.id) AS INTEGER) as return_count
       FROM sales s
       ${whereSql}
       ORDER BY s.id DESC
       LIMIT ?`
    )
    .all(...params, maxRows);

  res.json(rows);
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const sale = await db
    .prepare(
      `SELECT s.*, c.address as customer_address, c.whatsapp_number as customer_whatsapp, c.gstin as customer_gstin
       FROM sales s
       LEFT JOIN customers c ON c.id = s.customer_id
       WHERE s.id = ?`
    )
    .get(id);

  if (!sale) {
    res.status(404).json({ error: 'Invoice not found' });
    return;
  }

  const items = await db
    .prepare(
      `SELECT si.*, u.allow_decimal as unit_allow_decimal
       FROM sale_items si
       LEFT JOIN products p ON p.id = si.product_id
       LEFT JOIN units u ON u.id = p.unit_id
       WHERE si.sale_id = ?
       ORDER BY si.id ASC`
    )
    .all(id);
  const payments = await db
    .prepare("SELECT * FROM payments WHERE reference_type = 'sale' AND reference_id = ? ORDER BY id DESC")
    .all(id);
  const returns = await db
    .prepare(
      `SELECT r.*, (SELECT json_group_array(json_object(
          'product_id', ri.product_id, 'product_name', ri.product_name,
          'unit_symbol', ri.unit_symbol, 'quantity', ri.quantity,
          'unit_price', ri.unit_price, 'line_total', ri.line_total
        )) FROM return_items ri WHERE ri.return_id = r.id) as items_json
       FROM returns r
       WHERE r.sale_id = ?
       ORDER BY r.id DESC`
    )
    .all(id);

  res.json({ ...sale, items, payments, returns });
});

router.put('/:id', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid invoice ID' });
    return;
  }
  const body = req.body ?? {};
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    res.status(400).json({ error: 'Add at least one product to the bill' });
    return;
  }

  const db = getDb();
  try {
    const updated = await withTransaction(db, async () => {
      const sale = await db.prepare('SELECT * FROM sales WHERE id = ?').get(id) as
        | {
            id: number;
            invoice_number: string;
            customer_id: number | null;
            customer_name: string;
            customer_phone: string;
            subtotal: number;
            discount_type: 'flat' | 'percent';
            discount_value: number;
            gst_enabled: number;
            paid_amount: number;
            payment_method: string;
            status: string;
            notes: string;
          }
        | undefined;
      if (!sale) throw new Error('NOT_FOUND');
      if (sale.status !== 'completed') throw new Error('CANCELLED');

      const returnCount = (await db.prepare('SELECT COUNT(*) as count FROM returns WHERE sale_id = ?').get(id) as {
        count: number;
      }).count;
      if (returnCount > 0) throw new Error('RETURNS_EXIST');
      const previousItems = await db.prepare('SELECT product_id, quantity, selling_price FROM sale_items WHERE sale_id = ?').all(id) as Array<{
        product_id: number;
        quantity: number;
        selling_price: number;
      }>;
      const previousQuantity = new Map<number, number>();
      for (const item of previousItems) {
        previousQuantity.set(item.product_id, roundQty((previousQuantity.get(item.product_id) ?? 0) + item.quantity));
      }
      const settings = await db.prepare('SELECT allow_negative_stock, allow_rate_edit_in_pos FROM settings WHERE id = 1').get() as {
        allow_negative_stock: number;
        allow_rate_edit_in_pos: number;
      };

      const preparedItems: Array<{
        product_id: number;
        product_name: string;
        product_code: string;
        unit_name: string;
        unit_symbol: string;
        quantity: number;
        purchase_price_snapshot: number;
        selling_price: number;
        gst_percent: number;
        base_amount: number;
        base_gst: number;
      }> = [];
      const newQuantity = new Map<number, number>();

      for (const item of rawItems) {
        const quantity = roundQty(toPositiveNumber(item.quantity, 'Quantity'));
        if (quantity <= 0) throw new Error('Quantity must be greater than zero');
        const product = await db.prepare(
          `SELECT p.id, p.name, p.product_code, p.purchase_price, p.selling_price, p.gst_percent, p.is_active,
                  u.name as unit_name, u.symbol as unit_symbol, u.allow_decimal as unit_allow_decimal
           FROM products p JOIN units u ON u.id = p.unit_id
           WHERE p.id = ?`
        ).get(Number(item.product_id)) as
          | {
              id: number;
              name: string;
              product_code: string;
              purchase_price: number;
              selling_price: number;
              gst_percent: number;
              is_active: number;
              unit_name: string;
              unit_symbol: string;
              unit_allow_decimal: number;
            }
          | undefined;
        if (!product || (!product.is_active && !previousQuantity.has(product.id))) {
          throw new Error(`Product ID ${item.product_id} not found or inactive`);
        }
        validateUnitQuantity(quantity, product.unit_allow_decimal, product.unit_name);

        const sellingPrice = item.selling_price !== undefined && item.selling_price !== ''
          ? roundMoney(toNonNegativeNumber(item.selling_price, 'Selling rate'))
          : roundMoney(product.selling_price);
        const keptOriginalRate = previousItems.some(
          (previous) => previous.product_id === product.id && Math.abs(roundMoney(previous.selling_price) - sellingPrice) < 0.01
        );
        if (
          req.user!.role !== 'owner' &&
          !settings.allow_rate_edit_in_pos &&
          !keptOriginalRate &&
          Math.abs(roundMoney(product.selling_price) - sellingPrice) >= 0.01
        ) {
          throw new Error(`Only owner can override selling rate for ${product.name}`);
        }
        const gstPercent = item.gst_percent !== undefined && item.gst_percent !== ''
          ? roundMoney(toNonNegativeNumber(item.gst_percent, 'GST %'))
          : roundMoney(product.gst_percent);
        const baseAmount = roundMoney(quantity * sellingPrice);
        const baseGst = roundMoney((baseAmount * gstPercent) / 100);
        preparedItems.push({
          product_id: product.id,
          product_name: product.name,
          product_code: product.product_code,
          unit_name: product.unit_name,
          unit_symbol: product.unit_symbol,
          quantity,
          purchase_price_snapshot: roundMoney(product.purchase_price),
          selling_price: sellingPrice,
          gst_percent: gstPercent,
          base_amount: baseAmount,
          base_gst: baseGst,
        });
        newQuantity.set(product.id, roundQty((newQuantity.get(product.id) ?? 0) + quantity));
      }

      const affectedProductIds = new Set([...previousQuantity.keys(), ...newQuantity.keys()]);
      const nextStock = new Map<number, { before: number; after: number }>();
      for (const productId of affectedProductIds) {
        const stockRow = await db.prepare(
          `SELECT p.available_qty, u.name as unit_name, u.allow_decimal as unit_allow_decimal
           FROM products p JOIN units u ON u.id = p.unit_id WHERE p.id = ?`
        ).get(productId) as { available_qty: number; unit_name: string; unit_allow_decimal: number } | undefined;
        if (!stockRow) throw new Error(`Product ID ${productId} no longer exists`);
        const before = roundQty(stockRow.available_qty);
        const after = roundQty(before + (previousQuantity.get(productId) ?? 0) - (newQuantity.get(productId) ?? 0));
        validateUnitQuantity(after, stockRow.unit_allow_decimal, stockRow.unit_name, 'Remaining stock');
        if (after < 0 && !settings.allow_negative_stock) {
          throw new Error(`Insufficient stock for ${stockRow.unit_name}: edit would make stock ${after}`);
        }
        nextStock.set(productId, { before, after });
      }

      const subtotal = roundMoney(preparedItems.reduce((sum, item) => sum + item.base_amount, 0));
      const discountType = body.discount_type === 'percent' ? 'percent' : 'flat';
      const discountValue = roundMoney(toNonNegativeNumber(body.discount_value ?? sale.discount_value, 'Discount'));
      const discountAmount = discountType === 'percent'
        ? roundMoney((subtotal * Math.min(100, discountValue)) / 100)
        : roundMoney(Math.min(subtotal, discountValue));
      const gstEnabled = body.gst_enabled === undefined
        ? sale.gst_enabled
        : (body.gst_enabled === false || body.gst_enabled === 0 ? 0 : 1);
      const taxableRatio = subtotal > 0 ? Math.max(0, subtotal - discountAmount) / subtotal : 0;
      const gstAmount = gstEnabled
        ? roundMoney(preparedItems.reduce((sum, item) => sum + roundMoney(item.base_gst * taxableRatio), 0))
        : 0;
      const grandTotal = roundMoney(Math.max(0, subtotal - discountAmount + gstAmount));
      const paidAmount = roundMoney(sale.paid_amount);
      if (paidAmount > grandTotal + 0.009) {
        throw new Error(`New total cannot be less than the ${paidAmount} already paid`);
      }
      const balanceDue = roundMoney(Math.max(0, grandTotal - paidAmount));
      const paymentStatus = balanceDue <= 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid';
      const customerName = String(body.customer_name ?? sale.customer_name).trim() || 'Walk-in Customer';
      const customerPhone = String(body.customer_phone ?? sale.customer_phone).trim();
      if (balanceDue > 0 && !sale.customer_id && customerName === 'Walk-in Customer') {
        throw new Error('Enter a customer name for bills with an unpaid balance');
      }

      for (const [productId, stock] of nextStock) {
        const change = roundQty(stock.after - stock.before);
        if (change === 0) continue;
        await db.prepare(
          "UPDATE products SET available_qty = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
        ).run(stock.after, productId);
        await db.prepare(
          `INSERT INTO stock_movements (
            product_id, movement_type, reference_type, reference_id, reference_number,
            quantity_change, stock_before, stock_after, notes, created_by
          ) VALUES (?, 'adjustment', 'sale', ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          productId,
          id,
          sale.invoice_number,
          change,
          stock.before,
          stock.after,
          `Stock adjusted when editing invoice ${sale.invoice_number}`,
          req.user!.id
        );
      }

      await db.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(id);
      const insertItem = db.prepare(
        `INSERT INTO sale_items (
          sale_id, product_id, product_name, product_code, unit_name, unit_symbol,
          quantity, purchase_price_snapshot, selling_price, gst_percent, gst_amount, line_total
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const item of preparedItems) {
        const itemGst = gstEnabled ? roundMoney(item.base_gst * taxableRatio) : 0;
        await insertItem.run(
          id,
          item.product_id,
          item.product_name,
          item.product_code,
          item.unit_name,
          item.unit_symbol,
          item.quantity,
          item.purchase_price_snapshot,
          item.selling_price,
          gstEnabled ? item.gst_percent : 0,
          itemGst,
          roundMoney(item.base_amount + itemGst)
        );
      }

      await db.prepare(
        `UPDATE sales SET customer_name = ?, customer_phone = ?, subtotal = ?, discount_type = ?,
         discount_value = ?, discount_amount = ?, gst_enabled = ?, gst_amount = ?, grand_total = ?,
         balance_due = ?, payment_status = ?, notes = ? WHERE id = ?`
      ).run(
        customerName,
        customerPhone,
        subtotal,
        discountType,
        discountValue,
        discountAmount,
        gstEnabled,
        gstAmount,
        grandTotal,
        balanceDue,
        paymentStatus,
        String(body.notes ?? sale.notes ?? '').trim(),
        id
      );

      const savedSale = await db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
      const savedItems = await db.prepare('SELECT * FROM sale_items WHERE sale_id = ? ORDER BY id').all(id);
      return { ...(savedSale as object), items: savedItems };
    });

    res.json(updated);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to edit invoice';
    if (message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    if (message === 'CANCELLED') {
      res.status(400).json({ error: 'Cancelled bills cannot be edited' });
      return;
    }
    if (message === 'RETURNS_EXIST') {
      res.status(400).json({ error: 'Bills with returns cannot be edited' });
      return;
    }
    res.status(400).json({ error: message });
  }
});

router.post('/', async (req: AuthRequest, res) => {
  const body = req.body ?? {};
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    res.status(400).json({ error: 'Add at least one product to the bill' });
    return;
  }

  const idempotencyKey = body.idempotency_key ? String(body.idempotency_key).trim() : null;
  const db = getDb();

  if (idempotencyKey) {
    const existing = await db.prepare('SELECT * FROM sales WHERE idempotency_key = ?').get(idempotencyKey) as
      | { id: number }
      | undefined;
    if (existing) {
      const items = await db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(existing.id);
      res.status(200).json({ ...existing, items, duplicate_prevented: true });
      return;
    }
  }

  try {
    const created = await withTransaction(db, async () => {
      const settings = await db
        .prepare(
          `SELECT invoice_prefix, next_invoice_number, allow_negative_stock, allow_rate_edit_in_pos
           FROM settings WHERE id = 1`
        )
        .get() as {
        invoice_prefix: string;
        next_invoice_number: number;
        allow_negative_stock: number;
        allow_rate_edit_in_pos: number;
      };

      // Resolve customer
      let customerId: number | null = body.customer_id ? Number(body.customer_id) : null;
      let customerName = String(body.customer_name ?? '').trim();
      let customerPhone = String(body.customer_phone ?? '').trim();
      const customerWhatsapp = String(body.customer_whatsapp ?? customerPhone).trim();

      if (customerId) {
        const cust = await db.prepare('SELECT id, name, phone FROM customers WHERE id = ?').get(customerId) as
          | { id: number; name: string; phone: string }
          | undefined;
        if (!cust) {
          throw new Error('Selected customer not found');
        }
        customerName = customerName || cust.name;
        customerPhone = customerPhone || cust.phone;
      } else if (body.save_customer && customerName) {
        const custResult = await db
          .prepare('INSERT INTO customers (name, phone, whatsapp_number, address) VALUES (?, ?, ?, ?)')
          .run(customerName, customerPhone, customerWhatsapp, String(body.customer_address ?? '').trim());
        customerId = Number(custResult.lastInsertRowid);
      }

      if (!customerName) {
        customerName = 'Walk-in Customer';
      }

      // Aggregate requested quantity per product for stock check
      const totalRequestedByProduct = new Map<number, number>();
      const preparedItems: Array<{
        product_id: number;
        product_name: string;
        product_code: string;
        unit_name: string;
        unit_symbol: string;
        quantity: number;
        purchase_price_snapshot: number;
        selling_price: number;
        gst_percent: number;
        base_amount: number;
        base_gst: number;
        unit_allow_decimal: number;
      }> = [];

      for (const item of rawItems) {
        const productId = Number(item.product_id);
        const quantityInput = toPositiveNumber(item.quantity, 'Quantity');

        const product = await db
          .prepare(
            `SELECT p.id, p.name, p.product_code, p.purchase_price, p.selling_price, p.available_qty, p.gst_percent,
                    u.name as unit_name, u.symbol as unit_symbol, u.allow_decimal as unit_allow_decimal
             FROM products p
             JOIN units u ON u.id = p.unit_id
             WHERE p.id = ? AND p.is_active = 1`
          )
          .get(productId) as
          | {
              id: number;
              name: string;
              product_code: string;
              purchase_price: number;
              selling_price: number;
              available_qty: number;
              gst_percent: number;
              unit_name: string;
              unit_symbol: string;
              unit_allow_decimal: number;
            }
          | undefined;

        if (!product) {
          throw new Error(`Product ID ${productId} not found or inactive`);
        }
        validateUnitQuantity(quantityInput, product.unit_allow_decimal, product.unit_name);
        const qty = roundQty(quantityInput);

        const requestedRate =
          item.selling_price !== undefined && item.selling_price !== null && item.selling_price !== ''
            ? roundMoney(toNonNegativeNumber(item.selling_price, 'Selling rate'))
            : roundMoney(product.selling_price);

        const rateChanged = Math.abs(requestedRate - roundMoney(product.selling_price)) > 0.009;
        if (rateChanged && req.user!.role !== 'owner' && !settings.allow_rate_edit_in_pos) {
          throw new Error(`Only owner can override selling rate for ${product.name}`);
        }

        const prevReq = totalRequestedByProduct.get(product.id) ?? 0;
        const nextReq = roundQty(prevReq + qty);
        totalRequestedByProduct.set(product.id, nextReq);

        validateUnitQuantity(
          roundQty(product.available_qty - nextReq),
          product.unit_allow_decimal,
          product.unit_name,
          'Remaining stock'
        );
        if (!settings.allow_negative_stock && roundQty(product.available_qty - nextReq) < 0) {
          throw new Error(
            `Insufficient stock for ${product.name}: available ${roundQty(product.available_qty)} ${product.unit_symbol}, requested ${nextReq} ${product.unit_symbol}`
          );
        }

        const gstPct =
          item.gst_percent !== undefined && item.gst_percent !== null
            ? roundMoney(toNonNegativeNumber(item.gst_percent, 'GST %'))
            : roundMoney(product.gst_percent);

        const baseAmount = roundMoney(qty * requestedRate);
        const baseGst = roundMoney((baseAmount * gstPct) / 100);

        preparedItems.push({
          product_id: product.id,
          product_name: product.name,
          product_code: product.product_code,
          unit_name: product.unit_name,
          unit_symbol: product.unit_symbol,
          quantity: qty,
          purchase_price_snapshot: roundMoney(product.purchase_price),
          selling_price: requestedRate,
          gst_percent: gstPct,
          base_amount: baseAmount,
          base_gst: baseGst,
          unit_allow_decimal: product.unit_allow_decimal,
        });
      }

      const subtotal = roundMoney(preparedItems.reduce((sum, i) => sum + i.base_amount, 0));
      const discountType = body.discount_type === 'percent' ? 'percent' : 'flat';
      const discountValue = roundMoney(toNonNegativeNumber(body.discount_value ?? 0, 'Discount'));
      const discountAmount =
        discountType === 'percent'
          ? roundMoney((subtotal * Math.min(100, discountValue)) / 100)
          : roundMoney(Math.min(subtotal, discountValue));

      const gstEnabled = body.gst_enabled === false || body.gst_enabled === 0 ? 0 : 1;
      const taxableRatio = subtotal > 0 ? Math.max(0, subtotal - discountAmount) / subtotal : 0;

      let totalGst = 0;
      const finalizedItems = preparedItems.map((item) => {
        const itemGst = gstEnabled ? roundMoney(item.base_gst * taxableRatio) : 0;
        const discountedBase = roundMoney(item.base_amount * taxableRatio);
        totalGst = roundMoney(totalGst + itemGst);
        return {
          ...item,
          gst_amount: itemGst,
          line_total: roundMoney(item.base_amount + (gstEnabled ? item.base_gst : 0)),
          net_taxable: discountedBase,
        };
      });

      const grandTotal = roundMoney(Math.max(0, subtotal - discountAmount + totalGst));
      const paymentMethod = String(body.payment_method || 'Cash');

      let paidAmount: number;
      if (paymentMethod === 'Credit / Udhar') {
        paidAmount = roundMoney(
          Math.min(grandTotal, toNonNegativeNumber(body.paid_amount ?? 0, 'Paid amount'))
        );
      } else if (body.paid_amount !== undefined && body.paid_amount !== '' && body.paid_amount !== null) {
        paidAmount = roundMoney(Math.min(grandTotal, toNonNegativeNumber(body.paid_amount, 'Paid amount')));
      } else {
        paidAmount = grandTotal;
      }

      const balanceDue = roundMoney(Math.max(0, grandTotal - paidAmount));
      const paymentStatus = balanceDue <= 0 ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid';

      if (balanceDue > 0 && !customerId && customerName === 'Walk-in Customer') {
        throw new Error('Select or enter a customer name for Credit / Partial payment bills');
      }

      const invoiceNumber = `${settings.invoice_prefix}-${settings.next_invoice_number}`;
      const saleDate = body.sale_date
        ? String(body.sale_date)
        : new Date().toISOString().slice(0, 19).replace('T', ' ');

      const saleResult = await db
        .prepare(
          `INSERT INTO sales (
            invoice_number, idempotency_key, customer_id, customer_name, customer_phone, sale_date,
            subtotal, discount_type, discount_value, discount_amount, gst_enabled, gst_amount,
            grand_total, paid_amount, balance_due, payment_method, payment_status, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          invoiceNumber,
          idempotencyKey,
          customerId,
          customerName,
          customerPhone,
          saleDate,
          subtotal,
          discountType,
          discountValue,
          discountAmount,
          gstEnabled,
          totalGst,
          grandTotal,
          paidAmount,
          balanceDue,
          paymentMethod,
          paymentStatus,
          String(body.notes ?? '').trim(),
          req.user!.id
        );

      const saleId = Number(saleResult.lastInsertRowid);

      const insertSaleItem = db.prepare(
        `INSERT INTO sale_items (
          sale_id, product_id, product_name, product_code, unit_name, unit_symbol,
          quantity, purchase_price_snapshot, selling_price, gst_percent, gst_amount, line_total
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const updateStock = db.prepare(
        "UPDATE products SET available_qty = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
      );
      const insertMovement = db.prepare(
        `INSERT INTO stock_movements (
          product_id, movement_type, reference_type, reference_id, reference_number,
          quantity_change, stock_before, stock_after, notes, created_by
        ) VALUES (?, 'sale', 'sale', ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const item of finalizedItems) {
        await insertSaleItem.run(
          saleId,
          item.product_id,
          item.product_name,
          item.product_code,
          item.unit_name,
          item.unit_symbol,
          item.quantity,
          item.purchase_price_snapshot,
          item.selling_price,
          gstEnabled ? item.gst_percent : 0,
          item.gst_amount,
          item.line_total
        );

        const currentProduct = await db
          .prepare('SELECT available_qty FROM products WHERE id = ?')
          .get(item.product_id) as { available_qty: number };
        const before = roundQty(currentProduct.available_qty);
        const after = roundQty(before - item.quantity);

        await updateStock.run(after, item.product_id);
        await insertMovement.run(
          item.product_id,
          saleId,
          invoiceNumber,
          -item.quantity,
          before,
          after,
          `Sold on ${invoiceNumber} to ${customerName}`,
          req.user!.id
        );
      }

      if (paidAmount > 0) {
        await db.prepare(
          `INSERT INTO payments (
            party_type, party_id, reference_type, reference_id, payment_date,
            amount, payment_method, direction, notes, created_by
          ) VALUES ('customer', ?, 'sale', ?, ?, ?, ?, 'in', ?, ?)`
        ).run(
          customerId ?? 0,
          saleId,
          saleDate,
          paidAmount,
          paymentMethod === 'Credit / Udhar' ? 'Cash' : paymentMethod,
          `Payment for ${invoiceNumber}`,
          req.user!.id
        );
      }

      await db.prepare('UPDATE settings SET next_invoice_number = next_invoice_number + 1 WHERE id = 1').run();

      const savedSale = await db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId);
      const savedItems = await db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(saleId);
      return { ...(savedSale as object), items: savedItems };
    });

    res.status(201).json(created);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create invoice' });
  }
});

router.post('/:id/payment', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const { amount, payment_method = 'Cash', notes = '' } = req.body ?? {};
  const db = getDb();

  try {
    const payAmt = roundMoney(toPositiveNumber(amount, 'Payment amount'));
    const updated = await withTransaction(db, async () => {
      const sale = await db.prepare('SELECT * FROM sales WHERE id = ?').get(id) as
        | {
            id: number;
            invoice_number: string;
            customer_id: number | null;
            grand_total: number;
            paid_amount: number;
            balance_due: number;
            status: string;
          }
        | undefined;
      if (!sale) throw new Error('NOT_FOUND');
      if (sale.status === 'cancelled') throw new Error('Cannot collect payment for a cancelled invoice');
      if (payAmt > roundMoney(sale.balance_due + 0.01)) {
        throw new Error(`Payment amount exceeds balance due (₹${sale.balance_due})`);
      }

      const applied = roundMoney(Math.min(payAmt, sale.balance_due));
      const newPaid = roundMoney(sale.paid_amount + applied);
      const newBalance = roundMoney(Math.max(0, sale.grand_total - newPaid));
      const newStatus = newBalance <= 0 ? 'paid' : 'partial';

      await db.prepare('UPDATE sales SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?').run(
        newPaid,
        newBalance,
        newStatus,
        id
      );

      await db.prepare(
        `INSERT INTO payments (
          party_type, party_id, reference_type, reference_id,
          amount, payment_method, direction, notes, created_by
        ) VALUES ('customer', ?, 'sale', ?, ?, ?, 'in', ?, ?)`
      ).run(
        sale.customer_id ?? 0,
        id,
        applied,
        String(payment_method),
        String(notes || `Balance received for ${sale.invoice_number}`),
        req.user!.id
      );

      return await db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
    });

    res.json(updated);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Payment failed';
    if (msg === 'NOT_FOUND') {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    res.status(400).json({ error: msg });
  }
});

router.post('/:id/cancel', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const { reason = 'Cancelled by user', refund_method = 'Cash' } = req.body ?? {};
  const db = getDb();

  try {
    res.json(await cancelSale(db, id, String(reason), String(refund_method), req.user!.id));
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Cancellation failed';
    if (msg === 'NOT_FOUND') {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    res.status(400).json({ error: msg });
  }
});

router.delete('/:id', requireOwner, async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid invoice ID' });
    return;
  }
  const db = getDb();
  try {
    await withTransaction(db, async () => {
      const sale = await db.prepare('SELECT id, status, invoice_number FROM sales WHERE id = ?').get(id) as
        | { id: number; status: string; invoice_number: string }
        | undefined;
      if (!sale) throw new Error('NOT_FOUND');

      const saleItems = await db.prepare(
        'SELECT product_id, SUM(quantity) as quantity FROM sale_items WHERE sale_id = ? GROUP BY product_id'
      ).all(id) as Array<{ product_id: number; quantity: number }>;

      if (sale.status === 'completed') {
        const returnedItems = await db.prepare(
          `SELECT ri.product_id, SUM(ri.quantity) as quantity
           FROM return_items ri
           JOIN returns r ON r.id = ri.return_id
           WHERE r.sale_id = ? AND r.return_type = 'sale_return'
           GROUP BY ri.product_id`
        ).all(id) as Array<{ product_id: number; quantity: number }>;
        const returnedQuantities = new Map(returnedItems.map((item) => [item.product_id, roundQty(item.quantity)]));

        for (const item of saleItems) {
          const quantityToRestore = roundQty(Math.max(0, item.quantity - (returnedQuantities.get(item.product_id) ?? 0)));
          if (quantityToRestore <= 0) continue;

          const product = await db.prepare('SELECT available_qty FROM products WHERE id = ?').get(item.product_id) as
            | { available_qty: number }
            | undefined;
          if (!product) throw new Error(`Product ${item.product_id} for bill ${sale.invoice_number} was not found`);
          await db.prepare(
            "UPDATE products SET available_qty = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
          ).run(roundQty(product.available_qty + quantityToRestore), item.product_id);
        }
      }

      await db.prepare("DELETE FROM payments WHERE reference_type = 'sale' AND reference_id = ?").run(id);
      await db.prepare(
        `DELETE FROM payments
         WHERE reference_type = 'refund'
           AND (reference_id IN (SELECT id FROM returns WHERE sale_id = ?) OR notes = ?)`
      ).run(id, `Refund on cancelled invoice ${sale.invoice_number}`);
      await db.prepare(
        "DELETE FROM stock_movements WHERE reference_type = 'sale' AND reference_id = ?"
      ).run(id);
      await db.prepare(
        `DELETE FROM stock_movements
         WHERE reference_type = 'return'
           AND reference_id IN (SELECT id FROM returns WHERE sale_id = ?)`
      ).run(id);
      await db.prepare('DELETE FROM returns WHERE sale_id = ?').run(id);
      await db.prepare('DELETE FROM sales WHERE id = ?').run(id);
    });
    res.json({ ok: true, deleted: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to delete bill';
    if (message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Invoice not found' });
      return;
    }
    res.status(400).json({ error: message });
  }
});

async function cancelSale(
  db: Database,
  id: number,
  reason: string,
  refundMethod: string,
  userId: number
) {
  return withTransaction(db, async () => {
    const sale = await db.prepare('SELECT * FROM sales WHERE id = ?').get(id) as
      | {
          id: number;
          invoice_number: string;
          customer_id: number | null;
          grand_total: number;
          paid_amount: number;
          status: string;
        }
      | undefined;
    if (!sale) throw new Error('NOT_FOUND');
    if (sale.status === 'cancelled') throw new Error('Invoice is already cancelled');

    const items = await db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(id) as Array<{
      product_id: number;
      product_name: string;
      unit_symbol: string;
      quantity: number;
      selling_price: number;
      gst_amount: number;
      line_total: number;
    }>;
    const prevReturnedRows = await db
      .prepare(
        `SELECT ri.product_id, SUM(ri.quantity) as returned_qty
         FROM return_items ri
         JOIN returns r ON r.id = ri.return_id
         WHERE r.sale_id = ? AND r.return_type = 'sale_return'
         GROUP BY ri.product_id`
      )
      .all(id) as Array<{ product_id: number; returned_qty: number }>;
    const alreadyReturnedMap = new Map<number, number>();
    for (const row of prevReturnedRows) {
      alreadyReturnedMap.set(row.product_id, roundQty(row.returned_qty));
    }

    await db.prepare(
      `UPDATE sales
       SET status = 'cancelled', cancel_reason = ?, cancelled_at = datetime('now', 'localtime'), balance_due = 0
       WHERE id = ?`
    ).run(reason.trim(), id);

    const returnNumber = `CAN-${sale.invoice_number}-${Date.now().toString().slice(-4)}`;
    const returnResult = await db.prepare(
      `INSERT INTO returns (
        return_number, return_type, sale_id, party_type, party_id,
        total_amount, refund_amount, refund_method, refund_status, reason, created_by
      ) VALUES (?, 'sale_cancel', ?, 'customer', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      returnNumber,
      id,
      sale.customer_id,
      sale.grand_total,
      sale.paid_amount,
      refundMethod,
      sale.paid_amount > 0 ? 'refunded' : 'adjusted',
      reason.trim(),
      userId
    );
    const returnId = Number(returnResult.lastInsertRowid);

    for (const item of items) {
      const alreadyReturned = alreadyReturnedMap.get(item.product_id) ?? 0;
      const restoreQty = roundQty(Math.max(0, item.quantity - alreadyReturned));
      if (alreadyReturned > 0) {
        alreadyReturnedMap.set(item.product_id, roundQty(Math.max(0, alreadyReturned - item.quantity)));
      }
      if (restoreQty <= 0) continue;

      const product = await db.prepare('SELECT available_qty FROM products WHERE id = ?').get(item.product_id) as {
        available_qty: number;
      };
      const before = roundQty(product.available_qty);
      const after = roundQty(before + restoreQty);
      await db.prepare(
        "UPDATE products SET available_qty = ?, updated_at = datetime('now', 'localtime') WHERE id = ?"
      ).run(after, item.product_id);
      await db.prepare(
        `INSERT INTO stock_movements (
          product_id, movement_type, reference_type, reference_id, reference_number,
          quantity_change, stock_before, stock_after, notes, created_by
        ) VALUES (?, 'sale_cancel', 'sale', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        item.product_id,
        id,
        sale.invoice_number,
        restoreQty,
        before,
        after,
        `Restored from cancelled invoice ${sale.invoice_number}`,
        userId
      );
      await db.prepare(
        `INSERT INTO return_items (
          return_id, product_id, product_name, unit_symbol, quantity, unit_price, gst_amount, line_total
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        returnId,
        item.product_id,
        item.product_name,
        item.unit_symbol,
        restoreQty,
        item.selling_price,
        item.gst_amount,
        item.line_total
      );
    }

    if (sale.paid_amount > 0) {
      await db.prepare(
        `INSERT INTO payments (
          party_type, party_id, reference_type, reference_id,
          amount, payment_method, direction, notes, created_by
        ) VALUES ('customer', ?, 'refund', ?, ?, ?, 'out', ?, ?)`
      ).run(
        sale.customer_id ?? 0,
        id,
        sale.paid_amount,
        refundMethod,
        `Refund on cancelled invoice ${sale.invoice_number}`,
        userId
      );
    }

    return db.prepare('SELECT * FROM sales WHERE id = ?').get(id);
  });
}

export default router;

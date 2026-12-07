import { Router } from 'express';
import { getDb, withTransaction } from '../db';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { isUniqueConstraintError } from '../utils/errors';
import { roundMoney, roundQty, toNonNegativeNumber, validateUnitQuantity } from '../utils/math';

const router = Router();
router.use(requireAuth);

// --- Categories ---
router.get('/categories', async (_req, res) => {
  const db = getDb();
  const rows = await db
    .prepare(
      `SELECT c.*, COUNT(p.id) as product_count
       FROM categories c
       LEFT JOIN products p ON p.category_id = c.id AND p.is_active = 1
       GROUP BY c.id
       ORDER BY c.name ASC`
    )
    .all();
  res.json(rows);
});

router.post('/categories', async (req, res) => {
  const { name, description } = req.body ?? {};
  if (!name || !String(name).trim()) {
    res.status(400).json({ error: 'Category name is required' });
    return;
  }
  const db = getDb();
  try {
    const result = await db
      .prepare('INSERT INTO categories (name, description) VALUES (?, ?)')
      .run(String(name).trim(), String(description ?? '').trim());
    const row = await db.prepare('SELECT * FROM categories WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json(row);
  } catch (err: unknown) {
    if (isUniqueConstraintError(err)) {
      res.status(409).json({ error: 'Category already exists' });
      return;
    }
    throw err;
  }
});

router.put('/categories/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { name, description } = req.body ?? {};
  if (!name || !String(name).trim()) {
    res.status(400).json({ error: 'Category name is required' });
    return;
  }
  const db = getDb();
  try {
    const info = await db
      .prepare('UPDATE categories SET name = ?, description = ? WHERE id = ?')
      .run(String(name).trim(), String(description ?? '').trim(), id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Category not found' });
      return;
    }
    const row = await db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
    res.json(row);
  } catch (err: unknown) {
    if (isUniqueConstraintError(err)) {
      res.status(409).json({ error: 'Category name already exists' });
      return;
    }
    throw err;
  }
});

router.delete('/categories/:id', async (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const used = (await db.prepare('SELECT COUNT(*) as cnt FROM products WHERE category_id = ?').get(id) as { cnt: number }).cnt;
  if (used > 0) {
    res.status(400).json({ error: `Cannot delete category assigned to ${used} product(s)` });
    return;
  }
  const info = await db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  if (info.changes === 0) {
    res.status(404).json({ error: 'Category not found' });
    return;
  }
  res.json({ ok: true });
});

// --- Measurement Units ---
router.get('/units', async (_req, res) => {
  const db = getDb();
  const rows = await db
    .prepare(
      `SELECT u.*, COUNT(p.id) as product_count
       FROM units u
       LEFT JOIN products p ON p.unit_id = u.id AND p.is_active = 1
       GROUP BY u.id
       ORDER BY u.is_default DESC, u.name ASC`
    )
    .all();
  res.json(rows);
});

router.post('/units', async (req, res) => {
  const { name, symbol, allow_decimal } = req.body ?? {};
  if (!name || !String(name).trim() || !symbol || !String(symbol).trim()) {
    res.status(400).json({ error: 'Unit name and symbol are required' });
    return;
  }
  const db = getDb();
  try {
    const result = await db
      .prepare('INSERT INTO units (name, symbol, allow_decimal, is_default) VALUES (?, ?, ?, 0)')
      .run(String(name).trim(), String(symbol).trim(), allow_decimal === false || allow_decimal === 0 ? 0 : 1);
    const row = await db.prepare('SELECT * FROM units WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json(row);
  } catch (err: unknown) {
    if (isUniqueConstraintError(err)) {
      res.status(409).json({ error: 'Measurement unit already exists' });
      return;
    }
    throw err;
  }
});

router.put('/units/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { name, symbol, allow_decimal } = req.body ?? {};
  if (!name || !String(name).trim() || !symbol || !String(symbol).trim()) {
    res.status(400).json({ error: 'Unit name and symbol are required' });
    return;
  }
  const db = getDb();
  try {
    const info = await db
      .prepare('UPDATE units SET name = ?, symbol = ?, allow_decimal = ? WHERE id = ?')
      .run(String(name).trim(), String(symbol).trim(), allow_decimal === false || allow_decimal === 0 ? 0 : 1, id);
    if (info.changes === 0) {
      res.status(404).json({ error: 'Unit not found' });
      return;
    }
    const row = await db.prepare('SELECT * FROM units WHERE id = ?').get(id);
    res.json(row);
  } catch (err: unknown) {
    if (isUniqueConstraintError(err)) {
      res.status(409).json({ error: 'Unit name already exists' });
      return;
    }
    throw err;
  }
});

router.delete('/units/:id', async (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const unit = await db.prepare('SELECT is_default FROM units WHERE id = ?').get(id) as { is_default: number } | undefined;
  if (!unit) {
    res.status(404).json({ error: 'Unit not found' });
    return;
  }
  const used = (await db.prepare('SELECT COUNT(*) as cnt FROM products WHERE unit_id = ?').get(id) as { cnt: number }).cnt;
  if (used > 0) {
    res.status(400).json({ error: `Cannot delete unit in use by ${used} product(s)` });
    return;
  }
  await db.prepare('DELETE FROM units WHERE id = ?').run(id);
  res.json({ ok: true });
});

// --- Products ---
router.get('/products', async (req, res) => {
  const { search = '', categoryId = '', stockFilter = 'all', includeInactive = 'false' } = req.query;
  const db = getDb();

  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (includeInactive !== 'true') {
    conditions.push('p.is_active = 1');
  }

  const term = String(search).trim();
  if (term) {
    conditions.push('(p.name LIKE ? OR p.product_code LIKE ? OR p.barcode LIKE ?)');
    const like = `%${term}%`;
    params.push(like, like, like);
  }

  if (categoryId && Number(categoryId) > 0) {
    conditions.push('p.category_id = ?');
    params.push(Number(categoryId));
  }

  if (stockFilter === 'out') {
    conditions.push('p.available_qty <= 0');
  } else if (stockFilter === 'low') {
    conditions.push('p.available_qty > 0 AND p.available_qty <= p.min_stock_alert');
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = await db
    .prepare(
      `SELECT p.*,
              c.name as category_name,
              u.name as unit_name,
              u.symbol as unit_symbol,
              u.allow_decimal as unit_allow_decimal
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       JOIN units u ON u.id = p.unit_id
       ${whereSql}
       ORDER BY p.name ASC`
    )
    .all(...params);

  res.json(rows);
});

router.get('/products/:id', async (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const row = await db
    .prepare(
      `SELECT p.*,
              c.name as category_name,
              u.name as unit_name,
              u.symbol as unit_symbol,
              u.allow_decimal as unit_allow_decimal
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       JOIN units u ON u.id = p.unit_id
       WHERE p.id = ?`
    )
    .get(id);
  if (!row) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }
  res.json(row);
});

router.post('/products', async (req: AuthRequest, res) => {
  const body = req.body ?? {};
  const name = String(body.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: 'Product name is required' });
    return;
  }

  const unitId = Number(body.unit_id);
  if (!Number.isInteger(unitId) || unitId <= 0) {
    res.status(400).json({ error: 'Valid measurement unit is required' });
    return;
  }

  let purchasePrice = 0;
  let sellingPrice = 0;
  let openingQty = 0;
  let openingQtyInput = 0;
  let minStockAlert = 5;
  let gstPercent = 0;

  try {
    purchasePrice = roundMoney(toNonNegativeNumber(body.purchase_price ?? 0, 'Purchase price'));
    sellingPrice = roundMoney(toNonNegativeNumber(body.selling_price ?? 0, 'Selling price'));
    openingQtyInput = toNonNegativeNumber(body.opening_qty ?? 0, 'Opening quantity');
    minStockAlert = roundQty(toNonNegativeNumber(body.min_stock_alert ?? 5, 'Minimum stock alert'));
    gstPercent = roundMoney(toNonNegativeNumber(body.gst_percent ?? 0, 'GST percentage'));
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid numeric field' });
    return;
  }

  const db = getDb();
  const unit = await db.prepare('SELECT id, name, allow_decimal FROM units WHERE id = ?').get(unitId) as
    | { id: number; name: string; allow_decimal: number }
    | undefined;
  if (!unit) {
    res.status(400).json({ error: 'Selected measurement unit does not exist' });
    return;
  }
  try {
    validateUnitQuantity(openingQtyInput, unit.allow_decimal, unit.name, 'Opening quantity');
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid opening quantity' });
    return;
  }
  openingQty = roundQty(openingQtyInput);

  const categoryId = body.category_id ? Number(body.category_id) : null;
  if (categoryId) {
    const cat = await db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId);
    if (!cat) {
      res.status(400).json({ error: 'Selected category does not exist' });
      return;
    }
  }

  let productCode = String(body.product_code ?? '').trim();
  if (!productCode) {
    const countRow = await db.prepare('SELECT COALESCE(MAX(id), 0) + 1 as next_id FROM products').get() as {
      next_id: number;
    };
    productCode = `PRD-${String(countRow.next_id).padStart(4, '0')}`;
  }

  try {
    const created = await withTransaction(db, async () => {
      const result = await db
        .prepare(
          `INSERT INTO products (
            product_code, barcode, name, description, category_id, unit_id,
            purchase_price, selling_price, opening_qty, available_qty, min_stock_alert, gst_percent
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          productCode,
          String(body.barcode ?? '').trim(),
          name,
          String(body.description ?? '').trim(),
          categoryId,
          unitId,
          purchasePrice,
          sellingPrice,
          openingQty,
          openingQty,
          minStockAlert,
          gstPercent
        );

      const productId = Number(result.lastInsertRowid);
      if (openingQty > 0) {
        await db.prepare(
          `INSERT INTO stock_movements (
            product_id, movement_type, reference_type, reference_id, reference_number,
            quantity_change, stock_before, stock_after, notes, created_by
          ) VALUES (?, 'opening', 'product', ?, ?, ?, 0, ?, 'Opening stock set at product creation', ?)`
        ).run(productId, productId, productCode, openingQty, openingQty, req.user!.id);
      }

      return await db
        .prepare(
          `SELECT p.*, c.name as category_name, u.name as unit_name, u.symbol as unit_symbol
           FROM products p
           LEFT JOIN categories c ON c.id = p.category_id
           JOIN units u ON u.id = p.unit_id
           WHERE p.id = ?`
        )
        .get(productId);
    });

    res.status(201).json(created);
  } catch (err: unknown) {
    if (isUniqueConstraintError(err)) {
      res.status(409).json({ error: 'Product code (SKU) already exists' });
      return;
    }
    throw err;
  }
});

router.put('/products/:id', async (req, res) => {
  const id = Number(req.params.id);
  const body = req.body ?? {};
  const db = getDb();

  const existing = await db.prepare('SELECT * FROM products WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }

  const name = String(body.name ?? existing.name).trim();
  const productCode = String(body.product_code ?? existing.product_code).trim();
  if (!name || !productCode) {
    res.status(400).json({ error: 'Product name and SKU/code are required' });
    return;
  }

  const unitId = Number(body.unit_id ?? existing.unit_id);
  const categoryId =
    body.category_id === undefined
      ? existing.category_id == null
        ? null
        : Number(existing.category_id)
      : body.category_id === null || body.category_id === ''
        ? null
        : Number(body.category_id);
  if (categoryId !== null) {
    if (!Number.isInteger(categoryId) || categoryId <= 0) {
      res.status(400).json({ error: 'Selected category does not exist' });
      return;
    }
    const category = await db.prepare('SELECT id FROM categories WHERE id = ?').get(categoryId);
    if (!category) {
      res.status(400).json({ error: 'Selected category does not exist' });
      return;
    }
  }

  const unit = await db.prepare('SELECT id, name, allow_decimal FROM units WHERE id = ?').get(unitId) as
    | { id: number; name: string; allow_decimal: number }
    | undefined;
  if (!unit) {
    res.status(400).json({ error: 'Selected measurement unit does not exist' });
    return;
  }
  if (unitId !== Number(existing.unit_id) && !unit.allow_decimal && !Number.isInteger(Number(existing.available_qty))) {
    res.status(400).json({ error: `Adjust current stock to a whole number before switching to ${unit.name}` });
    return;
  }

  let purchasePrice = 0;
  let sellingPrice = 0;
  let minStockAlert = 0;
  let gstPercent = 0;
  try {
    purchasePrice = roundMoney(toNonNegativeNumber(body.purchase_price ?? existing.purchase_price, 'Purchase price'));
    sellingPrice = roundMoney(toNonNegativeNumber(body.selling_price ?? existing.selling_price, 'Selling price'));
    minStockAlert = roundQty(toNonNegativeNumber(body.min_stock_alert ?? existing.min_stock_alert, 'Minimum stock alert'));
    gstPercent = roundMoney(toNonNegativeNumber(body.gst_percent ?? existing.gst_percent, 'GST percentage'));
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid numeric field' });
    return;
  }

  try {
    await db.prepare(
      `UPDATE products
       SET product_code = ?, barcode = ?, name = ?, description = ?,
           category_id = ?, unit_id = ?, purchase_price = ?, selling_price = ?,
           min_stock_alert = ?, gst_percent = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      productCode,
      String(body.barcode ?? existing.barcode ?? '').trim(),
      name,
      String(body.description ?? existing.description ?? '').trim(),
      categoryId,
      unitId,
      purchasePrice,
      sellingPrice,
      minStockAlert,
      gstPercent,
      id
    );

    const updated = await db
      .prepare(
        `SELECT p.*, c.name as category_name, u.name as unit_name, u.symbol as unit_symbol
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         JOIN units u ON u.id = p.unit_id
         WHERE p.id = ?`
      )
      .get(id);
    res.json(updated);
  } catch (err: unknown) {
    if (isUniqueConstraintError(err)) {
      res.status(409).json({ error: 'Product code (SKU) already exists' });
      return;
    }
    throw err;
  }
});

router.delete('/products/:id', async (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const existing = await db.prepare('SELECT id, name FROM products WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }

  const saleRefs = (await db.prepare('SELECT COUNT(*) as cnt FROM sale_items WHERE product_id = ?').get(id) as { cnt: number }).cnt;
  const purRefs = (await db.prepare('SELECT COUNT(*) as cnt FROM purchase_items WHERE product_id = ?').get(id) as { cnt: number }).cnt;

  if (saleRefs > 0 || purRefs > 0) {
    await db.prepare("UPDATE products SET is_active = 0, updated_at = datetime('now', 'localtime') WHERE id = ?").run(id);
    res.json({ ok: true, archived: true, message: 'Product has transaction history and was archived instead of deleted' });
    return;
  }

  await db.prepare('DELETE FROM products WHERE id = ?').run(id);
  res.json({ ok: true, archived: false, message: 'Product deleted' });
});

router.patch('/products/:id/quantity', async (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const { quantity, delta, notes = 'Quick quantity update' } = req.body ?? {};
  const db = getDb();

  try {
    const updated = await withTransaction(db, async () => {
      const settings = await db.prepare('SELECT allow_negative_stock FROM settings WHERE id = 1').get() as {
        allow_negative_stock: number;
      };
      const prod = await db
        .prepare(
          `SELECT p.id, p.name, p.available_qty, u.name as unit_name, u.allow_decimal
           FROM products p
           JOIN units u ON u.id = p.unit_id
           WHERE p.id = ? AND p.is_active = 1`
        )
        .get(id) as
        | { id: number; name: string; available_qty: number; unit_name: string; allow_decimal: number }
        | undefined;

      if (!prod) {
        throw new Error('NOT_FOUND');
      }

      const before = roundQty(prod.available_qty);
      let after: number;
      if (quantity !== undefined && quantity !== null && quantity !== '') {
        const quantityInput = Number(quantity);
        if (!Number.isFinite(quantityInput)) throw new Error('Invalid quantity value');
        validateUnitQuantity(quantityInput, prod.allow_decimal, prod.unit_name);
        after = roundQty(quantityInput);
      } else if (delta !== undefined && delta !== null && delta !== '') {
        const deltaInput = Number(delta);
        if (!Number.isFinite(deltaInput)) throw new Error('Invalid quantity value');
        validateUnitQuantity(deltaInput, prod.allow_decimal, prod.unit_name, 'Quantity change');
        after = roundQty(before + deltaInput);
      } else {
        throw new Error('Provide quantity or delta');
      }

      if (!Number.isFinite(after)) {
        throw new Error('Invalid quantity value');
      }
      validateUnitQuantity(after, prod.allow_decimal, prod.unit_name, 'Available quantity');
      if (after < 0 && !settings.allow_negative_stock) {
        throw new Error(`Quantity cannot be negative for ${prod.name}`);
      }

      const change = roundQty(after - before);
      if (change !== 0) {
        await db.prepare("UPDATE products SET available_qty = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(
          after,
          id
        );
        await db.prepare(
          `INSERT INTO stock_movements (
            product_id, movement_type, reference_type, reference_id, reference_number,
            quantity_change, stock_before, stock_after, notes, created_by
          ) VALUES (?, 'adjustment', 'manual', ?, 'QTY', ?, ?, ?, ?, ?)`
        ).run(id, id, change, before, after, String(notes).trim(), req.user!.id);
      }

      return await db
        .prepare(
          `SELECT p.*, c.name as category_name, u.name as unit_name, u.symbol as unit_symbol
           FROM products p
           LEFT JOIN categories c ON c.id = p.category_id
           JOIN units u ON u.id = p.unit_id
           WHERE p.id = ?`
        )
        .get(id);
    });

    res.json(updated);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to update quantity';
    if (msg === 'NOT_FOUND') {
      res.status(404).json({ error: 'Product not found' });
      return;
    }
    res.status(400).json({ error: msg });
  }
});

export default router;

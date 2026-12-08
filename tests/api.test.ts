import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Duplex } from 'node:stream';
import type { Request, Response } from 'express';

process.env.DB_PATH = ':memory:';
process.env.JWT_SECRET = 'test-secret';

import { createApp } from '../backend/server/index';
import { closeDb, getDb, getPostgresSchemaSql, translatePostgresSql } from '../backend/server/db';
import { isUniqueConstraintError } from '../backend/server/utils/errors';
import vercelHandler from '../api/index';

let app: ReturnType<typeof createApp>;
let authCookie = '';

class MockSocket extends Duplex {
  public chunks: Buffer[] = [];
  _read() {}
  _write(chunk: Buffer | string, encoding: BufferEncoding, callback: () => void) {
    this.chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    callback();
  }
}

async function req<T = unknown>(
  urlPath: string,
  options: {
    method?: string;
    body?: string;
    headers?: Record<string, string>;
    dispatch?: (req: Request, res: Response) => void;
  } = {}
): Promise<{ status: number; data: T }> {
  const socket = new MockSocket();
  const incoming = new http.IncomingMessage(socket as unknown as import('node:net').Socket);
  incoming.method = options.method || 'GET';
  incoming.url = urlPath;
  incoming.headers = {
    host: 'localhost',
    ...(options.headers || {}),
  };
  if (options.body) {
    incoming.headers['content-type'] = 'application/json';
    incoming.headers['content-length'] = String(Buffer.byteLength(options.body));
  }
  if (authCookie) {
    incoming.headers['cookie'] = authCookie;
  }

  const res = new http.ServerResponse(incoming);
  const bodyChunks: Buffer[] = [];
  res.assignSocket(socket as unknown as import('node:net').Socket);

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  res.write = ((chunk: unknown, ...rest: unknown[]) => {
    if (chunk) bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    return (origWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
  }) as typeof res.write;

  const done = new Promise<{ status: number; data: T }>((resolve) => {
    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (chunk && typeof chunk !== 'function') {
        bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const rawSetCookie = res.getHeader('set-cookie');
      if (rawSetCookie) {
        const first = Array.isArray(rawSetCookie) ? rawSetCookie[0] : String(rawSetCookie);
        authCookie = first.split(';')[0];
      }
      const text = Buffer.concat(bodyChunks).toString('utf8');
      const data = text ? (JSON.parse(text) as T) : (null as T);
      resolve({ status: res.statusCode, data });
      return (origEnd as (...a: unknown[]) => http.ServerResponse)(chunk, ...rest);
    }) as typeof res.end;
  });

  (options.dispatch ?? app)(incoming as Request, res as Response);
  if (options.body) {
    incoming.push(options.body);
  }
  incoming.push(null);

  return done;
}

before(() => {
  app = createApp();
});

after(async () => {
  await closeDb();
});

test('1. Authentication protects routes and logs in owner', async () => {
  const unauth = await req('/api/catalog/products');
  assert.equal(unauth.status, 401);

  const login = await req<{ user: { username: string; role: string } }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'admin', password: 'admin123' }),
  });
  assert.equal(login.status, 200);
  assert.equal(login.data.user.username, 'admin');
  assert.equal(login.data.user.role, 'owner');
});

test('2. Default 15 measurement units exist and custom unit can be added', async () => {
  const settings = await req<{ shop_name: string }>('/api/settings');
  assert.equal(settings.data.shop_name, 'Asfaaq Traders');

  const res = await req<Array<{ name: string; symbol: string; allow_decimal: number }>>('/api/catalog/units');
  assert.equal(res.status, 200);
  const names = new Set(res.data.map((u) => u.name));
  for (const expected of [
    'Piece',
    'Feet',
    'Meter',
    'Centimeter',
    'Kilogram',
    'Gram',
    'Litre',
    'Millilitre',
    'Bag',
    'Box',
    'Packet',
    'Roll',
    'Sheet',
    'Square Feet',
    'Square Meter',
  ]) {
    assert.ok(names.has(expected), `Missing default unit: ${expected}`);
  }
  assert.equal(res.data.find((u) => u.name === 'Piece')?.allow_decimal, 0);

  const custom = await req<{ id: number; name: string }>('/api/catalog/units', {
    method: 'POST',
    body: JSON.stringify({ name: 'Bundle', symbol: 'bdl', allow_decimal: true }),
  });
  assert.equal(custom.status, 201);
  assert.equal(custom.data.name, 'Bundle');
});

test('3. Complete Product, Inventory, Purchase, POS Billing (Decimal), Credit, Return & Cancellation workflow', async () => {
  const unitsRes = await req<Array<{ id: number; name: string }>>('/api/catalog/units');
  const feetUnit = unitsRes.data.find((u) => u.name === 'Feet')!;
  const meterUnit = unitsRes.data.find((u) => u.name === 'Meter')!;

  const catRes = await req<{ id: number }>('/api/catalog/categories', {
    method: 'POST',
    body: JSON.stringify({ name: 'Plumbing & Electrical' }),
  });
  assert.equal(catRes.status, 201);

  // Create PVC Pipe with 100 Feet opening stock
  const pvcRes = await req<{ id: number; available_qty: number }>('/api/catalog/products', {
    method: 'POST',
    body: JSON.stringify({
      name: 'PVC Pipe 1 inch',
      product_code: 'PVC-01',
      category_id: catRes.data.id,
      unit_id: feetUnit.id,
      purchase_price: 18,
      selling_price: 25,
      opening_qty: 100,
      min_stock_alert: 15,
      gst_percent: 18,
    }),
  });
  assert.equal(pvcRes.status, 201);
  assert.equal(pvcRes.data.available_qty, 100);
  const pvcId = pvcRes.data.id;

  // Create Wire with 50 Meter opening stock
  const wireRes = await req<{ id: number; available_qty: number }>('/api/catalog/products', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Copper Wire',
      product_code: 'WIRE-01',
      category_id: catRes.data.id,
      unit_id: meterUnit.id,
      purchase_price: 10,
      selling_price: 15,
      opening_qty: 50,
      min_stock_alert: 10,
      gst_percent: 0,
    }),
  });
  assert.equal(wireRes.status, 201);
  const wireId = wireRes.data.id;

  const uncategorizedProduct = await req<{ id: number; category_id: number | null }>('/api/catalog/products', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Uncategorized Product',
      unit_id: feetUnit.id,
      selling_price: 10,
    }),
  });
  assert.equal(uncategorizedProduct.status, 201);
  assert.equal(uncategorizedProduct.data.category_id, null);

  const editedUncategorizedProduct = await req<{ category_id: number | null }>('/api/catalog/products/' + uncategorizedProduct.data.id, {
    method: 'PUT',
    body: JSON.stringify({
      name: 'Edited Uncategorized Product',
      unit_id: feetUnit.id,
      selling_price: 12,
    }),
  });
  assert.equal(editedUncategorizedProduct.status, 200);
  assert.equal(editedUncategorizedProduct.data.category_id, null);

  const invalidCategoryEdit = await req<{ error: string }>(`/api/catalog/products/${uncategorizedProduct.data.id}`, {
    method: 'PUT',
    body: JSON.stringify({
      name: 'Edited Uncategorized Product',
      unit_id: feetUnit.id,
      category_id: 999999,
    }),
  });
  assert.equal(invalidCategoryEdit.status, 400);
  assert.match(invalidCategoryEdit.data.error, /category does not exist/i);

  const removeUncategorizedProduct = await req<{ ok: boolean }>(`/api/catalog/products/${uncategorizedProduct.data.id}`, {
    method: 'DELETE',
  });
  assert.equal(removeUncategorizedProduct.status, 200);

  // Create Customer
  const custRes = await req<{ id: number }>('/api/parties/customers', {
    method: 'POST',
    body: JSON.stringify({ name: 'Ramesh Verma', phone: '9876543210', address: 'MG Road' }),
  });
  assert.equal(custRes.status, 201);
  const customerId = custRes.data.id;

  // Attempt overselling (should fail because negative stock is disabled)
  const badSale = await req<{ error: string }>('/api/sales', {
    method: 'POST',
    body: JSON.stringify({
      customer_id: customerId,
      items: [{ product_id: pvcId, quantity: 150 }],
    }),
  });
  assert.equal(badSale.status, 400);
  assert.match(badSale.data.error, /Insufficient stock/);

  // Create valid POS bill with decimal quantities (20.5 Feet PVC + 15.75 Meter Wire) and Partial Payment
  const idemKey = 'test-bill-1';
  const saleRes = await req<{
    id: number;
    invoice_number: string;
    subtotal: number;
    grand_total: number;
    paid_amount: number;
    balance_due: number;
    payment_status: string;
  }>('/api/sales', {
    method: 'POST',
    body: JSON.stringify({
      idempotency_key: idemKey,
      customer_id: customerId,
      discount_type: 'flat',
      discount_value: 0,
      gst_enabled: true,
      payment_method: 'Partial Payment',
      paid_amount: 500,
      items: [
        { product_id: pvcId, quantity: 20.5, selling_price: 25 },
        { product_id: wireId, quantity: 15.75, selling_price: 15 },
      ],
    }),
  });
  assert.equal(saleRes.status, 201);
  // 20.5 * 25 = 512.50 (+18% GST = 92.25) + 15.75 * 15 = 236.25 -> subtotal 748.75, grand_total 841.00
  assert.equal(saleRes.data.subtotal, 748.75);
  assert.equal(saleRes.data.grand_total, 841);
  assert.equal(saleRes.data.paid_amount, 500);
  assert.equal(saleRes.data.balance_due, 341);
  assert.equal(saleRes.data.payment_status, 'partial');

  // Duplicate submission with same idempotency_key must not double-deduct stock
  const dupSale = await req<{ id: number; duplicate_prevented?: boolean }>('/api/sales', {
    method: 'POST',
    body: JSON.stringify({
      idempotency_key: idemKey,
      customer_id: customerId,
      items: [{ product_id: pvcId, quantity: 20.5 }],
    }),
  });
  assert.equal(dupSale.status, 200);
  assert.equal(dupSale.data.id, saleRes.data.id);
  assert.equal(dupSale.data.duplicate_prevented, true);

  // Verify stock after sale: PVC = 100 - 20.5 = 79.5, Wire = 50 - 15.75 = 34.25
  const pvcAfterSale = await req<{ available_qty: number }>(`/api/catalog/products/${pvcId}`);
  assert.equal(pvcAfterSale.data.available_qty, 79.5);

  // Purchase 50 Feet of PVC from supplier -> stock becomes 129.5
  const supRes = await req<{ id: number }>('/api/parties/suppliers', {
    method: 'POST',
    body: JSON.stringify({ name: 'Apex Pipes Ltd', phone: '9999900000' }),
  });
  assert.equal(supRes.status, 201);

  const purRes = await req<{ id: number; total_amount: number; balance_due: number }>('/api/purchases', {
    method: 'POST',
    body: JSON.stringify({
      supplier_id: supRes.data.id,
      paid_amount: 400,
      items: [{ product_id: pvcId, quantity: 50, purchase_price: 18, gst_percent: 0 }],
    }),
  });
  assert.equal(purRes.status, 201);
  assert.equal(purRes.data.total_amount, 900);
  assert.equal(purRes.data.balance_due, 500);

  const pvcAfterPur = await req<{ available_qty: number }>(`/api/catalog/products/${pvcId}`);
  assert.equal(pvcAfterPur.data.available_qty, 129.5);

  // Customer returns 5.5 Feet of PVC -> stock becomes 129.5 + 5.5 = 135
  const retRes = await req<{ id: number; total_amount: number }>('/api/returns/sale', {
    method: 'POST',
    body: JSON.stringify({
      sale_id: saleRes.data.id,
      items: [{ product_id: pvcId, quantity: 5.5 }],
      reason: 'Excess pipe returned',
    }),
  });
  assert.equal(retRes.status, 201);

  const pvcAfterRet = await req<{ available_qty: number }>(`/api/catalog/products/${pvcId}`);
  assert.equal(pvcAfterRet.data.available_qty, 135);

  // Cancel the invoice -> must restore ONLY remaining unreturned qty (20.5 - 5.5 = 15 Feet PVC, 15.75 Meter Wire)
  const cancelRes = await req<{ status: string }>(`/api/sales/${saleRes.data.id}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ reason: 'Order cancelled' }),
  });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.data.status, 'cancelled');

  const pvcAfterCancel = await req<{ available_qty: number }>(`/api/catalog/products/${pvcId}`);
  assert.equal(pvcAfterCancel.data.available_qty, 150); // 135 + 15 = 150 (100 opening + 50 purchased!)

  const wireAfterCancel = await req<{ available_qty: number }>(`/api/catalog/products/${wireId}`);
  assert.equal(wireAfterCancel.data.available_qty, 50);

  // Dashboard & Reports endpoints succeed
  const dash = await req<{ total_products: number }>('/api/reports/dashboard');
  assert.equal(dash.status, 200);
  assert.equal(dash.data.total_products, 2);

  const rep = await req<{ profit: { gross_profit: number } }>('/api/reports/summary');
  assert.equal(rep.status, 200);
  assert.equal(typeof rep.data.profit.gross_profit, 'number');

  // Quick quantity update endpoint (delta and exact quantity)
  const deltaRes = await req<{ available_qty: number }>(`/api/catalog/products/${pvcId}/quantity`, {
    method: 'PATCH',
    body: JSON.stringify({ delta: 5.5 }),
  });
  assert.equal(deltaRes.status, 200);
  assert.equal(deltaRes.data.available_qty, 155.5);

  const exactRes = await req<{ available_qty: number }>(`/api/catalog/products/${pvcId}/quantity`, {
    method: 'PATCH',
    body: JSON.stringify({ quantity: 200 }),
  });
  assert.equal(exactRes.status, 200);
  assert.equal(exactRes.data.available_qty, 200);
});

test('4. Piece quantities must be whole numbers across stock and transactions', async () => {
  const unitsRes = await req<Array<{ id: number; name: string }>>('/api/catalog/units');
  const pieceUnit = unitsRes.data.find((u) => u.name === 'Piece')!;

  const fractionalProduct = await req<{ error: string }>('/api/catalog/products', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Fractional Piece Test',
      product_code: 'PIECE-FRACTIONAL',
      unit_id: pieceUnit.id,
      opening_qty: 1.5,
    }),
  });

  assert.equal(fractionalProduct.status, 400);
  assert.match(fractionalProduct.data.error, /whole number/);

  const product = await req<{ id: number }>('/api/catalog/products', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Whole Piece Test',
      product_code: 'PIECE-WHOLE',
      unit_id: pieceUnit.id,
      opening_qty: 5,
    }),
  });
  assert.equal(product.status, 201);

  const fractionalExactStock = await req<{ error: string }>(`/api/catalog/products/${product.data.id}/quantity`, {
    method: 'PATCH',
    body: JSON.stringify({ quantity: 4.5 }),
  });
  assert.equal(fractionalExactStock.status, 400);
  assert.match(fractionalExactStock.data.error, /whole number/);

  const adjustment = await req<{ error: string }>('/api/inventory/adjust', {
    method: 'POST',
    body: JSON.stringify({ product_id: product.data.id, quantity_change: 0.5 }),
  });
  assert.equal(adjustment.status, 400);
  assert.match(adjustment.data.error, /whole number/);

  const fractionalSale = await req<{ error: string }>('/api/sales', {
    method: 'POST',
    body: JSON.stringify({ items: [{ product_id: product.data.id, quantity: 0.5 }] }),
  });
  assert.equal(fractionalSale.status, 400);
  assert.match(fractionalSale.data.error, /whole number/);

  const sale = await req<{ id: number }>('/api/sales', {
    method: 'POST',
    body: JSON.stringify({ items: [{ product_id: product.data.id, quantity: 1 }] }),
  });
  assert.equal(sale.status, 201);

  const fractionalSaleReturn = await req<{ error: string }>('/api/returns/sale', {
    method: 'POST',
    body: JSON.stringify({
      sale_id: sale.data.id,
      items: [{ product_id: product.data.id, quantity: 0.5 }],
    }),
  });
  assert.equal(fractionalSaleReturn.status, 400);
  assert.match(fractionalSaleReturn.data.error, /whole number/);

  const supplier = await req<{ id: number }>('/api/parties/suppliers', {
    method: 'POST',
    body: JSON.stringify({ name: 'Whole Piece Supplier' }),
  });
  assert.equal(supplier.status, 201);

  const fractionalPurchase = await req<{ error: string }>('/api/purchases', {
    method: 'POST',
    body: JSON.stringify({
      supplier_id: supplier.data.id,
      items: [{ product_id: product.data.id, quantity: 0.5, purchase_price: 1 }],
    }),
  });
  assert.equal(fractionalPurchase.status, 400);
  assert.match(fractionalPurchase.data.error, /whole number/);

  const purchase = await req<{ id: number }>('/api/purchases', {
    method: 'POST',
    body: JSON.stringify({
      supplier_id: supplier.data.id,
      items: [{ product_id: product.data.id, quantity: 1, purchase_price: 1 }],
    }),
  });
  assert.equal(purchase.status, 201);

  const fractionalPurchaseReturn = await req<{ error: string }>('/api/returns/purchase', {
    method: 'POST',
    body: JSON.stringify({
      purchase_id: purchase.data.id,
      items: [{ product_id: product.data.id, quantity: 0.5 }],
    }),
  });
  assert.equal(fractionalPurchaseReturn.status, 400);
  assert.match(fractionalPurchaseReturn.data.error, /whole number/);
});

test('Vercel API rewrite forwards routed paths to Express', async () => {
  const response = await req<{ status: string }>('/api/index?path=health', {
    dispatch: vercelHandler,
  });
  assert.equal(response.status, 200);
  assert.equal(response.data.status, 'ok');
});

test('Unique constraint detection handles SQLite and PostgreSQL errors', () => {
  assert.equal(isUniqueConstraintError(new Error('UNIQUE constraint failed')), true);
  assert.equal(isUniqueConstraintError(Object.assign(new Error('duplicate key'), { code: '23505' })), true);
  assert.equal(isUniqueConstraintError(new Error('connection failed')), false);
});

test('PostgreSQL adapter translates query syntax and schema', () => {
  assert.equal(
    translatePostgresSql('INSERT OR IGNORE INTO units (name, symbol) VALUES (?, ?)', true),
    'INSERT INTO units (name, symbol) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING *'
  );
  assert.equal(
    translatePostgresSql('INSERT INTO archived_sales (sale_id, archived_by) VALUES (?, ?)', true),
    'INSERT INTO archived_sales (sale_id, archived_by) VALUES ($1, $2) RETURNING *'
  );
  assert.equal(
    translatePostgresSql(
      'INSERT INTO stock_movements (product_id, quantity_change) VALUES (?, ?)',
      true
    ),
    'INSERT INTO stock_movements (product_id, quantity_change) VALUES ($1, $2) RETURNING *'
  );
  assert.equal(
    translatePostgresSql(
      "SELECT json_group_array(json_object('id', id, 'name', name)) AS items FROM products WHERE name LIKE ?"
    ),
    "SELECT COALESCE(json_agg(json_build_object('id', id, 'name', name))::text, '[]') AS items FROM products WHERE name ILIKE $1"
  );
  assert.equal(
    translatePostgresSql("SELECT date(sale_date) FROM sales WHERE sale_date >= date('now', 'localtime', '-7 days')"),
    "SELECT CAST(sale_date AS DATE) FROM sales WHERE sale_date >= CURRENT_DATE - INTERVAL '7 days'"
  );

  const schema = getPostgresSchemaSql();
  assert.match(schema, /id SERIAL PRIMARY KEY/);
  assert.match(schema, /name CITEXT NOT NULL UNIQUE/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS archived_sales/);
  assert.doesNotMatch(schema, /AUTOINCREMENT|COLLATE NOCASE/);
});

test('Bills can be safely edited and permanently deleted with related records', async () => {
  const units = await req<Array<{ id: number; name: string }>>('/api/catalog/units');
  const piece = units.data.find((unit) => unit.name === 'Piece')!;
  const product = await req<{ id: number }>('/api/catalog/products', {
    method: 'POST',
    body: JSON.stringify({
      name: 'History Edit Test Product',
      product_code: 'HISTORY-EDIT-TEST',
      unit_id: piece.id,
      opening_qty: 10,
      selling_price: 10,
    }),
  });
  assert.equal(product.status, 201);

  const sale = await req<{ id: number; invoice_number: string }>('/api/sales', {
    method: 'POST',
    body: JSON.stringify({
      customer_name: 'History Edit Test Customer',
      payment_method: 'Cash',
      paid_amount: 20,
      gst_enabled: false,
      items: [{ product_id: product.data.id, quantity: 2, selling_price: 10 }],
    }),
  });
  assert.equal(sale.status, 201);

  const edited = await req<{ grand_total: number; balance_due: number; items: Array<{ quantity: number }> }>(
    `/api/sales/${sale.data.id}`,
    {
      method: 'PUT',
      body: JSON.stringify({
        customer_name: 'Updated Test Customer',
        discount_type: 'flat',
        discount_value: 2,
        gst_enabled: false,
        items: [{ product_id: product.data.id, quantity: 3, selling_price: 12 }],
      }),
    }
  );
  assert.equal(edited.status, 200);
  assert.equal(edited.data.grand_total, 34);
  assert.equal(edited.data.balance_due, 14);
  assert.equal(edited.data.items[0].quantity, 3);

  const stockAfterEdit = await req<{ available_qty: number }>(`/api/catalog/products/${product.data.id}`);
  assert.equal(stockAfterEdit.data.available_qty, 7);

  const insufficientEdit = await req<{ error: string }>(`/api/sales/${sale.data.id}`, {
    method: 'PUT',
    body: JSON.stringify({
      items: [{ product_id: product.data.id, quantity: 99, selling_price: 1 }],
    }),
  });
  assert.equal(insufficientEdit.status, 400);
  assert.match(insufficientEdit.data.error, /Insufficient stock/);
  const stockAfterRejectedEdit = await req<{ available_qty: number }>(`/api/catalog/products/${product.data.id}`);
  assert.equal(stockAfterRejectedEdit.data.available_qty, 7);

  const saleReturn = await req<{ id: number }>('/api/returns/sale', {
    method: 'POST',
    body: JSON.stringify({
      sale_id: sale.data.id,
      items: [{ product_id: product.data.id, quantity: 2 }],
    }),
  });
  assert.equal(saleReturn.status, 201);
  const linkedRefund = await getDb().prepare(
    "SELECT COUNT(*) as count FROM payments WHERE reference_type = 'refund' AND reference_id = ?"
  ).get<{ count: number }>(saleReturn.data.id);
  assert.equal(linkedRefund?.count, 1);
  const stockAfterReturn = await req<{ available_qty: number }>(`/api/catalog/products/${product.data.id}`);
  assert.equal(stockAfterReturn.data.available_qty, 9);

  const deleted = await req<{ deleted: boolean }>(`/api/sales/${sale.data.id}`, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.data.deleted, true);
  const stockAfterDelete = await req<{ available_qty: number }>(`/api/catalog/products/${product.data.id}`);
  assert.equal(stockAfterDelete.data.available_qty, 10);
  const deletedSale = await getDb().prepare('SELECT id FROM sales WHERE id = ?').get(sale.data.id);
  assert.equal(deletedSale, undefined);
  const remainingReturns = await getDb().prepare('SELECT COUNT(*) as count FROM returns WHERE sale_id = ?')
    .get<{ count: number }>(sale.data.id);
  assert.equal(remainingReturns?.count, 0);
  const remainingPayments = await getDb().prepare(
    "SELECT COUNT(*) as count FROM payments WHERE notes LIKE ?"
  ).get<{ count: number }>(`%${sale.data.invoice_number}%`);
  assert.equal(remainingPayments?.count, 0);
  const remainingSaleMovements = await getDb().prepare(
    "SELECT COUNT(*) as count FROM stock_movements WHERE reference_type = 'sale' AND reference_id = ?"
  ).get<{ count: number }>(sale.data.id);
  assert.equal(remainingSaleMovements?.count, 0);
  const remainingReturnMovements = await getDb().prepare(
    "SELECT COUNT(*) as count FROM stock_movements WHERE reference_type = 'return' AND reference_id = ?"
  ).get<{ count: number }>(saleReturn.data.id);
  assert.equal(remainingReturnMovements?.count, 0);
  const removedFromHistory = await req<Array<{ id: number }>>(
    `/api/sales?search=${encodeURIComponent(sale.data.invoice_number)}`
  );
  assert.equal(removedFromHistory.data.length, 0);

  const cancelledSale = await req<{ id: number }>('/api/sales', {
    method: 'POST',
    body: JSON.stringify({
      customer_name: 'Cancelled Delete Test Customer',
      payment_method: 'Cash',
      paid_amount: 10,
      gst_enabled: false,
      items: [{ product_id: product.data.id, quantity: 1, selling_price: 10 }],
    }),
  });
  assert.equal(cancelledSale.status, 201);
  const cancelled = await req(`/api/sales/${cancelledSale.data.id}/cancel`, {
    method: 'POST',
    body: JSON.stringify({ reason: 'Test cancellation', refund_method: 'Cash' }),
  });
  assert.equal(cancelled.status, 200);
  const stockAfterCancel = await req<{ available_qty: number }>(`/api/catalog/products/${product.data.id}`);
  assert.equal(stockAfterCancel.data.available_qty, 10);
  const cancellationRefund = await getDb().prepare(
    "SELECT COUNT(*) as count FROM payments WHERE notes = ?"
  ).get<{ count: number }>(`Refund on cancelled invoice ${cancelledSale.data.invoice_number}`);
  assert.equal(cancellationRefund?.count, 1);
  await getDb().prepare('INSERT INTO archived_sales (sale_id) VALUES (?)').run(cancelledSale.data.id);
  const legacyArchivedBill = await req<Array<{ id: number }>>(
    `/api/sales?search=${encodeURIComponent(cancelledSale.data.invoice_number)}`
  );
  assert.equal(legacyArchivedBill.data.length, 1);
  assert.equal(legacyArchivedBill.data[0].id, cancelledSale.data.id);

  const deletedCancelledSale = await req<{ deleted: boolean }>(
    `/api/sales/${cancelledSale.data.id}`,
    { method: 'DELETE' }
  );
  assert.equal(deletedCancelledSale.status, 200);
  assert.equal(deletedCancelledSale.data.deleted, true);
  const stockAfterCancelledDelete = await req<{ available_qty: number }>(`/api/catalog/products/${product.data.id}`);
  assert.equal(stockAfterCancelledDelete.data.available_qty, 10);
  const removedCancellationRefund = await getDb().prepare(
    "SELECT COUNT(*) as count FROM payments WHERE notes = ?"
  ).get<{ count: number }>(`Refund on cancelled invoice ${cancelledSale.data.invoice_number}`);
  assert.equal(removedCancellationRefund?.count, 0);
});

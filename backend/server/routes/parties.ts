import { Router } from 'express';
import { getDb, withTransaction } from '../db';
import { AuthRequest, requireAuth } from '../middleware/auth';
import { roundMoney, toPositiveNumber } from '../utils/math';

const router = Router();
router.use(requireAuth);

// --- CUSTOMERS ---
router.get('/customers', async (req, res) => {
  const { search = '', onlyOutstanding = 'false' } = req.query;
  const db = getDb();
  const term = String(search).trim();
  const params: string[] = [];
  let where = '';

  if (term) {
    where = 'WHERE (c.name LIKE ? OR c.phone LIKE ? OR c.whatsapp_number LIKE ?)';
    const like = `%${term}%`;
    params.push(like, like, like);
  }

  const rows = await db
    .prepare(
      `SELECT c.*,
              COALESCE((SELECT SUM(s.grand_total) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed'), 0) as total_purchases,
              COALESCE((SELECT SUM(s.paid_amount) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed'), 0) as total_payments,
              COALESCE((SELECT SUM(s.balance_due) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed'), 0) as outstanding_balance,
              (SELECT COUNT(*) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed') as invoice_count
       FROM customers c
       ${where}
       ORDER BY c.name ASC`
    )
    .all(...params) as Array<Record<string, unknown>>;

  const filtered =
    onlyOutstanding === 'true'
      ? rows.filter((r) => roundMoney(Number(r.outstanding_balance)) > 0)
      : rows;

  res.json(filtered);
});

router.get('/customers/:id', async (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const customer = await db
    .prepare(
      `SELECT c.*,
              COALESCE((SELECT SUM(s.grand_total) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed'), 0) as total_purchases,
              COALESCE((SELECT SUM(s.paid_amount) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed'), 0) as total_payments,
              COALESCE((SELECT SUM(s.balance_due) FROM sales s WHERE s.customer_id = c.id AND s.status = 'completed'), 0) as outstanding_balance
       FROM customers c WHERE c.id = ?`
    )
    .get(id);

  if (!customer) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }

  const invoices = await db
    .prepare('SELECT * FROM sales WHERE customer_id = ? ORDER BY id DESC')
    .all(id);

  const payments = await db
    .prepare("SELECT * FROM payments WHERE party_type = 'customer' AND party_id = ? ORDER BY id DESC")
    .all(id);

  const returns = await db
    .prepare("SELECT * FROM returns WHERE party_type = 'customer' AND party_id = ? ORDER BY id DESC")
    .all(id);

  res.json({ ...customer, invoices, payments, returns });
});

router.post('/customers', async (req, res) => {
  const { name, phone = '', whatsapp_number = '', address = '', gstin = '', notes = '' } = req.body ?? {};
  if (!name || !String(name).trim()) {
    res.status(400).json({ error: 'Customer name is required' });
    return;
  }
  const db = getDb();
  const result = await db
    .prepare(
      'INSERT INTO customers (name, phone, whatsapp_number, address, gstin, notes) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(
      String(name).trim(),
      String(phone).trim(),
      String(whatsapp_number || phone).trim(),
      String(address).trim(),
      String(gstin).trim(),
      String(notes).trim()
    );
  const row = await db.prepare('SELECT * FROM customers WHERE id = ?').get(result.lastInsertRowid);
  res.status(201).json(row);
});

router.put('/customers/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { name, phone = '', whatsapp_number = '', address = '', gstin = '', notes = '' } = req.body ?? {};
  if (!name || !String(name).trim()) {
    res.status(400).json({ error: 'Customer name is required' });
    return;
  }
  const db = getDb();
  const info = await db
    .prepare(
      `UPDATE customers
       SET name = ?, phone = ?, whatsapp_number = ?, address = ?, gstin = ?, notes = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    )
    .run(
      String(name).trim(),
      String(phone).trim(),
      String(whatsapp_number || phone).trim(),
      String(address).trim(),
      String(gstin).trim(),
      String(notes).trim(),
      id
    );
  if (info.changes === 0) {
    res.status(404).json({ error: 'Customer not found' });
    return;
  }
  res.json(await db.prepare('SELECT * FROM customers WHERE id = ?').get(id));
});

router.post('/customers/:id/payment', async (req: AuthRequest, res) => {
  const customerId = Number(req.params.id);
  const { amount, payment_method = 'Cash', notes = '' } = req.body ?? {};
  const db = getDb();

  try {
    const payAmt = roundMoney(toPositiveNumber(amount, 'Payment amount'));
    const result = await withTransaction(db, async () => {
      const cust = await db.prepare('SELECT id, name FROM customers WHERE id = ?').get(customerId) as
        | { id: number; name: string }
        | undefined;
      if (!cust) throw new Error('NOT_FOUND');

      const openInvoices = await db
        .prepare(
          `SELECT id, invoice_number, grand_total, paid_amount, balance_due
           FROM sales
           WHERE customer_id = ? AND status = 'completed' AND balance_due > 0
           ORDER BY id ASC`
        )
        .all(customerId) as Array<{
        id: number;
        invoice_number: string;
        grand_total: number;
        paid_amount: number;
        balance_due: number;
      }>;

      const totalDue = roundMoney(openInvoices.reduce((s, inv) => s + inv.balance_due, 0));
      if (totalDue <= 0) {
        throw new Error('This customer has no pending balance');
      }
      if (payAmt > roundMoney(totalDue + 0.01)) {
        throw new Error(`Amount exceeds total outstanding balance (₹${totalDue})`);
      }

      let remaining = payAmt;
      for (const inv of openInvoices) {
        if (remaining <= 0) break;
        const apply = roundMoney(Math.min(remaining, inv.balance_due));
        const newPaid = roundMoney(inv.paid_amount + apply);
        const newBalance = roundMoney(Math.max(0, inv.grand_total - newPaid));
        const newStatus = newBalance <= 0 ? 'paid' : 'partial';

        await db.prepare('UPDATE sales SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?').run(
          newPaid,
          newBalance,
          newStatus,
          inv.id
        );

        await db.prepare(
          `INSERT INTO payments (
            party_type, party_id, reference_type, reference_id,
            amount, payment_method, direction, notes, created_by
          ) VALUES ('customer', ?, 'sale', ?, ?, ?, 'in', ?, ?)`
        ).run(
          customerId,
          inv.id,
          apply,
          String(payment_method),
          String(notes || `Ledger payment applied to ${inv.invoice_number}`),
          req.user!.id
        );

        remaining = roundMoney(remaining - apply);
      }

      return { ok: true, applied: payAmt, remaining_balance: roundMoney(totalDue - payAmt) };
    });

    res.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Payment failed';
    if (msg === 'NOT_FOUND') {
      res.status(404).json({ error: 'Customer not found' });
      return;
    }
    res.status(400).json({ error: msg });
  }
});

// --- SUPPLIERS ---
router.get('/suppliers', async (req, res) => {
  const { search = '' } = req.query;
  const db = getDb();
  const term = String(search).trim();
  const params: string[] = [];
  let where = '';

  if (term) {
    where = 'WHERE (s.name LIKE ? OR s.phone LIKE ? OR s.gstin LIKE ?)';
    const like = `%${term}%`;
    params.push(like, like, like);
  }

  const rows = await db
    .prepare(
      `SELECT s.*,
              COALESCE((SELECT SUM(p.total_amount) FROM purchases p WHERE p.supplier_id = s.id AND p.status = 'completed'), 0) as total_purchases,
              COALESCE((SELECT SUM(p.paid_amount) FROM purchases p WHERE p.supplier_id = s.id AND p.status = 'completed'), 0) as total_payments,
              COALESCE((SELECT SUM(p.balance_due) FROM purchases p WHERE p.supplier_id = s.id AND p.status = 'completed'), 0) as outstanding_balance,
              (SELECT COUNT(*) FROM purchases p WHERE p.supplier_id = s.id AND p.status = 'completed') as purchase_count
       FROM suppliers s
       ${where}
       ORDER BY s.name ASC`
    )
    .all(...params);

  res.json(rows);
});

router.get('/suppliers/:id', async (req, res) => {
  const id = Number(req.params.id);
  const db = getDb();
  const supplier = await db
    .prepare(
      `SELECT s.*,
              COALESCE((SELECT SUM(p.total_amount) FROM purchases p WHERE p.supplier_id = s.id AND p.status = 'completed'), 0) as total_purchases,
              COALESCE((SELECT SUM(p.paid_amount) FROM purchases p WHERE p.supplier_id = s.id AND p.status = 'completed'), 0) as total_payments,
              COALESCE((SELECT SUM(p.balance_due) FROM purchases p WHERE p.supplier_id = s.id AND p.status = 'completed'), 0) as outstanding_balance
       FROM suppliers s WHERE s.id = ?`
    )
    .get(id);

  if (!supplier) {
    res.status(404).json({ error: 'Supplier not found' });
    return;
  }

  const purchases = await db
    .prepare('SELECT * FROM purchases WHERE supplier_id = ? ORDER BY id DESC')
    .all(id);
  const payments = await db
    .prepare("SELECT * FROM payments WHERE party_type = 'supplier' AND party_id = ? ORDER BY id DESC")
    .all(id);
  const returns = await db
    .prepare("SELECT * FROM returns WHERE party_type = 'supplier' AND party_id = ? ORDER BY id DESC")
    .all(id);

  res.json({ ...supplier, purchases, payments, returns });
});

router.post('/suppliers', async (req, res) => {
  const { name, phone = '', email = '', address = '', gstin = '', notes = '' } = req.body ?? {};
  if (!name || !String(name).trim()) {
    res.status(400).json({ error: 'Supplier name is required' });
    return;
  }
  const db = getDb();
  const result = await db
    .prepare('INSERT INTO suppliers (name, phone, email, address, gstin, notes) VALUES (?, ?, ?, ?, ?, ?)')
    .run(
      String(name).trim(),
      String(phone).trim(),
      String(email).trim(),
      String(address).trim(),
      String(gstin).trim(),
      String(notes).trim()
    );
  res.status(201).json(await db.prepare('SELECT * FROM suppliers WHERE id = ?').get(result.lastInsertRowid));
});

router.put('/suppliers/:id', async (req, res) => {
  const id = Number(req.params.id);
  const { name, phone = '', email = '', address = '', gstin = '', notes = '' } = req.body ?? {};
  if (!name || !String(name).trim()) {
    res.status(400).json({ error: 'Supplier name is required' });
    return;
  }
  const db = getDb();
  const info = await db
    .prepare(
      `UPDATE suppliers
       SET name = ?, phone = ?, email = ?, address = ?, gstin = ?, notes = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    )
    .run(
      String(name).trim(),
      String(phone).trim(),
      String(email).trim(),
      String(address).trim(),
      String(gstin).trim(),
      String(notes).trim(),
      id
    );
  if (info.changes === 0) {
    res.status(404).json({ error: 'Supplier not found' });
    return;
  }
  res.json(await db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id));
});

router.post('/suppliers/:id/payment', async (req: AuthRequest, res) => {
  const supplierId = Number(req.params.id);
  const { amount, payment_method = 'Cash', notes = '' } = req.body ?? {};
  const db = getDb();

  try {
    const payAmt = roundMoney(toPositiveNumber(amount, 'Payment amount'));
    const result = await withTransaction(db, async () => {
      const sup = await db.prepare('SELECT id FROM suppliers WHERE id = ?').get(supplierId);
      if (!sup) throw new Error('NOT_FOUND');

      const openPurchases = await db
        .prepare(
          `SELECT id, purchase_number, total_amount, paid_amount, balance_due
           FROM purchases
           WHERE supplier_id = ? AND status = 'completed' AND balance_due > 0
           ORDER BY id ASC`
        )
        .all(supplierId) as Array<{
        id: number;
        purchase_number: string;
        total_amount: number;
        paid_amount: number;
        balance_due: number;
      }>;

      const totalDue = roundMoney(openPurchases.reduce((s, p) => s + p.balance_due, 0));
      if (totalDue <= 0) {
        throw new Error('No pending supplier balance to settle');
      }
      if (payAmt > roundMoney(totalDue + 0.01)) {
        throw new Error(`Amount exceeds total supplier payable balance (₹${totalDue})`);
      }

      let remaining = payAmt;
      for (const pur of openPurchases) {
        if (remaining <= 0) break;
        const apply = roundMoney(Math.min(remaining, pur.balance_due));
        const newPaid = roundMoney(pur.paid_amount + apply);
        const newBalance = roundMoney(Math.max(0, pur.total_amount - newPaid));
        const newStatus = newBalance <= 0 ? 'paid' : 'partial';

        await db.prepare('UPDATE purchases SET paid_amount = ?, balance_due = ?, payment_status = ? WHERE id = ?').run(
          newPaid,
          newBalance,
          newStatus,
          pur.id
        );

        await db.prepare(
          `INSERT INTO payments (
            party_type, party_id, reference_type, reference_id,
            amount, payment_method, direction, notes, created_by
          ) VALUES ('supplier', ?, 'purchase', ?, ?, ?, 'out', ?, ?)`
        ).run(
          supplierId,
          pur.id,
          apply,
          String(payment_method),
          String(notes || `Supplier payment applied to ${pur.purchase_number}`),
          req.user!.id
        );

        remaining = roundMoney(remaining - apply);
      }

      return { ok: true, applied: payAmt, remaining_balance: roundMoney(totalDue - payAmt) };
    });

    res.json(result);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Payment failed';
    if (msg === 'NOT_FOUND') {
      res.status(404).json({ error: 'Supplier not found' });
      return;
    }
    res.status(400).json({ error: msg });
  }
});

export default router;

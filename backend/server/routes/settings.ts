import { Router } from 'express';
import fs from 'node:fs';
import multer from 'multer';
import { getDb, getDbPath } from '../db';
import { requireAuth, requireOwner } from '../middleware/auth';
import { roundMoney, roundQty, toNonNegativeNumber } from '../utils/math';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('image/')) cb(null, true);
    else cb(new Error('Only image files are allowed'));
  },
});

router.get('/', requireAuth, async (_req, res) => {
  const db = getDb();
  const row = await db
    .prepare(
      `SELECT s.*, u.name as default_unit_name, u.symbol as default_unit_symbol
       FROM settings s
       LEFT JOIN units u ON u.id = s.default_unit_id
       WHERE s.id = 1`
    )
    .get();
  res.json(row);
});

router.put('/', requireAuth, requireOwner, async (req, res) => {
  const body = req.body ?? {};
  const db = getDb();
  const existing = await db.prepare('SELECT * FROM settings WHERE id = 1').get() as Record<string, unknown>;

  try {
    const defaultGstPct = roundMoney(
      toNonNegativeNumber(body.default_gst_percent ?? existing.default_gst_percent, 'Default GST %')
    );
    const nextInvoice = Math.max(1, Math.floor(Number(body.next_invoice_number ?? existing.next_invoice_number)));
    const nextPurchase = Math.max(1, Math.floor(Number(body.next_purchase_number ?? existing.next_purchase_number)));
    const lowStockThreshold = roundQty(
      toNonNegativeNumber(body.low_stock_threshold ?? existing.low_stock_threshold, 'Low stock threshold')
    );

    const printFmt = ['a4', '80mm', '58mm'].includes(String(body.default_print_format))
      ? String(body.default_print_format)
      : String(existing.default_print_format);

    await db.prepare(
      `UPDATE settings SET
         shop_name = ?,
         shop_logo = ?,
         shop_address = ?,
         shop_phone = ?,
         shop_email = ?,
         gstin = ?,
         default_gst_enabled = ?,
         default_gst_percent = ?,
         invoice_prefix = ?,
         next_invoice_number = ?,
         purchase_prefix = ?,
         next_purchase_number = ?,
         currency_symbol = ?,
         currency_code = ?,
         default_unit_id = ?,
         low_stock_threshold = ?,
         allow_negative_stock = ?,
         allow_rate_edit_in_pos = ?,
         invoice_footer = ?,
         terms_and_conditions = ?,
         default_print_format = ?,
         whatsapp_country_code = ?,
         updated_at = datetime('now', 'localtime')
       WHERE id = 1`
    ).run(
      String(body.shop_name ?? existing.shop_name).trim(),
      String(body.shop_logo ?? existing.shop_logo ?? '').trim(),
      String(body.shop_address ?? existing.shop_address).trim(),
      String(body.shop_phone ?? existing.shop_phone).trim(),
      String(body.shop_email ?? existing.shop_email ?? '').trim(),
      String(body.gstin ?? existing.gstin ?? '').trim(),
      body.default_gst_enabled === false || body.default_gst_enabled === 0 ? 0 : 1,
      defaultGstPct,
      String(body.invoice_prefix ?? existing.invoice_prefix).trim() || 'INV',
      nextInvoice,
      String(body.purchase_prefix ?? existing.purchase_prefix).trim() || 'PUR',
      nextPurchase,
      String(body.currency_symbol ?? existing.currency_symbol).trim() || '₹',
      String(body.currency_code ?? existing.currency_code).trim() || 'INR',
      body.default_unit_id ? Number(body.default_unit_id) : ((existing.default_unit_id as number | null) ?? null),
      lowStockThreshold,
      body.allow_negative_stock ? 1 : 0,
      body.allow_rate_edit_in_pos === false || body.allow_rate_edit_in_pos === 0 ? 0 : 1,
      String(body.invoice_footer ?? existing.invoice_footer).trim(),
      String(body.terms_and_conditions ?? existing.terms_and_conditions).trim(),
      printFmt,
      String(body.whatsapp_country_code ?? existing.whatsapp_country_code ?? '91').replace(/\D/g, '') || '91'
    );

    const updated = await db.prepare('SELECT * FROM settings WHERE id = 1').get();
    res.json(updated);
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update settings' });
  }
});

router.post('/logo', requireAuth, requireOwner, upload.single('logo'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'No image file uploaded' });
    return;
  }
  const logoUrl = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
  const db = getDb();
  await db.prepare("UPDATE settings SET shop_logo = ?, updated_at = datetime('now', 'localtime') WHERE id = 1").run(logoUrl);
  res.json({ shop_logo: logoUrl });
});

router.get('/backup', requireAuth, requireOwner, async (_req, res) => {
  const db = getDb();
  if (db.isPostgres()) {
    const tableNames = [
      'users',
      'categories',
      'units',
      'products',
      'suppliers',
      'customers',
      'purchases',
      'purchase_items',
      'sales',
      'sale_items',
      'payments',
      'stock_movements',
      'returns',
      'return_items',
      'expenses',
      'settings',
    ];
    const tables: Record<string, unknown[]> = {};
    for (const table of tableNames) {
      tables[table] = await db.prepare(`SELECT * FROM ${table} ORDER BY id`).all();
    }
    const stamp = new Date().toISOString().slice(0, 10);
    res
      .type('application/json')
      .attachment(`asfaaq-traders-backup-${stamp}.json`)
      .send(JSON.stringify({ exported_at: new Date().toISOString(), tables }));
    return;
  }

  const dbPath = getDbPath();
  if (dbPath === ':memory:' || !fs.existsSync(dbPath)) {
    res.status(404).json({ error: 'Database file not available for download' });
    return;
  }
  await db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  const stamp = new Date().toISOString().slice(0, 10);
  res.download(dbPath, `hardware-shop-backup-${stamp}.db`);
});

export default router;

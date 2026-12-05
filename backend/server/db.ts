import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { Pool, neonConfig } from '@neondatabase/serverless';
import type { PoolClient } from '@neondatabase/serverless';
import ws from 'ws';

export interface RunResult {
  changes: number;
  lastInsertRowid: number | bigint | null;
}

export interface Database {
  prepare(sql: string): {
    get<T = Record<string, unknown>>(...params: unknown[]): Promise<T | undefined>;
    all<T = Record<string, unknown>>(...params: unknown[]): Promise<T[]>;
    run(...params: unknown[]): Promise<RunResult>;
  };
  exec(sql: string): Promise<void>;
  transaction<T>(fn: () => T | Promise<T>): Promise<T>;
  close(): Promise<void>;
  isPostgres(): boolean;
}

let dbInstance: AppDatabase | null = null;

export function getDbPath(): string {
  return process.env.DB_PATH || path.resolve(__dirname, '..', 'data', 'hardware_shop.db');
}

export function getDb(): Database {
  if (!dbInstance) {
    if (process.env.VERCEL && !process.env.DATABASE_URL) {
      throw new Error('DATABASE_URL must be configured for Vercel deployments');
    }
    dbInstance = new AppDatabase(process.env.DATABASE_URL || null, getDbPath());
  }
  return dbInstance;
}

export async function closeDb(): Promise<void> {
  if (dbInstance) {
    await dbInstance.close();
    dbInstance = null;
  }
}

export function withTransaction<T>(db: Database, fn: () => T | Promise<T>): Promise<T> {
  return db.transaction(fn);
}

class AppDatabase implements Database {
  private readonly postgres: Pool | null;
  private sqlite: DatabaseSync | null = null;
  private initialized: Promise<void> | null = null;
  private readonly postgresTransaction = new AsyncLocalStorage<PoolClient>();
  private readonly sqliteTransaction = new AsyncLocalStorage<boolean>();
  private sqliteQueue: Promise<void> = Promise.resolve();

  constructor(private readonly databaseUrl: string | null, private readonly dbPath: string) {
    if (databaseUrl) {
      neonConfig.webSocketConstructor = ws;
      this.postgres = new Pool({ connectionString: databaseUrl, max: 1, connectionTimeoutMillis: 10000 });
    } else {
      this.postgres = null;
    }
  }

  isPostgres(): boolean {
    return this.postgres !== null;
  }

  prepare(sql: string) {
    return {
      get: <T = Record<string, unknown>>(...params: unknown[]) => this.query<T>('get', sql, params),
      all: <T = Record<string, unknown>>(...params: unknown[]) => this.query<T[]>('all', sql, params),
      run: (...params: unknown[]) => this.query<RunResult>('run', sql, params),
    };
  }

  async exec(sql: string): Promise<void> {
    await this.ensureInitialized();
    if (this.sqlite) {
      await this.withSqliteLock(() => this.sqlite!.exec(sql));
      return;
    }
    await this.runPostgresQuery(sql, []);
  }

  async transaction<T>(fn: () => T | Promise<T>): Promise<T> {
    await this.ensureInitialized();
    if (this.sqlite) {
      return this.withSqliteLock(async () => {
        this.sqlite!.exec('BEGIN IMMEDIATE');
        try {
          const result = await this.sqliteTransaction.run(true, fn);
          this.sqlite!.exec('COMMIT');
          return result;
        } catch (err) {
          try {
            this.sqlite!.exec('ROLLBACK');
          } catch {
            // Ignore rollback failures after a failed transaction.
          }
          throw err;
        }
      });
    }

    const client = await this.postgres!.connect();
    try {
      await client.query('BEGIN');
      return await this.postgresTransaction.run(client, async () => {
        try {
          const result = await fn();
          await client.query('COMMIT');
          return result;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      });
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    if (this.postgres) {
      await this.postgres.end();
    }
    if (this.sqlite) {
      this.sqlite.close();
      this.sqlite = null;
    }
  }

  private async query<T>(mode: 'get' | 'all' | 'run', sql: string, params: unknown[]): Promise<T> {
    await this.ensureInitialized();
    if (this.sqlite) {
      const execute = () => {
        const statement = this.sqlite!.prepare(sql);
        if (mode === 'get') return statement.get(...(params as SQLInputValue[])) as T;
        if (mode === 'all') return statement.all(...(params as SQLInputValue[])) as T;
        const result = statement.run(...(params as SQLInputValue[]));
        return { changes: Number(result.changes), lastInsertRowid: result.lastInsertRowid } as T;
      };
      return this.sqliteTransaction.getStore() ? execute() : this.withSqliteLock(execute);
    }

    const result = await this.runPostgresQuery(sql, params, mode === 'run');
    if (mode === 'get') return result.rows[0] as T;
    if (mode === 'all') return result.rows as T;
    return {
      changes: result.rowCount ?? 0,
      lastInsertRowid: result.rows[0]?.id === undefined ? null : Number(result.rows[0].id),
    } as T;
  }

  private async runPostgresQuery(sql: string, params: unknown[], returningId = false) {
    const query = translatePostgresSql(sql, returningId);
    const client = this.postgresTransaction.getStore() ?? this.postgres!;
    return client.query(query, params);
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.initialized) this.initialized = this.initialize();
    await this.initialized;
  }

  private async initialize(): Promise<void> {
    if (this.postgres) {
      await this.postgres.query('CREATE EXTENSION IF NOT EXISTS citext');
      for (const statement of postgresSchemaSql.split(';').map((part) => part.trim()).filter(Boolean)) {
        await this.postgres.query(statement);
      }
      await seedPostgresDefaults(this.postgres);
      return;
    }

    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    this.sqlite = new DatabaseSync(this.dbPath);
    this.sqlite.exec('PRAGMA journal_mode = WAL;');
    this.sqlite.exec('PRAGMA foreign_keys = ON;');
    this.sqlite.exec('PRAGMA busy_timeout = 5000;');
    initializeSchema(this.sqlite);
    seedDefaults(this.sqlite);
  }

  private async withSqliteLock<T>(fn: () => T | Promise<T>): Promise<T> {
    const previous = this.sqliteQueue;
    let release!: () => void;
    this.sqliteQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

export function translatePostgresSql(sql: string, returningId = false): string {
  let query = sql.trim().replace(/;$/, '');
  const ignoreConflicts = /^INSERT OR IGNORE INTO\b/i.test(query);
  query = query.replace(/^INSERT OR IGNORE INTO\b/i, 'INSERT INTO');

  query = query
    .replace(/datetime\(\s*'now'\s*,\s*'localtime'\s*\)/gi, "to_char(CURRENT_TIMESTAMP, 'YYYY-MM-DD HH24:MI:SS')")
    .replace(/date\(\s*'now'\s*,\s*'localtime'\s*,\s*'-(\d+)\s+(days?|months?|years?)'\s*\)/gi, "CURRENT_DATE - INTERVAL '$1 $2'")
    .replace(/date\(\s*'now'\s*,\s*'localtime'\s*\)/gi, 'CURRENT_DATE')
    .replace(/strftime\('%Y-W%W',\s*([^)]+)\)/gi, `to_char(date_trunc('week', CAST($1 AS DATE)), 'IYYY-"W"IW')`)
    .replace(/strftime\('%Y-%m',\s*([^)]+)\)/gi, "to_char(CAST($1 AS DATE), 'YYYY-MM')")
    .replace(/strftime\('%Y',\s*([^)]+)\)/gi, "to_char(CAST($1 AS DATE), 'YYYY')")
    .replace(
      /json_group_array\(json_object\(([\s\S]*?)\)\)/gi,
      "COALESCE(json_agg(json_build_object($1))::text, '[]')"
    )
    .replace(/date\(([^()]+)\)/gi, 'CAST($1 AS DATE)')
    .replace(/\bLIKE\b/gi, 'ILIKE');

  query = replaceQuestionMarks(query);

  if (ignoreConflicts && !/\bON CONFLICT\b/i.test(query)) {
    query += ' ON CONFLICT DO NOTHING';
  }
  if (returningId && /^INSERT\b/i.test(query) && !/\bRETURNING\b/i.test(query)) {
    query += ' RETURNING id';
  }
  return query;
}

function replaceQuestionMarks(sql: string): string {
  let result = '';
  let parameterIndex = 0;
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];
    if (quote) {
      result += char;
      if (char === quote) {
        if (sql[i + 1] === quote) {
          result += sql[i + 1];
          i += 1;
        } else {
          quote = null;
        }
      }
    } else if (char === "'" || char === '"') {
      quote = char;
      result += char;
    } else if (char === '?') {
      parameterIndex += 1;
      result += `$${parameterIndex}`;
    } else {
      result += char;
    }
  }
  return result;
}

function initializeSchema(db: DatabaseSync): void {
  db.exec(getSchemaSql());
}

function getSchemaSql(): string {
  return `
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'staff')),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      description TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      symbol TEXT NOT NULL,
      allow_decimal INTEGER NOT NULL DEFAULT 1,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_code TEXT NOT NULL UNIQUE COLLATE NOCASE,
      barcode TEXT DEFAULT '' COLLATE NOCASE,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      unit_id INTEGER NOT NULL REFERENCES units(id) ON DELETE RESTRICT,
      purchase_price REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      opening_qty REAL NOT NULL DEFAULT 0,
      available_qty REAL NOT NULL DEFAULT 0,
      min_stock_alert REAL NOT NULL DEFAULT 5,
      gst_percent REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
    CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
    CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      email TEXT DEFAULT '',
      address TEXT DEFAULT '',
      gstin TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      whatsapp_number TEXT DEFAULT '',
      address TEXT DEFAULT '',
      gstin TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);

    CREATE TABLE IF NOT EXISTS purchases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_number TEXT NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT,
      supplier_invoice_no TEXT DEFAULT '',
      purchase_date TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      subtotal REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      gst_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      balance_due REAL NOT NULL DEFAULT 0,
      payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'partial', 'unpaid')),
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'cancelled')),
      notes TEXT DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS purchase_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      purchase_id INTEGER NOT NULL REFERENCES purchases(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      product_name TEXT NOT NULL,
      unit_name TEXT NOT NULL,
      unit_symbol TEXT NOT NULL,
      quantity REAL NOT NULL,
      purchase_price REAL NOT NULL,
      gst_percent REAL NOT NULL DEFAULT 0,
      gst_amount REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      idempotency_key TEXT UNIQUE,
      customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
      customer_name TEXT NOT NULL DEFAULT 'Walk-in Customer',
      customer_phone TEXT DEFAULT '',
      sale_date TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      subtotal REAL NOT NULL DEFAULT 0,
      discount_type TEXT NOT NULL DEFAULT 'flat' CHECK (discount_type IN ('flat', 'percent')),
      discount_value REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      gst_enabled INTEGER NOT NULL DEFAULT 1,
      gst_amount REAL NOT NULL DEFAULT 0,
      grand_total REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      balance_due REAL NOT NULL DEFAULT 0,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      payment_status TEXT NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'partial', 'unpaid')),
      status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'cancelled')),
      cancel_reason TEXT DEFAULT '',
      cancelled_at TEXT,
      notes TEXT DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
    CREATE INDEX IF NOT EXISTS idx_sales_customer ON sales(customer_id);

    CREATE TABLE IF NOT EXISTS archived_sales (
      sale_id INTEGER PRIMARY KEY REFERENCES sales(id) ON DELETE CASCADE,
      archived_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      archived_by INTEGER REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      product_name TEXT NOT NULL,
      product_code TEXT NOT NULL,
      unit_name TEXT NOT NULL,
      unit_symbol TEXT NOT NULL,
      quantity REAL NOT NULL,
      purchase_price_snapshot REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL,
      gst_percent REAL NOT NULL DEFAULT 0,
      gst_amount REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      party_type TEXT NOT NULL CHECK (party_type IN ('customer', 'supplier')),
      party_id INTEGER NOT NULL,
      reference_type TEXT NOT NULL CHECK (reference_type IN ('sale', 'purchase', 'ledger', 'refund')),
      reference_id INTEGER,
      payment_date TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
      notes TEXT DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_payments_party ON payments(party_type, party_id);

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      movement_type TEXT NOT NULL CHECK (
        movement_type IN ('opening', 'purchase', 'sale', 'sale_cancel', 'sale_return', 'purchase_return', 'purchase_cancel', 'adjustment')
      ),
      reference_type TEXT DEFAULT '',
      reference_id INTEGER,
      reference_number TEXT DEFAULT '',
      quantity_change REAL NOT NULL,
      stock_before REAL NOT NULL,
      stock_after REAL NOT NULL,
      notes TEXT DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON stock_movements(product_id, created_at);

    CREATE TABLE IF NOT EXISTS returns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_number TEXT NOT NULL UNIQUE,
      return_type TEXT NOT NULL CHECK (return_type IN ('sale_return', 'purchase_return', 'sale_cancel')),
      sale_id INTEGER REFERENCES sales(id) ON DELETE RESTRICT,
      purchase_id INTEGER REFERENCES purchases(id) ON DELETE RESTRICT,
      party_type TEXT CHECK (party_type IN ('customer', 'supplier')),
      party_id INTEGER,
      return_date TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      total_amount REAL NOT NULL DEFAULT 0,
      refund_amount REAL NOT NULL DEFAULT 0,
      refund_method TEXT DEFAULT 'Cash',
      refund_status TEXT NOT NULL DEFAULT 'refunded' CHECK (refund_status IN ('refunded', 'adjusted', 'pending')),
      reason TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'confirmed',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS return_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      return_id INTEGER NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
      product_name TEXT NOT NULL,
      unit_symbol TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_price REAL NOT NULL,
      gst_amount REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      amount REAL NOT NULL,
      expense_date TEXT NOT NULL DEFAULT (date('now', 'localtime')),
      payment_method TEXT NOT NULL DEFAULT 'Cash',
      notes TEXT DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      shop_name TEXT NOT NULL DEFAULT 'Asfaaq Traders',
      shop_logo TEXT DEFAULT '',
      shop_address TEXT NOT NULL DEFAULT 'Main Market Road',
      shop_phone TEXT NOT NULL DEFAULT '',
      shop_email TEXT DEFAULT '',
      gstin TEXT DEFAULT '',
      default_gst_enabled INTEGER NOT NULL DEFAULT 1,
      default_gst_percent REAL NOT NULL DEFAULT 18,
      invoice_prefix TEXT NOT NULL DEFAULT 'INV',
      next_invoice_number INTEGER NOT NULL DEFAULT 1001,
      purchase_prefix TEXT NOT NULL DEFAULT 'PUR',
      next_purchase_number INTEGER NOT NULL DEFAULT 1001,
      currency_symbol TEXT NOT NULL DEFAULT '₹',
      currency_code TEXT NOT NULL DEFAULT 'INR',
      default_unit_id INTEGER REFERENCES units(id),
      low_stock_threshold REAL NOT NULL DEFAULT 5,
      allow_negative_stock INTEGER NOT NULL DEFAULT 0,
      allow_rate_edit_in_pos INTEGER NOT NULL DEFAULT 1,
      invoice_footer TEXT NOT NULL DEFAULT 'Thank you for your business!',
      terms_and_conditions TEXT NOT NULL DEFAULT 'Goods once sold can be returned within 7 days with original bill.',
      default_print_format TEXT NOT NULL DEFAULT 'a4' CHECK (default_print_format IN ('a4', '80mm', '58mm')),
      whatsapp_country_code TEXT NOT NULL DEFAULT '91',
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
  `;
}

const postgresSchemaSql = getSchemaSql()
  .replace(/INTEGER PRIMARY KEY AUTOINCREMENT/g, 'SERIAL PRIMARY KEY')
  .replace(/\bREAL\b/g, 'DOUBLE PRECISION')
  .replace(/datetime\(\s*'now'\s*,\s*'localtime'\s*\)/gi, "to_char(CURRENT_TIMESTAMP, 'YYYY-MM-DD HH24:MI:SS')")
  .replace(/date\(\s*'now'\s*,\s*'localtime'\s*\)/gi, "to_char(CURRENT_DATE, 'YYYY-MM-DD')")
  .split('\n')
  .map((line) =>
    line.includes('COLLATE NOCASE') ? line.replace(/\bTEXT\b/, 'CITEXT').replace(/\s+COLLATE NOCASE\b/, '') : line
  )
  .join('\n');

export function getPostgresSchemaSql(): string {
  return postgresSchemaSql;
}

function seedDefaults(db: DatabaseSync): void {
  const userCount = (db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }).cnt;
  if (userCount === 0) {
    const hash = bcrypt.hashSync('admin123', 10);
    db.prepare(
      'INSERT INTO users (username, full_name, password_hash, role) VALUES (?, ?, ?, ?)'
    ).run('admin', 'Shop Owner', hash, 'owner');
  }

  const defaultUnits: Array<[string, string, number]> = [
    ['Piece', 'pcs', 0],
    ['Feet', 'ft', 1],
    ['Meter', 'm', 1],
    ['Centimeter', 'cm', 1],
    ['Kilogram', 'kg', 1],
    ['Gram', 'g', 1],
    ['Litre', 'L', 1],
    ['Millilitre', 'ml', 1],
    ['Bag', 'bag', 1],
    ['Box', 'box', 1],
    ['Packet', 'pkt', 1],
    ['Roll', 'roll', 1],
    ['Sheet', 'sheet', 1],
    ['Square Feet', 'sqft', 1],
    ['Square Meter', 'sqm', 1],
  ];

  const insertUnit = db.prepare(
    'INSERT OR IGNORE INTO units (name, symbol, allow_decimal, is_default) VALUES (?, ?, ?, 1)'
  );
  for (const [name, symbol, allowDecimal] of defaultUnits) {
    insertUnit.run(name, symbol, allowDecimal);
  }
  db.prepare("UPDATE units SET allow_decimal = 0 WHERE name = 'Piece' AND is_default = 1").run();

  const settingsCount = (db.prepare('SELECT COUNT(*) as cnt FROM settings').get() as { cnt: number }).cnt;
  if (settingsCount === 0) {
    const pieceUnit = db.prepare("SELECT id FROM units WHERE name = 'Piece'").get() as { id: number } | undefined;
    db.prepare('INSERT INTO settings (id, default_unit_id) VALUES (1, ?)').run(pieceUnit?.id ?? null);
  }
  db.prepare(
    "UPDATE settings SET shop_name = 'Asfaaq Traders' WHERE id = 1 AND shop_name = 'My Hardware & Sanitary Store'"
  ).run();
}

async function seedPostgresDefaults(pool: Pool): Promise<void> {
  const userCount = Number((await pool.query('SELECT COUNT(*) as cnt FROM users')).rows[0].cnt);
  if (userCount === 0) {
    const username = process.env.INITIAL_OWNER_USERNAME?.trim() || 'admin';
    const fullName = process.env.INITIAL_OWNER_NAME?.trim() || 'Asfaaq Traders Owner';
    const password = process.env.INITIAL_OWNER_PASSWORD;
    if (!password || password.length < 12) {
      throw new Error('Set INITIAL_OWNER_PASSWORD to a password with at least 12 characters before using the Neon database');
    }
    const hash = bcrypt.hashSync(password, 10);
    await pool.query(
      'INSERT INTO users (username, full_name, password_hash, role) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [username, fullName, hash, 'owner']
    );
  }

  const defaultUnits: Array<[string, string, number]> = [
    ['Piece', 'pcs', 0],
    ['Feet', 'ft', 1],
    ['Meter', 'm', 1],
    ['Centimeter', 'cm', 1],
    ['Kilogram', 'kg', 1],
    ['Gram', 'g', 1],
    ['Litre', 'L', 1],
    ['Millilitre', 'ml', 1],
    ['Bag', 'bag', 1],
    ['Box', 'box', 1],
    ['Packet', 'pkt', 1],
    ['Roll', 'roll', 1],
    ['Sheet', 'sheet', 1],
    ['Square Feet', 'sqft', 1],
    ['Square Meter', 'sqm', 1],
  ];

  for (const [name, symbol, allowDecimal] of defaultUnits) {
    await pool.query(
      'INSERT INTO units (name, symbol, allow_decimal, is_default) VALUES ($1, $2, $3, 1) ON CONFLICT (name) DO NOTHING',
      [name, symbol, allowDecimal]
    );
  }
  await pool.query("UPDATE units SET allow_decimal = 0 WHERE name = 'Piece' AND is_default = 1");

  const settingsCount = Number((await pool.query('SELECT COUNT(*) as cnt FROM settings')).rows[0].cnt);
  if (settingsCount === 0) {
    const pieceUnit = await pool.query("SELECT id FROM units WHERE name = 'Piece'");
    await pool.query(
      'INSERT INTO settings (id, default_unit_id) VALUES (1, $1) ON CONFLICT DO NOTHING',
      [pieceUnit.rows[0]?.id ?? null]
    );
  }
  await pool.query(
    "UPDATE settings SET shop_name = 'Asfaaq Traders' WHERE id = 1 AND shop_name = 'My Hardware & Sanitary Store'"
  );
}

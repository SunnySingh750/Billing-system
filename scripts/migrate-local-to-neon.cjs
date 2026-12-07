'use strict';

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const { DatabaseSync } = require('node:sqlite');
const dotenv = require('dotenv');
const { Pool, neonConfig } = require('@neondatabase/serverless');
const ws = require('ws');

const root = path.resolve(__dirname, '..');
const sourceEnvPath = path.join(root, 'backend', '.env');
const sourceEnv = fs.existsSync(sourceEnvPath)
  ? dotenv.parse(fs.readFileSync(sourceEnvPath, 'utf8'))
  : {};
const configuredSourcePath = process.env.LOCAL_DB_PATH || sourceEnv.DB_PATH || './data/hardware_shop.db';
const sourcePath = path.isAbsolute(configuredSourcePath)
  ? configuredSourcePath
  : path.resolve(root, 'backend', configuredSourcePath);

const tables = [
  'categories',
  'units',
  'suppliers',
  'customers',
  'products',
  'purchases',
  'purchase_items',
  'sales',
  'sale_items',
  'payments',
  'stock_movements',
  'returns',
  'return_items',
  'archived_sales',
  'expenses',
  'settings',
];

const targetCheckTables = [
  'categories',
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
  'archived_sales',
  'expenses',
];

const deleteOrder = [
  'archived_sales',
  'return_items',
  'returns',
  'sale_items',
  'purchase_items',
  'payments',
  'stock_movements',
  'expenses',
  'purchases',
  'sales',
  'products',
  'customers',
  'suppliers',
  'categories',
  'settings',
  'units',
];

const insertOrder = [
  'categories',
  'units',
  'suppliers',
  'customers',
  'products',
  'purchases',
  'purchase_items',
  'sales',
  'sale_items',
  'payments',
  'stock_movements',
  'returns',
  'return_items',
  'archived_sales',
  'expenses',
  'settings',
];

const serialTables = [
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
];

const authorColumns = {
  purchases: ['created_by'],
  sales: ['created_by'],
  payments: ['created_by'],
  stock_movements: ['created_by'],
  returns: ['created_by'],
  archived_sales: ['archived_by'],
  expenses: ['created_by'],
};

function quoteIdentifier(identifier) {
  if (!/^[a-z_][a-z0-9_]*$/i.test(identifier)) {
    throw new Error(`Unexpected database identifier: ${identifier}`);
  }
  return `"${identifier}"`;
}

function countRows(client, table) {
  return client
    .query(`SELECT COUNT(*)::int AS count FROM ${quoteIdentifier(table)}`)
    .then((result) => result.rows[0].count);
}

function remapAuthorIds(table, row, ownerId) {
  const mapped = { ...row };
  for (const column of authorColumns[table] || []) {
    if (mapped[column] !== null && mapped[column] !== undefined) {
      mapped[column] = ownerId;
    }
  }
  return mapped;
}

function targetHasBusinessData(counts) {
  return targetCheckTables.some((table) => counts[table] > 0);
}

function getSourceSnapshot() {
  if (configuredSourcePath === ':memory:' || !fs.existsSync(sourcePath)) {
    throw new Error(`Local SQLite database not found at ${sourcePath}`);
  }

  const source = new DatabaseSync(sourcePath, { readOnly: true });
  try {
    source.exec('BEGIN');
    const availableTables = new Set(
      source
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
        .all()
        .map((row) => row.name)
    );
    const sourceTables = {};
    for (const table of ['users', ...tables]) {
      if (!availableTables.has(table)) {
        throw new Error(`Local SQLite database is missing the required table "${table}"`);
      }

      const primaryKeys = source
        .prepare(`PRAGMA table_info(${quoteIdentifier(table)})`)
        .all()
        .filter((column) => column.pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map((column) => column.name);
      const orderBy = primaryKeys.length
        ? ` ORDER BY ${primaryKeys.map(quoteIdentifier).join(', ')}`
        : '';
      sourceTables[table] = source.prepare(`SELECT * FROM ${quoteIdentifier(table)}${orderBy}`).all();
    }
    source.exec('COMMIT');
    return sourceTables;
  } catch (error) {
    try {
      source.exec('ROLLBACK');
    } catch {
      // The read transaction may already have ended.
    }
    throw error;
  } finally {
    source.close();
  }
}

function getSourceCounts(snapshot) {
  return Object.fromEntries(tables.map((table) => [table, snapshot[table].length]));
}

function printCounts(sourceCounts, targetCounts) {
  console.log('\nTable                 Local rows   Neon rows');
  console.log('--------------------  ----------   ---------');
  for (const table of tables) {
    console.log(`${table.padEnd(20)}  ${String(sourceCounts[table]).padStart(10)}   ${String(targetCounts[table]).padStart(9)}`);
  }
  console.log(`\nLocal user accounts are not copied; the existing Neon owner account is retained.`);
}

function writeTargetBackup(rowsByTable) {
  const backupDirectory = path.join(root, 'backend', 'data');
  fs.mkdirSync(backupDirectory, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(backupDirectory, `neon-pre-migration-${stamp}.json`);
  fs.writeFileSync(
    backupPath,
    JSON.stringify({ exported_at: new Date().toISOString(), tables: rowsByTable }),
    { flag: 'wx' }
  );
  return backupPath;
}

async function getTargetSnapshot(client) {
  const names = ['users', ...tables];
  const snapshot = {};
  for (const table of names) {
    const primaryKey = table === 'archived_sales' ? 'sale_id' : 'id';
    const result = await client.query(
      `SELECT * FROM ${quoteIdentifier(table)} ORDER BY ${quoteIdentifier(primaryKey)}`
    );
    snapshot[table] = result.rows;
  }
  return snapshot;
}

async function run() {
  const apply = process.argv.includes('--apply');
  if (!apply && !process.argv.includes('--dry-run')) {
    console.log('Usage: node scripts/migrate-local-to-neon.cjs --dry-run');
    console.log('   or: node scripts/migrate-local-to-neon.cjs --apply');
    return;
  }

  const connectionString = process.env.MIGRATION_DATABASE_URL?.trim();
  if (!connectionString || !/^postgres(?:ql)?:\/\//i.test(connectionString)) {
    throw new Error('Provide a fresh pooled Neon URL through MIGRATION_DATABASE_URL using the PowerShell helper.');
  }

  const sourceTables = getSourceSnapshot();
  if (sourceTables.users.length === 0) {
    throw new Error('The local database has no owner account to associate with its records.');
  }

  neonConfig.webSocketConstructor = ws;
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 10000,
  });

  let client;
  let inTransaction = false;
  try {
    client = await pool.connect();
    const databaseResult = await client.query('SELECT current_database() AS name');
    const sourceCounts = getSourceCounts(sourceTables);

    if (apply) {
      await client.query('BEGIN');
      inTransaction = true;
    }

    const targetCounts = {};
    for (const table of tables) {
      targetCounts[table] = await countRows(client, table);
    }
    printCounts(sourceCounts, targetCounts);
    console.log(`\nConnected to Neon database: ${databaseResult.rows[0].name}`);

    if (targetHasBusinessData(targetCounts)) {
      const populatedTables = targetCheckTables.filter((table) => targetCounts[table] > 0);
      throw new Error(
        `Migration stopped without changing Neon: existing business records were found in ${populatedTables.join(', ')}.`
      );
    }

    const ownerResult = await client.query(
      "SELECT id FROM users WHERE role = 'owner' AND is_active = 1 ORDER BY id LIMIT 1"
    );
    if (!ownerResult.rows.length) {
      throw new Error('No active owner account exists in Neon. Initialize the deployed app before migrating.');
    }
    const ownerId = ownerResult.rows[0].id;

    if (!apply) {
      console.log('\nDry run complete. No Neon data was changed.');
      return;
    }

    const targetSnapshot = await getTargetSnapshot(client);
    const backupPath = writeTargetBackup(targetSnapshot);
    console.log(`\nA local Neon backup was saved to: ${backupPath}`);
    console.log('The migration will replace only the empty/default business tables shown above.');

    const prompt = readline.createInterface({ input: stdin, output: stdout });
    let confirmation;
    try {
      confirmation = await prompt.question('Type MIGRATE to continue: ');
    } finally {
      prompt.close();
    }
    if (confirmation !== 'MIGRATE') {
      throw new Error('Migration cancelled; Neon was not changed.');
    }

    for (const table of deleteOrder) {
      await client.query(`DELETE FROM ${quoteIdentifier(table)}`);
    }

    for (const table of insertOrder) {
      const rows = sourceTables[table];
      if (rows.length === 0) continue;

      const columns = Object.keys(rows[0]);
      const columnList = columns.map(quoteIdentifier).join(', ');
      const placeholders = columns.map((_, index) => `$${index + 1}`).join(', ');
      const statement = `INSERT INTO ${quoteIdentifier(table)} (${columnList}) VALUES (${placeholders})`;

      for (const row of rows) {
        const mapped = remapAuthorIds(table, row, ownerId);
        await client.query(statement, columns.map((column) => mapped[column]));
      }
    }

    for (const table of serialTables) {
      await client.query(
        `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE(MAX(id), 1), COUNT(*) > 0) FROM ${quoteIdentifier(table)}`,
        [table]
      );
    }

    for (const table of tables) {
      const actual = await countRows(client, table);
      if (actual !== sourceCounts[table]) {
        throw new Error(`Post-migration row count mismatch for ${table}: expected ${sourceCounts[table]}, found ${actual}.`);
      }
    }

    await client.query('COMMIT');
    inTransaction = false;
    console.log('\nMigration completed and row counts were verified.');
    console.log('The Neon owner login was preserved; recreate any local staff accounts in the live app if needed.');
  } catch (error) {
    if (inTransaction && client) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Preserve the original migration error.
      }
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\nMigration failed: ${message.replace(/postgres(?:ql)?:\/\/\S+/gi, '[database URL redacted]')}`);
    process.exitCode = 1;
  } finally {
    if (client) client.release();
    await pool.end();
  }
}

if (require.main === module) {
  run().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\nMigration failed: ${message.replace(/postgres(?:ql)?:\/\/\S+/gi, '[database URL redacted]')}`);
    process.exitCode = 1;
  });
}

module.exports = { remapAuthorIds, targetHasBusinessData };

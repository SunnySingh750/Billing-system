'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { remapAuthorIds, targetHasBusinessData } = require('../scripts/migrate-local-to-neon.cjs');

test('maps local audit user IDs to the retained Neon owner', () => {
  const sourceRow = { id: 12, created_by: 3, amount: 25 };

  assert.deepEqual(remapAuthorIds('sales', sourceRow, 8), { id: 12, created_by: 8, amount: 25 });
  assert.deepEqual(sourceRow, { id: 12, created_by: 3, amount: 25 });
  assert.deepEqual(remapAuthorIds('sales', { created_by: null }, 8), { created_by: null });
});

test('detects existing Neon business records before migration', () => {
  const emptyBusinessTables = {
    categories: 0,
    products: 0,
    suppliers: 0,
    customers: 0,
    purchases: 0,
    purchase_items: 0,
    sales: 0,
    sale_items: 0,
    payments: 0,
    stock_movements: 0,
    returns: 0,
    return_items: 0,
    archived_sales: 0,
    expenses: 0,
    units: 15,
    settings: 1,
  };

  assert.equal(targetHasBusinessData(emptyBusinessTables), false);
  assert.equal(targetHasBusinessData({ ...emptyBusinessTables, sales: 1 }), true);
});

// Node tests for the Supabase row mapping + import dedupe.
// No network: db.js only creates a client when env vars exist, and these
// tests exercise the pure mapping functions.
import assert from 'node:assert';
import { mapItem, mapBill, mapReturn, isConfigured } from '../src/db.js';
import { dedupeImportItems, normalizeItemName } from '../src/logic.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

check('without env vars the app reports not-configured (setup screen)', () => {
  // In CI/local test runs no VITE_ vars are set, so no client is created.
  if (!process.env.VITE_SUPABASE_URL) assert.equal(isConfigured, false);
});

check('mapItem converts Postgres numeric strings to numbers', () => {
  const item = mapItem({
    id: 'uuid-1', name: 'Ramco Cement 50kg', category: 'Ramco Cement', unit: 'bag',
    buy_price: '360.00', sell_price: '410.00', qty: '200.000', low_stock_at: '40.000',
  });
  assert.deepEqual(item, {
    id: 'uuid-1', name: 'Ramco Cement 50kg', category: 'Ramco Cement', unit: 'bag',
    buyPrice: 360, sellPrice: 410, qty: 200, lowStockAt: 40,
  });
});

check('mapBill maps nested bill_items from a bills query', () => {
  const bill = mapBill({
    id: 'b1', bill_no: 7, customer_name: 'Raja', customer_phone: '99999',
    subtotal: '4100.00', discount: '100.00', gst_pct: '18.00', gst_amount: '720.00',
    total: '4720.00', profit: '400.00', created_at: '2026-12-25T10:00:00Z',
    bill_items: [{
      id: 'bi-1', item_id: 'i1', item_name: 'Ramco Cement 50kg', unit: 'bag',
      qty: '10.000', rate: '410.00', buy_price: '360.00', amount: '4100.00',
    }],
  });
  assert.equal(bill.lines[0].billItemId, 'bi-1'); // needed for returns
  assert.equal(bill.billNo, 7);
  assert.equal(bill.customer, 'Raja');
  assert.equal(bill.total, 4720);
  assert.equal(bill.lines[0].name, 'Ramco Cement 50kg');
  assert.equal(bill.lines[0].qty, 10);
  assert.equal(bill.lines[0].amount, 4100);
});

check('mapBill maps the create_bill RPC JSON (lines with name)', () => {
  const bill = mapBill({
    id: 'b2', bill_no: 8, customer_name: '', customer_phone: '',
    subtotal: 480, discount: 0, gst_pct: 0, gst_amount: 0, total: 480, profit: 120,
    created_at: '2026-12-25T11:00:00Z',
    lines: [{ item_id: 'i2', name: 'PVC Pipe 1 inch', unit: 'piece', qty: 2, rate: 240, buy_price: 180, amount: 480 }],
  });
  assert.equal(bill.billNo, 8);
  assert.equal(bill.lines[0].name, 'PVC Pipe 1 inch');
  assert.equal(bill.lines[0].buyPrice, 180);
});

check('dedupeImportItems keeps the last row per normalized name', () => {
  const out = dedupeImportItems([
    { name: 'Ramco Cement 50kg', qty: 100 },
    { name: 'PVC Pipe 1 inch', qty: 50 },
    { name: '  ramco cement 50KG ', qty: 250 },
  ]);
  assert.equal(out.length, 2);
  assert.equal(out.find((i) => normalizeItemName(i.name) === 'ramco cement 50kg').qty, 250);
});

check('mapReturn maps nested bill_return_items and RPC JSON', () => {
  const fromQuery = mapReturn({
    id: 'r1', bill_id: 'b1', refund_amount: '773.58', created_at: '2026-12-25T10:00:00Z',
    bill_return_items: [{
      bill_item_id: 'bi-1', item_id: 'i1', item_name: 'Ramco Cement 50kg',
      quantity: '2.000', price: '410.00', condition: 'damaged',
    }],
  });
  assert.equal(fromQuery.billId, 'b1');
  assert.equal(fromQuery.refund, 773.58);
  assert.equal(fromQuery.lines[0].billItemId, 'bi-1');
  assert.equal(fromQuery.lines[0].qty, 2);
  assert.equal(fromQuery.lines[0].condition, 'damaged');

  const fromRpc = mapReturn({
    id: 'r2', bill_id: 'b1', refund_amount: 100, created_at: '2026-12-25T11:00:00Z',
    lines: [{ bill_item_id: 'bi-2', item_id: null, item_name: 'PVC Pipe 1 inch', quantity: 1, price: 240, condition: 'good' }],
  });
  assert.equal(fromRpc.refund, 100);
  assert.equal(fromRpc.lines[0].itemId, null);
  assert.equal(fromRpc.lines[0].name, 'PVC Pipe 1 inch');
});

console.log(`\nAll ${passed} db tests passed.`);

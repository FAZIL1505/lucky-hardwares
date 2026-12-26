// Node tests for core logic: bill totals, stock reduction, Excel import.
import assert from 'node:assert';
import * as XLSX from 'xlsx';
import {
  seedData,
  calcBillTotals,
  validateCart,
  applyBillToStock,
  detectMapping,
  rowsToImport,
  mergeImport,
  templateRows,
  stockExportRows,
  lowStockItems,
  filterStockItems,
  LOW_STOCK_CATEGORY,
  normalizeWhatsAppNumber,
  billWhatsAppMessage,
  whatsappBillUrl,
  returnedQtyByBillItem,
  maxReturnQty,
  calcRefund,
  validateReturn,
  totalRefunds,
  refundsOnDay,
  salesByDay,
  istDateString,
  nextBillNoForToday,
  dailyReport,
  CLEAR_CONFIRM_WORD,
  isClearConfirmed,
} from '../src/logic.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

const { items, bills } = seedData(new Date('2026-12-24T10:00:00'));
const cement = items.find((i) => i.name === 'Ramco Cement 50kg');

check('seed data has shop categories and sample bills', () => {
  assert.ok(items.length >= 20);
  assert.ok(items.some((i) => i.category === 'JR TMT Steel'));
  assert.ok(items.some((i) => i.category === 'Berger Paint'));
  assert.equal(bills.length, 3);
});

check('bill totals: subtotal, discount, GST, profit', () => {
  const lines = [{ itemId: cement.id, name: cement.name, unit: 'bag', qty: 10, rate: 410, buyPrice: 360 }];
  const t = calcBillTotals(lines, 100, 18);
  assert.equal(t.subtotal, 4100);
  assert.equal(t.discount, 100);
  assert.equal(t.gstAmount, 720); // 18% of 4000
  assert.equal(t.total, 4720);
  assert.equal(t.profit, 400); // (410-360)*10 - 100
});

check('discount cannot exceed subtotal', () => {
  const t = calcBillTotals([{ qty: 1, rate: 100, buyPrice: 50 }], 500, 0);
  assert.equal(t.discount, 100);
  assert.equal(t.total, 0);
});

check('validateCart blocks quantity above stock', () => {
  const lines = [{ itemId: cement.id, name: cement.name, qty: cement.qty + 1, rate: 410 }];
  const errors = validateCart(lines, items);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /only \d+ bag in stock/);
  assert.deepEqual(validateCart([{ itemId: cement.id, name: cement.name, qty: 5, rate: 410 }], items), []);
  assert.ok(validateCart([], items).length > 0);
});

check('saving a bill reduces stock', () => {
  const next = applyBillToStock(items, [{ itemId: cement.id, qty: 30 }]);
  assert.equal(next.find((i) => i.id === cement.id).qty, cement.qty - 30);
  assert.equal(items.find((i) => i.id === cement.id).qty, cement.qty); // original untouched
});

check('low stock detection', () => {
  const low = lowStockItems([
    { id: 'a', name: 'A', qty: 2, lowStockAt: 5 },
    { id: 'b', name: 'B', qty: 50, lowStockAt: 5 },
  ]);
  assert.deepEqual(low.map((i) => i.id), ['a']);
});

// --- Excel import: generate a real .xlsx in memory, parse it back ---
check('Excel template sheet parses with auto-detected mapping', () => {
  const ws = XLSX.utils.json_to_sheet(templateRows());
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Stock');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  const read = XLSX.read(buf, { type: 'array' });
  const rows = XLSX.utils.sheet_to_json(read.Sheets[read.SheetNames[0]], { defval: '' });
  const headers = Object.keys(rows[0]);
  const mapping = detectMapping(headers);
  assert.equal(mapping.name, 'Item');
  assert.equal(mapping.sellPrice, 'Selling Price');
  assert.equal(mapping.qty, 'Quantity');
  const { items: imported, skipped, errors } = rowsToImport(rows, mapping);
  assert.equal(imported.length, 3);
  assert.equal(skipped, 0);
  assert.deepEqual(errors, []);
  assert.equal(imported[0].name, 'Ramco Cement 50kg');
  assert.equal(imported[0].sellPrice, 410);
});

check('flexible headers (Product/Rate/Stock/Cost) are detected', () => {
  const rows = [
    { Product: 'River Sand', Rate: '₹5,500', Stock: 8, Cost: 4500, Type: 'Sand', UOM: 'load', Reorder: 2 },
    { Product: '', Rate: 100, Stock: 5, Cost: 80, Type: 'Pipes', UOM: 'piece', Reorder: 1 },
    { Product: 'Bad Price Item', Rate: 'abc', Stock: 5, Cost: 80, Type: 'Pipes', UOM: 'piece', Reorder: 1 },
  ];
  const mapping = detectMapping(Object.keys(rows[0]));
  assert.equal(mapping.name, 'Product');
  assert.equal(mapping.sellPrice, 'Rate');
  assert.equal(mapping.qty, 'Stock');
  assert.equal(mapping.buyPrice, 'Cost');
  const { items: imported, skipped, errors } = rowsToImport(rows, mapping);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].sellPrice, 5500); // ₹ and comma stripped
  assert.equal(skipped, 2); // blank name + bad price
  assert.equal(errors.length, 1);
});

check('CSV sheet parses through xlsx reader', () => {
  const csv = 'Item,Category,Unit,Selling Price,Quantity\nWater Tank 500L,Water Tanks,piece,3900,10\n';
  const wb = XLSX.read(csv, { type: 'string' });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  const { items: imported } = rowsToImport(rows, detectMapping(Object.keys(rows[0])));
  assert.equal(imported.length, 1);
  assert.equal(imported[0].qty, 10);
  assert.equal(imported[0].buyPrice, null); // missing column = keep existing on re-import
});

check('re-import replaces quantity and price, never adds (qty 10 + file 4 = 4)', () => {
  const existing = [
    { id: 'a', name: 'Ramco Cement 50kg', category: 'Cement', unit: 'bag', buyPrice: 350, sellPrice: 410, qty: 10, lowStockAt: 5 },
    { id: 'b', name: 'PVC Pipe', category: 'Pipes', unit: 'piece', buyPrice: 100, sellPrice: 150, qty: 7, lowStockAt: 5 },
  ];
  const imported = [
    // Full row: quantity and prices change to exactly the file values.
    { name: 'ramco cement 50kg', category: 'Cement', unit: 'bag', buyPrice: 360, sellPrice: 430, qty: 4, lowStockAt: 5 },
    // Price-only row (no quantity column in file): qty stays, price changes.
    { name: 'PVC Pipe', category: null, unit: null, buyPrice: null, sellPrice: 160, qty: null, lowStockAt: null },
  ];
  const { items: merged, added, updated } = mergeImport(existing, imported);
  assert.equal(added, 0);
  assert.equal(updated, 2);
  const cementRow = merged.find((i) => i.id === 'a');
  assert.equal(cementRow.qty, 4); // replaced, NOT 10 + 4 = 14
  assert.equal(cementRow.buyPrice, 360);
  assert.equal(cementRow.sellPrice, 430);
  const pipe = merged.find((i) => i.id === 'b');
  assert.equal(pipe.qty, 7); // quantity column absent: unchanged
  assert.equal(pipe.sellPrice, 160);
  assert.equal(pipe.category, 'Pipes');
});

check('mergeImport updates by name (case-insensitive) and adds new', () => {
  const imported = [
    { name: 'ramco cement 50kg', category: 'Ramco Cement', unit: 'bag', buyPrice: 370, sellPrice: 430, qty: 250, lowStockAt: 40 },
    { name: 'New Brand Pipe', category: 'Pipes', unit: 'piece', buyPrice: 100, sellPrice: 150, qty: 40, lowStockAt: 5 },
  ];
  const { items: merged, added, updated } = mergeImport(items, imported);
  assert.equal(added, 1);
  assert.equal(updated, 1);
  const updatedCement = merged.find((i) => i.id === cement.id);
  assert.equal(updatedCement.sellPrice, 430);
  assert.equal(updatedCement.qty, 250);
  assert.equal(merged.length, items.length + 1);
});

check('stock export rows round-trip through import', () => {
  const rows = stockExportRows(items.slice(0, 5));
  const { items: imported } = rowsToImport(rows, detectMapping(Object.keys(rows[0])));
  assert.equal(imported.length, 5);
  assert.equal(imported[0].name, items[0].name);
  assert.equal(imported[0].sellPrice, items[0].sellPrice);
});

check('WhatsApp number normalisation (Indian formats)', () => {
  assert.equal(normalizeWhatsAppNumber('9876543210'), '919876543210');
  assert.equal(normalizeWhatsAppNumber('+91 98765 43210'), '919876543210');
  assert.equal(normalizeWhatsAppNumber('09876543210'), '919876543210');
  assert.equal(normalizeWhatsAppNumber('91-98765-43210'), '919876543210');
  assert.equal(normalizeWhatsAppNumber('0091 9876543210'), '919876543210');
  assert.equal(normalizeWhatsAppNumber('12345'), '');
  assert.equal(normalizeWhatsAppNumber(''), '');
  assert.equal(normalizeWhatsAppNumber(null), '');
});

check('WhatsApp bill message and wa.me link', () => {
  const bill = {
    billNo: 7,
    date: '2026-12-25T13:00:00',
    customer: 'Ravi',
    phone: '98765 43210',
    lines: [
      { name: 'Ramco Cement 50kg', qty: 10, unit: 'bag', rate: 410, amount: 4100 },
      { name: 'PVC Pipe 1 inch', qty: 5, unit: 'piece', rate: 240 },
    ],
    subtotal: 5300,
    discount: 100,
    gstPct: 18,
    gstAmount: 936,
    total: 6136,
  };
  const msg = billWhatsAppMessage(bill);
  assert.match(msg, /\*Lucky Hardwares\*/);
  assert.match(msg, /Perunali/);
  assert.match(msg, /Bill #7/);
  assert.match(msg, /Customer: Ravi/);
  assert.match(msg, /Ramco Cement 50kg x 10 bag = ₹4,100/);
  assert.match(msg, /PVC Pipe 1 inch x 5 piece = ₹1,200/);
  assert.match(msg, /Discount: − ₹100/);
  assert.match(msg, /GST \(18%\): \+ ₹936/);
  assert.match(msg, /\*Total: ₹6,136\*/);
  const url = whatsappBillUrl(bill);
  assert.ok(url.startsWith('https://wa.me/919876543210?text='));
  assert.equal(decodeURIComponent(url.split('?text=')[1]), msg);
  assert.equal(whatsappBillUrl(bill, '123'), '');
  assert.ok(whatsappBillUrl({ ...bill, phone: '' }, '09876543210').startsWith('https://wa.me/919876543210'));
});

// --- Customer returns ---
const returnBill = {
  id: 'bill-1',
  billNo: 11,
  lines: [
    { billItemId: 'bi-1', itemId: 'i1', name: 'Ramco Cement 50kg', unit: 'bag', qty: 10, rate: 410 },
    { billItemId: 'bi-2', itemId: 'i2', name: 'PVC Pipe 1 inch', unit: 'piece', qty: 5, rate: 240 },
  ],
  subtotal: 5300,
  discount: 300,
  gstPct: 0,
  gstAmount: 0,
  total: 5000,
};

check('calcRefund applies discount proportionally', () => {
  // 2 bags = ₹820 of ₹5,300 subtotal; paid ₹5,000 -> refund 820*5000/5300.
  assert.equal(calcRefund(returnBill, [{ billItemId: 'bi-1', qty: 2 }]), 773.58);
  // Returning everything refunds exactly the bill total.
  assert.equal(
    calcRefund(returnBill, [
      { billItemId: 'bi-1', qty: 10 },
      { billItemId: 'bi-2', qty: 5 },
    ]),
    5000
  );
  assert.equal(calcRefund(returnBill, []), 0);
  assert.equal(calcRefund(returnBill, [{ billItemId: 'nope', qty: 1 }]), 0);
});

check('calcRefund with GST and no discount refunds line value plus GST', () => {
  const gstBill = { ...returnBill, discount: 0, gstPct: 18, gstAmount: 954, total: 6254 };
  assert.equal(calcRefund(gstBill, [{ billItemId: 'bi-2', qty: 5 }]), 1416); // 1200 * 1.18
});

check('validateReturn enforces sold minus already returned', () => {
  const already = { 'bi-1': 8 };
  assert.equal(maxReturnQty(returnBill.lines[0], 8), 2);
  assert.deepEqual(
    validateReturn(returnBill, [{ billItemId: 'bi-1', qty: 2, condition: 'good' }], already),
    []
  );
  const over = validateReturn(returnBill, [{ billItemId: 'bi-1', qty: 3, condition: 'good' }], already);
  assert.equal(over.length, 1);
  assert.match(over[0], /max return 2/);
  // Same item split good + damaged still cannot exceed the max.
  const split = validateReturn(
    returnBill,
    [
      { billItemId: 'bi-1', qty: 2, condition: 'good' },
      { billItemId: 'bi-1', qty: 1, condition: 'damaged' },
    ],
    already
  );
  assert.equal(split.length, 1);
  assert.ok(validateReturn(returnBill, [], already).length > 0);
  assert.ok(validateReturn(returnBill, [{ billItemId: 'bi-1', qty: 0 }], already).length > 0);
  assert.ok(
    validateReturn(returnBill, [{ billItemId: 'bi-1', qty: 1, condition: 'broken' }], {}).length > 0
  );
});

check('returnedQtyByBillItem and refund totals', () => {
  const returns = [
    {
      id: 'r1', billId: 'bill-1', refund: 773.58, date: '2026-12-25T10:00:00',
      lines: [{ billItemId: 'bi-1', qty: 2, condition: 'good' }],
    },
    {
      id: 'r2', billId: 'bill-1', refund: 226.42, date: '2026-12-24T10:00:00',
      lines: [
        { billItemId: 'bi-1', qty: 1, condition: 'damaged' },
        { billItemId: 'bi-2', qty: 1, condition: 'good' },
      ],
    },
  ];
  assert.deepEqual(returnedQtyByBillItem(returns), { 'bi-1': 3, 'bi-2': 1 });
  assert.deepEqual(returnedQtyByBillItem([]), {});
  assert.equal(totalRefunds(returns), 1000);
  assert.equal(refundsOnDay(returns, new Date('2026-12-25T12:00:00')), 773.58);
});

check('salesByDay subtracts refunds on the day they were given', () => {
  const dayBills = [{ date: '2026-12-25T09:00:00', total: 5000 }];
  const returns = [{ date: '2026-12-25T15:00:00', refund: 773.58 }];
  const days = salesByDay(dayBills, 1, new Date('2026-12-25T18:00:00'), returns);
  assert.equal(days[0].total, 4226.42);
  assert.equal(days[0].refunds, 773.58);
  // Without returns the old behaviour is unchanged.
  assert.equal(salesByDay(dayBills, 1, new Date('2026-12-25T18:00:00'))[0].total, 5000);
});

check('daily bill numbering restarts from 1 (Asia/Kolkata)', () => {
  // 2026-12-25 20:00 UTC = 2026-12-26 01:30 IST.
  assert.equal(istDateString(new Date('2026-12-25T20:00:00Z')), '2026-12-26');
  assert.equal(istDateString(new Date('2026-12-25T10:00:00Z')), '2026-12-25');
  const now = new Date('2026-12-25T10:00:00Z'); // 15:30 IST, 25 Dec
  const bills = [
    { billNo: 40, billDate: '2026-12-24', date: '2026-12-24T10:00:00Z' },
    { billNo: 1, billDate: '2026-12-25', date: '2026-12-25T04:00:00Z' },
    { billNo: 3, billDate: '2026-12-25', date: '2026-12-25T05:00:00Z' },
  ];
  assert.equal(nextBillNoForToday(bills, now), 4);
  // Next IST day: starts again at 1 even though yesterday reached 40+.
  assert.equal(nextBillNoForToday(bills, new Date('2026-12-25T20:00:00Z')), 1);
  assert.equal(nextBillNoForToday([], now), 1);
  // Pre-migration bills without bill_date fall back to their IST date.
  assert.equal(
    nextBillNoForToday([{ billNo: 7, date: '2026-12-25T04:00:00Z' }], now),
    8
  );
});


check('dailyReport: sales, refunds, profit, item-wise (IST day)', () => {
  const itemsById = {
    i1: { id: 'i1', name: 'Cement', buyPrice: 360 },
    i2: { id: 'i2', name: 'Pipe', buyPrice: 0 },
  };
  const bills = [
    { id: 'b1', billDate: '2026-12-25', date: '2026-12-25T04:00:00Z',
      subtotal: 4100, total: 4100,
      lines: [{ billItemId: 'bi1', itemId: 'i1', name: 'Cement', unit: 'bag', qty: 10, rate: 410, buyPrice: 360 }] },
    // 10% discount bill: factor 0.9
    { id: 'b2', billDate: '2026-12-25', date: '2026-12-25T05:00:00Z',
      subtotal: 1000, total: 900,
      lines: [{ billItemId: 'bi2', itemId: 'i2', name: 'Pipe', unit: 'piece', qty: 5, rate: 200, buyPrice: 0 }] },
    // yesterday's bill: excluded from gross, but its return today counts
    { id: 'b0', billDate: '2026-12-24', date: '2026-12-24T04:00:00Z',
      subtotal: 410, total: 410,
      lines: [{ billItemId: 'bi0', itemId: 'i1', name: 'Cement', unit: 'bag', qty: 1, rate: 410, buyPrice: 360 }] },
  ];
  const returns = [
    { id: 'r1', billId: 'b1', refund: 820, date: '2026-12-25T10:00:00Z',
      lines: [{ billItemId: 'bi1', itemId: 'i1', name: 'Cement', qty: 2, price: 410, condition: 'good' }] },
    { id: 'r2', billId: 'b0', refund: 410, date: '2026-12-25T11:00:00Z',
      lines: [{ billItemId: 'bi0', itemId: 'i1', name: 'Cement', qty: 1, price: 410, condition: 'damaged' }] },
    { id: 'r3', billId: 'b1', refund: 410, date: '2026-12-24T10:00:00Z',
      lines: [{ billItemId: 'bi1', itemId: 'i1', name: 'Cement', qty: 1, price: 410, condition: 'good' }] },
  ];
  const r = dailyReport(bills, returns, itemsById, '2026-12-25');
  assert.equal(r.billCount, 2);
  assert.equal(r.grossSales, 5000);
  assert.equal(r.refunds, 1230);
  assert.equal(r.netSales, 3770);
  // cost: cement 10x360 - good return 2x360 = 2880; damaged return no recovery; pipe unknown
  assert.equal(r.totalCost, 2880);
  assert.equal(r.profit, 890);
  assert.equal(r.unknownCostCount, 1);
  assert.deepEqual(r.unknownCostItems, ['Pipe']);
  const cementRow = r.itemWise.find((e) => e.name === 'Cement');
  assert.equal(cementRow.qtySold, 10);
  assert.equal(cementRow.qtyReturned, 3);
  assert.equal(cementRow.netQty, 7);
  assert.equal(cementRow.sales, 2870); // 4100 - 820 - 410
  assert.equal(cementRow.profit, -10); // 2870 - 2880 (damaged bag cost lost)
  const pipeRow = r.itemWise.find((e) => e.name === 'Pipe');
  assert.equal(pipeRow.sales, 900); // discount factor applied
  assert.equal(pipeRow.unknownCost, true);
  assert.equal(r.itemWise[0].name, 'Cement'); // sorted by sales desc
  assert.equal(r.topItems.length, 2);
});

check('dailyReport: empty day is all zeros', () => {
  const r = dailyReport([], [], {}, '2026-12-25');
  assert.equal(r.billCount, 0);
  assert.equal(r.netSales, 0);
  assert.equal(r.profit, 0);
  assert.equal(r.profitMarginPct, 0);
  assert.deepEqual(r.itemWise, []);
});

check('filterStockItems: Low Stock category, sorted urgent first, search works inside', () => {
  const items = [
    { id: 'a', name: 'Ramco Cement', category: 'Ramco Cement', qty: 3, lowStockAt: 5 },
    { id: 'b', name: 'PVC Pipe', category: 'Pipes', qty: 50, lowStockAt: 5 },
    { id: 'c', name: 'Steel Rod', category: 'JR TMT Steel', qty: 0, lowStockAt: 5 },
    { id: 'd', name: 'Cement Sheet', category: 'Ramco Cement', qty: 5, lowStockAt: 5 },
  ];
  const low = filterStockItems(items, { category: LOW_STOCK_CATEGORY });
  assert.deepEqual(low.map((i) => i.id), ['c', 'a', 'd']); // qty asc, qty==alert counts
  const searched = filterStockItems(items, { category: LOW_STOCK_CATEGORY, search: 'cement' });
  assert.deepEqual(searched.map((i) => i.id), ['a', 'd']);
  assert.equal(filterStockItems(items, { category: 'All' }).length, 4);
  assert.deepEqual(filterStockItems(items, { category: 'Pipes' }).map((i) => i.id), ['b']);
});

check('isClearConfirmed: only exact CLEAR (any case, trimmed) enables clear', () => {
  assert.equal(CLEAR_CONFIRM_WORD, 'CLEAR');
  assert.equal(isClearConfirmed('CLEAR'), true);
  assert.equal(isClearConfirmed(' clear '), true);
  assert.equal(isClearConfirmed('Clear'), true);
  assert.equal(isClearConfirmed(''), false);
  assert.equal(isClearConfirmed('CLEA'), false);
  assert.equal(isClearConfirmed('CLEAR ALL'), false);
  assert.equal(isClearConfirmed(null), false);
  assert.equal(isClearConfirmed(undefined), false);
});

console.log(`\nAll ${passed} tests passed.`);

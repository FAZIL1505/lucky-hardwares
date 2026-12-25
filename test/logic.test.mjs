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
  normalizeWhatsAppNumber,
  billWhatsAppMessage,
  whatsappBillUrl,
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
  assert.equal(imported[0].buyPrice, 0); // missing column defaults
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

console.log(`\nAll ${passed} tests passed.`);

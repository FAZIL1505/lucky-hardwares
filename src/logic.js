// Core logic for Lucky Hardwares billing & stock app.
// Kept separate from the UI so it can be unit-tested in Node.

export const CATEGORIES = [
  'Sand',
  'Pipes',
  'JR TMT Steel',
  'Ramco Cement',
  'Cement Sheets',
  'Water Tanks',
  'Plumbing',
  'Berger Paint',
  'Electronics',
  'Building Items',
];

export const UNITS = ['bag', 'kg', 'piece', 'load', 'litre', 'metre', 'bundle', 'box', 'set'];

export function formatINR(n) {
  const num = Number(n) || 0;
  return '₹' + num.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

// Sample starter items. Prices are SAMPLE prices only — edit them in the app
// to match real shop prices. See README.
export function seedItems() {
  const rows = [
    ['River Sand', 'Sand', 'load', 4500, 5500, 8, 2],
    ['M-Sand', 'Sand', 'load', 3800, 4600, 6, 2],
    ['PVC Pipe 1 inch', 'Pipes', 'piece', 180, 240, 120, 20],
    ['PVC Pipe 2 inch', 'Pipes', 'piece', 320, 420, 80, 15],
    ['CPVC Pipe 3/4 inch', 'Pipes', 'piece', 210, 280, 60, 15],
    ['JR TMT Steel 8mm', 'JR TMT Steel', 'kg', 62, 72, 2000, 300],
    ['JR TMT Steel 10mm', 'JR TMT Steel', 'kg', 61, 71, 1800, 300],
    ['JR TMT Steel 12mm', 'JR TMT Steel', 'kg', 60, 70, 1500, 300],
    ['Ramco Cement 50kg', 'Ramco Cement', 'bag', 360, 410, 200, 40],
    ['Ramco Cement Sheet 8ft', 'Cement Sheets', 'piece', 520, 640, 45, 10],
    ['Ramco Cement Sheet 10ft', 'Cement Sheets', 'piece', 640, 780, 30, 10],
    ['Water Tank 500L', 'Water Tanks', 'piece', 3200, 3900, 10, 3],
    ['Water Tank 1000L', 'Water Tanks', 'piece', 5400, 6500, 7, 2],
    ['Tap / Faucet', 'Plumbing', 'piece', 250, 380, 50, 10],
    ['PVC Elbow Joint', 'Plumbing', 'piece', 25, 45, 300, 50],
    ['Ball Valve 1 inch', 'Plumbing', 'piece', 160, 240, 40, 10],
    ['Berger Paint 1L', 'Berger Paint', 'litre', 380, 470, 35, 8],
    ['Berger Paint 4L', 'Berger Paint', 'piece', 1450, 1750, 18, 5],
    ['Berger Primer 1L', 'Berger Paint', 'litre', 220, 290, 28, 8],
    ['LED Bulb 9W', 'Electronics', 'piece', 70, 110, 150, 30],
    ['Ceiling Fan', 'Electronics', 'piece', 1650, 2100, 12, 3],
    ['Electrical Wire 90m', 'Electronics', 'bundle', 950, 1250, 20, 5],
    ['Bricks', 'Building Items', 'piece', 9, 13, 5000, 1000],
    ['Binding Wire', 'Building Items', 'kg', 68, 85, 100, 20],
    ['Nails 2 inch', 'Building Items', 'kg', 75, 100, 60, 15],
  ];
  return rows.map(([name, category, unit, buyPrice, sellPrice, qty, lowStockAt], i) => ({
    id: `item-${i + 1}`,
    name,
    category,
    unit,
    buyPrice,
    sellPrice,
    qty,
    lowStockAt,
  }));
}

export function seedBills(items, now = new Date()) {
  const byName = Object.fromEntries(items.map((it) => [it.name, it]));
  const mk = (billNo, daysAgo, customer, lines, discount = 0, gstPct = 0) => {
    const date = new Date(now);
    date.setDate(date.getDate() - daysAgo);
    const cart = lines.map(([name, qty]) => {
      const it = byName[name];
      return {
        itemId: it.id,
        name: it.name,
        unit: it.unit,
        qty,
        rate: it.sellPrice,
        buyPrice: it.buyPrice,
        amount: round2(qty * it.sellPrice),
      };
    });
    const totals = calcBillTotals(cart, discount, gstPct);
    return {
      id: `bill-${billNo}`,
      billNo,
      date: date.toISOString(),
      customer,
      phone: '',
      lines: cart,
      discount,
      gstPct,
      ...totals,
      sample: true,
    };
  };
  return [
    mk(1, 1, 'Sample Customer', [['Ramco Cement 50kg', 10], ['JR TMT Steel 10mm', 100]]),
    mk(2, 0, 'Sample Customer', [['PVC Pipe 1 inch', 20], ['PVC Elbow Joint', 40]]),
    mk(3, 0, 'Sample Customer', [['Berger Paint 4L', 2], ['Berger Primer 1L', 2]], 100, 0),
  ];
}

export function seedData(now = new Date()) {
  const items = seedItems();
  const bills = seedBills(items, now);
  return { items, bills, nextBillNo: bills.length + 1 };
}

// cart lines: [{itemId, name, unit, qty, rate, buyPrice}]
export function calcBillTotals(lines, discount = 0, gstPct = 0) {
  const subtotal = round2(lines.reduce((s, l) => s + l.qty * l.rate, 0));
  const disc = Math.min(round2(discount), subtotal);
  const taxable = round2(subtotal - disc);
  const gstAmount = round2((taxable * (Number(gstPct) || 0)) / 100);
  const total = round2(taxable + gstAmount);
  const profit = round2(
    lines.reduce((s, l) => s + (l.buyPrice ? (l.rate - l.buyPrice) * l.qty : 0), 0) - disc
  );
  return { subtotal, discount: disc, gstAmount, total, profit };
}

export function validateCart(lines, items) {
  const errors = [];
  if (!lines.length) errors.push('Add at least one item to the bill.');
  for (const line of lines) {
    const item = items.find((i) => i.id === line.itemId);
    if (!item) {
      errors.push(`${line.name}: item not found in stock.`);
    } else if (!(line.qty > 0)) {
      errors.push(`${line.name}: quantity must be more than 0.`);
    } else if (line.qty > item.qty) {
      errors.push(
        `${line.name}: only ${item.qty} ${item.unit} in stock, but bill has ${line.qty}.`
      );
    }
  }
  return errors;
}

// Returns a NEW items array with quantities reduced by the bill lines.
export function applyBillToStock(items, lines) {
  return items.map((item) => {
    const line = lines.find((l) => l.itemId === item.id);
    if (!line) return item;
    return { ...item, qty: round2(item.qty - line.qty) };
  });
}

export function adjustStock(items, itemId, delta) {
  return items.map((item) =>
    item.id === itemId ? { ...item, qty: Math.max(0, round2(item.qty + delta)) } : item
  );
}

export function isLowStock(item) {
  return item.qty <= item.lowStockAt;
}

export function lowStockItems(items) {
  return items.filter(isLowStock).sort((a, b) => a.qty - b.qty);
}

export const LOW_STOCK_CATEGORY = '__low__';

// Stock tab filter: search text + category. The special Low Stock
// category shows only qty <= alert level, most urgent (lowest qty) first.
export function filterStockItems(items, { search = '', category = 'All' } = {}) {
  const q = String(search).trim().toLowerCase();
  const base = category === LOW_STOCK_CATEGORY ? lowStockItems(items) : items;
  return base.filter((i) => {
    const matchQ = !q || i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q);
    const matchC = category === 'All' || category === LOW_STOCK_CATEGORY || i.category === category;
    return matchQ && matchC;
  });
}

export function stockValue(items) {
  return round2(items.reduce((s, i) => s + i.qty * i.sellPrice, 0));
}

export function isSameDay(iso, date = new Date()) {
  const d = new Date(iso);
  return (
    d.getFullYear() === date.getFullYear() &&
    d.getMonth() === date.getMonth() &&
    d.getDate() === date.getDate()
  );
}

export function salesByDay(bills, days = 7, now = new Date(), returns = []) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(now);
    date.setDate(date.getDate() - i);
    const dayBills = bills.filter((b) => isSameDay(b.date, date));
    const dayRefunds = (returns || [])
      .filter((r) => isSameDay(r.date, date))
      .reduce((s, r) => s + (Number(r.refund) || 0), 0);
    out.push({
      date,
      label: date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }),
      // Net sales: bills minus refunds given that day.
      total: round2(dayBills.reduce((s, b) => s + b.total, 0) - dayRefunds),
      refunds: round2(dayRefunds),
      bills: dayBills.length,
    });
  }
  return out;
}

export function topSellingItems(bills, limit = 5) {
  const map = new Map();
  for (const bill of bills) {
    for (const line of bill.lines) {
      const cur = map.get(line.name) || { name: line.name, unit: line.unit, qty: 0, amount: 0 };
      cur.qty = round2(cur.qty + line.qty);
      cur.amount = round2(cur.amount + line.qty * line.rate);
      map.set(line.name, cur);
    }
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount).slice(0, limit);
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

export function itemsToCSV(items) {
  const head = 'Name,Category,Unit,Buying Price,Selling Price,Stock Qty,Low Stock Alert,Stock Value';
  const rows = items.map((i) =>
    [i.name, i.category, i.unit, i.buyPrice, i.sellPrice, i.qty, i.lowStockAt, round2(i.qty * i.sellPrice)]
      .map(csvCell)
      .join(',')
  );
  return [head, ...rows].join('\n');
}

export function billsToCSV(bills) {
  const head = 'Bill No,Date,Customer,Phone,Items,Subtotal,Discount,GST %,GST Amount,Total,Profit Estimate';
  const rows = bills.map((b) =>
    [
      b.billNo,
      new Date(b.date).toLocaleString('en-IN'),
      b.customer || '',
      b.phone || '',
      b.lines.map((l) => `${l.name} x${l.qty}`).join('; '),
      b.subtotal,
      b.discount,
      b.gstPct,
      b.gstAmount,
      b.total,
      b.profit,
    ]
      .map(csvCell)
      .join(',')
  );
  return [head, ...rows].join('\n');
}

// ---------- Excel / CSV stock import & export ----------

export const IMPORT_FIELDS = [
  ['name', 'Item name *'],
  ['category', 'Category'],
  ['unit', 'Unit'],
  ['buyPrice', 'Buying Price'],
  ['sellPrice', 'Selling Price'],
  ['qty', 'Quantity'],
  ['lowStockAt', 'Low Stock Alert'],
];

const HEADER_ALIASES = {
  name: ['item', 'name', 'product', 'itemname', 'productname', 'material', 'description', 'items'],
  category: ['category', 'type', 'group', 'itemcategory'],
  unit: ['unit', 'uom', 'units', 'measure'],
  buyPrice: ['buyingprice', 'buyprice', 'cost', 'costprice', 'purchaseprice', 'buyingrate', 'purchase rate'],
  sellPrice: ['sellingprice', 'sellprice', 'price', 'rate', 'sellingrate', 'mrp', 'saleprice'],
  qty: ['quantity', 'stock', 'qty', 'stockqty', 'stockquantity', 'available', 'inventory', 'stockinhand'],
  lowStockAt: ['lowstock', 'reorder', 'reorderlevel', 'lowstockalert', 'alert', 'minstock', 'minimumstock', 'lowstockat'],
};

export function normalizeHeader(h) {
  return String(h ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

// headers: array of column header strings from the sheet.
// Returns { field: headerStringOrNull } best-guess mapping.
export function detectMapping(headers) {
  const normalized = headers.map((h) => [h, normalizeHeader(h)]);
  const mapping = {};
  const used = new Set();
  for (const [field] of IMPORT_FIELDS) {
    const aliases = HEADER_ALIASES[field].map(normalizeHeader);
    const hit = normalized.find(([h, n]) => !used.has(h) && aliases.includes(n));
    mapping[field] = hit ? hit[0] : null;
    if (hit) used.add(hit[0]);
  }
  return mapping;
}

function toNumber(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
}

// rows: array of objects keyed by sheet headers. mapping: {field: header|null}
// Returns { items, skipped, errors } where items are parsed stock items (no id yet).
export function rowsToImport(rows, mapping) {
  const items = [];
  const errors = [];
  let skipped = 0;
  if (!mapping.name) {
    return {
      items,
      skipped: rows.length,
      errors: ['Item name column not found. Please map the column that has item names.'],
    };
  }
  rows.forEach((row, idx) => {
    const get = (field) => (mapping[field] ? row[mapping[field]] : undefined);
    const name = String(get('name') ?? '').trim();
    if (!name) {
      skipped++;
      return;
    }
    const sellPrice = toNumber(get('sellPrice'));
    const buyPrice = toNumber(get('buyPrice'));
    const qty = toNumber(get('qty'));
    const lowStockAt = toNumber(get('lowStockAt'));
    if (mapping.sellPrice && sellPrice === null) {
      skipped++;
      errors.push(`Row ${idx + 2} (${name}): selling price is not a number — skipped.`);
      return;
    }
    // A field whose column is not in the sheet (or whose cell is blank)
    // stays null: on re-import the existing value is kept for that field,
    // while fields present in the file REPLACE the old quantity/price
    // exactly (quantity is set to the file value, never added).
    items.push({
      name,
      category: mapping.category ? String(get('category') ?? '').trim() || null : null,
      unit: mapping.unit ? String(get('unit') ?? '').trim().toLowerCase() || null : null,
      buyPrice: mapping.buyPrice ? buyPrice : null,
      sellPrice: mapping.sellPrice ? sellPrice : null,
      qty: mapping.qty ? qty : null,
      lowStockAt: mapping.lowStockAt ? lowStockAt : null,
    });
  });
  return { items, skipped, errors };
}

// Merge imported items into existing stock. Match by name (case-insensitive):
// existing items are updated, new items are added. Quantity and prices are
// REPLACED by the file values (never added); a null field (column not in
// the file) keeps the existing value. New items get the usual defaults.
// Returns { items, added, updated }.
export function normalizeItemName(name) {
  return String(name ?? '').trim().toLowerCase();
}

// If the same item name appears twice in one sheet, keep the LAST row
// (matches the database upsert-by-name behaviour).
export function dedupeImportItems(imported) {
  const byName = new Map();
  for (const item of imported) byName.set(normalizeItemName(item.name), item);
  return [...byName.values()];
}

export function mergeImport(existing, imported) {
  const result = existing.map((i) => ({ ...i }));
  const indexByName = new Map(result.map((i, idx) => [i.name.trim().toLowerCase(), idx]));
  let added = 0;
  let updated = 0;
  imported.forEach((imp, n) => {
    const key = imp.name.trim().toLowerCase();
    if (indexByName.has(key)) {
      const idx = indexByName.get(key);
      const merged = { ...result[idx] };
      for (const [field, value] of Object.entries(imp)) {
        if (value !== null && value !== undefined) merged[field] = value;
      }
      result[idx] = { ...merged, id: result[idx].id };
      updated++;
    } else {
      indexByName.set(key, result.length);
      result.push({
        category: 'Building Items',
        unit: 'piece',
        buyPrice: 0,
        sellPrice: 0,
        qty: 0,
        lowStockAt: 5,
        ...Object.fromEntries(
          Object.entries(imp).filter(([, v]) => v !== null && v !== undefined)
        ),
        id: `item-import-${Date.now()}-${n}`,
      });
      added++;
    }
  });
  return { items: result, added, updated };
}

export const EXPORT_HEADERS = [
  'Item',
  'Category',
  'Unit',
  'Buying Price',
  'Selling Price',
  'Quantity',
  'Low Stock',
];

export function stockExportRows(items) {
  return items.map((i) => ({
    Item: i.name,
    Category: i.category,
    Unit: i.unit,
    'Buying Price': i.buyPrice,
    'Selling Price': i.sellPrice,
    Quantity: i.qty,
    'Low Stock': i.lowStockAt,
  }));
}

export function billsExportRows(bills) {
  return bills.map((b) => ({
    'Bill No': b.billNo,
    Date: new Date(b.date).toLocaleString('en-IN'),
    Customer: b.customer || '',
    Phone: b.phone || '',
    Items: b.lines.map((l) => `${l.name} x${l.qty}`).join('; '),
    Subtotal: b.subtotal,
    Discount: b.discount,
    'GST %': b.gstPct,
    'GST Amount': b.gstAmount,
    Total: b.total,
    'Profit Estimate': b.profit,
  }));
}

export function templateRows() {
  return [
    {
      Item: 'Ramco Cement 50kg',
      Category: 'Ramco Cement',
      Unit: 'bag',
      'Buying Price': 360,
      'Selling Price': 410,
      Quantity: 200,
      'Low Stock': 40,
    },
    {
      Item: 'JR TMT Steel 10mm',
      Category: 'JR TMT Steel',
      Unit: 'kg',
      'Buying Price': 61,
      'Selling Price': 71,
      Quantity: 1800,
      'Low Stock': 300,
    },
    {
      Item: 'PVC Pipe 1 inch',
      Category: 'Pipes',
      Unit: 'piece',
      'Buying Price': 180,
      'Selling Price': 240,
      Quantity: 120,
      'Low Stock': 20,
    },
  ];
}

// ---------- WhatsApp bill sending (wa.me click-to-chat) ----------

// Normalise a customer phone number for wa.me (digits only, with country
// code). Indian numbers: 10 digits -> prefix 91; leading 0 or +91 stripped.
// Returns '' when the number cannot be a valid WhatsApp number.
export function normalizeWhatsAppNumber(phone) {
  let digits = String(phone ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2); // international prefix
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = '91' + digits;
  // wa.me needs full international format: 11-15 digits, no leading zero.
  if (digits.length < 11 || digits.length > 15 || digits.startsWith('0')) return '';
  return digits;
}

export function isValidWhatsAppNumber(phone) {
  return normalizeWhatsAppNumber(phone) !== '';
}

// Nicely formatted bill text for WhatsApp. WhatsApp markup: *bold*.
export function billWhatsAppMessage(bill) {
  const date = new Date(bill.date).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const lines = [
    '*Lucky Hardwares*',
    'Perunali',
    '',
    `Bill #${bill.billNo} · ${date}`,
  ];
  if (bill.customer) lines.push(`Customer: ${bill.customer}`);
  lines.push('', '*Items*');
  for (const l of bill.lines) {
    const amount = l.amount ?? round2(l.qty * l.rate);
    lines.push(`${l.name} x ${l.qty} ${l.unit || ''} = ${formatINR(amount)}`.replace(/\s+/g, ' '));
  }
  lines.push('', `Subtotal: ${formatINR(bill.subtotal)}`);
  if (bill.discount > 0) lines.push(`Discount: − ${formatINR(bill.discount)}`);
  if (bill.gstAmount > 0) lines.push(`GST (${bill.gstPct}%): + ${formatINR(bill.gstAmount)}`);
  lines.push(`*Total: ${formatINR(bill.total)}*`, '', 'Thank you! நன்றி 🙏');
  return lines.join('\n');
}

// Full wa.me link with the bill prefilled, or '' if the number is invalid.
// Opens WhatsApp with the message ready; the user taps Send there.
export function whatsappBillUrl(bill, phone = bill?.phone) {
  const number = normalizeWhatsAppNumber(phone);
  if (!number) return '';
  return `https://wa.me/${number}?text=${encodeURIComponent(billWhatsAppMessage(bill))}`;
}

// ---------- Customer returns (from the Bills list) ----------

// returns: [{ id, billId, refund, date, lines: [{ billItemId, qty, ... }] }]
// Map of bill_item_id -> total quantity already returned (all conditions).
export function returnedQtyByBillItem(returns = []) {
  const map = {};
  for (const ret of returns || []) {
    for (const line of ret.lines || []) {
      if (!line.billItemId) continue;
      map[line.billItemId] = round2((map[line.billItemId] || 0) + (Number(line.qty) || 0));
    }
  }
  return map;
}

export function maxReturnQty(billLine, alreadyReturned = 0) {
  return Math.max(0, round2((Number(billLine?.qty) || 0) - (Number(alreadyReturned) || 0)));
}

// Refund for return lines [{ billItemId, qty }] against a bill.
// Discount and GST are applied proportionally: the customer paid
// bill.total for bill.subtotal worth of items, so each returned rupee of
// line value refunds total/subtotal rupees. Returning everything refunds
// exactly the bill total. The database recomputes this server-side.
export function calcRefund(bill, returnLines = []) {
  if (!bill) return 0;
  const byId = new Map((bill.lines || []).map((l) => [l.billItemId, l]));
  const lineValue = (returnLines || []).reduce((s, rl) => {
    const line = byId.get(rl.billItemId);
    if (!line) return s;
    return s + (Number(rl.qty) || 0) * (Number(line.rate) || 0);
  }, 0);
  const factor = bill.subtotal > 0 ? bill.total / bill.subtotal : 1;
  return round2(lineValue * factor);
}

// returnLines: [{ billItemId, qty, condition }] — qty 0 lines are ignored.
// alreadyReturned: map from returnedQtyByBillItem().
export function validateReturn(bill, returnLines = [], alreadyReturned = {}) {
  const errors = [];
  if (!bill) return ['Bill not found.'];
  const byId = new Map((bill.lines || []).map((l) => [l.billItemId, l]));
  const totals = new Map();
  for (const rl of returnLines || []) {
    const qty = Number(rl.qty) || 0;
    if (qty === 0) continue;
    if (!byId.has(rl.billItemId)) {
      errors.push('An item in this return is not on this bill.');
      continue;
    }
    if (qty < 0) errors.push(`${byId.get(rl.billItemId).name}: return quantity cannot be negative.`);
    if (rl.condition && !['good', 'damaged'].includes(rl.condition)) {
      errors.push(`${byId.get(rl.billItemId).name}: choose Good or Damaged.`);
    }
    totals.set(rl.billItemId, round2((totals.get(rl.billItemId) || 0) + qty));
  }
  if (totals.size === 0) errors.push('Return panna item quantity podunga.');
  for (const [billItemId, qty] of totals) {
    const line = byId.get(billItemId);
    const max = maxReturnQty(line, alreadyReturned[billItemId] || 0);
    if (qty > max) {
      errors.push(
        `${line.name}: sold ${line.qty} ${line.unit || ''}, already returned ${alreadyReturned[billItemId] || 0} — max return ${max}.`
      );
    }
  }
  return errors;
}

export function totalRefunds(returns = []) {
  return round2((returns || []).reduce((s, r) => s + (Number(r.refund) || 0), 0));
}

export function refundsOnDay(returns = [], date = new Date()) {
  return round2(
    (returns || [])
      .filter((r) => isSameDay(r.date, date))
      .reduce((s, r) => s + (Number(r.refund) || 0), 0)
  );
}

// ---------- Daily bill numbering (Asia/Kolkata) ----------

// Calendar date (YYYY-MM-DD) in Asia/Kolkata for a date/ISO string.
export function istDateString(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  // en-CA gives YYYY-MM-DD.
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

// Which shop day a bill belongs to (server bill_date when available).
export function billDayKey(bill) {
  return bill?.billDate || istDateString(bill?.date);
}

// Bill numbers restart from 1 every day: today's next number is one more
// than the highest bill number issued today (IST), or 1 if none yet.
// The database counter (create_bill) is the source of truth on save.
export function nextBillNoForToday(bills = [], now = new Date()) {
  const today = istDateString(now);
  const maxToday = (bills || [])
    .filter((b) => billDayKey(b) === today)
    .reduce((m, b) => Math.max(m, Number(b.billNo) || 0), 0);
  return maxToday + 1;
}

// ---------- Daily profit + sales report (Reports tab) ----------

function lookupItem(itemsById, itemId) {
  if (!itemsById || !itemId) return null;
  if (itemsById instanceof Map) return itemsById.get(itemId) || null;
  if (Array.isArray(itemsById)) return itemsById.find((i) => i.id === itemId) || null;
  return itemsById[itemId] || null;
}

// Buying price for a sold/returned line: the price captured on the bill
// line first, then the item's current buying price. 0/missing = unknown.
function lineBuyPrice(line, itemsById) {
  if (Number(line?.buyPrice) > 0) return Number(line.buyPrice);
  const item = lookupItem(itemsById, line?.itemId);
  if (item && Number(item.buyPrice) > 0) return Number(item.buyPrice);
  return null;
}

// One shop day (Asia/Kolkata) report.
//   bills, returns: full arrays as loaded by db.js (any dates; filtered here)
//   itemsById: Map / object / array of stock items (for buying prices)
//   dateIST: 'YYYY-MM-DD' shop day
// Day-activity view: bills issued that day, refunds given that day (a return
// of yesterday's bill counts against today, when the money went back).
// Item sales use each bill's total/subtotal factor so discount and GST are
// spread proportionally, exactly like refunds. Profit is an ESTIMATE:
// net sales minus buying-price cost. Good-condition returns recover their
// cost (item back in stock); damaged returns do not. Items with no buying
// price are flagged unknownCost, excluded from cost, and counted.
export function dailyReport(bills = [], returns = [], itemsById = {}, dateIST = istDateString()) {
  const dayBills = (bills || []).filter((b) => billDayKey(b) === dateIST);
  const dayReturns = (returns || []).filter((r) => istDateString(r.date) === dateIST);
  const billById = new Map((bills || []).map((b) => [b.id, b]));
  const billLineById = new Map();
  for (const b of bills || []) {
    for (const l of b.lines || []) if (l.billItemId) billLineById.set(l.billItemId, l);
  }

  const grossSales = round2(dayBills.reduce((s, b) => s + (Number(b.total) || 0), 0));
  const refunds = round2(dayReturns.reduce((s, r) => s + (Number(r.refund) || 0), 0));
  const netSales = round2(grossSales - refunds);

  const byItem = new Map();
  const entryFor = (name, unit) => {
    const key = normalizeItemName(name);
    if (!byItem.has(key)) {
      byItem.set(key, {
        name: name || 'Item',
        unit: unit || 'piece',
        qtySold: 0,
        qtyReturned: 0,
        netQty: 0,
        sales: 0,
        cost: 0,
        profit: 0,
        unknownCost: false,
      });
    }
    return byItem.get(key);
  };

  for (const bill of dayBills) {
    const factor = bill.subtotal > 0 ? bill.total / bill.subtotal : 1;
    for (const line of bill.lines || []) {
      const e = entryFor(line.name, line.unit);
      const qty = Number(line.qty) || 0;
      e.qtySold = round2(e.qtySold + qty);
      e.sales = round2(e.sales + qty * (Number(line.rate) || 0) * factor);
      const buy = lineBuyPrice(line, itemsById);
      if (buy === null) e.unknownCost = true;
      else e.cost = round2(e.cost + qty * buy);
    }
  }

  for (const ret of dayReturns) {
    const bill = billById.get(ret.billId);
    const factor = bill && bill.subtotal > 0 ? bill.total / bill.subtotal : 1;
    // Allocate the actual refund across its lines by line value.
    const raw = (ret.lines || []).map(
      (l) => (Number(l.qty) || 0) * (Number(l.price) || 0) * factor
    );
    const rawTotal = raw.reduce((s, v) => s + v, 0);
    (ret.lines || []).forEach((line, i) => {
      const orig = billLineById.get(line.billItemId);
      const e = entryFor(line.name || orig?.name, orig?.unit);
      const qty = Number(line.qty) || 0;
      e.qtyReturned = round2(e.qtyReturned + qty);
      const share =
        rawTotal > 0 ? ((Number(ret.refund) || 0) * raw[i]) / rawTotal : raw[i];
      e.sales = round2(e.sales - share);
      // Only good-condition returns recover cost (item is back in stock).
      if ((line.condition || 'good') === 'good') {
        const buy = lineBuyPrice(
          { buyPrice: orig?.buyPrice, itemId: line.itemId ?? orig?.itemId },
          itemsById
        );
        if (buy === null) e.unknownCost = true;
        else e.cost = round2(e.cost - qty * buy);
      }
    });
  }

  const itemWise = [...byItem.values()]
    .map((e) => ({
      ...e,
      netQty: round2(e.qtySold - e.qtyReturned),
      sales: round2(e.sales),
      cost: round2(e.cost),
      profit: round2(e.sales - e.cost),
    }))
    .sort((a, b) => b.sales - a.sales);

  const totalCost = round2(itemWise.reduce((s, e) => s + e.cost, 0));
  const profit = round2(netSales - totalCost);
  const unknownCostItems = itemWise.filter((e) => e.unknownCost);

  return {
    date: dateIST,
    billCount: dayBills.length,
    returnCount: dayReturns.length,
    grossSales,
    refunds,
    netSales,
    totalCost,
    profit,
    profitMarginPct: netSales > 0 ? round2((profit / netSales) * 100) : 0,
    itemWise,
    topItems: itemWise.slice(0, 5),
    unknownCostCount: unknownCostItems.length,
    unknownCostItems: unknownCostItems.map((e) => e.name),
    profitNote:
      'Profit estimate: net sales (discount/GST adjust panni) minus buying-price cost. GST/expense separate-a account-la paakanum.',
  };
}

// ---------------------------------------------------------- clear all data
// Typing this exact word is the second confirmation before the app calls
// clear_stock() / clear_bills() (each deletes only its own data).
export const CLEAR_CONFIRM_WORD = 'CLEAR';

export function isClearConfirmed(text) {
  return String(text ?? '').trim().toUpperCase() === CLEAR_CONFIRM_WORD;
}

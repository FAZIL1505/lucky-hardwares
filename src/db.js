// Supabase data layer for the private Lucky Hardwares app.
// Config comes ONLY from build-time env vars:
//   VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY
// The anon key is safe to ship in the website: Row Level Security in
// supabase/setup.sql means it can read/write nothing without login, and
// a logged-in user can only touch their own rows. Never put the
// service_role key here.
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env?.VITE_SUPABASE_URL;
const anonKey = import.meta.env?.VITE_SUPABASE_ANON_KEY;

export const missingConfig = [
  ...(!url ? ['VITE_SUPABASE_URL'] : []),
  ...(!anonKey ? ['VITE_SUPABASE_ANON_KEY'] : []),
];
export const isConfigured = missingConfig.length === 0;

export const supabase = isConfigured ? createClient(url, anonKey) : null;

// ------------------------------------------------------------ row mapping
const num = (v) => Number(v) || 0;

export function mapItem(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category || 'Building Items',
    unit: row.unit || 'piece',
    buyPrice: num(row.buy_price),
    sellPrice: num(row.sell_price),
    qty: num(row.qty),
    lowStockAt: num(row.low_stock_at),
  };
}

export function mapBill(row) {
  const rawLines = row.bill_items || row.lines || [];
  return {
    id: row.id,
    billNo: num(row.bill_no),
    billDate: row.bill_date || null,
    date: row.created_at,
    customer: row.customer_name || '',
    phone: row.customer_phone || '',
    lines: rawLines.map((l) => ({
      billItemId: l.id ?? l.bill_item_id ?? null,
      itemId: l.item_id,
      name: l.item_name ?? l.name,
      unit: l.unit || 'piece',
      qty: num(l.qty),
      rate: num(l.rate),
      buyPrice: num(l.buy_price),
      amount: num(l.amount),
    })),
    subtotal: num(row.subtotal),
    discount: num(row.discount),
    gstPct: num(row.gst_pct),
    gstAmount: num(row.gst_amount),
    total: num(row.total),
    profit: num(row.profit),
  };
}

export function mapReturn(row) {
  const rawLines = row.bill_return_items || row.lines || [];
  return {
    id: row.id,
    billId: row.bill_id,
    refund: num(row.refund_amount),
    date: row.created_at,
    lines: rawLines.map((l) => ({
      billItemId: l.bill_item_id,
      itemId: l.item_id ?? null,
      name: l.item_name ?? l.name,
      qty: num(l.quantity ?? l.qty),
      price: num(l.price),
      condition: l.condition || 'good',
    })),
  };
}

function itemToRow(item) {
  // Null means "not in the Excel file": import_items keeps the existing
  // value for that field. Present values REPLACE quantity/price exactly
  // (quantity is set to the file value, never added to old stock).
  const orNull = (v) => (v === null || v === undefined ? null : num(v));
  return {
    name: item.name.trim(),
    category: item.category || null,
    unit: item.unit || null,
    buy_price: orNull(item.buyPrice),
    sell_price: orNull(item.sellPrice),
    qty: orNull(item.qty),
    low_stock_at: orNull(item.lowStockAt),
  };
}

// Direct add/edit always writes complete values (defaults filled in);
// only Excel import passes nulls for columns missing from the file.
function withItemDefaults(item) {
  return {
    category: 'Building Items',
    unit: 'piece',
    buyPrice: 0,
    sellPrice: 0,
    qty: 0,
    lowStockAt: 5,
    ...Object.fromEntries(
      Object.entries(item).filter(([, v]) => v !== null && v !== undefined && v !== '')
    ),
  };
}

function fail(error, fallback) {
  const message = error?.message || fallback;
  throw new Error(message);
}

// ------------------------------------------------------------------- auth
export async function getSession() {
  const { data, error } = await supabase.auth.getSession();
  if (error) fail(error, 'Could not check login');
  return data.session;
}

export function onAuthChange(callback) {
  const { data } = supabase.auth.onAuthStateChange((_event, session) => callback(session));
  return () => data.subscription.unsubscribe();
}

export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });
  if (error) {
    if (/invalid login credentials/i.test(error.message)) {
      throw new Error('Wrong email or password. Check and try again.');
    }
    fail(error, 'Login failed');
  }
  return data.session;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) fail(error, 'Logout failed');
}

// ------------------------------------------------------------------- read
async function fetchAllRows(table, select, orderColumn, ascending) {
  const pageSize = 1000;
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from(table)
      .select(select)
      .order(orderColumn, { ascending })
      .range(from, from + pageSize - 1);
    if (error) fail(error, `Could not load ${table}`);
    rows.push(...data);
    if (data.length < pageSize) break;
  }
  return rows;
}

// Returns live in tables added by supabase/add-returns.sql. Until the owner
// runs that one-time migration, this fetch fails — the rest of the app must
// still load, with returned quantities shown as 0. So returns are fetched
// separately and any failure here is tolerated (returnsReady: false);
// saving a return before the migration shows a clear setup error instead.
async function fetchReturns() {
  try {
    const rows = await fetchAllRows(
      'bill_returns',
      '*, bill_return_items(*)',
      'created_at',
      false
    );
    return { returns: rows.map(mapReturn), returnsReady: true };
  } catch {
    return { returns: [], returnsReady: false };
  }
}

export async function fetchShopData() {
  const [itemRows, billRows, returnsData] = await Promise.all([
    fetchAllRows('items', '*', 'name', true),
    fetchAllRows('bills', '*, bill_items(*)', 'created_at', false),
    fetchReturns(),
  ]);
  return {
    items: itemRows.map(mapItem),
    bills: billRows.map(mapBill),
    returns: returnsData.returns,
    returnsReady: returnsData.returnsReady,
  };
}

// ------------------------------------------------------------------ items
export async function addItem(item) {
  const { data, error } = await supabase.from('items').insert(itemToRow(withItemDefaults(item))).select().single();
  if (error) {
    if (error.code === '23505') throw new Error(`"${item.name}" is already in stock. Edit that item instead.`);
    fail(error, 'Could not add item');
  }
  return mapItem(data);
}

export async function updateItem(item) {
  const { data, error } = await supabase
    .from('items')
    .update(itemToRow(withItemDefaults(item)))
    .eq('id', item.id)
    .select()
    .single();
  if (error) {
    if (error.code === '23505') throw new Error(`Another item already has the name "${item.name}".`);
    fail(error, 'Could not update item');
  }
  return mapItem(data);
}

export async function deleteItem(id) {
  const { error } = await supabase.from('items').delete().eq('id', id);
  if (error) fail(error, 'Could not delete item');
}

export async function adjustStock(itemId, delta) {
  const { data, error } = await supabase.rpc('adjust_stock', {
    p_item_id: itemId,
    p_delta: delta,
  });
  if (error) fail(error, 'Could not adjust stock');
  return mapItem(data);
}

// Excel import / sample load: one transactional upsert by item name.
export async function importItems(items) {
  const { data, error } = await supabase.rpc('import_items', {
    p_items: items.map(itemToRow),
  });
  if (error) fail(error, 'Import failed — nothing was changed');
  return { added: num(data?.added), updated: num(data?.updated) };
}

// ------------------------------------------------------------------ bills
// The database checks stock, computes totals from real prices, inserts the
// bill and reduces stock atomically (see create_bill in supabase/setup.sql).
export async function createBill({ customer, phone, discount, gstPct, lines }) {
  const { data, error } = await supabase.rpc('create_bill', {
    p_customer_name: customer || '',
    p_customer_phone: phone || '',
    p_discount: num(discount),
    p_gst_pct: num(gstPct),
    p_lines: lines.map((l) => ({ item_id: l.itemId, qty: num(l.qty) })),
  });
  if (error) fail(error, 'Could not save bill — stock was not changed');
  return mapBill(data);
}


// ---------------------------------------------------------------- returns
// The database validates quantities (sold - already returned), computes
// the refund from bill line prices with discount/GST applied
// proportionally, records the return, and adds good-condition items back
// to stock atomically (see create_return in supabase/add-returns.sql).
// lines: [{ billItemId, qty, condition: 'good' | 'damaged' }]
export async function createReturn(billId, lines) {
  const { data, error } = await supabase.rpc('create_return', {
    p_bill_id: billId,
    p_lines: lines.map((l) => ({
      bill_item_id: l.billItemId,
      qty: num(l.qty),
      condition: l.condition || 'good',
    })),
  });
  if (error) {
    const msg = error.message || '';
    if (
      error.code === 'PGRST202' ||
      error.code === 'PGRST205' ||
      error.code === '42P01' ||
      /create_return|bill_returns|bill_return_items|schema cache|does not exist/i.test(msg)
    ) {
      throw new Error(
        'Return setup innum mudiyala baaji: Supabase SQL Editor-la update-2026-12-25.sql file run pannunga, apram return save aagum.'
      );
    }
    fail(error, 'Could not save return — stock was not changed');
  }
  return mapReturn(data);
}

// Delete one bill: database restores stock quantities and removes the bill
// atomically; blocked when returns exist for the bill (see delete_bill in
// supabase/update-2026-12-25.sql).
export async function deleteBill(billId) {
  const { data, error } = await supabase.rpc('delete_bill', { p_bill_id: billId });
  if (error) {
    const msg = error.message || '';
    if (
      error.code === 'PGRST202' ||
      /delete_bill|schema cache|does not exist/i.test(msg)
    ) {
      throw new Error(
        'Delete setup innum mudiyala baaji: Supabase SQL Editor-la update-2026-12-25.sql file run pannunga, apram delete work aagum.'
      );
    }
    fail(error, 'Could not delete bill — stock was not changed');
  }
  return { id: data?.id, billNo: num(data?.bill_no), total: num(data?.total) };
}

// Two separate clear options (see supabase/add-clear-options.sql):
//   clearStock() -> items only; bills/returns history stays readable
//                   (bill line item names are snapshots, item_id nulled).
//   clearBills() -> bills + lines + returns + bill counters only;
//                   stock items and quantities stay as they are.
// Both irreversible. Until the owner runs the one-time migration, these
// show a clear setup error and delete nothing.
async function clearRpc(fnName, fallback) {
  const { data, error } = await supabase.rpc(fnName);
  if (error) {
    const msg = error.message || '';
    if (
      error.code === 'PGRST202' ||
      new RegExp(`${fnName}|schema cache|does not exist`, 'i').test(msg)
    ) {
      throw new Error(
        'Clear setup innum mudiyala baaji: Supabase SQL Editor-la add-clear-options.sql file run pannunga, apram clear work aagum. Ippo edhuvum delete aagala.'
      );
    }
    fail(error, fallback);
  }
  return data || {};
}

export async function clearStock() {
  const data = await clearRpc('clear_stock', 'Could not clear stock — edhuvum delete aagala');
  return { items: num(data.items) };
}

export async function clearBills() {
  const data = await clearRpc('clear_bills', 'Could not clear bills — edhuvum delete aagala');
  return {
    bills: num(data.bills),
    billItems: num(data.bill_items),
    returns: num(data.returns),
    returnItems: num(data.return_items),
  };
}

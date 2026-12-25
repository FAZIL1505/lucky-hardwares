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
    date: row.created_at,
    customer: row.customer_name || '',
    phone: row.customer_phone || '',
    lines: rawLines.map((l) => ({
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

function itemToRow(item) {
  return {
    name: item.name.trim(),
    category: item.category || 'Building Items',
    unit: item.unit || 'piece',
    buy_price: num(item.buyPrice),
    sell_price: num(item.sellPrice),
    qty: num(item.qty),
    low_stock_at: num(item.lowStockAt),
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

export async function fetchShopData() {
  const [itemRows, billRows] = await Promise.all([
    fetchAllRows('items', '*', 'name', true),
    fetchAllRows('bills', '*, bill_items(*)', 'created_at', false),
  ]);
  return { items: itemRows.map(mapItem), bills: billRows.map(mapBill) };
}

// ------------------------------------------------------------------ items
export async function addItem(item) {
  const { data, error } = await supabase.from('items').insert(itemToRow(item)).select().single();
  if (error) {
    if (error.code === '23505') throw new Error(`"${item.name}" is already in stock. Edit that item instead.`);
    fail(error, 'Could not add item');
  }
  return mapItem(data);
}

export async function updateItem(item) {
  const { data, error } = await supabase
    .from('items')
    .update(itemToRow(item))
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

export async function deleteAllBills() {
  // RLS limits this to the logged-in owner's bills. Bill numbers keep
  // counting up (the counter is not reset), so numbers are never reused.
  const { error } = await supabase.from('bills').delete().gte('bill_no', 0);
  if (error) fail(error, 'Could not delete bills');
}

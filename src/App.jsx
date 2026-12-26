import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CATEGORIES,
  UNITS,
  formatINR,
  round2,
  seedItems,
  calcBillTotals,
  validateCart,
  isLowStock,
  lowStockItems,
  filterStockItems,
  LOW_STOCK_CATEGORY,
  stockValue,
  isSameDay,
  salesByDay,
  topSellingItems,
  itemsToCSV,
  billsToCSV,
  IMPORT_FIELDS,
  detectMapping,
  rowsToImport,
  dedupeImportItems,
  stockExportRows,
  billsExportRows,
  templateRows,
  normalizeWhatsAppNumber,
  whatsappBillUrl,
  returnedQtyByBillItem,
  maxReturnQty,
  calcRefund,
  validateReturn,
  totalRefunds,
  refundsOnDay,
  nextBillNoForToday,
  istDateString,
  dailyReport,
  CLEAR_CONFIRM_WORD,
  isClearConfirmed,
} from './logic.js';
import {
  isConfigured,
  missingConfig,
  getSession,
  onAuthChange,
  signIn,
  signOut,
  fetchShopData,
  addItem,
  updateItem,
  deleteItem,
  adjustStock,
  importItems,
  createBill,
  createReturn,
  deleteBill,
  clearStock,
  clearBills,
} from './db.js';

const LOGO = `${import.meta.env.BASE_URL}logo.jpg`;

async function downloadXlsx(filename, rows, sheetName) {
  const XLSX = await import('xlsx');
  const ws = XLSX.utils.json_to_sheet(rows);
  ws['!cols'] = Object.keys(rows[0] || {}).map((k) => ({ wch: Math.max(k.length + 2, 14) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, filename);
}

const TABS = [
  ['dashboard', '🏠 Dashboard'],
  ['billing', '🧾 New Bill'],
  ['stock', '📦 Stock'],
  ['bills', '🗂 Bills'],
  ['reports', '📊 Reports'],
  ['settings', '⚙️ Settings'],
];

function downloadCSV(filename, text) {
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function SetupScreen() {
  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <img className="auth-logo" src={LOGO} alt="Lucky Hardwares logo" />
        <h1>Lucky Hardwares</h1>
        <p className="hint">Perunali · Billing &amp; Stock</p>
        <h2>Setup not finished yet</h2>
        <p>
          This website is built, but it is not connected to the shop database yet.
          The missing setting{missingConfig.length > 1 ? 's are' : ' is'}:
        </p>
        <ul className="setup-list">
          {missingConfig.map((name) => (
            <li key={name}><code>{name}</code></li>
          ))}
        </ul>
        <p className="hint">
          Add the Supabase Project URL and anon key as hosting environment
          variables, then redeploy. Full steps are in the project README.
          No stock data is shown until setup is complete.
        </p>
      </div>
    </div>
  );
}

function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signIn(email, password);
      // onAuthChange in App swaps to the shop screens.
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="auth-card" onSubmit={submit}>
        <img className="auth-logo" src={LOGO} alt="Lucky Hardwares logo" />
        <h1>Lucky Hardwares</h1>
        <p className="hint">Perunali · Billing &amp; Stock · Private login</p>
        <label>
          Email
          <input
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Shop login email"
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Password"
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="primary wide big-btn" type="submit" disabled={busy}>
          {busy ? 'Logging in…' : '🔐 Login'}
        </button>
        <p className="hint">
          Use the same login on Android, iPhone, and laptop — stock stays in
          sync on every device.
        </p>
      </form>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = checking
  const [data, setData] = useState(null); // null = not loaded yet
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [tab, setTab] = useState('dashboard');
  const [toast, setToast] = useState('');
  const [viewBill, setViewBill] = useState(null);
  const sessionRef = useRef(null);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const fresh = await fetchShopData();
      setData(fresh);
      setLoadError('');
      return fresh;
    } catch (err) {
      setLoadError(err.message);
      throw err;
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!isConfigured) return undefined;
    let alive = true;
    getSession()
      .then((s) => { if (alive) setSession(s); })
      .catch(() => { if (alive) setSession(null); });
    const unsubscribe = onAuthChange((s) => {
      if (!alive) return;
      const changedUser = sessionRef.current?.user?.id !== s?.user?.id;
      sessionRef.current = s;
      setSession(s);
      if (!s) setData(null);
      else if (changedUser) setData(null);
    });
    return () => { alive = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (session && data === null) {
      refresh().catch(() => {});
    }
  }, [session, data, refresh]);

  // Coming back to the app/tab shows the latest cloud data.
  useEffect(() => {
    if (!session) return undefined;
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [session, refresh]);

  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  if (!isConfigured) return <SetupScreen />;
  if (session === undefined) {
    return (
      <div className="auth-wrap">
        <div className="auth-card"><p className="hint">Checking login…</p></div>
      </div>
    );
  }
  if (!session) return <LoginScreen />;

  const items = data?.items ?? [];
  const bills = data?.bills ?? [];
  const returns = data?.returns ?? [];
  const todayBills = bills.filter((b) => isSameDay(b.date));
  const todayRefunds = refundsOnDay(returns);
  // Today's sales net of refunds given today.
  const todaySales = round2(todayBills.reduce((s, b) => s + b.total, 0) - todayRefunds);
  const low = lowStockItems(items);
  // Bill numbers restart from 1 every day (Asia/Kolkata).
  const nextBillNo = nextBillNoForToday(bills);

  // Run a cloud change, then reload so every screen shows latest data.
  const mutate = async (action, successMessage) => {
    const result = await action();
    await refresh();
    if (successMessage) setToast(successMessage);
    return result;
  };

  return (
    <div className="app">
      <header className="header no-print">
        <img className="header-logo" src={LOGO} alt="" />
        <div className="grow">
          <h1>Lucky Hardwares</h1>
          <p>Perunali · Billing &amp; Stock · கட்டுமானப் பொருட்கள்</p>
        </div>
        <div className="header-sales">
          <span>Today</span>
          <strong>{formatINR(todaySales)}</strong>
        </div>
        <div className="header-actions">
          <button
            className="header-btn"
            onClick={() => refresh().then(() => setToast('Latest stock loaded')).catch((e) => setToast(e.message))}
            disabled={refreshing}
            title="Reload latest stock from cloud"
          >
            {refreshing ? '…' : '↻ Refresh'}
          </button>
          <button
            className="header-btn"
            onClick={() => signOut().catch((e) => setToast(e.message))}
          >
            Logout
          </button>
        </div>
      </header>

      <nav className="tabs no-print">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            className={tab === key ? 'tab active' : 'tab'}
            onClick={() => setTab(key)}
          >
            {label}
            {key === 'stock' && low.length > 0 && <span className="badge">{low.length}</span>}
          </button>
        ))}
      </nav>

      <main className="main no-print">
        {data === null && !loadError && <p className="empty">Loading your stock from the cloud…</p>}
        {loadError && (
          <div className="panel">
            <p className="error">Could not load shop data: {loadError}</p>
            <p className="hint">Check internet connection, then try again. Your saved stock is safe in the cloud.</p>
            <button className="primary" onClick={() => refresh().catch(() => {})} disabled={refreshing}>
              {refreshing ? 'Trying…' : 'Try again'}
            </button>
          </div>
        )}
        {data !== null && tab === 'dashboard' && (
          <Dashboard
            items={items}
            bills={bills}
            todayBills={todayBills}
            todaySales={todaySales}
            todayRefunds={todayRefunds}
            low={low}
            go={setTab}
            viewBill={setViewBill}
          />
        )}
        {data !== null && tab === 'billing' && (
          <Billing
            items={items}
            nextBillNo={nextBillNo}
            onSave={async (billInput) => {
              const bill = await mutate(() => createBill(billInput));
              setToast(`Bill #${bill.billNo} saved · ${formatINR(bill.total)}`);
              setViewBill(bill);
              setTab('bills');
            }}
          />
        )}
        {data !== null && tab === 'stock' && (
          <Stock
            items={items}
            toast={setToast}
            onAdd={(item) => mutate(() => addItem(item), `Added ${item.name}`)}
            onUpdate={(item) => mutate(() => updateItem(item), `Updated ${item.name}`)}
            onDelete={(item) => mutate(() => deleteItem(item.id), `Deleted ${item.name}`)}
            onAdjust={(item, delta) =>
              mutate(
                () => adjustStock(item.id, delta),
                `${delta > 0 ? 'Stock in' : 'Stock out'}: ${item.name} ${delta > 0 ? '+' : '−'}${Math.abs(delta)} ${item.unit}`
              )
            }
            onImport={async (imported) => {
              const result = await importItems(dedupeImportItems(imported));
              await refresh();
              return result;
            }}
          />
        )}
        {data !== null && tab === 'bills' && (
          <Bills
            bills={bills}
            returns={returns}
            viewBill={setViewBill}
            onReturn={async (bill, lines) => {
              const ret = await mutate(() => createReturn(bill.id, lines));
              setToast(`Return save aayiduchu · Refund ${formatINR(ret.refund)}`);
              return ret;
            }}
            onDeleteBill={async (bill) => {
              await mutate(() => deleteBill(bill.id));
              setToast(`Bill #${bill.billNo} delete aayiduchu · stock thirumba add aayiduchu`);
            }}
          />
        )}
        {data !== null && tab === 'reports' && <Reports items={items} bills={bills} returns={returns} />}
        {data !== null && tab === 'settings' && (
          <Settings
            items={items}
            bills={bills}
            email={session.user?.email || ''}
            loadSample={async () => {
              const result = await importItems(seedItems());
              await refresh();
              setToast(`Sample items loaded (added ${result.added}, updated ${result.updated}) — sample prices, not real prices`);
              setTab('stock');
            }}
            clearStockAction={async () => {
              await mutate(() => clearStock(), 'Stock clear aayiduchu · bills apdiye iruku');
            }}
            clearBillsAction={async () => {
              await mutate(() => clearBills(), 'Bills clear aayiduchu · stock apdiye iruku');
            }}
            logout={() => signOut().catch((e) => setToast(e.message))}
          />
        )}
      </main>

      {toast && <div className="toast no-print">{toast}</div>}
      {viewBill && <Invoice bill={viewBill} close={() => setViewBill(null)} />}
    </div>
  );
}

function Dashboard({ items, bills, todayBills, todaySales, todayRefunds = 0, low, go, viewBill }) {
  return (
    <section>
      {items.length === 0 && (
        <div className="panel">
          <h3>👋 Stock is empty</h3>
          <p className="hint">
            Upload your Excel stock sheet from your laptop to start — go to the
            Stock tab and tap “Upload stock sheet”. Or add items one by one.
            Nothing sample is added automatically.
          </p>
          <button className="primary" onClick={() => go('stock')}>📗 Upload Excel Stock</button>
        </div>
      )}
      <div className="cards">
        <div className="card big">
          <span>Today's Sales · இன்றைய விற்பனை</span>
          <strong>{formatINR(todaySales)}</strong>
          <small>
            {todayBills.length} bill{todayBills.length === 1 ? '' : 's'} today
            {todayRefunds > 0 ? ` · Returns −${formatINR(todayRefunds)}` : ''}
          </small>
        </div>
        <div className="card">
          <span>Stock Items</span>
          <strong>{items.length}</strong>
          <small>Value {formatINR(stockValue(items))}</small>
        </div>
        <div className={low.length ? 'card warn' : 'card'}>
          <span>Low Stock · குறைந்த இருப்பு</span>
          <strong>{low.length}</strong>
          <small>{low.length ? 'Needs refill soon' : 'All good 👍'}</small>
        </div>
      </div>

      <button className="primary wide" onClick={() => go('billing')}>
        🧾 Create New Bill
      </button>

      {low.length > 0 && (
        <>
          <h2>⚠️ Low Stock</h2>
          <div className="list">
            {low.slice(0, 6).map((i) => (
              <div key={i.id} className="row warn-row">
                <div>
                  <strong>{i.name}</strong>
                  <small>{i.category}</small>
                </div>
                <span className="pill red">
                  {i.qty} {i.unit} left
                </span>
              </div>
            ))}
          </div>
          <button className="ghost wide" onClick={() => go('stock')}>
            Open Stock
          </button>
        </>
      )}

      <h2>Recent Bills</h2>
      {bills.length === 0 ? (
        <p className="empty">No bills yet. Create your first bill.</p>
      ) : (
        <div className="list">
          {bills.slice(0, 5).map((b) => (
            <button key={b.id} className="row clickable" onClick={() => viewBill(b)}>
              <div>
                <strong>Bill #{b.billNo}</strong>
                <small>
                  {b.customer || 'Walk-in customer'} ·{' '}
                  {new Date(b.date).toLocaleString('en-IN', {
                    day: 'numeric',
                    month: 'short',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </small>
              </div>
              <strong>{formatINR(b.total)}</strong>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function Billing({ items, onSave, nextBillNo }) {
  const [customer, setCustomer] = useState('');
  const [phone, setPhone] = useState('');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState([]); // [{itemId, qty}]
  const [discount, setDiscount] = useState('');
  const [gstPct, setGstPct] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    const pool = q
      ? items.filter(
          (i) => i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)
        )
      : items;
    return pool.slice(0, 8);
  }, [items, search]);

  const lines = cart
    .map((c) => {
      const item = items.find((i) => i.id === c.itemId);
      if (!item) return null;
      return {
        itemId: item.id,
        name: item.name,
        unit: item.unit,
        qty: Number(c.qty) || 0,
        rate: item.sellPrice,
        buyPrice: item.buyPrice,
        stockQty: item.qty,
        amount: round2((Number(c.qty) || 0) * item.sellPrice),
      };
    })
    .filter(Boolean);

  const totals = calcBillTotals(lines, Number(discount) || 0, Number(gstPct) || 0);

  const addToCart = (item) => {
    setError('');
    setCart((c) => {
      const existing = c.find((x) => x.itemId === item.id);
      if (existing) {
        return c.map((x) => (x.itemId === item.id ? { ...x, qty: Number(x.qty) + 1 } : x));
      }
      return [...c, { itemId: item.id, qty: 1 }];
    });
  };

  const save = async () => {
    const cleanLines = lines.map(({ stockQty, ...l }) => l);
    const errors = validateCart(cleanLines, items);
    if (errors.length) {
      setError(errors.join(' '));
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({
        customer: customer.trim(),
        phone: phone.trim(),
        discount: totals.discount,
        gstPct: Number(gstPct) || 0,
        lines: cleanLines,
      });
    } catch (err) {
      // e.g. another device sold the last stock first — the database
      // rejected the bill and stock was left unchanged.
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <section>
      <h2>🧾 New Bill</h2>
      <p className="hint">Innaiku next bill number #{nextBillNo} (bill number daily 1-la irundhu start aagum; confirmed when saved).</p>
      <div className="form-grid">
        <label>
          Customer name (optional)
          <input value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Customer name" />
        </label>
        <label>
          Customer WhatsApp number (optional)
          <input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="10-digit WhatsApp number"
            inputMode="tel"
          />
        </label>
      </div>

      <label className="search-label">
        Search item to add
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="e.g. cement, pipe, paint…"
        />
      </label>
      <div className="list">
        {results.map((i) => (
          <div key={i.id} className="row">
            <div>
              <strong>{i.name}</strong>
              <small>
                {formatINR(i.sellPrice)} / {i.unit} · Stock: {i.qty} {i.unit}
                {isLowStock(i) && ' · ⚠️ low'}
              </small>
            </div>
            <button className="primary small" onClick={() => addToCart(i)} disabled={i.qty <= 0}>
              {i.qty <= 0 ? 'No stock' : '+ Add'}
            </button>
          </div>
        ))}
        {results.length === 0 && <p className="empty">No items found.</p>}
      </div>

      <h2>Bill Items</h2>
      {lines.length === 0 ? (
        <p className="empty">No items added yet. Tap “+ Add” above.</p>
      ) : (
        <div className="list">
          {lines.map((l) => (
            <div key={l.itemId} className="row cart-row">
              <div className="grow">
                <strong>{l.name}</strong>
                <small>
                  {formatINR(l.rate)} / {l.unit} · Stock {l.stockQty}
                  {l.qty > l.stockQty && <span className="red-text"> · ⚠️ more than stock!</span>}
                </small>
              </div>
              <input
                className="qty-input"
                type="number"
                min="0"
                value={cart.find((c) => c.itemId === l.itemId)?.qty ?? ''}
                onChange={(e) =>
                  setCart((c) =>
                    c.map((x) => (x.itemId === l.itemId ? { ...x, qty: e.target.value } : x))
                  )
                }
              />
              <strong className="amount">{formatINR(l.amount)}</strong>
              <button
                className="ghost small"
                onClick={() => setCart((c) => c.filter((x) => x.itemId !== l.itemId))}
                aria-label={`Remove ${l.name}`}
              >
                ✕
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="form-grid">
        <label>
          Discount (₹)
          <input type="number" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" />
        </label>
        <label>
          GST % (optional)
          <input type="number" min="0" value={gstPct} onChange={(e) => setGstPct(e.target.value)} placeholder="0" />
        </label>
      </div>

      <div className="totals">
        <div><span>Subtotal</span><span>{formatINR(totals.subtotal)}</span></div>
        {totals.discount > 0 && <div><span>Discount</span><span>− {formatINR(totals.discount)}</span></div>}
        {totals.gstAmount > 0 && <div><span>GST</span><span>+ {formatINR(totals.gstAmount)}</span></div>}
        <div className="grand"><span>Total · மொத்தம்</span><span>{formatINR(totals.total)}</span></div>
      </div>

      {error && <p className="error">{error}</p>}
      <button className="primary wide big-btn" onClick={save} disabled={lines.length === 0 || saving}>
        {saving ? 'Saving bill…' : `✅ Save Bill · ${formatINR(totals.total)}`}
      </button>
      <p className="hint">Saving the bill reduces stock automatically on every device. Customer number irundha, bill save aanadhum WhatsApp-la anupalam.</p>
    </section>
  );
}

const emptyItem = {
  name: '',
  category: CATEGORIES[0],
  unit: 'piece',
  buyPrice: '',
  sellPrice: '',
  qty: '',
  lowStockAt: '5',
};

function ExcelImport({ items, onImport, toast }) {
  const [parsed, setParsed] = useState(null); // {fileName, headers, rows, mapping}
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setResult('');
    try {
      const XLSX = await import('xlsx');
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      if (!rows.length) {
        setError('That sheet looks empty. Please check the file and try again.');
        return;
      }
      const headers = Object.keys(rows[0]);
      setParsed({ fileName: file.name, headers, rows, mapping: detectMapping(headers) });
    } catch {
      setError('Could not read that file. Please upload a .xlsx or .csv stock sheet.');
    }
  };

  const preview = parsed ? rowsToImport(parsed.rows, parsed.mapping) : null;
  const existingNames = new Set(items.map((i) => i.name.trim().toLowerCase()));
  const willUpdate = preview
    ? preview.items.filter((i) => existingNames.has(i.name.trim().toLowerCase())).length
    : 0;
  const willAdd = preview ? preview.items.length - willUpdate : 0;

  const doImport = async () => {
    if (!preview || !preview.items.length) return;
    setImporting(true);
    setError('');
    try {
      const merged = await onImport(preview.items);
      setResult(
        `✅ Import done: added ${merged.added} new item${merged.added === 1 ? '' : 's'}, ` +
          `updated ${merged.updated}, skipped ${preview.skipped}. ` +
          'The same stock now shows on phone and laptop.'
      );
      toast('Excel stock imported');
      setParsed(null);
    } catch (err) {
      setError(`Import failed, nothing was changed: ${err.message}`);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="panel">
      <h3>📗 Excel Stock — Import / Export</h3>
      <p className="hint">
        Upload your Excel stock sheet (.xlsx or .csv). Columns like Item, Category, Unit,
        Buying Price, Selling Price, Quantity, Low Stock are detected automatically — you can
        correct the mapping below before importing. Same-name items: quantity-um price-um
        file-la irukura maariye maarum (replace aagum, add aagathu). New items are added.
      </p>
      <label>
        Upload stock sheet
        <input className="file-input" type="file" accept=".xlsx,.xls,.csv" onChange={onFile} />
      </label>
      <div className="btn-row">
        <button
          className="ghost"
          onClick={() => downloadXlsx('lucky-hardwares-stock.xlsx', stockExportRows(items), 'Stock')}
        >
          ⬇ Export Stock Excel
        </button>
        <button
          className="ghost"
          onClick={() => downloadXlsx('lucky-hardwares-stock-template.xlsx', templateRows(), 'Stock')}
        >
          ⬇ Sample Template
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      {result && <p className="hint"><strong>{result}</strong></p>}

      {parsed && preview && (
        <div>
          <h3 style={{ marginTop: 16 }}>Preview: {parsed.fileName}</h3>
          <p className="hint">
            {parsed.rows.length} rows found · will add <strong>{willAdd}</strong> new, update{' '}
            <strong>{willUpdate}</strong> existing, skip <strong>{preview.skipped}</strong>.
            Update aagura items-oda quantity-um price-um file value-ku maarum (add aagathu).
            Check the column mapping, then tap Import.
          </p>
          <div className="form-grid">
            {IMPORT_FIELDS.map(([field, label]) => (
              <label key={field}>
                {label}
                <select
                  value={parsed.mapping[field] || ''}
                  onChange={(e) =>
                    setParsed((p) => ({
                      ...p,
                      mapping: { ...p.mapping, [field]: e.target.value || null },
                    }))
                  }
                >
                  <option value="">— not in sheet —</option>
                  {parsed.headers.map((h) => (
                    <option key={h} value={h}>
                      {h}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {preview.errors.length > 0 && (
            <p className="error">{preview.errors.slice(0, 5).join(' ')}</p>
          )}
          {preview.items.length > 0 && (
            <div className="preview-table-wrap">
              <table className="preview-table">
                <thead>
                  <tr>
                    <th>Item</th><th>Category</th><th>Unit</th><th>Buy</th><th>Sell</th><th>Qty</th><th>Low</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.items.slice(0, 10).map((i, idx) => (
                    <tr key={idx}>
                      <td>{i.name}</td>
                      <td>{i.category ?? '—'}</td>
                      <td>{i.unit ?? '—'}</td>
                      <td>{i.buyPrice === null ? '—' : formatINR(i.buyPrice)}</td>
                      <td>{i.sellPrice === null ? '—' : formatINR(i.sellPrice)}</td>
                      <td>{i.qty ?? '—'}</td>
                      <td>{i.lowStockAt ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.items.length > 10 && (
                <p className="hint">…and {preview.items.length - 10} more items</p>
              )}
            </div>
          )}
          <div className="btn-row">
            <button className="primary" onClick={doImport} disabled={!preview.items.length || importing}>
              {importing ? 'Importing…' : `✅ Import ${preview.items.length} Items`}
            </button>
            <button className="ghost" onClick={() => setParsed(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Stock({ items, toast, onAdd, onUpdate, onDelete, onAdjust, onImport }) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [form, setForm] = useState(null); // null = closed, object = editing/adding
  const [adjust, setAdjust] = useState({}); // itemId -> qty text
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  const lowCount = lowStockItems(items).length;
  const filtered = filterStockItems(items, { search, category });

  const run = async (action) => {
    setBusy(true);
    setFormError('');
    try {
      await action();
      return true;
    } catch (err) {
      setFormError(err.message);
      toast(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveForm = async () => {
    if (!form.name.trim()) return;
    const item = {
      id: form.id,
      name: form.name.trim(),
      category: form.category,
      unit: form.unit,
      buyPrice: Number(form.buyPrice) || 0,
      sellPrice: Number(form.sellPrice) || 0,
      qty: Number(form.qty) || 0,
      lowStockAt: Number(form.lowStockAt) || 0,
    };
    const ok = await run(() => (form.id ? onUpdate(item) : onAdd(item)));
    if (ok) setForm(null);
  };

  const doAdjust = async (item, sign) => {
    const amount = Number(adjust[item.id]) || 0;
    if (amount <= 0) {
      toast('Enter quantity first');
      return;
    }
    const ok = await run(() => onAdjust(item, sign * amount));
    if (ok) setAdjust((a) => ({ ...a, [item.id]: '' }));
  };

  return (
    <section>
      <div className="section-head">
        <h2>📦 Stock ({items.length} items)</h2>
        <button className="primary" onClick={() => setForm({ ...emptyItem })}>
          + Add Item
        </button>
      </div>
      <p className="hint">Stock value: <strong>{formatINR(stockValue(items))}</strong></p>

      <ExcelImport items={items} onImport={onImport} toast={toast} />
      {formError && <p className="error">{formError}</p>}

      <div className="chip-row">
        <button
          type="button"
          className={category === LOW_STOCK_CATEGORY ? 'chip chip-low active' : 'chip chip-low'}
          onClick={() => setCategory(category === LOW_STOCK_CATEGORY ? 'All' : LOW_STOCK_CATEGORY)}
        >
          ⚠️ Low Stock ({lowCount})
        </button>
        <button
          type="button"
          className={category === 'All' ? 'chip active' : 'chip'}
          onClick={() => setCategory('All')}
        >
          All Items ({items.length})
        </button>
      </div>

      <div className="form-grid">
        <label>
          Search
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search items…" />
        </label>
        <label>
          Category
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="All">All</option>
            <option value={LOW_STOCK_CATEGORY}>⚠️ Low Stock ({lowCount})</option>
            {CATEGORIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
      </div>

      {form && (
        <div className="panel">
          <h3>{form.id ? 'Edit Item' : 'Add New Item'}</h3>
          <div className="form-grid">
            <label>
              Item name *
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Ramco Cement 50kg" />
            </label>
            <label>
              Category
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {CATEGORIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
            <label>
              Unit
              <select value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
                {UNITS.map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
            </label>
            <label>
              Buying price (₹)
              <input type="number" min="0" value={form.buyPrice} onChange={(e) => setForm({ ...form, buyPrice: e.target.value })} />
            </label>
            <label>
              Selling price (₹)
              <input type="number" min="0" value={form.sellPrice} onChange={(e) => setForm({ ...form, sellPrice: e.target.value })} />
            </label>
            <label>
              Stock quantity
              <input type="number" min="0" value={form.qty} onChange={(e) => setForm({ ...form, qty: e.target.value })} />
            </label>
            <label>
              Low-stock alert at
              <input type="number" min="0" value={form.lowStockAt} onChange={(e) => setForm({ ...form, lowStockAt: e.target.value })} />
            </label>
          </div>
          <div className="btn-row">
            <button className="primary" onClick={saveForm} disabled={!form.name.trim() || busy}>
              {busy ? 'Saving…' : 'Save Item'}
            </button>
            <button className="ghost" onClick={() => setForm(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="list">
        {filtered.map((i) => (
          <div key={i.id} className={i.qty <= 0 ? 'row stock-row out-row' : isLowStock(i) ? 'row stock-row warn-row' : 'row stock-row'}>
            <div className="grow">
              <strong>{i.name}</strong>
              <small>
                {i.category} · Sell {formatINR(i.sellPrice)}/{i.unit} · Buy {formatINR(i.buyPrice)}
              </small>
              <small>
                Stock: <strong>{i.qty} {i.unit}</strong> (alert: {i.lowStockAt})
                {i.qty <= 0 ? (
                  <span className="red-text"> · 🔴 Out of stock</span>
                ) : isLowStock(i) ? (
                  <span className="amber-text"> · ⚠️ Low stock</span>
                ) : null}
              </small>
              <div className="adjust-row">
                <input
                  type="number"
                  min="0"
                  placeholder="Qty"
                  value={adjust[i.id] || ''}
                  onChange={(e) => setAdjust((a) => ({ ...a, [i.id]: e.target.value }))}
                />
                <button className="ghost small" disabled={busy} onClick={() => doAdjust(i, 1)}>+ Stock In</button>
                <button className="ghost small" disabled={busy} onClick={() => doAdjust(i, -1)}>− Stock Out</button>
              </div>
            </div>
            <div className="btn-col">
              <button className="ghost small" onClick={() => setForm({ ...i })}>✏️ Edit</button>
              <button
                className="ghost small danger"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Delete ${i.name} from stock? Old bills keep their lines.`)) {
                    run(() => onDelete(i));
                  }
                }}
              >
                🗑 Delete
              </button>
            </div>
          </div>
        ))}
        {filtered.length === 0 && (
          <p className="empty">
            {items.length === 0
              ? 'No stock yet. Upload your Excel sheet above, or tap + Add Item.'
              : category === LOW_STOCK_CATEGORY && !search.trim()
                ? 'Low stock items illa 🎉 Ellame nalla stock-la iruku.'
                : 'No items match your search.'}
          </p>
        )}
      </div>
    </section>
  );
}

function Bills({ bills, returns = [], viewBill, onReturn, onDeleteBill }) {
  const [search, setSearch] = useState('');
  const [returnBill, setReturnBill] = useState(null);
  const returnsByBill = useMemo(() => {
    const map = {};
    for (const r of returns) {
      if (!map[r.billId]) map[r.billId] = [];
      map[r.billId].push(r);
    }
    for (const list of Object.values(map)) {
      list.sort((a, b) => new Date(a.date) - new Date(b.date));
    }
    return map;
  }, [returns]);
  const filtered = bills.filter((b) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      String(b.billNo).includes(q) ||
      (b.customer || '').toLowerCase().includes(q) ||
      (b.phone || '').includes(q) ||
      b.lines.some((l) => l.name.toLowerCase().includes(q))
    );
  });
  return (
    <section>
      <h2>🗂 Bills History ({bills.length})</h2>
      <label className="search-label">
        Search bills
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Bill no, customer, item…" />
      </label>
      <div className="list">
        {filtered.map((b) => (
          <div key={b.id} className="bill-entry">
          <div className="row">
            <button className="row-main" onClick={() => viewBill(b)}>
              <strong>Bill #{b.billNo}</strong>
              <small>
                {b.customer || 'Walk-in customer'} ·{' '}
                {new Date(b.date).toLocaleString('en-IN', {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })}{' '}
                · {b.lines.length} item{b.lines.length === 1 ? '' : 's'}
                {b.phone ? ` · 📱 ${b.phone}` : ''}
              </small>
            </button>
            <strong>{formatINR(b.total)}</strong>
            <button
              className="ghost small return-btn"
              onClick={() => setReturnBill(b)}
              aria-label={`Return items from bill #${b.billNo}`}
            >
              ↩ Return
            </button>
            <button
              className="ghost small danger delete-bill-btn"
              aria-label={`Delete bill #${b.billNo}`}
              onClick={async () => {
                if (returns.some((r) => r.billId === b.id)) {
                  window.alert(
                    `Bill #${b.billNo}-la return iruku baaji, delete panna mudiyaadhu (return history pogum).`
                  );
                  return;
                }
                const ok = window.confirm(
                  `Bill #${b.billNo} (${formatINR(b.total)}) delete pannalama?\nItem quantity ellam stock-la thirumba add aayidum.`
                );
                if (!ok) return;
                try {
                  await onDeleteBill(b);
                } catch (err) {
                  window.alert(err.message);
                }
              }}
            >
              🗑
            </button>
            <WhatsAppBillButton bill={b} compact />
          </div>
          {(returnsByBill[b.id] || []).length > 0 && (
            <div className="bill-returns">
              <div className="bill-returns-head">
                ↩ Return details ({returnsByBill[b.id].length}) · Total refund{' '}
                {formatINR(round2(returnsByBill[b.id].reduce((sum, r) => sum + r.refund, 0)))}
              </div>
              {returnsByBill[b.id].map((r) => (
                <div key={r.id} className="bill-return">
                  <div className="bill-return-head">
                    <span>
                      ↩{' '}
                      {new Date(r.date).toLocaleString('en-IN', {
                        day: 'numeric',
                        month: 'short',
                        year: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </span>
                    <strong>Refund {formatINR(r.refund)}</strong>
                  </div>
                  <ul className="bill-return-items">
                    {r.lines.map((l, i) => (
                      <li key={`${r.id}-${i}`}>
                        {l.name} × {l.qty}
                        {l.price > 0 ? ` · ${formatINR(l.price)} each` : ''} ·{' '}
                        {l.condition === 'damaged' ? 'Damaged (stock add pannala)' : 'Good (stock add aayiduchu)'}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
          </div>
        ))}
        {filtered.length === 0 && <p className="empty">No bills found.</p>}
      </div>
      <p className="hint">
        Tap a bill to view/print. Customer return-na andha bill-la ↩ Return tap panni item + quantity
        select pannunga. Customer number irundha 💬 WhatsApp button-la bill direct-a anupalam.
      </p>
      {returnBill && (
        <ReturnPanel
          bill={returnBill}
          returns={returns}
          close={() => setReturnBill(null)}
          onReturn={onReturn}
        />
      )}
    </section>
  );
}

// Customer return for one bill: pick item quantities + condition per item.
// Good items go back to stock; damaged items are recorded only. Refund is
// previewed here (discount/GST proportional) and recomputed in the database.
function ReturnPanel({ bill, returns, close, onReturn }) {
  const alreadyReturned = useMemo(() => returnedQtyByBillItem(returns), [returns]);
  const [qty, setQty] = useState(() =>
    Object.fromEntries(bill.lines.map((l) => [l.billItemId, '']))
  );
  const [condition, setCondition] = useState(() =>
    Object.fromEntries(bill.lines.map((l) => [l.billItemId, 'good']))
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const selected = bill.lines
    .map((l) => ({
      billItemId: l.billItemId,
      qty: Number(qty[l.billItemId]) || 0,
      condition: condition[l.billItemId] || 'good',
    }))
    .filter((l) => l.qty > 0);
  const refund = calcRefund(bill, selected);
  const allReturned = bill.lines.every(
    (l) => maxReturnQty(l, alreadyReturned[l.billItemId] || 0) <= 0
  );

  const save = async () => {
    const errors = validateReturn(bill, selected, alreadyReturned);
    if (errors.length) {
      setError(errors[0]);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onReturn(bill, selected);
      close();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>↩ Return — Bill #{bill.billNo}</h2>
        <p className="hint">
          {bill.customer || 'Walk-in customer'} ·{' '}
          {new Date(bill.date).toLocaleString('en-IN', {
            day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit',
          })}{' '}
          · Bill total {formatINR(bill.total)}
        </p>
        {allReturned ? (
          <p className="empty">Indha bill-la ellame already return aayiduchu.</p>
        ) : (
          <div className="list">
            {bill.lines.map((l) => {
              const already = alreadyReturned[l.billItemId] || 0;
              const max = maxReturnQty(l, already);
              return (
                <div key={l.billItemId} className="return-row">
                  <div className="grow">
                    <strong>{l.name}</strong>
                    <small>
                      Sold {l.qty} {l.unit} × {formatINR(l.rate)}
                      {already > 0 ? ` · Already returned ${already}` : ''}
                      {max <= 0 ? ' · Full return aayiduchu' : ` · Max return ${max}`}
                    </small>
                  </div>
                  <label className="return-qty">
                    Return qty
                    <input
                      type="number"
                      inputMode="decimal"
                      min="0"
                      max={max}
                      step="any"
                      value={qty[l.billItemId] ?? ''}
                      disabled={max <= 0 || busy}
                      placeholder="0"
                      onChange={(e) =>
                        setQty((prev) => ({ ...prev, [l.billItemId]: e.target.value }))
                      }
                    />
                  </label>
                  <label className="return-cond">
                    Condition
                    <select
                      value={condition[l.billItemId] || 'good'}
                      disabled={max <= 0 || busy}
                      onChange={(e) =>
                        setCondition((prev) => ({ ...prev, [l.billItemId]: e.target.value }))
                      }
                    >
                      <option value="good">Good (stock add)</option>
                      <option value="damaged">Damaged (stock add pannaadha)</option>
                    </select>
                  </label>
                </div>
              );
            })}
          </div>
        )}
        <div className="totals">
          <div className="grand">
            <span>
              Refund
              {bill.discount > 0 || bill.gstAmount > 0 ? ' (discount/GST adjust panni)' : ''}
            </span>
            <span>{formatINR(refund)}</span>
          </div>
        </div>
        {error && <p className="error">{error}</p>}
        <div className="btn-row">
          <button className="primary" onClick={save} disabled={busy || allReturned || selected.length === 0}>
            {busy ? 'Saving…' : 'Return save pannu'}
          </button>
          <button className="ghost" onClick={close} disabled={busy}>
            Cancel
          </button>
        </div>
        <p className="hint">
          Good item stock-la thirumba add aagum. Damaged item record mattum save aagum, stock add aagaadhu.
        </p>
      </div>
    </div>
  );
}

function Reports({ items, bills, returns = [] }) {
  const [reportDate, setReportDate] = useState(() => istDateString());
  const itemsById = useMemo(
    () => Object.fromEntries(items.map((i) => [i.id, i])),
    [items]
  );
  const daily = useMemo(
    () => dailyReport(bills, returns, itemsById, reportDate),
    [bills, returns, itemsById, reportDate]
  );
  const days = salesByDay(bills, 7, new Date(), returns);
  const maxDay = Math.max(...days.map((d) => d.total), 1);
  const top = topSellingItems(bills, 5);
  const refundsTotal = totalRefunds(returns);
  // Net sales: bill totals minus refunds given.
  const totalSales = round2(bills.reduce((s, b) => s + b.total, 0) - refundsTotal);
  const totalProfit = round2(bills.reduce((s, b) => s + (b.profit || 0), 0));
  return (
    <section>
      <h2>📊 Reports</h2>
      <div className="cards">
        <div className="card">
          <span>Stock Value</span>
          <strong>{formatINR(stockValue(items))}</strong>
          <small>{items.length} items in stock list</small>
        </div>
        <div className="card">
          <span>Total Sales (all bills{refundsTotal > 0 ? ', returns minus' : ''})</span>
          <strong>{formatINR(totalSales)}</strong>
          <small>
            {bills.length} bills
            {refundsTotal > 0 ? ` · Returns −${formatINR(refundsTotal)}` : ''}
          </small>
        </div>
        <div className="card">
          <span>Profit Estimate</span>
          <strong>{formatINR(totalProfit)}</strong>
          <small>From buying vs selling price</small>
        </div>
      </div>

      <h2>📊 Daily Report</h2>
      <p className="hint">
        Innaiki full sales + profit report. Date select panni pazhaya naal report-um paakalam.
      </p>
      <div className="btn-row">
        <input
          type="date"
          value={reportDate}
          max={istDateString()}
          onChange={(e) => e.target.value && setReportDate(e.target.value)}
          aria-label="Report date"
        />
      </div>
      <div className="cards">
        <div className="card">
          <span>Net Sales · {daily.date}</span>
          <strong>{formatINR(daily.netSales)}</strong>
          <small>
            {daily.billCount} bills · gross {formatINR(daily.grossSales)}
            {daily.refunds > 0 ? ` · refund −${formatINR(daily.refunds)}` : ''}
          </small>
        </div>
        <div className="card big">
          <span>Profit Estimate</span>
          <strong>{formatINR(daily.profit)}</strong>
          <small>
            margin {daily.profitMarginPct}% · buying cost {formatINR(daily.totalCost)}
          </small>
        </div>
      </div>
      {daily.unknownCostCount > 0 && (
        <p className="error">
          ⚠ Buying price illaadha items ({daily.unknownCostCount}):{' '}
          {daily.unknownCostItems.join(', ')} — ivanga cost profit-la serkala.
        </p>
      )}
      {daily.itemWise.length === 0 ? (
        <p className="empty">Andha date-la sales illa.</p>
      ) : (
        <div className="preview-table-wrap">
          <table className="preview-table">
            <thead>
              <tr>
                <th>Item</th><th>Sold</th><th>Return</th>
                <th>Sales</th><th>Cost</th><th>Profit</th>
              </tr>
            </thead>
            <tbody>
              {daily.itemWise.map((e) => (
                <tr key={e.name}>
                  <td>{e.name}{e.unknownCost ? ' ⚠' : ''}</td>
                  <td>{e.qtySold} {e.unit}</td>
                  <td>{e.qtyReturned || '—'}</td>
                  <td>{formatINR(e.sales)}</td>
                  <td>{formatINR(e.cost)}</td>
                  <td><strong>{formatINR(e.profit)}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <h2>Sales — Last 7 Days</h2>
      <div className="list">
        {days.map((d) => (
          <div key={d.label} className="row">
            <div className="grow">
              <strong>{d.label}</strong>
              <div className="bar">
                <div style={{ width: `${Math.round((d.total / maxDay) * 100)}%` }} />
              </div>
              <small>{d.bills} bill{d.bills === 1 ? '' : 's'}</small>
            </div>
            <strong>{formatINR(d.total)}</strong>
          </div>
        ))}
      </div>

      <h2>Top Selling Items</h2>
      {top.length === 0 ? (
        <p className="empty">No sales yet.</p>
      ) : (
        <div className="list">
          {top.map((t, idx) => (
            <div key={t.name} className="row">
              <div>
                <strong>{idx + 1}. {t.name}</strong>
                <small>Sold {t.qty} {t.unit}</small>
              </div>
              <strong>{formatINR(t.amount)}</strong>
            </div>
          ))}
        </div>
      )}

      <h2>Profit per Bill</h2>
      <div className="list">
        {bills.slice(0, 10).map((b) => (
          <div key={b.id} className="row">
            <div>
              <strong>Bill #{b.billNo}</strong>
              <small>{new Date(b.date).toLocaleDateString('en-IN')}</small>
            </div>
            <span>
              {formatINR(b.total)} ·{' '}
              <strong className={(b.profit || 0) >= 0 ? 'green-text' : 'red-text'}>
                profit {formatINR(b.profit || 0)}
              </strong>
            </span>
          </div>
        ))}
        {bills.length === 0 && <p className="empty">No bills yet.</p>}
      </div>
    </section>
  );
}

function Settings({ items, bills, email, loadSample, clearStockAction, clearBillsAction, logout }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  // Which clear is awaiting the typed-CLEAR second confirmation:
  // null | 'stock' | 'bills'
  const [confirmKind, setConfirmKind] = useState(null);
  const [typed, setTyped] = useState('');

  const run = async (key, action) => {
    setBusy(key);
    setError('');
    try {
      await action();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy('');
    }
  };

  return (
    <section>
      <h2>⚙️ Settings</h2>
      {error && <p className="error">{error}</p>}
      <div className="panel">
        <h3>Account</h3>
        <p className="hint">
          Logged in as <strong>{email}</strong>. The same login works on
          Android, iPhone, and laptop, with the same stock everywhere.
        </p>
        <button className="ghost" onClick={logout}>Logout</button>
      </div>
      <div className="panel">
        <h3>Export Data (Excel / CSV)</h3>
        <p className="hint">
          Download stock and bills as Excel (.xlsx) or CSV. Edit the stock
          Excel and re-import it from the Stock tab to update prices and
          quantities. Export regularly as your own backup copy.
        </p>
        <div className="btn-row">
          <button className="primary" onClick={() => downloadXlsx('lucky-hardwares-stock.xlsx', stockExportRows(items), 'Stock')}>
            ⬇ Stock Excel
          </button>
          <button className="primary" onClick={() => downloadXlsx('lucky-hardwares-bills.xlsx', billsExportRows(bills), 'Bills')}>
            ⬇ Bills Excel
          </button>
          <button className="ghost" onClick={() => downloadCSV('lucky-hardwares-stock.csv', itemsToCSV(items))}>
            ⬇ Stock CSV
          </button>
          <button className="ghost" onClick={() => downloadCSV('lucky-hardwares-bills.csv', billsToCSV(bills))}>
            ⬇ Bills CSV
          </button>
          <button className="ghost" onClick={() => downloadXlsx('lucky-hardwares-stock-template.xlsx', templateRows(), 'Stock')}>
            ⬇ Sample Excel Template
          </button>
        </div>
      </div>
      <div className="panel">
        <h3>Sample Items (optional)</h3>
        <p className="hint">
          Your account starts empty — no sample data is added automatically.
          If you only want to test the app, you can load clearly-labelled
          sample items with sample prices (not real shop prices). Delete
          them from the Stock tab before importing your real Excel sheet,
          or import the real sheet over them by matching names.
        </p>
        <button
          className="ghost"
          disabled={busy === 'sample'}
          onClick={() => {
            if (window.confirm('Load sample items with SAMPLE prices for testing?')) {
              run('sample', loadSample);
            }
          }}
        >
          {busy === 'sample' ? 'Loading…' : 'Load Sample Items (testing only)'}
        </button>
      </div>
      <div className="panel danger-panel">
        <h3>⚠️ Danger Zone — Clear</h3>
        <p className="hint">
          Rendu separate option. <strong>Clear stock</strong> = items mattum
          delete aagum, bills/returns history apdiye irukum.{' '}
          <strong>Clear bills</strong> = bills, returns, bill numbers ellame
          delete aagum, stock items-um quantity-um apdiye irukum.
          Rendume thirumba varaadhu — first Excel export backup eduthuko.
        </p>
        <div className="btn-row">
          <button
            className="ghost danger"
            disabled={busy !== ''}
            onClick={() => {
              if (window.confirm(`Clear full STOCK? ${items.length} items ellame delete aagum. Bills-um returns-um apdiye irukum. Idhu thirumba varaadhu.`)) {
                setTyped('');
                setConfirmKind('stock');
              }
            }}
          >
            🗑 Clear stock ({items.length} items)
          </button>
          <button
            className="ghost danger"
            disabled={busy !== ''}
            onClick={() => {
              if (window.confirm(`Clear full BILLS? ${bills.length} bills, returns, bill numbers ellame delete aagum. Stock apdiye irukum. Idhu thirumba varaadhu.`)) {
                setTyped('');
                setConfirmKind('bills');
              }
            }}
          >
            🗑 Clear bills ({bills.length} bills)
          </button>
        </div>
        {confirmKind && (
          <div className="clear-confirm">
            <p className="error">
              {confirmKind === 'stock'
                ? '⚠️ Stock items ellame delete aagum. Bills history irukum.'
                : '⚠️ Bills, returns, bill numbers ellame delete aagum. Stock irukum.'}{' '}
              Confirm panna keezha <strong>{CLEAR_CONFIRM_WORD}</strong> type pannu.
            </p>
            <label>
              Type {CLEAR_CONFIRM_WORD}
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={CLEAR_CONFIRM_WORD}
                autoCapitalize="characters"
                autoComplete="off"
              />
            </label>
            <div className="btn-row">
              <button
                className="danger-btn"
                disabled={!isClearConfirmed(typed) || busy !== ''}
                onClick={() => {
                  const kind = confirmKind;
                  run(kind, kind === 'stock' ? clearStockAction : clearBillsAction)
                    .then((ok) => { if (ok) { setConfirmKind(null); setTyped(''); } });
                }}
              >
                {busy === confirmKind
                  ? 'Clear pannitu iruku…'
                  : confirmKind === 'stock'
                    ? '🗑 Aama, stock clear pannu'
                    : '🗑 Aama, bills clear pannu'}
              </button>
              <button
                className="ghost"
                disabled={busy !== ''}
                onClick={() => { setConfirmKind(null); setTyped(''); }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
      <p className="hint">
        Stock and bills are saved in your private cloud database, not on this
        phone. Any device logged in with the shop account sees the same data.
      </p>
    </section>
  );
}


// Opens WhatsApp (wa.me) with the bill prefilled to the customer's number.
// The user taps Send inside WhatsApp — wa.me cannot auto-send or attach a PDF.
function openWhatsAppBill(bill, phone) {
  const url = whatsappBillUrl(bill, phone);
  if (!url) return false;
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}

function WhatsAppBillButton({ bill, compact = false }) {
  if (!normalizeWhatsAppNumber(bill.phone)) return null;
  return (
    <button
      className={compact ? 'whatsapp-btn small' : 'whatsapp-btn'}
      onClick={(e) => {
        e.stopPropagation();
        openWhatsAppBill(bill, bill.phone);
      }}
      aria-label={`WhatsApp bill #${bill.billNo} to ${bill.phone}`}
    >
      💬{compact ? '' : ' WhatsApp bill'}
    </button>
  );
}

function WhatsAppBillPanel({ bill }) {
  const [phone, setPhone] = useState(bill.phone || '');
  const [error, setError] = useState('');
  const send = () => {
    if (!openWhatsAppBill(bill, phone)) {
      setError('Correct customer WhatsApp number podunga (10 digits).');
      return;
    }
    setError('');
  };
  return (
    <div className="whatsapp-panel no-print">
      <label>
        Customer WhatsApp number
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="10-digit WhatsApp number"
          inputMode="tel"
          autoComplete="tel"
        />
      </label>
      <button className="whatsapp-btn wide" onClick={send}>
        💬 WhatsApp-la bill anupu
      </button>
      {error && <p className="error">{error}</p>}
      <p className="hint">
        WhatsApp open aagum, bill message ready-a irukum — anga Send tap panna customer-ku pogum.
      </p>
    </div>
  );
}

function Invoice({ bill, close }) {
  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="invoice" id="invoice">
          <div className="invoice-head">
            <img className="invoice-logo" src={LOGO} alt="Lucky Hardwares logo" />
            <h2>Lucky Hardwares</h2>
            <p>Perunali · கட்டுமானப் பொருட்கள்</p>
            <p>
              <strong>Bill #{bill.billNo}</strong> ·{' '}
              {new Date(bill.date).toLocaleString('en-IN')}
            </p>
            {(bill.customer || bill.phone) && (
              <p>
                Customer: {bill.customer || '—'}
                {bill.phone ? ` · ${bill.phone}` : ''}
              </p>
            )}
          </div>
          <table className="invoice-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Qty</th>
                <th>Rate</th>
                <th>Amount</th>
              </tr>
            </thead>
            <tbody>
              {bill.lines.map((l, i) => (
                <tr key={i}>
                  <td>{l.name}</td>
                  <td>
                    {l.qty} {l.unit}
                  </td>
                  <td>{formatINR(l.rate)}</td>
                  <td>{formatINR(l.amount ?? round2(l.qty * l.rate))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="totals">
            <div><span>Subtotal</span><span>{formatINR(bill.subtotal)}</span></div>
            {bill.discount > 0 && (
              <div><span>Discount</span><span>− {formatINR(bill.discount)}</span></div>
            )}
            {bill.gstAmount > 0 && (
              <div>
                <span>GST ({bill.gstPct}%)</span>
                <span>+ {formatINR(bill.gstAmount)}</span>
              </div>
            )}
            <div className="grand">
              <span>Total · மொத்தம்</span>
              <span>{formatINR(bill.total)}</span>
            </div>
          </div>
          <p className="thanks">Thank you! நன்றி 🙏</p>
        </div>
        <WhatsAppBillPanel bill={bill} />
        <div className="btn-row no-print">
          <button className="primary" onClick={() => window.print()}>
            🖨 Print
          </button>
          <button
            className="ghost"
            onClick={async () => {
              const text =
                `Lucky Hardwares, Perunali\nBill #${bill.billNo} · ${formatINR(bill.total)}\n` +
                bill.lines.map((l) => `${l.name} x${l.qty} ${l.unit} = ${formatINR(l.amount ?? round2(l.qty * l.rate))}`).join('\n');
              if (navigator.share) {
                try { await navigator.share({ title: `Bill #${bill.billNo}`, text }); } catch { /* user cancelled */ }
              } else if (navigator.clipboard) {
                await navigator.clipboard.writeText(text);
                window.alert('Bill details copied. Paste it in WhatsApp or any app to share.');
              }
            }}
          >
            📤 Share
          </button>
          <button className="ghost" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

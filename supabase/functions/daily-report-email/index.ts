// Lucky Hardwares — daily profit + sales report email (Supabase Edge Function)
//
// Sends one day's report (Asia/Kolkata) to REPORT_RECIPIENTS via Resend.
// Scheduled with pg_cron + pg_net (see README.md in this folder).
//
// Required secrets (Supabase Dashboard -> Edge Functions -> Secrets).
// NEVER put real keys in this file or in chat:
//   RESEND_API_KEY            Resend API key
//   REPORT_RECIPIENTS         comma-separated emails, e.g. "a@x.com,b@y.com"
//   REPORT_FROM               verified Resend sender, e.g. "Lucky Hardwares <report@yourdomain.in>"
//                             (testing: "Lucky Hardwares <onboarding@resend.dev>"
//                              only delivers to the Resend account owner's email)
//   REPORT_OWNER_ID           shop login user UUID (Supabase -> Authentication -> Users)
//   SUPABASE_URL              auto-provided by Supabase
//   SUPABASE_SERVICE_ROLE_KEY auto-provided by Supabase (server-only)
//
// Optional request body/query: { "date": "2026-12-25" } or ?date=2026-12-25,
// or { "when": "yesterday" }. Default: today (IST) — schedule it at night
// after shop close so "today" is the full day.

const inr = (n: number) =>
  "₹" + (Number(n) || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });

function istDate(offsetDays = 0): string {
  const now = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

interface ItemRow {
  name: string;
  unit: string;
  qty_sold: number;
  qty_returned: number;
  net_qty: number;
  sales: number;
  cost: number;
  profit: number;
  unknown_cost: boolean;
}

interface Report {
  date: string;
  bill_count: number;
  return_count: number;
  gross_sales: number;
  refunds: number;
  net_sales: number;
  total_cost: number;
  profit: number;
  profit_margin_pct: number;
  unknown_cost_count: number;
  unknown_cost_items: string[];
  item_wise: ItemRow[];
}

function esc(s: string): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string)
  );
}

function reportText(r: Report): string {
  const lines = [
    `Lucky Hardwares — Daily Report (${r.date})`,
    ``,
    `Bills: ${r.bill_count} · Returns: ${r.return_count}`,
    `Gross sales: ${inr(r.gross_sales)}`,
    `Returns/refund: − ${inr(r.refunds)}`,
    `Net sales: ${inr(r.net_sales)}`,
    `Buying cost: ${inr(r.total_cost)}`,
    `PROFIT (estimate): ${inr(r.profit)} (${r.profit_margin_pct}%)`,
    ``,
    `Item-wise sales:`,
  ];
  for (const it of r.item_wise) {
    lines.push(
      `- ${it.name}: sold ${it.qty_sold} ${it.unit}` +
        (it.qty_returned > 0 ? `, return ${it.qty_returned}` : "") +
        ` · sales ${inr(it.sales)} · profit ${inr(it.profit)}` +
        (it.unknown_cost ? " (buying price illa — profit estimate-la serkala)" : "")
    );
  }
  if (r.unknown_cost_count > 0) {
    lines.push(
      ``,
      `⚠ Buying price illaadha items (${r.unknown_cost_count}): ${r.unknown_cost_items.join(", ")}`
    );
  }
  lines.push(
    ``,
    `Profit estimate: net sales (discount/GST adjust panni) minus buying-price cost.`
  );
  return lines.join("\n");
}

function reportHtml(r: Report): string {
  const rows = r.item_wise
    .map(
      (it) => `<tr>
        <td>${esc(it.name)}${it.unknown_cost ? " ⚠" : ""}</td>
        <td align="right">${it.qty_sold}</td>
        <td align="right">${it.qty_returned || "—"}</td>
        <td align="right">${inr(it.sales)}</td>
        <td align="right">${inr(it.cost)}</td>
        <td align="right"><b>${inr(it.profit)}</b></td>
      </tr>`
    )
    .join("");
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#16283a;max-width:680px;margin:0 auto;padding:16px">
  <h2 style="color:#0d2b52;margin-bottom:2px">🏪 Lucky Hardwares</h2>
  <p style="margin-top:0;color:#5b6b7a">Perunali · Daily sales + profit report · <b>${r.date}</b></p>
  <table width="100%" cellpadding="8" style="border-collapse:collapse;background:#f4f7fb;border-radius:8px">
    <tr><td>Bills</td><td align="right"><b>${r.bill_count}</b></td>
        <td>Returns</td><td align="right"><b>${r.return_count}</b></td></tr>
    <tr><td>Gross sales</td><td align="right">${inr(r.gross_sales)}</td>
        <td>Refund</td><td align="right">− ${inr(r.refunds)}</td></tr>
    <tr><td><b>Net sales</b></td><td align="right"><b>${inr(r.net_sales)}</b></td>
        <td>Buying cost</td><td align="right">${inr(r.total_cost)}</td></tr>
  </table>
  <div style="background:#fdf3d7;border:1px solid #e8c766;border-radius:8px;padding:14px;margin:14px 0;text-align:center">
    <div style="color:#5b6b7a;font-size:13px">INNAIKI PROFIT (estimate)</div>
    <div style="font-size:32px;font-weight:bold;color:#0d2b52">${inr(r.profit)}</div>
    <div style="color:#5b6b7a">margin ${r.profit_margin_pct}%</div>
  </div>
  <h3>Item-wise sales</h3>
  <table width="100%" cellpadding="7" style="border-collapse:collapse;font-size:14px">
    <tr style="background:#eaf0f8;text-align:left">
      <th>Item</th><th align="right">Sold</th><th align="right">Return</th>
      <th align="right">Sales</th><th align="right">Cost</th><th align="right">Profit</th>
    </tr>
    ${rows || '<tr><td colspan="6">Innaiki sales illa.</td></tr>'}
  </table>
  ${
    r.unknown_cost_count > 0
      ? `<p style="color:#b3261e">⚠ Buying price illaadha items (${r.unknown_cost_count}): ${esc(r.unknown_cost_items.join(", "))} — ivanga cost profit-la serkala.</p>`
      : ""
  }
  <p style="color:#5b6b7a;font-size:13px">Profit estimate: net sales (discount/GST adjust panni) minus buying-price cost. GST/expense account-la separate-a paakanum.</p>
  </body></html>`;
}

Deno.serve(async (req: Request) => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const resendKey = Deno.env.get("RESEND_API_KEY");
  const recipients = (Deno.env.get("REPORT_RECIPIENTS") || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const from = Deno.env.get("REPORT_FROM") || "Lucky Hardwares <onboarding@resend.dev>";
  const ownerId = Deno.env.get("REPORT_OWNER_ID");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!resendKey || recipients.length === 0 || !ownerId || !supabaseUrl || !serviceKey) {
    return json(
      { ok: false, error: "Missing secrets: RESEND_API_KEY, REPORT_RECIPIENTS, REPORT_OWNER_ID" },
      500
    );
  }

  // Which day? body/query date, "yesterday", else today IST.
  let date = istDate(0);
  try {
    const url = new URL(req.url);
    const body = req.method === "POST" ? await req.clone().json().catch(() => ({})) : {};
    const wanted = body.date || url.searchParams.get("date");
    const when = body.when || url.searchParams.get("when");
    if (wanted && /^\d{4}-\d{2}-\d{2}$/.test(wanted)) date = wanted;
    else if (when === "yesterday") date = istDate(-1);
  } catch {
    // keep today
  }

  // Server-side aggregates (service role; owner checked inside the function).
  const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/daily_sales_report_for_owner`, {
    method: "POST",
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_owner_id: ownerId, p_date: date }),
  });
  if (!rpcRes.ok) {
    return json(
      { ok: false, error: `Report RPC failed (${rpcRes.status}): ${await rpcRes.text()}` },
      502
    );
  }
  const report = (await rpcRes.json()) as Report;

  const sendRes = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${resendKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: recipients,
      subject: `Lucky Hardwares · ${report.date} · Sales ${inr(report.net_sales)} · Profit ${inr(report.profit)}`,
      html: reportHtml(report),
      text: reportText(report),
    }),
  });
  if (!sendRes.ok) {
    return json(
      { ok: false, error: `Resend failed (${sendRes.status}): ${await sendRes.text()}` },
      502
    );
  }
  const sent = await sendRes.json().catch(() => ({}));
  return json({ ok: true, date: report.date, recipients, email_id: sent.id ?? null, report });
});

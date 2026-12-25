# Daily report email — setup (one time)

Sends the day's sales + profit report by email automatically at night.
Do these steps in order. **Never paste API keys or secret keys in chat** —
keys go only into Supabase Secrets (step 3).

## 1. Run the report SQL
Supabase Dashboard → **SQL Editor → + New query** → paste the whole
`supabase/daily-report.sql` file → **Run**. (Idempotent; safe to re-run.
Prerequisite `update-2026-12-25.sql` is already run.)

## 2. Create a Resend account + API key
1. Sign up free at https://resend.com (3,000 emails/month free — plenty).
2. **API Keys → Create API Key** (Sending access). Copy it — shown once.
3. Sender address:
   - Quick test: use `Lucky Hardwares <onboarding@resend.dev>` — but Resend
     only delivers that to **your own Resend account email**.
   - For sending to both people properly: **Domains → Add Domain** (a domain
     you own), add the DNS records Resend shows, wait for "Verified", then
     use e.g. `Lucky Hardwares <report@yourdomain.in>`.

## 3. Set Supabase secrets
Supabase Dashboard → **Edge Functions → Secrets** (or Project Settings →
Edge Functions) → add:

| Name | Value |
|---|---|
| `RESEND_API_KEY` | the key from step 2 |
| `REPORT_RECIPIENTS` | both emails, comma-separated: `one@example.com,two@example.com` |
| `REPORT_FROM` | `Lucky Hardwares <report@yourdomain.in>` (or onboarding@resend.dev for test) |
| `REPORT_OWNER_ID` | shop login user UUID: Dashboard → **Authentication → Users** → copy the shop user's UID |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically —
do not add or share them anywhere.

## 4. Deploy the function
Easiest (no install): Dashboard → **Edge Functions → Deploy a new function**
→ name it exactly `daily-report-email` → paste the whole `index.ts` from
this folder → **Deploy**. Turn **off** "Verify JWT" for this function if
the dashboard asks (the cron call below sends the service key instead;
the function itself only reads the shop report and sends to the fixed
recipient list).

CLI alternative (if Supabase CLI is installed and linked):
`supabase functions deploy daily-report-email --no-verify-jwt`

## 5. Test it once
Dashboard → Edge Functions → `daily-report-email` → **Invoke** (empty body
= today's report). Both inboxes should get the email within a minute.
Check spam/promotions if not visible. Response shows `{"ok":true,...}`.

## 6. Schedule it nightly (pg_cron + pg_net)
SQL Editor → + New query → paste, replacing `<PROJECT_REF>`,
`<SERVICE_ROLE_KEY>` (Dashboard → Project Settings → API → service_role —
paste it only here in SQL, never in chat) and the time:

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 21:30 IST = 16:00 UTC. Change '0 16' to your shop-close time in UTC
-- (IST minus 5:30). Example 22:00 IST = '30 16'.
select cron.schedule(
  'lucky-hardwares-daily-report',
  '0 16 * * *',
  $$
  select net.http_post(
    url := 'https://<PROJECT_REF>.supabase.co/functions/v1/daily-report-email',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer <SERVICE_ROLE_KEY>'
    ),
    body := '{}'::jsonb
  );
  $$
);
```

To change the time later: `select cron.unschedule('lucky-hardwares-daily-report');`
then run the schedule block again with the new time.
To check runs: `select * from cron.job_run_details order by start_time desc limit 5;`

## Notes
- Report day = Asia/Kolkata calendar day; schedule after shop close so
  "today" is complete. If you schedule after midnight, send body
  `{"when":"yesterday"}` instead of `{}`.
- Profit is an estimate (net sales − buying-price cost, discount/GST
  spread proportionally). Items with no buying price are flagged in the
  email and excluded from cost.
- The app Reports tab has a 📧 Daily report preview with the same numbers,
  so you can verify any day before/after the email.

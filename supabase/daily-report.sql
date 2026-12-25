-- Lucky Hardwares — daily profit + sales report (server-side)
-- Run ONCE in Supabase Dashboard -> SQL Editor -> + New query -> Run.
-- Safe to run again (idempotent). Does not change any stock or bills.
-- Prerequisite: update-2026-12-25.sql already run (bill_date + returns).
--
-- Two functions:
--   daily_sales_report(p_date)                -> for the logged-in app user
--   daily_sales_report_for_owner(p_owner_id, p_date)
--                                             -> for the email Edge Function
--                                                (service role). A logged-in
--                                                user may only ask for their
--                                                own owner id; anon/public
--                                                get nothing.
-- Day-activity view (Asia/Kolkata): bills issued that day, refunds given
-- that day. Item sales spread discount/GST proportionally (total/subtotal),
-- same as refunds. Profit is an ESTIMATE: net sales minus buying-price
-- cost; good-condition returns recover cost, damaged do not; items with
-- no buying price are flagged unknown_cost and excluded from cost.

create or replace function public.daily_sales_report_for_owner(
  p_owner_id uuid,
  p_date date default ((now() at time zone 'Asia/Kolkata')::date)
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  -- Logged-in users can only read their own report. The service role
  -- (Edge Function) has auth.uid() = null and may read the shop owner's.
  if auth.uid() is not null and auth.uid() <> p_owner_id then
    raise exception 'Not allowed';
  end if;

  with day_bills as (
    select b.*
    from public.bills b
    where b.owner_id = p_owner_id
      and coalesce(b.bill_date, (b.created_at at time zone 'Asia/Kolkata')::date) = p_date
  ),
  day_returns as (
    select r.*
    from public.bill_returns r
    where r.owner_id = p_owner_id
      and (r.created_at at time zone 'Asia/Kolkata')::date = p_date
  ),
  sold as (
    select
      lower(btrim(bi.item_name)) as name_key,
      max(bi.item_name) as name,
      max(bi.unit) as unit,
      sum(bi.qty) as qty_sold,
      sum(bi.qty * bi.rate * case when b.subtotal > 0 then b.total / b.subtotal else 1 end) as sales,
      sum(case
            when coalesce(nullif(bi.buy_price, 0), nullif(i.buy_price, 0)) is not null
            then bi.qty * coalesce(nullif(bi.buy_price, 0), i.buy_price)
            else 0
          end) as cost,
      bool_or(coalesce(nullif(bi.buy_price, 0), nullif(i.buy_price, 0)) is null) as unknown_cost
    from day_bills b
    join public.bill_items bi on bi.bill_id = b.id
    left join public.items i on i.id = bi.item_id
    group by lower(btrim(bi.item_name))
  ),
  returned_raw as (
    select
      lower(btrim(ri.item_name)) as name_key,
      max(ri.item_name) as name,
      max(coalesce(bi.unit, 'piece')) as unit,
      sum(ri.quantity) as qty_returned,
      -- allocate each return's actual refund across its lines by line value
      sum(
        r.refund_amount *
        (ri.quantity * ri.price * case when b.subtotal > 0 then b.total / b.subtotal else 1 end)
        / nullif(sum(ri.quantity * ri.price * case when b.subtotal > 0 then b.total / b.subtotal else 1 end)
                   over (partition by r.id), 0)
      ) as refund_share,
      sum(case
            when ri.condition = 'good'
             and coalesce(nullif(bi.buy_price, 0), nullif(i.buy_price, 0)) is not null
            then ri.quantity * coalesce(nullif(bi.buy_price, 0), i.buy_price)
            else 0
          end) as cost_recovered,
      bool_or(
        ri.condition = 'good'
        and coalesce(nullif(bi.buy_price, 0), nullif(i.buy_price, 0)) is null
      ) as unknown_cost
    from day_returns r
    join public.bill_return_items ri on ri.return_id = r.id
    join public.bills b on b.id = r.bill_id
    left join public.bill_items bi on bi.id = ri.bill_item_id
    left join public.items i on i.id = coalesce(ri.item_id, bi.item_id)
    group by lower(btrim(ri.item_name)), r.id, r.refund_amount, b.subtotal, b.total
  ),
  returned as (
    select
      name_key,
      max(name) as name,
      max(unit) as unit,
      sum(qty_returned) as qty_returned,
      sum(coalesce(refund_share, 0)) as refund_share,
      sum(cost_recovered) as cost_recovered,
      bool_or(unknown_cost) as unknown_cost
    from returned_raw
    group by name_key
  ),
  item_wise as (
    select
      coalesce(s.name, r.name) as name,
      coalesce(s.unit, r.unit, 'piece') as unit,
      coalesce(s.qty_sold, 0) as qty_sold,
      coalesce(r.qty_returned, 0) as qty_returned,
      coalesce(s.qty_sold, 0) - coalesce(r.qty_returned, 0) as net_qty,
      round(coalesce(s.sales, 0) - coalesce(r.refund_share, 0), 2) as sales,
      round(coalesce(s.cost, 0) - coalesce(r.cost_recovered, 0), 2) as cost,
      round(
        (coalesce(s.sales, 0) - coalesce(r.refund_share, 0))
        - (coalesce(s.cost, 0) - coalesce(r.cost_recovered, 0)), 2
      ) as profit,
      coalesce(s.unknown_cost, false) or coalesce(r.unknown_cost, false) as unknown_cost
    from sold s
    full outer join returned r on r.name_key = s.name_key
  ),
  totals as (
    select
      (select count(*) from day_bills) as bill_count,
      (select count(*) from day_returns) as return_count,
      coalesce((select sum(total) from day_bills), 0) as gross_sales,
      coalesce((select sum(refund_amount) from day_returns), 0) as refunds,
      coalesce((select sum(cost) from item_wise), 0) as total_cost
  )
  select jsonb_build_object(
    'date', p_date,
    'bill_count', t.bill_count,
    'return_count', t.return_count,
    'gross_sales', round(t.gross_sales, 2),
    'refunds', round(t.refunds, 2),
    'net_sales', round(t.gross_sales - t.refunds, 2),
    'total_cost', round(t.total_cost, 2),
    'profit', round(t.gross_sales - t.refunds - t.total_cost, 2),
    'profit_margin_pct', case
      when t.gross_sales - t.refunds > 0
      then round((t.gross_sales - t.refunds - t.total_cost)
                 / (t.gross_sales - t.refunds) * 100, 2)
      else 0 end,
    'unknown_cost_count', (select count(*) from item_wise where unknown_cost),
    'unknown_cost_items', coalesce(
      (select jsonb_agg(name order by name) from item_wise where unknown_cost),
      '[]'::jsonb),
    'item_wise', coalesce(
      (select jsonb_agg(
                jsonb_build_object(
                  'name', name, 'unit', unit,
                  'qty_sold', qty_sold, 'qty_returned', qty_returned,
                  'net_qty', net_qty, 'sales', sales, 'cost', cost,
                  'profit', profit, 'unknown_cost', unknown_cost)
                order by sales desc)
       from item_wise),
      '[]'::jsonb)
  )
  into v_result
  from totals t;

  return v_result;
end;
$$;

create or replace function public.daily_sales_report(
  p_date date default ((now() at time zone 'Asia/Kolkata')::date)
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not logged in';
  end if;
  return public.daily_sales_report_for_owner(auth.uid(), p_date);
end;
$$;

revoke all on function public.daily_sales_report_for_owner(uuid, date) from public, anon;
revoke all on function public.daily_sales_report(date) from public, anon;
grant execute on function public.daily_sales_report_for_owner(uuid, date)
  to authenticated, service_role;
grant execute on function public.daily_sales_report(date) to authenticated;

notify pgrst, 'reload schema';

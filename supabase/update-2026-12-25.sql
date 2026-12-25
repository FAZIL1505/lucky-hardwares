-- Lucky Hardwares — update 2026-12-25 (ONE-TIME migration, run this ONE file)
-- Paste this WHOLE file into Supabase Dashboard -> SQL Editor -> + New query -> Run.
-- Safe to run again (idempotent): it does not delete stock or bills.
--
-- Adds, in one go:
--   1. Customer returns from the Bills list (bill_returns tables +
--      create_return; good items back to stock, damaged recorded only,
--      refund with discount/GST applied proportionally)
--   2. Daily bill numbering: bill numbers restart from 1 every day
--      (Asia/Kolkata); old bills keep their numbers
--   3. Delete bill (delete_bill): stock restored, blocked if returns exist
-- (This file includes everything in add-returns.sql — run only this one.)

create extension if not exists pgcrypto;

create table if not exists public.bill_returns (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  bill_id uuid not null references public.bills (id) on delete cascade,
  refund_amount numeric(14, 2) not null default 0 check (refund_amount >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.bill_return_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  return_id uuid not null references public.bill_returns (id) on delete cascade,
  bill_item_id uuid not null references public.bill_items (id) on delete cascade,
  item_id uuid references public.items (id) on delete set null,
  item_name text not null,
  quantity numeric(14, 3) not null check (quantity > 0),
  price numeric(14, 2) not null default 0 check (price >= 0),
  condition text not null default 'good' check (condition in ('good', 'damaged')),
  created_at timestamptz not null default now()
);

create index if not exists bill_returns_bill_idx on public.bill_returns (bill_id);
create index if not exists bill_returns_owner_created_idx
  on public.bill_returns (owner_id, created_at desc);
create index if not exists bill_return_items_return_idx
  on public.bill_return_items (return_id);
create index if not exists bill_return_items_bill_item_idx
  on public.bill_return_items (bill_item_id);

-- ------------------------------------------------------ row level security
alter table public.bill_returns enable row level security;
alter table public.bill_return_items enable row level security;

-- The app reads its own returns; inserts happen only through
-- create_return() (security definer), so no direct insert/update policies.
drop policy if exists bill_returns_select_own on public.bill_returns;
create policy bill_returns_select_own on public.bill_returns
  for select to authenticated using (auth.uid() = owner_id);
drop policy if exists bill_returns_delete_own on public.bill_returns;
create policy bill_returns_delete_own on public.bill_returns
  for delete to authenticated using (auth.uid() = owner_id);

drop policy if exists bill_return_items_select_own on public.bill_return_items;
create policy bill_return_items_select_own on public.bill_return_items
  for select to authenticated using (auth.uid() = owner_id);
drop policy if exists bill_return_items_delete_own on public.bill_return_items;
create policy bill_return_items_delete_own on public.bill_return_items
  for delete to authenticated using (auth.uid() = owner_id);

-- Table privileges for logged-in users (Row Level Security above still
-- restricts every user to their own rows). Without these grants the app
-- gets "permission denied for table ..." even with correct policies.
grant select, insert, update, delete
  on public.bill_returns, public.bill_return_items
  to authenticated;

-- ------------------------------------------------------------ create return
-- Record a customer return against one bill, atomically:
--   * the bill must belong to the logged-in user
--   * each return qty must be > 0 and <= sold - already returned
--   * refund = sum(qty x bill line rate) x (bill total / bill subtotal),
--     so discount and GST are refunded proportionally; cumulative refunds
--     for a bill can never exceed the bill total
--   * condition 'good' adds the quantity back to stock (if the item still
--     exists); 'damaged' is recorded only
-- p_lines: [{"bill_item_id": uuid, "qty": number,
--            "condition": "good"|"damaged"}, ...]
-- Returns the created return as JSON including its lines.
create or replace function public.create_return(p_bill_id uuid, p_lines jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid := auth.uid();
  v_bill public.bills;
  v_line record;
  v_bill_item public.bill_items;
  v_return public.bill_returns;
  v_already numeric(14, 3);
  v_prior_refunds numeric(14, 2);
  v_line_value numeric(14, 2) := 0;
  v_refund numeric(14, 2);
  v_lines jsonb := '[]'::jsonb;
begin
  if v_owner is null then
    raise exception 'Not logged in';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Return panna item quantity podunga';
  end if;

  -- Lock the bill row: two devices returning against the same bill queue
  -- up, so already-returned quantities cannot be raced past the sold qty.
  select * into v_bill
    from public.bills
   where id = p_bill_id and owner_id = v_owner
     for update;
  if not found then
    raise exception 'Bill not found';
  end if;

  -- Aggregate duplicate lines (same bill item + condition), stable order.
  for v_line in
    select (elem ->> 'bill_item_id')::uuid as bill_item_id,
           coalesce(nullif(btrim(elem ->> 'condition'), ''), 'good') as condition,
           sum((elem ->> 'qty')::numeric) as qty
      from jsonb_array_elements(p_lines) as elem
     group by (elem ->> 'bill_item_id')::uuid,
              coalesce(nullif(btrim(elem ->> 'condition'), ''), 'good')
     order by (elem ->> 'bill_item_id')::uuid
  loop
    if v_line.qty is null or v_line.qty <= 0 then
      raise exception 'Return quantity must be more than 0';
    end if;
    if v_line.condition not in ('good', 'damaged') then
      raise exception 'Condition must be good or damaged';
    end if;

    select * into v_bill_item
      from public.bill_items
     where id = v_line.bill_item_id
       and bill_id = v_bill.id
       and owner_id = v_owner
       for update;
    if not found then
      raise exception 'An item in this return is not on this bill';
    end if;

    select coalesce(sum(quantity), 0) into v_already
      from public.bill_return_items
     where bill_item_id = v_bill_item.id
       and owner_id = v_owner;

    -- Lines already validated in this call (same item, other condition)
    -- also count towards the sold quantity.
    v_already := v_already + coalesce((
      select sum((elem ->> 'qty')::numeric)
        from jsonb_array_elements(v_lines) as elem
       where (elem ->> 'bill_item_id')::uuid = v_bill_item.id
    ), 0);

    if v_line.qty > v_bill_item.qty - v_already then
      raise exception '%: sold %, already returned % — max return %',
        v_bill_item.item_name, v_bill_item.qty, v_already,
        greatest(0, v_bill_item.qty - v_already);
    end if;

    v_line_value := v_line_value + round(v_line.qty * v_bill_item.rate, 2);
    v_lines := v_lines || jsonb_build_object(
      'bill_item_id', v_bill_item.id,
      'item_id', v_bill_item.item_id,
      'item_name', v_bill_item.item_name,
      'quantity', v_line.qty,
      'price', v_bill_item.rate,
      'condition', v_line.condition
    );
  end loop;

  -- Proportional discount/GST refund, capped so total refunds for the
  -- bill never exceed what the customer actually paid.
  if v_bill.subtotal > 0 then
    v_refund := round(v_line_value * v_bill.total / v_bill.subtotal, 2);
  else
    v_refund := 0;
  end if;
  select coalesce(sum(refund_amount), 0) into v_prior_refunds
    from public.bill_returns
   where bill_id = v_bill.id and owner_id = v_owner;
  v_refund := least(v_refund, greatest(0, v_bill.total - v_prior_refunds));

  insert into public.bill_returns (owner_id, bill_id, refund_amount)
  values (v_owner, v_bill.id, v_refund)
  returning * into v_return;

  insert into public.bill_return_items (
    owner_id, return_id, bill_item_id, item_id, item_name, quantity, price, condition
  )
  select v_owner, v_return.id,
         (elem ->> 'bill_item_id')::uuid,
         nullif(elem ->> 'item_id', '')::uuid,
         elem ->> 'item_name',
         (elem ->> 'quantity')::numeric,
         (elem ->> 'price')::numeric,
         elem ->> 'condition'
    from jsonb_array_elements(v_lines) as elem;

  -- Good-condition items go back into stock; damaged ones do not.
  update public.items i
     set qty = round(i.qty + (elem ->> 'quantity')::numeric, 3)
    from jsonb_array_elements(v_lines) as elem
   where elem ->> 'condition' = 'good'
     and i.id = nullif(elem ->> 'item_id', '')::uuid
     and i.owner_id = v_owner;

  return jsonb_build_object(
    'id', v_return.id,
    'bill_id', v_return.bill_id,
    'refund_amount', v_return.refund_amount,
    'created_at', v_return.created_at,
    'lines', v_lines
  );
end;
$$;

-- Only logged-in users may call it. Never the anon/public role.
revoke all on function public.create_return(uuid, jsonb) from public, anon;
grant execute on function public.create_return(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ============================================================ daily bill numbering
-- Bill numbers restart from 1 every day (Asia/Kolkata). Old bills keep
-- their existing numbers; each bill gets a bill_date (IST calendar date).

alter table public.bills add column if not exists bill_date date;
update public.bills
   set bill_date = (created_at at time zone 'Asia/Kolkata')::date
 where bill_date is null;
alter table public.bills
  alter column bill_date set default ((now() at time zone 'Asia/Kolkata')::date);
alter table public.bills alter column bill_date set not null;

-- Replace unique(owner_id, bill_no) with unique(owner_id, bill_date, bill_no)
-- so bill #1 can exist again tomorrow.
do $$
declare
  r record;
begin
  for r in
    select conname
      from pg_constraint
     where conrelid = 'public.bills'::regclass
       and contype = 'u'
       and pg_get_constraintdef(oid) ilike '%(owner_id, bill_no)%'
  loop
    execute format('alter table public.bills drop constraint %I', r.conname);
  end loop;
end;
$$;
create unique index if not exists bills_owner_date_no_uidx
  on public.bills (owner_id, bill_date, bill_no);

-- Per-day counter: one row per owner per IST date.
alter table public.bill_counters add column if not exists bill_date date;
-- Legacy single counter row (no date) is no longer used; daily counters
-- initialise from that day's existing bills in create_bill().
delete from public.bill_counters where bill_date is null;
alter table public.bill_counters alter column bill_date set not null;
do $$
begin
  if exists (
    select 1 from pg_constraint
     where conrelid = 'public.bill_counters'::regclass
       and conname = 'bill_counters_pkey'
       and pg_get_constraintdef(oid) ilike '%(owner_id)%'
       and pg_get_constraintdef(oid) not ilike '%bill_date%'
  ) then
    alter table public.bill_counters drop constraint bill_counters_pkey;
  end if;
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.bill_counters'::regclass and contype = 'p'
  ) then
    alter table public.bill_counters add primary key (owner_id, bill_date);
  end if;
end;
$$;

-- create_bill with daily numbering (same behaviour otherwise: lock stock,
-- verify quantities, totals from database prices, reduce stock atomically).
create or replace function public.create_bill(
  p_customer_name text,
  p_customer_phone text,
  p_discount numeric,
  p_gst_pct numeric,
  p_lines jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_line record;
  v_item public.items;
  v_bill public.bills;
  v_bill_no bigint;
  v_max_existing bigint;
  v_subtotal numeric(14, 2) := 0;
  v_discount numeric(14, 2) := greatest(0, coalesce(p_discount, 0));
  v_gst_pct numeric(6, 2) := coalesce(p_gst_pct, 0);
  v_taxable numeric(14, 2);
  v_gst_amount numeric(14, 2);
  v_total numeric(14, 2);
  v_profit numeric(14, 2) := 0;
  v_lines jsonb := '[]'::jsonb;
begin
  if v_owner is null then
    raise exception 'Not logged in';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one item to the bill';
  end if;
  if v_gst_pct < 0 or v_gst_pct > 100 then
    raise exception 'GST %% must be between 0 and 100';
  end if;

  for v_line in
    select (elem ->> 'item_id')::uuid as item_id,
           sum((elem ->> 'qty')::numeric) as qty
      from jsonb_array_elements(p_lines) as elem
     group by (elem ->> 'item_id')::uuid
     order by (elem ->> 'item_id')::uuid
  loop
    if v_line.qty is null or v_line.qty <= 0 then
      raise exception 'Quantity must be more than 0';
    end if;

    select * into v_item
      from public.items
     where id = v_line.item_id and owner_id = v_owner
       for update;
    if not found then
      raise exception 'An item in this bill was not found in your stock';
    end if;
    if v_line.qty > v_item.qty then
      raise exception '%: only % % in stock, but bill has %',
        v_item.name, v_item.qty, v_item.unit, v_line.qty;
    end if;

    v_subtotal := v_subtotal + round(v_line.qty * v_item.sell_price, 2);
    v_profit := v_profit + round((v_item.sell_price - v_item.buy_price) * v_line.qty, 2);
    v_lines := v_lines || jsonb_build_object(
      'item_id', v_item.id,
      'name', v_item.name,
      'unit', v_item.unit,
      'qty', v_line.qty,
      'rate', v_item.sell_price,
      'buy_price', v_item.buy_price,
      'amount', round(v_line.qty * v_item.sell_price, 2)
    );
  end loop;

  v_discount := least(v_discount, v_subtotal);
  v_taxable := v_subtotal - v_discount;
  v_gst_amount := round(v_taxable * v_gst_pct / 100, 2);
  v_total := v_taxable + v_gst_amount;
  v_profit := v_profit - v_discount;

  -- Today's counter, initialised past any bills already issued today
  -- (e.g. bills created before this migration on the same day).
  insert into public.bill_counters (owner_id, bill_date, next_no)
  select v_owner, v_today, coalesce(max(bill_no), 0) + 1
    from public.bills
   where owner_id = v_owner and bill_date = v_today
  on conflict (owner_id, bill_date) do nothing;

  select next_no into v_bill_no
    from public.bill_counters
   where owner_id = v_owner and bill_date = v_today
     for update;

  select coalesce(max(bill_no), 0) into v_max_existing
    from public.bills
   where owner_id = v_owner and bill_date = v_today;
  v_bill_no := greatest(v_bill_no, v_max_existing + 1);

  update public.bill_counters
     set next_no = v_bill_no + 1
   where owner_id = v_owner and bill_date = v_today;

  insert into public.bills (
    owner_id, bill_no, bill_date, customer_name, customer_phone,
    subtotal, discount, gst_pct, gst_amount, total, profit
  ) values (
    v_owner, v_bill_no, v_today,
    btrim(coalesce(p_customer_name, '')),
    btrim(coalesce(p_customer_phone, '')),
    v_subtotal, v_discount, v_gst_pct, v_gst_amount, v_total, v_profit
  ) returning * into v_bill;

  insert into public.bill_items (
    owner_id, bill_id, item_id, item_name, unit, qty, rate, buy_price, amount
  )
  select v_owner, v_bill.id,
         (elem ->> 'item_id')::uuid,
         elem ->> 'name',
         elem ->> 'unit',
         (elem ->> 'qty')::numeric,
         (elem ->> 'rate')::numeric,
         (elem ->> 'buy_price')::numeric,
         (elem ->> 'amount')::numeric
    from jsonb_array_elements(v_lines) as elem;

  update public.items i
     set qty = round(i.qty - (elem ->> 'qty')::numeric, 3)
    from jsonb_array_elements(v_lines) as elem
   where i.id = (elem ->> 'item_id')::uuid
     and i.owner_id = v_owner;

  return jsonb_build_object(
    'id', v_bill.id,
    'bill_no', v_bill.bill_no,
    'bill_date', v_bill.bill_date,
    'customer_name', v_bill.customer_name,
    'customer_phone', v_bill.customer_phone,
    'subtotal', v_bill.subtotal,
    'discount', v_bill.discount,
    'gst_pct', v_bill.gst_pct,
    'gst_amount', v_bill.gst_amount,
    'total', v_bill.total,
    'profit', v_bill.profit,
    'created_at', v_bill.created_at,
    'lines', v_lines
  );
end;
$$;

revoke all on function public.create_bill(text, text, numeric, numeric, jsonb) from public, anon;
grant execute on function public.create_bill(text, text, numeric, numeric, jsonb) to authenticated;

-- ============================================================ delete bill
-- Delete one bill atomically: quantities go back to stock (items that
-- still exist), then the bill and its lines are removed. Blocked when
-- customer returns exist for the bill (delete would hide refund history).
create or replace function public.delete_bill(p_bill_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid := auth.uid();
  v_bill public.bills;
begin
  if v_owner is null then
    raise exception 'Not logged in';
  end if;

  select * into v_bill
    from public.bills
   where id = p_bill_id and owner_id = v_owner
     for update;
  if not found then
    raise exception 'Bill not found';
  end if;

  if exists (
    select 1 from public.bill_returns
     where bill_id = v_bill.id and owner_id = v_owner
  ) then
    raise exception 'Indha bill-la return iruku, delete panna mudiyaadhu (return history pogum)';
  end if;

  update public.items i
     set qty = round(i.qty + bi.qty, 3)
    from public.bill_items bi
   where bi.bill_id = v_bill.id
     and bi.owner_id = v_owner
     and bi.item_id is not null
     and i.id = bi.item_id
     and i.owner_id = v_owner;

  delete from public.bills where id = v_bill.id and owner_id = v_owner;

  return jsonb_build_object(
    'id', v_bill.id,
    'bill_no', v_bill.bill_no,
    'bill_date', v_bill.bill_date,
    'total', v_bill.total
  );
end;
$$;

revoke all on function public.delete_bill(uuid) from public, anon;
grant execute on function public.delete_bill(uuid) to authenticated;

notify pgrst, 'reload schema';

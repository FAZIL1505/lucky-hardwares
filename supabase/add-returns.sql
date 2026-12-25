-- Lucky Hardwares — customer returns migration (one-time)
-- Paste this WHOLE file into Supabase Dashboard -> SQL Editor -> + New query -> Run.
-- Safe to run again (idempotent): it does not delete stock, bills, or returns.
--
-- What it adds:
--   * bill_returns / bill_return_items tables (customer returns per bill)
--   * Row Level Security + table grants for logged-in users (own rows only)
--   * create_return(): validates return quantities against sold minus
--     already-returned, computes the refund server-side (discount/GST
--     applied proportionally), and adds "good" items back to stock.
--     "Damaged" items are recorded but NOT added back to stock.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables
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

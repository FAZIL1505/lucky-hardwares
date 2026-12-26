-- Lucky Hardwares: two separate clear options (Settings -> Danger Zone).
--
-- Run this ONCE in Supabase -> SQL Editor -> + New query -> Run.
-- Safe to rerun: it only (re)creates two functions and their grants.
-- Nothing is deleted by running this file; data is deleted only when the
-- logged-in shop user confirms in the app (type CLEAR) and taps delete.
--
--   clear_stock()  deletes ONLY the caller's stock items. Bills and
--                  returns stay; their lines keep the item name snapshot
--                  and item_id is set to null, so history stays readable.
--   clear_bills()  deletes ONLY the caller's bills, bill lines, returns
--                  and bill-number counters (next bill starts at No. 1).
--                  Stock items and quantities stay exactly as they are.
--
-- Both are security definer but strictly scoped to auth.uid(): a logged-in
-- user can only ever clear their own rows. No table grants are needed for
-- the app role beyond EXECUTE, because the functions run as the definer.

-- ------------------------------------------------------------ clear stock
create or replace function public.clear_stock()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid := auth.uid();
  v_items integer := 0;
begin
  if v_owner is null then
    raise exception 'Not logged in';
  end if;

  -- Detach history lines from items first, so bills/returns remain
  -- readable (item_name snapshot is already stored on every line) even
  -- if a foreign key was created without ON DELETE SET NULL.
  update public.bill_items
     set item_id = null
   where owner_id = v_owner
     and item_id is not null;

  if to_regclass('public.bill_return_items') is not null then
    execute
      'update public.bill_return_items set item_id = null
        where owner_id = $1 and item_id is not null'
      using v_owner;
  end if;

  delete from public.items where owner_id = v_owner;
  get diagnostics v_items = row_count;

  return jsonb_build_object('items', v_items);
end;
$$;

revoke all on function public.clear_stock() from public, anon;
grant execute on function public.clear_stock() to authenticated;

-- ------------------------------------------------------------ clear bills
create or replace function public.clear_bills()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_owner uuid := auth.uid();
  v_return_items integer := 0;
  v_returns integer := 0;
  v_bill_items integer := 0;
  v_bills integer := 0;
begin
  if v_owner is null then
    raise exception 'Not logged in';
  end if;

  -- FK-safe order: return lines -> returns -> bill lines -> bills ->
  -- counters. Return tables are guarded so this also works on a database
  -- where the returns update was never run.
  if to_regclass('public.bill_return_items') is not null then
    execute 'delete from public.bill_return_items where owner_id = $1'
      using v_owner;
    get diagnostics v_return_items = row_count;
  end if;

  if to_regclass('public.bill_returns') is not null then
    execute 'delete from public.bill_returns where owner_id = $1'
      using v_owner;
    get diagnostics v_returns = row_count;
  end if;

  delete from public.bill_items where owner_id = v_owner;
  get diagnostics v_bill_items = row_count;

  delete from public.bills where owner_id = v_owner;
  get diagnostics v_bills = row_count;

  -- Bill numbers restart from 1 (daily counter rows removed).
  delete from public.bill_counters where owner_id = v_owner;

  return jsonb_build_object(
    'bills', v_bills,
    'bill_items', v_bill_items,
    'returns', v_returns,
    'return_items', v_return_items
  );
end;
$$;

revoke all on function public.clear_bills() from public, anon;
grant execute on function public.clear_bills() to authenticated;

notify pgrst, 'reload schema';

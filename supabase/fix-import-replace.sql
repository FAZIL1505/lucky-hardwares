-- Lucky Hardwares — Excel import REPLACE fix
-- Paste this WHOLE file into Supabase Dashboard -> SQL Editor -> + New query -> Run.
-- Safe to run again (idempotent): running it deletes nothing.
--
-- What it changes:
--   Re-importing the stock Excel file now SETS each existing item's
--   quantity and prices to exactly the values in the file (replace).
--   Quantity is NOT added to the old stock anymore:
--     old qty 10 + file qty 4  ->  qty becomes 4 (not 14).
--   Buying price, selling price, category, unit and low-stock alert
--   also change to the file values when those columns are in the file.
--   A column that is not in the file leaves the existing value as-is.
--   New item names are inserted as before. If the same name appears
--   twice in one file, the last row wins.

create or replace function public.import_items(p_items jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_row jsonb;
  v_inserted boolean;
  v_added int := 0;
  v_updated int := 0;
begin
  if auth.uid() is null then
    raise exception 'Not logged in';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'No items to import';
  end if;

  for v_row in select value from jsonb_array_elements(p_items)
  loop
    if btrim(coalesce(v_row ->> 'name', '')) = '' then
      continue;
    end if;
    insert into public.items (owner_id, name, category, unit, buy_price, sell_price, qty, low_stock_at)
    values (
      auth.uid(),
      btrim(v_row ->> 'name'),
      coalesce(nullif(btrim(v_row ->> 'category'), ''), 'Building Items'),
      coalesce(nullif(btrim(v_row ->> 'unit'), ''), 'piece'),
      greatest(0, coalesce((v_row ->> 'buy_price')::numeric, 0)),
      greatest(0, coalesce((v_row ->> 'sell_price')::numeric, 0)),
      greatest(0, coalesce((v_row ->> 'qty')::numeric, 0)),
      greatest(0, coalesce((v_row ->> 'low_stock_at')::numeric, 5))
    )
    on conflict (owner_id, name_key) do update set
      name = excluded.name,
      -- Replace with the file value when the column is present in the
      -- file; keep the existing value when it is not. Quantity is set
      -- to the file quantity exactly — never added to the old quantity.
      category = coalesce(nullif(btrim(v_row ->> 'category'), ''), items.category),
      unit = coalesce(nullif(btrim(v_row ->> 'unit'), ''), items.unit),
      buy_price = case
        when v_row ->> 'buy_price' is null then items.buy_price
        else greatest(0, (v_row ->> 'buy_price')::numeric)
      end,
      sell_price = case
        when v_row ->> 'sell_price' is null then items.sell_price
        else greatest(0, (v_row ->> 'sell_price')::numeric)
      end,
      qty = case
        when v_row ->> 'qty' is null then items.qty
        else greatest(0, (v_row ->> 'qty')::numeric)
      end,
      low_stock_at = case
        when v_row ->> 'low_stock_at' is null then items.low_stock_at
        else greatest(0, (v_row ->> 'low_stock_at')::numeric)
      end
    returning (xmax = 0) into v_inserted;

    if v_inserted then
      v_added := v_added + 1;
    else
      v_updated := v_updated + 1;
    end if;
  end loop;

  return jsonb_build_object('added', v_added, 'updated', v_updated);
end;
$$;

revoke all on function public.import_items(jsonb) from public, anon;
grant execute on function public.import_items(jsonb) to authenticated;

notify pgrst, 'reload schema';

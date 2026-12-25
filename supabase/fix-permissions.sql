-- Lucky Hardwares: fix "permission denied for table items".
-- Run this once in Supabase -> SQL Editor -> + New query -> Run.
-- Row Level Security still restricts every user to their own rows.
grant select, insert, update, delete
  on public.items, public.bills, public.bill_items, public.bill_counters
  to authenticated;
notify pgrst, 'reload schema';

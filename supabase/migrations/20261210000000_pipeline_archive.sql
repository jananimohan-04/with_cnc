-- Archive for Sales Pipeline enquiries and quotations (client not interested).
-- Archiving sets status = 'Archived' and remembers the status it had, so Restore puts it back exactly.
-- The app works before this is run (it then restores an enquiry as New and a quotation as Sent).
-- Apply: Supabase Dashboard -> SQL Editor -> paste this file -> Run. Safe to run more than once.
alter table public.cnc_enquiries  add column if not exists archived_from text;
alter table public.cnc_enquiries  add column if not exists archived_at timestamptz;
alter table public.cnc_quotations add column if not exists archived_from text;
alter table public.cnc_quotations add column if not exists archived_at timestamptz;

notify pgrst, 'reload schema';

-- Invoice Details: Party DC No, Party DC Date and Process Code, saved on the invoice and printed on its PDF.
-- An invoice without its own Party DC No keeps printing the one entered on the inward.
-- Apply: Supabase Dashboard -> SQL Editor -> paste this file -> Run. Safe to run more than once.
alter table public.cnc_invoices add column if not exists party_dc_no text;
alter table public.cnc_invoices add column if not exists party_dc_date date;
alter table public.cnc_invoices add column if not exists process_code text;

notify pgrst, 'reload schema';

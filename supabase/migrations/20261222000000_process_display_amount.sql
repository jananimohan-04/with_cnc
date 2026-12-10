-- Process Master: optional "Display Amount" per process (shown beside Cost Per Hour; does not change any costing).
-- Safe to run again.
alter table public.cnc_processes add column if not exists display_amount numeric(14, 2);

notify pgrst, 'reload schema';

-- Delivery challans: "Mark complete" tick on the Sales Pipeline DC card (same as the Invoice card).
-- pipeline_completed_at only takes the challan off the board (it stays in List View history);
-- delivery quantities, status and invoicing are unchanged.
-- Apply: Supabase Dashboard -> SQL Editor -> paste this file -> Run. Safe to run more than once.
alter table public.cnc_deliveries add column if not exists pipeline_completed_at timestamptz;

notify pgrst, 'reload schema';

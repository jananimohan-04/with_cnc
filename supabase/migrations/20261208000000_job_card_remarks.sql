-- Remarks on actual runs (job cards), typed in the "Add actual runs" window (Scheduling).
-- Planned operations keep theirs in cnc_operation_plans.notes (already there).
-- Safe to run more than once.
alter table public.cnc_job_cards add column if not exists remarks text;

notify pgrst, 'reload schema';

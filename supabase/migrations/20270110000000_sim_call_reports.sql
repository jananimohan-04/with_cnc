-- =====================================================================================
-- CRM > Call Reports: the daily report of what the tele-callers talked about, made from the
-- SIM call transcripts (server/simcalls/routes.cjs, POST /api/simcalls/daily-report and the
-- nightly cron). One saved report per company, day and scope: the whole company
-- (scope_user = 00000000-0000-0000-0000-000000000000, for managers) or one person's own calls.
--
-- Only the server reads and writes this table (it checks who may see which report), so the
-- browser has no access to it at all.
--
-- Run once in the Supabase SQL editor. Safe to run again.
-- =====================================================================================
begin;

create table if not exists public.sim_call_reports (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies (id) on delete cascade,
  report_date   date not null,
  scope_user    uuid not null default '00000000-0000-0000-0000-000000000000',
  report        jsonb not null default '{}'::jsonb,
  calls         int not null default 0,
  transcribed   int not null default 0,
  generated_at  timestamptz not null default now(),
  generated_by  uuid references public.company_users (id) on delete set null
);

create unique index if not exists sim_call_reports_once on public.sim_call_reports (company_id, report_date, scope_user);
create index if not exists sim_call_reports_company_day on public.sim_call_reports (company_id, report_date desc);

alter table public.sim_call_reports enable row level security;
revoke all on public.sim_call_reports from anon, authenticated;

commit;

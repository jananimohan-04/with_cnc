-- Leads CRM web forms and landing pages (additive).
--
-- crm_web_forms: a form the company builds in the CRM (its fields, what happens after a submission) with an optional
-- landing page around it. The BI server shows it to the public at /api/crm/f/<slug> (a full page, or ?embed=1 inside
-- an iframe on the company's own website) and turns each submission into an ordinary crm_leads row with source
-- 'website_form', exactly like the existing website-form webhook. Leads are not copied anywhere else.
--
-- Signed-in people work with the table under row security (owners, admins and Marketing Managers change forms;
-- managers can look). The public never reads it directly: only the server (service role) does, for published forms.
--
-- Run it once in the Supabase SQL editor, after 20261202000000_leads_crm.sql. Safe to run again.

begin;

create table if not exists public.crm_web_forms (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references public.companies (id) on delete cascade,
  name                text not null,
  slug                text not null,
  is_active           boolean not null default true,
  fields              jsonb not null default '[]'::jsonb,
  settings            jsonb not null default '{}'::jsonb,
  page                jsonb not null default '{}'::jsonb,
  views               integer not null default 0,
  submissions         integer not null default 0,
  last_submission_at  timestamptz,
  created_by          uuid references auth.users (id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint crm_web_forms_name_check check (char_length(btrim(name)) between 1 and 120),
  constraint crm_web_forms_slug_check check (slug ~ '^[a-z0-9][a-z0-9-]{3,62}[a-z0-9]$'),
  constraint crm_web_forms_fields_check check (jsonb_typeof(fields) = 'array' and jsonb_array_length(fields) <= 30),
  constraint crm_web_forms_settings_check check (jsonb_typeof(settings) = 'object'),
  constraint crm_web_forms_page_check check (jsonb_typeof(page) = 'object')
);
create unique index if not exists crm_web_forms_slug_key on public.crm_web_forms (slug);
create index if not exists crm_web_forms_company_idx on public.crm_web_forms (company_id, created_at desc);

drop trigger if exists trg_crm_web_forms_updated_at on public.crm_web_forms;
create trigger trg_crm_web_forms_updated_at before update on public.crm_web_forms
  for each row execute function public.crm_set_updated_at();

alter table public.crm_web_forms enable row level security;
drop policy if exists crm_web_forms_select on public.crm_web_forms;
create policy crm_web_forms_select on public.crm_web_forms for select to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'marketing']));
drop policy if exists crm_web_forms_insert on public.crm_web_forms;
create policy crm_web_forms_insert on public.crm_web_forms for insert to authenticated
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']));
drop policy if exists crm_web_forms_update on public.crm_web_forms;
create policy crm_web_forms_update on public.crm_web_forms for update to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']))
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']));
drop policy if exists crm_web_forms_delete on public.crm_web_forms;
create policy crm_web_forms_delete on public.crm_web_forms for delete to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']));
grant select, insert, update, delete on public.crm_web_forms to authenticated;

-- The counters move only through the server (one view per page load, one submission per lead created).
create or replace function public.crm_web_form_bump(p_id uuid, p_submission boolean)
returns void language sql security definer set search_path = ''
as $$
  update public.crm_web_forms
     set views = views + case when p_submission then 0 else 1 end,
         submissions = submissions + case when p_submission then 1 else 0 end,
         last_submission_at = case when p_submission then now() else last_submission_at end
   where id = p_id;
$$;
revoke all on function public.crm_web_form_bump(uuid, boolean) from public, anon, authenticated;
grant execute on function public.crm_web_form_bump(uuid, boolean) to service_role;

commit;

-- Leads CRM conversion tracking (additive; the Meta / Google Ads campaign code and records are not touched).
--
-- When a lead reaches a chosen stage (by default Won), the CRM tells the ad platform the lead came from, so the
-- platform learns which ads bring customers and not only enquiries:
--   * Meta: Conversions API for CRM ("Conversion Leads"), only for leads that came from a Meta lead form (the
--     Meta lead id is the match key; the e-mail and phone go only as SHA-256 hashes).
--   * Google Ads: offline click conversions, only for leads that carry a Google click id (gclid / gbraid / wbraid).
-- Other leads are never sent anywhere. Nothing is sent until an owner or admin switches a platform on.
--
-- 1. crm_conversion_settings: per company and platform, on / off, which stages, and where to send them.
-- 2. crm_conversion_events: the queue and history (queued -> sent / failed / skipped). The BI server
--    (server/crm/conversions.cjs, service role) sends them; one lead and stage is sent at most once per platform.
-- 3. A trigger on crm_leads queues an event when a lead's stage changes to a chosen stage. It never blocks the change.
--
-- Run it once in the Supabase SQL editor, after 20261216000000_crm_socialhub.sql. Safe to run again.

begin;

-- ---------------------------------------------------------------- 1. settings
create table if not exists public.crm_conversion_settings (
  company_id  uuid not null references public.companies (id) on delete cascade,
  provider    text not null,
  is_enabled  boolean not null default false,
  stages      text[] not null default array['converted'],
  settings    jsonb not null default '{}'::jsonb,
  updated_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (company_id, provider),
  constraint crm_conversion_settings_provider_check check (provider in ('facebook', 'google_ads'))
);
-- the stages that can be sent: every pipeline stage after New / Assigned except Lost (also fixes a first version
-- of this file that missed Demo, Quotation, Proforma and Payment Done)
alter table public.crm_conversion_settings drop constraint if exists crm_conversion_settings_stages_check;
alter table public.crm_conversion_settings add constraint crm_conversion_settings_stages_check check (
  stages <@ array['contacted', 'interested', 'qualified', 'demo', 'quotation', 'proforma', 'proposal', 'negotiation',
                  'paid', 'converted']::text[]);

alter table public.crm_conversion_settings enable row level security;
drop policy if exists crm_conversion_settings_select on public.crm_conversion_settings;
create policy crm_conversion_settings_select on public.crm_conversion_settings for select to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'marketing']));
-- sending customer outcomes to an ad platform is an owner / admin decision
drop policy if exists crm_conversion_settings_insert on public.crm_conversion_settings;
create policy crm_conversion_settings_insert on public.crm_conversion_settings for insert to authenticated
  with check (public.crm_has_role(company_id, array['owner', 'admin']));
drop policy if exists crm_conversion_settings_update on public.crm_conversion_settings;
create policy crm_conversion_settings_update on public.crm_conversion_settings for update to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin']))
  with check (public.crm_has_role(company_id, array['owner', 'admin']));
grant select, insert, update on public.crm_conversion_settings to authenticated;

-- ---------------------------------------------------------------- 2. events
create table if not exists public.crm_conversion_events (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  lead_id      uuid not null,
  provider     text not null,
  stage        text not null,
  status       text not null default 'queued',
  attempts     integer not null default 0,
  next_try_at  timestamptz not null default now(),
  last_error   text,
  sent_at      timestamptz,
  response     jsonb,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint crm_conversion_events_provider_check check (provider in ('facebook', 'google_ads')),
  constraint crm_conversion_events_status_check check (status in ('queued', 'sent', 'failed', 'skipped')),
  constraint crm_conversion_events_error_length check (last_error is null or char_length(last_error) <= 1000),
  constraint crm_conversion_events_lead_company_fk foreign key (lead_id, company_id) references public.crm_leads (id, company_id) on delete cascade
);
create unique index if not exists crm_conversion_events_once on public.crm_conversion_events (company_id, provider, lead_id, stage);
create index if not exists crm_conversion_events_queue_idx on public.crm_conversion_events (next_try_at) where status = 'queued';
create index if not exists crm_conversion_events_company_idx on public.crm_conversion_events (company_id, created_at desc);

alter table public.crm_conversion_events enable row level security;
drop policy if exists crm_conversion_events_select on public.crm_conversion_events;
create policy crm_conversion_events_select on public.crm_conversion_events for select to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'marketing']));
grant select on public.crm_conversion_events to authenticated;
-- written only by the trigger below and by the BI server (service role)

-- ---------------------------------------------------------------- 3. queue on stage change
create or replace function public.crm_queue_conversions()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  s record;
begin
  begin
    for s in
      select provider from public.crm_conversion_settings
       where company_id = new.company_id and is_enabled and new.status = any (stages)
    loop
      if s.provider = 'facebook'
         and new.source in ('facebook', 'instagram') and coalesce(new.external_id, '') ~ '^[0-9]{6,20}$' then
        insert into public.crm_conversion_events (company_id, lead_id, provider, stage)
        values (new.company_id, new.id, 'facebook', new.status)
        on conflict do nothing;
      elsif s.provider = 'google_ads'
         and coalesce(new.utm ->> 'gclid', new.utm ->> 'gbraid', new.utm ->> 'wbraid', '') <> '' then
        insert into public.crm_conversion_events (company_id, lead_id, provider, stage)
        values (new.company_id, new.id, 'google_ads', new.status)
        on conflict do nothing;
      end if;
    end loop;
  exception when others then
    -- conversion tracking must never stop a lead from moving
    raise warning 'crm_queue_conversions: %', sqlerrm;
  end;
  return new;
end;
$$;
revoke all on function public.crm_queue_conversions() from public, anon, authenticated;

drop trigger if exists trg_crm_leads_queue_conversions on public.crm_leads;
create trigger trg_crm_leads_queue_conversions after update of status on public.crm_leads
  for each row when (new.status is distinct from old.status and new.deleted_at is null)
  execute function public.crm_queue_conversions();

commit;

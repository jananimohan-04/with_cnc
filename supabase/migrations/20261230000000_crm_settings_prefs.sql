-- Leads CRM settings, part 2 (additive).
--
-- 1. crm_notification_prefs: each person chooses which kinds of CRM notification they get. A notification of a kind
--    they switched off is simply not written (a trigger on crm_notifications), whoever creates it: the database
--    (assignment, automation rules), the server (daily digest) or the browser (follow-up reminders).
-- 2. Automation rules get the condition "only leads without a salesperson" (conditions.only_unassigned), used by the
--    lead assignment chosen under Settings so a lead someone already assigned is never moved to another person.
--
-- Run it once in the Supabase SQL editor, after 20261216000000_crm_socialhub.sql. Safe to run again.

begin;

-- ---------------------------------------------------------------- 1. notification preferences
create table if not exists public.crm_notification_prefs (
  company_id  uuid not null references public.companies (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  muted       text[] not null default '{}',
  updated_at  timestamptz not null default now(),
  primary key (company_id, user_id),
  constraint crm_notification_prefs_muted_check check (muted <@ array['lead_assigned', 'follow_ups', 'follow_up_reminders', 'daily_digest', 'automations', 'integrations']::text[])
);

alter table public.crm_notification_prefs enable row level security;
drop policy if exists crm_notification_prefs_select on public.crm_notification_prefs;
create policy crm_notification_prefs_select on public.crm_notification_prefs for select to authenticated
  using (user_id = auth.uid() and public.crm_is_member(company_id));
drop policy if exists crm_notification_prefs_insert on public.crm_notification_prefs;
create policy crm_notification_prefs_insert on public.crm_notification_prefs for insert to authenticated
  with check (user_id = auth.uid() and public.crm_is_member(company_id));
drop policy if exists crm_notification_prefs_update on public.crm_notification_prefs;
create policy crm_notification_prefs_update on public.crm_notification_prefs for update to authenticated
  using (user_id = auth.uid() and public.crm_is_member(company_id))
  with check (user_id = auth.uid() and public.crm_is_member(company_id));
grant select, insert, update on public.crm_notification_prefs to authenticated;

-- Which preference a notification belongs to (null = always delivered: team changes, mentions, system messages).
create or replace function public.crm_notification_category(p_type text, p_meta jsonb)
returns text language sql immutable set search_path = ''
as $$
  select case
    when p_type = 'assignment' then 'lead_assigned'
    when p_type = 'follow_up' and coalesce(p_meta ->> 'kind', '') = 'daily_digest' then 'daily_digest'
    when p_type = 'follow_up' and coalesce(p_meta ->> 'kind', '') in ('due_soon', 'overdue') then 'follow_up_reminders'
    when p_type = 'follow_up' then 'follow_ups'
    when coalesce(p_meta, '{}'::jsonb) ? 'rule_id' then 'automations'
    when p_type = 'integration' then 'integrations'
    else null
  end
$$;

create or replace function public.crm_notifications_respect_prefs()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_cat text := public.crm_notification_category(new.type, new.metadata);
begin
  if v_cat is not null and exists (
    select 1 from public.crm_notification_prefs p
    where p.company_id = new.company_id and p.user_id = new.user_id and v_cat = any (p.muted)
  ) then
    return null; -- switched off by this person: not written
  end if;
  return new;
end;
$$;
drop trigger if exists trg_crm_notifications_prefs on public.crm_notifications;
create trigger trg_crm_notifications_prefs before insert on public.crm_notifications
  for each row execute function public.crm_notifications_respect_prefs();

-- ---------------------------------------------------------------- 2. "only leads without a salesperson"
create or replace function public.crm_automation_matches(p_rule public.crm_automation_rules, p_lead public.crm_leads)
returns boolean language sql stable set search_path = ''
as $$
  select (not (p_rule.conditions ? 'sources') or jsonb_array_length(p_rule.conditions -> 'sources') = 0
          or (p_rule.conditions -> 'sources') ? p_lead.source)
     and (not (p_rule.conditions ? 'to_status') or coalesce(p_rule.conditions ->> 'to_status', '') = ''
          or p_rule.conditions ->> 'to_status' = p_lead.status)
     and (coalesce((p_rule.conditions ->> 'only_unassigned')::boolean, false) = false or p_lead.assigned_to is null)
$$;

commit;

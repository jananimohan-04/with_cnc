-- Leads CRM → SocialHub (phase 1): the database foundation for platform leads, ads, inbox, automations and audit.
-- Run by hand in the Supabase SQL editor (after 20261202 leads_crm, 20261203 crm_integrations, 20261204 app settings).
-- Safe to run again. Tenancy: every table has company_id (BI's companies) and row security with crm_role(...).
--
-- 1. crm_leads: platform attribution (account, campaign, ad set, ad, form), location, consent, value, lost reason,
--    Google Ads / YouTube as sources, the SocialHub pipeline stages.
-- 2. Google Ads as an integration provider.
-- 3. New tables: crm_ad_accounts, crm_campaigns, crm_ad_sets, crm_ads, crm_lead_forms, crm_campaign_metrics_daily,
--    crm_automation_rules, crm_automation_logs, crm_conversations, crm_messages, crm_audit_logs.
-- 4. The automation engine (runs inside the database when a lead arrives or changes stage; the "not contacted"
--    rule is run once a day by /api/crm/cron/automations).
-- 5. Audit log triggers (role changes, connections, automation rules, campaign status / budget).

-- ============================================================== 1. leads
alter table public.crm_leads
  add column if not exists location              text,
  add column if not exists platform_account_id   text,
  add column if not exists platform_account_name text,
  add column if not exists campaign_id           text,
  add column if not exists ad_set_id             text,
  add column if not exists ad_set_name           text,
  add column if not exists ad_id                 text,
  add column if not exists ad_name               text,
  add column if not exists form_id               text,
  add column if not exists form_name             text,
  add column if not exists lead_received_at      timestamptz,
  add column if not exists consent               jsonb,
  add column if not exists utm                   jsonb,
  add column if not exists expected_value        numeric(14, 2),
  add column if not exists won_value             numeric(14, 2),
  add column if not exists won_at                timestamptz,
  add column if not exists lost_reason           text,
  add column if not exists duplicate_of          uuid references public.crm_leads (id) on delete set null;

alter table public.crm_leads drop constraint if exists crm_leads_source_check;
alter table public.crm_leads add constraint crm_leads_source_check check (source in (
  'facebook', 'instagram', 'linkedin', 'google_ads', 'youtube', 'website_form', 'csv_import', 'manual', 'referral',
  'email', 'phone', 'event', 'other'));

-- SocialHub stages: New, Assigned, Contacted, Interested, Qualified, Proposal Sent, Negotiation, Won (converted), Lost.
-- 'follow_up' stays valid for old rows / imports; existing follow_up leads move to Interested.
alter table public.crm_leads drop constraint if exists crm_leads_status_check;
alter table public.crm_leads add constraint crm_leads_status_check check (status in (
  'new', 'assigned', 'contacted', 'interested', 'follow_up', 'qualified', 'proposal', 'negotiation', 'converted', 'lost'));
update public.crm_leads set status = 'interested' where status = 'follow_up';

alter table public.crm_leads drop constraint if exists crm_leads_value_check;
alter table public.crm_leads add constraint crm_leads_value_check check (
  (expected_value is null or expected_value >= 0) and (won_value is null or won_value >= 0));
alter table public.crm_leads drop constraint if exists crm_leads_lost_reason_length;
alter table public.crm_leads add constraint crm_leads_lost_reason_length check (lost_reason is null or char_length(lost_reason) <= 500);
alter table public.crm_leads drop constraint if exists crm_leads_location_length;
alter table public.crm_leads add constraint crm_leads_location_length check (location is null or char_length(location) <= 200);

create index if not exists crm_leads_campaign_id_idx on public.crm_leads (company_id, campaign_id) where campaign_id is not null;
create index if not exists crm_leads_ad_id_idx on public.crm_leads (company_id, ad_id) where ad_id is not null;
create index if not exists crm_leads_source_created_idx on public.crm_leads (company_id, source, created_at desc);
-- duplicate suggestions: the same phone (digits only, last 10) or e-mail (lower case) in one company
create index if not exists crm_leads_phone_digits_idx on public.crm_leads (company_id, (right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10)));
create index if not exists crm_leads_email_lower_idx on public.crm_leads (company_id, lower(email)) where email is not null;

-- a lead marked Won keeps the date (and its value, when none was typed, the expected value)
create or replace function public.crm_lead_won_fields()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.status = 'converted' and (tg_op = 'INSERT' or old.status is distinct from 'converted') then
    new.won_at := coalesce(new.won_at, now());
    new.won_value := coalesce(new.won_value, new.expected_value);
  elsif new.status <> 'converted' and tg_op = 'UPDATE' and old.status = 'converted' then
    new.won_at := null;
  end if;
  if new.lead_received_at is null then new.lead_received_at := coalesce(new.created_at, now()); end if;
  return new;
end;
$$;
drop trigger if exists trg_crm_leads_won_fields on public.crm_leads;
create trigger trg_crm_leads_won_fields before insert or update on public.crm_leads for each row execute function public.crm_lead_won_fields();

-- ============================================================== 2. Google Ads as a provider
alter table public.crm_social_connections drop constraint if exists crm_social_connections_provider_check;
alter table public.crm_social_connections add constraint crm_social_connections_provider_check
  check (provider in ('facebook', 'instagram', 'linkedin', 'google_ads', 'website_form'));
alter table public.crm_webhook_events drop constraint if exists crm_webhook_events_provider_check;
alter table public.crm_webhook_events add constraint crm_webhook_events_provider_check
  check (provider in ('facebook', 'instagram', 'linkedin', 'google_ads', 'website_form'));
alter table public.crm_oauth_states drop constraint if exists crm_oauth_states_provider_check;
alter table public.crm_oauth_states add constraint crm_oauth_states_provider_check
  check (provider in ('facebook', 'instagram', 'linkedin', 'google_ads'));

-- ============================================================== 3. ads, inbox, automations, audit
-- Ad accounts / pages / customer accounts found on a connection (one connection can hold several).
create table if not exists public.crm_ad_accounts (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete cascade,
  connection_id  uuid references public.crm_social_connections (id) on delete set null,
  provider       text not null check (provider in ('facebook', 'instagram', 'linkedin', 'google_ads')),
  kind           text not null default 'ad_account' check (kind in ('ad_account', 'page', 'instagram_account', 'organization', 'customer')),
  external_id    text not null,
  name           text,
  currency       text,
  timezone       text,
  status         text,
  is_selected    boolean not null default false,
  raw            jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (company_id, provider, kind, external_id)
);

create table if not exists public.crm_campaigns (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id) on delete cascade,
  ad_account_id    uuid references public.crm_ad_accounts (id) on delete set null,
  provider         text not null check (provider in ('facebook', 'instagram', 'linkedin', 'google_ads')),
  external_id      text,                         -- null until the platform confirms the campaign
  name             text not null,
  objective        text,
  buying_type      text,
  status           text not null default 'draft',   -- draft until published; then the platform's own status
  effective_status text,
  daily_budget     numeric(14, 2),
  lifetime_budget  numeric(14, 2),
  currency         text,
  start_time       timestamptz,
  stop_time        timestamptz,
  draft            jsonb,                        -- the wizard's settings before publishing
  last_synced_at   timestamptz,
  last_error       text,
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create unique index if not exists crm_campaigns_external_key on public.crm_campaigns (company_id, provider, external_id) where external_id is not null;
create index if not exists crm_campaigns_company_idx on public.crm_campaigns (company_id, provider, updated_at desc);

create table if not exists public.crm_ad_sets (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies (id) on delete cascade,
  campaign_id     uuid not null references public.crm_campaigns (id) on delete cascade,
  provider        text not null,
  external_id     text,
  name            text not null,
  status          text,
  daily_budget    numeric(14, 2),
  lifetime_budget numeric(14, 2),
  targeting       jsonb,
  placements      jsonb,
  start_time      timestamptz,
  end_time        timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists crm_ad_sets_external_key on public.crm_ad_sets (company_id, provider, external_id) where external_id is not null;
create index if not exists crm_ad_sets_campaign_idx on public.crm_ad_sets (campaign_id);

create table if not exists public.crm_ads (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  ad_set_id    uuid references public.crm_ad_sets (id) on delete cascade,
  campaign_id  uuid references public.crm_campaigns (id) on delete cascade,
  provider     text not null,
  external_id  text,
  name         text not null,
  status       text,
  creative     jsonb,           -- text, headline, description, call to action, URL, media path
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create unique index if not exists crm_ads_external_key on public.crm_ads (company_id, provider, external_id) where external_id is not null;

create table if not exists public.crm_lead_forms (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references public.companies (id) on delete cascade,
  provider           text not null,
  page_or_account_id text,
  external_id        text not null,
  name               text,
  status             text,
  questions          jsonb,
  privacy_policy_url text,
  leads_count        integer,
  last_synced_at     timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (company_id, provider, external_id)
);

-- Daily numbers as the platform reports them (never typed in): spend, impressions, clicks, platform-counted leads.
create table if not exists public.crm_campaign_metrics_daily (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies (id) on delete cascade,
  campaign_id   uuid not null references public.crm_campaigns (id) on delete cascade,
  provider      text not null,
  day           date not null,
  spend         numeric(14, 2) not null default 0,
  currency      text,
  impressions   bigint not null default 0,
  clicks        bigint not null default 0,
  reach         bigint,
  platform_leads integer,
  synced_at     timestamptz not null default now(),
  unique (campaign_id, day)
);
create index if not exists crm_campaign_metrics_company_day_idx on public.crm_campaign_metrics_daily (company_id, day);

create table if not exists public.crm_automation_rules (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  name         text not null check (char_length(btrim(name)) between 1 and 150),
  trigger_type text not null check (trigger_type in ('lead_created', 'status_changed', 'lead_uncontacted', 'duplicate_lead')),
  conditions   jsonb not null default '{}'::jsonb,   -- { sources: [...], to_status: '...', hours: 24 }
  action_type  text not null check (action_type in ('assign_to', 'assign_round_robin', 'create_follow_up', 'notify_assignee', 'notify_managers', 'set_priority', 'add_tag', 'record_revenue')),
  action_config jsonb not null default '{}'::jsonb,  -- { user_id, user_ids, title, type, due_hours, priority, tag, message }
  is_active    boolean not null default true,
  sort_order   integer not null default 0,
  run_count    integer not null default 0,
  last_run_at  timestamptz,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists crm_automation_rules_company_idx on public.crm_automation_rules (company_id, trigger_type) where is_active;

create table if not exists public.crm_automation_logs (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  rule_id     uuid references public.crm_automation_rules (id) on delete set null,
  rule_name   text,
  lead_id     uuid references public.crm_leads (id) on delete set null,
  status      text not null check (status in ('success', 'skipped', 'failed')),
  message     text,
  created_at  timestamptz not null default now()
);
create index if not exists crm_automation_logs_company_idx on public.crm_automation_logs (company_id, created_at desc);

create table if not exists public.crm_conversations (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id) on delete cascade,
  provider         text not null check (provider in ('facebook', 'instagram', 'linkedin', 'google_ads', 'website_form')),
  external_id      text not null,
  account_external_id text,
  customer_name    text,
  customer_handle  text,
  lead_id          uuid references public.crm_leads (id) on delete set null,
  assigned_to      uuid references auth.users (id) on delete set null,
  last_message_at  timestamptz,
  last_message_preview text,
  unread_count     integer not null default 0,
  internal_notes   text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (company_id, provider, external_id)
);
create index if not exists crm_conversations_company_idx on public.crm_conversations (company_id, last_message_at desc nulls last);

create table if not exists public.crm_messages (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id) on delete cascade,
  conversation_id  uuid not null references public.crm_conversations (id) on delete cascade,
  external_id      text,
  direction        text not null check (direction in ('in', 'out')),
  body             text,
  attachments      jsonb,
  sent_by          uuid references auth.users (id) on delete set null,
  sent_at          timestamptz not null default now(),
  created_at       timestamptz not null default now()
);
create unique index if not exists crm_messages_external_key on public.crm_messages (conversation_id, external_id) where external_id is not null;
create index if not exists crm_messages_conversation_idx on public.crm_messages (conversation_id, sent_at);

create table if not exists public.crm_audit_logs (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  actor_id    uuid references auth.users (id) on delete set null,
  action      text not null,
  entity      text not null,
  entity_id   text,
  details     jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists crm_audit_logs_company_idx on public.crm_audit_logs (company_id, created_at desc);

-- updated_at
do $$
declare t text;
begin
  foreach t in array array['crm_ad_accounts', 'crm_campaigns', 'crm_ad_sets', 'crm_ads', 'crm_lead_forms',
                           'crm_automation_rules', 'crm_conversations']
  loop
    execute format('drop trigger if exists trg_%s_updated_at on public.%I', t, t);
    execute format('create trigger trg_%s_updated_at before update on public.%I for each row execute function public.crm_set_updated_at()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------- row security
do $$
declare t text;
begin
  foreach t in array array['crm_ad_accounts', 'crm_campaigns', 'crm_ad_sets', 'crm_ads', 'crm_lead_forms',
                           'crm_campaign_metrics_daily', 'crm_automation_rules', 'crm_automation_logs',
                           'crm_conversations', 'crm_messages', 'crm_audit_logs']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
  end loop;
end $$;

-- Ads data: everyone in the CRM may read it; only the server writes what the platforms report. Drafts are written
-- by owner / admin / manager (the wizard); publishing goes through the server.
create policy crm_ad_accounts_select on public.crm_ad_accounts for select to authenticated using (public.crm_is_member(company_id));
create policy crm_ad_sets_select on public.crm_ad_sets for select to authenticated using (public.crm_is_member(company_id));
create policy crm_ads_select on public.crm_ads for select to authenticated using (public.crm_is_member(company_id));
create policy crm_lead_forms_select on public.crm_lead_forms for select to authenticated using (public.crm_is_member(company_id));
create policy crm_campaign_metrics_daily_select on public.crm_campaign_metrics_daily for select to authenticated using (public.crm_is_member(company_id));
grant select on public.crm_ad_accounts, public.crm_ad_sets, public.crm_ads, public.crm_lead_forms, public.crm_campaign_metrics_daily to authenticated;

create policy crm_campaigns_select on public.crm_campaigns for select to authenticated using (public.crm_is_member(company_id));
drop policy if exists crm_campaigns_draft_insert on public.crm_campaigns;
create policy crm_campaigns_draft_insert on public.crm_campaigns for insert to authenticated
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'manager']) and status = 'draft' and external_id is null);
drop policy if exists crm_campaigns_draft_update on public.crm_campaigns;
create policy crm_campaigns_draft_update on public.crm_campaigns for update to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager']) and status = 'draft' and external_id is null)
  with check (status = 'draft' and external_id is null);
drop policy if exists crm_campaigns_draft_delete on public.crm_campaigns;
create policy crm_campaigns_draft_delete on public.crm_campaigns for delete to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager']) and status = 'draft' and external_id is null);
grant select, insert, update, delete on public.crm_campaigns to authenticated;

create policy crm_automation_rules_select on public.crm_automation_rules for select to authenticated using (public.crm_is_member(company_id));
drop policy if exists crm_automation_rules_write on public.crm_automation_rules;
create policy crm_automation_rules_write on public.crm_automation_rules for all to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager']))
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'manager']));
grant select, insert, update, delete on public.crm_automation_rules to authenticated;

create policy crm_automation_logs_select on public.crm_automation_logs for select to authenticated using (public.crm_is_member(company_id));
grant select on public.crm_automation_logs to authenticated;

create policy crm_conversations_select on public.crm_conversations for select to authenticated using (public.crm_is_member(company_id));
drop policy if exists crm_conversations_update on public.crm_conversations;
create policy crm_conversations_update on public.crm_conversations for update to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'salesperson']))
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'salesperson']));
grant select on public.crm_conversations to authenticated;
grant update (lead_id, assigned_to, internal_notes, unread_count) on public.crm_conversations to authenticated;

create policy crm_messages_select on public.crm_messages for select to authenticated using (public.crm_is_member(company_id));
grant select on public.crm_messages to authenticated;

create policy crm_audit_logs_select on public.crm_audit_logs for select to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin']));
grant select on public.crm_audit_logs to authenticated;

-- ============================================================== 4. automation engine
create or replace function public.crm_automation_log(p_rule public.crm_automation_rules, p_lead uuid, p_status text, p_message text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.crm_automation_logs (company_id, rule_id, rule_name, lead_id, status, message)
  values (p_rule.company_id, p_rule.id, p_rule.name, p_lead, p_status, left(p_message, 1000));
  update public.crm_automation_rules set run_count = run_count + 1, last_run_at = now() where id = p_rule.id;
end;
$$;

-- Runs one rule's action on one lead and writes the result to the log (a failure is logged, never raised).
create or replace function public.crm_automation_act(p_rule public.crm_automation_rules, p_lead public.crm_leads)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  cfg jsonb := coalesce(p_rule.action_config, '{}'::jsonb);
  v_user uuid;
  v_users uuid[];
  v_count integer;
  v_title text;
  v_msg text;
begin
  case p_rule.action_type
  when 'assign_to' then
    v_user := nullif(cfg ->> 'user_id', '')::uuid;
    if v_user is null then perform public.crm_automation_log(p_rule, p_lead.id, 'failed', 'No salesperson chosen'); return; end if;
    update public.crm_leads set assigned_to = v_user, status = case when status = 'new' then 'assigned' else status end where id = p_lead.id;
    perform public.crm_automation_log(p_rule, p_lead.id, 'success', 'Assigned');
  when 'assign_round_robin' then
    select array_agg(x::uuid) into v_users from jsonb_array_elements_text(coalesce(cfg -> 'user_ids', '[]'::jsonb)) x;
    if v_users is null or array_length(v_users, 1) is null then perform public.crm_automation_log(p_rule, p_lead.id, 'failed', 'No salespeople chosen'); return; end if;
    v_user := v_users[(p_rule.run_count % array_length(v_users, 1)) + 1];
    update public.crm_leads set assigned_to = v_user, status = case when status = 'new' then 'assigned' else status end where id = p_lead.id;
    perform public.crm_automation_log(p_rule, p_lead.id, 'success', 'Assigned in turn');
  when 'create_follow_up' then
    v_title := coalesce(nullif(cfg ->> 'title', ''), 'Follow up with ' || p_lead.full_name);
    insert into public.crm_follow_ups (company_id, lead_id, title, type, scheduled_at, assigned_to, created_by)
    values (p_lead.company_id, p_lead.id, v_title, coalesce(nullif(cfg ->> 'type', ''), 'call'),
            now() + make_interval(hours => coalesce((cfg ->> 'due_hours')::int, 24)),
            coalesce(p_lead.assigned_to, p_lead.created_by), p_lead.created_by);
    perform public.crm_automation_log(p_rule, p_lead.id, 'success', 'Follow-up created: ' || v_title);
  when 'notify_assignee' then
    if p_lead.assigned_to is null then perform public.crm_automation_log(p_rule, p_lead.id, 'skipped', 'Lead has no salesperson'); return; end if;
    v_msg := coalesce(nullif(cfg ->> 'message', ''), p_lead.full_name || ' needs your attention.');
    insert into public.crm_notifications (company_id, user_id, type, title, body, link, metadata)
    values (p_lead.company_id, p_lead.assigned_to, 'lead', p_rule.name, v_msg, '/leads/' || p_lead.id, jsonb_build_object('lead_id', p_lead.id, 'rule_id', p_rule.id));
    perform public.crm_automation_log(p_rule, p_lead.id, 'success', 'Salesperson notified');
  when 'notify_managers' then
    v_msg := coalesce(nullif(cfg ->> 'message', ''), p_lead.full_name || ': ' || p_rule.name);
    insert into public.crm_notifications (company_id, user_id, type, title, body, link, metadata)
    select p_lead.company_id, p.user_id, 'lead', p_rule.name, v_msg, '/leads/' || p_lead.id, jsonb_build_object('lead_id', p_lead.id, 'rule_id', p_rule.id)
    from (select distinct cu.auth_user_id as user_id from public.company_users cu
           where cu.company_id = p_lead.company_id and cu.status = 'Active' and cu.auth_user_id is not null
             and public.crm_role_for(p_lead.company_id, cu.auth_user_id) in ('owner', 'admin', 'manager')) p;
    get diagnostics v_count = row_count;
    perform public.crm_automation_log(p_rule, p_lead.id, case when v_count > 0 then 'success' else 'skipped' end, v_count || ' manager(s) notified');
  when 'set_priority' then
    update public.crm_leads set priority = coalesce(nullif(cfg ->> 'priority', ''), 'high') where id = p_lead.id;
    perform public.crm_automation_log(p_rule, p_lead.id, 'success', 'Priority set');
  when 'add_tag' then
    update public.crm_leads set tags = array(select distinct unnest(tags || array[coalesce(nullif(cfg ->> 'tag', ''), 'review')])) where id = p_lead.id;
    perform public.crm_automation_log(p_rule, p_lead.id, 'success', 'Tag added');
  when 'record_revenue' then
    if p_lead.won_value is null then
      perform public.crm_automation_log(p_rule, p_lead.id, 'skipped', 'No value on the lead: type the won value on the lead');
    else
      insert into public.crm_lead_activities (company_id, lead_id, actor_id, action, field, new_value, metadata)
      values (p_lead.company_id, p_lead.id, null, 'updated', 'won_value', p_lead.won_value::text, jsonb_build_object('lead_name', p_lead.full_name, 'rule', p_rule.name));
      perform public.crm_automation_log(p_rule, p_lead.id, 'success', 'Revenue recorded: ' || p_lead.won_value);
    end if;
  end case;
exception when others then
  perform public.crm_automation_log(p_rule, p_lead.id, 'failed', sqlerrm);
end;
$$;

-- Does a rule's condition match this lead?
create or replace function public.crm_automation_matches(p_rule public.crm_automation_rules, p_lead public.crm_leads)
returns boolean language sql stable set search_path = ''
as $$
  select (not (p_rule.conditions ? 'sources') or jsonb_array_length(p_rule.conditions -> 'sources') = 0
          or (p_rule.conditions -> 'sources') ? p_lead.source)
     and (not (p_rule.conditions ? 'to_status') or coalesce(p_rule.conditions ->> 'to_status', '') = ''
          or p_rule.conditions ->> 'to_status' = p_lead.status)
$$;

create or replace function public.crm_run_lead_automations()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  r public.crm_automation_rules;
  v_dup boolean := false;
begin
  -- actions update the lead themselves: those nested updates do not start rules again
  if pg_trigger_depth() > 1 then return null; end if;

  if tg_op = 'INSERT' then
    select exists (
      select 1 from public.crm_leads o
      where o.company_id = new.company_id and o.id <> new.id and o.deleted_at is null
        and ((new.email is not null and lower(o.email) = lower(new.email))
          or (length(regexp_replace(coalesce(new.phone, ''), '\D', '', 'g')) >= 8
              and right(regexp_replace(coalesce(o.phone, ''), '\D', '', 'g'), 10) = right(regexp_replace(new.phone, '\D', '', 'g'), 10)))
    ) into v_dup;

    for r in select * from public.crm_automation_rules
             where company_id = new.company_id and is_active
               and (trigger_type = 'lead_created' or (trigger_type = 'duplicate_lead' and v_dup))
             order by sort_order, created_at
    loop
      if public.crm_automation_matches(r, new) then
        perform public.crm_automation_act(r, (select l from public.crm_leads l where l.id = new.id));
      end if;
    end loop;
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    for r in select * from public.crm_automation_rules
             where company_id = new.company_id and is_active and trigger_type = 'status_changed'
             order by sort_order, created_at
    loop
      if public.crm_automation_matches(r, new) then
        perform public.crm_automation_act(r, (select l from public.crm_leads l where l.id = new.id));
      end if;
    end loop;
  end if;
  return null;
end;
$$;
drop trigger if exists trg_crm_leads_automations on public.crm_leads;
create trigger trg_crm_leads_automations after insert or update of status on public.crm_leads
  for each row execute function public.crm_run_lead_automations();

-- "Not contacted for N hours": leads still New / Assigned past the rule's hours, each lead acted on once per rule.
create or replace function public.crm_run_scheduled_automations()
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  r public.crm_automation_rules;
  l public.crm_leads;
  n integer := 0;
begin
  for r in select * from public.crm_automation_rules where is_active and trigger_type = 'lead_uncontacted' loop
    for l in select * from public.crm_leads x
             where x.company_id = r.company_id and x.deleted_at is null and x.archived_at is null
               and x.status in ('new', 'assigned')
               and x.created_at < now() - make_interval(hours => coalesce((r.conditions ->> 'hours')::int, 24))
               and not exists (select 1 from public.crm_automation_logs g where g.rule_id = r.id and g.lead_id = x.id)
             limit 500
    loop
      if public.crm_automation_matches(r, l) then
        perform public.crm_automation_act(r, l);
        n := n + 1;
      end if;
    end loop;
  end loop;
  return n;
end;
$$;
revoke all on function public.crm_run_scheduled_automations() from public, anon, authenticated;
revoke all on function public.crm_automation_act(public.crm_automation_rules, public.crm_leads) from public, anon, authenticated;
revoke all on function public.crm_automation_log(public.crm_automation_rules, uuid, text, text) from public, anon, authenticated;

-- ============================================================== 5. audit log
create or replace function public.crm_audit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_row jsonb := to_jsonb(coalesce(new, old));
  v_details jsonb;
begin
  v_details := case tg_table_name
    when 'crm_members' then jsonb_build_object('user_id', v_row ->> 'user_id', 'role', v_row ->> 'role', 'old_role', case when tg_op = 'UPDATE' then to_jsonb(old) ->> 'role' end)
    when 'crm_social_connections' then jsonb_build_object('provider', v_row ->> 'provider', 'status', v_row ->> 'status', 'account', v_row ->> 'external_account_name')
    when 'crm_automation_rules' then jsonb_build_object('name', v_row ->> 'name', 'active', v_row ->> 'is_active', 'trigger', v_row ->> 'trigger_type', 'action', v_row ->> 'action_type')
    when 'crm_campaigns' then jsonb_build_object('name', v_row ->> 'name', 'provider', v_row ->> 'provider', 'status', v_row ->> 'status',
                                                 'daily_budget', v_row ->> 'daily_budget', 'lifetime_budget', v_row ->> 'lifetime_budget')
    else v_row end;
  -- connections: only when the status changes; campaigns: only status / budget changes
  if tg_op = 'UPDATE' and tg_table_name = 'crm_social_connections' and (to_jsonb(old) ->> 'status') is not distinct from (to_jsonb(new) ->> 'status') then return null; end if;
  if tg_op = 'UPDATE' and tg_table_name = 'crm_campaigns'
     and (to_jsonb(old) ->> 'status') is not distinct from (to_jsonb(new) ->> 'status')
     and (to_jsonb(old) ->> 'daily_budget') is not distinct from (to_jsonb(new) ->> 'daily_budget')
     and (to_jsonb(old) ->> 'lifetime_budget') is not distinct from (to_jsonb(new) ->> 'lifetime_budget') then return null; end if;
  insert into public.crm_audit_logs (company_id, actor_id, action, entity, entity_id, details)
  values ((v_row ->> 'company_id')::uuid, auth.uid(), lower(tg_op), tg_table_name, v_row ->> 'id', v_details);
  return null;
end;
$$;
do $$
declare t text;
begin
  foreach t in array array['crm_members', 'crm_social_connections', 'crm_automation_rules', 'crm_campaigns'] loop
    execute format('drop trigger if exists trg_%s_audit on public.%I', t, t);
    execute format('create trigger trg_%s_audit after insert or update or delete on public.%I for each row execute function public.crm_audit()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------- ad media (Campaign Manager uploads)
-- Images / videos for ads are uploaded by owners and admins into crm-ad-media/<company id>/...; the server hands Meta
-- a short-lived signed link. Private bucket: nobody reads it publicly.
insert into storage.buckets (id, name, public, file_size_limit)
values ('crm-ad-media', 'crm-ad-media', false, 1073741824)
on conflict (id) do nothing;

drop policy if exists crm_ad_media_insert on storage.objects;
create policy crm_ad_media_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'crm-ad-media'
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and public.crm_role_for(((storage.foldername(name))[1])::uuid, auth.uid()) in ('owner', 'admin'));
drop policy if exists crm_ad_media_select on storage.objects;
create policy crm_ad_media_select on storage.objects for select to authenticated
  using (bucket_id = 'crm-ad-media'
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and public.crm_role_for(((storage.foldername(name))[1])::uuid, auth.uid()) is not null);
drop policy if exists crm_ad_media_delete on storage.objects;
create policy crm_ad_media_delete on storage.objects for delete to authenticated
  using (bucket_id = 'crm-ad-media'
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and public.crm_role_for(((storage.foldername(name))[1])::uuid, auth.uid()) in ('owner', 'admin'));

-- Leads CRM automations, part 2 (additive: every existing rule, log row and trigger keeps working as before).
--
-- 1. A rule can do several things: action_type stays the first action, extra_actions holds the rest
--    ([{ "action_type": "...", "action_config": {...} }, ...]).
-- 2. New trigger "follow_up_overdue": a pending follow-up still not done N hours after it was due
--    (conditions.hours, default 1). Each follow-up is acted on once per rule.
-- 3. New actions "send_whatsapp" (an approved WhatsApp template, through the connected WhatsApp channel) and
--    "send_email" (through the company e-mail account set up in BI). The database cannot send messages, so these go
--    to crm_automation_outbox and the server sends them. One unique key per rule + lead (+ follow-up) + action means
--    the same message is never queued twice for the same lead, however often the rule fires.
-- 4. crm_run_scheduled_automations() takes an optional company id, so the server can run one company's scheduled
--    rules (and then send its outbox) more often than the once-a-day cron.
--
-- Run it once in the Supabase SQL editor. Safe to run again.

begin;

-- ---------------------------------------------------------------- 1. rules and logs
alter table public.crm_automation_rules add column if not exists extra_actions jsonb not null default '[]'::jsonb;

alter table public.crm_automation_rules drop constraint if exists crm_automation_rules_trigger_type_check;
alter table public.crm_automation_rules add constraint crm_automation_rules_trigger_type_check
  check (trigger_type in ('lead_created', 'status_changed', 'lead_uncontacted', 'duplicate_lead', 'follow_up_overdue'));

alter table public.crm_automation_rules drop constraint if exists crm_automation_rules_action_type_check;
alter table public.crm_automation_rules add constraint crm_automation_rules_action_type_check
  check (action_type in ('assign_to', 'assign_round_robin', 'create_follow_up', 'notify_assignee', 'notify_managers', 'set_priority',
                         'add_tag', 'record_revenue', 'send_whatsapp', 'send_email'));

alter table public.crm_automation_rules drop constraint if exists crm_automation_rules_extra_actions_check;
alter table public.crm_automation_rules add constraint crm_automation_rules_extra_actions_check
  check (jsonb_typeof(extra_actions) = 'array' and jsonb_array_length(extra_actions) <= 5);

alter table public.crm_automation_logs add column if not exists follow_up_id uuid references public.crm_follow_ups (id) on delete set null;
create index if not exists crm_automation_logs_rule_follow_up_idx on public.crm_automation_logs (rule_id, follow_up_id) where follow_up_id is not null;
create index if not exists crm_automation_logs_rule_lead_idx on public.crm_automation_logs (rule_id, lead_id);

-- ---------------------------------------------------------------- 2. outbox
create table if not exists public.crm_automation_outbox (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null references public.companies (id) on delete cascade,
  rule_id           uuid references public.crm_automation_rules (id) on delete set null,
  rule_name         text,
  lead_id           uuid references public.crm_leads (id) on delete set null,
  follow_up_id      uuid references public.crm_follow_ups (id) on delete set null,
  channel           text not null check (channel in ('whatsapp', 'email')),
  recipient         text not null,
  template_name     text,
  template_language text,
  subject           text,
  body              text,
  dedupe_key        text not null,
  status            text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'cancelled')),
  attempts          integer not null default 0,
  error             text,
  external_id       text,
  created_at        timestamptz not null default now(),
  sent_at           timestamptz,
  updated_at        timestamptz not null default now()
);
create unique index if not exists crm_automation_outbox_dedupe_key on public.crm_automation_outbox (company_id, dedupe_key);
create index if not exists crm_automation_outbox_queue_idx on public.crm_automation_outbox (status, created_at) where status in ('queued', 'sending');
create index if not exists crm_automation_outbox_company_idx on public.crm_automation_outbox (company_id, created_at desc);

alter table public.crm_automation_outbox enable row level security;
drop policy if exists crm_automation_outbox_select on public.crm_automation_outbox;
create policy crm_automation_outbox_select on public.crm_automation_outbox for select to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'marketing']));
grant select on public.crm_automation_outbox to authenticated;
-- only the server (service role) queues and sends; nobody writes to it from a browser

-- ---------------------------------------------------------------- 3. engine
-- A log row without touching run_count (the rule's run is counted once, after all its actions).
create or replace function public.crm_automation_log_v2(p_rule public.crm_automation_rules, p_lead uuid, p_follow_up uuid, p_status text, p_message text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.crm_automation_logs (company_id, rule_id, rule_name, lead_id, follow_up_id, status, message)
  values (p_rule.company_id, p_rule.id, p_rule.name, p_lead, p_follow_up, p_status, left(p_message, 1000));
end;
$$;

-- Fill {name}, {first_name}, {phone}, {email}, {company}, {status} in a message.
create or replace function public.crm_automation_fill(p_text text, p_lead public.crm_leads)
returns text language sql stable set search_path = ''
as $$
  select replace(replace(replace(replace(replace(replace(coalesce(p_text, ''),
    '{name}', coalesce(p_lead.full_name, '')),
    '{first_name}', coalesce(split_part(btrim(p_lead.full_name), ' ', 1), '')),
    '{phone}', coalesce(p_lead.phone, '')),
    '{email}', coalesce(p_lead.email, '')),
    '{company}', coalesce(p_lead.organization, '')),
    '{status}', coalesce(p_lead.status, ''))
$$;

-- One action on one lead (and the follow-up that fired it, for "follow-up overdue"). Each action has its own error
-- handling, so one failing action is logged and the rule's other actions still run.
create or replace function public.crm_automation_do(
  p_rule public.crm_automation_rules, p_lead public.crm_leads, p_follow_up uuid, p_action text, p_cfg jsonb, p_index integer)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  cfg jsonb := coalesce(p_cfg, '{}'::jsonb);
  v_user uuid;
  v_users uuid[];
  v_count integer;
  v_title text;
  v_msg text;
  v_to text;
  v_key text := p_rule.id::text || ':' || p_lead.id::text || coalesce(':' || p_follow_up::text, '') || ':' || p_index::text;
  v_fu_user uuid;
begin
  case p_action
  when 'assign_to' then
    v_user := nullif(cfg ->> 'user_id', '')::uuid;
    if v_user is null then perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'failed', 'No salesperson chosen'); return; end if;
    update public.crm_leads set assigned_to = v_user, status = case when status = 'new' then 'assigned' else status end where id = p_lead.id;
    perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'success', 'Assigned');
  when 'assign_round_robin' then
    select array_agg(x::uuid) into v_users from jsonb_array_elements_text(coalesce(cfg -> 'user_ids', '[]'::jsonb)) x;
    if v_users is null or array_length(v_users, 1) is null then perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'failed', 'No salespeople chosen'); return; end if;
    v_user := v_users[(p_rule.run_count % array_length(v_users, 1)) + 1];
    update public.crm_leads set assigned_to = v_user, status = case when status = 'new' then 'assigned' else status end where id = p_lead.id;
    perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'success', 'Assigned in turn');
  when 'create_follow_up' then
    v_title := coalesce(nullif(public.crm_automation_fill(cfg ->> 'title', p_lead), ''), 'Follow up with ' || p_lead.full_name);
    insert into public.crm_follow_ups (company_id, lead_id, title, type, scheduled_at, assigned_to, created_by)
    values (p_lead.company_id, p_lead.id, v_title, coalesce(nullif(cfg ->> 'type', ''), 'call'),
            now() + make_interval(hours => coalesce((cfg ->> 'due_hours')::int, 24)),
            coalesce(p_lead.assigned_to, p_lead.created_by), p_lead.created_by);
    perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'success', 'Follow-up created: ' || v_title);
  when 'notify_assignee' then
    -- for an overdue follow-up: the person it is assigned to; otherwise the lead's salesperson
    if p_follow_up is not null then select f.assigned_to into v_fu_user from public.crm_follow_ups f where f.id = p_follow_up; end if;
    v_user := coalesce(v_fu_user, p_lead.assigned_to);
    if v_user is null then perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'skipped', 'Lead has no salesperson'); return; end if;
    v_msg := coalesce(nullif(public.crm_automation_fill(cfg ->> 'message', p_lead), ''), p_lead.full_name || ' needs your attention.');
    insert into public.crm_notifications (company_id, user_id, type, title, body, link, metadata)
    values (p_lead.company_id, v_user, 'lead', p_rule.name, v_msg, '/leads/' || p_lead.id,
            jsonb_build_object('lead_id', p_lead.id, 'rule_id', p_rule.id, 'follow_up_id', p_follow_up));
    perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'success', 'Salesperson notified');
  when 'notify_managers' then
    v_msg := coalesce(nullif(public.crm_automation_fill(cfg ->> 'message', p_lead), ''), p_lead.full_name || ': ' || p_rule.name);
    insert into public.crm_notifications (company_id, user_id, type, title, body, link, metadata)
    select p_lead.company_id, p.user_id, 'lead', p_rule.name, v_msg, '/leads/' || p_lead.id,
           jsonb_build_object('lead_id', p_lead.id, 'rule_id', p_rule.id, 'follow_up_id', p_follow_up)
    from (select distinct cu.auth_user_id as user_id from public.company_users cu
           where cu.company_id = p_lead.company_id and cu.status = 'Active' and cu.auth_user_id is not null
             and public.crm_role_for(p_lead.company_id, cu.auth_user_id) in ('owner', 'admin', 'manager')) p;
    get diagnostics v_count = row_count;
    perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, case when v_count > 0 then 'success' else 'skipped' end, v_count || ' manager(s) notified');
  when 'set_priority' then
    update public.crm_leads set priority = coalesce(nullif(cfg ->> 'priority', ''), 'high') where id = p_lead.id;
    perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'success', 'Priority set');
  when 'add_tag' then
    update public.crm_leads set tags = array(select distinct unnest(tags || array[coalesce(nullif(cfg ->> 'tag', ''), 'review')])) where id = p_lead.id;
    perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'success', 'Tag added');
  when 'record_revenue' then
    if p_lead.won_value is null then
      perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'skipped', 'No value on the lead: type the won value on the lead');
    else
      insert into public.crm_lead_activities (company_id, lead_id, actor_id, action, field, new_value, metadata)
      values (p_lead.company_id, p_lead.id, null, 'updated', 'won_value', p_lead.won_value::text, jsonb_build_object('lead_name', p_lead.full_name, 'rule', p_rule.name));
      perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'success', 'Revenue recorded: ' || p_lead.won_value);
    end if;
  when 'send_whatsapp' then
    v_to := regexp_replace(coalesce(p_lead.phone, ''), '\D', '', 'g');
    if length(v_to) < 8 then perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'skipped', 'Lead has no phone number'); return; end if;
    if coalesce(cfg ->> 'template_name', '') = '' then perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'failed', 'No WhatsApp template chosen'); return; end if;
    insert into public.crm_automation_outbox (company_id, rule_id, rule_name, lead_id, follow_up_id, channel, recipient, template_name, template_language, dedupe_key)
    values (p_lead.company_id, p_rule.id, p_rule.name, p_lead.id, p_follow_up, 'whatsapp', v_to, cfg ->> 'template_name',
            coalesce(nullif(cfg ->> 'template_language', ''), 'en'), v_key)
    on conflict (company_id, dedupe_key) do nothing;
    get diagnostics v_count = row_count;
    perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, case when v_count > 0 then 'success' else 'skipped' end,
      case when v_count > 0 then 'WhatsApp template queued: ' || (cfg ->> 'template_name') else 'Already sent to this lead by this rule: not sent again' end);
  when 'send_email' then
    v_to := btrim(coalesce(p_lead.email, ''));
    if v_to !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'skipped', 'Lead has no e-mail address'); return; end if;
    if coalesce(cfg ->> 'subject', '') = '' or coalesce(cfg ->> 'body', '') = '' then perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'failed', 'The e-mail has no subject or text'); return; end if;
    insert into public.crm_automation_outbox (company_id, rule_id, rule_name, lead_id, follow_up_id, channel, recipient, subject, body, dedupe_key)
    values (p_lead.company_id, p_rule.id, p_rule.name, p_lead.id, p_follow_up, 'email', v_to,
            left(public.crm_automation_fill(cfg ->> 'subject', p_lead), 300), left(public.crm_automation_fill(cfg ->> 'body', p_lead), 20000), v_key)
    on conflict (company_id, dedupe_key) do nothing;
    get diagnostics v_count = row_count;
    perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, case when v_count > 0 then 'success' else 'skipped' end,
      case when v_count > 0 then 'E-mail queued to ' || v_to else 'Already sent to this lead by this rule: not sent again' end);
  else
    perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'failed', 'Unknown action ' || coalesce(p_action, ''));
  end case;
exception when others then
  perform public.crm_automation_log_v2(p_rule, p_lead.id, p_follow_up, 'failed', sqlerrm);
end;
$$;

-- All of a rule's actions on one lead, then the run is counted once.
create or replace function public.crm_automation_act(p_rule public.crm_automation_rules, p_lead public.crm_leads, p_follow_up uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  a jsonb;
  i integer := 0;
  v_lead public.crm_leads;
begin
  perform public.crm_automation_do(p_rule, p_lead, p_follow_up, p_rule.action_type, p_rule.action_config, 0);
  for a in select value from jsonb_array_elements(coalesce(p_rule.extra_actions, '[]'::jsonb)) loop
    i := i + 1;
    select l.* into v_lead from public.crm_leads l where l.id = p_lead.id;   -- the lead as the earlier actions left it
    if v_lead.id is null then exit; end if;
    perform public.crm_automation_do(p_rule, v_lead, p_follow_up, a ->> 'action_type', a -> 'action_config', i);
  end loop;
  update public.crm_automation_rules set run_count = run_count + 1, last_run_at = now() where id = p_rule.id;
end;
$$;

-- The old two-argument form (called by the lead trigger) now runs every action of the rule.
create or replace function public.crm_automation_act(p_rule public.crm_automation_rules, p_lead public.crm_leads)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform public.crm_automation_act(p_rule, p_lead, null::uuid);
end;
$$;

-- Scheduled rules: "not contacted for N hours" and "follow-up overdue by N hours". All companies (the daily cron), or
-- one company when p_company is given (the server, while people use the CRM).
drop function if exists public.crm_run_scheduled_automations();
create or replace function public.crm_run_scheduled_automations(p_company uuid default null)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  r public.crm_automation_rules;
  l public.crm_leads;
  f record;
  n integer := 0;
begin
  for r in select * from public.crm_automation_rules
           where is_active and trigger_type = 'lead_uncontacted' and (p_company is null or company_id = p_company) loop
    for l in select * from public.crm_leads x
             where x.company_id = r.company_id and x.deleted_at is null and x.archived_at is null
               and x.status in ('new', 'assigned')
               and x.created_at < now() - make_interval(hours => coalesce((r.conditions ->> 'hours')::int, 24))
               and not exists (select 1 from public.crm_automation_logs g where g.rule_id = r.id and g.lead_id = x.id)
             limit 500
    loop
      if public.crm_automation_matches(r, l) then
        perform public.crm_automation_act(r, l, null::uuid);
        n := n + 1;
      end if;
    end loop;
  end loop;

  for r in select * from public.crm_automation_rules
           where is_active and trigger_type = 'follow_up_overdue' and (p_company is null or company_id = p_company) loop
    for f in select fu.id as follow_up_id, fu.lead_id from public.crm_follow_ups fu
             join public.crm_leads x on x.id = fu.lead_id and x.company_id = fu.company_id
             where fu.company_id = r.company_id and fu.status = 'pending'
               and fu.scheduled_at < now() - make_interval(hours => greatest(coalesce((r.conditions ->> 'hours')::int, 1), 0))
               and fu.scheduled_at > now() - interval '30 days'   -- old forgotten items do not all fire at once
               and x.deleted_at is null and x.archived_at is null
               and not exists (select 1 from public.crm_automation_logs g where g.rule_id = r.id and g.follow_up_id = fu.id)
             order by fu.scheduled_at
             limit 500
    loop
      select * into l from public.crm_leads where id = f.lead_id;
      if public.crm_automation_matches(r, l) then
        perform public.crm_automation_act(r, l, f.follow_up_id);
      else
        -- remember it was looked at, so it is not checked again every run
        perform public.crm_automation_log_v2(r, l.id, f.follow_up_id, 'skipped', 'Lead does not match the rule''s conditions');
      end if;
      n := n + 1;
    end loop;
  end loop;
  return n;
end;
$$;

revoke all on function public.crm_run_scheduled_automations(uuid) from public, anon, authenticated;
revoke all on function public.crm_automation_act(public.crm_automation_rules, public.crm_leads, uuid) from public, anon, authenticated;
revoke all on function public.crm_automation_act(public.crm_automation_rules, public.crm_leads) from public, anon, authenticated;
revoke all on function public.crm_automation_do(public.crm_automation_rules, public.crm_leads, uuid, text, jsonb, integer) from public, anon, authenticated;
revoke all on function public.crm_automation_log_v2(public.crm_automation_rules, uuid, uuid, text, text) from public, anon, authenticated;

commit;

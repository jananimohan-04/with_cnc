-- Leads CRM > Google Sheets: switch a connected sheet Off, and its leads show nowhere in BI; switch it On and they are back.
--
--  * crm_sheet_leads remembers which lead came from which connected sheet, and whether that sheet is off. The leads
--    themselves are not changed or deleted.
--  * The hiding is done by the database (row rules on crm_leads and on what belongs to a lead: follow-ups, notes, timeline,
--    quotations, customer pages, notifications), so every page, report, the BI chat and ChatGPT follow it.
--  * Automatic rules leave the leads of an off sheet alone.
--
-- Run once in the Supabase SQL editor. Safe to run again.
begin;

create table if not exists public.crm_sheet_leads (
  lead_id     uuid primary key references public.crm_leads (id) on delete cascade,
  company_id  uuid not null references public.companies (id) on delete cascade,
  link_id     text not null check (char_length(link_id) between 1 and 100),
  off         boolean not null default false,
  created_at  timestamptz not null default now()
);
create index if not exists crm_sheet_leads_link_idx on public.crm_sheet_leads (company_id, link_id);
create index if not exists crm_sheet_leads_off_idx on public.crm_sheet_leads (company_id) where off;
-- read and written only through the functions below (and by the server)
alter table public.crm_sheet_leads enable row level security;
revoke all on public.crm_sheet_leads from public, anon, authenticated;
grant select on public.crm_sheet_leads to service_role;

-- The leads of switched-off sheets, of the companies this person can see. The row rules read it once per question.
create or replace function public.crm_hidden_leads()
returns setof uuid language sql stable security definer set search_path = ''
as $$
  select s.lead_id from public.crm_sheet_leads s
   where s.off and s.company_id = any (public.erp_visible_company_ids())
$$;
revoke all on function public.crm_hidden_leads() from public, anon;
grant execute on function public.crm_hidden_leads() to authenticated;

-- ---------------------------------------------------------------- 1. hide the leads and what belongs to them
drop policy if exists crm_leads_sheet_off on public.crm_leads;
create policy crm_leads_sheet_off on public.crm_leads as restrictive for select to authenticated
  using (id not in (select public.crm_hidden_leads()));

do $$
declare t text;
begin
  foreach t in array array['crm_lead_notes', 'crm_lead_activities', 'crm_follow_ups', 'crm_quotes', 'crm_portal_links',
                           'crm_portal_requests', 'crm_automation_logs', 'crm_conversion_events'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', t || '_sheet_off', t);
    execute format('create policy %I on public.%I as restrictive for select to authenticated using (lead_id is null or lead_id not in (select public.crm_hidden_leads()))', t || '_sheet_off', t);
  end loop;
end $$;

drop policy if exists crm_notifications_sheet_off on public.crm_notifications;
create policy crm_notifications_sheet_off on public.crm_notifications as restrictive for select to authenticated
  using (coalesce(metadata ->> 'lead_id', '') not in (select h::text from public.crm_hidden_leads() h));

-- ---------------------------------------------------------------- 2. which leads came from a sheet (called by each sync)
create or replace function public.crm_tag_sheet_leads(p_company uuid, p_link text, p_leads uuid[])
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_sheets jsonb;
  v_off boolean;
  n integer;
begin
  if not public.crm_has_role(p_company, array['owner', 'admin', 'manager', 'salesperson']) then
    raise exception 'Your CRM role cannot import leads.' using errcode = '42501';
  end if;
  select value -> 'sheets' into v_sheets from public.crm_settings where company_id = p_company and key = 'google_sheets';
  select coalesce((s ->> 'off')::boolean, false) into v_off
    from jsonb_array_elements(coalesce(v_sheets, '[]'::jsonb)) s where s ->> 'id' = p_link;
  if v_off is null then return 0; end if;   -- not a connected sheet

  insert into public.crm_sheet_leads as x (lead_id, company_id, link_id, off)
  select l.id, l.company_id, p_link, v_off from public.crm_leads l
   where l.company_id = p_company and l.deleted_at is null and l.id = any (p_leads)
  on conflict (lead_id) do update set link_id = excluded.link_id, off = excluded.off
    -- a lead stays with the sheet it came from, unless that sheet was disconnected (and connected again)
    where not exists (select 1 from jsonb_array_elements(v_sheets) s where s ->> 'id' = x.link_id);
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.crm_tag_sheet_leads(uuid, text, uuid[]) from public, anon;
grant execute on function public.crm_tag_sheet_leads(uuid, text, uuid[]) to authenticated;

-- ---------------------------------------------------------------- 3. the switch (CRM owner / admin); answers how many leads
create or replace function public.crm_switch_sheet(p_company uuid, p_link text, p_off boolean)
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  n integer;
begin
  if p_off is null or not public.crm_has_role(p_company, array['owner', 'admin']) then
    raise exception 'Only a CRM admin can switch a sheet on or off.' using errcode = '42501';
  end if;
  perform 1 from public.crm_settings c, jsonb_array_elements(c.value -> 'sheets') s
    where c.company_id = p_company and c.key = 'google_sheets' and s ->> 'id' = p_link for update of c;
  if not found then raise exception 'That sheet is no longer connected.' using errcode = '22023'; end if;

  update public.crm_sheet_leads set off = p_off where company_id = p_company and link_id = p_link;
  select count(*) into n from public.crm_sheet_leads s join public.crm_leads l on l.id = s.lead_id
   where s.company_id = p_company and s.link_id = p_link and l.deleted_at is null;

  update public.crm_settings c
     set value = jsonb_set(c.value, '{sheets}', (
           select jsonb_agg(case when s.v ->> 'id' = p_link then s.v || jsonb_build_object('off', p_off, 'off_leads', case when p_off then n else 0 end) else s.v end order by s.i)
             from jsonb_array_elements(c.value -> 'sheets') with ordinality s (v, i))),
         updated_by = auth.uid()
   where c.company_id = p_company and c.key = 'google_sheets';

  -- a saved daily call report that speaks of these leads is made again when it is next opened
  if to_regclass('public.sim_call_reports') is not null and to_regclass('public.sim_calls') is not null then
    execute $q$
      delete from public.sim_call_reports r where r.company_id = $1 and r.report_date in (
        select (c.started_at at time zone 'Asia/Kolkata')::date
          from public.sim_calls c
          join (select distinct right(regexp_replace(l.phone, '\D', '', 'g'), 10) as k
                  from public.crm_sheet_leads s join public.crm_leads l on l.id = s.lead_id
                 where s.company_id = $1 and s.link_id = $2) p on p.k = c.number_key and length(p.k) >= 7
         where c.company_id = $1)
    $q$ using p_company, p_link;
  end if;
  return n;
end;
$$;
revoke all on function public.crm_switch_sheet(uuid, text, boolean) from public, anon;
grant execute on function public.crm_switch_sheet(uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------- 4. the timed rules skip them (otherwise as in 20261229000000)
do $do$
begin
  if to_regprocedure('public.crm_run_scheduled_automations(uuid)') is null then return; end if;
  execute $f$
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
               and x.id not in (select h.lead_id from public.crm_sheet_leads h where h.off)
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
               and x.id not in (select h.lead_id from public.crm_sheet_leads h where h.off)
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
$f$;
  revoke all on function public.crm_run_scheduled_automations(uuid) from public, anon, authenticated;
end $do$;

commit;

notify pgrst, 'reload schema';

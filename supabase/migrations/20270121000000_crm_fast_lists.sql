-- Leads CRM: thousands of leads open quickly ("canceling statement due to statement timeout" in Leads and Sales Pipeline).
--
--  * The row rules asked "who is this person, which company, which role" again for EVERY lead. Now they ask once per question.
--    Who sees what does not change: the rules say the same thing as before (20270107000000 and 20270120000000).
--  * A new lead is compared with all other leads only when an active "duplicate lead" automation needs the answer.
--
-- No data is changed. Run once in the Supabase SQL editor. Safe to run again.
begin;

-- the companies whose CRM this person may open / where they see every lead (everyone except a Sales Executive)
create or replace function public.crm_member_companies()
returns uuid[] language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(c), '{}') from unnest(public.erp_visible_company_ids()) c
   where public.crm_role_for(c, auth.uid()) is not null
$$;
revoke all on function public.crm_member_companies() from public, anon;
grant execute on function public.crm_member_companies() to authenticated;

create or replace function public.crm_all_leads_companies()
returns uuid[] language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(c), '{}') from unnest(public.erp_visible_company_ids()) c
   where public.crm_role_for(c, auth.uid()) <> 'salesperson'
$$;
revoke all on function public.crm_all_leads_companies() from public, anon;
grant execute on function public.crm_all_leads_companies() to authenticated;

-- "(select ...)" around a function makes the database work it out once and keep the answer for all rows
create or replace function public.crm_hidden_leads()
returns setof uuid language sql stable security definer set search_path = ''
as $$
  select s.lead_id from public.crm_sheet_leads s
   where s.off and s.company_id = any ((select public.erp_visible_company_ids())::uuid[])
$$;
revoke all on function public.crm_hidden_leads() from public, anon;
grant execute on function public.crm_hidden_leads() to authenticated;

drop policy if exists crm_leads_select on public.crm_leads;
create policy crm_leads_select on public.crm_leads for select to authenticated
  using (
    company_id = any ((select public.crm_member_companies())::uuid[])
    and (
      company_id = any ((select public.crm_all_leads_companies())::uuid[])
      or assigned_to is null
      or assigned_to = (select auth.uid())
      or created_by = (select auth.uid())
    )
  );

drop policy if exists crm_lead_notes_select on public.crm_lead_notes;
create policy crm_lead_notes_select on public.crm_lead_notes for select to authenticated
  using (company_id = any ((select public.crm_member_companies())::uuid[])
         and exists (select 1 from public.crm_leads l where l.id = crm_lead_notes.lead_id));

drop policy if exists crm_lead_activities_select on public.crm_lead_activities;
create policy crm_lead_activities_select on public.crm_lead_activities for select to authenticated
  using (company_id = any ((select public.crm_member_companies())::uuid[])
         and exists (select 1 from public.crm_leads l where l.id = crm_lead_activities.lead_id));

drop policy if exists crm_follow_ups_select on public.crm_follow_ups;
create policy crm_follow_ups_select on public.crm_follow_ups for select to authenticated
  using (company_id = any ((select public.crm_member_companies())::uuid[])
         and (assigned_to = (select auth.uid()) or created_by = (select auth.uid())
              or exists (select 1 from public.crm_leads l where l.id = crm_follow_ups.lead_id)));

-- ---------------------------------------------------------------- automatic rules on a new lead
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
    if exists (select 1 from public.crm_automation_rules
                where company_id = new.company_id and is_active and trigger_type = 'duplicate_lead') then
      select exists (
        select 1 from public.crm_leads o
        where o.company_id = new.company_id and o.id <> new.id and o.deleted_at is null
          and ((new.email is not null and lower(o.email) = lower(new.email))
            or (length(regexp_replace(coalesce(new.phone, ''), '\D', '', 'g')) >= 8
                and right(regexp_replace(coalesce(o.phone, ''), '\D', '', 'g'), 10) = right(regexp_replace(new.phone, '\D', '', 'g'), 10)))
      ) into v_dup;
    end if;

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

commit;
analyze public.crm_leads;

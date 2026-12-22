-- Leads CRM: a tele-caller owns the leads they call.
--
--  * A Sales Executive (CRM role 'salesperson', the tele-callers) sees every lead nobody owns yet, plus the leads
--    assigned to them or that they created. A lead someone else owns is hidden from them: the list, the board,
--    the lead page, its notes, timeline and follow-ups.
--  * Owner, admin, manager, marketing and viewer keep seeing every lead of the company, as before.
--  * crm_claim_lead(lead): when a tele-caller calls a lead nobody owns, it becomes theirs. Only an unowned lead
--    can be claimed, so two people calling at once cannot take it from each other (the first one wins).
--
-- Run once in the Supabase SQL editor. Safe to run again.

-- ---------------------------------------------------------------- 1. who sees a lead
drop policy if exists crm_leads_select on public.crm_leads;
create policy crm_leads_select on public.crm_leads for select to authenticated
  using (
    public.crm_is_member(company_id)
    and (
      coalesce(public.crm_role(company_id), '') <> 'salesperson'
      or assigned_to is null
      or assigned_to = auth.uid()
      or created_by = auth.uid()
    )
  );

-- notes and the timeline of a lead follow the lead (the sub-query is itself limited by the policy above)
drop policy if exists crm_lead_notes_select on public.crm_lead_notes;
create policy crm_lead_notes_select on public.crm_lead_notes for select to authenticated
  using (public.crm_is_member(company_id)
         and exists (select 1 from public.crm_leads l where l.id = crm_lead_notes.lead_id));

drop policy if exists crm_lead_activities_select on public.crm_lead_activities;
create policy crm_lead_activities_select on public.crm_lead_activities for select to authenticated
  using (public.crm_is_member(company_id)
         and exists (select 1 from public.crm_leads l where l.id = crm_lead_activities.lead_id));

-- a follow-up stays visible to the person it is assigned to or who made it
drop policy if exists crm_follow_ups_select on public.crm_follow_ups;
create policy crm_follow_ups_select on public.crm_follow_ups for select to authenticated
  using (public.crm_is_member(company_id)
         and (assigned_to = auth.uid() or created_by = auth.uid()
              or exists (select 1 from public.crm_leads l where l.id = crm_follow_ups.lead_id)));

-- ---------------------------------------------------------------- 2. claim a lead by calling it
create or replace function public.crm_claim_lead(p_lead uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_company uuid;
  v_owner uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in.' using errcode = '42501'; end if;
  select company_id, assigned_to into v_company, v_owner from public.crm_leads where id = p_lead and deleted_at is null;
  if v_company is null then return jsonb_build_object('claimed', false, 'reason', 'not_found'); end if;
  if not public.crm_has_role(v_company, array['owner', 'admin', 'manager', 'salesperson']) then
    raise exception 'Your CRM role cannot take leads.' using errcode = '42501';
  end if;
  if v_owner is not null then
    return jsonb_build_object('claimed', v_owner = auth.uid(), 'assigned_to', v_owner);
  end if;
  update public.crm_leads set assigned_to = auth.uid()
   where id = p_lead and assigned_to is null
  returning assigned_to into v_owner;
  if v_owner is null then  -- someone else took it a moment earlier
    select assigned_to into v_owner from public.crm_leads where id = p_lead;
    return jsonb_build_object('claimed', v_owner = auth.uid(), 'assigned_to', v_owner);
  end if;
  return jsonb_build_object('claimed', true, 'assigned_to', v_owner);
end;
$$;
revoke all on function public.crm_claim_lead(uuid) from public, anon;
grant execute on function public.crm_claim_lead(uuid) to authenticated;

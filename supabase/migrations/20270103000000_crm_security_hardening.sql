-- Leads CRM security hardening (Phase 9). Run after every other CRM file (last: 20270102000000_crm_conversion_tracking.sql).
-- Safe to run more than once. Changes only who may write what; no data is changed or removed.
--
--   1. A campaign draft can no longer be moved into another company.
--   2. No CRM row can be moved to another company (company_id is fixed once saved).
--   3. Portal requests and inbox conversations: only the columns the CRM writes can be changed (the earlier column
--      grants had no effect because the table-wide UPDATE right was never taken away).
--   4. Portal links: only "revoke" can be changed from the browser (no re-pointing, re-opening or new token).
--   5. crm_role_for(): a signed-in person can only ask about companies they belong to.
--   6. Notifications from the browser may only link inside BI; new leads cannot claim another person as creator.
--   7. Notes: a person whose role was lowered to viewer can no longer edit or delete notes.

-- ---------------------------------------------------------------- 1. campaign drafts stay in their company
drop policy if exists crm_campaigns_draft_update on public.crm_campaigns;
create policy crm_campaigns_draft_update on public.crm_campaigns for update to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']) and status = 'draft' and external_id is null)
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']) and status = 'draft' and external_id is null);

-- ---------------------------------------------------------------- 2. company_id is fixed once saved
create or replace function public.crm_pin_company()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.company_id is distinct from old.company_id then
    raise exception 'A CRM record cannot be moved to another company.' using errcode = '42501';
  end if;
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'crm_leads', 'crm_follow_ups', 'crm_lead_notes', 'crm_lead_activities', 'crm_csv_imports', 'crm_notifications',
    'crm_portal_links', 'crm_portal_requests', 'crm_conversations', 'crm_campaigns', 'crm_automation_rules',
    'crm_web_forms', 'crm_settings', 'crm_conversion_settings'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists trg_crm_pin_company on public.%I', t);
      execute format('create trigger trg_crm_pin_company before update of company_id on public.%I for each row execute function public.crm_pin_company()', t);
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- 3. only the columns the CRM writes
revoke update on public.crm_portal_requests from authenticated;
grant update (status, handled_by, handled_at) on public.crm_portal_requests to authenticated;

revoke update on public.crm_conversations from authenticated;
grant update (lead_id, assigned_to, internal_notes, unread_count) on public.crm_conversations to authenticated;

-- ---------------------------------------------------------------- 4. portal links: revoke only
revoke update on public.crm_portal_links from authenticated;
grant update (revoked_at) on public.crm_portal_links to authenticated;

-- ---------------------------------------------------------------- 5. crm_role_for: only about your own companies
create or replace function public.crm_role_for(p_company_id uuid, p_user uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  cu public.company_users;
  m public.crm_members;
begin
  if p_company_id is null or p_user is null then return null; end if;
  -- a signed-in person may ask about colleagues only in a company they belong to (the server and the database's own
  -- jobs have no auth.uid() and are not limited)
  if auth.uid() is not null and p_user is distinct from auth.uid()
     and public.crm_role_for(p_company_id, auth.uid()) is null then
    return null;
  end if;
  select * into cu from public.company_users
   where auth_user_id = p_user and status = 'Active' and (company_id = p_company_id or role = 'SUPER_ADMIN')
   order by (role = 'SUPER_ADMIN') limit 1;
  if cu.id is null then return null; end if;
  if cu.role in ('SUPER_ADMIN', 'COMPANY_ADMIN') then return 'owner'; end if;
  select * into m from public.crm_members where company_id = p_company_id and user_id = p_user;
  if m.id is not null then return case when m.status = 'active' then m.role else null end; end if;
  if exists (select 1 from public.user_module_permissions p where p.user_id = cu.id and p.module_key = 'leads-crm' and p.can_view) then
    return 'salesperson';
  end if;
  return null;
end;
$$;
revoke all on function public.crm_role_for(uuid, uuid) from public, anon;
grant execute on function public.crm_role_for(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- 6. notifications and new leads
drop policy if exists crm_notifications_insert on public.crm_notifications;
create policy crm_notifications_insert on public.crm_notifications for insert to authenticated
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'salesperson'])
              and public.crm_role_for(company_id, user_id) is not null
              and (link is null or link ~ '^/[^/\\]'));

drop policy if exists crm_leads_insert on public.crm_leads;
create policy crm_leads_insert on public.crm_leads for insert to authenticated
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'salesperson'])
              and (created_by is null or created_by = auth.uid())
              and (assigned_to is null or public.crm_role_for(company_id, assigned_to) is not null));

-- ---------------------------------------------------------------- 7. notes: only people who may still write
drop policy if exists crm_lead_notes_update on public.crm_lead_notes;
create policy crm_lead_notes_update on public.crm_lead_notes for update to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager'])
         or (public.crm_has_role(company_id, array['salesperson']) and author_id = auth.uid()))
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'salesperson']));
drop policy if exists crm_lead_notes_delete on public.crm_lead_notes;
create policy crm_lead_notes_delete on public.crm_lead_notes for delete to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager'])
         or (public.crm_has_role(company_id, array['salesperson']) and author_id = auth.uid()));

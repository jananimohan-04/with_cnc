-- Leads CRM: separate Marketing Manager and Sales Manager roles.
--   manager   = Sales Manager      every lead, the pipeline, follow-ups, notes, automations, the inbox;
--                                  sees campaigns and platform connections but does not change them.
--   marketing = Marketing Manager  campaigns (drafts, sync), platform connections, automations, the inbox, analytics;
--                                  reads leads but does not edit them.
-- Publishing, pausing and budgets stay with owners and admins (checked by the server).
-- Run after 20261216000000_crm_socialhub.sql. Safe to run again.

-- ---------------------------------------------------------------- the role itself
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.crm_members'::regclass and contype = 'c'
            and pg_get_constraintdef(oid) ilike '%role%' loop
    execute format('alter table public.crm_members drop constraint %I', c);
  end loop;
end $$;
alter table public.crm_members add constraint crm_members_role_check
  check (role in ('admin', 'manager', 'marketing', 'salesperson', 'viewer'));

create or replace function public.crm_set_role(p_company_id uuid, p_user uuid, p_role text)
returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me text := public.crm_role(p_company_id);
  target text := public.crm_role_for(p_company_id, p_user);
  cu public.company_users;
begin
  if me is null or me not in ('owner', 'admin') then raise exception 'Only an owner or admin can change roles.' using errcode = '42501'; end if;
  if p_role not in ('admin', 'manager', 'marketing', 'salesperson', 'viewer', 'none') then raise exception 'Unknown role.' using errcode = '22023'; end if;
  select * into cu from public.company_users where auth_user_id = p_user and status = 'Active' and (company_id = p_company_id or role = 'SUPER_ADMIN') limit 1;
  if cu.id is null then raise exception 'This person is not in the company (add them in BI first).' using errcode = 'P0002'; end if;
  if cu.role in ('SUPER_ADMIN', 'COMPANY_ADMIN') then raise exception 'BI admins are always owners of the CRM.' using errcode = '42501'; end if;
  if (p_role = 'admin' or target = 'admin') and me <> 'owner' then raise exception 'Only an owner can grant or change the admin role.' using errcode = '42501'; end if;
  if p_user = auth.uid() then raise exception 'You cannot change your own role.' using errcode = '42501'; end if;
  insert into public.crm_members (company_id, user_id, role, status, updated_by)
  values (p_company_id, p_user, case when p_role = 'none' then 'viewer' else p_role end,
          case when p_role = 'none' then 'suspended' else 'active' end, auth.uid())
  on conflict (company_id, user_id) do update
     set role = excluded.role, status = excluded.status, updated_by = excluded.updated_by, updated_at = now();
  return public.crm_role_for(p_company_id, p_user);
end;
$$;

-- ---------------------------------------------------------------- platform connections: marketing changes, sales reads
drop policy if exists crm_social_connections_select on public.crm_social_connections;
create policy crm_social_connections_select on public.crm_social_connections for select to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'marketing']));
drop policy if exists crm_social_connections_update on public.crm_social_connections;
create policy crm_social_connections_update on public.crm_social_connections for update to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']))
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']));
drop policy if exists crm_integration_logs_select on public.crm_integration_logs;
create policy crm_integration_logs_select on public.crm_integration_logs for select to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'marketing']));
drop policy if exists crm_oauth_states_select on public.crm_oauth_states;
create policy crm_oauth_states_select on public.crm_oauth_states for select to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']));
drop policy if exists crm_oauth_states_insert on public.crm_oauth_states;
create policy crm_oauth_states_insert on public.crm_oauth_states for insert to authenticated
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']));
drop policy if exists crm_oauth_states_update on public.crm_oauth_states;
create policy crm_oauth_states_update on public.crm_oauth_states for update to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']))
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']));

-- ---------------------------------------------------------------- SocialHub tables
drop policy if exists crm_campaigns_draft_insert on public.crm_campaigns;
create policy crm_campaigns_draft_insert on public.crm_campaigns for insert to authenticated
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']) and status = 'draft' and external_id is null);
drop policy if exists crm_campaigns_draft_update on public.crm_campaigns;
create policy crm_campaigns_draft_update on public.crm_campaigns for update to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']) and status = 'draft' and external_id is null)
  with check (status = 'draft' and external_id is null);
drop policy if exists crm_campaigns_draft_delete on public.crm_campaigns;
create policy crm_campaigns_draft_delete on public.crm_campaigns for delete to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'marketing']) and status = 'draft' and external_id is null);

drop policy if exists crm_automation_rules_write on public.crm_automation_rules;
create policy crm_automation_rules_write on public.crm_automation_rules for all to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'marketing']))
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'marketing']));

drop policy if exists crm_conversations_update on public.crm_conversations;
create policy crm_conversations_update on public.crm_conversations for update to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'marketing', 'salesperson']))
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'marketing', 'salesperson']));

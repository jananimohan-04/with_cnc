-- =====================================================================================
-- The company's menus (its "plan") are the Super Admin's choice.
--
-- Company Management saves the menus a company does NOT get in companies.disabled_modules
-- (erp_set_company_disabled_modules, Super Admin only). Until now a Company Admin could press
-- "Full off - click to turn on" in Access Management and switch such a menu back on for their
-- company. From now on:
--   * erp_get_company_plan_off(company): the menus the Super Admin did not give that company;
--   * erp_set_module_off: a Company Admin cannot switch on a menu that is not in their company's plan
--     (their own "Full off for everyone" still works inside the plan); a Super Admin switching a menu
--     on for a company gives it to that company only (it no longer clears other companies' choices);
--   * erp_save_permissions: menus outside the company's plan are not stored for its users.
--
-- Run once in the Supabase SQL editor. Safe to run again.
-- =====================================================================================
begin;

alter table public.companies add column if not exists disabled_modules text[] not null default '{}';

-- ------------------------------------------------------------------ 1. the plan of a company
create or replace function public.erp_get_company_plan_off(p_company_id uuid default null)
returns text[]
language plpgsql stable security definer set search_path = ''
as $$
declare
  me public.company_users := public.erp_current_user();
  v_company uuid := coalesce(p_company_id, me.company_id);
begin
  if me.id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if v_company is null then return '{}'; end if;
  if me.role <> 'SUPER_ADMIN' and v_company is distinct from me.company_id then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  return coalesce((select c.disabled_modules from public.companies c where c.id = v_company), '{}');
end;
$$;

-- ------------------------------------------------------------------ 2. Full off / on
create or replace function public.erp_set_module_off(p_module text, p_off boolean, p_company_id uuid default null)
returns text[]
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me public.company_users := public.erp_current_user();
  v_company uuid;
begin
  if me.id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if me.role not in ('SUPER_ADMIN', 'COMPANY_ADMIN') then
    raise exception 'Only an administrator can switch a module fully off' using errcode = '42501';
  end if;
  if p_module is null or btrim(p_module) = '' then raise exception 'Choose a module'; end if;
  if p_module in ('dashboard', 'admin-access', 'settings') then
    raise exception 'This module cannot be switched off: it is how the other modules are switched back on' using errcode = '42501';
  end if;
  if p_company_id is not null and me.role = 'SUPER_ADMIN' then
    v_company := p_company_id;
  elsif p_company_id is not null and p_company_id = me.company_id then
    v_company := p_company_id;
  elsif p_company_id is not null then
    raise exception 'Not authorized' using errcode = '42501';
  else
    v_company := public.erp_report_company();
  end if;
  if v_company is null then raise exception 'Choose a company first'; end if;

  if p_off then
    -- a Super Admin switches it off for ALL companies; a Company Admin only for their own
    insert into public.cnc_disabled_modules (company_id, module_key, disabled_by, is_global)
    values (v_company, p_module, me.full_name, me.role = 'SUPER_ADMIN')
    on conflict (company_id, module_key) do update set is_global = public.cnc_disabled_modules.is_global or excluded.is_global;
  elsif me.role = 'SUPER_ADMIN' then
    -- on again: the switch for every company, and this company's own; the menu is now part of this company's plan
    delete from public.cnc_disabled_modules where module_key = p_module and (is_global or company_id = v_company);
    update public.companies set disabled_modules = array_remove(disabled_modules, p_module) where id = v_company;
  else
    if exists (select 1 from public.cnc_disabled_modules where is_global and module_key = p_module) then
      raise exception 'A Super Admin switched this module off for all companies; only a Super Admin can switch it back on' using errcode = '42501';
    end if;
    if p_module = any (coalesce((select c.disabled_modules from public.companies c where c.id = v_company), '{}')) then
      raise exception 'This menu is not part of your company''s plan. Only a Super Admin can give it to your company (Company Management).' using errcode = '42501';
    end if;
    delete from public.cnc_disabled_modules where company_id = v_company and module_key = p_module;
  end if;
  return coalesce((select array_agg(d.module_key order by d.module_key) from public.cnc_disabled_modules d where d.company_id = v_company or d.is_global), '{}');
end;
$$;

-- ------------------------------------------------------------------ 3. user rights stay inside the plan
create or replace function public.erp_save_permissions(p_user_id uuid, p_permissions jsonb)
returns jsonb
language plpgsql security definer
set search_path = public
as $fn$
declare
  me            record;
  target        record;
  mod           text;
  flags         jsonb;
  reserved      text[] := array['admin-companies', 'admin-access', 'settings', 'audit-logs'];
  reserved_seen text[] := array[]::text[];
  plan_off      text[] := '{}';
begin
  me := public.erp_current_user();
  if me is null or me.id is null then raise exception 'Not authorized'; end if;
  if me.role not in ('SUPER_ADMIN', 'COMPANY_ADMIN') then
    raise exception 'Only administrators can manage permissions';
  end if;
  if p_user_id = me.id then
    raise exception 'You cannot edit your own permissions — ask another administrator';
  end if;
  select * into target from public.company_users where id = p_user_id;
  if target is null then raise exception 'User not found'; end if;
  if not public.erp_can_see_user(target.company_id, target.id) then
    raise exception 'Not authorized to manage this user';
  end if;
  if me.role = 'COMPANY_ADMIN' then
    if target.role = 'SUPER_ADMIN' then raise exception 'Only a Super Admin can manage Super Admin accounts'; end if;
    if target.company_id is distinct from me.company_id then
      raise exception 'Company Admins can only manage users of their own company';
    end if;
    for mod in select jsonb_object_keys(coalesce(p_permissions, '{}'::jsonb)) loop
      if mod = any (reserved) then reserved_seen := reserved_seen || mod; end if;
    end loop;
    if reserved_seen <> array[]::text[] then
      raise exception 'Company Admins cannot grant % — reserved for Super Admin', array_to_string(reserved_seen, ', ');
    end if;
  end if;

  -- the menus the Super Admin did not give this company are never stored for its users
  if target.company_id is not null then
    select coalesce(c.disabled_modules, '{}') into plan_off from public.companies c where c.id = target.company_id;
    plan_off := coalesce(plan_off, '{}');
  end if;

  delete from public.user_module_permissions where user_id = target.id;
  for mod, flags in select key, value from jsonb_each(coalesce(p_permissions, '{}'::jsonb)) loop
    continue when mod = any (plan_off);
    insert into public.user_module_permissions
      (user_id, module_key, can_view, can_create, can_edit, can_delete, can_approve, can_export)
    values (
      target.id, mod,
      coalesce((flags ->> 'view')::boolean, false),
      coalesce((flags ->> 'create')::boolean, false),
      coalesce((flags ->> 'edit')::boolean, false),
      coalesce((flags ->> 'delete')::boolean, false),
      coalesce((flags ->> 'approve')::boolean, false),
      coalesce((flags ->> 'export')::boolean, false)
    );
  end loop;
  return jsonb_build_object('ok', true, 'user_id', target.id);
end;
$fn$;

revoke all on function public.erp_get_company_plan_off(uuid) from public, anon;
grant execute on function public.erp_get_company_plan_off(uuid) to authenticated;
revoke all on function public.erp_set_module_off(text, boolean, uuid) from public, anon;
grant execute on function public.erp_set_module_off(text, boolean, uuid) to authenticated;
revoke all on function public.erp_save_permissions(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.erp_save_permissions(uuid, jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';

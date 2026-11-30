-- =====================================================================================
-- Demo access: let chosen companies / people open a demo company for reference.
--
--   * Company Management: a company can be marked "Demo company" (e.g. the company "Demo").
--   * Company Management: "Demo access" gives every person of a company one demo company to open.
--   * User Management: per person, follow the company setting, choose a demo, or no demo access; "Menus in the
--     demo" = the same menus as their own account (default) or a list the Super Admin picks; "Can make changes"
--     (default off: View only).
--   * The person presses "Open demo" in the top bar and sees the demo company's data with their menus only;
--     "Back to my company" returns. Administration pages are never open in a demo.
--   * The block is in the database (erp_visible_company_ids / erp_has_perm / triggers / view-only policies).
--
-- Run AFTER 20261205000000_support_team.sql (it builds on those functions).
-- Idempotent: safe to run more than once. One transaction.
-- =====================================================================================

begin;

-- ------------------------------------------------------------------ columns
alter table public.companies add column if not exists is_demo boolean not null default false;
alter table public.companies add column if not exists demo_company_id uuid references public.companies (id) on delete set null;

alter table public.company_users add column if not exists demo_company_id uuid references public.companies (id) on delete set null;
alter table public.company_users add column if not exists demo_blocked boolean not null default false;
alter table public.company_users add column if not exists demo_read_only boolean not null default true;
alter table public.company_users add column if not exists demo_modules text[];          -- null = same menus as their account
alter table public.company_users add column if not exists in_demo boolean not null default false;

-- ------------------------------------------------------------------ helpers
-- The demo company the caller may open (null = none). Only for Company Admins and Users; never their own company.
create or replace function public.erp_demo_company_id()
returns uuid
language sql stable security definer set search_path = ''
as $$
  select d.id
  from public.erp_current_user() u
  join public.companies own on own.id = u.company_id
  join public.companies d on d.id = case when u.demo_blocked then null else coalesce(u.demo_company_id, own.demo_company_id) end
  where u.role in ('COMPANY_ADMIN', 'USER') and d.is_demo and d.status = 'Active' and d.id <> u.company_id
$$;

-- The demo company the caller is looking at right now (null = their own company).
create or replace function public.erp_demo_active()
returns uuid
language sql stable security definer set search_path = ''
as $$ select case when (public.erp_current_user()).in_demo then public.erp_demo_company_id() end $$;

create or replace function public.erp_demo_read_only()
returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce(public.erp_demo_active() is not null and (public.erp_current_user()).demo_read_only, false) $$;

-- The "view only" policies on every company table call this: support View only, and now also a View only demo.
create or replace function public.erp_support_read_only()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select u.role = 'SUPPORT' and u.support_read_only from public.erp_current_user() u), false)
         or public.erp_demo_read_only()
$$;

-- Companies whose business data the caller may see. Empty for unknown/inactive accounts.
create or replace function public.erp_visible_company_ids()
returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select case
    when u.id is null then '{}'::uuid[]
    when u.role = 'SUPER_ADMIN' and u.active_company_id is not null then array[u.active_company_id]
    when u.role = 'SUPER_ADMIN' then (select coalesce(array_agg(c.id), '{}') from public.companies c)
    when u.role = 'SUPPORT' and u.active_company_id is not null
         and u.active_company_id = any (public.erp_support_company_ids()) then array[u.active_company_id]
    when u.role = 'SUPPORT' then public.erp_support_company_ids()
    when u.in_demo and public.erp_demo_company_id() is not null then array[public.erp_demo_company_id()]
    else array[u.company_id]
  end
  from public.erp_current_user() u
$$;

-- ------------------------------------------------------------------ permissions
create or replace function public.erp_has_perm(p_module text, p_action text)
returns boolean
language plpgsql stable security definer
set search_path = public
as $fn$
declare
  u public.company_users := public.erp_current_user();
  v_own boolean;
begin
  if u.id is null then return false; end if;
  if u.role = 'SUPER_ADMIN' then return true; end if;
  if u.role = 'SUPPORT' then
    return not (p_module = any (public.erp_support_blocked_modules()))
           and (not public.erp_support_read_only() or p_action in ('view', 'export'));
  end if;

  select bool_or(case p_action
           when 'view'    then p.can_view
           when 'create'  then p.can_create
           when 'edit'    then p.can_edit
           when 'delete'  then p.can_delete
           when 'approve' then p.can_approve
           when 'export'  then p.can_export
           else false end)
    into v_own
  from public.user_module_permissions p
  where p.user_id = u.id and p.module_key = p_module;
  v_own := coalesce(v_own, false) or u.role = 'COMPANY_ADMIN';

  if public.erp_demo_active() is not null then
    -- in a demo: never the administration pages; only the demo menus; View only unless "Can make changes"
    if p_module = any (public.erp_support_blocked_modules()) then return false; end if;
    if u.demo_read_only and p_action not in ('view', 'export') then return false; end if;
    if u.demo_modules is not null then
      return p_module = any (u.demo_modules) and (v_own or p_action in ('view', 'export'));
    end if;
    return v_own;
  end if;
  return v_own;
end;
$fn$;
revoke all on function public.erp_has_perm(text, text) from public, anon, authenticated;
grant execute on function public.erp_has_perm(text, text) to authenticated;

create or replace function public.erp_get_permissions()
returns jsonb
language plpgsql stable security definer
set search_path = public
as $fn$
declare
  me record;
  v_demo uuid := public.erp_demo_active();
begin
  me := public.erp_current_user();
  if me is null or me.id is null then
    raise exception 'Not authorized';
  end if;
  return jsonb_build_object(
    'role', me.role,
    'is_admin', (me.role in ('SUPER_ADMIN', 'COMPANY_ADMIN')),
    'support_read_only', (me.role = 'SUPPORT' and me.support_read_only),
    'support_blocked', case when me.role = 'SUPPORT' then to_jsonb(public.erp_support_blocked_modules()) else '[]'::jsonb end,
    'demo', case when v_demo is null then null else jsonb_build_object(
      'company_id', v_demo, 'read_only', me.demo_read_only,
      'modules', case when me.demo_modules is null then null else to_jsonb(me.demo_modules) end,
      'blocked', to_jsonb(public.erp_support_blocked_modules())) end,
    'permissions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'module_key', p.module_key, 'can_view', p.can_view, 'can_create', p.can_create,
        'can_edit', p.can_edit, 'can_delete', p.can_delete,
        'can_approve', p.can_approve, 'can_export', p.can_export))
      from public.user_module_permissions p where p.user_id = me.id
    ), '[]'::jsonb)
  );
end;
$fn$;
revoke all on function public.erp_get_permissions() from public, anon, authenticated;
grant execute on function public.erp_get_permissions() to authenticated;

-- Full-off modules: in a demo, the demo company's switches apply.
create or replace function public.erp_get_disabled_modules(p_company_id uuid default null)
returns text[]
language plpgsql stable security definer set search_path = ''
as $$
declare
  me public.company_users := public.erp_current_user();
  v_demo uuid := public.erp_demo_active();
  v_company uuid;
begin
  if me.id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_company_id is not null and (me.role = 'SUPER_ADMIN' or p_company_id = me.company_id or p_company_id = v_demo
                                   or (me.role = 'SUPPORT' and p_company_id = any (public.erp_support_company_ids()))) then
    v_company := p_company_id;
  elsif p_company_id is not null then
    raise exception 'Not authorized' using errcode = '42501';
  elsif me.role in ('SUPER_ADMIN', 'SUPPORT') then
    v_company := me.active_company_id;   -- may be null ("all companies"): then only the global switches apply
  else
    v_company := coalesce(v_demo, me.company_id);
  end if;
  return coalesce((select array_agg(d.module_key order by d.module_key) from public.cnc_disabled_modules d where d.company_id = v_company or d.is_global), '{}');
end;
$$;

-- ------------------------------------------------------------------ company_id trigger
create or replace function public.erp_enforce_company_id()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  u public.company_users;
  v_portal_company uuid;
  v_demo uuid;
begin
  u := public.erp_current_user();

  if u.id is not null and u.role = 'SUPER_ADMIN' then
    if tg_op = 'INSERT' then
      new.company_id := coalesce(new.company_id, u.active_company_id);
      if new.company_id is null then
        raise exception 'Select a company in the top bar before creating records.' using errcode = '23502';
      end if;
    end if;
  elsif u.id is not null and u.role = 'SUPPORT' then
    if u.support_read_only then
      raise exception 'Your support access is view only.' using errcode = '42501';
    end if;
    if tg_op = 'INSERT' then
      new.company_id := coalesce(new.company_id, u.active_company_id);
      if new.company_id is null then
        raise exception 'Select a company in the top bar before creating records.' using errcode = '23502';
      end if;
    elsif new.company_id is distinct from old.company_id then
      new.company_id := old.company_id;
    end if;
    if not (new.company_id = any (public.erp_support_company_ids())) then
      raise exception 'This company is not open to the support team.' using errcode = '42501';
    end if;
  elsif u.id is not null then
    v_demo := public.erp_demo_active();
    if v_demo is not null then
      -- looking at a demo company: writes go to the demo (and none at all when it is View only)
      if u.demo_read_only then
        raise exception 'The demo is view only.' using errcode = '42501';
      end if;
      if tg_op = 'INSERT' then new.company_id := v_demo; else new.company_id := old.company_id; end if;
    else
      -- Company Admin / User: always their own company, whatever the client sent.
      if tg_op = 'INSERT' then new.company_id := u.company_id; else new.company_id := old.company_id; end if;
    end if;
  elsif auth.uid() is not null then
    select pp.company_id into v_portal_company
    from public.portal_profiles pp where pp.auth_user_id = auth.uid()
    order by pp.created_at limit 1;
    if tg_op = 'INSERT' then new.company_id := v_portal_company; else new.company_id := old.company_id; end if;
  end if;

  if tg_op = 'UPDATE' and new.company_id is null then
    new.company_id := old.company_id;
  end if;
  return new;
end;
$$;

-- ------------------------------------------------------------------ companies: the demo company row is readable
drop policy if exists companies_read on public.companies;
create policy companies_read on public.companies for select to authenticated
  using (
    ((public.erp_is_super_admin() or id = (select (public.erp_current_user()).company_id))
      and (public.erp_has_perm('admin-companies', 'view') or id = (select (public.erp_current_user()).company_id)))
    or (public.erp_is_support() and id = any (public.erp_support_company_ids()))
    or id = (select public.erp_demo_company_id())
  );

-- ------------------------------------------------------------------ session
create or replace function public.erp_get_session()
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_name text;
  u public.company_users;
  c public.companies;
  d public.companies;
  v_demo uuid;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'signed_out');
  end if;

  select lower(au.email), coalesce(au.raw_user_meta_data ->> 'full_name', au.raw_user_meta_data ->> 'name', '')
    into v_email, v_name
  from auth.users au where au.id = v_uid;

  if public.erp_google_email() is null then
    return jsonb_build_object('status', 'not_google', 'email', v_email);
  end if;
  v_email := public.erp_google_email();

  select * into u from public.company_users where email = v_email;
  if u.id is null then
    return jsonb_build_object('status', 'not_registered', 'email', v_email);
  end if;
  if u.auth_user_id is not null and u.auth_user_id <> v_uid then
    return jsonb_build_object('status', 'account_conflict', 'email', v_email);
  end if;
  if u.status <> 'Active' then
    return jsonb_build_object('status', 'inactive', 'email', v_email);
  end if;
  if u.role not in ('SUPER_ADMIN', 'SUPPORT') then
    select * into c from public.companies where id = u.company_id;
    if c.id is null or c.status <> 'Active' then
      return jsonb_build_object('status', 'company_inactive', 'email', v_email);
    end if;
  end if;

  update public.company_users
  set auth_user_id = v_uid,
      last_login_at = now(),
      full_name = case when full_name = '' then v_name else full_name end
  where id = u.id
  returning * into u;

  if u.role = 'SUPER_ADMIN' then
    select * into c from public.companies where id = u.active_company_id;
  elsif u.role = 'SUPPORT' then
    select * into c from public.companies where id = u.active_company_id and not hidden_from_support;
  else
    v_demo := public.erp_demo_company_id();
    if v_demo is not null then
      select * into d from public.companies where id = v_demo;
      if u.in_demo then c := d; end if;
    end if;
  end if;

  return jsonb_build_object(
    'status', 'authorized',
    'email', v_email,
    'user', jsonb_build_object(
      'id', u.id, 'email', u.email, 'full_name', u.full_name, 'role', u.role, 'status', u.status,
      'company_id', u.company_id, 'active_company_id', case when u.role = 'SUPPORT' then c.id else u.active_company_id end,
      'support_read_only', (u.role = 'SUPPORT' and u.support_read_only)),
    'company', case when c.id is null then null else jsonb_build_object(
      'id', c.id, 'company_name', c.company_name, 'code', c.code, 'status', c.status) end,
    'demo', case when d.id is null then null else jsonb_build_object(
      'id', d.id, 'company_name', d.company_name, 'active', u.in_demo, 'read_only', u.demo_read_only) end,
    'companies', case
      when u.role = 'SUPER_ADMIN' then (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', x.id, 'company_name', x.company_name, 'code', x.code, 'status', x.status) order by x.company_name), '[]')
        from public.companies x)
      when u.role = 'SUPPORT' then (
        select coalesce(jsonb_agg(jsonb_build_object(
          'id', x.id, 'company_name', x.company_name, 'code', x.code, 'status', x.status) order by x.company_name), '[]')
        from public.companies x where not x.hidden_from_support)
      else '[]'::jsonb end);
end;
$$;

-- "Open demo" / "Back to my company"
create or replace function public.erp_set_demo_mode(p_on boolean)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare u public.company_users := public.erp_current_user();
begin
  if u.id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if coalesce(p_on, false) and public.erp_demo_company_id() is null then
    raise exception 'You have no demo access. Ask your administrator.' using errcode = '42501';
  end if;
  update public.company_users set in_demo = coalesce(p_on, false) where id = u.id;
end;
$$;

-- ------------------------------------------------------------------ Super Admin settings
create or replace function public.erp_set_company_demo(p_company_id uuid, p_is_demo boolean, p_demo_company_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if not public.erp_is_super_admin() then
    raise exception 'Only the Super Admin can change demo access' using errcode = '42501';
  end if;
  if p_demo_company_id is not null and (p_demo_company_id = p_company_id
       or not exists (select 1 from public.companies where id = p_demo_company_id and is_demo)) then
    raise exception 'Choose a company marked as Demo company';
  end if;
  update public.companies
     set is_demo = coalesce(p_is_demo, false),
         demo_company_id = case when coalesce(p_is_demo, false) then null else p_demo_company_id end,
         updated_at = now()
   where id = p_company_id;
  if not found then raise exception 'Company not found'; end if;
end;
$$;

create or replace function public.erp_set_user_demo(p_user_id uuid, p_demo_company_id uuid, p_blocked boolean, p_read_only boolean, p_modules text[])
returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if not public.erp_is_super_admin() then
    raise exception 'Only the Super Admin can change demo access' using errcode = '42501';
  end if;
  if p_demo_company_id is not null and not exists (select 1 from public.companies where id = p_demo_company_id and is_demo) then
    raise exception 'Choose a company marked as Demo company';
  end if;
  update public.company_users
     set demo_company_id = p_demo_company_id,
         demo_blocked = coalesce(p_blocked, false),
         demo_read_only = coalesce(p_read_only, true),
         demo_modules = case when p_modules is null then null
                             else (select coalesce(array_agg(distinct m), '{}') from unnest(p_modules) m
                                   where m is not null and btrim(m) <> '' and not (m = any (public.erp_support_blocked_modules()))) end,
         in_demo = case when coalesce(p_blocked, false) then false else in_demo end
   where id = p_user_id and role in ('COMPANY_ADMIN', 'USER');
  if not found then raise exception 'Demo access is only for Company Admins and Users'; end if;
end;
$$;

-- ------------------------------------------------------------------ privileges
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in ('erp_demo_company_id', 'erp_demo_active', 'erp_demo_read_only', 'erp_support_read_only',
                        'erp_visible_company_ids', 'erp_get_disabled_modules', 'erp_get_session', 'erp_set_demo_mode',
                        'erp_set_company_demo', 'erp_set_user_demo')
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;

notify pgrst, 'reload schema';

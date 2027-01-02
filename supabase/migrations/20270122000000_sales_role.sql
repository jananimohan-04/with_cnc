-- Employees & Users: a role called "Sales". It is the same as "User" (same access, same menu rights); only the name differs.
--
-- The person stays a USER everywhere in the database and carries a mark (is_sales), so no access rule has to know about it.
-- Run once in the Supabase SQL editor. Safe to run again.
begin;

alter table public.company_users add column if not exists is_sales boolean not null default false;

-- Who may set it: the same people who may edit the user (Super Admin; a Company Admin for the own company).
create or replace function public.erp_set_user_sales(p_user_id uuid, p_sales boolean)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me public.company_users := public.erp_current_user();
  tgt public.company_users;
begin
  if me.id is null or me.role not in ('SUPER_ADMIN', 'COMPANY_ADMIN') then
    raise exception 'Only administrators can manage users' using errcode = '42501';
  end if;
  select * into tgt from public.company_users where id = p_user_id;
  if tgt.id is null then raise exception 'User not found'; end if;
  if me.role = 'COMPANY_ADMIN' and tgt.company_id is distinct from me.company_id then
    raise exception 'You can only edit users of your own company' using errcode = '42501';
  end if;
  update public.company_users set is_sales = coalesce(p_sales, false) and role = 'USER' where id = p_user_id;
end;
$$;
revoke all on function public.erp_set_user_sales(uuid, boolean) from public, anon;
grant execute on function public.erp_set_user_sales(uuid, boolean) to authenticated;

commit;

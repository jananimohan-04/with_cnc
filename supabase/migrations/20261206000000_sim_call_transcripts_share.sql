-- =====================================================================================
-- SIM Calls: transcripts of call recordings, and sharing a call with teammates.
--
--   * sim_calls.transcript / transcript_summary: written by the BI server (/api/simcalls/transcribe) when someone
--     who can see the call presses "Make transcript". The browser can read them, never write them.
--   * sim_call_shares: "Share" on a call. The people it is shared with can open that call, its recording and its
--     transcript (the sim_calls rule below lets them, and the recording's storage rule follows the sim_calls rule).
--     Only people of the same company can be chosen. Writes go through sim_share_call / sim_unshare_call.
--
-- Run after 20261201000000_sim_recordings_direct.sql. Idempotent: safe to run more than once. One transaction.
-- =====================================================================================

begin;

-- ---------------------------------------------------------------- transcripts
alter table public.sim_calls add column if not exists transcript         text not null default '';
alter table public.sim_calls add column if not exists transcript_summary text not null default '';
alter table public.sim_calls add column if not exists transcript_at      timestamptz;
alter table public.sim_calls add column if not exists transcript_by      uuid references public.company_users (id) on delete set null;

-- ---------------------------------------------------------------- shares
create table if not exists public.sim_call_shares (
  id           uuid primary key default gen_random_uuid(),
  call_id      uuid not null references public.sim_calls (id) on delete cascade,
  shared_with  uuid not null references public.company_users (id) on delete cascade,
  shared_by    uuid references public.company_users (id) on delete set null,
  note         text not null default '',
  created_at   timestamptz not null default now(),
  unique (call_id, shared_with)
);
select public.erp_secure_table('sim_call_shares');
create index if not exists sim_call_shares_with on public.sim_call_shares (shared_with, created_at desc);
create index if not exists sim_call_shares_call on public.sim_call_shares (call_id);

-- the browser only reads shares that involve the caller (or all, for SIM Calls managers); the functions write
revoke insert, update, delete on public.sim_call_shares from authenticated;
drop policy if exists sim_call_shares_mine on public.sim_call_shares;
create policy sim_call_shares_mine on public.sim_call_shares as restrictive for all to authenticated
  using (public.sim_is_manager()
         or shared_with = (select (public.erp_current_user()).id)
         or shared_by = (select (public.erp_current_user()).id));

-- a call is visible to its owner, to SIM Calls managers, and to the people it was shared with
drop policy if exists sim_calls_own on public.sim_calls;
create policy sim_calls_own on public.sim_calls as restrictive for all to authenticated
  using (public.sim_is_manager()
         or user_id = (select (public.erp_current_user()).id)
         or exists (select 1 from public.sim_call_shares s
                     where s.call_id = sim_calls.id and s.shared_with = (select (public.erp_current_user()).id)));

-- the SIM line of a shared call (to show which company SIM it came from)
drop policy if exists sim_lines_own on public.sim_lines;
create policy sim_lines_own on public.sim_lines as restrictive for all to authenticated
  using (public.sim_is_manager()
         or user_id = (select (public.erp_current_user()).id)
         or exists (select 1 from public.sim_calls c join public.sim_call_shares s on s.call_id = c.id
                     where c.line_id = sim_lines.id and s.shared_with = (select (public.erp_current_user()).id)));

-- ---------------------------------------------------------------- who can be chosen
-- Active people of the caller's company (the company of the call when it is given), with whether they can open
-- SIM Calls (a shared call opens in Sales > SIM Calls > Shared with me).
create or replace function public.sim_share_people(p_call_id uuid default null)
returns table (id uuid, full_name text, email text, can_open boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  me public.company_users := public.erp_current_user();
  v_company uuid;
begin
  if me.id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if p_call_id is not null then
    select c.company_id into v_company from public.sim_calls c where c.id = p_call_id;
  end if;
  v_company := coalesce(v_company, me.company_id, me.active_company_id);
  if v_company is null or not (v_company = any (public.erp_visible_company_ids())) then
    return;
  end if;
  return query
    select u.id, coalesce(nullif(u.full_name, ''), u.email), u.email,
           (u.role in ('COMPANY_ADMIN', 'SUPER_ADMIN')
            or exists (select 1 from public.user_module_permissions p
                        where p.user_id = u.id and p.module_key = 'sim-calls' and p.can_view))
    from public.company_users u
    where u.company_id = v_company and u.status = 'Active' and u.id <> me.id
    order by 2;
end;
$$;

-- ---------------------------------------------------------------- share / unshare
create or replace function public.sim_share_call(p_call_id uuid, p_user_ids uuid[], p_note text default '')
returns int
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me public.company_users := public.erp_current_user();
  c public.sim_calls;
  n int := 0;
  v_id uuid;
begin
  if me.id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into c from public.sim_calls where id = p_call_id;
  if c.id is null or not (c.company_id = any (public.erp_visible_company_ids())) then
    raise exception 'Call not found';
  end if;
  -- the caller must be able to see the call themselves
  if not (public.sim_is_manager() or c.user_id = me.id
          or exists (select 1 from public.sim_call_shares s where s.call_id = c.id and s.shared_with = me.id)) then
    raise exception 'You can only share calls you can open' using errcode = '42501';
  end if;
  foreach v_id in array coalesce(p_user_ids, '{}') loop
    if v_id = me.id then continue; end if;
    if not exists (select 1 from public.company_users u where u.id = v_id and u.company_id = c.company_id and u.status = 'Active') then
      raise exception 'Choose people from the same company';
    end if;
    insert into public.sim_call_shares (call_id, shared_with, shared_by, note, company_id)
    values (c.id, v_id, me.id, left(coalesce(btrim(p_note), ''), 500), c.company_id)
    on conflict (call_id, shared_with) do update set note = excluded.note, shared_by = excluded.shared_by, created_at = now();
    n := n + 1;
  end loop;
  return n;
end;
$$;

create or replace function public.sim_unshare_call(p_share_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me public.company_users := public.erp_current_user();
  s public.sim_call_shares;
begin
  if me.id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into s from public.sim_call_shares where id = p_share_id;
  if s.id is null or not (s.company_id = any (public.erp_visible_company_ids())) then
    raise exception 'Share not found';
  end if;
  if not (public.sim_is_manager() or s.shared_by = me.id or s.shared_with = me.id) then
    raise exception 'Only the person who shared it can remove it' using errcode = '42501';
  end if;
  delete from public.sim_call_shares where id = s.id;
end;
$$;

revoke all on function public.sim_share_people(uuid) from public, anon;
revoke all on function public.sim_share_call(uuid, uuid[], text) from public, anon;
revoke all on function public.sim_unshare_call(uuid) from public, anon;
grant execute on function public.sim_share_people(uuid) to authenticated;
grant execute on function public.sim_share_call(uuid, uuid[], text) to authenticated;
grant execute on function public.sim_unshare_call(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';

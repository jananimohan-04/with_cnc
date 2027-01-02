-- Leads CRM: every day each Sales person (Employees & Users > Role "Sales") gets 100 leads of their own.
--
--  * crm_take_daily_leads(company): the first time a Sales person opens the Sales Pipeline on a day, 100 random leads that
--    nobody owns are assigned to them (those with a phone number first). Nobody else gets the same lead, and a lead once
--    given to a person never comes to that person again. If fewer were left, the rest follow as soon as there are new ones.
--  * A Sales person sees only their own leads: no longer the whole list of leads nobody owns.
--    Users who are not "Sales", managers, admins and the owner see what they saw before.
--
-- After 20270121000000 and 20270122000000. Run once in the Supabase SQL editor. Safe to run again.
begin;

-- which lead was given to whom, on which day
create table if not exists public.crm_daily_leads (
  lead_id     uuid not null references public.crm_leads (id) on delete cascade,
  user_id     uuid not null,
  company_id  uuid not null references public.companies (id) on delete cascade,
  day         date not null,
  created_at  timestamptz not null default now(),
  primary key (lead_id, user_id)
);
create index if not exists crm_daily_leads_day_idx on public.crm_daily_leads (company_id, user_id, day);
-- read and written only through the function below (and by the server)
alter table public.crm_daily_leads enable row level security;
revoke all on public.crm_daily_leads from public, anon, authenticated;
grant select on public.crm_daily_leads to service_role;

create or replace function public.crm_is_sales()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.company_users u
                  where u.auth_user_id = auth.uid() and u.role = 'USER' and u.is_sales and u.status = 'Active')
$$;
revoke all on function public.crm_is_sales() from public, anon;
grant execute on function public.crm_is_sales() to authenticated;

-- ---------------------------------------------------------------- 1. who sees a lead
-- as in 20270121000000, and for a Sales person: theirs, and those they typed in themselves (not a list they imported)
drop policy if exists crm_leads_select on public.crm_leads;
create policy crm_leads_select on public.crm_leads for select to authenticated
  using (
    company_id = any ((select public.crm_member_companies())::uuid[])
    and (
      company_id = any ((select public.crm_all_leads_companies())::uuid[])
      or assigned_to = (select auth.uid())
      or (assigned_to is null and not (select public.crm_is_sales()))
      or (created_by = (select auth.uid()) and (source <> 'csv_import' or not (select public.crm_is_sales())))
    )
  );

-- ---------------------------------------------------------------- 2. the 100 leads of the day
create or replace function public.crm_take_daily_leads(p_company uuid)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  c_per_day constant integer := 100;
  v_me uuid := auth.uid();
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
  v_have integer;
  v_ids uuid[];
begin
  if v_me is null then raise exception 'Not signed in.' using errcode = '42501'; end if;
  -- only a Sales person who works as a Sales Executive in this company's CRM
  if coalesce(public.crm_role(p_company), '') <> 'salesperson' or not public.crm_is_sales() then
    return jsonb_build_object('sales', false);
  end if;

  -- the same person on two screens at once: one after the other
  perform pg_advisory_xact_lock(hashtextextended('crm_daily:' || p_company::text || v_me::text, 0));
  select count(*) into v_have from public.crm_daily_leads where company_id = p_company and user_id = v_me and day = v_day;

  if v_have < c_per_day then
    select array_agg(x.id) into v_ids from (
      select l.id from public.crm_leads l
       where l.company_id = p_company and l.assigned_to is null and l.status = 'new'
         and l.deleted_at is null and l.archived_at is null
         and not exists (select 1 from public.crm_daily_leads d where d.lead_id = l.id and d.user_id = v_me)
         and not exists (select 1 from public.crm_sheet_leads s where s.lead_id = l.id and s.off)
       order by (coalesce(l.phone, '') = ''), random()
       limit c_per_day - v_have
       for update of l skip locked      -- a lead another person is being given right now is passed over
    ) x;
    if v_ids is not null then
      update public.crm_leads set assigned_to = v_me where id = any (v_ids);
      insert into public.crm_daily_leads (lead_id, user_id, company_id, day)
      select i, v_me, p_company, v_day from unnest(v_ids) i;
    end if;
  end if;

  return jsonb_build_object('sales', true, 'day', v_day, 'per_day', c_per_day,
    'ids', (select coalesce(jsonb_agg(d.lead_id), '[]'::jsonb) from public.crm_daily_leads d
             where d.company_id = p_company and d.user_id = v_me and d.day = v_day));
end;
$$;
revoke all on function public.crm_take_daily_leads(uuid) from public, anon;
grant execute on function public.crm_take_daily_leads(uuid) to authenticated;

commit;

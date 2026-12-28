-- Legal (one of the 7 segments of the menu): agreements, company documents and licences, due dates, cases and notices.
-- Safe to run more than once. Nothing existing is changed.
--
-- Rights in Access Management (segment "Legal"), each with View / Create / Edit / Delete:
--   legal-agreements, legal-documents, legal-due-dates, legal-cases
-- Company admins and Super Admins always have them. Other people see nothing until it is given to them.
--
-- Scans and PDFs go to the private bucket "legal-files" as <company_id>/<area>/<record id>/<file>, where area is
-- agreements | documents | due-dates | cases, and follow the rights of that area.

-- ---------------------------------------------------------------- 1. tables
create table if not exists public.legal_agreements (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  name        text not null,
  party       text,
  kind        text not null default 'Other',
  number      text,
  status      text not null default 'Draft',
  start_date  date,
  end_date    date,
  value       numeric(16, 2),
  notes       text,
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint legal_agreements_name_len check (char_length(btrim(name)) between 1 and 200),
  constraint legal_agreements_status check (status in ('Draft', 'Sent', 'Signed', 'Ended')),
  constraint legal_agreements_dates check (end_date is null or start_date is null or end_date >= start_date),
  constraint legal_agreements_value check (value is null or value >= 0)
);
create index if not exists legal_agreements_company_idx on public.legal_agreements (company_id, end_date);

create table if not exists public.legal_documents (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  name        text not null,
  kind        text not null default 'Other',
  number      text,
  issued_by   text,
  issue_date  date,
  expiry_date date,
  notes       text,
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint legal_documents_name_len check (char_length(btrim(name)) between 1 and 200),
  constraint legal_documents_dates check (expiry_date is null or issue_date is null or expiry_date >= issue_date)
);
create index if not exists legal_documents_company_idx on public.legal_documents (company_id, expiry_date);

-- a repeating due date is one row per turn; the rows of one series share series_id
create table if not exists public.legal_due_dates (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  series_id    uuid not null default gen_random_uuid(),
  name         text not null,
  kind         text not null default 'Other',
  due_date     date not null,
  -- the day of the month it was first set for, so "31st" comes back after a short month
  due_day      smallint,
  repeat_every text not null default 'None',
  done_on      date,
  done_by      uuid references auth.users (id) on delete set null,
  notes        text,
  created_by   uuid references auth.users (id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint legal_due_dates_name_len check (char_length(btrim(name)) between 1 and 200),
  constraint legal_due_dates_repeat check (repeat_every in ('None', 'Monthly', 'Quarterly', 'Half-yearly', 'Yearly')),
  constraint legal_due_dates_once unique (series_id, due_date)
);
create index if not exists legal_due_dates_company_idx on public.legal_due_dates (company_id, due_date);

create table if not exists public.legal_cases (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  name         text not null,
  party        text,
  kind         text not null default 'Other',
  number       text,
  authority    text,
  status       text not null default 'Open',
  received_on  date,
  reply_by     date,
  next_date    date,
  amount       numeric(16, 2),
  lawyer_name  text,
  lawyer_phone text,
  notes        text,
  created_by   uuid references auth.users (id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint legal_cases_name_len check (char_length(btrim(name)) between 1 and 200),
  constraint legal_cases_status check (status in ('Open', 'Replied', 'In court', 'Closed')),
  constraint legal_cases_amount check (amount is null or amount >= 0)
);
create index if not exists legal_cases_company_idx on public.legal_cases (company_id, status);

-- a file belongs to exactly one record above; it goes with the record
create table if not exists public.legal_files (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  area         text not null,
  agreement_id uuid references public.legal_agreements (id) on delete cascade,
  document_id  uuid references public.legal_documents (id) on delete cascade,
  due_id       uuid references public.legal_due_dates (id) on delete cascade,
  case_id      uuid references public.legal_cases (id) on delete cascade,
  path         text not null unique,
  file_name    text not null,
  mime         text,
  size         bigint,
  created_by   uuid references auth.users (id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  constraint legal_files_name_len check (char_length(file_name) between 1 and 300),
  constraint legal_files_one check (
       (area = 'agreements' and agreement_id is not null and num_nonnulls(document_id, due_id, case_id) = 0)
    or (area = 'documents'  and document_id  is not null and num_nonnulls(agreement_id, due_id, case_id) = 0)
    or (area = 'due-dates'  and due_id       is not null and num_nonnulls(agreement_id, document_id, case_id) = 0)
    or (area = 'cases'      and case_id      is not null and num_nonnulls(agreement_id, document_id, due_id) = 0))
);
create index if not exists legal_files_agreement_idx on public.legal_files (agreement_id) where agreement_id is not null;
create index if not exists legal_files_document_idx on public.legal_files (document_id) where document_id is not null;
create index if not exists legal_files_due_idx on public.legal_files (due_id) where due_id is not null;
create index if not exists legal_files_case_idx on public.legal_files (case_id) where case_id is not null;

-- ---------------------------------------------------------------- 2. checks
create or replace function public.legal_touch()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.company_id is distinct from old.company_id then
    raise exception 'A Legal record cannot be moved to another company.' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- the day of the month follows the date a person sets
create or replace function public.legal_due_day()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.due_day := coalesce(new.due_day, extract(day from new.due_date));
  elsif new.due_date is distinct from old.due_date then
    new.due_day := extract(day from new.due_date);
  end if;
  return new;
end;
$$;

-- a file sits in the same company as its record, and its path says so too
create or replace function public.legal_file_company()
returns trigger language plpgsql set search_path = ''
as $$
declare v_company uuid;
begin
  select x.company_id into v_company from (
    select a.company_id from public.legal_agreements a where a.id = new.agreement_id
    union all select d.company_id from public.legal_documents d where d.id = new.document_id
    union all select t.company_id from public.legal_due_dates t where t.id = new.due_id
    union all select c.company_id from public.legal_cases c where c.id = new.case_id) x;
  if v_company is null then raise exception 'Record not found.' using errcode = '23503'; end if;
  new.company_id := v_company;
  if new.path not like v_company::text || '/' || new.area || '/'
       || coalesce(new.agreement_id, new.document_id, new.due_id, new.case_id)::text || '/%' then
    raise exception 'This file does not belong to this record.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_legal_file_company on public.legal_files;
create trigger trg_legal_file_company before insert or update on public.legal_files
  for each row execute function public.legal_file_company();
drop trigger if exists trg_legal_due_day on public.legal_due_dates;
create trigger trg_legal_due_day before insert or update on public.legal_due_dates
  for each row execute function public.legal_due_day();

-- ---------------------------------------------------------------- 3. rights
do $$
declare
  r record;
begin
  for r in select * from (values ('legal_agreements', 'legal-agreements'), ('legal_documents', 'legal-documents'),
                                 ('legal_due_dates', 'legal-due-dates'), ('legal_cases', 'legal-cases')) v (t, m) loop
    execute format('drop trigger if exists trg_legal_touch on public.%I', r.t);
    execute format('create trigger trg_legal_touch before update on public.%I for each row execute function public.legal_touch()', r.t);
    execute format('alter table public.%I enable row level security', r.t);
    execute format('revoke all on public.%I from anon', r.t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', r.t);
    execute format('drop policy if exists legal_select on public.%I', r.t);
    execute format('drop policy if exists legal_insert on public.%I', r.t);
    execute format('drop policy if exists legal_update on public.%I', r.t);
    execute format('drop policy if exists legal_delete on public.%I', r.t);
    execute format('create policy legal_select on public.%I for select to authenticated using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm(%L, ''view''))', r.t, r.m);
    execute format('create policy legal_insert on public.%I for insert to authenticated with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm(%L, ''create''))', r.t, r.m);
    execute format('create policy legal_update on public.%I for update to authenticated using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm(%L, ''edit'')) with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm(%L, ''edit''))', r.t, r.m, r.m);
    execute format('create policy legal_delete on public.%I for delete to authenticated using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm(%L, ''delete''))', r.t, r.m);
    -- Audit Logs: who added, changed or deleted what
    if to_regprocedure('public.erp_audit_row()') is not null then
      execute format('drop trigger if exists erp_audit on public.%I', r.t);
      execute format('create trigger erp_audit after insert or update or delete on public.%I for each row execute function public.erp_audit_row()', r.t);
    end if;
  end loop;
end $$;

alter table public.legal_files enable row level security;
revoke all on public.legal_files from anon;
grant select, insert, delete on public.legal_files to authenticated;
drop policy if exists legal_files_select on public.legal_files;
create policy legal_files_select on public.legal_files for select to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('legal-' || area, 'view'));
drop policy if exists legal_files_insert on public.legal_files;
create policy legal_files_insert on public.legal_files for insert to authenticated
  with check (company_id = any (public.erp_visible_company_ids())
              and (public.erp_has_perm('legal-' || area, 'create') or public.erp_has_perm('legal-' || area, 'edit')));
drop policy if exists legal_files_delete on public.legal_files;
create policy legal_files_delete on public.legal_files for delete to authenticated
  using (company_id = any (public.erp_visible_company_ids())
         and (public.erp_has_perm('legal-' || area, 'edit') or public.erp_has_perm('legal-' || area, 'delete')));

-- ---------------------------------------------------------------- 4. files
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage')
     and exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('legal-files', 'legal-files', false, 52428800)
    on conflict (id) do nothing;

    drop policy if exists legal_files_read on storage.objects;
    drop policy if exists legal_files_write on storage.objects;
    drop policy if exists legal_files_remove on storage.objects;
    create policy legal_files_read on storage.objects for select to authenticated
      using (bucket_id = 'legal-files'
             and (storage.foldername(name))[1] = any (select unnest((select public.erp_visible_company_ids()))::text)
             and (storage.foldername(name))[2] in ('agreements', 'documents', 'due-dates', 'cases')
             and public.erp_has_perm('legal-' || (storage.foldername(name))[2], 'view'));
    create policy legal_files_write on storage.objects for insert to authenticated
      with check (bucket_id = 'legal-files'
                  and (storage.foldername(name))[1] = any (select unnest((select public.erp_visible_company_ids()))::text)
                  and (storage.foldername(name))[2] in ('agreements', 'documents', 'due-dates', 'cases')
                  and (public.erp_has_perm('legal-' || (storage.foldername(name))[2], 'create')
                       or public.erp_has_perm('legal-' || (storage.foldername(name))[2], 'edit')));
    create policy legal_files_remove on storage.objects for delete to authenticated
      using (bucket_id = 'legal-files'
             and (storage.foldername(name))[1] = any (select unnest((select public.erp_visible_company_ids()))::text)
             and (storage.foldername(name))[2] in ('agreements', 'documents', 'due-dates', 'cases')
             and (public.erp_has_perm('legal-' || (storage.foldername(name))[2], 'edit')
                  or public.erp_has_perm('legal-' || (storage.foldername(name))[2], 'delete')));
  end if;
end $$;

-- ---------------------------------------------------------------- 5. marking a due date done
-- Done: writes today's date and, when it repeats, adds the next turn (once, also when pressed twice).
-- Not done: takes the mark away; a next turn already added stays. Returns the date of the next turn, if any.
create or replace function public.legal_due_done(p_id uuid, p_done boolean default true)
returns date
language plpgsql security definer set search_path = ''
as $$
declare
  d public.legal_due_dates;
  v_months integer;
  v_first date;
  v_next date;
begin
  select * into d from public.legal_due_dates where id = p_id for update;
  if d.id is null or not (d.company_id = any (public.erp_visible_company_ids()))
     or not public.erp_has_perm('legal-due-dates', 'edit') then
    raise exception 'You do not have the right to change this due date.' using errcode = '42501';
  end if;
  update public.legal_due_dates
     set done_on = case when p_done then (now() at time zone 'Asia/Kolkata')::date end,
         done_by = case when p_done then auth.uid() end
   where id = p_id;
  v_months := case d.repeat_every when 'Monthly' then 1 when 'Quarterly' then 3 when 'Half-yearly' then 6 when 'Yearly' then 12 end;
  if not p_done or v_months is null then return null; end if;

  v_first := (date_trunc('month', d.due_date) + make_interval(months => v_months))::date;
  v_next := v_first + (least(d.due_day::integer, extract(day from (v_first + interval '1 month' - interval '1 day'))::integer) - 1);
  insert into public.legal_due_dates (company_id, series_id, name, kind, due_date, due_day, repeat_every, notes)
  values (d.company_id, d.series_id, d.name, d.kind, v_next, d.due_day, d.repeat_every, d.notes)
  on conflict (series_id, due_date) do nothing;
  return v_next;
end;
$$;
revoke all on function public.legal_due_done(uuid, boolean) from public, anon;
grant execute on function public.legal_due_done(uuid, boolean) to authenticated;

notify pgrst, 'reload schema';

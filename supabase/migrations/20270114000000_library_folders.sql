-- Library: folders, like on a computer (additive).
--
-- Every module that saves images or videos has its own folder automatically (CRM Ads & Posts, Inventory, ...).
-- People can add their own folders, folders in folders, and move files and folders between them.
-- A move changes only where the Library shows the file. The stored file never moves: ads, posts, products and
-- orders point to it.
--   library_folders:      the folders people made. Inside another one (parent_id), inside a module's folder
--                         (parent_source) or on the first level (both empty).
--   library_file_places:  one row per file that is not in the folder of its own module.
-- Deleting a folder deletes no file: its files show in the folder of their module again.
--
-- Rights (menu "Library"): View = see, Create = new folder, Edit = rename and move, Delete = delete a folder.
--
-- Run it once in the Supabase SQL editor, after 20270113000000_library_rename.sql. Safe to run again.

begin;

do $$
begin
  if to_regclass('public.library_file_names') is null then
    raise exception 'Please run 20270113000000_library_rename.sql first, then this file.';
  end if;
end $$;

create table if not exists public.library_folders (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies (id) on delete cascade,
  parent_id     uuid,
  parent_source text,
  name          text not null,
  created_by    uuid default auth.uid() references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  constraint library_folders_company_id_key unique (company_id, id),
  constraint library_folders_parent_fk foreign key (company_id, parent_id) references public.library_folders (company_id, id) on delete cascade,
  constraint library_folders_one_parent check (parent_id is null or parent_source is null),
  constraint library_folders_source check (parent_source in ('library', 'inventory', 'enquiries', 'sales_orders', 'inwards', 'crm', 'retail')),
  constraint library_folders_name_len check (char_length(btrim(name)) between 1 and 100)
);
-- no two folders with the same name in one place
create unique index if not exists library_folders_name_idx
  on public.library_folders (company_id, coalesce(parent_id::text, parent_source, ''), lower(btrim(name)));

create table if not exists public.library_file_places (
  company_id  uuid not null references public.companies (id) on delete cascade,
  bucket      text not null,
  path        text not null,
  folder_id   uuid,
  source      text,
  moved_by    uuid default auth.uid() references auth.users (id) on delete set null,
  moved_at    timestamptz not null default now(),
  primary key (company_id, bucket, path),
  constraint library_file_places_folder_fk foreign key (company_id, folder_id) references public.library_folders (company_id, id) on delete cascade,
  constraint library_file_places_one check (num_nonnulls(folder_id, source) = 1),
  constraint library_file_places_source check (source in ('library', 'inventory', 'enquiries', 'sales_orders', 'inwards', 'crm', 'retail')),
  constraint library_file_places_bucket check (bucket in ('inventory-images', 'crm-ad-media', 'retail-media', 'library-media')),
  constraint library_file_places_path_len check (char_length(path) between 1 and 1024)
);
create index if not exists library_file_places_folder_idx on public.library_file_places (company_id, folder_id);

-- a folder cannot be moved into itself or into a folder inside it, nor to another company
create or replace function public.library_folder_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.company_id is distinct from old.company_id or new.id is distinct from old.id) then
    raise exception 'A folder cannot be moved to another company.' using errcode = '42501';
  end if;
  new.name := btrim(new.name);
  if tg_op = 'UPDATE' and new.parent_id is not null and exists (
    with recursive up as (
      select f.id, f.parent_id from public.library_folders f where f.company_id = new.company_id and f.id = new.parent_id
      union
      select f.id, f.parent_id from public.library_folders f join up on f.id = up.parent_id
    ) select 1 from up where up.id = new.id) then
    raise exception 'A folder cannot be moved into itself.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.library_folder_guard() from public, anon, authenticated;
drop trigger if exists trg_library_folder_guard on public.library_folders;
create trigger trg_library_folder_guard before insert or update on public.library_folders
  for each row execute function public.library_folder_guard();

create or replace function public.library_place_touch()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.moved_at := now();
  new.moved_by := auth.uid();
  return new;
end;
$$;
drop trigger if exists trg_library_place_touch on public.library_file_places;
create trigger trg_library_place_touch before insert or update on public.library_file_places
  for each row execute function public.library_place_touch();

alter table public.library_folders enable row level security;
alter table public.library_file_places enable row level security;
revoke all on public.library_folders, public.library_file_places from anon;
grant select, insert, update, delete on public.library_folders, public.library_file_places to authenticated;

drop policy if exists library_folders_select on public.library_folders;
create policy library_folders_select on public.library_folders for select to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'view'));
drop policy if exists library_folders_insert on public.library_folders;
create policy library_folders_insert on public.library_folders for insert to authenticated
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'create'));
drop policy if exists library_folders_update on public.library_folders;
create policy library_folders_update on public.library_folders for update to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'))
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'));
drop policy if exists library_folders_delete on public.library_folders;
create policy library_folders_delete on public.library_folders for delete to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'delete'));

drop policy if exists library_places_select on public.library_file_places;
create policy library_places_select on public.library_file_places for select to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'view'));
-- "Create" may put its own new uploads into a folder; moving any other file needs "Edit"
drop policy if exists library_places_insert on public.library_file_places;
create policy library_places_insert on public.library_file_places for insert to authenticated
  with check (company_id = any (public.erp_visible_company_ids())
              and (public.erp_has_perm('library', 'edit') or (bucket = 'library-media' and public.erp_has_perm('library', 'create'))));
drop policy if exists library_places_update on public.library_file_places;
create policy library_places_update on public.library_file_places for update to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'))
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'));
drop policy if exists library_places_delete on public.library_file_places;
create policy library_places_delete on public.library_file_places for delete to authenticated
  using (company_id = any (public.erp_visible_company_ids())
         and (public.erp_has_perm('library', 'edit') or public.erp_has_perm('library', 'delete')));

-- Every image and video of a company with its place: a folder id, or the module whose folder it is in.
-- Only for the two functions below, which check the rights.
create or replace function public.library_placed_files(p_company uuid)
returns table (bucket text, path text, own_name text, kind text, source text, mime text, size bigint,
               created_at timestamptz, content_ids uuid[], place text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_code text;
  v_name text;
begin
  select to_jsonb(c) ->> 'code', c.company_name into v_code, v_name from public.companies c where c.id = p_company;
  v_code := coalesce(nullif(v_code, ''), 'C-' || upper(left(coalesce(v_name, 'CO'), 3)));
  return query
  with files as (
    select o.bucket_id::text as b, o.name::text as p, o.metadata ->> 'mimetype' as m,
           nullif(o.metadata ->> 'size', '')::bigint as s, o.created_at as c
      from storage.objects o
     where (o.bucket_id in ('inventory-images', 'crm-ad-media', 'library-media') and split_part(o.name, '/', 1) = p_company::text)
        or (o.bucket_id = 'retail-media' and split_part(o.name, '/', 1) = v_code)
  )
  select f.b, f.p, n.name, public.library_kind(f.m, f.p), public.library_source(f.b, f.p), f.m, f.s, f.c,
         (select coalesce(array_agg(i.content_id), '{}') from public.library_content_items i
           where i.company_id = p_company and i.bucket = f.b and i.path = f.p),
         coalesce(l.folder_id::text, l.source, public.library_source(f.b, f.p))
    from files f
    left join public.library_file_names n on n.company_id = p_company and n.bucket = f.b and n.path = f.p
    left join public.library_file_places l on l.company_id = p_company and l.bucket = f.b and l.path = f.p
   where public.library_kind(f.m, f.p) is not null;
end;
$$;
revoke all on function public.library_placed_files(uuid) from public, anon, authenticated;

-- p_place: a folder id or a module; null = everywhere. p_deep: also the folders inside it.
create or replace function public.library_folder_media(
  p_company uuid, p_place text default null, p_deep boolean default false, p_kind text default null, p_source text default null,
  p_content uuid default null, p_search text default null, p_limit integer default 60, p_offset integer default 0)
returns table (bucket text, path text, file_name text, kind text, source text, mime text, size bigint,
               created_at timestamptz, content_ids uuid[], place text, total bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_places text[];
  v_search text := nullif(btrim(p_search), '');
begin
  if p_company is null or not (p_company = any (public.erp_visible_company_ids()))
     or not public.erp_has_perm('library', 'view') then
    raise exception 'You do not have access to the Library in this company.' using errcode = '42501';
  end if;
  if p_place is not null and p_deep then
    with recursive t as (
      select p_place as pl
      union
      select f.id::text from public.library_folders f join t on coalesce(f.parent_id::text, f.parent_source) = t.pl
       where f.company_id = p_company
    ) select array_agg(t.pl) into v_places from t;
  elsif p_place is not null then
    v_places := array[p_place];
  end if;
  return query
  select m.bucket, m.path, coalesce(m.own_name, regexp_replace(m.path, '^.*/', '')), m.kind, m.source, m.mime, m.size, m.created_at,
         m.content_ids, m.place, count(*) over ()
    from public.library_placed_files(p_company) m
   where (v_places is null or m.place = any (v_places))
     and (p_kind is null or m.kind = p_kind)
     and (p_source is null or m.source = p_source)
     and (p_content is null or p_content = any (m.content_ids))
     and (v_search is null or m.path ilike '%' || v_search || '%' or m.own_name ilike '%' || v_search || '%')
   order by m.created_at desc, m.path
   limit least(greatest(coalesce(p_limit, 60), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.library_folder_media(uuid, text, boolean, text, text, uuid, text, integer, integer) from public, anon;
grant execute on function public.library_folder_media(uuid, text, boolean, text, text, uuid, text, integer, integer) to authenticated;

-- how many files lie directly in each place
create or replace function public.library_folder_counts(p_company uuid)
returns table (place text, files bigint)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_company is null or not (p_company = any (public.erp_visible_company_ids()))
     or not public.erp_has_perm('library', 'view') then
    raise exception 'You do not have access to the Library in this company.' using errcode = '42501';
  end if;
  return query select m.place, count(*) from public.library_placed_files(p_company) m group by m.place;
end;
$$;
revoke all on function public.library_folder_counts(uuid) from public, anon;
grant execute on function public.library_folder_counts(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';

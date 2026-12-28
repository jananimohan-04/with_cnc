-- Library: a name of your own for an image or video (additive).
--
-- The file itself is never moved or renamed: ads, posts, products and orders point to it. Only the name the Library
-- shows (and searches, downloads and shares with) changes.
--   library_file_names: one row per renamed file. Seen with the Library right "View", changed with "Edit".
--
-- Run it once in the Supabase SQL editor, after 20270104000000_media_library.sql. Safe to run again.

begin;

create table if not exists public.library_file_names (
  company_id  uuid not null references public.companies (id) on delete cascade,
  bucket      text not null,
  path        text not null,
  name        text not null,
  updated_by  uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at  timestamptz not null default now(),
  primary key (company_id, bucket, path),
  constraint library_file_names_bucket check (bucket in ('inventory-images', 'crm-ad-media', 'retail-media', 'library-media')),
  constraint library_file_names_len check (char_length(btrim(name)) between 1 and 200 and char_length(path) between 1 and 1024)
);

create or replace function public.library_name_touch()
returns trigger language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
drop trigger if exists trg_library_name_touch on public.library_file_names;
create trigger trg_library_name_touch before insert or update on public.library_file_names
  for each row execute function public.library_name_touch();

alter table public.library_file_names enable row level security;
revoke all on public.library_file_names from anon;
grant select, insert, update, delete on public.library_file_names to authenticated;

drop policy if exists library_names_select on public.library_file_names;
create policy library_names_select on public.library_file_names for select to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'view'));
drop policy if exists library_names_insert on public.library_file_names;
create policy library_names_insert on public.library_file_names for insert to authenticated
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'));
drop policy if exists library_names_update on public.library_file_names;
create policy library_names_update on public.library_file_names for update to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'))
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'));
drop policy if exists library_names_delete on public.library_file_names;
create policy library_names_delete on public.library_file_names for delete to authenticated
  using (company_id = any (public.erp_visible_company_ids())
         and (public.erp_has_perm('library', 'edit') or public.erp_has_perm('library', 'delete')));

-- The same list as before; a renamed file shows, and is found by, its own name.
create or replace function public.library_media(
  p_company uuid, p_kind text default null, p_source text default null, p_content uuid default null,
  p_search text default null, p_limit integer default 60, p_offset integer default 0)
returns table (bucket text, path text, file_name text, kind text, source text, mime text, size bigint,
               created_at timestamptz, content_ids uuid[], total bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_code text;
  v_name text;
begin
  if p_company is null or not (p_company = any (public.erp_visible_company_ids()))
     or not public.erp_has_perm('library', 'view') then
    raise exception 'You do not have access to the Library in this company.' using errcode = '42501';
  end if;
  -- the Retail Store keeps files under the company code, not the id
  select to_jsonb(c) ->> 'code', c.company_name into v_code, v_name from public.companies c where c.id = p_company;
  v_code := coalesce(nullif(v_code, ''), 'C-' || upper(left(coalesce(v_name, 'CO'), 3)));

  return query
  with files as (
    select o.bucket_id::text as bucket, o.name::text as path, o.metadata ->> 'mimetype' as mime,
           nullif(o.metadata ->> 'size', '')::bigint as size, o.created_at
      from storage.objects o
     where (o.bucket_id in ('inventory-images', 'crm-ad-media', 'library-media') and split_part(o.name, '/', 1) = p_company::text)
        or (o.bucket_id = 'retail-media' and split_part(o.name, '/', 1) = v_code)
  ), media as (
    select f.*, n.name as own_name, public.library_kind(f.mime, f.path) as kind, public.library_source(f.bucket, f.path) as source,
           (select coalesce(array_agg(i.content_id), '{}') from public.library_content_items i
             where i.company_id = p_company and i.bucket = f.bucket and i.path = f.path) as content_ids
      from files f
      left join public.library_file_names n on n.company_id = p_company and n.bucket = f.bucket and n.path = f.path
  )
  select m.bucket, m.path, coalesce(m.own_name, regexp_replace(m.path, '^.*/', '')), m.kind, m.source, m.mime, m.size, m.created_at,
         m.content_ids, count(*) over ()
    from media m
   where m.kind is not null
     and (p_kind is null or m.kind = p_kind)
     and (p_source is null or m.source = p_source)
     and (p_content is null or p_content = any (m.content_ids))
     and (p_search is null or btrim(p_search) = '' or m.path ilike '%' || btrim(p_search) || '%' or m.own_name ilike '%' || btrim(p_search) || '%')
   order by m.created_at desc, m.path
   limit least(greatest(coalesce(p_limit, 60), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.library_media(uuid, text, text, uuid, text, integer, integer) from public, anon;
grant execute on function public.library_media(uuid, text, text, uuid, text, integer, integer) to authenticated;

commit;

notify pgrst, 'reload schema';

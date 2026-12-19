-- Library (BI menu): every image and video of the company in one place, plus "contents" that group them.
-- Safe to run more than once. Nothing existing is changed: the other modules keep their files where they are; the
-- Library only reads them, and its own uploads go to a new private bucket "library-media".
--
-- What the Library shows (only the company's own files, only images and videos):
--   inventory-images  <company_id>/...   Inventory items, Digital Store, enquiry / quotation / sales order drawings, inwards
--   crm-ad-media      <company_id>/...   CRM Campaign Manager and Social Publisher media
--   retail-media      <company code>/... Retail Store product images and videos
--   library-media     <company_id>/...   uploaded in the Library itself
-- Left out on purpose: attendance face photos, call recordings, private BI Chat files and support ticket files.
--
-- Rights: menu "Library" (module key 'library') in Access Management: View / Create / Edit / Delete.
-- Company admins and Super Admins always have it.

-- ---------------------------------------------------------------- 1. contents
create table if not exists public.library_contents (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  title       text not null,
  description text,
  tags        text[] not null default '{}',
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint library_contents_title_len check (char_length(btrim(title)) between 1 and 200),
  constraint library_contents_desc_len check (description is null or char_length(description) <= 5000),
  constraint library_contents_tags_len check (coalesce(array_length(tags, 1), 0) <= 30)
);
create index if not exists library_contents_company_idx on public.library_contents (company_id, updated_at desc);

-- one image / video inside a content (the file stays where it is; this only points at it)
create table if not exists public.library_content_items (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  content_id  uuid not null references public.library_contents (id) on delete cascade,
  bucket      text not null,
  path        text not null,
  position    integer not null default 0,
  created_by  uuid references auth.users (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now(),
  constraint library_content_items_bucket check (bucket in ('inventory-images', 'crm-ad-media', 'retail-media', 'library-media')),
  constraint library_content_items_path_len check (char_length(path) between 1 and 1024),
  constraint library_content_items_unique unique (content_id, bucket, path)
);
create index if not exists library_content_items_content_idx on public.library_content_items (content_id, position);
create index if not exists library_content_items_file_idx on public.library_content_items (company_id, bucket, path);

-- the item must sit in the same company as its content
create or replace function public.library_item_company()
returns trigger language plpgsql set search_path = ''
as $$
begin
  select c.company_id into new.company_id from public.library_contents c where c.id = new.content_id;
  if new.company_id is null then raise exception 'Content not found.' using errcode = '23503'; end if;
  return new;
end;
$$;
drop trigger if exists trg_library_item_company on public.library_content_items;
create trigger trg_library_item_company before insert or update on public.library_content_items
  for each row execute function public.library_item_company();

create or replace function public.library_touch()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.company_id is distinct from old.company_id then
    raise exception 'A content cannot be moved to another company.' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists trg_library_touch on public.library_contents;
create trigger trg_library_touch before update on public.library_contents
  for each row execute function public.library_touch();

alter table public.library_contents enable row level security;
alter table public.library_content_items enable row level security;
revoke all on public.library_contents, public.library_content_items from anon;

drop policy if exists library_contents_select on public.library_contents;
create policy library_contents_select on public.library_contents for select to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'view'));
drop policy if exists library_contents_insert on public.library_contents;
create policy library_contents_insert on public.library_contents for insert to authenticated
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'create'));
drop policy if exists library_contents_update on public.library_contents;
create policy library_contents_update on public.library_contents for update to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'))
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'));
drop policy if exists library_contents_delete on public.library_contents;
create policy library_contents_delete on public.library_contents for delete to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'delete'));

-- adding / removing images in a content is editing that content (or creating it)
drop policy if exists library_items_select on public.library_content_items;
create policy library_items_select on public.library_content_items for select to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'view'));
drop policy if exists library_items_insert on public.library_content_items;
create policy library_items_insert on public.library_content_items for insert to authenticated
  with check (company_id = any (public.erp_visible_company_ids())
              and (public.erp_has_perm('library', 'edit') or public.erp_has_perm('library', 'create')));
drop policy if exists library_items_update on public.library_content_items;
create policy library_items_update on public.library_content_items for update to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'))
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'));
drop policy if exists library_items_delete on public.library_content_items;
create policy library_items_delete on public.library_content_items for delete to authenticated
  using (company_id = any (public.erp_visible_company_ids())
         and (public.erp_has_perm('library', 'edit') or public.erp_has_perm('library', 'delete')));

grant select, insert, update, delete on public.library_contents, public.library_content_items to authenticated;

-- ---------------------------------------------------------------- 2. the Library's own uploads + reading the others
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'storage')
     and exists (select 1 from pg_tables where schemaname = 'storage' and tablename = 'buckets') then
    -- 50 MB a file: the Supabase free plan limit
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('library-media', 'library-media', false, 52428800, array['image/*', 'video/*'])
    on conflict (id) do nothing;

    drop policy if exists library_media_read on storage.objects;
    drop policy if exists library_media_write on storage.objects;
    drop policy if exists library_media_delete on storage.objects;
    drop policy if exists library_read_module_media on storage.objects;
    create policy library_media_read on storage.objects for select to authenticated
      using (bucket_id = 'library-media'
             and (storage.foldername(name))[1] = any (select unnest((select public.erp_visible_company_ids()))::text)
             and public.erp_has_perm('library', 'view'));
    create policy library_media_write on storage.objects for insert to authenticated
      with check (bucket_id = 'library-media'
                  and (storage.foldername(name))[1] = any (select unnest((select public.erp_visible_company_ids()))::text)
                  and public.erp_has_perm('library', 'create'));
    create policy library_media_delete on storage.objects for delete to authenticated
      using (bucket_id = 'library-media'
             and (storage.foldername(name))[1] = any (select unnest((select public.erp_visible_company_ids()))::text)
             and public.erp_has_perm('library', 'delete'));
    -- CRM ad media is otherwise readable only with a CRM role: Library viewers may open (not change) the company's
    -- images and videos there too
    create policy library_read_module_media on storage.objects for select to authenticated
      using (bucket_id = 'crm-ad-media'
             and (storage.foldername(name))[1] = any (select unnest((select public.erp_visible_company_ids()))::text)
             and public.erp_has_perm('library', 'view'));
  end if;
end $$;

-- ---------------------------------------------------------------- 3. one list of every image and video
-- Kind from the stored mime type, else from the file name.
create or replace function public.library_kind(p_mime text, p_name text)
returns text language sql immutable set search_path = ''
as $$
  select case
    when p_mime like 'image/%' then 'image'
    when p_mime like 'video/%' then 'video'
    when lower(p_name) ~ '\.(jpe?g|png|gif|webp|bmp|svg|heic|heif|avif)$' then 'image'
    when lower(p_name) ~ '\.(mp4|mov|webm|m4v|avi|mkv|3gp|mpeg|mpg)$' then 'video'
  end
$$;

-- Where a file came from, for the "Module" filter.
create or replace function public.library_source(p_bucket text, p_name text)
returns text language sql immutable set search_path = ''
as $$
  select case p_bucket
    when 'library-media' then 'library'
    when 'crm-ad-media' then 'crm'
    when 'retail-media' then 'retail'
    else case split_part(p_name, '/', 2)
      when 'sales-orders' then 'sales_orders'
      when 'enquiries' then 'enquiries'
      when 'inwards' then 'inwards'
      else 'inventory' end
  end
$$;

-- p_kind: 'image' | 'video' | null (both); p_source: see library_source(); p_content: only files in that content;
-- p_search: part of the file name; newest first. total = how many match (for paging).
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
    select f.*, public.library_kind(f.mime, f.path) as kind, public.library_source(f.bucket, f.path) as source,
           (select coalesce(array_agg(i.content_id), '{}') from public.library_content_items i
             where i.company_id = p_company and i.bucket = f.bucket and i.path = f.path) as content_ids
      from files f
  )
  select m.bucket, m.path, regexp_replace(m.path, '^.*/', ''), m.kind, m.source, m.mime, m.size, m.created_at,
         m.content_ids, count(*) over ()
    from media m
   where m.kind is not null
     and (p_kind is null or m.kind = p_kind)
     and (p_source is null or m.source = p_source)
     and (p_content is null or p_content = any (m.content_ids))
     and (p_search is null or btrim(p_search) = '' or m.path ilike '%' || btrim(p_search) || '%')
   order by m.created_at desc, m.path
   limit least(greatest(coalesce(p_limit, 60), 1), 200) offset greatest(coalesce(p_offset, 0), 0);
end;
$$;
revoke all on function public.library_media(uuid, text, text, uuid, text, integer, integer) from public, anon;
grant execute on function public.library_media(uuid, text, text, uuid, text, integer, integer) to authenticated;

-- the content list with how many files each holds and the first few (for covers)
create or replace view public.library_contents_overview with (security_invoker = true) as
  select c.*, (select count(*) from public.library_content_items i where i.content_id = c.id) as item_count
    from public.library_contents c;
grant select on public.library_contents_overview to authenticated;

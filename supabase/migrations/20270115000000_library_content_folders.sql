-- Library > Contents: folders for contents, like the folders for images and videos (additive).
--   library_content_folders: the folders, also folders in folders (parent_id; empty = first level).
--   library_content_places:  one row per content that is inside a folder. No row = first level.
-- Deleting a folder deletes no content: its contents show on the first level again.
--
-- Rights (menu "Library"): View = see, Create = new folder, Edit = rename and move, Delete = delete a folder.
--
-- Run it once in the Supabase SQL editor, after 20270104000000_media_library.sql. Safe to run again.

begin;

create table if not exists public.library_content_folders (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  parent_id   uuid,
  name        text not null,
  created_by  uuid default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint library_content_folders_company_id_key unique (company_id, id),
  constraint library_content_folders_parent_fk foreign key (company_id, parent_id)
    references public.library_content_folders (company_id, id) on delete cascade,
  constraint library_content_folders_name_len check (char_length(btrim(name)) between 1 and 100)
);
-- no two folders with the same name in one place
create unique index if not exists library_content_folders_name_idx
  on public.library_content_folders (company_id, coalesce(parent_id::text, ''), lower(btrim(name)));

create table if not exists public.library_content_places (
  content_id  uuid primary key references public.library_contents (id) on delete cascade,
  company_id  uuid not null references public.companies (id) on delete cascade,
  folder_id   uuid not null,
  constraint library_content_places_folder_fk foreign key (company_id, folder_id)
    references public.library_content_folders (company_id, id) on delete cascade
);
create index if not exists library_content_places_folder_idx on public.library_content_places (company_id, folder_id);

-- a folder cannot be moved into itself or into a folder inside it, nor to another company
create or replace function public.library_content_folder_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.company_id is distinct from old.company_id or new.id is distinct from old.id) then
    raise exception 'A folder cannot be moved to another company.' using errcode = '42501';
  end if;
  new.name := btrim(new.name);
  if tg_op = 'UPDATE' and new.parent_id is not null and exists (
    with recursive up as (
      select f.id, f.parent_id from public.library_content_folders f where f.company_id = new.company_id and f.id = new.parent_id
      union
      select f.id, f.parent_id from public.library_content_folders f join up on f.id = up.parent_id
    ) select 1 from up where up.id = new.id) then
    raise exception 'A folder cannot be moved into itself.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function public.library_content_folder_guard() from public, anon, authenticated;
drop trigger if exists trg_library_content_folder_guard on public.library_content_folders;
create trigger trg_library_content_folder_guard before insert or update on public.library_content_folders
  for each row execute function public.library_content_folder_guard();

-- the place always has the company of its content (library_item_company() is from the Library's first SQL file)
drop trigger if exists trg_library_content_place_company on public.library_content_places;
create trigger trg_library_content_place_company before insert or update on public.library_content_places
  for each row execute function public.library_item_company();

alter table public.library_content_folders enable row level security;
alter table public.library_content_places enable row level security;
revoke all on public.library_content_folders, public.library_content_places from anon;
grant select, insert, update, delete on public.library_content_folders, public.library_content_places to authenticated;

drop policy if exists library_cfolders_select on public.library_content_folders;
create policy library_cfolders_select on public.library_content_folders for select to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'view'));
drop policy if exists library_cfolders_insert on public.library_content_folders;
create policy library_cfolders_insert on public.library_content_folders for insert to authenticated
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'create'));
drop policy if exists library_cfolders_update on public.library_content_folders;
create policy library_cfolders_update on public.library_content_folders for update to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'))
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'));
drop policy if exists library_cfolders_delete on public.library_content_folders;
create policy library_cfolders_delete on public.library_content_folders for delete to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'delete'));

drop policy if exists library_cplaces_select on public.library_content_places;
create policy library_cplaces_select on public.library_content_places for select to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'view'));
-- "Create" may put a new content into a folder; moving it again needs "Edit"
drop policy if exists library_cplaces_insert on public.library_content_places;
create policy library_cplaces_insert on public.library_content_places for insert to authenticated
  with check (company_id = any (public.erp_visible_company_ids())
              and (public.erp_has_perm('library', 'edit') or public.erp_has_perm('library', 'create')));
drop policy if exists library_cplaces_update on public.library_content_places;
create policy library_cplaces_update on public.library_content_places for update to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'))
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'));
drop policy if exists library_cplaces_delete on public.library_content_places;
create policy library_cplaces_delete on public.library_content_places for delete to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'));

commit;

notify pgrst, 'reload schema';

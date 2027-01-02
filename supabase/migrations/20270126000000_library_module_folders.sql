-- Library: own names for the folders BI makes by itself (Uploaded in Library, Inventory & Digital Store, CRM Ads & Posts,
-- ...), and hiding them. Only the name and the view change: no file or folder is moved or deleted. One row per company
-- and folder; no row = the usual name, shown.
--
-- Rights (menu "Library"): View = see, Edit = rename, hide and show again.
-- Run it once in the Supabase SQL editor, after 20270114000000_library_folders.sql. Safe to run again.
begin;

create table if not exists public.library_module_folders (
  company_id  uuid not null references public.companies (id) on delete cascade,
  source      text not null,
  name        text,
  hidden      boolean not null default false,
  updated_by  uuid default auth.uid() references auth.users (id) on delete set null,
  updated_at  timestamptz not null default now(),
  primary key (company_id, source),
  constraint library_module_folders_source check (source in ('library', 'inventory', 'enquiries', 'sales_orders', 'inwards', 'crm', 'retail')),
  constraint library_module_folders_name_len check (char_length(btrim(name)) between 1 and 100)
);

alter table public.library_module_folders enable row level security;
revoke all on public.library_module_folders from anon, authenticated;
grant select, insert, update on public.library_module_folders to authenticated;

drop policy if exists library_module_folders_select on public.library_module_folders;
create policy library_module_folders_select on public.library_module_folders for select to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'view'));
drop policy if exists library_module_folders_insert on public.library_module_folders;
create policy library_module_folders_insert on public.library_module_folders for insert to authenticated
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'));
drop policy if exists library_module_folders_update on public.library_module_folders;
create policy library_module_folders_update on public.library_module_folders for update to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'))
  with check (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('library', 'edit'));

commit;

notify pgrst, 'reload schema';

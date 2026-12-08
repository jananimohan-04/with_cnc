-- =====================================================================================
-- Access Packages: named menu & platform presets (Argus BI + Retail Store)
-- Configured by Super Admin in Company & Access Management (/admin/access) and
-- selected as 1-click presets when creating or editing companies.
-- Safe to run more than once.
-- =====================================================================================
begin;

create table if not exists public.erp_access_packages (
  id                 text primary key,
  name               text not null,
  description        text not null default '',
  bi_enabled         boolean not null default true,
  retail_enabled     boolean not null default true,
  attendance_enabled boolean not null default true,
  support_open       boolean not null default true,
  bi_modules         text[] not null default '{}',
  retail_menus       text[] not null default '{}',
  updated_by         text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create unique index if not exists erp_access_packages_name_uq
  on public.erp_access_packages (lower(btrim(name)));

alter table public.erp_access_packages enable row level security;

drop policy if exists erp_access_packages_read on public.erp_access_packages;
create policy erp_access_packages_read
  on public.erp_access_packages for select to authenticated
  using (
    public.erp_is_super_admin()
    or (select (public.erp_current_user()).role = 'COMPANY_ADMIN')
  );

drop policy if exists erp_access_packages_write on public.erp_access_packages;
create policy erp_access_packages_write
  on public.erp_access_packages for all to authenticated
  using (public.erp_is_super_admin())
  with check (public.erp_is_super_admin());

grant select, insert, update, delete on public.erp_access_packages to service_role;
grant select, insert, update, delete on public.erp_access_packages to authenticated;

commit;

notify pgrst, 'reload schema';

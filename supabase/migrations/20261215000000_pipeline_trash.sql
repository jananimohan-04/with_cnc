-- Sales Pipeline Trash (Kanban board / stage lists → Trash button).
--
-- A record deleted from the Kanban board or a stage list (enquiry, quotation, sales order, inward, finished goods,
-- delivery challan, invoice) is copied here first, then removed from its table, so it disappears from every page.
-- From Trash it can be restored (the rows go back with the same ids) or deleted for good.
-- pipeline_trash_settings.retention_days: Trash items older than this are deleted permanently (null = keep).
-- Both tables are limited to the company (erp_secure_table).
-- Apply: Supabase Dashboard -> SQL Editor -> paste this file -> Run. Safe to run more than once.

begin;

create table if not exists public.pipeline_trash (
  id           uuid primary key default gen_random_uuid(),
  stage        text not null,               -- Enquiry | Quotation | Sales Order | Inward | Finished Goods | DC | Invoice
  card_type    text not null,               -- lead | quotation | order | inward | finished_goods | dc | invoice
  table_name   text not null,               -- where the rows came from
  ref_no       text,
  customer     text,
  part         text,
  qty          text,
  value        numeric,
  card_date    text,
  record_ids   text[] not null default '{}',
  rows         jsonb not null default '[]',  -- the deleted rows, exactly as they were
  child_rows   jsonb not null default '[]',  -- invoice line items of a deleted invoice
  deleted_by   text,
  deleted_at   timestamptz not null default now()
);

create table if not exists public.pipeline_trash_settings (
  id              uuid primary key default gen_random_uuid(),
  retention_days  int check (retention_days is null or retention_days > 0),
  updated_by      text,
  updated_at      timestamptz not null default now()
);

select public.erp_secure_table('pipeline_trash');
select public.erp_secure_table('pipeline_trash_settings');

create index if not exists pipeline_trash_deleted_idx on public.pipeline_trash (company_id, deleted_at desc);
create unique index if not exists pipeline_trash_settings_company_uq on public.pipeline_trash_settings (company_id);

commit;

notify pgrst, 'reload schema';

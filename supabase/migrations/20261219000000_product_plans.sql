-- Product Blueprint (Overview > Product Blueprint, route /product-blueprint): the plan for making a product, one per
-- product per company. steps = ordered list of planned steps (purchase, process / machine hours, outside work,
-- inspection, delivery) with the planned day and duration. The Product Roadmap shows the plan on the left of the road
-- and what actually happened on the right.
-- Limited to the company (erp_secure_table fills company_id and lets only that company read / change the rows).
-- Independent of the other pending SQL. Safe to run again.

begin;

create table if not exists public.product_plans (
  id            uuid primary key default gen_random_uuid(),
  product_key   text not null,
  product_name  text not null default '',
  target_days   int,
  notes         text not null default '',
  steps         jsonb not null default '[]'::jsonb,
  updated_by    text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

select public.erp_secure_table('product_plans');

create unique index if not exists product_plans_company_product_key on public.product_plans (company_id, product_key);

commit;

notify pgrst, 'reload schema';

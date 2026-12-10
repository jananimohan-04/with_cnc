-- Sales Pipeline > Cost to Company: a log of losses caused by a person (something broken, work not done properly, scrap,
-- rework, material wasted ...). The amount is entered by hand. The board totals the losses user wise or department wise.
-- Limited to the company (erp_secure_table fills company_id and lets only that company read / change the rows).
-- Independent of the other pending SQL. Safe to run again.

begin;

create table if not exists public.cnc_cost_to_company (
  id           uuid primary key default gen_random_uuid(),
  entry_date   date not null default current_date,
  person_name  text not null,
  employee_id  uuid,                       -- AI Attendance employee, when picked from the list
  department   text not null default '',
  loss_type    text not null default 'Other',
  description  text not null default '',
  reference    text not null default '',   -- work order / job / sales order, optional
  amount       numeric(14, 2) not null default 0 check (amount >= 0),
  created_by   text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

select public.erp_secure_table('cnc_cost_to_company');

create index if not exists cnc_cost_to_company_date_idx on public.cnc_cost_to_company (company_id, entry_date desc);

commit;

notify pgrst, 'reload schema';

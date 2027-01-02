-- Budget Planning: plans for one customer, and the company's own categories.
--
--   budget_plans        gets customer_id (empty = company-wide plan) and category_id (an own category instead of a ledger).
--                       Every plan already saved stays as it is: a company-wide plan.
--   budget_categories   the own categories of a company: one name once, Income or Expense.
--   budget_customers    the names of the existing customers, for the dropdown. No customer is created or changed.
--   budget_lines        the saved plan lines of some months, company-wide or of one customer
--   budget_plan_save    saves one month of one plan; all other months and plans are never touched
--   budget_figures      the actual amounts: budget_actuals with the own categories, and for one customer the sales of that customer
--                       (budget_actuals and budget_save stay for apps of an older version)
--
-- A company-wide plan never includes customer plans and the other way round. Reading the table directly gives only the
-- company-wide plans, so an older installed app can never add a customer plan to the company's.
--
-- An own category takes its actual amount from a ledger with the same name, and from expense inwards and bank types that
-- contain its name. That amount then leaves the standard category it was counted in, so nothing counts twice.
--
-- Rights: Finance > Budget Planning > View / Edit, for the person's own company only. Safe to run more than once.
-- Run after 20270124000000_budget_actuals.sql.
begin;

-- "  Argus   Tools " -> "argus tools"
create or replace function public.budget_name(p_name text)
returns text language sql immutable set search_path = ''
as $$ select lower(regexp_replace(btrim(p_name), '\s+', ' ', 'g')) $$;
-- "Office-Rent (Jan)" -> " office rent jan ", to look for whole words
create or replace function public.budget_words(p_text text)
returns text language sql immutable set search_path = ''
as $$ select ' ' || btrim(regexp_replace(lower(coalesce(p_text, '')), '[^[:alnum:]]+', ' ', 'g')) || ' ' $$;
revoke all on function public.budget_name(text) from public, anon, authenticated;
revoke all on function public.budget_words(text) from public, anon, authenticated;

-- ---------------------------------------------------------------- own categories
create table if not exists public.budget_categories (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  name        text not null,
  side        text not null,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint budget_categories_side check (side in ('INCOME', 'EXPENSE')),
  constraint budget_categories_name check (char_length(btrim(name)) between 2 and 60)
);
create unique index if not exists budget_categories_once on public.budget_categories (company_id, (public.budget_words(name)));
alter table public.budget_categories enable row level security;
revoke all on public.budget_categories from anon, authenticated;
grant select on public.budget_categories to authenticated;
drop policy if exists budget_categories_select on public.budget_categories;
create policy budget_categories_select on public.budget_categories for select to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('budget-planning', 'view'));

create or replace function public.budget_category_add(p_company uuid, p_name text, p_side text)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_id uuid;
begin
  if p_company is null or not (p_company = any (public.erp_visible_company_ids()))
     or not public.erp_has_perm('budget-planning', 'edit') then
    raise exception 'You do not have the right to change the budget.' using errcode = '42501';
  end if;
  if char_length(v_name) not between 2 and 60 or btrim(public.budget_words(v_name)) = '' then
    raise exception 'Write a category name of 2 to 60 letters.' using errcode = '22023';
  end if;
  if p_side is null or p_side not in ('INCOME', 'EXPENSE') then raise exception 'Choose Income or Expense.' using errcode = '22023'; end if;
  if public.budget_words(v_name) in (select public.budget_words(d) from unnest(array['Sales Revenue', 'Other Income', 'Cost of Materials Consumed',
       'Changes in Inventories of Finished Goods', 'Direct Expenses', 'Salaries & Wages', 'Power & Fuel', 'Repairs & Maintenance',
       'Depreciation', 'Other Expenses']) d) then
    raise exception 'The category "%" is already there.', v_name using errcode = '23505';
  end if;
  insert into public.budget_categories (company_id, name, side, created_by) values (p_company, v_name, p_side, auth.uid())
  on conflict do nothing returning id into v_id;
  if v_id is null then raise exception 'The category "%" is already there.', v_name using errcode = '23505'; end if;
  return v_id;
end;
$$;
revoke all on function public.budget_category_add(uuid, text, text) from public, anon;
grant execute on function public.budget_category_add(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------- plans: whose, and on which category
alter table public.budget_plans add column if not exists customer_id text references public.cnc_customers (id) on delete cascade;
alter table public.budget_plans add column if not exists category_id uuid references public.budget_categories (id) on delete cascade;
alter table public.budget_plans alter column account_id drop not null;
alter table public.budget_plans drop constraint if exists budget_plans_one_category;
alter table public.budget_plans add constraint budget_plans_one_category check (num_nonnulls(account_id, category_id) = 1);
-- one amount per company, month, customer (or company-wide) and category
create unique index if not exists budget_plans_line on public.budget_plans (company_id, month, (coalesce(customer_id, '')), (coalesce(account_id, category_id)));
alter table public.budget_plans drop constraint if exists budget_plans_once;
create index if not exists budget_plans_customer_idx on public.budget_plans (customer_id) where customer_id is not null;
create index if not exists budget_plans_category_idx on public.budget_plans (category_id) where category_id is not null;

drop policy if exists budget_plans_select on public.budget_plans;
create policy budget_plans_select on public.budget_plans for select to authenticated
  using (customer_id is null and company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('budget-planning', 'view'));

do $$
begin
  if to_regprocedure('public.erp_audit_row()') is not null then
    execute 'drop trigger if exists erp_audit on public.budget_categories';
    execute 'create trigger erp_audit after insert or update or delete on public.budget_categories for each row execute function public.erp_audit_row()';
  end if;
end $$;

-- The customers of the company, each name once: a customer entered twice is one line, the one that already has a plan first.
create or replace function public.budget_customers(p_company uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_company is null or not (p_company = any (public.erp_visible_company_ids()))
     or not public.erp_has_perm('budget-planning', 'view') then
    raise exception 'You do not have the right to see the budget.' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by lower(x.name)), '[]'::jsonb)
            from (select distinct on (public.budget_name(c.name)) c.id, btrim(c.name) as name from public.cnc_customers c
                   where c.company_id = p_company and btrim(coalesce(c.name, '')) <> ''
                   order by public.budget_name(c.name), exists (select 1 from public.budget_plans b where b.customer_id = c.id) desc, c.created_at, c.id) x);
end;
$$;
revoke all on function public.budget_customers(uuid) from public, anon;
grant execute on function public.budget_customers(uuid) to authenticated;

create or replace function public.budget_lines(p_company uuid, p_months date[], p_customer text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_company is null or not (p_company = any (public.erp_visible_company_ids()))
     or not public.erp_has_perm('budget-planning', 'view') then
    raise exception 'You do not have the right to see the budget.' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('account_id', b.account_id, 'category_id', b.category_id, 'month', to_char(b.month, 'YYYY-MM'),
                                                       'amount', b.amount::text, 'note', b.note) order by b.month, b.id), '[]'::jsonb)
            from public.budget_plans b
           where b.company_id = p_company and b.month = any (p_months) and b.customer_id is not distinct from p_customer);
end;
$$;
revoke all on function public.budget_lines(uuid, date[], text) from public, anon;
grant execute on function public.budget_lines(uuid, date[], text) to authenticated;

-- Saves the changed lines of one month of one plan, all or none:
-- [{ "account_id": "..." or "category_id": "...", "amount": "1500.00" | null, "note": "..." }]. No amount takes the line out.
create or replace function public.budget_plan_save(p_company uuid, p_month date, p_lines jsonb, p_customer text default null)
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare
  r record;
  n integer := 0;
begin
  if p_company is null or not (p_company = any (public.erp_visible_company_ids()))
     or not public.erp_has_perm('budget-planning', 'edit') then
    raise exception 'You do not have the right to change the budget.' using errcode = '42501';
  end if;
  if p_month is null or extract(day from p_month) <> 1 then raise exception 'Choose a month.' using errcode = '22023'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' then raise exception 'Nothing to save.' using errcode = '22023'; end if;
  if p_customer is not null and not exists (select 1 from public.cnc_customers c where c.id = p_customer and c.company_id = p_company) then
    raise exception 'Choose a customer of this company.' using errcode = '22023';
  end if;

  for r in select l.account_id, l.category_id, l.amount, nullif(btrim(l.note), '') as note
             from jsonb_to_recordset(p_lines) as l (account_id uuid, category_id uuid, amount numeric, note text) loop
    if num_nonnulls(r.account_id, r.category_id) <> 1 then raise exception 'Choose a category.' using errcode = '22023'; end if;
    if r.account_id is not null and not exists (select 1 from public.chart_of_accounts a
                    where a.id = r.account_id and a.company_id = p_company and not a.is_group and a.account_type in ('INCOME', 'EXPENSE')) then
      raise exception 'Only an Income or Expense account of this company can be planned.' using errcode = '22023';
    end if;
    if r.category_id is not null and not exists (select 1 from public.budget_categories c where c.id = r.category_id and c.company_id = p_company) then
      raise exception 'Choose a category of this company.' using errcode = '22023';
    end if;
    if r.amount is null then
      delete from public.budget_plans where company_id = p_company and month = p_month and customer_id is not distinct from p_customer
         and account_id is not distinct from r.account_id and category_id is not distinct from r.category_id;
    else
      insert into public.budget_plans as b (company_id, month, customer_id, account_id, category_id, amount, note, updated_by)
      values (p_company, p_month, p_customer, r.account_id, r.category_id, r.amount, r.note, auth.uid())
      on conflict (company_id, month, (coalesce(customer_id, '')), (coalesce(account_id, category_id)))
      do update set amount = excluded.amount, note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.budget_plan_save(uuid, date, jsonb, text) from public, anon;
grant execute on function public.budget_plan_save(uuid, date, jsonb, text) to authenticated;

-- an installed app of an older version still saves its company-wide plan through this name
create or replace function public.budget_save(p_company uuid, p_month date, p_lines jsonb)
returns integer language sql volatile security definer set search_path = ''
as $$ select public.budget_plan_save(p_company, p_month, p_lines, null) $$;
revoke all on function public.budget_save(uuid, date, jsonb) from public, anon;
grant execute on function public.budget_save(uuid, date, jsonb) to authenticated;

-- ---------------------------------------------------------------- the actual figures of a month
create or replace function public.budget_figures(p_company uuid, p_month date, p_customer text default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_to date := (p_month + interval '1 month')::date;
  v_staff numeric := 0;
  v_staff_n integer := 0;
  v_out jsonb;
  v_name text;
begin
  if p_company is null or not (p_company = any (public.erp_visible_company_ids()))
     or not public.erp_has_perm('budget-planning', 'view') then
    raise exception 'You do not have the right to see the budget.' using errcode = '42501';
  end if;
  if p_month is null or extract(day from p_month) <> 1 then raise exception 'Choose a month.' using errcode = '22023'; end if;
  if p_customer is not null then
    select public.budget_name(c.name) into v_name from public.cnc_customers c where c.id = p_customer and c.company_id = p_company;
    if coalesce(v_name, '') = '' then raise exception 'Choose a customer of this company.' using errcode = '22023'; end if;
  end if;

  -- AI Attendance: for each person the salary sheet of the month or the payments entered for it, whichever is more
  if p_customer is null and to_regclass('public.bi_attendance_payouts') is not null and to_regclass('public.bi_attendance_financial_entries') is not null then
    execute $q$
      with sheet as (
        select employee_id, sum(case when p.amount ~ '^\d+(\.\d+)?$' then p.amount::numeric else 0 end) as amount from (
          select employee_id, coalesce(nullif(doc ->> 'total_earnings', ''), doc ->> 'net_salary', '0') as amount,
                 case when doc ->> 'cycle' ~ '^\d{4}-\d{2}' then left(doc ->> 'cycle', 7) else left(coalesce(doc ->> 'disbursed_at', created_at::text), 7) end as month
            from public.bi_attendance_payouts where company_id = $1 and upper(coalesce(doc ->> 'status', 'PAID')) = 'PAID') p
         where p.month = $2 group by employee_id),
      paid as (
        select employee_id, sum(case when doc ->> 'amount' ~ '^\d+(\.\d+)?$' then (doc ->> 'amount')::numeric else 0 end) as amount
          from public.bi_attendance_financial_entries
         where company_id = $1 and upper(coalesce(doc ->> 'type', doc ->> 'payment_type', '')) in ('SALARY', 'BONUS', 'INCENTIVE')
           and (case when doc ->> 'cycle' ~ '^\d{4}-\d{2}' then left(doc ->> 'cycle', 7)
                     else left(coalesce(doc ->> 'date', doc ->> 'payment_date', created_at::text), 7) end) = $2
         group by employee_id)
      select coalesce(round(sum(greatest(coalesce(s.amount, 0), coalesce(p.amount, 0))), 2), 0), count(*)
        from sheet s full join paid p on p.employee_id = s.employee_id
    $q$ into v_staff, v_staff_n using p_company, to_char(p_month, 'YYYY-MM');
  end if;

  with recursive
  -- ------------------------------------------------ every Income / Expense account belongs to one category
  own as (  -- the company's own categories
    select 'c:' || c.id as key, c.side, c.id as category_id, c.name, public.budget_words(c.name) as words, public.budget_kind(c.name) as kind
      from public.budget_categories c where c.company_id = p_company),
  cats(key, side, ord, category_id, name) as (
    select d.key, d.side, d.ord, null::uuid, null::text from (values
    ('sales', 'INCOME', 1), ('other_income', 'INCOME', 2), ('materials', 'EXPENSE', 3), ('inventory', 'EXPENSE', 4), ('direct', 'EXPENSE', 5),
    ('salaries', 'EXPENSE', 6), ('power', 'EXPENSE', 7), ('repairs', 'EXPENSE', 8), ('depreciation', 'EXPENSE', 9), ('other', 'EXPENSE', 10)) as d (key, side, ord)
    union all select key, side, 11, category_id, name from own),
  said as (
    select a.id, a.parent_id, a.account_type, a.is_group, a.code, a.system_key, a.status,
           -- a ledger with the name of an own category belongs to it (never the standard ledgers of the ten categories)
           case when o.key is not null then o.key
                when a.account_type = 'INCOME' then case when a.system_key = 'SALES' then 'sales' end
                when a.system_key = 'MATERIAL_CONSUMED' then 'materials'
                when a.system_key in ('INVENTORY_CHANGE', 'STOCK_ADJUSTMENT') then 'inventory'
                when a.system_key = 'DEPRECIATION' then 'depreciation'
                when a.system_key = 'COMPANY_EXPENSES' then 'other'
                else coalesce(public.budget_kind(a.name), case a.code when '5200' then 'direct' when '5300' then 'salaries'
                                when '5400' then 'power' when '5500' then 'repairs' when '5900' then 'other' end) end as key
      from public.chart_of_accounts a
      left join own o on o.side = a.account_type and o.words = public.budget_words(a.name) and a.system_key is null
                     and a.code not in ('4200', '5200', '5300', '5400', '5500', '5900')
     where a.company_id = p_company and a.account_type in ('INCOME', 'EXPENSE')),
  tree as (  -- an account that does not say it itself follows the account it is under
    select s.id, s.key, s.account_type, s.is_group, s.code, s.system_key, s.status from said s
     where s.parent_id is null or not exists (select 1 from said p where p.id = s.parent_id)
    union all
    select s.id, coalesce(s.key, t.key), s.account_type, s.is_group, s.code, s.system_key, s.status from said s join tree t on t.id = s.parent_id),
  accounts as (
    select id, coalesce(key, case account_type when 'INCOME' then 'other_income' else 'other' end) as key, account_type as side, is_group, code, system_key, status from tree),
  -- ------------------------------------------------ bills: Inward > EXPENSES and SERVICE PURCHASE
  inward as (
    select i.id::text as id, upper(btrim(i.category)) as category, lower(btrim(coalesce(i.party_name, ''))) as party,
           coalesce(i.inward_date::date, i.created_at::date) as day, coalesce(nullif(btrim(i.reference_no), ''), i.id::text) as ref,
           coalesce(i.petty_cash, false) as petty, concat_ws(' ', i.product_name, i.part_name, i.remarks) as what,
           coalesce(i.gst_percent, 0)::numeric as gst,
           coalesce(i.total_amount::numeric, coalesce(i.quantity, 0)::numeric * coalesce(i.price, 0)::numeric
             * (1 - coalesce(i.discount_percent, 0)::numeric / 100) * (1 + coalesce(i.gst_percent, 0)::numeric / 100)) as total
      from public.cnc_inwards i
     where i.company_id = p_company and upper(btrim(coalesce(i.category, ''))) in ('EXPENSES', 'SERVICE PURCHASE')
       and lower(btrim(coalesce(i.status, ''))) not in ('deleted', 'cancelled', 'canceled', 'rejected', 'draft')),
  bills as (
    select party, round(sum(total), 2) as amount, day from inward
     where party <> '' and not petty group by party, day, ref, category),
  -- ------------------------------------------------ money paid out: is it the payment of one of those bills?
  paid as (
    select b.id::text as id, lower(btrim(coalesce(b.party_name, ''))) as party, round(b.amount, 2) as amount, b.txn_date as day,
           row_number() over (partition by lower(btrim(coalesce(b.party_name, ''))), round(b.amount, 2) order by b.txn_date, b.created_at, b.id) as nth
      from public.cnc_bank_transactions b
     where b.company_id = p_company and b.direction = 'OUT' and b.status <> 'Cancelled' and b.transfer_group is null),
  settles as (
    select p.id from paid p where p.party <> '' and p.day >= p_month and p.day < v_to
       and p.nth <= (select count(*) from bills b where b.party = p.party and b.amount = p.amount and b.day <= p.day)),
  -- ------------------------------------------------ the four sources
  lines as (
    select a.key, 'books'::text as source, case when a.side = 'INCOME' then l.credit - l.debit else l.debit - l.credit end as amount,
           e.id::text as doc
      from public.journal_entry_lines l
      join public.journal_entries e on e.id = l.journal_entry_id
      join accounts a on a.id = l.account_id
     where p_customer is null and e.company_id = p_company and l.company_id = p_company and e.entry_date >= p_month and e.entry_date < v_to
       and coalesce(e.source_type, '') <> 'inward_expense'   -- these come from the bill itself, without its GST
       and not (coalesce(e.source_type, '') = 'bank_txn' and exists (select 1 from settles s where s.id = e.source_id))
    union all
    -- one customer: what the books hold of that customer's invoices and credit notes. The name on the invoice says whose it
    -- is; the customer link is used when that name is no longer in the customer list. So one invoice never counts for two.
    select a.key, 'books', l.credit - l.debit, e.id::text
      from public.journal_entries e
      join public.journal_entry_lines l on l.journal_entry_id = e.id
      join accounts a on a.id = l.account_id and a.side = 'INCOME'
      join public.cnc_invoices v on v.id::text = e.source_id and v.company_id = p_company
      left join public.cnc_customers c on c.id::text = v.customer_id::text and c.company_id = p_company
     where p_customer is not null and e.company_id = p_company and l.company_id = p_company and e.source_type = 'invoice'
       and e.entry_date >= p_month and e.entry_date < v_to
       and v_name = case when exists (select 1 from public.cnc_customers x where x.company_id = p_company and public.budget_name(x.name) = public.budget_name(v.customer_name))
                         then public.budget_name(v.customer_name) else coalesce(public.budget_name(c.name), public.budget_name(v.customer_name)) end
    union all
    select case when o.key is not null then o.key
                when i.category = 'SERVICE PURCHASE' then coalesce(nullif(public.budget_kind(i.what), 'depreciation'), 'direct')
                else coalesce(nullif(public.budget_kind(i.what), 'depreciation'), 'other') end,
           'bills', round(i.total / (1 + greatest(i.gst, 0) / 100), 2), i.id
      from inward i
      left join lateral (select w.key from own w where w.side = 'EXPENSE' and public.budget_words(i.what) like '%' || w.words || '%'
                          order by length(w.words) desc, w.key limit 1) o on true
     where p_customer is null and i.day >= p_month and i.day < v_to
    union all
    select t.key, 'bank', case when (t.key = 'other_income' or exists (select 1 from own w where w.key = t.key and w.side = 'INCOME')) = (t.direction = 'IN') then t.amount else -t.amount end, t.id
      from (select b.id::text as id, b.direction, round(b.amount, 2) as amount,
                   case when k.type ~* '^(customer|supplier|internal|personal|others?|unknown)$' then null
                        when o.key is not null then o.key
                        when b.direction = 'IN' and k.type ~* '\y(other income|interest|commission|scrap)\y' then 'other_income'
                        when public.budget_kind(k.type) is not null then nullif(public.budget_kind(k.type), 'depreciation')
                        when k.type ~* '\y(rent|expenses?)\y' then 'other' end as key
              from public.cnc_bank_transactions b
              cross join lateral (select btrim(case
                  when b.kind not in ('Receipt', 'Payment', 'Contra', 'Cash Receipt', 'Cash Payment') then b.kind
                  else coalesce(substring(b.description from '^\s*([A-Za-z][A-Za-z &]{1,29}?)\s*[-:–—]\s'), '') end) as type) k
              left join lateral (select w.key from own w where public.budget_words(k.type) like '%' || w.words || '%'
                                  order by length(w.words) desc, w.key limit 1) o on true
             where p_customer is null and b.company_id = p_company and b.contra_account_id is null and b.transfer_group is null and b.invoice_id is null
               and b.status <> 'Cancelled' and b.txn_date >= p_month and b.txn_date < v_to) t
     where t.key is not null and not exists (select 1 from settles s where s.id = t.id)),
  found as (select key, source, round(sum(amount), 2) as amount, count(distinct doc)::int as n from lines where amount <> 0 group by key, source),
  staff as (select v_staff - coalesce((select sum(amount) from found where key = 'salaries' or key in (select w.key from own w where w.kind = 'salaries')), 0) as more),
  every as (
    select key, source, amount, n from found
    union all
    select 'salaries', 'attendance', s.more, v_staff_n from staff s where v_staff > 0 and s.more > 0)
  select jsonb_agg(jsonb_build_object(
           'key', c.key, 'side', c.side, 'category_id', c.category_id, 'name', c.name,
           -- BI records only the sales of one customer, not the expenses
           'known', p_customer is null or c.key = 'sales',
           -- where the plan of this category is kept: its standard account, or else the first one of the category
           'account_id', (select a.id from accounts a where a.key = c.key and not a.is_group
                           order by (a.status = 'Active') desc, (a.system_key is not null and a.system_key not in ('STOCK_ADJUSTMENT', 'COMPANY_EXPENSES')) desc,
                                    (a.code in ('4200', '5200', '5300', '5400', '5500', '5900')) desc, a.code, a.id limit 1),
           'account_ids', (select coalesce(jsonb_agg(a.id), '[]'::jsonb) from accounts a where a.key = c.key and not a.is_group),
           'amount', (select coalesce(sum(e.amount), 0)::text from every e where e.key = c.key),
           'entries', (select coalesce(sum(e.n), 0) from every e where e.key = c.key),
           'sources', (select coalesce(jsonb_agg(jsonb_build_object('from', e.source, 'amount', e.amount::text, 'entries', e.n) order by e.source), '[]'::jsonb)
                         from every e where e.key = c.key)) order by c.ord, lower(c.name), c.key)
    into v_out from cats c;
  return v_out;
end;
$$;
revoke all on function public.budget_figures(uuid, date, text) from public, anon;
grant execute on function public.budget_figures(uuid, date, text) to authenticated;

commit;

notify pgrst, 'reload schema';

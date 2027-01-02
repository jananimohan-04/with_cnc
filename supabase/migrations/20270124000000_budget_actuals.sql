-- Budget Planning: the actual income and expenses of one month in the ten categories of the plan, read from what BI
-- already holds. Nothing is stored and no existing table or function is changed. The plans stay in budget_plans.
--
-- budget_actuals(company, month) -> [{ "key", "account_id", "account_ids", "amount", "entries", "sources": [{"from","amount","entries"}] }]
--
--   books       every posted journal line on an Income / Expense account (invoices without GST, credit notes as minus,
--               stock issues, petty cash, manual vouchers). Draft, proforma, quotation and cancelled documents have no line.
--   bank        money booked in Bank Entry under a type such as SALARY, EB BILL or RENT that has no ledger: the books
--               keep it as a supplier payment, so Profit & Loss does not show it.
--   bills       Inward > EXPENSES (without GST, put in its category by its name) and Inward > SERVICE PURCHASE (without
--               GST, Direct Expenses; the books do not have these at all).
--   attendance  salaries paid in AI Attendance, only when they are more than the salaries already found above.
--
-- Nothing is counted twice: a bank payment of a bill that is already counted (same party, same amount) is left out.
-- GOODS PURCHASE, purchase orders, goods receipts, sales orders and delivery challans are not counted: material becomes
-- an expense when it is issued from stock.
--
-- Rights: Finance > Budget Planning > View, for the person's own company only. Safe to run more than once.
begin;

-- The category a name speaks of: a ledger account, a bank type or the name of an expense. Null = it does not say.
create or replace function public.budget_kind(p_name text)
returns text language sql immutable set search_path = ''
as $$
  select case
    when p_name ~* '\ydepreciation\y' then 'depreciation'
    when p_name ~* '\y(repairs?|maintenance|amc|servicing)\y' then 'repairs'
    when p_name ~* '\y(salary|salaries|wages?|payroll|stipend)\y' then 'salaries'
    when p_name ~* '\y(electricity|eb|tneb|tangedco|fuel|diesel|petrol)\y|\ypower\s+(bill|charges?)\y|\ycurrent\s+bill\y' then 'power'
    when p_name ~* '\ydirect\s+(expenses?|costs?)\y|\yjob\s*-?\s*works?\y|\ysub\s*-?\s*contract' then 'direct'
  end
$$;
revoke all on function public.budget_kind(text) from public, anon, authenticated;

create or replace function public.budget_actuals(p_company uuid, p_month date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_to date := (p_month + interval '1 month')::date;
  v_staff numeric := 0;
  v_staff_n integer := 0;
  v_out jsonb;
begin
  if p_company is null or not (p_company = any (public.erp_visible_company_ids()))
     or not public.erp_has_perm('budget-planning', 'view') then
    raise exception 'You do not have the right to see the budget.' using errcode = '42501';
  end if;
  if p_month is null or extract(day from p_month) <> 1 then raise exception 'Choose a month.' using errcode = '22023'; end if;

  -- AI Attendance: for each person the salary sheet of the month or the payments entered for it, whichever is more
  if to_regclass('public.bi_attendance_payouts') is not null and to_regclass('public.bi_attendance_financial_entries') is not null then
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
  cats(key, side, ord) as (values
    ('sales', 'INCOME', 1), ('other_income', 'INCOME', 2), ('materials', 'EXPENSE', 3), ('inventory', 'EXPENSE', 4), ('direct', 'EXPENSE', 5),
    ('salaries', 'EXPENSE', 6), ('power', 'EXPENSE', 7), ('repairs', 'EXPENSE', 8), ('depreciation', 'EXPENSE', 9), ('other', 'EXPENSE', 10)),
  said as (
    select a.id, a.parent_id, a.account_type, a.is_group, a.code, a.system_key, a.status,
           case when a.account_type = 'INCOME' then case when a.system_key = 'SALES' then 'sales' end
                when a.system_key = 'MATERIAL_CONSUMED' then 'materials'
                when a.system_key in ('INVENTORY_CHANGE', 'STOCK_ADJUSTMENT') then 'inventory'
                when a.system_key = 'DEPRECIATION' then 'depreciation'
                when a.system_key = 'COMPANY_EXPENSES' then 'other'
                else coalesce(public.budget_kind(a.name), case a.code when '5200' then 'direct' when '5300' then 'salaries'
                                when '5400' then 'power' when '5500' then 'repairs' when '5900' then 'other' end) end as key
      from public.chart_of_accounts a where a.company_id = p_company and a.account_type in ('INCOME', 'EXPENSE')),
  tree as (  -- an account that does not say it itself follows the account it is under
    select s.id, s.key, s.account_type, s.is_group, s.code, s.system_key, s.status from said s
     where s.parent_id is null or not exists (select 1 from said p where p.id = s.parent_id)
    union all
    select s.id, coalesce(s.key, t.key), s.account_type, s.is_group, s.code, s.system_key, s.status from said s join tree t on t.id = s.parent_id),
  accounts as (
    select id, coalesce(key, case account_type when 'INCOME' then 'other_income' else 'other' end) as key, is_group, code, system_key, status from tree),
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
    select a.key, 'books'::text as source, case when a.key in ('sales', 'other_income') then l.credit - l.debit else l.debit - l.credit end as amount,
           e.id::text as doc
      from public.journal_entry_lines l
      join public.journal_entries e on e.id = l.journal_entry_id
      join accounts a on a.id = l.account_id
     where e.company_id = p_company and l.company_id = p_company and e.entry_date >= p_month and e.entry_date < v_to
       and coalesce(e.source_type, '') <> 'inward_expense'   -- these come from the bill itself, without its GST
       and not (coalesce(e.source_type, '') = 'bank_txn' and exists (select 1 from settles s where s.id = e.source_id))
    union all
    select case when i.category = 'SERVICE PURCHASE' then coalesce(nullif(public.budget_kind(i.what), 'depreciation'), 'direct')
                else coalesce(nullif(public.budget_kind(i.what), 'depreciation'), 'other') end,
           'bills', round(i.total / (1 + greatest(i.gst, 0) / 100), 2), i.id
      from inward i where i.day >= p_month and i.day < v_to
    union all
    select t.key, 'bank', case when (t.key = 'other_income') = (t.direction = 'IN') then t.amount else -t.amount end, t.id
      from (select b.id::text as id, b.direction, round(b.amount, 2) as amount,
                   case when k.type ~* '^(customer|supplier|internal|personal|others?|unknown)$' then null
                        when b.direction = 'IN' and k.type ~* '\y(other income|interest|commission|scrap)\y' then 'other_income'
                        when public.budget_kind(k.type) is not null then nullif(public.budget_kind(k.type), 'depreciation')
                        when k.type ~* '\y(rent|expenses?)\y' then 'other' end as key
              from public.cnc_bank_transactions b
              cross join lateral (select btrim(case
                  when b.kind not in ('Receipt', 'Payment', 'Contra', 'Cash Receipt', 'Cash Payment') then b.kind
                  else coalesce(substring(b.description from '^\s*([A-Za-z][A-Za-z &]{1,29}?)\s*[-:–—]\s'), '') end) as type) k
             where b.company_id = p_company and b.contra_account_id is null and b.transfer_group is null and b.invoice_id is null
               and b.status <> 'Cancelled' and b.txn_date >= p_month and b.txn_date < v_to) t
     where t.key is not null and not exists (select 1 from settles s where s.id = t.id)),
  found as (select key, source, round(sum(amount), 2) as amount, count(distinct doc)::int as n from lines where amount <> 0 group by key, source),
  staff as (select v_staff - coalesce((select sum(amount) from found where key = 'salaries'), 0) as more),
  every as (
    select key, source, amount, n from found
    union all
    select 'salaries', 'attendance', s.more, v_staff_n from staff s where v_staff > 0 and s.more > 0)
  select jsonb_agg(jsonb_build_object(
           'key', c.key, 'side', c.side,
           -- where the plan of this category is kept: its standard account, or else the first one of the category
           'account_id', (select a.id from accounts a where a.key = c.key and not a.is_group
                           order by (a.status = 'Active') desc, (a.system_key is not null and a.system_key not in ('STOCK_ADJUSTMENT', 'COMPANY_EXPENSES')) desc,
                                    (a.code in ('4200', '5200', '5300', '5400', '5500', '5900')) desc, a.code, a.id limit 1),
           'account_ids', (select coalesce(jsonb_agg(a.id), '[]'::jsonb) from accounts a where a.key = c.key and not a.is_group),
           'amount', (select coalesce(sum(e.amount), 0)::text from every e where e.key = c.key),
           'entries', (select coalesce(sum(e.n), 0) from every e where e.key = c.key),
           'sources', (select coalesce(jsonb_agg(jsonb_build_object('from', e.source, 'amount', e.amount::text, 'entries', e.n) order by e.source), '[]'::jsonb)
                         from every e where e.key = c.key)) order by c.ord)
    into v_out from cats c;
  return v_out;
end;
$$;
revoke all on function public.budget_actuals(uuid, date) from public, anon;
grant execute on function public.budget_actuals(uuid, date) to authenticated;

commit;

notify pgrst, 'reload schema';

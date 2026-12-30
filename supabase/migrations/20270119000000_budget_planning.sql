-- Budget Planning (Finance): what a company plans to earn and spend in a month, one amount per Income / Expense
-- account. The actual figures are not stored here: they are read from the books (erp_profit_and_loss).
-- Safe to run more than once. Nothing existing is changed.
--
-- Rights in Access Management: Finance > Budget Planning (budget-planning), with View / Edit / Export.
-- Company admins and Super Admins always have it. Other people see nothing until it is given to them.

create table if not exists public.budget_plans (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  -- the first day of the month
  month       date not null,
  account_id  uuid not null references public.chart_of_accounts (id) on delete cascade,
  amount      numeric(16, 2) not null,
  note        text,
  updated_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint budget_plans_once unique (company_id, month, account_id),
  constraint budget_plans_month check (extract(day from month) = 1),
  constraint budget_plans_amount check (amount >= 0),
  constraint budget_plans_note check (note is null or char_length(note) <= 300)
);
create index if not exists budget_plans_account_idx on public.budget_plans (account_id);

alter table public.budget_plans enable row level security;
revoke all on public.budget_plans from anon, authenticated;
grant select on public.budget_plans to authenticated;
drop policy if exists budget_plans_select on public.budget_plans;
create policy budget_plans_select on public.budget_plans for select to authenticated
  using (company_id = any (public.erp_visible_company_ids()) and public.erp_has_perm('budget-planning', 'view'));

-- Audit Logs: who planned or changed what
do $$
begin
  if to_regprocedure('public.erp_audit_row()') is not null then
    execute 'drop trigger if exists erp_audit on public.budget_plans';
    execute 'create trigger erp_audit after insert or update or delete on public.budget_plans for each row execute function public.erp_audit_row()';
  end if;
end $$;

-- Saves the changed lines of one month, all or none: [{ "account_id": "...", "amount": "1500.00" | null, "note": "..." }].
-- No amount takes the line out of the plan. Lines that are not sent stay as they are.
create or replace function public.budget_save(p_company uuid, p_month date, p_lines jsonb)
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

  for r in select l.account_id, l.amount, nullif(btrim(l.note), '') as note
             from jsonb_to_recordset(p_lines) as l (account_id uuid, amount numeric, note text) loop
    if not exists (select 1 from public.chart_of_accounts a
                    where a.id = r.account_id and a.company_id = p_company and not a.is_group
                      and a.account_type in ('INCOME', 'EXPENSE')) then
      raise exception 'Only an Income or Expense account of this company can be planned.' using errcode = '22023';
    end if;
    if r.amount is null then
      delete from public.budget_plans where company_id = p_company and month = p_month and account_id = r.account_id;
    else
      insert into public.budget_plans as b (company_id, month, account_id, amount, note, updated_by)
      values (p_company, p_month, r.account_id, r.amount, r.note, auth.uid())
      on conflict (company_id, month, account_id)
      do update set amount = excluded.amount, note = excluded.note, updated_by = excluded.updated_by, updated_at = now();
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function public.budget_save(uuid, date, jsonb) from public, anon;
grant execute on function public.budget_save(uuid, date, jsonb) to authenticated;

notify pgrst, 'reload schema';

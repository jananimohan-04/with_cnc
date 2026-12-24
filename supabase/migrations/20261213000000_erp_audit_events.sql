-- Audit Logs page, "System & Security Audit" tab + call recordings for the "Call & Video Communications Audit" tab.
--
-- 1. erp_audit_events: one row per security / data event, written only by triggers (nobody can insert, edit or delete
--    rows from the app). Recorded:
--      - sign-ins (company_users.last_login_at, at most one every 30 minutes per person)
--      - company switches by the Super Admin / support team (company_users.active_company_id)
--      - users added / removed, role and status changes, other user edits
--      - menu access changes (user_module_permissions)
--      - companies added / changed / removed
--      - add / change / delete of the main business records (enquiries, quotations, orders, DCs, invoices, inwards,
--        purchase orders, customers, suppliers, parts, journal entries ...)
--    Admins (Super Admin, Company Admin) can read the events of the companies they can see.
-- 2. Storage bucket "call-recordings" (private): BI Chat call recordings, one folder per company.

create table if not exists public.erp_audit_events (
  id           bigserial primary key,
  created_at   timestamptz not null default now(),
  company_id   uuid,
  actor_id     uuid,
  actor_name   text,    
  actor_email  text,
  category     text not null,          -- auth | admin | record
  action       text not null,          -- login | company_switch | user_added | role_change | status_change | user_updated
                                       -- | user_removed | access_change | insert | update | delete
  entity       text,                   -- table name
  record_id    text,
  record_label text,
  summary      text,
  changes      jsonb
);

create index if not exists erp_audit_events_company_idx on public.erp_audit_events (company_id, created_at desc);
create index if not exists erp_audit_events_created_idx on public.erp_audit_events (created_at desc);

alter table public.erp_audit_events enable row level security;

drop policy if exists erp_audit_events_read on public.erp_audit_events;
create policy erp_audit_events_read on public.erp_audit_events for select to authenticated
  using (
    (public.erp_current_user()).role in ('SUPER_ADMIN', 'COMPANY_ADMIN')
    and (
      company_id = any (public.erp_visible_company_ids())
      or (company_id is null and (public.erp_current_user()).role = 'SUPER_ADMIN')
    )
  );
-- no insert / update / delete policies: only the trigger below writes here

create or replace function public.erp_audit_row()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new  jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_old  jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  r      jsonb := coalesce(v_new, v_old);
  u      public.company_users;
  v_changes jsonb;
  v_company uuid;
  v_label   text;
  v_action  text := lower(tg_op);
  v_cat     text := 'record';
  v_summary text;
  v_name    text;
  noise     text[] := array['updated_at', 'created_at', 'last_seen_at', 'last_login_at', 'search_vector'];
begin
  begin
    u := public.erp_current_user();
  exception when others then
    u := null;
  end;

  if tg_op = 'UPDATE' then
    select jsonb_object_agg(n.key, jsonb_build_object('from', v_old -> n.key, 'to', n.value))
      into v_changes
      from jsonb_each(v_new) n
     where not (n.key = any (noise))
       and (v_old -> n.key) is distinct from n.value;
  end if;

  v_label := coalesce(
    r ->> 'invoice_no', r ->> 'order_no', r ->> 'quote_no', r ->> 'quotation_no', r ->> 'enquiry_no',
    r ->> 'delivery_no', r ->> 'inward_no', r ->> 'po_no', r ->> 'grn_no', r ->> 'entry_no', r ->> 'job_card_no',
    r ->> 'company_name', r ->> 'full_name', r ->> 'name', r ->> 'part_name', r ->> 'customer_name',
    r ->> 'email', r ->> 'module_key', r ->> 'id');

  v_company := case when tg_table_name = 'companies' then (r ->> 'id')::uuid
                    else nullif(r ->> 'company_id', '')::uuid end;

  -- ---- people: sign-in, company switch, role / status, added / removed -----------------------------------------
  if tg_table_name = 'company_users' then
    v_cat := 'admin';
    if tg_op = 'INSERT' then
      v_action := 'user_added';
      v_summary := format('User %s added as %s', coalesce(nullif(r ->> 'full_name', ''), r ->> 'email'), r ->> 'role');
    elsif tg_op = 'DELETE' then
      v_action := 'user_removed';
      v_summary := format('User %s removed', coalesce(nullif(r ->> 'full_name', ''), r ->> 'email'));
    else
      -- sign-in: last_login_at moved on (the session is re-read on every page load, so 30 minutes apart at most)
      if (v_old ->> 'last_login_at') is distinct from (v_new ->> 'last_login_at')
         and (v_old ->> 'last_login_at' is null
              or (v_new ->> 'last_login_at')::timestamptz > (v_old ->> 'last_login_at')::timestamptz + interval '30 minutes') then
        insert into public.erp_audit_events (company_id, actor_id, actor_name, actor_email, category, action, entity, record_id, record_label, summary)
        values (coalesce(nullif(v_new ->> 'active_company_id', '')::uuid, v_company), (v_new ->> 'id')::uuid,
                nullif(v_new ->> 'full_name', ''), v_new ->> 'email', 'auth', 'login', 'company_users', v_new ->> 'id',
                coalesce(nullif(v_new ->> 'full_name', ''), v_new ->> 'email'),
                format('%s signed in', coalesce(nullif(v_new ->> 'full_name', ''), v_new ->> 'email')));
      end if;
      if v_changes is null then
        return null;
      end if;
      if v_changes ? 'active_company_id' then
        select c.company_name into v_name from public.companies c where c.id = nullif(v_new ->> 'active_company_id', '')::uuid;
        insert into public.erp_audit_events (company_id, actor_id, actor_name, actor_email, category, action, entity, record_id, record_label, summary)
        values (nullif(v_new ->> 'active_company_id', '')::uuid, (v_new ->> 'id')::uuid, nullif(v_new ->> 'full_name', ''),
                v_new ->> 'email', 'auth', 'company_switch', 'company_users', v_new ->> 'id',
                coalesce(nullif(v_new ->> 'full_name', ''), v_new ->> 'email'),
                format('%s switched to %s', coalesce(nullif(v_new ->> 'full_name', ''), v_new ->> 'email'), coalesce(v_name, 'all companies')));
        v_changes := v_changes - 'active_company_id';
        if v_changes = '{}'::jsonb then
          return null;
        end if;
      end if;
      if v_changes ? 'role' then
        v_action := 'role_change';
        v_summary := format('Role of %s changed from %s to %s', coalesce(nullif(r ->> 'full_name', ''), r ->> 'email'), v_old ->> 'role', v_new ->> 'role');
      elsif v_changes ? 'status' then
        v_action := 'status_change';
        v_summary := format('%s set to %s', coalesce(nullif(r ->> 'full_name', ''), r ->> 'email'), v_new ->> 'status');
      else
        v_action := 'user_updated';
        v_summary := format('User %s changed', coalesce(nullif(r ->> 'full_name', ''), r ->> 'email'));
      end if;
    end if;
    v_company := coalesce(v_company, nullif(r ->> 'active_company_id', '')::uuid);
  elsif tg_table_name = 'user_module_permissions' then
    if tg_op = 'UPDATE' and v_changes is null then
      return null;
    end if;
    v_cat := 'admin';
    v_action := 'access_change';
    v_summary := format('Menu access %s: %s', case tg_op when 'INSERT' then 'given' when 'DELETE' then 'removed' else 'changed' end, v_label);
  elsif tg_table_name = 'companies' then
    if tg_op = 'UPDATE' and v_changes is null then
      return null;
    end if;
    v_cat := 'admin';
    v_summary := format('Company %s %s', v_label, case tg_op when 'INSERT' then 'added' when 'DELETE' then 'removed' else 'changed' end);
  else
    if tg_op = 'UPDATE' and v_changes is null then
      return null;
    end if;
    v_summary := format('%s %s', case tg_op when 'INSERT' then 'Added' when 'DELETE' then 'Deleted' else 'Changed' end, v_label);
  end if;

  insert into public.erp_audit_events (company_id, actor_id, actor_name, actor_email, category, action, entity, record_id, record_label, summary, changes)
  values (coalesce(v_company, u.active_company_id, u.company_id), u.id, nullif(u.full_name, ''), u.email, v_cat, v_action,
          tg_table_name, r ->> 'id', v_label, v_summary, v_changes);
  return null;
exception when others then
  -- auditing must never stop the change itself
  return null;
end;
$$;

-- Attach to every audited table that exists in this database.
do $$
declare
  t text;
begin
  foreach t in array array[
    'company_users', 'companies', 'user_module_permissions',
    'cnc_customers', 'cnc_suppliers', 'cnc_enquiries', 'cnc_quotations', 'cnc_sales_orders', 'cnc_deliveries',
    'cnc_invoices', 'cnc_inwards', 'cnc_purchase_orders', 'cnc_goods_receipts', 'cnc_parts', 'cnc_job_cards',
    'cnc_work_orders', 'cnc_machines', 'cnc_processes', 'cnc_warehouses', 'cnc_bank_transactions',
    'journal_entries', 'chart_of_accounts', 'financial_years', 'company_email_accounts'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists erp_audit on public.%I', t);
      execute format('create trigger erp_audit after insert or update or delete on public.%I for each row execute function public.erp_audit_row()', t);
    end if;
  end loop;
end $$;

-- ---- call recordings ----------------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('call-recordings', 'call-recordings', false)
on conflict (id) do nothing;

drop policy if exists call_recordings_upload on storage.objects;
create policy call_recordings_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'call-recordings' and (storage.foldername(name))[1] = any (public.erp_visible_company_ids()::text[]));

drop policy if exists call_recordings_read on storage.objects;
create policy call_recordings_read on storage.objects for select to authenticated
  using (bucket_id = 'call-recordings' and (storage.foldername(name))[1] = any (public.erp_visible_company_ids()::text[]));

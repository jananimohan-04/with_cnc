-- "Quotation" as an invoice document type (Invoices page → Type).
--
-- A Quotation is saved in cnc_invoices like a Proforma Invoice and is treated the same way:
--   * no accounting entry (erp_post_invoice),
--   * never counted in sales / outstanding / ageing (erp_invoices_summary),
--   * its own status "Quotation" (erp_invoice_status),
--   * numbered QT-… (erp_save_invoice),
--   * does not count as the one invoice of a delivery (cnc_invoices_no_dup_delivery).
-- Everything else in these functions is unchanged from their latest versions
-- (20260926000000_fix_invoice_round_off.sql, 20261015000000_invoice_handoff_enforcement.sql,
--  20260924010000_financial.sql).
-- Apply: Supabase Dashboard -> SQL Editor -> paste this file -> Run. Safe to run more than once.
begin;

-- ---- 1) allow the new type ----
do $$
declare c record;
begin
  for c in
    select con.conname from pg_constraint con
    join pg_class t on t.oid = con.conrelid join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public' and t.relname = 'cnc_invoices' and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%invoice_type%'
  loop
    execute format('alter table public.cnc_invoices drop constraint %I', c.conname);
  end loop;
end;
$$;
alter table public.cnc_invoices add constraint cnc_invoices_invoice_type_check
  check (invoice_type in ('Sales Invoice', 'Proforma Invoice', 'Credit Note', 'Quotation'));

-- ---- 2) status ----
create or replace function public.erp_invoice_status(p_company uuid, inv public.cnc_invoices)
returns text
language sql stable security definer set search_path = ''
as $$
  select case
    when inv.cancelled then 'Cancelled'
    when inv.invoice_type = 'Credit Note' then 'Credit Note'
    when inv.invoice_type = 'Proforma Invoice' then 'Proforma'
    when inv.invoice_type = 'Quotation' then 'Quotation'
    when public.erp_invoice_received(p_company, inv.id::text) >= round(coalesce(inv.amount, 0), 2) and coalesce(inv.amount, 0) > 0 then 'Paid'
    when public.erp_invoice_received(p_company, inv.id::text) > 0 then 'Partially Paid'
    when inv.due_date is not null and inv.due_date < public.erp_today(p_company) then 'Overdue'
    else 'Pending'
  end
$$;

-- ---- 3) no accounting entry for a quotation ----
create or replace function public.erp_post_invoice()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_total numeric;
  v_taxable numeric;
  v_cgst numeric;
  v_sgst numeric;
  v_igst numeric;
  v_sales_credit numeric;
  v_sign int;
  v_date date;
  v_label text;
  v_lines jsonb;
begin
  if tg_op = 'DELETE' then
    delete from public.journal_entries
    where company_id = old.company_id and source_type in ('invoice', 'invoice_receipt') and source_id = old.id::text;
    return old;
  end if;

  -- Proforma invoices and quotations: no accounting entry.
  if new.invoice_type in ('Proforma Invoice', 'Quotation') or new.cancelled then
    perform public.erp_post_system_journal(new.company_id, 'invoice', new.id::text, public.erp_today(new.company_id), 'Sales', null, null, null);
    return new;
  end if;

  v_total := round(coalesce(new.amount, 0), 2);
  v_taxable := round(coalesce(nullif(new.taxable_value, 0), new.basic_value - new.discount_amount, v_total), 2);
  v_cgst := round(coalesce(new.cgst, 0), 2);
  v_sgst := round(coalesce(new.sgst, 0), 2);
  v_igst := round(coalesce(new.igst, 0), 2);
  if v_taxable + v_cgst + v_sgst + v_igst = 0 then v_taxable := v_total; end if;   -- untaxed / legacy invoice
  v_sales_credit := v_total - v_cgst - v_sgst - v_igst;
  v_sign := case when new.invoice_type = 'Credit Note' then -1 else 1 end;
  v_date := coalesce(new.invoice_date::date, new.created_at::date, public.erp_today(new.company_id));
  v_label := coalesce(new.invoice_type, 'Invoice') || ' ' || coalesce(new.invoice_no, '') || coalesce(' — ' || new.customer_name, '');

  v_lines := jsonb_build_array(
    jsonb_build_object('key', 'TRADE_RECEIVABLES', 'debit', v_sign * v_total, 'party', new.customer_name),
    jsonb_build_object('key', 'SALES', 'credit', v_sign * v_sales_credit));
  if v_cgst <> 0 then v_lines := v_lines || jsonb_build_array(jsonb_build_object('key', 'GST_OUTPUT', 'credit', v_sign * v_cgst)); end if;
  if v_sgst <> 0 then v_lines := v_lines || jsonb_build_array(jsonb_build_object('key', 'GST_OUTPUT', 'credit', v_sign * v_sgst)); end if;
  if v_igst <> 0 then v_lines := v_lines || jsonb_build_array(jsonb_build_object('key', 'GST_OUTPUT', 'credit', v_sign * v_igst)); end if;

  perform public.erp_post_system_journal(new.company_id, 'invoice', new.id::text, v_date, 'Sales',
    'Sales: ' || v_label, new.invoice_no, public.erp_normalize_lines(v_lines));
  return new;
end;
$$;

-- ---- 4) save: quotations numbered QT-… ----
create or replace function public.erp_save_invoice(p_invoice jsonb, p_items jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me public.company_users := public.erp_current_user();
  v_company uuid := public.erp_report_company();
  co public.companies;
  v_id text := nullif(p_invoice ->> 'id', '');
  v_existing public.cnc_invoices;
  v_type text := coalesce(nullif(p_invoice ->> 'invoice_type', ''), 'Sales Invoice');
  v_pos text := nullif(p_invoice ->> 'place_of_supply', '');
  v_intra boolean;
  l jsonb;
  n int := 0;
  v_basic numeric := 0; v_disc numeric := 0; v_taxable numeric := 0; v_tax numeric := 0;
  v_line_taxable numeric; v_line_tax numeric; v_rate numeric;
  v_total numeric; v_round numeric; v_no text;
begin
  if me.id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if v_id is null and not public.erp_has_any_perm(array['invoices'], 'create') then
    raise exception 'Invoice create permission is required to create an invoice.' using errcode = '42501';
  end if;
  if v_id is not null and not public.erp_has_any_perm(array['invoices'], 'edit') then
    raise exception 'Invoice edit permission is required to modify an invoice.' using errcode = '42501';
  end if;
  select * into co from public.companies where id = v_company;
  v_intra := v_pos is null or co.state_code is null or v_pos = co.state_code;   -- same state → CGST+SGST, else IGST

  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one line item'; end if;

  if v_id is not null then
    select * into v_existing from public.cnc_invoices where id::text = v_id and company_id = v_company;
    if v_existing.id is null then raise exception 'Invoice not found'; end if;
    if v_existing.cancelled then raise exception 'A cancelled invoice cannot be edited'; end if;
    if public.erp_invoice_received(v_company, v_id) <> 0 then raise exception 'This invoice already has receipts; edit is blocked. Raise a credit note instead.'; end if;
  end if;

  for l in select * from jsonb_array_elements(p_items) loop
    v_rate := coalesce(nullif(l ->> 'gst_rate', '')::numeric, co.default_gst_rate);
    v_line_taxable := round(coalesce((l->>'quantity')::numeric,0) * coalesce((l->>'rate')::numeric,0)
                      * (1 - coalesce(nullif(l->>'discount_pct','')::numeric,0)/100), 2);
    v_line_tax := round(v_line_taxable * v_rate / 100, 2);
    v_basic := v_basic + round(coalesce((l->>'quantity')::numeric,0) * coalesce((l->>'rate')::numeric,0), 2);
    v_taxable := v_taxable + v_line_taxable;
    v_tax := v_tax + v_line_tax;
    n := n + 1;
  end loop;
  v_disc := round(v_basic - v_taxable, 2);
  v_total := v_taxable + v_tax;
  v_round := round(v_total) - v_total;
  v_total := round(v_total);

  v_no := coalesce(nullif(p_invoice ->> 'invoice_no', ''), v_existing.invoice_no,
                   public.erp_next_number(v_company, 'public.cnc_invoices', 'invoice_no',
                     case when v_type = 'Credit Note' then 'CN' when v_type = 'Proforma Invoice' then 'PI'
                          when v_type = 'Quotation' then 'QT' else coalesce(co.invoice_prefix, 'INV') end));

  if v_id is null then
    v_id := public.erp_insert_json('cnc_invoices', jsonb_build_object(
      'company_id', v_company, 'invoice_no', v_no, 'invoice_type', v_type,
      'invoice_date', coalesce(nullif(p_invoice->>'invoice_date','')::date, public.erp_today(v_company)),
      'due_date', nullif(p_invoice->>'due_date','')::date, 'customer_name', p_invoice->>'customer_name',
      'customer_id', nullif(p_invoice->>'customer_id',''), 'customer_gstin', p_invoice->>'customer_gstin',
      'billing_address', p_invoice->>'billing_address', 'place_of_supply', v_pos, 'po_no', p_invoice->>'po_no',
      'dc_no', p_invoice->>'dc_no', 'sales_order_id', nullif(p_invoice->>'sales_order_id',''),
      'delivery_id', nullif(p_invoice->>'delivery_id',''), 'part_name', p_invoice->>'part_name',
      'quantity', coalesce(nullif(p_invoice->>'quantity','')::numeric, 0),
      'basic_value', v_basic, 'discount_amount', v_disc, 'taxable_value', v_taxable,
      'cgst', case when v_intra then round(v_tax/2,2) else 0 end, 'sgst', case when v_intra then v_tax - round(v_tax/2,2) else 0 end,
      'igst', case when v_intra then 0 else v_tax end, 'round_off', v_round, 'amount', v_total,
      'status', 'Sent', 'payment_terms', p_invoice->>'payment_terms', 'notes', p_invoice->>'notes',
      'credit_note_of', nullif(p_invoice->>'credit_note_of',''), 'created_by', me.full_name)) ->> 'id';
  else
    perform public.erp_update_json('cnc_invoices', v_id, v_company, jsonb_build_object(
      'invoice_no', v_no, 'invoice_type', v_type,
      'invoice_date', coalesce(nullif(p_invoice->>'invoice_date','')::date, v_existing.invoice_date),
      'due_date', nullif(p_invoice->>'due_date','')::date, 'customer_name', p_invoice->>'customer_name',
      'customer_id', nullif(p_invoice->>'customer_id',''), 'customer_gstin', p_invoice->>'customer_gstin',
      'billing_address', p_invoice->>'billing_address', 'place_of_supply', v_pos, 'po_no', p_invoice->>'po_no',
      'dc_no', p_invoice->>'dc_no', 'part_name', p_invoice->>'part_name',
      'quantity', coalesce(nullif(p_invoice->>'quantity','')::numeric, 0),
      'basic_value', v_basic, 'discount_amount', v_disc, 'taxable_value', v_taxable,
      'cgst', case when v_intra then round(v_tax/2,2) else 0 end, 'sgst', case when v_intra then v_tax - round(v_tax/2,2) else 0 end,
      'igst', case when v_intra then 0 else v_tax end, 'round_off', v_round, 'amount', v_total,
      'payment_terms', p_invoice->>'payment_terms', 'notes', p_invoice->>'notes', 'updated_at', now()));
    delete from public.cnc_invoice_items where invoice_id = v_id and company_id = v_company;
  end if;

  n := 0;
  for l in select * from jsonb_array_elements(p_items) loop
    n := n + 1;
    v_rate := coalesce(nullif(l ->> 'gst_rate', '')::numeric, co.default_gst_rate);
    perform public.erp_insert_json('cnc_invoice_items', jsonb_build_object(
      'company_id', v_company, 'invoice_id', v_id, 'line_no', n, 'description', coalesce(l->>'description',''),
      'hsn', l->>'hsn', 'quantity', coalesce((l->>'quantity')::numeric,0), 'unit', l->>'unit',
      'rate', coalesce((l->>'rate')::numeric,0), 'discount_pct', coalesce(nullif(l->>'discount_pct','')::numeric,0),
      'gst_rate', v_rate, 'amount', round(coalesce((l->>'quantity')::numeric,0) * coalesce((l->>'rate')::numeric,0)
                    * (1 - coalesce(nullif(l->>'discount_pct','')::numeric,0)/100), 2)));
  end loop;

  return jsonb_build_object('id', v_id, 'invoice_no', v_no);
end;
$$;

-- ---- 5) summary: quotations are not sales ----
create or replace function public.erp_invoices_summary(p_from date default null, p_to date default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_company uuid := public.erp_report_company();
begin
  if not public.erp_has_any_perm(array['invoices'], 'view') then
    raise exception 'Invoice view permission is required to read invoice summaries.' using errcode = '42501';
  end if;
  return (
    with inv as (
      select i.*, round(coalesce(i.amount,0),2) as total, public.erp_invoice_received(v_company, i.id::text) as rcv,
             public.erp_invoice_status(v_company, i) as st
      from public.cnc_invoices i
      where i.company_id = v_company and not i.cancelled and i.invoice_type not in ('Proforma Invoice', 'Quotation')
        and (p_from is null or i.invoice_date >= p_from) and (p_to is null or i.invoice_date <= p_to))
    select jsonb_build_object(
      'total_invoices', count(*),
      'total_value', coalesce(sum(total), 0)::text,
      'total_received', coalesce(sum(rcv), 0)::text,
      'outstanding', coalesce(sum(total - rcv), 0)::text,
      'overdue_count', count(*) filter (where st = 'Overdue'),
      'overdue_amount', coalesce(sum(total - rcv) filter (where st = 'Overdue'), 0)::text,
      'by_status', (select coalesce(jsonb_object_agg(st, c), '{}') from (select st, count(*) c from inv group by st) s),
      'ageing', jsonb_build_object(
        'current', coalesce(sum(total - rcv) filter (where public.erp_today(v_company) - invoice_date <= 30), 0)::text,
        'd31_60', coalesce(sum(total - rcv) filter (where public.erp_today(v_company) - invoice_date between 31 and 60), 0)::text,
        'd61_90', coalesce(sum(total - rcv) filter (where public.erp_today(v_company) - invoice_date between 61 and 90), 0)::text,
        'd90_plus', coalesce(sum(total - rcv) filter (where public.erp_today(v_company) - invoice_date > 90), 0)::text),
      'top_customers', (select coalesce(jsonb_agg(jsonb_build_object('customer', customer_name, 'value', v::text) order by v desc), '[]')
                        from (select customer_name, sum(total) v from inv group by customer_name order by v desc limit 5) t),
      'monthly', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'invoiced', iv::text, 'received', rv::text) order by d), '[]')
                  from (select invoice_date d, sum(total) iv, sum(rcv) rv from inv
                        where invoice_date >= public.erp_today(v_company) - 30 group by invoice_date) m))
    from inv);
end;
$$;

-- ---- 6) one real invoice per delivery row (quotations / proformas don't count) ----
drop index if exists public.cnc_invoices_no_dup_delivery;
do $$
begin
  if not exists (
    select 1 from public.cnc_invoices
    where delivery_id is not null and invoice_type not in ('Proforma Invoice', 'Quotation')
    group by company_id, delivery_id having count(*) > 1
  ) then
    create unique index if not exists cnc_invoices_no_dup_delivery
      on public.cnc_invoices (company_id, delivery_id)
      where delivery_id is not null and invoice_type not in ('Proforma Invoice', 'Quotation');
  else
    raise notice 'Skipping cnc_invoices_no_dup_delivery: duplicate invoices exist; clean them first.';
  end if;
end;
$$;

commit;

notify pgrst, 'reload schema';

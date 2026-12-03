-- "Estimated" as an invoice document type (Invoices page → Type).
--
-- An Estimated invoice is the same kind of document as a Sales Invoice: it is counted in sales / outstanding /
-- ageing, posted to the ledger, bills the delivery challan and is numbered with the company's invoice prefix.
-- The functions (erp_save_invoice, erp_post_invoice, erp_invoice_status, erp_invoices_summary) already treat any
-- type other than Proforma Invoice / Quotation / Credit Note as a sales invoice, so only the allowed list changes.
-- Apply: Supabase Dashboard -> SQL Editor -> paste this file -> Run. Safe to run more than once.
begin;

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
  check (invoice_type in ('Sales Invoice', 'Estimated', 'Proforma Invoice', 'Credit Note', 'Quotation'));

commit;

notify pgrst, 'reload schema';

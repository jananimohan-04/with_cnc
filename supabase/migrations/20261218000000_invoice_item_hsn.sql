-- Invoice line HSN/SAC: lets a saved invoice line be given (or corrected) an HSN code
-- from the pipeline's Invoice Details panel.
-- cnc_invoice_items is deliberately not updatable from the client
-- (20260924010000_financial.sql revokes insert/update/delete from authenticated), so the
-- write goes through this RPC, scoped to the caller's own company.
-- Run after 20261217000000_crm_marketing_role.sql. Safe to run again.

create or replace function public.erp_set_invoice_item_hsn(p_item_id uuid, p_hsn text)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me public.company_users := public.erp_current_user();
  v_company uuid := public.erp_report_company();
  v_hsn text := nullif(btrim(coalesce(p_hsn, '')), '');
begin
  if me.id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  update public.cnc_invoice_items
     set hsn = v_hsn
   where id = p_item_id and company_id = v_company;
  if not found then raise exception 'Invoice line not found' using errcode = 'P0002'; end if;
end;
$$;

revoke all on function public.erp_set_invoice_item_hsn(uuid, text) from public, anon;
grant execute on function public.erp_set_invoice_item_hsn(uuid, text) to authenticated;

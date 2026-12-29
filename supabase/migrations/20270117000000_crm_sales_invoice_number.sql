-- Leads CRM: the "Proforma Invoice" is now called "Sales Invoice", so its new numbers start with SI- (SI-20261229-004)
-- instead of PI-. The running number goes on; documents already made keep the number they have.
--
-- Run it once in the Supabase SQL editor, after 20270112000000_crm_products_quotes.sql. Safe to run again.

create or replace function public.crm_quote_number()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('crm_quotes:' || new.company_id::text || ':' || new.kind, 0));
    select coalesce(max(q.seq), 0) + 1 into new.seq from public.crm_quotes q where q.company_id = new.company_id and q.kind = new.kind;
    new.doc_no := (case new.kind when 'proforma' then 'SI-' else 'QT-' end) || to_char(new.doc_date, 'YYYYMMDD') || '-' || lpad(new.seq::text, greatest(3, length(new.seq::text)), '0');
  else
    new.company_id := old.company_id; new.kind := old.kind; new.seq := old.seq; new.doc_no := old.doc_no;
    new.created_by := old.created_by; new.created_at := old.created_at;
  end if;
  return new;
end;
$$;
revoke all on function public.crm_quote_number() from public, anon, authenticated;

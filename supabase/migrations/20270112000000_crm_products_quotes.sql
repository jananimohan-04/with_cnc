-- Leads CRM: products with their price, and the quotations / proforma invoices made for leads (additive).
--
-- crm_products: the company's price list (name, HSN, unit, amount). Everyone in the CRM reads it; owners, admins and
--   managers change it.
-- crm_quotes: one row per quotation or proforma invoice, with the customer, items, GST and terms as they were when it
--   was made. The number (QT-20261226-001 / PI-20261226-001) is given by the database, one running number per company
--   and type, so two people can never get the same one. A Sales Executive sees the ones of leads they may see.
--
-- Run it once in the Supabase SQL editor, after 20270107000000_crm_lead_ownership.sql. Safe to run again.

begin;

create table if not exists public.crm_products (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  name         text not null,
  description  text,
  hsn          text,
  unit         text not null default 'Nos',
  price        numeric(14, 2) not null default 0,
  created_by   uuid default auth.uid() references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint crm_products_name_check check (char_length(btrim(name)) between 1 and 200),
  constraint crm_products_text_check check (char_length(coalesce(description, '')) <= 1000 and char_length(coalesce(hsn, '')) <= 20 and char_length(unit) between 1 and 20),
  constraint crm_products_price_check check (price >= 0)
);
create unique index if not exists crm_products_name_key on public.crm_products (company_id, lower(btrim(name)));

create table if not exists public.crm_quotes (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  lead_id      uuid references public.crm_leads (id) on delete set null,
  kind         text not null,
  seq          integer not null default 0,
  doc_no       text not null default '',
  doc_date     date not null default current_date,
  client       jsonb not null default '{}'::jsonb,
  lines        jsonb not null default '[]'::jsonb,
  tax          jsonb not null default '{}'::jsonb,
  terms        text,
  notes        text,
  total        numeric(16, 2) not null default 0,
  created_by   uuid default auth.uid() references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint crm_quotes_kind_check check (kind in ('quotation', 'proforma')),
  constraint crm_quotes_json_check check (jsonb_typeof(client) = 'object' and jsonb_typeof(tax) = 'object' and jsonb_typeof(lines) = 'array' and jsonb_array_length(lines) between 1 and 200),
  constraint crm_quotes_text_check check (char_length(coalesce(terms, '')) <= 8000 and char_length(coalesce(notes, '')) <= 4000)
);
create unique index if not exists crm_quotes_seq_key on public.crm_quotes (company_id, kind, seq);
create index if not exists crm_quotes_company_idx on public.crm_quotes (company_id, created_at desc);
create index if not exists crm_quotes_lead_idx on public.crm_quotes (lead_id);

-- The number is given here, not by the browser; company, type and number of a saved document never change.
-- Security definer: a Sales Executive does not see every document, but the next number must count them all.
create or replace function public.crm_quote_number()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('crm_quotes:' || new.company_id::text || ':' || new.kind, 0));
    select coalesce(max(q.seq), 0) + 1 into new.seq from public.crm_quotes q where q.company_id = new.company_id and q.kind = new.kind;
    new.doc_no := (case new.kind when 'proforma' then 'PI-' else 'QT-' end) || to_char(new.doc_date, 'YYYYMMDD') || '-' || lpad(new.seq::text, greatest(3, length(new.seq::text)), '0');
  else
    new.company_id := old.company_id; new.kind := old.kind; new.seq := old.seq; new.doc_no := old.doc_no;
    new.created_by := old.created_by; new.created_at := old.created_at;
  end if;
  return new;
end;
$$;
revoke all on function public.crm_quote_number() from public, anon, authenticated;

drop trigger if exists trg_crm_quotes_number on public.crm_quotes;
create trigger trg_crm_quotes_number before insert or update on public.crm_quotes
  for each row execute function public.crm_quote_number();
drop trigger if exists trg_crm_quotes_updated_at on public.crm_quotes;
create trigger trg_crm_quotes_updated_at before update on public.crm_quotes
  for each row execute function public.crm_set_updated_at();
drop trigger if exists trg_crm_products_updated_at on public.crm_products;
create trigger trg_crm_products_updated_at before update on public.crm_products
  for each row execute function public.crm_set_updated_at();

alter table public.crm_products enable row level security;
drop policy if exists crm_products_select on public.crm_products;
create policy crm_products_select on public.crm_products for select to authenticated using (public.crm_is_member(company_id));
drop policy if exists crm_products_insert on public.crm_products;
create policy crm_products_insert on public.crm_products for insert to authenticated
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'manager']));
drop policy if exists crm_products_update on public.crm_products;
create policy crm_products_update on public.crm_products for update to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager']))
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'manager']));
drop policy if exists crm_products_delete on public.crm_products;
create policy crm_products_delete on public.crm_products for delete to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager']));

-- the lead sub-queries are themselves limited by the lead policies (a Sales Executive finds only leads they may see)
alter table public.crm_quotes enable row level security;
drop policy if exists crm_quotes_select on public.crm_quotes;
create policy crm_quotes_select on public.crm_quotes for select to authenticated
  using (public.crm_is_member(company_id)
         and (coalesce(public.crm_role(company_id), '') <> 'salesperson' or created_by = auth.uid()
              or exists (select 1 from public.crm_leads l where l.id = crm_quotes.lead_id and l.company_id = crm_quotes.company_id)));
drop policy if exists crm_quotes_insert on public.crm_quotes;
create policy crm_quotes_insert on public.crm_quotes for insert to authenticated
  with check (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'salesperson'])
              and created_by = auth.uid()
              and (lead_id is null or exists (select 1 from public.crm_leads l where l.id = crm_quotes.lead_id and l.company_id = crm_quotes.company_id)));
drop policy if exists crm_quotes_update on public.crm_quotes;
create policy crm_quotes_update on public.crm_quotes for update to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager'])
         or (public.crm_has_role(company_id, array['salesperson']) and created_by = auth.uid()))
  with check ((public.crm_has_role(company_id, array['owner', 'admin', 'manager'])
               or (public.crm_has_role(company_id, array['salesperson']) and created_by = auth.uid()))
              and (lead_id is null or exists (select 1 from public.crm_leads l where l.id = crm_quotes.lead_id and l.company_id = crm_quotes.company_id)));
drop policy if exists crm_quotes_delete on public.crm_quotes;
create policy crm_quotes_delete on public.crm_quotes for delete to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager']));

revoke all on public.crm_products, public.crm_quotes from anon;
grant select, insert, update, delete on public.crm_products, public.crm_quotes to authenticated;

commit;

notify pgrst, 'reload schema';

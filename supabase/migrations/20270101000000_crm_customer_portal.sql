-- Leads CRM customer portal (additive, separate from the ERP customer portal at /portal, which is not touched).
--
-- A salesperson sends a lead a private link (no sign-up). Through it the customer sees how their enquiry is going and
-- can send a message, ask for a call back, raise a service request, give feedback or refer someone. The BI server
-- (server/crm/customerPortal.cjs, service role) serves the link and records each request; every request is also put on
-- the lead as a note and the salesperson gets a notification. A referral becomes a new lead with source 'referral'.
--
-- 1. crm_portal_links: only a SHA-256 hash of each link's secret is stored; the link itself is shown once.
-- 2. crm_portal_requests: what customers sent, with open / done.
--
-- Run it once in the Supabase SQL editor, after 20261202000000_leads_crm.sql. Safe to run again.

begin;

-- ---------------------------------------------------------------- 1. links
create table if not exists public.crm_portal_links (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies (id) on delete cascade,
  lead_id         uuid not null,
  token_hash      text not null,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  expires_at      timestamptz not null default (now() + interval '180 days'),
  revoked_at      timestamptz,
  open_count      integer not null default 0,
  last_opened_at  timestamptz,
  constraint crm_portal_links_hash_check check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint crm_portal_links_lead_company_fk foreign key (lead_id, company_id) references public.crm_leads (id, company_id) on delete cascade
);
create unique index if not exists crm_portal_links_hash_key on public.crm_portal_links (token_hash);
create index if not exists crm_portal_links_lead_idx on public.crm_portal_links (company_id, lead_id);

alter table public.crm_portal_links enable row level security;
drop policy if exists crm_portal_links_select on public.crm_portal_links;
create policy crm_portal_links_select on public.crm_portal_links for select to authenticated
  using (public.crm_is_member(company_id));
-- the people who work leads make links (and turn them off); a salesperson only for leads assigned to them
drop policy if exists crm_portal_links_insert on public.crm_portal_links;
create policy crm_portal_links_insert on public.crm_portal_links for insert to authenticated
  with check (
    created_by = auth.uid()
    and (
      public.crm_has_role(company_id, array['owner', 'admin', 'manager'])
      or (public.crm_has_role(company_id, array['salesperson'])
          and exists (select 1 from public.crm_leads l where l.id = lead_id and l.company_id = crm_portal_links.company_id and l.assigned_to = auth.uid()))
    ));
drop policy if exists crm_portal_links_update on public.crm_portal_links;
create policy crm_portal_links_update on public.crm_portal_links for update to authenticated
  using (
    public.crm_has_role(company_id, array['owner', 'admin', 'manager'])
    or (public.crm_has_role(company_id, array['salesperson'])
        and exists (select 1 from public.crm_leads l where l.id = lead_id and l.company_id = crm_portal_links.company_id and l.assigned_to = auth.uid()))
  )
  with check (public.crm_is_member(company_id));
grant select, insert, update on public.crm_portal_links to authenticated;

-- ---------------------------------------------------------------- 2. requests
create table if not exists public.crm_portal_requests (
  id                uuid primary key default gen_random_uuid(),
  company_id        uuid not null references public.companies (id) on delete cascade,
  lead_id           uuid not null,
  link_id           uuid references public.crm_portal_links (id) on delete set null,
  kind              text not null,
  body              text,
  rating            smallint,
  payload           jsonb not null default '{}'::jsonb,
  status            text not null default 'open',
  referral_lead_id  uuid references public.crm_leads (id) on delete set null,
  handled_by        uuid references auth.users (id) on delete set null,
  handled_at        timestamptz,
  created_at        timestamptz not null default now(),
  constraint crm_portal_requests_kind_check check (kind in ('message', 'callback', 'service', 'feedback', 'referral')),
  constraint crm_portal_requests_status_check check (status in ('open', 'done')),
  constraint crm_portal_requests_rating_check check (rating is null or rating between 1 and 5),
  constraint crm_portal_requests_body_length check (body is null or char_length(body) <= 4000),
  constraint crm_portal_requests_lead_company_fk foreign key (lead_id, company_id) references public.crm_leads (id, company_id) on delete cascade
);
create index if not exists crm_portal_requests_company_idx on public.crm_portal_requests (company_id, status, created_at desc);
create index if not exists crm_portal_requests_lead_idx on public.crm_portal_requests (company_id, lead_id, created_at desc);

alter table public.crm_portal_requests enable row level security;
drop policy if exists crm_portal_requests_select on public.crm_portal_requests;
create policy crm_portal_requests_select on public.crm_portal_requests for select to authenticated
  using (public.crm_is_member(company_id));
-- only marking open / done: the customer's words are never changed
drop policy if exists crm_portal_requests_update on public.crm_portal_requests;
create policy crm_portal_requests_update on public.crm_portal_requests for update to authenticated
  using (
    public.crm_has_role(company_id, array['owner', 'admin', 'manager'])
    or (public.crm_has_role(company_id, array['salesperson'])
        and exists (select 1 from public.crm_leads l where l.id = lead_id and l.company_id = crm_portal_requests.company_id and l.assigned_to = auth.uid()))
  )
  with check (public.crm_is_member(company_id));
grant select on public.crm_portal_requests to authenticated;
grant update (status, handled_by, handled_at) on public.crm_portal_requests to authenticated;

-- one open of a link (the server calls it with the service role)
create or replace function public.crm_portal_link_opened(p_id uuid)
returns void language sql security definer set search_path = ''
as $$
  update public.crm_portal_links set open_count = open_count + 1, last_opened_at = now() where id = p_id;
$$;
revoke all on function public.crm_portal_link_opened(uuid) from public, anon, authenticated;
grant execute on function public.crm_portal_link_opened(uuid) to service_role;

commit;

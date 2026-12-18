-- Leads CRM: "Interested product / service" on a lead (the simpler new-lead form, CRM enhancement Phase 1 step 3).
--
-- Additive only: one nullable column on crm_leads. Existing rows, policies, triggers and the Meta / campaign tables
-- are untouched. Safe to run more than once. Until it is run, the CRM keeps working: the product typed on a new lead
-- is then saved in its first note instead.

alter table public.crm_leads
  add column if not exists interested_in text;

alter table public.crm_leads drop constraint if exists crm_leads_interested_in_length;
alter table public.crm_leads
  add constraint crm_leads_interested_in_length check (interested_in is null or char_length(interested_in) <= 200);

comment on column public.crm_leads.interested_in is 'Product or service the lead asked about (free text, up to 200 characters).';

-- PostgREST picks up the new column without a restart
notify pgrst, 'reload schema';

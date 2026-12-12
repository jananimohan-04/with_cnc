-- Leads CRM: the new Sales Pipeline stages
--   Leads  ->  Demo Scheduling  ->  Quotation / Proforma Invoice  ->  Payment Done  ->  Customers
-- Only widens the list of allowed lead stages. No lead is changed or moved. Safe to run again.
-- Run AFTER 20261216000000_crm_socialhub.sql (and do not run that one again afterwards).

alter table public.crm_leads drop constraint if exists crm_leads_status_check;
alter table public.crm_leads add constraint crm_leads_status_check check (status in (
  'new', 'assigned', 'contacted', 'interested', 'follow_up', 'qualified',   -- Leads
  'demo',                                                                  -- Demo Scheduling
  'quotation', 'proforma', 'proposal', 'negotiation',                       -- Quotation / Invoice (last two: older stages)
  'paid',                                                                  -- Payment Done
  'converted',                                                             -- Customers
  'lost'));

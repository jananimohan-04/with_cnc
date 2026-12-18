-- Argus Leads: contact log on the lead page (Call / WhatsApp / E-mail buttons).
-- Additive only: the activity action list keeps every existing value and gains three new ones,
-- so calls, WhatsApp messages and e-mails can be recorded in the lead timeline.
-- Until this runs, the app records those contacts as a lead note instead.

alter table public.crm_lead_activities drop constraint if exists crm_lead_activities_action_check;
alter table public.crm_lead_activities add constraint crm_lead_activities_action_check check (action in (
  'created', 'updated', 'status_changed', 'assignment_changed', 'archived', 'unarchived', 'deleted', 'restored',
  'imported', 'note_added', 'follow_up_created', 'follow_up_completed', 'bulk_updated', 'score_changed',
  'call_logged', 'whatsapp_sent', 'email_sent'
));

comment on constraint crm_lead_activities_action_check on public.crm_lead_activities is
  'call_logged / whatsapp_sent / email_sent come from the lead page contact buttons; metadata holds outcome, note and follow-up.';

notify pgrst, 'reload schema';

-- Argus BI app in ChatGPT / Claude: every action taken from the AI app is written to the Audit Log
-- (Admin > Audit Logs > System & Security), under the signed-in person's own name.
--
-- The AI app (server/mcp) calls erp_log_ai_event after each tool it runs, with the person's own token. The function
-- takes the person from erp_current_user(), never from its arguments, so nobody can log an event under someone else's
-- name. Rows land in erp_audit_events with category 'ai'; record changes on the audited tables are also recorded by
-- the existing erp_audit_row trigger, as before.
--
-- Run AFTER 20261213000000_erp_audit_events.sql (it creates erp_audit_events).

create or replace function public.erp_log_ai_event(
  p_action  text,
  p_entity  text,
  p_summary text,
  p_details jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  u public.company_users;
begin
  u := public.erp_current_user();
  if u.id is null then
    return;
  end if;
  if p_action not in ('ai_view', 'insert', 'update', 'delete', 'ai_function', 'ai_denied') then
    raise exception 'Unknown AI audit action %', p_action;
  end if;
  insert into public.erp_audit_events (company_id, actor_id, actor_name, actor_email, category, action, entity, record_label, summary, changes)
  values (coalesce(u.active_company_id, u.company_id), u.id, nullif(u.full_name, ''), u.email, 'ai', p_action,
          left(nullif(p_entity, ''), 100), left(nullif(p_entity, ''), 100), left(coalesce(p_summary, ''), 600),
          p_details);
end;
$$;

revoke all on function public.erp_log_ai_event(text, text, text, jsonb) from public, anon;
grant execute on function public.erp_log_ai_event(text, text, text, jsonb) to authenticated;

-- Separate Support Center into Raiser ('support') and Receiver ('onsite-support').
-- Idempotent: safe to re-run.
begin;

-- Expand issue_type constraint to support both general & CNC/field engineering categories.
do $$
begin
  alter table public.support_tickets drop constraint if exists support_tickets_issue_type_check;
  alter table public.support_tickets add constraint support_tickets_issue_type_check
    check (issue_type in (
      'Bug', 'Access Issue', 'Calculation Issue', 'Feature Request', 'Other',
      'Machine Breakdown', 'Spindle / Axis Alarm', 'Hydraulic / Clamping Issue',
      'Tooling / Quality Defect', 'Software / Access Issue', 'Periodic Maintenance'
    ));
exception
  when others then null;
end $$;

-- Visibility:
-- - Super Admin sees every raised query across all companies.
-- - Receivers (Company Admin, Support Team, or users with 'onsite-support' view) see all raised queries in visible companies.
-- - Raisers ('support' view only) see queries they raised themselves.
create or replace function public.erp_support_can_see_ticket(p_ticket_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $fn$
  select exists (
    select 1 from public.support_tickets t
    where t.id = p_ticket_id
      and public.erp_has_any_perm(array['support', 'onsite-support'], 'view')
      and (
        public.erp_is_super_admin()
        or (
          t.company_id = any (public.erp_visible_company_ids())
          and (
            t.created_by_user_id = (select (public.erp_current_user()).id)
            or (select (public.erp_current_user()).role) in ('COMPANY_ADMIN', 'SUPPORT')
            or public.erp_has_any_perm(array['onsite-support'], 'view')
          )
        )
      )
  );
$fn$;
revoke all on function public.erp_support_can_see_ticket(uuid) from public, anon, authenticated;
grant execute on function public.erp_support_can_see_ticket(uuid) to authenticated;

create or replace function public.erp_support_notify(p_ticket_id uuid, p_kind text, p_text text, p_actor uuid default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  t_company uuid;
  t_creator uuid;
begin
  select company_id, created_by_user_id into t_company, t_creator
  from public.support_tickets where id = p_ticket_id;
  if not found then return; end if;
  insert into public.support_notifications (recipient_user_id, ticket_id, kind, text)
  select distinct u.id, p_ticket_id, p_kind, p_text
  from public.company_users u
  where u.status = 'Active'
    and u.id <> coalesce(p_actor, '00000000-0000-0000-0000-000000000000')
    and (u.id = t_creator
         or (u.role = 'COMPANY_ADMIN' and u.company_id = t_company)
         or u.role = 'SUPER_ADMIN'
         or (u.company_id = t_company and exists (
           select 1 from public.user_module_permissions p
           where p.user_id = u.id and p.module_key = 'onsite-support' and p.can_view
         )));
end;
$$;
revoke all on function public.erp_support_notify(uuid, text, text, uuid) from public, anon, authenticated;

-- Replace 6-arg RPC cleanly with full Technical & On-site support fields (all new args have defaults).
drop function if exists public.erp_support_create_ticket(text, text, text, text, text, jsonb);
create or replace function public.erp_support_create_ticket(
  p_subject text,
  p_module text default '',
  p_issue_type text default 'Other',
  p_priority text default 'Medium',
  p_description text default '',
  p_files jsonb default '[]',
  p_support_type text default 'technical',
  p_customer_name text default null,
  p_contact_person text default null,
  p_contact_phone text default null,
  p_site_address text default null,
  p_assigned_to_name text default null,
  p_scheduled_visit_date date default null,
  p_scheduled_visit_time text default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  me public.company_users := public.erp_current_user();
  v_company uuid := public.erp_report_company();
  v_type text := case when p_support_type = 'onsite' then 'onsite' else 'technical' end;
  v_prefix text := case when v_type = 'onsite' then 'OS' else 'TKT' end;
  v_no text;
  v_id uuid;
  v_status text;
  f jsonb;
  v_path text;
  v_kind text;
  v_rest text;
  v_new text;
begin
  if me.id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  if not public.erp_has_any_perm(array['support', 'onsite-support'], 'create') then
    raise exception 'Support Raiser create permission is required to raise a query.' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_subject, '')), '') is null then raise exception 'Subject is required'; end if;
  if v_company is null then raise exception 'Pick a company before raising a support query.'; end if;

  v_no := public.erp_next_number(v_company, 'public.support_tickets', 'ticket_no', v_prefix);
  v_status := case
    when nullif(btrim(coalesce(p_assigned_to_name, '')), '') is not null
      then case when v_type = 'onsite' then 'Scheduled' else 'Assigned' end
    else 'Open'
  end;

  insert into public.support_tickets (
    company_id, ticket_no, support_type, subject, module, issue_type, priority, description, status,
    customer_name, contact_person, contact_phone, site_address,
    assigned_to_name, scheduled_visit_date, scheduled_visit_time,
    created_by_user_id, created_by_name
  )
  values (
    v_company, v_no, v_type, btrim(p_subject),
    nullif(btrim(coalesce(p_module, '')), ''),
    coalesce(nullif(p_issue_type, ''), 'Other'),
    coalesce(nullif(p_priority, ''), 'Medium'),
    coalesce(p_description, ''),
    v_status,
    nullif(btrim(coalesce(p_customer_name, '')), ''),
    nullif(btrim(coalesce(p_contact_person, '')), ''),
    nullif(btrim(coalesce(p_contact_phone, '')), ''),
    nullif(btrim(coalesce(p_site_address, '')), ''),
    nullif(btrim(coalesce(p_assigned_to_name, '')), ''),
    p_scheduled_visit_date,
    nullif(btrim(coalesce(p_scheduled_visit_time, '')), ''),
    me.id,
    coalesce(me.full_name, me.email)
  )
  returning id into v_id;

  for f in select * from jsonb_array_elements(coalesce(p_files, '[]')) loop
    v_path := nullif(f ->> 'path', '');
    v_kind := coalesce(nullif(f ->> 'kind', ''), 'file');
    if v_path is null then continue; end if;
    if v_kind not in ('original', 'annotated', 'video', 'file') then
      raise exception 'Bad attachment kind';
    end if;
    if split_part(v_path, '/', 1) <> 'pending' or split_part(v_path, '/', 2) <> auth.uid()::text then
      raise exception 'Attachment not owned by uploader' using errcode = '42501';
    end if;
    v_rest := regexp_replace(v_path, '^pending/[^/]+/', '');
    if v_rest is null or v_rest = '' or v_rest like '%..%' then
      raise exception 'Bad attachment path';
    end if;
    v_new := v_company::text || '/' || v_id::text || '/' || v_rest;
    update storage.objects set name = v_new
    where bucket_id = 'support-files' and name = v_path;
    if not found then raise exception 'Uploaded file not found'; end if;
    insert into public.support_ticket_attachments
      (company_id, ticket_id, path, kind, mime, size_bytes, uploaded_by_name)
    values
      (v_company, v_id, v_new, v_kind, nullif(f ->> 'mime', ''),
       coalesce(nullif(f ->> 'size', '')::bigint, 0), coalesce(me.full_name, me.email));
  end loop;

  perform public.erp_support_notify(v_id, 'ticket_created',
    'New query ' || v_no || ': ' || left(nullif(btrim(p_subject), ''), 120), me.id);
  return jsonb_build_object('id', v_id, 'ticket_no', v_no);
end;
$$;
revoke all on function public.erp_support_create_ticket(
  text, text, text, text, text, jsonb, text, text, text, text, text, text, date, text
) from public, anon;
grant execute on function public.erp_support_create_ticket(
  text, text, text, text, text, jsonb, text, text, text, text, text, text, date, text
) to authenticated;

-- Allow Receivers (and Admins/Support) to update raised queries safely through RPC.
create or replace function public.erp_support_update_ticket(p_ticket uuid, p_patch jsonb)
returns public.support_tickets
language plpgsql security definer set search_path = ''
as $$
declare
  me public.company_users := public.erp_current_user();
  t public.support_tickets;
  v_can_receive boolean;
  v_next_status text;
  v_msg text;
begin
  if me.id is null then raise exception 'Not authorized' using errcode = '42501'; end if;
  select * into t from public.support_tickets where id = p_ticket;
  if t.id is null or not public.erp_support_can_see_ticket(p_ticket) then
    raise exception 'Ticket not found or not visible' using errcode = '42501';
  end if;

  v_can_receive := me.role = 'SUPER_ADMIN'
    or (me.role = 'COMPANY_ADMIN' and me.company_id = t.company_id)
    or (me.role = 'SUPPORT' and not coalesce(me.support_read_only, false))
    or public.erp_has_any_perm(array['onsite-support'], 'edit')
    or public.erp_has_any_perm(array['onsite-support'], 'approve');

  v_next_status := nullif(p_patch ->> 'status', '');
  if not v_can_receive then
    if not (t.created_by_user_id = me.id
            and v_next_status is not null
            and ((t.status in ('Resolved', 'Completed') and v_next_status = 'Closed')
                 or (t.status = 'Closed' and v_next_status = 'Open'))) then
      raise exception 'Only Support Receiver or admins can update raised queries' using errcode = '42501';
    end if;
  end if;

  update public.support_tickets
  set
    status                 = coalesce(v_next_status, status),
    assigned_to_name       = case when p_patch ? 'assigned_to_name' then nullif(btrim(p_patch ->> 'assigned_to_name'), '') else assigned_to_name end,
    work_performed         = case when p_patch ? 'work_performed' then p_patch ->> 'work_performed' else work_performed end,
    observations           = case when p_patch ? 'observations' then p_patch ->> 'observations' else observations end,
    resolution             = case when p_patch ? 'resolution' then p_patch ->> 'resolution' else resolution end,
    actual_start_time      = case when p_patch ? 'actual_start_time' and nullif(p_patch ->> 'actual_start_time', '') is not null then (p_patch ->> 'actual_start_time')::timestamptz else actual_start_time end,
    actual_end_time        = case when p_patch ? 'actual_end_time' and nullif(p_patch ->> 'actual_end_time', '') is not null then (p_patch ->> 'actual_end_time')::timestamptz else actual_end_time end,
    completion_photo_url   = case when p_patch ? 'completion_photo_url' then nullif(p_patch ->> 'completion_photo_url', '') else completion_photo_url end,
    completion_photo_path  = case when p_patch ? 'completion_photo_path' then nullif(p_patch ->> 'completion_photo_path', '') else completion_photo_path end,
    completed_at           = case when v_next_status in ('Completed', 'Resolved') then now() else completed_at end,
    completed_by_name      = case when p_patch ? 'completed_by_name' then nullif(btrim(p_patch ->> 'completed_by_name'), '') else completed_by_name end,
    resolved_at            = case when v_next_status = 'Resolved' then now() else resolved_at end,
    supervisor_reviewed    = case when p_patch ? 'supervisor_reviewed' then coalesce((p_patch ->> 'supervisor_reviewed')::boolean, supervisor_reviewed) else supervisor_reviewed end,
    supervisor_name        = case when p_patch ? 'supervisor_name' then nullif(btrim(p_patch ->> 'supervisor_name'), '') else supervisor_name end,
    supervisor_notes       = case when p_patch ? 'supervisor_notes' then p_patch ->> 'supervisor_notes' else supervisor_notes end,
    supervisor_reviewed_at = case when coalesce((p_patch ->> 'supervisor_reviewed')::boolean, false) then now() else supervisor_reviewed_at end,
    updated_at             = now()
  where id = p_ticket
  returning * into t;

  if v_next_status is not null then
    v_msg := 'Updated to ' || v_next_status || ' by ' || coalesce(me.full_name, me.email) || '.';
    insert into public.support_ticket_comments
      (company_id, ticket_id, body, is_internal, is_system, author_user_id, author_name)
    values (t.company_id, p_ticket, v_msg, false, true, me.id, coalesce(me.full_name, me.email));
    perform public.erp_support_notify(p_ticket, 'status', v_msg, me.id);
  end if;

  return t;
end;
$$;
revoke all on function public.erp_support_update_ticket(uuid, jsonb) from public, anon;
grant execute on function public.erp_support_update_ticket(uuid, jsonb) to authenticated;

commit;

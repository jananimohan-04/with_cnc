-- BI Chat privacy: a conversation, its messages, files, members and read ticks can be read only by the people in that
-- conversation (and the person who created it, so starting a chat still works). Before this, everyone signed in to the
-- company could read every chat through the database, including private one-to-one chats, and the read-tick and
-- meeting-attendee tables were open to every signed-in user of every company.
-- Safe to run more than once. No data is changed. Calls and meetings keep their company-wide rules (ringing and
-- joining are unchanged). The server (chat videos) uses its own key and is not affected.

-- ---------------------------------------------------------------- helpers (no row-level security inside, no loops)
-- The signed-in person's company_users ids (one per company they belong to).
create or replace function public.bi_chat_my_user_ids()
returns uuid[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(cu.id), '{}')
    from public.company_users cu
   where cu.auth_user_id = auth.uid()
     and (cu.status = 'Active' or cu.status is null)
$$;
revoke all on function public.bi_chat_my_user_ids() from public, anon;
grant execute on function public.bi_chat_my_user_ids() to authenticated;

-- Whether the signed-in person takes part in (or created) a conversation.
create or replace function public.bi_chat_is_member(p_conversation uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
      select 1 from public.bi_chat_participants p
       where p.conversation_id = p_conversation and p.user_id = any (public.bi_chat_my_user_ids()))
    or exists (
      select 1 from public.bi_chat_conversations c
       where c.id = p_conversation and c.created_by = any (public.bi_chat_my_user_ids()))
$$;
revoke all on function public.bi_chat_is_member(uuid) from public, anon;
grant execute on function public.bi_chat_is_member(uuid) to authenticated;

-- ---------------------------------------------------------------- conversations
drop policy if exists bi_chat_conv_select on public.bi_chat_conversations;
create policy bi_chat_conv_select on public.bi_chat_conversations for select to authenticated
  using (company_id in (select unnest(public.erp_visible_company_ids())) and public.bi_chat_is_member(id));

drop policy if exists bi_chat_conv_insert on public.bi_chat_conversations;
create policy bi_chat_conv_insert on public.bi_chat_conversations for insert to authenticated
  with check (company_id in (select unnest(public.erp_visible_company_ids()))
              and created_by = any (public.bi_chat_my_user_ids()));

drop policy if exists bi_chat_conv_update on public.bi_chat_conversations;
create policy bi_chat_conv_update on public.bi_chat_conversations for update to authenticated
  using (company_id in (select unnest(public.erp_visible_company_ids())) and public.bi_chat_is_member(id))
  with check (company_id in (select unnest(public.erp_visible_company_ids())));

-- ---------------------------------------------------------------- members
drop policy if exists bi_chat_part_select on public.bi_chat_participants;
create policy bi_chat_part_select on public.bi_chat_participants for select to authenticated
  using (public.bi_chat_is_member(conversation_id));

drop policy if exists bi_chat_part_insert on public.bi_chat_participants;
create policy bi_chat_part_insert on public.bi_chat_participants for insert to authenticated
  with check (public.bi_chat_is_member(conversation_id));

drop policy if exists bi_chat_part_update on public.bi_chat_participants;
create policy bi_chat_part_update on public.bi_chat_participants for update to authenticated
  using (public.bi_chat_is_member(conversation_id))
  with check (public.bi_chat_is_member(conversation_id));

-- ---------------------------------------------------------------- messages
drop policy if exists bi_chat_msg_select on public.bi_chat_messages;
create policy bi_chat_msg_select on public.bi_chat_messages for select to authenticated
  using (company_id in (select unnest(public.erp_visible_company_ids())) and public.bi_chat_is_member(conversation_id));

drop policy if exists bi_chat_msg_insert on public.bi_chat_messages;
create policy bi_chat_msg_insert on public.bi_chat_messages for insert to authenticated
  with check (company_id in (select unnest(public.erp_visible_company_ids()))
              and public.bi_chat_is_member(conversation_id)
              and sender_id = any (public.bi_chat_my_user_ids()));

-- editing a message (text, pin, delete-for-everyone) stays with the conversation's members, as before within the company
drop policy if exists bi_chat_msg_update on public.bi_chat_messages;
create policy bi_chat_msg_update on public.bi_chat_messages for update to authenticated
  using (company_id in (select unnest(public.erp_visible_company_ids())) and public.bi_chat_is_member(conversation_id))
  with check (company_id in (select unnest(public.erp_visible_company_ids())) and public.bi_chat_is_member(conversation_id));

-- ---------------------------------------------------------------- files
drop policy if exists bi_chat_att_select on public.bi_chat_attachments;
create policy bi_chat_att_select on public.bi_chat_attachments for select to authenticated
  using (company_id in (select unnest(public.erp_visible_company_ids())) and public.bi_chat_is_member(conversation_id));

drop policy if exists bi_chat_att_insert on public.bi_chat_attachments;
create policy bi_chat_att_insert on public.bi_chat_attachments for insert to authenticated
  with check (company_id in (select unnest(public.erp_visible_company_ids()))
              and public.bi_chat_is_member(conversation_id)
              and uploader_id = any (public.bi_chat_my_user_ids()));

-- ---------------------------------------------------------------- read ticks (were open to everyone)
drop policy if exists bi_chat_rec_all on public.bi_chat_message_receipts;
create policy bi_chat_rec_all on public.bi_chat_message_receipts for all to authenticated
  using (exists (select 1 from public.bi_chat_messages m where m.id = message_id and public.bi_chat_is_member(m.conversation_id)))
  with check (user_id = any (public.bi_chat_my_user_ids())
              and exists (select 1 from public.bi_chat_messages m where m.id = message_id and public.bi_chat_is_member(m.conversation_id)));

-- ---------------------------------------------------------------- meeting attendees (were open to everyone)
drop policy if exists bi_chat_meeting_parts_all on public.bi_chat_meeting_participants;
create policy bi_chat_meeting_parts_all on public.bi_chat_meeting_participants for all to authenticated
  using (exists (select 1 from public.bi_chat_meetings mt where mt.id = meeting_id
                 and mt.company_id in (select unnest(public.erp_visible_company_ids()))))
  with check (exists (select 1 from public.bi_chat_meetings mt where mt.id = meeting_id
                      and mt.company_id in (select unnest(public.erp_visible_company_ids()))));

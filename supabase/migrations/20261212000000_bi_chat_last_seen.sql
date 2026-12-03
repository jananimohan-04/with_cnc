-- BI Chat "Last seen": the time each person was last active in the app (not their last login).
-- The app calls bi_chat_touch_seen() about once a minute while it is open.
alter table public.company_users add column if not exists last_seen_at timestamptz;

create or replace function public.bi_chat_touch_seen()
returns void
language sql
security definer
set search_path = public
as $$
  update public.company_users set last_seen_at = now() where auth_user_id = auth.uid();
$$;

revoke all on function public.bi_chat_touch_seen() from public;
grant execute on function public.bi_chat_touch_seen() to authenticated;

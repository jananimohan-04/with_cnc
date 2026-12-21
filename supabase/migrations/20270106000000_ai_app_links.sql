-- AI apps (ChatGPT, Claude) signed in to Argus BI through Supabase Auth's OAuth 2.1 server (the connector at /api/mcp).
--
-- BI lets only Google sign-ins in (erp_google_email: the session's "amr" must say "oauth"), so a password or magic-link
-- session for the same e-mail gets nothing. The tokens Supabase gives an AI app carry a "client_id" and are not marked
-- that way, so BI refused them ("no access"). This SQL accepts such a token only when the person approved that app from a
-- Google-signed-in BI session: BI records the approval in erp_ai_app_links (consent page, and on opening BI, from the
-- person's own list of approved apps). A password session cannot record one, so the Google-only rule still holds.
-- Safe to run more than once. Run after 20260923000000_multi_company_auth.sql.

create table if not exists public.erp_ai_app_links (
  auth_user_id uuid not null references auth.users (id) on delete cascade,
  client_id    text not null,
  client_name  text,
  linked_at    timestamptz not null default now(),
  primary key (auth_user_id, client_id)
);
alter table public.erp_ai_app_links enable row level security;
drop policy if exists erp_ai_app_links_own on public.erp_ai_app_links;
create policy erp_ai_app_links_own on public.erp_ai_app_links for select to authenticated using (auth_user_id = auth.uid());
revoke insert, update, delete on public.erp_ai_app_links from anon, authenticated;   -- only through the function below

-- Email of the caller's Google identity: a Google sign-in session, or an AI app this person approved while signed in with Google.
create or replace function public.erp_google_email()
returns text
language sql stable security definer set search_path = ''
as $$
  select lower(i.identity_data ->> 'email')
  from auth.identities i
  where i.user_id = auth.uid()
    and i.provider = 'google'
    and (
      exists (
        select 1 from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) a
        where a ->> 'method' = 'oauth'
      )
      or (
        (auth.jwt() ->> 'client_id') is not null
        and exists (
          select 1 from public.erp_ai_app_links l
          where l.auth_user_id = auth.uid() and l.client_id = (auth.jwt() ->> 'client_id')
        )
      )
    )
  order by i.created_at
  limit 1
$$;

-- The AI apps this person has approved (from supabase.auth.oauth.listGrants in their Google-signed-in browser session).
-- Called by BI itself: never from an AI app's token, never from a password session. Apps no longer approved are removed.
create or replace function public.erp_ai_app_links_sync(p_apps jsonb)
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ids text[];
begin
  if v_uid is null or (auth.jwt() ->> 'client_id') is not null then
    raise exception 'Only Argus BI itself can record approved AI apps.' using errcode = '42501';
  end if;
  if public.erp_google_email() is null then
    raise exception 'Sign in to Argus BI with Google to approve an AI app.' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct a ->> 'id'), '{}') into v_ids
  from jsonb_array_elements(coalesce(p_apps, '[]'::jsonb)) a
  where coalesce(a ->> 'id', '') <> '';

  delete from public.erp_ai_app_links where auth_user_id = v_uid and not (client_id = any (v_ids));
  insert into public.erp_ai_app_links (auth_user_id, client_id, client_name)
  select v_uid, a ->> 'id', left(a ->> 'name', 120)
  from jsonb_array_elements(coalesce(p_apps, '[]'::jsonb)) a
  where coalesce(a ->> 'id', '') <> ''
  on conflict (auth_user_id, client_id) do update set client_name = excluded.client_name;
  return coalesce(array_length(v_ids, 1), 0);
end;
$$;
revoke all on function public.erp_ai_app_links_sync(jsonb) from public, anon;
grant execute on function public.erp_ai_app_links_sync(jsonb) to authenticated;

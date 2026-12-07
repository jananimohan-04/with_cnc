-- Leads CRM: ADDITIONAL CHANNELS (X, Google Business Profile, Pinterest, Threads, Bluesky, Mastodon, WhatsApp Business,
-- Telegram Business, Snapchat, Arattai Business Platform, TikTok). Strictly additive: the Facebook / Instagram /
-- LinkedIn / Google Ads tables (crm_social_connections, crm_webhook_events, crm_oauth_states ...) are not touched.
-- New leads still go into the existing crm_leads table through the existing lead service; the only change there is that
-- the allowed lead sources gain the new platforms (every existing value is kept).
--
-- Run AFTER 20261216000000_crm_socialhub.sql (and 20261217000000_crm_marketing_role.sql). Safe to run again.
-- NOTE: do not re-run 20261216000000_crm_socialhub.sql after this file: it re-creates the source list without the
-- new platforms.
--
-- Access: every row belongs to a company (company_id = the organisation). Reads use the Leads CRM roles
-- (crm_has_role); every write is made by the BI server with the service role (server/crm/additional/), never from the
-- browser. Tokens and secrets are readable by the server only (column grants).

begin;

-- ---------------------------------------------------------------- lead sources (additive)
alter table public.crm_leads drop constraint if exists crm_leads_source_check;
alter table public.crm_leads add constraint crm_leads_source_check check (source in (
  'facebook', 'instagram', 'linkedin', 'google_ads', 'youtube', 'website_form', 'csv_import', 'manual', 'referral',
  'email', 'phone', 'event', 'other',
  'x', 'google_business', 'pinterest', 'threads', 'bluesky', 'mastodon', 'whatsapp', 'telegram', 'snapchat', 'arattai', 'tiktok'));

-- ---------------------------------------------------------------- connections: one per company per platform
create table if not exists public.additional_social_connections (
  id                    uuid primary key default gen_random_uuid(),
  company_id            uuid not null references public.companies (id) on delete cascade,
  provider              text not null,
  status                text not null default 'not_connected',
  external_account_id   text,
  external_account_name text,
  instance_url          text,                       -- Mastodon server, Bluesky PDS
  access_token          text,                       -- Fernet ciphertext (server only)
  refresh_token         text,                       -- Fernet ciphertext (server only)
  secret                text,                       -- bot token / app password / webhook secret, Fernet (server only)
  token_expires_at      timestamptz,
  scopes                text[] not null default '{}'::text[],
  settings              jsonb not null default '{}'::jsonb,   -- non-secret options (selected location, phone number id ...)
  approved_capabilities text[] not null default '{}'::text[], -- capabilities the platform has approved for this account
  last_sync_at          timestamptz,
  last_sync_status      text,
  last_error            text,
  last_error_at         timestamptz,
  connected_by          uuid references auth.users (id) on delete set null,
  connected_at          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint additional_social_connections_provider_check check (provider in (
    'x', 'google_business', 'pinterest', 'threads', 'bluesky', 'mastodon', 'whatsapp', 'telegram', 'snapchat', 'arattai', 'tiktok')),
  constraint additional_social_connections_status_check check (status in (
    'not_connected', 'connected', 'approval_required', 'permission_required', 'auth_expired', 'region_restricted',
    'partially_supported', 'sync_failed', 'disconnected')),
  constraint additional_social_connections_sync_check check (last_sync_status is null or last_sync_status in ('success', 'partial', 'failed')),
  constraint additional_social_connections_error_length check (last_error is null or char_length(last_error) <= 4000)
);
create unique index if not exists additional_social_connections_company_provider_key on public.additional_social_connections (company_id, provider);
create index if not exists additional_social_connections_account_idx on public.additional_social_connections (provider, external_account_id) where external_account_id is not null;

-- ---------------------------------------------------------------- accounts found behind a connection
-- (Google Business locations, Pinterest boards / ad accounts, WhatsApp phone numbers, Snapchat ad accounts ...)
create table if not exists public.additional_connected_accounts (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete cascade,
  connection_id  uuid not null references public.additional_social_connections (id) on delete cascade,
  provider       text not null,
  kind           text not null,          -- profile, location, board, ad_account, phone_number, bot, business ...
  external_id    text not null,
  name           text,
  is_selected    boolean not null default false,
  metadata       jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index if not exists additional_connected_accounts_key on public.additional_connected_accounts (company_id, provider, kind, external_id);
create index if not exists additional_connected_accounts_connection_idx on public.additional_connected_accounts (connection_id);

-- ---------------------------------------------------------------- posts published / scheduled from the CRM
create table if not exists public.additional_social_posts (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete cascade,
  account_id     uuid references public.additional_connected_accounts (id) on delete set null,
  provider       text not null,
  external_id    text,
  kind           text not null default 'post',   -- post, pin, local_post, thread, status
  body           text not null default '',
  media          jsonb not null default '[]'::jsonb,
  link           text,
  status         text not null default 'draft',
  scheduled_at   timestamptz,
  published_at   timestamptz,
  url            text,
  error          text,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint additional_social_posts_status_check check (status in ('draft', 'scheduled', 'publishing', 'published', 'failed', 'deleted'))
);
create unique index if not exists additional_social_posts_external_key on public.additional_social_posts (company_id, provider, external_id) where external_id is not null;
create index if not exists additional_social_posts_company_idx on public.additional_social_posts (company_id, provider, created_at desc);

-- ---------------------------------------------------------------- numbers reported by the platform (per day)
create table if not exists public.additional_social_metrics (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete cascade,
  account_id     uuid references public.additional_connected_accounts (id) on delete cascade,
  provider       text not null,
  object_type    text not null,          -- account, post, location, campaign, ad_group, ad
  object_id      text not null,
  metric_date    date not null,
  metrics        jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index if not exists additional_social_metrics_key on public.additional_social_metrics (company_id, provider, object_type, object_id, metric_date);

-- ---------------------------------------------------------------- messages, comments, mentions (Social Inbox extension)
create table if not exists public.additional_social_messages (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id) on delete cascade,
  account_id       uuid references public.additional_connected_accounts (id) on delete set null,
  provider         text not null,
  conversation_id  text not null,         -- the platform's chat / thread id
  external_id      text not null,         -- the platform's message id (duplicate prevention)
  channel_kind     text not null default 'message',
  direction        text not null default 'in',
  author_name      text,
  author_handle    text,
  contact_phone    text,
  contact_email    text,
  body             text not null default '',
  media            jsonb not null default '[]'::jsonb,
  status           text not null default 'received',
  lead_id          uuid references public.crm_leads (id) on delete set null,
  assigned_to      uuid references auth.users (id) on delete set null,
  is_read          boolean not null default false,
  sent_at          timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint additional_social_messages_kind_check check (channel_kind in ('message', 'comment', 'mention', 'reply', 'post')),
  constraint additional_social_messages_direction_check check (direction in ('in', 'out')),
  constraint additional_social_messages_status_check check (status in ('received', 'queued', 'sent', 'delivered', 'read', 'failed'))
);
create unique index if not exists additional_social_messages_key on public.additional_social_messages (company_id, provider, external_id);
create index if not exists additional_social_messages_conversation_idx on public.additional_social_messages (company_id, provider, conversation_id, sent_at);
create index if not exists additional_social_messages_unread_idx on public.additional_social_messages (company_id, is_read) where is_read = false;
create index if not exists additional_social_messages_lead_idx on public.additional_social_messages (lead_id) where lead_id is not null;

-- ---------------------------------------------------------------- business reviews (Google Business Profile)
create table if not exists public.additional_social_reviews (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete cascade,
  account_id     uuid references public.additional_connected_accounts (id) on delete cascade,
  provider       text not null,
  external_id    text not null,
  reviewer_name  text,
  rating         smallint,
  comment        text,
  reply          text,
  replied_at     timestamptz,
  review_time    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint additional_social_reviews_rating_check check (rating is null or rating between 1 and 5)
);
create unique index if not exists additional_social_reviews_key on public.additional_social_reviews (company_id, provider, external_id);

-- ---------------------------------------------------------------- inbound webhook ledger (idempotency)
create table if not exists public.additional_webhook_events (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid references public.companies (id) on delete cascade,
  provider      text not null,
  event_key     text not null,
  event_type    text,
  status        text not null default 'received',
  attempts      integer not null default 0,
  error         text,
  payload       jsonb not null default '{}'::jsonb,
  received_at   timestamptz not null default now(),
  processed_at  timestamptz,
  constraint additional_webhook_events_status_check check (status in ('received', 'processed', 'duplicate', 'ignored', 'failed'))
);
create unique index if not exists additional_webhook_events_key on public.additional_webhook_events (provider, event_key);
create index if not exists additional_webhook_events_company_idx on public.additional_webhook_events (company_id, received_at desc) where company_id is not null;

-- ---------------------------------------------------------------- activity log
create table if not exists public.additional_integration_logs (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete cascade,
  connection_id  uuid references public.additional_social_connections (id) on delete set null,
  provider       text not null,
  level          text not null default 'info',
  event          text not null,
  message        text not null,
  payload        jsonb not null default '{}'::jsonb,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  constraint additional_integration_logs_level_check check (level in ('debug', 'info', 'warn', 'error'))
);
create index if not exists additional_integration_logs_company_idx on public.additional_integration_logs (company_id, created_at desc);

-- ---------------------------------------------------------------- every inbound lead event and what became of it
create table if not exists public.additional_external_lead_events (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references public.companies (id) on delete cascade,
  account_id         uuid references public.additional_connected_accounts (id) on delete set null,
  provider           text not null,
  external_event_id  text not null,
  lead_id            uuid references public.crm_leads (id) on delete set null,
  outcome            text not null,
  sync_method        text not null default 'api',     -- api, webhook, partner_webhook, csv
  payload            jsonb not null default '{}'::jsonb,
  received_at        timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint additional_external_lead_events_outcome_check check (outcome in ('created', 'matched', 'duplicate', 'ignored', 'failed')),
  constraint additional_external_lead_events_method_check check (sync_method in ('api', 'webhook', 'partner_webhook', 'csv'))
);
create unique index if not exists additional_external_lead_events_key on public.additional_external_lead_events (company_id, provider, external_event_id);

-- ---------------------------------------------------------------- single-use OAuth state (server only)
create table if not exists public.additional_oauth_states (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references public.companies (id) on delete cascade,
  provider      text not null,
  state         text not null,
  code_verifier text,
  redirect_uri  text,
  metadata      jsonb not null default '{}'::jsonb,
  created_by    uuid references auth.users (id) on delete set null,
  expires_at    timestamptz not null default (now() + interval '10 minutes'),
  used_at       timestamptz,
  created_at    timestamptz not null default now()
);
create unique index if not exists additional_oauth_states_state_key on public.additional_oauth_states (state);

-- ---------------------------------------------------------------- updated_at
do $$
declare t text;
begin
  foreach t in array array['additional_social_connections', 'additional_connected_accounts', 'additional_social_posts',
    'additional_social_metrics', 'additional_social_messages', 'additional_social_reviews', 'additional_external_lead_events']
  loop
    execute format('drop trigger if exists trg_%s_updated_at on public.%I', t, t);
    execute format('create trigger trg_%s_updated_at before update on public.%I for each row execute function public.crm_set_updated_at()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------- row security
alter table public.additional_social_connections   enable row level security;
alter table public.additional_connected_accounts   enable row level security;
alter table public.additional_social_posts         enable row level security;
alter table public.additional_social_metrics       enable row level security;
alter table public.additional_social_messages      enable row level security;
alter table public.additional_social_reviews       enable row level security;
alter table public.additional_webhook_events       enable row level security;
alter table public.additional_integration_logs     enable row level security;
alter table public.additional_external_lead_events enable row level security;
alter table public.additional_oauth_states         enable row level security;

-- connections, accounts, posts, metrics, reviews, logs, lead events: owners, admins, both managers
do $$
declare t text;
begin
  foreach t in array array['additional_social_connections', 'additional_connected_accounts', 'additional_social_posts',
    'additional_social_metrics', 'additional_social_reviews', 'additional_integration_logs', 'additional_external_lead_events']
  loop
    execute format('drop policy if exists %s_select on public.%I', t, t);
    execute format('create policy %s_select on public.%I for select to authenticated using (public.crm_has_role(company_id, array[''owner'', ''admin'', ''manager'', ''marketing'']))', t, t);
  end loop;
end $$;
-- messages: the managers see all; a salesperson sees the conversations assigned to them or not assigned yet
drop policy if exists additional_social_messages_select on public.additional_social_messages;
create policy additional_social_messages_select on public.additional_social_messages for select to authenticated
  using (public.crm_has_role(company_id, array['owner', 'admin', 'manager', 'marketing'])
     or (public.crm_has_role(company_id, array['salesperson']) and (assigned_to is null or assigned_to = auth.uid())));
drop policy if exists additional_webhook_events_select on public.additional_webhook_events;
create policy additional_webhook_events_select on public.additional_webhook_events for select to authenticated
  using (company_id is not null and public.crm_has_role(company_id, array['owner', 'admin']));
-- additional_oauth_states: no browser policy at all (server only)

revoke all on public.additional_social_connections, public.additional_connected_accounts, public.additional_social_posts,
  public.additional_social_metrics, public.additional_social_messages, public.additional_social_reviews,
  public.additional_webhook_events, public.additional_integration_logs, public.additional_external_lead_events,
  public.additional_oauth_states from anon, authenticated;
-- the browser never sees tokens / secrets
grant select (id, company_id, provider, status, external_account_id, external_account_name, instance_url, token_expires_at,
  scopes, settings, approved_capabilities, last_sync_at, last_sync_status, last_error, last_error_at, connected_by,
  connected_at, created_at, updated_at) on public.additional_social_connections to authenticated;
grant select on public.additional_connected_accounts, public.additional_social_posts, public.additional_social_metrics,
  public.additional_social_messages, public.additional_social_reviews, public.additional_webhook_events,
  public.additional_integration_logs, public.additional_external_lead_events to authenticated;
grant all on public.additional_social_connections, public.additional_connected_accounts, public.additional_social_posts,
  public.additional_social_metrics, public.additional_social_messages, public.additional_social_reviews,
  public.additional_webhook_events, public.additional_integration_logs, public.additional_external_lead_events,
  public.additional_oauth_states to service_role;

commit;

notify pgrst, 'reload schema';

-- Link AI APIs for the whole company: the AI that hears the voice and the AI that answers, the same for every user of a
-- company. The keys are stored ENCRYPTED by the server and never sent back to a browser: the table has no access for
-- signed-in users at all; only the server (service key) reads and writes it (see server/companyAi.cjs).
-- Independent of the other updates. Safe to run more than once.

begin;

create table if not exists public.company_ai_settings (
  company_id uuid primary key references public.companies (id) on delete cascade,
  providers jsonb not null default '[]'::jsonb,   -- [{ id, provider, label, model, baseUrl?, key_enc, createdAt }]
  default_id text not null default 'server',      -- the AI that answers ('server' = built-in)
  mic_id text not null default 'browser',         -- the AI that hears ('browser' = the browser's own microphone)
  updated_at timestamptz not null default now(),
  updated_by uuid,
  updated_by_name text
);

alter table public.company_ai_settings enable row level security;
-- deliberately no policies: nobody signed in can read or change it
revoke all on public.company_ai_settings from anon, authenticated;

commit;

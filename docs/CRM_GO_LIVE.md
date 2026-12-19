# Leads CRM: go-live guide

This guide is for the person who sets up the Leads CRM in Argus Business Intelligence (BI). It covers:

1. The database updates to run.
2. The server settings in Vercel.
3. What to check before people rely on the CRM.

The app is at `https://with-cnc.vercel.app/crm`.

---

## 1. Database updates (Supabase → SQL Editor)

Run each file once, from `supabase/migrations/`, in the order below. Every file can safely be run again.

| # | File | What it adds | Needs first |
|---|------|--------------|-------------|
| 1 | `20261202000000_leads_crm.sql` | Leads, notes, follow-ups, activity history, notifications, roles | (none) |
| 2 | `20261203000000_crm_integrations.sql` | Platform connections, webhook log | 1 |
| 3 | `20261204000000_crm_app_settings.sql` | Server keys entered in the app | 2 |
| 4 | `20261216000000_crm_socialhub.sql` | Ad attribution on leads, campaigns, inbox, automations, audit log | 1–3 |
| 5 | `20261217000000_crm_marketing_role.sql` | Marketing Manager role | 4 |
| 6 | `20261220000000_crm_additional_channels.sql` | Additional Channels | 4, 5 |
| 7 | `20261224000000_crm_pipeline_stages.sql` | Demo / Quotation / Proforma / Payment Done stages | 4 |
| 8 | `20261227000000_crm_lead_interest.sql` | "Interested product / service" on leads | 1 |
| 9 | `20261228000000_crm_lead_contact_log.sql` | Call / WhatsApp / e-mail log on a lead | 1 |
| 10 | `20261229000000_crm_automations_v2.sql` | Automations v2 (WhatsApp / e-mail actions) | 4 |
| 11 | `20261230000000_crm_settings_prefs.sql` | Notification preferences, assignment rules | 4 |
| 12 | `20261231000000_crm_web_forms.sql` | Web forms and landing pages | 1 |
| 13 | `20270101000000_crm_customer_portal.sql` | Customer portal links and requests | 1 |
| 14 | `20270102000000_crm_conversion_tracking.sql` | Conversion tracking to Meta / Google Ads | 4 |
| 15 | `20270103000000_crm_security_hardening.sql` | Tighter write rules: no record can be moved to another company, campaign drafts stay in their company, portal links can only be revoked from the app, notes only by people who can still write | 1–14 (run it last) |

Important:

- **Do not run file 4 again after files 6, 7, 10 or 11.** Running it again puts back the older source and stage lists and the older automation functions. If it does get run again, run 6, 7, 10 and 11 once more afterwards.
- **Run file 15 again after running file 1, 5 or 13 again.** Those files put back the older, looser rules that file 15 tightens.
- **If file 14 was run before 19 Dec 2026, run it once more.** The later version also accepts the Demo, Quotation, Proforma and Payment Done stages.
- **The CRM tells you when an update is missing.** Until an update is run, its page shows a note naming the file, and the rest of the CRM keeps working.

---

## 2. Server settings (Vercel → Project → Settings → Environment Variables)

After changing any of these, redeploy.

### Needed for every platform

| Setting | What it is |
|---------|------------|
| `TOKEN_ENCRYPTION_KEY` | A Fernet key. Platform sign-ins are stored encrypted with it, and nothing is saved without it. Do not change it later: saved connections would have to be made again. |
| `PUBLIC_API_URL` | This site's address, for example `https://with-cnc.vercel.app`. Platform callbacks, web form links and portal links use it. |
| `CRON_SECRET` | **Set this.** Protects the daily run at `/api/crm/cron/automations`. Without it the address still works but anyone can trigger it (at most once per 10 minutes). It runs at 03:30 UTC (09:00 India time) and sends follow-up summaries, scheduled automations, queued messages and waiting conversion events. |

### Meta (Facebook / Instagram lead ads, campaigns, inbox, conversion tracking)

| Setting | Notes |
|---------|-------|
| `META_APP_ID`, `META_APP_SECRET` | From developers.facebook.com → your app → App settings → Basic |
| `META_WEBHOOK_VERIFY_TOKEN` | Any long random text; type the same text in the Meta app's Webhooks settings |
| `META_API_VERSION` | Optional, default `v21.0` |
| `META_REDIRECT_URI` | Optional, default `{PUBLIC_API_URL}/api/crm/oauth/facebook/callback` |

In the Meta app, do the following:

1. Add the OAuth redirect address above.
2. Set the webhook to `{PUBLIC_API_URL}/api/crm/webhooks/meta`.
3. Subscribe the webhook to the Page fields `leadgen`, `messages` and `message_echoes`.
4. Campaigns and conversion tracking need `ads_read` and `ads_management`, which need Meta app review. Until review passes, they work only for people with a role on the app.

### Google Ads (lead forms, campaigns, conversion tracking)

| Setting | Notes |
|---------|-------|
| `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET` | A Google Cloud OAuth client (Web application) |
| `GOOGLE_ADS_DEVELOPER_TOKEN` | Google Ads → Tools → API Center. A test-level token only works with test accounts. |
| `GOOGLE_ADS_LOGIN_CUSTOMER_ID` | Only if the accounts sit under a manager (MCC) account: the manager's ID |
| `GOOGLE_ADS_REDIRECT_URI` | Optional, default `{PUBLIC_API_URL}/api/crm/oauth/google_ads/callback` |
| `GOOGLE_ADS_API_VERSION` | Optional, default `v26` |

### LinkedIn (lead sync, campaigns)

| Setting | Notes |
|---------|-------|
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` | From the LinkedIn developer app. The client secret also checks the signature on every LinkedIn lead webhook: a webhook without a valid signature is refused. |
| `LINKEDIN_WEBHOOK_KEY` | Optional. Only if LinkedIn signs the webhooks with a different key than the client secret. |
| `LINKEDIN_REDIRECT_URI` | Optional, default `{PUBLIC_API_URL}/api/crm/oauth/linkedin/callback` |
| `LINKEDIN_SHARE`, `LINKEDIN_COMMUNITY_API` | `yes` only after the LinkedIn app has the **Share on LinkedIn** / **Community Management API** product (or use the switches in Integrations → Set up → LinkedIn). Without them BI asks only for sign-in. Asking for a product the app lacks makes LinkedIn show "Bummer, something went wrong". |
| `LINKEDIN_ADS_API` | Set to `yes` only after LinkedIn approves the Advertising API. Before that, LinkedIn refuses the sign-in if the advertising permissions are requested. |

---

## 3. Checks before go-live

### Automatic tests

```
npm run test:crm
```

All tests must pass. They cover:

- Webhook signatures and duplicate prevention
- Role permissions
- Lead mapping for Meta, Google and LinkedIn
- Web forms and the customer portal
- Conversion tracking
- Insights and lead scoring

They do not contact Meta, Google or Supabase.

### Meta campaigns: check after every change that touches the CRM

The CRM work after the Meta integration was built did not change the Meta campaign code. Still, check this list after each release, with a real ad account and a small budget:

- [ ] **Connect:** Integrations shows Facebook as connected, with the right Page and ad account.
- [ ] **Sync:** Campaign Manager → Sync. Campaigns, ad sets, ads and the last 30 days of spend appear, and the numbers match Ads Manager.
- [ ] **Create:** the campaign wizard (6 steps) makes a campaign that appears in Ads Manager as Paused.
- [ ] **Publish:** an owner or admin publishes the campaign. Ads Manager shows it as Active or In review.
- [ ] **Pause:** in Campaign Manager, pause the campaign. Ads Manager shows Paused, and the CRM shows the same only after Meta confirmed.
- [ ] **Resume:** resume the campaign. Ads Manager shows it as Active again.
- [ ] **Budget:** change the daily budget. Ads Manager shows the new amount.
- [ ] **Lead ads:** submit a test lead (Meta Lead Ads Testing Tool). It appears in Leads within a minute, only once, with the campaign, ad and form filled in.

### New features: quick checks

- [ ] **Web forms:**
  1. Make a form and open its public link.
  2. Send an entry. A Website Form lead appears with the campaign tags from the link.
- [ ] **Customer portal:**
  1. On a lead, make a portal link and open it in a private window.
  2. Send a message. It appears under Customer Portal and as a note on the lead.
- [ ] **Conversion tracking (Meta):**
  1. Choose the dataset, paste a Test event code, and switch it on.
  2. Move a Meta lead-form lead to Won, then press Send now.
  3. The event appears in Events Manager → Test events.
  4. Remove the test code afterwards.
- [ ] **Conversion tracking (Google Ads):**
  1. Choose an "Import from clicks" conversion action and switch it on.
  2. Move a lead that has a Google click ID to Won.
  3. After a few hours, Google Ads shows it under Conversions → Uploads.
- [ ] **Insights:** open Analytics → Insights. The numbers match a quick count on the Leads page for the same period.

/**
 * ADDITIONAL CHANNELS — capability registry (server side, the source of truth for what may be shown as working).
 * Independent of the Facebook / Instagram / LinkedIn / Google Ads integrations (server/crm/*.cjs), which this module
 * never reads or changes.
 *
 * For every platform:
 *   caps   what the platform's OFFICIAL API offers for a business account:
 *            'yes'       available with normal app access
 *            'approval'  available only after the platform grants extra access (ads APIs, partner programmes ...)
 *            'no'        the platform's API does not offer it
 *   keys   server settings the BI owner must add before anyone can connect (never sent to the browser)
 *   auth   how a company connects: oauth2, oauth2_pkce, instance_oauth (Mastodon: per server), app_password (Bluesky),
 *          bot_token (Telegram), system_token (WhatsApp Cloud API), none
 *   restrictedIn  ISO countries where the platform is not lawfully available (no connection workflow is offered)
 *
 * What this server has actually built is listed in IMPLEMENTED (per platform, per capability). A capability is never
 * reported as working just because an account is connected: see capabilityStatus().
 */
'use strict';

const CAPABILITIES = ['connect', 'publish', 'schedule', 'analytics', 'interactions', 'messaging', 'reviews', 'leads', 'ads_manage', 'ads_report'];

const GBP_SCOPE = 'https://www.googleapis.com/auth/business.manage';

const PROVIDERS = {
  x: {
    name: 'X (Twitter)', group: 'social', auth: 'oauth2_pkce', keys: ['X_CLIENT_ID', 'X_CLIENT_SECRET'],
    caps: { connect: 'yes', publish: 'yes', schedule: 'no', analytics: 'yes', interactions: 'yes', messaging: 'approval', reviews: 'no', leads: 'yes', ads_manage: 'approval', ads_report: 'approval' },
    approvalKeys: { messaging: 'X_DM_ACCESS', ads_manage: 'X_ADS_API', ads_report: 'X_ADS_API' },
    scopesFor: { publish: ['tweet.write'], analytics: ['tweet.read', 'users.read'], interactions: ['tweet.read'] },
    // X Ads API: a separate OAuth 1.0a sign-in (X_ADS_CONSUMER_KEY / X_ADS_CONSUMER_SECRET of the app X approved for ads)
    note: 'X API access is paid per use; posting and reading count against your plan. X Ads needs X to approve the app for the Ads API and a separate "Sign in to X Ads".',
    docs: 'https://developer.x.com/en/portal/dashboard',
  },
  google_business: {
    name: 'Google Business Profile', group: 'local', auth: 'oauth2', keys: ['GBP_CLIENT_ID', 'GBP_CLIENT_SECRET'],
    caps: { connect: 'approval', publish: 'approval', schedule: 'no', analytics: 'approval', interactions: 'no', messaging: 'no', reviews: 'approval', leads: 'no', ads_manage: 'no', ads_report: 'no' },
    scopesFor: { publish: [GBP_SCOPE], analytics: [GBP_SCOPE], reviews: [GBP_SCOPE] },
    approvalKeys: { connect: 'GBP_API_ACCESS', publish: 'GBP_API_ACCESS', analytics: 'GBP_API_ACCESS', reviews: 'GBP_API_ACCESS' },
    note: 'Google grants Business Profile API access on request (GBP API access form). Reviews and views are not leads; website leads are tracked with campaign links.',
    docs: 'https://developers.google.com/my-business/content/prereqs',
  },
  pinterest: {
    name: 'Pinterest', group: 'social', auth: 'oauth2', keys: ['PINTEREST_APP_ID', 'PINTEREST_APP_SECRET'],
    caps: { connect: 'yes', publish: 'yes', schedule: 'no', analytics: 'yes', interactions: 'no', messaging: 'no', reviews: 'no', leads: 'approval', ads_manage: 'approval', ads_report: 'approval' },
    approvalKeys: { leads: 'PINTEREST_ADS_API', ads_manage: 'PINTEREST_ADS_API', ads_report: 'PINTEREST_ADS_API' },
    scopesFor: { publish: ['pins:write', 'boards:read'], analytics: ['user_accounts:read'], ads_report: ['ads:read'], ads_manage: ['ads:write'] },
    note: 'Needs a Pinterest business account. Ads APIs need Standard access for the app.',
    docs: 'https://developers.pinterest.com/apps/',
  },
  threads: {
    name: 'Threads', group: 'social', auth: 'oauth2', keys: ['THREADS_APP_ID', 'THREADS_APP_SECRET'],
    caps: { connect: 'yes', publish: 'yes', schedule: 'no', analytics: 'yes', interactions: 'yes', messaging: 'no', reviews: 'no', leads: 'yes', ads_manage: 'no', ads_report: 'no' },
    scopesFor: { publish: ['threads_content_publish'], analytics: ['threads_manage_insights'], interactions: ['threads_read_replies'] },
    note: 'Separate Threads app and sign-in; the Facebook / Instagram connection is not used or changed.',
    docs: 'https://developers.facebook.com/docs/threads',
  },
  bluesky: {
    name: 'Bluesky', group: 'social', auth: 'app_password', keys: [],
    caps: { connect: 'yes', publish: 'yes', schedule: 'no', analytics: 'yes', interactions: 'yes', messaging: 'no', reviews: 'no', leads: 'yes', ads_manage: 'no', ads_report: 'no' },
    note: 'Connects with the account handle and an App Password made in Bluesky settings (never the main password).',
    docs: 'https://docs.bsky.app/',
  },
  mastodon: {
    name: 'Mastodon', group: 'social', auth: 'instance_oauth', keys: [],
    caps: { connect: 'yes', publish: 'yes', schedule: 'yes', analytics: 'no', interactions: 'yes', messaging: 'no', reviews: 'no', leads: 'yes', ads_manage: 'no', ads_report: 'no' },
    note: 'Choose your Mastodon server first; each server registers the app itself and may limit what is allowed.',
    docs: 'https://docs.joinmastodon.org/client/intro/',
  },
  whatsapp: {
    name: 'WhatsApp Business', group: 'messaging', auth: 'system_token', keys: ['WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN'],
    caps: { connect: 'yes', publish: 'no', schedule: 'no', analytics: 'no', interactions: 'no', messaging: 'yes', reviews: 'no', leads: 'yes', ads_manage: 'no', ads_report: 'no' },
    note: 'WhatsApp Business Platform (Cloud API), separate from the Facebook / Instagram connection. Customers must message first or have opted in; only approved templates outside the 24-hour window; no bulk unsolicited messages.',
    docs: 'https://developers.facebook.com/docs/whatsapp/cloud-api/get-started',
  },
  telegram: {
    name: 'Telegram Business', group: 'messaging', auth: 'bot_token', keys: [],
    caps: { connect: 'yes', publish: 'no', schedule: 'no', analytics: 'no', interactions: 'no', messaging: 'yes', reviews: 'no', leads: 'yes', ads_manage: 'no', ads_report: 'no' },
    note: 'Connects a bot made with @BotFather. A Telegram Business account can link that bot (Business > Chatbots) so it answers its chats. A normal user account cannot be connected as a bot.',
    docs: 'https://core.telegram.org/bots/api',
  },
  arattai: {
    name: 'Arattai Business Platform', group: 'messaging', auth: 'oauth2', keys: ['ARATTAI_CLIENT_ID', 'ARATTAI_CLIENT_SECRET'],
    caps: { connect: 'approval', publish: 'no', schedule: 'no', analytics: 'no', interactions: 'no', messaging: 'approval', reviews: 'no', leads: 'approval', ads_manage: 'no', ads_report: 'no' },
    approvalKeys: { connect: 'ARATTAI_PLATFORM_ACCESS', messaging: 'ARATTAI_PLATFORM_ACCESS', leads: 'ARATTAI_PLATFORM_ACCESS' },
    scopesFor: { messaging: ['ArattaiBusiness.messages.CREATE'] },
    note: 'The Arattai Business Platform (REST API, business.arattai.in) — not the free Arattai Business App. Needs a verified business and approved message templates for business-initiated messages.',
    docs: 'https://www.arattaibusiness.in/business-platform/developers/introduction/',
  },
  snapchat: {
    name: 'Snapchat', group: 'local', auth: 'oauth2', keys: ['SNAPCHAT_CLIENT_ID', 'SNAPCHAT_CLIENT_SECRET'],
    caps: { connect: 'yes', publish: 'no', schedule: 'no', analytics: 'no', interactions: 'no', messaging: 'no', reviews: 'no', leads: 'approval', ads_manage: 'approval', ads_report: 'yes' },
    approvalKeys: { leads: 'SNAPCHAT_LEADS_ACCESS', ads_manage: 'SNAPCHAT_ADS_MANAGE' },
    note: 'Snapchat Marketing API (ad accounts). Lead-form submissions only through an officially supported method; otherwise a partner webhook or CSV import is used and shown as such.',
    docs: 'https://developers.snap.com/api/marketing-api/Ads-API/introduction',
  },
  tiktok: {
    name: 'TikTok', group: 'restricted', auth: 'oauth2', keys: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'],
    restrictedIn: ['IN'],
    caps: { connect: 'yes', publish: 'yes', schedule: 'no', analytics: 'yes', interactions: 'no', messaging: 'no', reviews: 'no', leads: 'approval', ads_manage: 'approval', ads_report: 'approval' },
    note: 'TikTok is blocked in India by government order; no connection is offered for India-based organisations. Kept ready for lawful use in other countries.',
    docs: 'https://developers.tiktok.com/',
  },
};

/** What this server has actually built, per platform (filled in phase by phase). */
const IMPLEMENTED = {
  // phase B
  x: ['connect', 'publish', 'analytics', 'interactions', 'leads', 'ads_report', 'ads_manage'],   // ads: X Ads (OAuth 1.0a)
  google_business: ['connect', 'publish', 'analytics', 'reviews'],
  pinterest: ['connect', 'publish', 'analytics', 'ads_report', 'ads_manage'],   // ads: phase D
  threads: ['connect', 'publish', 'analytics', 'interactions', 'leads'],
  // phase D
  bluesky: ['connect', 'publish', 'analytics', 'interactions', 'leads'],
  mastodon: ['connect', 'publish', 'schedule', 'interactions', 'leads'],
  // phase C
  whatsapp: ['connect', 'messaging', 'leads'],
  telegram: ['connect', 'messaging', 'leads'],
  arattai: ['connect', 'messaging', 'leads'],
  snapchat: ['connect', 'ads_report', 'ads_manage'],
  tiktok: [],
};

const isRestricted = (p, country) => !!(p.restrictedIn && p.restrictedIn.includes(String(country || '').toUpperCase()));
const implemented = (key, cap) => (IMPLEMENTED[key] || []).includes(cap);

/**
 * One capability's state for one company:
 *  region_restricted · not_supported · not_implemented · approval_required · permission_missing · connected · supported
 */
function capabilityStatus(key, cap, { country, conn, env }) {
  const p = PROVIDERS[key];
  const platform = p.caps[cap] || 'no';
  if (isRestricted(p, country)) return 'region_restricted';
  if (platform === 'no') return 'not_supported';
  if (!implemented(key, cap)) return 'not_implemented';
  const approved = (conn && Array.isArray(conn.approved_capabilities) && conn.approved_capabilities.includes(cap))
    || (p.approvalKeys && p.approvalKeys[cap] && String(env(p.approvalKeys[cap]) || '').toLowerCase() === 'yes');
  if (platform === 'approval' && !approved) return 'approval_required';
  if (conn && conn.status === 'connected') {
    const need = (p.scopesFor && p.scopesFor[cap]) || [];
    const have = new Set(conn.scopes || []);
    return need.every((s) => have.has(s)) ? 'connected' : 'permission_missing';
  }
  return 'supported';
}

module.exports = { CAPABILITIES, PROVIDERS, IMPLEMENTED, capabilityStatus, isRestricted, implemented };

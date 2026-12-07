/**
 * ADDITIONAL CHANNELS — one-time app setup per platform, in plain steps.
 * A BI Super Admin pastes a platform's app keys on the Integrations page instead of the server environment. They are
 * kept the same way as the existing Meta / LinkedIn app keys: encrypted in crm_app_settings (server only, SQL
 * 20261204000000_crm_app_settings.sql); a value set in the server environment always wins and cannot be changed here.
 *
 *   GET  /api/crm/companies/:companyId/additional/setup/:provider   steps, addresses to paste, which keys are saved
 *   POST /api/crm/companies/:companyId/additional/setup/:provider   save keys / approvals (BI Super Admin only)
 */
'use strict';

const k = (key, label, help, secret) => ({ key, label, help: help || null, secret: !!secret });
const ok = (key, label, help) => ({ key, label, help: help || null });

/** What each platform needs. Platforms without an entry need nothing: the company just presses Connect. */
const GUIDES = {
  x: {
    portal: { label: 'X Developer Portal', url: 'https://developer.x.com/en/portal/dashboard' },
    steps: [
      'Open the X Developer Portal and create a Project and an App (any paid or pay-per-use plan).',
      'In the app, open "User authentication settings": turn on OAuth 2.0, choose "Web App", and paste the Callback address below.',
      'Open "Keys and tokens" and copy the OAuth 2.0 Client ID and Client Secret into the boxes below.',
    ],
    callbacks: ['oauth'],
    keys: [k('X_CLIENT_ID', 'Client ID'), k('X_CLIENT_SECRET', 'Client Secret', null, true)],
    optional: {
      title: 'X Ads (optional)',
      text: 'Only if X has approved your app for the Ads API. Use the app\'s API Key and Secret, and also add the "X Ads callback" address below to the app.',
      callbacks: ['ads'],
      keys: [k('X_ADS_CONSUMER_KEY', 'API Key (Consumer Key)'), k('X_ADS_CONSUMER_SECRET', 'API Key Secret', null, true)],
      approvals: [ok('X_ADS_API', 'X has approved this app for the Ads API')],
    },
  },
  google_business: {
    portal: { label: 'Google Cloud Console', url: 'https://console.cloud.google.com/apis/credentials' },
    steps: [
      'Ask Google for Business Profile API access (Google\'s "GBP API access" request form) and wait for the approval e-mail.',
      'In Google Cloud Console, enable the Business Profile APIs, then create an OAuth client ID of type "Web application".',
      'Add the Callback address below under "Authorised redirect URIs" and copy the Client ID and Client Secret below.',
      'Tick the approval box once Google has approved your project.',
    ],
    callbacks: ['oauth'],
    keys: [k('GBP_CLIENT_ID', 'Client ID'), k('GBP_CLIENT_SECRET', 'Client Secret', null, true)],
    approvals: [ok('GBP_API_ACCESS', 'Google has approved this project for the Business Profile APIs')],
  },
  pinterest: {
    portal: { label: 'Pinterest Developers', url: 'https://developers.pinterest.com/apps/' },
    steps: [
      'Sign in with a Pinterest business account and create an app on Pinterest Developers.',
      'Add the Callback address below as the app\'s redirect URI.',
      'Copy the App ID and App secret key into the boxes below.',
    ],
    callbacks: ['oauth'],
    keys: [k('PINTEREST_APP_ID', 'App ID'), k('PINTEREST_APP_SECRET', 'App secret key', null, true)],
    optional: {
      title: 'Pinterest Ads (optional)',
      text: 'Only once Pinterest has given the app Standard access. After ticking it, connect Pinterest again so it allows ads.',
      approvals: [ok('PINTEREST_ADS_API', 'Pinterest has given this app Standard (ads) access')],
    },
  },
  threads: {
    portal: { label: 'Meta for Developers', url: 'https://developers.facebook.com/apps/' },
    steps: [
      'Create an app on Meta for Developers and choose the "Access the Threads API" use case.',
      'In the Threads settings of that app, add the Callback address below as a redirect callback URL.',
      'Copy the Threads App ID and Threads App Secret into the boxes below.',
    ],
    callbacks: ['oauth'],
    keys: [k('THREADS_APP_ID', 'Threads App ID'), k('THREADS_APP_SECRET', 'Threads App Secret', null, true)],
  },
  whatsapp: {
    portal: { label: 'Meta for Developers', url: 'https://developers.facebook.com/apps/' },
    steps: [
      'Create an app on Meta for Developers with the WhatsApp product and a WhatsApp Business account.',
      'Copy the app\'s App Secret (App settings > Basic) into the box below, and choose any verify word (or press Generate).',
      'In WhatsApp > Configuration, paste the Webhook address and the same verify word, then subscribe to "messages".',
      'Then press Connect here and enter the phone number ID, business account ID and a permanent token.',
    ],
    callbacks: ['webhook'],
    keys: [k('WHATSAPP_APP_SECRET', 'App Secret', null, true), k('WHATSAPP_VERIFY_TOKEN', 'Verify word', 'Any long random text; type the same in the Meta app.')],
  },
  arattai: {
    portal: { label: 'Arattai API Console', url: 'https://api-console.arattai.in/' },
    steps: [
      'Your company needs Arattai Business Platform access (not the free Arattai Business app). Ask Arattai for it first.',
      'In the Arattai API Console, create a "Server-based" client and add the Callback address below as its redirect URI.',
      'Copy the Client ID and Client Secret below, and tick the approval box once Arattai has given access.',
    ],
    callbacks: ['oauth'],
    keys: [k('ARATTAI_CLIENT_ID', 'Client ID'), k('ARATTAI_CLIENT_SECRET', 'Client Secret', null, true)],
    approvals: [ok('ARATTAI_PLATFORM_ACCESS', 'Arattai has given us Business Platform access')],
  },
  snapchat: {
    portal: { label: 'Snapchat Business Manager', url: 'https://business.snapchat.com/' },
    steps: [
      'In Snapchat Business Manager open Business Details and create an OAuth app.',
      'Add the Callback address below as its redirect URI.',
      'Copy the OAuth Client ID and Client Secret into the boxes below.',
    ],
    callbacks: ['oauth'],
    keys: [k('SNAPCHAT_CLIENT_ID', 'Client ID'), k('SNAPCHAT_CLIENT_SECRET', 'Client Secret', null, true)],
    optional: {
      title: 'Change campaigns (optional)',
      text: 'Allow pausing, starting and re-budgeting campaigns from the CRM once Snapchat has approved it for the app.',
      approvals: [ok('SNAPCHAT_ADS_MANAGE', 'Snapchat allows this app to manage campaigns')],
    },
  },
};

const NO_SETUP = {
  bluesky: 'Nothing to set up. Press Connect and sign in with your Bluesky handle and an App Password (Bluesky > Settings > Privacy and security > App passwords).',
  mastodon: 'Nothing to set up. Press Connect and type your Mastodon server (for example mastodon.social).',
  telegram: 'Nothing to set up. Make a bot with @BotFather in Telegram, then press Connect and paste the bot token.',
};

module.exports = function mountSetup(app, ctx) {
  const { P, CrmError, caller, send, R, base, appKeys } = ctx;
  const READ_ROLES = ['owner', 'admin', 'manager', 'marketing'];

  const addresses = (key) => ({
    oauth: { label: 'Callback address', url: P.env(`${key.toUpperCase()}_REDIRECT_URI`) || `${P.PUBLIC_URL()}/api/crm/additional/oauth/${key}/callback` },
    ads: { label: 'X Ads callback address', url: P.env(`${key.toUpperCase()}_ADS_REDIRECT_URI`) || `${P.PUBLIC_URL()}/api/crm/additional/oauth/${key}/ads-callback` },
    webhook: { label: 'Webhook address', url: `${P.PUBLIC_URL()}/api/crm/additional/webhooks/${key}` },
  });

  const keyView = (f, isSuper) => {
    const v = P.env(f.key);
    return { ...f, set: !!v, from_server: P.fromServer(f.key), value: isSuper && v && !f.secret ? v : null };
  };
  const approvalView = (a) => ({ ...a, on: /^yes$/i.test(String(P.env(a.key) || '')), from_server: P.fromServer(a.key) });
  const allKeys = (g) => [...(g.keys || []), ...((g.optional && g.optional.keys) || [])];
  const allApprovals = (g) => [...(g.approvals || []), ...((g.optional && g.optional.approvals) || [])];

  /** Whether the required part of the setup is done (optional ads parts do not count). */
  function setupState(key) {
    const g = GUIDES[key];
    if (!g) return { needed: false, done: true };
    const done = (g.keys || []).every((f) => !!P.env(f.key)) && (g.approvals || []).every((a) => /^yes$/i.test(String(P.env(a.key) || '')));
    return { needed: true, done };
  }

  async function view(req, key) {
    const g = GUIDES[key];
    let isSuper = false;
    try { isSuper = !!(await appKeys.signedIn(req)).isSuper; } catch { /* not a BI user: read only */ }
    const at = addresses(key);
    if (!g) return { provider: key, name: R.PROVIDERS[key].name, needed: false, text: NO_SETUP[key] || 'Nothing to set up.', can_edit: false };
    return {
      provider: key, name: R.PROVIDERS[key].name, needed: true, done: setupState(key).done, can_edit: isSuper, table_ready: appKeys.tableReady(),
      portal: g.portal, steps: g.steps, callbacks: (g.callbacks || []).map((c) => at[c]),
      keys: (g.keys || []).map((f) => keyView(f, isSuper)), approvals: (g.approvals || []).map(approvalView),
      optional: g.optional ? {
        title: g.optional.title, text: g.optional.text, callbacks: (g.optional.callbacks || []).map((c) => at[c]),
        keys: (g.optional.keys || []).map((f) => keyView(f, isSuper)), approvals: (g.optional.approvals || []).map(approvalView),
      } : null,
    };
  }

  app.get(`${base}/setup/:provider`, async (req, res) => {
    try {
      await caller(req, READ_ROLES);
      const key = String(req.params.provider || '');
      if (!R.PROVIDERS[key]) throw new CrmError(404, 'not_found', 'Unknown channel.');
      res.json(await view(req, key));
    } catch (e) { send(res, e); }
  });

  app.post(`${base}/setup/:provider`, async (req, res) => {
    try {
      const me = await appKeys.signedIn(req);
      if (!me.isSuper) throw new CrmError(403, 'forbidden', 'Only a BI Super Admin can save app keys.');
      const key = String(req.params.provider || '');
      const g = GUIDES[key];
      if (!R.PROVIDERS[key] || !g) throw new CrmError(404, 'not_found', 'This channel has nothing to set up.');
      const b = req.body || {};
      const values = b.values && typeof b.values === 'object' ? b.values : {};
      const approvals = b.approvals && typeof b.approvals === 'object' ? b.approvals : {};
      const pairs = [];
      for (const f of allKeys(g)) {
        const v = typeof values[f.key] === 'string' ? values[f.key].trim() : '';
        if (!v) continue;                           // empty = keep what is saved
        if (P.fromServer(f.key)) continue;          // the server environment wins
        if (v.length > 500 || /\s/.test(v)) throw new CrmError(422, 'validation_error', `${f.label}: paste the value without spaces.`);
        pairs.push([f.key, v]);
      }
      for (const a of allApprovals(g)) {
        if (typeof approvals[a.key] !== 'boolean' || P.fromServer(a.key)) continue;
        pairs.push([a.key, approvals[a.key] ? 'yes' : 'no']);
      }
      if (pairs.length) await appKeys.save(pairs, me.user.id);
      res.json(await view(req, key));
    } catch (e) { send(res, e); }
  });

  return { setupState };
};

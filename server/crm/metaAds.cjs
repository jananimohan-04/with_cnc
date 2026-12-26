/**
 * Leads CRM → Campaign Manager: Meta (Facebook / Instagram) advertising through the official Marketing API.
 * A separate adapter so it can be built and tested on its own. Uses the company's stored Meta connection
 * (crm_social_connections, token encrypted). Tables: 20261216000000_crm_socialhub.sql.
 *
 * Signed in (Authorization: Bearer <BI token>):
 *   GET  /api/crm/companies/:companyId/meta/assets                 pages + ad accounts the connection can use (live from Meta)
 *   POST /api/crm/companies/:companyId/meta/sync-ads               ad accounts, campaigns, ad sets, ads, lead forms, daily insights
 *   POST /api/crm/companies/:companyId/meta/ad-accounts/select     { ad_account_id } the account the CRM works with
 *   POST /api/crm/companies/:companyId/meta/objects/:objectId/status   { status: ACTIVE|PAUSED, confirm: true }  campaign / ad set / ad
 *   POST /api/crm/companies/:companyId/meta/objects/:objectId/budget   { daily_budget | lifetime_budget, confirm: true } campaign / ad set
 *   POST /api/crm/companies/:companyId/meta/lead-forms             { page_id, name, questions, privacy_policy_url, ... } new instant form
 *   POST /api/crm/companies/:companyId/meta/media                  { kind: image|video, storage_path } upload to the ad account
 *   POST /api/crm/companies/:companyId/meta/publish                { draft_id, confirm: true, ... } campaign -> ad set -> creative -> ad
 *        campaign.objective may also be WHATSAPP: a Click to WhatsApp ad (Engagement objective, conversations in WhatsApp)
 *   GET  /api/crm/companies/:companyId/meta/geo-search?q=           countries, states, cities, PIN codes for targeting
 *   GET  /api/crm/companies/:companyId/meta/ad-accounts/:id/billing  account status, spend, balance, payment method on file
 *
 * Nothing is shown as published / paused / changed until Meta answers with success: the CRM row is written from
 * Meta's own read-back. Writes to Meta (publish, status, budget, forms, media) are for owners and admins only;
 * syncing is also open to managers. Every write is recorded in crm_integration_logs (and crm_audit_logs by trigger).
 */
'use strict';
const dns = require('dns').promises;
const net = require('net');

const ZERO_DECIMAL = new Set(['BIF', 'CLP', 'CRC', 'HUF', 'ISK', 'IDR', 'JPY', 'KRW', 'PYG', 'TWD', 'VND', 'COP']);
const PUBLISH_ROLES = ['owner', 'admin'];
const SYNC_ROLES = ['owner', 'admin', 'marketing'];   // Marketing Manager; publishing stays with owners / admins
const OBJECTIVES = ['OUTCOME_LEADS', 'OUTCOME_TRAFFIC', 'OUTCOME_AWARENESS', 'OUTCOME_ENGAGEMENT', 'OUTCOME_SALES', 'OUTCOME_APP_PROMOTION'];
const CTAS = ['SIGN_UP', 'LEARN_MORE', 'APPLY_NOW', 'GET_QUOTE', 'SUBSCRIBE', 'CONTACT_US', 'BOOK_TRAVEL', 'DOWNLOAD', 'GET_OFFER', 'SHOP_NOW', 'ORDER_NOW', 'REQUEST_TIME', 'SEE_MORE'];
const QUESTION_TYPES = ['FULL_NAME', 'FIRST_NAME', 'LAST_NAME', 'EMAIL', 'PHONE', 'CITY', 'STATE', 'COUNTRY', 'ZIP', 'COMPANY_NAME', 'JOB_TITLE', 'WORK_EMAIL', 'WORK_PHONE_NUMBER'];
const MEDIA_BUCKET = 'crm-ad-media';
const VALID_DEVICES = new Set(['mobile', 'desktop']);
const PLACEMENT_SPEC = {
  facebook: { key: 'facebook_positions', values: new Set(['feed', 'facebook_reels', 'story', 'video_feeds', 'instream_video', 'marketplace', 'search', 'profile_feed', 'right_hand_column']) },
  instagram: { key: 'instagram_positions', values: new Set(['stream', 'reels', 'story', 'explore_home', 'profile_feed', 'ig_search']) },
  messenger: { key: 'messenger_positions', values: new Set(['messenger_home', 'story']) },
  threads: { key: 'threads_positions', values: new Set(['threads_stream']) },
  audience_network: { key: 'audience_network_positions', values: new Set(['classic', 'rewarded_video', 'instream_video']) },
};

/** Normalizes and validates an optional Click-to-WhatsApp phone number (country code required). */
function normalizeWhatsAppNumber(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return { error: null, digits: '' };
  const hasPlus = clean.startsWith('+') || clean.startsWith('00');
  const digits = clean.replace(/[^\d]/g, '').replace(/^00/, '');
  if (!/^\d{8,15}$/.test(digits)) {
    return { error: 'The WhatsApp number must be 8-15 digits with country code (e.g. 919876543210).', digits: '' };
  }
  if (!hasPlus && /^[6-9]\d{9}$/.test(digits)) {
    return {
      error: `Include the country code before "${digits}" (e.g. 91${digits}), or leave the WhatsApp number empty to use the Facebook Page's default linked WhatsApp.`,
      digits: '',
    };
  }
  return { error: null, digits };
}

/** Sanitizes manual device, platform and position fields onto Meta AdSet targeting. */
function buildPlacementTargeting(s) {
  if (!s || s.placements === 'automatic' || !Array.isArray(s.publisher_platforms)) return {};
  const platforms = [...new Set(s.publisher_platforms.filter((p) => Object.prototype.hasOwnProperty.call(PLACEMENT_SPEC, p)))];
  if (!platforms.length) return {};
  const out = { publisher_platforms: platforms };
  if (Array.isArray(s.device_platforms)) {
    const devices = [...new Set(s.device_platforms.filter((d) => VALID_DEVICES.has(d)))];
    if (devices.length > 0 && devices.length < VALID_DEVICES.size) out.device_platforms = devices;
  }
  for (const plat of platforms) {
    const spec = PLACEMENT_SPEC[plat];
    if (!Array.isArray(s[spec.key])) continue;
    const pos = [...new Set(s[spec.key].filter((v) => spec.values.has(v)))];
    if (pos.length) out[spec.key] = pos;
  }
  return out;
}

/** Validates ad set start/end times and optional Meta lifetime dayparting schedule. */
function buildAdSetSchedule(s, budgetKey) {
  const row = s || {};
  let startDate = null;
  let endDate = null;
  if (row.start_time) {
    startDate = new Date(row.start_time);
    if (Number.isNaN(startDate.getTime())) return { error: 'Give a valid start date and time.', params: {} };
  }
  if (row.end_time) {
    endDate = new Date(row.end_time);
    if (Number.isNaN(endDate.getTime())) return { error: 'Give a valid end date and time.', params: {} };
  }
  if (budgetKey === 'lifetime_budget' && !endDate) {
    return { error: 'A lifetime budget needs an end date.', params: {} };
  }
  if (startDate && endDate && endDate.getTime() <= startDate.getTime()) {
    return { error: 'The end date and time must be after the start date and time.', params: {} };
  }
  if (budgetKey === 'daily_budget' && startDate && endDate && endDate.getTime() - startDate.getTime() < 24 * 60 * 60 * 1000) {
    return { error: 'Meta requires a lifetime budget when scheduling an ad set for less than 24 hours.', params: {} };
  }

  const params = {
    ...(startDate ? { start_time: startDate.toISOString() } : {}),
    ...(endDate ? { end_time: endDate.toISOString() } : {}),
  };

  const wantsDayparting = (Array.isArray(row.adset_schedule) && row.adset_schedule.length > 0)
    || (Array.isArray(row.pacing_type) && row.pacing_type.includes('day_parting'));
  if (!wantsDayparting) return { error: null, params };

  if (budgetKey !== 'lifetime_budget') {
    return { error: 'Running ads on specific days and hours requires a lifetime budget.', params: {} };
  }
  if (!Array.isArray(row.adset_schedule) || !row.adset_schedule.length) {
    return { error: 'Add at least one day and hour window for the ad schedule.', params: {} };
  }

  const schedule = [];
  for (const w of row.adset_schedule) {
    if (!w || !Array.isArray(w.days)) {
      return { error: 'Each schedule window must pick at least one day and valid full-hour start/end times.', params: {} };
    }
    const days = [...new Set(w.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
    const startMin = Number(w.start_minute);
    const endMin = Number(w.end_minute);
    const validMins = Number.isInteger(startMin) && Number.isInteger(endMin)
      && startMin >= 0 && startMin < 1440 && startMin % 60 === 0
      && endMin > startMin && endMin <= 1440 && endMin % 60 === 0;
    if (!days.length || !validMins) {
      return { error: 'Each schedule window must pick at least one day and valid full-hour start/end times.', params: {} };
    }
    const tz = String(w.timezone_type || '').toUpperCase() === 'ADVERTISER' ? 'ADVERTISER' : 'USER';
    schedule.push({ start_minute: startMin, end_minute: endMin, days, timezone_type: tz });
  }

  return { error: null, params: { ...params, pacing_type: ['day_parting'], adset_schedule: schedule } };
}

const IMAGE_EXTS = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif']);
const VIDEO_EXTS = new Set(['mp4', 'mov', 'm4v', 'webm', 'avi']);
const PREVIEW_FORMATS = new Set([
  'DESKTOP_FEED_STANDARD', 'MOBILE_FEED_STANDARD', 'INSTAGRAM_STANDARD',
  'INSTAGRAM_STORY', 'FACEBOOK_STORY_MOBILE', 'REELS_MOBILE', 'INSTAGRAM_REELS',
]);

/** Infers image/video kind from a storage filename or MIME/extension. */
function classifyMediaExt(name) {
  const clean = String(name || '').split('?')[0].split('#')[0].toLowerCase();
  const dot = clean.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = clean.slice(dot + 1);
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  return null;
}

/** Validates remote HTTPS media URLs and rejects loopback/private/IP literal SSRF targets. */
function validateRemoteMediaUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (u.port && u.port !== '443') return null;
    const host = u.hostname.toLowerCase();
    if (!host || net.isIP(host)) return null;
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function isPrivateIpAddress(ip) {
  const addr = String(ip || '').toLowerCase();
  if (!addr) return true;
  if (addr === '::1' || addr === '::' || addr.startsWith('fe80:') || addr.startsWith('fc') || addr.startsWith('fd')) return true;
  if (addr.startsWith('::ffff:')) return isPrivateIpAddress(addr.slice(7));
  const parts = addr.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** Normalizes Instagram Graph /{ig_id}/media rows (photos, videos, Reels, and carousels). */
function normalizeInstagramMedia(rows) {
  const out = [];
  for (const m of Array.isArray(rows) ? rows : []) {
    if (!m || !m.id) continue;
    const baseCaption = String(m.caption || '').trim();
    const baseMeta = {
      source: 'instagram',
      caption: baseCaption,
      permalink: m.permalink || null,
      created_at: m.timestamp || null,
      media_product_type: m.media_product_type || null,
    };
    if (m.media_type === 'CAROUSEL_ALBUM' && m.children && Array.isArray(m.children.data) && m.children.data.length) {
      const total = m.children.data.length;
      m.children.data.forEach((child, idx) => {
        if (!child || !child.media_url) return;
        const isVid = child.media_type === 'VIDEO';
        out.push({
          ...baseMeta,
          id: `ig:${m.id}:${child.id || idx}`,
          ig_media_id: String(m.id),
          kind: isVid ? 'video' : 'image',
          title: baseCaption ? `${baseCaption.slice(0, 50)} (${idx + 1}/${total})` : `Instagram Carousel (${idx + 1}/${total})`,
          media_url: child.media_url,
          thumbnail_url: isVid ? (child.thumbnail_url || m.thumbnail_url || null) : child.media_url,
        });
      });
      continue;
    }
    if (!m.media_url) continue;
    const isVid = m.media_type === 'VIDEO';
    out.push({
      ...baseMeta,
      id: `ig:${m.id}`,
      ig_media_id: String(m.id),
      kind: isVid ? 'video' : 'image',
      title: baseCaption ? baseCaption.slice(0, 60) : (m.media_product_type === 'REELS' ? 'Instagram Reel' : isVid ? 'Instagram Video' : 'Instagram Photo'),
      media_url: m.media_url,
      thumbnail_url: isVid ? (m.thumbnail_url || null) : m.media_url,
    });
  }
  return out;
}

/** Merges and deduplicates Facebook Page published posts and Page videos into selectable media items. */
function normalizeFacebookPageMedia(posts, videos) {
  const out = [];
  const seenUrls = new Set();
  const push = (item) => {
    if (!item || !item.media_url || seenUrls.has(item.media_url)) return;
    seenUrls.add(item.media_url);
    out.push(item);
  };

  for (const v of Array.isArray(videos) ? videos : []) {
    if (!v || !v.source) continue;
    const msg = String(v.description || v.title || '').trim();
    push({
      id: `fbv:${v.id}`,
      post_id: String(v.id),
      source: 'facebook_page',
      kind: 'video',
      title: String(v.title || (msg ? msg.slice(0, 60) : 'Facebook Page video')),
      caption: msg,
      media_url: v.source,
      thumbnail_url: v.picture || null,
      permalink: v.permalink_url || null,
      created_at: v.created_time || null,
    });
  }

  for (const p of Array.isArray(posts) ? posts : []) {
    if (!p || !p.id) continue;
    const msg = String(p.message || '').trim();
    const atts = p.attachments && Array.isArray(p.attachments.data) ? p.attachments.data : [];
    let addedFromAtt = false;
    for (let i = 0; i < atts.length; i++) {
      const a = atts[i];
      if (!a) continue;
      const subs = a.subattachments && Array.isArray(a.subattachments.data) ? a.subattachments.data : [a];
      for (let j = 0; j < subs.length; j++) {
        const sub = subs[j];
        const m = sub && sub.media;
        if (!m) continue;
        const t = String(sub.type || sub.media_type || a.type || '').toLowerCase();
        if (m.source && t.includes('video')) {
          addedFromAtt = true;
          push({
            id: `fbp:${p.id}:${i}:${j}`,
            post_id: String(p.id),
            source: 'facebook_page',
            kind: 'video',
            title: String(sub.title || a.title || (msg ? msg.slice(0, 60) : 'Facebook Page video')),
            caption: msg,
            media_url: m.source,
            thumbnail_url: (m.image && m.image.src) || p.full_picture || null,
            permalink: p.permalink_url || a.url || null,
            created_at: p.created_time || null,
          });
        } else if (m.image && m.image.src) {
          addedFromAtt = true;
          push({
            id: `fbp:${p.id}:${i}:${j}`,
            post_id: String(p.id),
            source: 'facebook_page',
            kind: 'image',
            title: String(sub.title || a.title || (msg ? msg.slice(0, 60) : 'Facebook Page photo')),
            caption: msg,
            media_url: m.image.src,
            thumbnail_url: m.image.src,
            permalink: p.permalink_url || a.url || null,
            created_at: p.created_time || null,
          });
        }
      }
    }
    if (!addedFromAtt && p.full_picture) {
      push({
        id: `fbp:${p.id}:pic`,
        post_id: String(p.id),
        source: 'facebook_page',
        kind: 'image',
        title: msg ? msg.slice(0, 60) : 'Facebook Page post image',
        caption: msg,
        media_url: p.full_picture,
        thumbnail_url: p.full_picture,
        permalink: p.permalink_url || null,
        created_at: p.created_time || null,
      });
    }
  }
  return out;
}

/** Extracts only verified Meta preview iframe URLs from generatepreviews HTML snippets. */
function extractPreviewIframeSrc(html) {
  const m = String(html || '').match(/<iframe[^>]+src=["']([^"']+)["']/i);
  if (!m) return null;
  const decoded = m[1].replace(/&amp;/g, '&');
  try {
    const u = new URL(decoded);
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    if (host !== 'www.facebook.com' && host !== 'facebook.com' && !host.endsWith('.facebook.com')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

const isChatCta = (cta) => /WHATSAPP|MESSAGE|CALL_NOW/.test(String((cta && cta.type) || '')) || !!(cta && cta.value && cta.value.app_destination);

/** What an ad's creative says now, or why its content cannot be edited here (Meta creatives are never changed in place). */
function readStory(creative) {
  const c = creative || {};
  const spec = c.object_story_spec || {};
  const isVideo = !!spec.video_data;
  const d = spec.video_data || spec.link_data;
  let reason = null;
  if (c.asset_feed_spec && Object.keys(c.asset_feed_spec).length) reason = 'This ad uses several texts or pictures that Meta mixes itself.';
  else if (d && Array.isArray(d.child_attachments) && d.child_attachments.length) reason = 'This is a carousel ad with several cards.';
  else if (!d) reason = 'This ad was made from an existing post, so its text and picture belong to that post.';
  if (reason) return { editable: false, reason };
  const cta = d.call_to_action || null;
  const value = (cta && cta.value) || {};
  const fixedLink = !!value.lead_gen_form_id || isChatCta(cta);
  return {
    editable: true, reason: null, media_kind: isVideo ? 'video' : 'image',
    primary_text: d.message || '', headline: (isVideo ? d.title : d.name) || '', description: (isVideo ? d.link_description : d.description) || '',
    call_to_action: (cta && cta.type) || '', cta_editable: !isChatCta(cta), link: fixedLink ? '' : (d.link || value.link || ''), link_editable: !fixedLink,
    page_id: spec.page_id || '', instagram_id: spec.instagram_user_id || spec.instagram_actor_id || '',
  };
}

/** The same story with only the given fields changed: the lead form, chat button and everything not named stay as they are. */
function editStorySpec(spec, ch) {
  const out = JSON.parse(JSON.stringify(spec));
  const has = (k) => ch[k] !== undefined;
  const wasVideo = !!out.video_data;
  let d = out.video_data || out.link_data;
  const now = readStory({ object_story_spec: out });
  const toVideo = ch.media ? ch.media.kind === 'video' : wasVideo;
  if (toVideo !== wasVideo) {
    const cta = d.call_to_action;
    const link = d.link || (cta && cta.value && cta.value.link) || (isChatCta(cta) ? 'https://api.whatsapp.com/send' : 'https://fb.me/');
    const text = { message: d.message, ...(toVideo ? { title: now.headline, link_description: now.description } : { name: now.headline, description: now.description, link }) };
    d = { ...text, call_to_action: cta || { type: 'LEARN_MORE', value: { link } } };
    delete out.video_data; delete out.link_data;
    out[toVideo ? 'video_data' : 'link_data'] = d;
  }
  if (ch.media) {
    for (const k of ['image_hash', 'image_url', 'picture', 'image_crops']) delete d[k];
    if (toVideo) d.video_id = ch.media.video_id;
    if (ch.media.image_hash) d.image_hash = ch.media.image_hash;
    else if (toVideo && ch.media.thumbnail_url) d.image_url = ch.media.thumbnail_url;
  }
  // Meta reports the picture twice but accepts only one of the two
  if (d.image_hash) { delete d.image_url; delete d.picture; }
  const put = (k, v) => { const t = String(v || '').trim(); if (t) d[k] = t; else delete d[k]; };
  if (has('primary_text')) put('message', ch.primary_text);
  if (has('headline')) put(toVideo ? 'title' : 'name', ch.headline);
  if (has('description')) put(toVideo ? 'link_description' : 'description', ch.description);
  if (has('link') && now.link_editable) {
    if (!toVideo) { d.link = ch.link; delete d.caption; }
    if (d.call_to_action || toVideo) d.call_to_action = { type: 'LEARN_MORE', ...(d.call_to_action || {}), value: { ...((d.call_to_action || {}).value || {}), link: ch.link } };
  }
  if (has('call_to_action') && now.cta_editable) {
    d.call_to_action = { value: { link: d.link || now.link }, ...(d.call_to_action || {}), type: ch.call_to_action };
  }
  for (const k of ['title', 'name', 'link_description', 'description', 'message']) if (d[k] === '') delete d[k];
  return out;
}

function mountMetaAds(app, h) {
  const { db, P, CrmError, caller, findConnection, decryptToken, pageToken, logEvent, send } = h;
  const base = '/api/crm/companies/:companyId/meta';
  const v = () => P.META_VERSION();
  const G = () => `${P.GRAPH}/${v()}`;

  const minor = (amount, currency) => Math.round(Number(amount) * (ZERO_DECIMAL.has(String(currency || '').toUpperCase()) ? 1 : 100));
  const major = (value, currency) => (value === null || value === undefined || value === '' ? null
    : Number(value) / (ZERO_DECIMAL.has(String(currency || '').toUpperCase()) ? 1 : 100));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Meta's rate limits (codes 4, 17, 32, 613, 80000-80014) and brief outages are retried with a growing wait. */
  async function graph(method, path, params, attempt = 0) {
    try {
      if (method === 'GET') return await P.httpGet(path.startsWith('http') ? path : `${G()}/${path}`, params);
      if (method === 'DELETE') {
        const qs = new URLSearchParams(Object.fromEntries(Object.entries(params || {}).filter(([, x]) => x !== undefined && x !== null).map(([k, x]) => [k, String(x)])));
        return await P.call(`${G()}/${path}?${qs.toString()}`, { method: 'DELETE' });
      }
      return await P.call(`${G()}/${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(Object.fromEntries(Object.entries(params).filter(([, x]) => x !== undefined && x !== null)
          .map(([k, x]) => [k, typeof x === 'object' ? JSON.stringify(x) : String(x)]))).toString(),
      });
    } catch (e) {
      const code = Number(e && e.details && e.details.provider_code);
      const limited = [4, 17, 32, 613].includes(code) || (code >= 80000 && code <= 80014) || e.code === 'upstream_timeout';
      if (limited && attempt < 3) { await sleep(1500 * 2 ** attempt); return graph(method, path, params, attempt + 1); }
      throw e;
    }
  }

  /** Every page of a list (paging.next), up to a safe maximum. */
  async function graphAll(path, params, max = 2000) {
    const out = [];
    let page = await graph('GET', path, { limit: '200', ...params });
    for (let i = 0; i < 50; i++) {
      out.push(...(page.data || []));
      if (out.length >= max || !page.paging || !page.paging.next) break;
      page = await graph('GET', page.paging.next);
    }
    return out;
  }

  async function metaToken(companyId) {
    const conn = await findConnection(companyId, 'facebook', 'id, status, page_id, ad_account_id, access_token, scopes');
    if (!conn || !conn.access_token) throw new CrmError(409, 'not_connected', 'Facebook is not connected. Connect it in Integrations first.');
    const token = decryptToken(conn.access_token);
    if (!token) throw new CrmError(409, 'not_connected', 'No stored Meta token. Reconnect Facebook in Integrations.');
    return { conn, token };
  }

  /** Turns Meta's permission or WhatsApp linking errors into a plain next step. */
  function explain(e) {
    const code = Number(e && e.details && e.details.provider_code);
    const msg = String((e && e.message) || '');
    // First: the Development-mode text itself says "No new permissions are needed", which the permission check below would misread.
    if (/development mode/i.test(msg)) {
      return new CrmError(409, 'meta_app_in_development', 'Meta will not run ads made by an app that is still in Development mode. Fix (one time, by the Meta app admin): open developers.facebook.com > My Apps > your app, fill in App settings > Basic (Privacy Policy URL, Terms URL, App icon, Category, Data deletion URL) and save, then switch "App Mode" at the top from Development to Live. After that, publish this draft again. No new permissions are needed for your own ad accounts.', e.details);
    }
    if (code === 200 || code === 10 || /permission|ads_management|ads_read/i.test(msg)) {
      return new CrmError(403, 'permission_required', `Meta refused: ${msg}. The connection needs the ads_read / ads_management permissions (reconnect Facebook, and Meta app review for ads_management).`, e.details);
    }
    if (code === 190) return new CrmError(401, 'token_expired', 'The Meta sign-in has expired or was removed. Reconnect Facebook in Integrations.', e.details);
    if (/whatsapp phone number is not linked|not linked to your account/i.test(msg)) {
      return new CrmError(422, 'whatsapp_not_linked', `${msg}. Fix: (1) include your country code without spaces (e.g. 919344274944) or leave WhatsApp number blank to use the Page's default linked number, and (2) confirm the WhatsApp Business number is connected in Facebook Page Settings → Linked Accounts → WhatsApp under the same Meta Business portfolio.`, e.details);
    }
    if (/instagram_actor_id|instagram_user_id|valid instagram account/i.test(msg)) {
      return new CrmError(422, 'instagram_account_invalid', `${msg}. Fix: in Step 4 (Creative), set Instagram account to "Use the Page", OR in Meta Business Settings → Accounts → Instagram Accounts → Connected Assets assign your Instagram Business account to this Ad Account.`, e.details);
    }
    return e;
  }

  const need = (b, ok, message) => { if (!ok) throw new CrmError(422, 'validation_error', message); };
  /** Run one publish step; Meta's refusal then says which step it was. */
  async function stepOf(label, fn) {
    try { return await fn(); } catch (e) {
      const err = explain(e);
      if (err && typeof err.message === 'string' && !err.message.startsWith(label)) err.message = `${label}: Meta said "${err.message}"`;
      throw err;
    }
  }

  /** Every kind of place Meta's targeting search returns, and its key in geo_locations. */
  const GEO_KINDS = {
    country: 'countries', country_group: 'country_groups', region: 'regions', city: 'cities', subcity: 'subcities',
    neighborhood: 'neighborhoods', subneighborhood: 'subneighborhoods', zip: 'zips', geo_market: 'geo_markets',
    electoral_district: 'electoral_districts', medium_geo_area: 'medium_geo_areas', large_geo_area: 'large_geo_areas',
    small_geo_area: 'small_geo_areas', metro_area: 'metro_areas',
  };

  /** Targeting places: countries, every searched kind of place (cities with an optional radius), and addresses with a radius. */
  function geoOf(g) {
    const src = g && typeof g === 'object' ? g : {};
    const keys = (v) => (Array.isArray(v) ? v : []).map((x) => (x && typeof x === 'object' ? x : { key: x })).filter((x) => x.key && /^[\w:.-]{1,60}$/.test(String(x.key))).slice(0, 200);
    const out = {};
    const countries = (Array.isArray(src.countries) ? src.countries : []).map((c) => String(c).toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c));
    if (countries.length) out.countries = [...new Set(countries)];
    const groups = (Array.isArray(src.country_groups) ? src.country_groups : []).map((c) => String(c && c.key ? c.key : c).toLowerCase()).filter((c) => /^[a-z_]{2,40}$/.test(c));
    if (groups.length) out.country_groups = [...new Set(groups)];
    for (const plural of Object.values(GEO_KINDS)) {
      if (plural === 'countries' || plural === 'country_groups') continue;
      const list = keys(src[plural]).map((x) => {
        const r = Number(x.radius);
        return { key: String(x.key), ...(plural === 'cities' && r >= 1 && r <= 80 ? { radius: Math.round(r), distance_unit: 'kilometer' } : {}) };
      });
      if (list.length) out[plural] = list;
    }
    // an address (street, area, landmark) with a radius, like the pin in Ads Manager; Meta finds the spot itself
    const custom = (Array.isArray(src.custom_locations) ? src.custom_locations : []).filter((x) => x && typeof x === 'object').slice(0, 200).map((x) => {
      const r = Math.max(1, Math.min(80, Math.round(Number(x.radius) || 10)));
      const lat = Number(x.latitude); const lng = Number(x.longitude);
      if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { latitude: lat, longitude: lng, radius: r, distance_unit: 'kilometer' };
      const a = String(x.address_string || '').trim().slice(0, 200);
      return a.length >= 3 ? { address_string: a, radius: r, distance_unit: 'kilometer' } : null;
    }).filter(Boolean);
    if (custom.length) out.custom_locations = custom;
    return Object.keys(out).length ? out : { countries: ['IN'] };
  }
  const confirmed = (b) => need(b, b && b.confirm === true, 'Confirm the change first (confirm: true).');

  // ---------------------------------------------------------------- upserts (partial unique indexes: select then write)
  async function upsertBy(table, companyId, provider, externalId, row) {
    const { data: ex, error } = await db().from(table).select('id').eq('company_id', companyId).eq('provider', provider).eq('external_id', externalId).limit(1);
    if (error) throw error;
    if (ex && ex.length) {
      const r = await db().from(table).update(row).eq('id', ex[0].id).select('id');
      if (r.error) throw r.error;
      return ex[0].id;
    }
    const r = await db().from(table).insert({ ...row, company_id: companyId, provider, external_id: externalId }).select('id');
    if (r.error) throw r.error;
    return r.data[0].id;
  }

  function campaignRow(c, currency, adAccountUuid) {
    return {
      ad_account_id: adAccountUuid, name: c.name || c.id, objective: c.objective || null, buying_type: c.buying_type || null,
      status: c.status || 'UNKNOWN', effective_status: c.effective_status || null,
      daily_budget: major(c.daily_budget, currency), lifetime_budget: major(c.lifetime_budget, currency), currency,
      start_time: c.start_time || null, stop_time: c.stop_time || null, last_synced_at: new Date().toISOString(), last_error: null,
    };
  }

  // ---------------------------------------------------------------- read: pages + ad accounts
  app.get(`${base}/assets`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES);
      const { token } = await metaToken(me.companyId);
      const [pages, accounts] = await Promise.all([
        graphAll('me/accounts', { access_token: token, fields: 'id,name,whatsapp_number,instagram_business_account{id,username}' })
          .catch(() => graphAll('me/accounts', { access_token: token, fields: 'id,name,instagram_business_account{id,username}' }))
          .catch((e) => { throw explain(e); }),
        graphAll('me/adaccounts', { access_token: token, fields: 'id,account_id,name,currency,timezone_name,account_status' }).catch((e) => ({ error: explain(e).message })),
      ]);
      res.json({
        pages: pages.map((p) => ({ id: p.id, name: p.name, whatsapp_number: p.whatsapp_number || null, instagram: p.instagram_business_account || null })),
        ad_accounts: Array.isArray(accounts) ? accounts.map((a) => ({ id: a.id, name: a.name, currency: a.currency, timezone: a.timezone_name, status: a.account_status })) : [],
        ad_accounts_error: Array.isArray(accounts) ? null : accounts.error,
      });
    } catch (e) { send(res, explain(e)); }
  });

  // ---------------------------------------------------------------- targeting: find places (Meta Targeting Search)
  app.get(`${base}/geo-search`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES);
      const q = String((req.query && req.query.q) || '').trim().slice(0, 80);
      const cc = String((req.query && req.query.country) || '').toUpperCase();
      if (q.length < 2) return res.json({ data: [] });
      const { token } = await metaToken(me.companyId);
      // no location_types: Meta then searches every kind (cities, areas, localities, districts, PIN codes ...)
      const r = await graph('GET', 'search', {
        access_token: token, type: 'adgeolocation', q, limit: 40, ...(/^[A-Z]{2}$/.test(cc) ? { country_code: cc } : {}),
      }).catch((e) => { throw explain(e); });
      res.json({
        data: (r.data || []).filter((x) => x && x.key && GEO_KINDS[x.type]).map((x) => ({
          key: String(x.key), name: x.name, type: x.type, country_code: x.country_code || null, country_name: x.country_name || null,
          region: x.region || null, primary_city: x.primary_city || null,
        })),
      });
    } catch (e) { send(res, explain(e)); }
  });

  // ---------------------------------------------------------------- billing: can this ad account pay for ads?
  // Meta does not let apps add or change payment methods (cards / UPI are entered on Meta's own secure billing page),
  // so this only reads the state and gives the direct link to that page for this ad account.
  const ACCOUNT_STATUS = { 1: 'Active', 2: 'Disabled', 3: 'Unsettled (a payment failed)', 7: 'Pending risk review', 8: 'Pending settlement', 9: 'In grace period', 100: 'Pending closure', 101: 'Closed', 201: 'Any active', 202: 'Any closed' };
  app.get(`${base}/ad-accounts/:accountId/billing`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES);
      const acct = String(req.params.accountId || '');
      need({}, /^act_\d+$/.test(acct), 'Unknown ad account.');
      const { token } = await metaToken(me.companyId);
      const base1 = 'id,account_id,name,currency,account_status,disable_reason,amount_spent,balance,spend_cap,is_prepay_account';
      let a;
      let methodKnown = true;
      try { a = await graph('GET', acct, { access_token: token, fields: `${base1},funding_source_details` }); }
      catch { methodKnown = false; a = await graph('GET', acct, { access_token: token, fields: base1 }).catch((e) => { throw explain(e); }); }
      const cur = a.currency || 'INR';
      const fs = a.funding_source_details || null;
      const status = Number(a.account_status);
      res.json({
        id: a.id, name: a.name, currency: cur, status, status_label: ACCOUNT_STATUS[status] || String(a.account_status || 'Unknown'),
        can_run: status === 1 || status === 9,
        amount_spent: major(a.amount_spent, cur), balance: major(a.balance, cur), spend_cap: a.spend_cap && Number(a.spend_cap) > 0 ? major(a.spend_cap, cur) : null,
        prepaid: !!a.is_prepay_account,
        payment_method: fs ? (fs.display_string || 'A payment method is on file') : null, payment_method_known: methodKnown,
        billing_url: `https://business.facebook.com/billing_hub/payment_settings/?asset_id=${a.account_id || acct.replace(/^act_/, '')}`,
      });
    } catch (e) { send(res, explain(e)); }
  });

  // ---------------------------------------------------------------- sync
  app.post(`${base}/sync-ads`, async (req, res) => {
    const started = Date.now();
    try {
      const me = await caller(req, SYNC_ROLES);
      const { conn, token } = await metaToken(me.companyId);
      const days = Math.min(90, Math.max(1, parseInt((req.body && req.body.days) || '30', 10) || 30));
      const counts = { ad_accounts: 0, campaigns: 0, ad_sets: 0, ads: 0, lead_forms: 0, metric_days: 0 };
      const messages = [];

      // ad accounts
      let accounts;
      try { accounts = await graphAll('me/adaccounts', { access_token: token, fields: 'id,account_id,name,currency,timezone_name,account_status' }); }
      catch (e) { throw explain(e); }
      const { data: selectedRows } = await db().from('crm_ad_accounts').select('external_id').eq('company_id', me.companyId).eq('provider', 'facebook').eq('is_selected', true);
      const selected = new Set((selectedRows || []).map((r) => r.external_id));
      if (!selected.size && conn.ad_account_id) selected.add(conn.ad_account_id.startsWith('act_') ? conn.ad_account_id : `act_${conn.ad_account_id}`);
      if (!selected.size && accounts.length === 1) selected.add(accounts[0].id);
      // Accounts this company already has campaigns in (a campaign published from the CRM may sit in an account that is
      // not the chosen one): their campaigns and spend are read too, so no campaign is left without its numbers.
      {
        const { data: used } = await db().from('crm_campaigns').select('ad_account_id').eq('company_id', me.companyId).eq('provider', 'facebook').not('external_id', 'is', null).not('ad_account_id', 'is', null);
        const ids = [...new Set((used || []).map((r) => r.ad_account_id))];
        if (ids.length) {
          const { data: accs } = await db().from('crm_ad_accounts').select('external_id').in('id', ids);
          for (const r of accs || []) if (accounts.some((x) => x.id === r.external_id)) selected.add(r.external_id);
        }
      }
      const accountUuid = new Map();
      for (const a of accounts) {
        const r = await db().from('crm_ad_accounts').upsert({
          company_id: me.companyId, connection_id: conn.id, provider: 'facebook', kind: 'ad_account', external_id: a.id,
          name: a.name || a.account_id, currency: a.currency || null, timezone: a.timezone_name || null, status: String(a.account_status ?? ''),
          is_selected: selected.has(a.id), raw: a,
        }, { onConflict: 'company_id,provider,kind,external_id' }).select('id');
        if (r.error) throw r.error;
        accountUuid.set(a.id, { id: r.data[0].id, currency: a.currency });
        counts.ad_accounts++;
      }
      const work = accounts.filter((a) => selected.has(a.id));
      if (!work.length) messages.push(accounts.length ? 'Choose which ad account the CRM works with, then sync again.' : 'This Meta login has no ad accounts.');

      const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
      const until = new Date().toISOString().slice(0, 10);
      for (const a of work) {
        const acc = accountUuid.get(a.id);
        const campaignUuid = new Map();
        const camps = await graphAll(`${a.id}/campaigns`, { access_token: token, fields: 'id,name,objective,status,effective_status,buying_type,daily_budget,lifetime_budget,start_time,stop_time' });
        for (const c of camps) {
          campaignUuid.set(c.id, await upsertBy('crm_campaigns', me.companyId, 'facebook', c.id, campaignRow(c, a.currency, acc.id)));
          counts.campaigns++;
        }
        const adsetUuid = new Map();
        const adsets = await graphAll(`${a.id}/adsets`, { access_token: token, fields: 'id,name,campaign_id,status,effective_status,daily_budget,lifetime_budget,targeting,start_time,end_time' });
        for (const s of adsets) {
          if (!campaignUuid.has(s.campaign_id)) continue;
          adsetUuid.set(s.id, await upsertBy('crm_ad_sets', me.companyId, 'facebook', s.id, {
            campaign_id: campaignUuid.get(s.campaign_id), name: s.name || s.id, status: s.effective_status || s.status || null,
            daily_budget: major(s.daily_budget, a.currency), lifetime_budget: major(s.lifetime_budget, a.currency),
            targeting: s.targeting || null, start_time: s.start_time || null, end_time: s.end_time || null,
          }));
          counts.ad_sets++;
        }
        const ads = await graphAll(`${a.id}/ads`, { access_token: token, fields: 'id,name,adset_id,campaign_id,status,effective_status,creative{id,title,body,call_to_action_type,image_url,thumbnail_url,object_story_spec}' });
        for (const ad of ads) {
          if (!campaignUuid.has(ad.campaign_id)) continue;
          await upsertBy('crm_ads', me.companyId, 'facebook', ad.id, {
            campaign_id: campaignUuid.get(ad.campaign_id), ad_set_id: adsetUuid.get(ad.adset_id) || null,
            name: ad.name || ad.id, status: ad.effective_status || ad.status || null, creative: ad.creative || null,
          });
          counts.ads++;
        }
        // daily numbers per campaign, exactly as Meta reports them (a failure here is reported, the rest of the sync stays)
        let insights = [];
        try {
          insights = await graphAll(`${a.id}/insights`, {
            access_token: token, level: 'campaign', time_increment: '1', time_range: JSON.stringify({ since, until }),
            fields: 'campaign_id,spend,impressions,clicks,reach,actions,account_currency,date_start',
          }, 20000);
        } catch (e) { messages.push(`Spend of ${a.name || a.id}: ${explain(e).message}`); }
        const rows = [];
        for (const i of insights) {
          const cu = campaignUuid.get(i.campaign_id);
          if (!cu) continue;
          const leads = (i.actions || []).filter((x) => ['lead', 'onsite_conversion.lead_grouped', 'leadgen_grouped'].includes(x.action_type))
            .reduce((s, x) => Math.max(s, Number(x.value) || 0), 0);
          rows.push({
            company_id: me.companyId, campaign_id: cu, provider: 'facebook', day: i.date_start,
            spend: Number(i.spend || 0), currency: i.account_currency || a.currency || null,
            impressions: Number(i.impressions || 0), clicks: Number(i.clicks || 0), reach: i.reach !== undefined ? Number(i.reach) : null,
            platform_leads: leads, synced_at: new Date().toISOString(),
          });
        }
        for (let k = 0; k < rows.length; k += 500) {
          const r = await db().from('crm_campaign_metrics_daily').upsert(rows.slice(k, k + 500), { onConflict: 'campaign_id,day' });
          if (r.error) throw r.error;
        }
        counts.metric_days += rows.length;
      }

      // lead forms of the connected page
      if (conn.page_id) {
        try {
          const pt = await pageToken(token, conn.page_id);
          const forms = await graphAll(`${conn.page_id}/leadgen_forms`, { access_token: pt, fields: 'id,name,status,leads_count,questions,privacy_policy_url' });
          for (const f of forms) {
            const r = await db().from('crm_lead_forms').upsert({
              company_id: me.companyId, provider: 'facebook', page_or_account_id: conn.page_id, external_id: f.id, name: f.name || f.id,
              status: f.status || null, questions: f.questions || null, privacy_policy_url: (f.privacy_policy_url && f.privacy_policy_url.url) || f.privacy_policy_url || null,
              leads_count: f.leads_count !== undefined ? Number(f.leads_count) : null, last_synced_at: new Date().toISOString(),
            }, { onConflict: 'company_id,provider,external_id' });
            if (r.error) throw r.error;
            counts.lead_forms++;
          }
        } catch (e) { messages.push(`Lead forms: ${explain(e).message}`); }
      }

      await logEvent(me.companyId, 'facebook', 'ads_synced',
        `Ads sync: ${counts.campaigns} campaigns, ${counts.ad_sets} ad sets, ${counts.ads} ads, ${counts.metric_days} campaign-days, ${counts.lead_forms} lead forms.`,
        { connectionId: conn.id, createdBy: me.userId, durationMs: Date.now() - started, payload: counts });
      res.json({ ok: true, ...counts, messages });
    } catch (e) {
      const err = explain(e);
      try { const me2 = String(req.params.companyId || ''); await logEvent(me2, 'facebook', 'ads_sync_failed', err.message || String(err), { level: 'error' }); } catch { /* logging only */ }
      send(res, err);
    }
  });

  app.post(`${base}/ad-accounts/select`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES);
      const id = String((req.body && req.body.ad_account_id) || '');
      need(req.body, /^act_\d+$/.test(id), 'Choose an ad account.');
      let r = await db().from('crm_ad_accounts').update({ is_selected: false }).eq('company_id', me.companyId).eq('provider', 'facebook');
      if (r.error) throw r.error;
      r = await db().from('crm_ad_accounts').update({ is_selected: true }).eq('company_id', me.companyId).eq('provider', 'facebook').eq('external_id', id).select('id');
      if (r.error) throw r.error;
      if (!r.data.length) throw new CrmError(404, 'not_found', 'That ad account has not been synced yet. Sync first.');
      res.json({ ok: true });
    } catch (e) { send(res, e); }
  });

  // ---------------------------------------------------------------- pause / resume and budgets
  async function findObject(companyId, objectId) {
    for (const table of ['crm_campaigns', 'crm_ad_sets', 'crm_ads']) {
      const { data, error } = await db().from(table).select('*').eq('company_id', companyId).eq('id', objectId).limit(1);
      if (error) throw error;
      if (data && data.length) return { table, row: data[0] };
    }
    throw new CrmError(404, 'not_found', 'Not found.');
  }
  async function currencyOf(companyId, table, row) {
    if (table === 'crm_campaigns') return row.currency;
    const { data } = await db().from('crm_campaigns').select('currency').eq('company_id', companyId).eq('id', row.campaign_id).limit(1);
    return data && data[0] ? data[0].currency : null;
  }

  app.post(`${base}/objects/:objectId/status`, async (req, res) => {
    try {
      const me = await caller(req, PUBLISH_ROLES);
      confirmed(req.body);
      const status = String(req.body.status || '');
      need(req.body, ['ACTIVE', 'PAUSED'].includes(status), 'Status must be ACTIVE or PAUSED.');
      const { token } = await metaToken(me.companyId);
      const { table, row } = await findObject(me.companyId, req.params.objectId);
      need(req.body, row.external_id, 'This campaign is a draft and is not on Meta yet.');
      try { await graph('POST', row.external_id, { access_token: token, status }); } catch (e) { throw explain(e); }
      const back = await graph('GET', row.external_id, { access_token: token, fields: 'status,effective_status' });
      const patch = table === 'crm_campaigns'
        ? { status: back.status, effective_status: back.effective_status || null, last_synced_at: new Date().toISOString(), last_error: null }
        : { status: back.effective_status || back.status };
      const r = await db().from(table).update(patch).eq('id', row.id);
      if (r.error) throw r.error;
      await logEvent(me.companyId, 'facebook', status === 'PAUSED' ? 'ad_paused' : 'ad_resumed', `${row.name}: ${back.effective_status || back.status} (confirmed by Meta).`, { createdBy: me.userId });
      res.json({ ok: true, status: back.status, effective_status: back.effective_status || null });
    } catch (e) { send(res, explain(e)); }
  });

  app.post(`${base}/objects/:objectId/budget`, async (req, res) => {
    try {
      const me = await caller(req, PUBLISH_ROLES);
      confirmed(req.body);
      const { token } = await metaToken(me.companyId);
      const { table, row } = await findObject(me.companyId, req.params.objectId);
      need(req.body, table !== 'crm_ads', 'Budgets are set on a campaign or an ad set.');
      need(req.body, row.external_id, 'This campaign is a draft and is not on Meta yet.');
      const key = req.body.daily_budget !== undefined ? 'daily_budget' : req.body.lifetime_budget !== undefined ? 'lifetime_budget' : null;
      need(req.body, key, 'Give daily_budget or lifetime_budget.');
      const amount = Number(req.body[key]);
      need(req.body, Number.isFinite(amount) && amount > 0, 'The budget must be more than 0.');
      const currency = await currencyOf(me.companyId, table, row);
      try { await graph('POST', row.external_id, { access_token: token, [key]: minor(amount, currency) }); } catch (e) { throw explain(e); }
      const back = await graph('GET', row.external_id, { access_token: token, fields: 'daily_budget,lifetime_budget' });
      const r = await db().from(table).update({ daily_budget: major(back.daily_budget, currency), lifetime_budget: major(back.lifetime_budget, currency) }).eq('id', row.id);
      if (r.error) throw r.error;
      await logEvent(me.companyId, 'facebook', 'budget_changed', `${row.name}: ${key.replace('_', ' ')} ${amount} ${currency || ''} (confirmed by Meta).`, { createdBy: me.userId });
      res.json({ ok: true, daily_budget: major(back.daily_budget, currency), lifetime_budget: major(back.lifetime_budget, currency) });
    } catch (e) { send(res, explain(e)); }
  });

  // ---------------------------------------------------------------- edit a campaign, ad set or ad that is on Meta
  const EDIT_FIELDS = {
    crm_campaigns: 'id,name,daily_budget,lifetime_budget',
    crm_ad_sets: 'id,name,daily_budget,lifetime_budget,start_time,end_time,targeting',
    crm_ads: 'id,name,account_id,creative{id,name,object_story_spec,asset_feed_spec,url_tags,image_url,thumbnail_url}',
  };
  async function editTarget(req) {
    const me = await caller(req, PUBLISH_ROLES);
    const { token } = await metaToken(me.companyId);
    const { table, row } = await findObject(me.companyId, req.params.objectId);
    need(req.body, row.provider === 'facebook', 'Only Facebook & Instagram campaigns are edited here.');
    need(req.body, row.external_id, 'This campaign is a draft and is not on Meta yet.');
    const live = await graph('GET', row.external_id, { access_token: token, fields: EDIT_FIELDS[table] });
    return { me, token, table, row, live, currency: await currencyOf(me.companyId, table, row) };
  }
  const budgetKeyOf = (o) => (Number(o.daily_budget) > 0 ? 'daily_budget' : Number(o.lifetime_budget) > 0 ? 'lifetime_budget' : null);

  /** What Meta has right now, for the edit form. */
  app.get(`${base}/objects/:objectId/edit`, async (req, res) => {
    try {
      const { table, live, currency } = await editTarget(req);
      const out = { level: table === 'crm_campaigns' ? 'campaign' : table === 'crm_ad_sets' ? 'adset' : 'ad', name: live.name || '', currency };
      if (table !== 'crm_ads') {
        const key = budgetKeyOf(live);
        out.budget_type = key; out.budget = key ? major(live[key], currency) : null;
      }
      if (table === 'crm_ad_sets') Object.assign(out, { end_time: live.end_time || null, start_time: live.start_time || null, targeting: live.targeting || {} });
      if (table === 'crm_ads') {
        out.ad_account_id = `act_${live.account_id}`;
        out.creative = { ...readStory(live.creative), picture: (live.creative && (live.creative.image_url || live.creative.thumbnail_url)) || null };
      }
      res.json(out);
    } catch (e) { send(res, explain(e)); }
  });

  app.post(`${base}/objects/:objectId/edit`, async (req, res) => {
    try {
      confirmed(req.body);
      const b = req.body;
      const { me, token, table, row, live, currency } = await editTarget(req);
      const params = {};
      const changed = [];
      if (b.name !== undefined) {
        const name = String(b.name || '').trim();
        need(b, name, 'Give it a name.');
        params.name = name.slice(0, 400); changed.push('name');
      }
      if (b.budget !== undefined) {
        const key = table === 'crm_ads' ? null : budgetKeyOf(live);
        need(b, key, 'There is no budget at this level.');
        const amount = Number(b.budget);
        need(b, Number.isFinite(amount) && amount > 0, 'The budget must be more than 0.');
        params[key] = minor(amount, currency); changed.push('budget');
      }
      if (table === 'crm_ad_sets') {
        if (b.end_time !== undefined) {
          if (b.end_time) {
            const end = new Date(b.end_time);
            need(b, !Number.isNaN(end.getTime()) && end.getTime() > Date.now(), 'The end date must be in the future.');
            params.end_time = end.toISOString();
          } else {
            need(b, budgetKeyOf(live) !== 'lifetime_budget', 'A lifetime budget needs an end date.');
            params.end_time = 0;   // Meta: 0 = no end
          }
          changed.push('end date');
        }
        // Targeting is replaced as a whole on Meta, so the live one is the base: interests, audiences and placements stay
        const t = b.targeting;
        if (t && typeof t === 'object') {
          const next = { ...(live.targeting || {}) };
          if (t.geo_locations !== undefined) {
            const g = t.geo_locations;
            need(b, g && typeof g === 'object' && Object.values(g).some((x) => Array.isArray(x) && x.length), 'Choose where the ads show.');
            const known = new Set([...Object.values(GEO_KINDS), 'custom_locations']);
            const kept = Object.fromEntries(Object.entries((live.targeting && live.targeting.geo_locations) || {}).filter(([k]) => !known.has(k)));
            next.geo_locations = { ...kept, ...geoOf(g) };
            changed.push('places');
          }
          if (t.age_min !== undefined || t.age_max !== undefined) {
            const lo = Number(t.age_min ?? next.age_min ?? 18); const hi = Number(t.age_max ?? next.age_max ?? 65);
            need(b, Number.isInteger(lo) && Number.isInteger(hi) && lo >= 13 && hi <= 65 && lo <= hi, 'Give an age range between 13 and 65.');
            next.age_min = lo; next.age_max = hi; changed.push('age');
          }
          if (t.genders !== undefined) {
            const g = (Array.isArray(t.genders) ? t.genders : []).map(Number).filter((x) => x === 1 || x === 2);
            if (g.length === 1) next.genders = g; else delete next.genders;
            changed.push('gender');
          }
          params.targeting = next;
        }
      }

      let newCreative = null;
      const cr = table === 'crm_ads' && b.creative && typeof b.creative === 'object' && Object.keys(b.creative).length ? b.creative : null;
      if (cr) {
        const now = readStory(live.creative);
        need(b, now.editable, `${now.reason} Edit it in Meta Ads Manager.`);
        need(b, cr.primary_text === undefined || String(cr.primary_text).trim(), 'Write the primary text.');
        need(b, cr.link === undefined || /^https?:\/\//i.test(String(cr.link)), 'Give the website link (https://...).');
        need(b, cr.call_to_action === undefined || CTAS.includes(cr.call_to_action), 'Choose a button.');
        const ch = { ...cr };
        if (cr.media) {
          const m = cr.media;
          need(b, m.kind === 'video' ? /^\d+$/.test(String(m.video_id || '')) : !!m.image_hash, 'Choose the photo or video again.');
          ch.media = { kind: m.kind === 'video' ? 'video' : 'image', video_id: m.video_id, image_hash: m.image_hash || null, thumbnail_url: validateRemoteMediaUrl(m.thumbnail_url) };
          if (ch.media.kind === 'video' && !ch.media.image_hash && !ch.media.thumbnail_url) {
            const vid = await graph('GET', String(m.video_id), { access_token: token, fields: 'picture' }).catch(() => ({}));
            ch.media.thumbnail_url = vid.picture || null;
            need(b, ch.media.thumbnail_url, 'Meta is still preparing this video. Try again in a minute.');
          }
        }
        const story = editStorySpec(live.creative.object_story_spec, ch);
        delete story.instagram_user_id; delete story.instagram_actor_id;
        const acct = `act_${live.account_id}`;
        newCreative = await stepOf('Saving the new ad content', () => runWithInstagramIdentity(acct, token, story, now.instagram_id, (s) =>
          graph('POST', `${acct}/adcreatives`, {
            access_token: token, name: `${params.name || live.name || row.name} creative`.slice(0, 100), object_story_spec: s,
            ...(live.creative.url_tags ? { url_tags: live.creative.url_tags } : {}),
          })));
        params.creative = { creative_id: newCreative.id };
        changed.push('content');
      }
      need(b, changed.length, 'Nothing was changed.');
      try { await stepOf('Saving the change', () => graph('POST', row.external_id, { access_token: token, ...params })); }
      catch (e) {
        // the ad still runs its old content: do not leave the unused new one behind
        if (newCreative) { try { await graph('DELETE', newCreative.id, { access_token: token }); } catch { /* unused, harmless */ } }
        throw e;
      }

      // what Meta says it now has
      let patch;
      if (table === 'crm_campaigns') {
        const x = await graph('GET', row.external_id, { access_token: token, fields: 'name,status,effective_status,daily_budget,lifetime_budget' });
        patch = { name: x.name, status: x.status, effective_status: x.effective_status || null, daily_budget: major(x.daily_budget, currency), lifetime_budget: major(x.lifetime_budget, currency), last_synced_at: new Date().toISOString(), last_error: null };
      } else if (table === 'crm_ad_sets') {
        const x = await graph('GET', row.external_id, { access_token: token, fields: 'name,status,effective_status,daily_budget,lifetime_budget,targeting,end_time' });
        patch = { name: x.name, status: x.effective_status || x.status, daily_budget: major(x.daily_budget, currency), lifetime_budget: major(x.lifetime_budget, currency), targeting: x.targeting || null, end_time: x.end_time || null };
      } else {
        const x = await graph('GET', row.external_id, { access_token: token, fields: 'name,status,effective_status,creative{id,title,body,call_to_action_type,image_url,thumbnail_url,object_story_spec}' });
        patch = { name: x.name, status: x.effective_status || x.status, creative: x.creative || row.creative };
      }
      const r = await db().from(table).update(patch).eq('id', row.id).eq('company_id', me.companyId);
      if (r.error) throw r.error;
      await logEvent(me.companyId, 'facebook', 'ad_edited', `${patch.name}: ${changed.join(', ')} changed (confirmed by Meta).`, { createdBy: me.userId });
      res.json({ ok: true, changed, status: patch.effective_status || patch.status });
    } catch (e) { send(res, explain(e)); }
  });

  // ---------------------------------------------------------------- lead form
  async function createLeadForm(companyId, token, f) {
    need(f, f && f.page_id, 'Choose the Facebook Page for the form.');
    need(f, f.name && String(f.name).trim(), 'Give the form a name.');
    need(f, /^https:\/\//i.test(String(f.privacy_policy_url || '')), 'A privacy policy link (https://...) is required by Meta.');
    const questions = (Array.isArray(f.questions) ? f.questions : ['FULL_NAME', 'EMAIL', 'PHONE']).filter((q) => QUESTION_TYPES.includes(q));
    need(f, questions.length, 'Pick at least one question.');
    const pt = await pageToken(token, f.page_id);
    let made;
    try {
      made = await graph('POST', `${f.page_id}/leadgen_forms`, {
        access_token: pt, name: String(f.name).trim().slice(0, 200),
        questions: questions.map((type) => ({ type })),
        privacy_policy: { url: f.privacy_policy_url, link_text: String(f.privacy_link_text || 'Privacy policy').slice(0, 70) },
        follow_up_action_url: /^https:\/\//i.test(String(f.thank_you_url || '')) ? f.thank_you_url : undefined,
        locale: 'en_US',
      });
    } catch (e) { throw explain(e); }
    const back = await graph('GET', made.id, { access_token: pt, fields: 'id,name,status,questions,privacy_policy_url' });
    const r = await db().from('crm_lead_forms').upsert({
      company_id: companyId, provider: 'facebook', page_or_account_id: f.page_id, external_id: back.id, name: back.name, status: back.status || null,
      questions: back.questions || null, privacy_policy_url: f.privacy_policy_url, last_synced_at: new Date().toISOString(),
    }, { onConflict: 'company_id,provider,external_id' });
    if (r.error) throw r.error;
    return back;
  }

  app.post(`${base}/lead-forms`, async (req, res) => {
    try {
      const me = await caller(req, PUBLISH_ROLES);
      confirmed(req.body);
      const { token } = await metaToken(me.companyId);
      const form = await createLeadForm(me.companyId, token, req.body);
      await logEvent(me.companyId, 'facebook', 'lead_form_created', `Lead form "${form.name}" created on Meta.`, { createdBy: me.userId });
      res.json({ ok: true, form });
    } catch (e) { send(res, explain(e)); }
  });

  // ---------------------------------------------------------------- media: storage upload, DB / IG / FB library & remote import
  async function assertSafePublicHost(rawUrl) {
    const clean = validateRemoteMediaUrl(rawUrl);
    if (!clean) throw new CrmError(422, 'validation_error', 'Use a valid public HTTPS media URL.');
    const host = new URL(clean).hostname;
    let addrs;
    try { addrs = await dns.lookup(host, { all: true }); }
    catch { throw new CrmError(422, 'validation_error', 'Could not resolve the media host.'); }
    if (!addrs || !addrs.length || addrs.some((a) => isPrivateIpAddress(a.address))) {
      throw new CrmError(422, 'validation_error', 'Private or local network media URLs are not allowed.');
    }
    return clean;
  }

  /** fetch() that re-checks every redirect hop, so a public address cannot bounce the server into a private network. */
  async function fetchPublic(url, init) {
    let current = url;
    for (let hop = 0; hop < 5; hop++) {
      const r = await fetch(current, { ...init, redirect: 'manual' });
      const next = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
      if (!next) return r;
      current = await assertSafePublicHost(new URL(next, current).toString());
    }
    throw new CrmError(422, 'validation_error', 'The media address redirects too many times.');
  }

  async function uploadImageBytesToMeta(adAccount, token, sourceUrl, imageName) {
    const file = await fetchPublic(sourceUrl, { signal: AbortSignal.timeout(20000) });
    if (!file.ok) throw new CrmError(422, 'validation_error', 'The image file could not be read.');
    const len = Number(file.headers.get('content-length') || 0);
    if (len > 30 * 1024 * 1024) throw new CrmError(422, 'validation_error', 'Images can be up to 30 MB.');
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.length > 30 * 1024 * 1024) throw new CrmError(422, 'validation_error', 'Images can be up to 30 MB.');
    const bytes = buf.toString('base64');
    const r = await graph('POST', `${adAccount}/adimages`, {
      access_token: token, bytes, ...(imageName ? { name: String(imageName).slice(0, 120) } : {}),
    });
    const first = r.images && Object.values(r.images)[0];
    if (!first || !first.hash) throw new CrmError(502, 'upstream_error', 'Meta did not return an image hash.');
    return { image_hash: first.hash, url: first.url || null };
  }

  async function uploadMedia(companyId, token, adAccount, kind, opt = {}) {
    try {
      const storagePath = opt.storage_path ? String(opt.storage_path) : '';
      if (storagePath) {
        const bucket = opt.bucket === 'retail-media' ? 'retail-media' : MEDIA_BUCKET;
        need(opt, storagePath.startsWith(`${companyId}/`) && !storagePath.includes('..'), 'Upload the file again.');
        const { data, error } = await db().storage.from(bucket).createSignedUrl(storagePath, 3600);
        if (error || !data || !data.signedUrl) throw new CrmError(422, 'validation_error', `The uploaded file could not be read (${error ? error.message : 'no link'}).`);
        if (kind === 'image') {
          const uploaded = await uploadImageBytesToMeta(adAccount, token, data.signedUrl, storagePath.split('/').pop());
          return { ...uploaded, preview_url: uploaded.url || data.signedUrl, storage_path: storagePath, bucket };
        }
        const r = await graph('POST', `${adAccount}/advideos`, { access_token: token, file_url: data.signedUrl, name: storagePath.split('/').pop() });
        if (!r.id) throw new CrmError(502, 'upstream_error', 'Meta did not return a video id.');
        return { video_id: r.id, preview_url: data.signedUrl, storage_path: storagePath, bucket };
      }

      need(opt, opt.source_url, 'Provide a storage_path or source_url.');
      const safeSource = await assertSafePublicHost(opt.source_url);
      const cleanName = String(opt.filename || safeSource.split('?')[0].split('/').pop() || `meta-${kind}`).replace(/[^\w.-]+/g, '_').slice(-80);
      if (kind === 'image') {
        const uploaded = await uploadImageBytesToMeta(adAccount, token, safeSource, cleanName);
        return { ...uploaded, preview_url: safeSource };
      }
      const r = await graph('POST', `${adAccount}/advideos`, { access_token: token, file_url: safeSource, name: cleanName });
      if (!r.id) throw new CrmError(502, 'upstream_error', 'Meta did not return a video id.');
      let thumbHash = null;
      let thumbUrl = null;
      if (opt.thumbnail_url) {
        try {
          const safeThumb = await assertSafePublicHost(opt.thumbnail_url);
          thumbUrl = safeThumb;
          const thumbUp = await uploadImageBytesToMeta(adAccount, token, safeThumb, `${cleanName}-thumb.jpg`);
          thumbHash = thumbUp.image_hash;
          if (thumbUp.url) thumbUrl = thumbUp.url;
        } catch {
          thumbUrl = validateRemoteMediaUrl(opt.thumbnail_url);
        }
      }
      return {
        video_id: r.id,
        ...(thumbHash ? { image_hash: thumbHash } : {}),
        ...(thumbUrl ? { thumbnail_url: thumbUrl } : {}),
        preview_url: safeSource,
      };
    } catch (e) { throw explain(e); }
  }

  app.post(`${base}/media`, async (req, res) => {
    try {
      const me = await caller(req, PUBLISH_ROLES);
      const { token } = await metaToken(me.companyId);
      const b = req.body || {};
      need(b, /^act_\d+$/.test(String(b.ad_account_id || '')), 'Choose the ad account first.');
      need(b, ['image', 'video'].includes(b.kind), 'kind must be image or video.');
      res.json(await uploadMedia(me.companyId, token, b.ad_account_id, b.kind, b));
    } catch (e) { send(res, explain(e)); }
  });

  async function signBucketFiles(companyId, bucket, isPublic) {
    const out = [];
    if (!db() || !db().storage || typeof db().storage.from !== 'function') return out;
    const { data: listed, error } = await db().storage.from(bucket).list(companyId, { limit: 60, sortBy: { column: 'created_at', order: 'desc' } });
    if (error || !Array.isArray(listed)) return out;
    const files = listed.filter((f) => f && f.name && !f.name.startsWith('.') && classifyMediaExt(f.name));
    if (!files.length) return out;
    const paths = files.map((f) => `${companyId}/${f.name}`);
    const urlByPath = new Map();
    if (isPublic) {
      for (const p of paths) {
        const pub = db().storage.from(bucket).getPublicUrl(p);
        if (pub && pub.data && pub.data.publicUrl) urlByPath.set(p, pub.data.publicUrl);
      }
    } else if (typeof db().storage.from(bucket).createSignedUrls === 'function') {
      const signed = await db().storage.from(bucket).createSignedUrls(paths, 3600).catch(() => null);
      if (signed && Array.isArray(signed.data)) {
        for (const s of signed.data) if (s && s.path && s.signedUrl) urlByPath.set(s.path, s.signedUrl);
      }
    }
    for (const f of files) {
      const path = `${companyId}/${f.name}`;
      let url = urlByPath.get(path) || null;
      if (!url) {
        const s = await db().storage.from(bucket).createSignedUrl(path, 3600).catch(() => null);
        url = s && s.data ? s.data.signedUrl : null;
      }
      if (!url) continue;
      const kind = classifyMediaExt(f.name);
      const displayName = f.name.replace(/^[0-9a-f-]{36}-/i, '').replace(/^\d+-[a-z0-9]{4,8}-/i, '');
      out.push({
        id: `db-file:${bucket}:${path}`,
        source: 'db',
        kind,
        title: displayName || f.name,
        caption: '',
        media_url: url,
        thumbnail_url: kind === 'image' ? url : null,
        storage_path: path,
        storage_bucket: bucket,
        created_at: f.created_at || f.updated_at || null,
        badge: bucket === 'retail-media' ? 'Product DB' : 'DB Upload',
      });
    }
    return out;
  }

  app.get(`${base}/media-library`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES);
      const { token } = await metaToken(me.companyId);
      const q = req.query || {};
      const acct = /^act_\d+$/.test(String(q.ad_account_id || '')) ? String(q.ad_account_id) : '';
      const pageId = /^\d+$/.test(String(q.page_id || '')) ? String(q.page_id) : '';
      const igId = /^\d+$/.test(String(q.ig_id || '')) ? String(q.ig_id) : '';

      const items = { db: [], meta_account: [], instagram: [], facebook_page: [] };
      const errors = { db: null, meta_account: null, instagram: null, facebook_page: null };

      const tasks = [];

      // 1. CRM DB: Storage uploads (crm-ad-media & retail-media), crm_ads creatives, and additional_social_posts
      tasks.push((async () => {
        try {
          const [adFiles, retailFiles, adsRes, draftsRes, postsRes] = await Promise.all([
            signBucketFiles(me.companyId, MEDIA_BUCKET, false).catch(() => []),
            signBucketFiles(me.companyId, 'retail-media', true).catch(() => []),
            db().from('crm_ads').select('id, name, creative, created_at').eq('company_id', me.companyId).eq('provider', 'facebook').order('created_at', { ascending: false }).limit(40),
            db().from('crm_campaigns').select('id, name, draft, updated_at').eq('company_id', me.companyId).eq('provider', 'facebook').not('draft', 'is', null).order('updated_at', { ascending: false }).limit(25),
            db().from('additional_social_posts').select('id, provider, body, media, url, status, published_at, created_at').eq('company_id', me.companyId).order('created_at', { ascending: false }).limit(40),
          ]);
          const seen = new Set();
          const hashByPath = new Map();
          const pushDb = (row) => {
            if (!row || (!row.media_url && !row.image_hash && !row.video_id)) return;
            const dedupKey = row.storage_path || (row.image_hash ? `hash:${row.image_hash}` : null) || (row.video_id ? `vid:${row.video_id}` : null) || row.media_url;
            if (seen.has(dedupKey)) return;
            seen.add(dedupKey);
            items.db.push(row);
          };

          for (const dRow of (draftsRes && !draftsRes.error && draftsRes.data) || []) {
            const cr = dRow && dRow.draft && dRow.draft.creative;
            if (!cr || typeof cr !== 'object') continue;
            if (cr.storage_path && (cr.image_hash || cr.video_id)) {
              hashByPath.set(cr.storage_path, { image_hash: cr.image_hash || null, video_id: cr.video_id || null });
            }
            const kind = cr.media_kind === 'video' || cr.video_id ? 'video' : 'image';
            if ((cr.image_hash || cr.video_id) && (cr.preview_url || cr.thumbnail_url)) {
              pushDb({
                id: `db-draft:${dRow.id}`,
                source: 'db',
                kind,
                title: (kind === 'video' ? cr.video_name : cr.image_name) || dRow.name || 'Saved Draft Media',
                caption: cr.primary_text || '',
                media_url: cr.preview_url || cr.thumbnail_url || null,
                thumbnail_url: cr.thumbnail_url || (kind === 'image' ? cr.preview_url : null) || null,
                image_hash: cr.image_hash || null,
                video_id: cr.video_id || null,
                storage_path: cr.storage_path || null,
                created_at: dRow.updated_at || null,
                badge: 'Campaign Draft',
              });
            }
          }

          for (const f of [...adFiles, ...retailFiles]) {
            const linked = f.storage_path ? hashByPath.get(f.storage_path) : null;
            pushDb({ ...f, ...(linked || {}) });
          }

          for (const aRow of (adsRes && !adsRes.error && adsRes.data) || []) {
            const cr = aRow && aRow.creative;
            if (!cr || typeof cr !== 'object') continue;
            const os = cr.object_story_spec || {};
            const vd = os.video_data || {};
            const ld = os.link_data || {};
            const kind = cr.video_id || vd.video_id ? 'video' : 'image';
            const mediaUrl = cr.preview_url || (kind === 'video' ? (cr.thumbnail_url || cr.image_url || vd.image_url || null) : (cr.image_url || cr.thumbnail_url || null));
            const thumbUrl = cr.thumbnail_url || vd.image_url || cr.image_url || null;
            pushDb({
              id: `db-ad:${aRow.id}`,
              source: 'db',
              kind,
              title: (kind === 'video' ? cr.video_name : cr.image_name) || aRow.name || 'Past Ad Media',
              caption: cr.primary_text || cr.body || vd.message || ld.message || '',
              media_url: mediaUrl,
              thumbnail_url: thumbUrl,
              image_hash: cr.image_hash || ld.image_hash || vd.image_hash || null,
              video_id: cr.video_id || vd.video_id || null,
              created_at: aRow.created_at || null,
              badge: 'Saved Ad',
            });
          }

          for (const post of (postsRes && !postsRes.error && postsRes.data) || []) {
            const list = Array.isArray(post.media) ? post.media : [];
            list.forEach((m, idx) => {
              if (!m || typeof m !== 'object') return;
              const u = m.url || m.image_url || m.video_url || m.src;
              if (!u || !/^https?:\/\//i.test(String(u))) return;
              const isVid = m.type === 'video' || classifyMediaExt(u) === 'video' || !!m.video_url;
              pushDb({
                id: `db-post:${post.id}:${idx}`,
                source: 'db',
                kind: isVid ? 'video' : 'image',
                title: post.body ? String(post.body).slice(0, 55) : `${post.provider} post media`,
                caption: post.body || '',
                media_url: u,
                thumbnail_url: m.thumbnail_url || (!isVid ? u : null),
                permalink: post.url || null,
                created_at: post.published_at || post.created_at || null,
                badge: `Post (${post.provider})`,
              });
            });
          }
        } catch (e) { errors.db = explain(e).message; }
      })());

      // 2. Meta Ad Account images & videos
      if (acct) {
        tasks.push((async () => {
          try {
            const [imgs, vids] = await Promise.all([
              graph('GET', `${acct}/adimages`, { access_token: token, fields: 'hash,name,url,url_128,permalink_url,width,height,created_time', limit: '40' }).catch((e) => ({ _err: explain(e).message })),
              graph('GET', `${acct}/advideos`, { access_token: token, fields: 'id,title,description,picture,source,length,created_time,thumbnails{uri}', limit: '40' }).catch((e) => ({ _err: explain(e).message })),
            ]);
            if (imgs._err && vids._err) { errors.meta_account = imgs._err; return; }
            for (const im of imgs.data || []) {
              const u = im.url || im.permalink_url || im.url_128 || null;
              if (!im.hash || !u) continue;
              items.meta_account.push({
                id: `meta-img:${im.hash}`,
                source: 'meta_account',
                kind: 'image',
                title: im.name || `Image ${im.hash.slice(0, 8)}`,
                caption: '',
                media_url: u,
                thumbnail_url: im.url_128 || u,
                image_hash: im.hash,
                created_at: im.created_time || null,
              });
            }
            for (const vd of vids.data || []) {
              if (!vd.id) continue;
              const thumb = vd.picture || (vd.thumbnails && vd.thumbnails.data && vd.thumbnails.data[0] && vd.thumbnails.data[0].uri) || null;
              items.meta_account.push({
                id: `meta-vid:${vd.id}`,
                source: 'meta_account',
                kind: 'video',
                title: vd.title || vd.description || `Video ${vd.id}`,
                caption: vd.description || '',
                media_url: vd.source || null,
                thumbnail_url: thumb,
                video_id: vd.id,
                created_at: vd.created_time || null,
              });
            }
          } catch (e) { errors.meta_account = explain(e).message; }
        })());
      }

      // 3. Instagram Business Account organic posts & Reels
      if (igId) {
        tasks.push((async () => {
          try {
            const r = await graph('GET', `${igId}/media`, {
              access_token: token,
              fields: 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,children{id,media_type,media_url,thumbnail_url}',
              limit: '36',
            });
            items.instagram = normalizeInstagramMedia(r.data || []);
          } catch (e) { errors.instagram = explain(e).message; }
        })());
      }

      // 4. Facebook Page published photos & videos
      if (pageId) {
        tasks.push((async () => {
          try {
            const pt = await pageToken(token, pageId);
            const [postsRes, vidsRes] = await Promise.allSettled([
              graph('GET', `${pageId}/published_posts`, {
                access_token: pt,
                fields: 'id,message,created_time,full_picture,permalink_url,attachments{media,media_type,type,url,title,subattachments}',
                limit: '25',
              }),
              graph('GET', `${pageId}/videos`, {
                access_token: pt,
                fields: 'id,title,description,source,picture,permalink_url,created_time',
                limit: '25',
              }),
            ]);
            const posts = postsRes.status === 'fulfilled' ? (postsRes.value.data || []) : [];
            const vids = vidsRes.status === 'fulfilled' ? (vidsRes.value.data || []) : [];
            if (postsRes.status === 'rejected' && vidsRes.status === 'rejected') {
              throw postsRes.reason;
            }
            items.facebook_page = normalizeFacebookPageMedia(posts, vids);
          } catch (e) { errors.facebook_page = explain(e).message; }
        })());
      }

      await Promise.all(tasks);
      res.json({ items, errors });
    } catch (e) { send(res, explain(e)); }
  });

  function buildBaseStorySpec({ cr, cta, ctaValue, linkUrl, message }) {
    const story = { page_id: cr.page_id };
    if (cr.video_id) {
      story.video_data = {
        video_id: cr.video_id,
        message,
        title: cr.headline || undefined,
        link_description: cr.description || undefined,
        ...(cr.image_hash ? { image_hash: cr.image_hash } : cr.thumbnail_url ? { image_url: cr.thumbnail_url } : {}),
        call_to_action: { type: cta, value: ctaValue },
      };
    } else {
      story.link_data = {
        message,
        name: cr.headline || undefined,
        description: cr.description || undefined,
        image_hash: cr.image_hash,
        link: linkUrl,
        call_to_action: { type: cta, value: ctaValue },
      };
    }
    return story;
  }

  /**
   * Executes ad creative creation or preview with automatic fallback between Meta's v21 instagram_actor_id,
   * v22+ instagram_user_id, and ad-account connected / page-backed Instagram actor IDs.
   */
  async function runWithInstagramIdentity(acct, token, baseStory, igId, execWithStory) {
    if (!igId) return execWithStory(baseStory);
    const majorVer = Number(String(v()).replace(/^v/i, '').split('.')[0]) || 21;
    const primaryKey = majorVer >= 22 ? 'instagram_user_id' : 'instagram_actor_id';
    const secondaryKey = primaryKey === 'instagram_user_id' ? 'instagram_actor_id' : 'instagram_user_id';
    const isIgError = (err) => /instagram_actor_id|instagram_user_id|valid instagram account/i.test(String((err && err.message) || ''));
    try {
      return await execWithStory({ ...baseStory, [primaryKey]: igId });
    } catch (e) {
      if (!isIgError(e)) throw e;
      try {
        return await execWithStory({ ...baseStory, [secondaryKey]: igId });
      } catch (e2) {
        if (!isIgError(e2)) throw e2;
        const altIds = [];
        try {
          const connIg = await graph('GET', `${acct}/connected_instagram_accounts`, { access_token: token, fields: 'id,username' });
          for (const a of (connIg && connIg.data) || []) if (a && a.id && String(a.id) !== String(igId)) altIds.push(String(a.id));
        } catch { /* ignore */ }
        try {
          const pt = await pageToken(token, baseStory.page_id);
          const pbIg = await graph('GET', `${baseStory.page_id}/page_backed_instagram_accounts`, { access_token: pt, fields: 'id' });
          for (const a of (pbIg && pbIg.data) || []) if (a && a.id && String(a.id) !== String(igId) && !altIds.includes(String(a.id))) altIds.push(String(a.id));
        } catch { /* ignore */ }
        for (const altId of altIds) {
          for (const key of [primaryKey, secondaryKey]) {
            try { return await execWithStory({ ...baseStory, [key]: altId }); }
            catch (altErr) { if (!isIgError(altErr)) throw altErr; }
          }
        }
        throw e2;
      }
    }
  }

  app.post(`${base}/preview`, async (req, res) => {
    try {
      const me = await caller(req, SYNC_ROLES);
      const { token } = await metaToken(me.companyId);
      const b = req.body || {};
      const acct = String(b.ad_account_id || '');
      need(b, /^act_\d+$/.test(acct), 'Choose an ad account first.');
      const adFormat = PREVIEW_FORMATS.has(String(b.ad_format || '')) ? String(b.ad_format) : 'MOBILE_FEED_STANDARD';
      const c = b.campaign || {};
      const cr = b.creative || {};
      need(b, cr.page_id, 'Choose the Facebook Page first.');
      need(b, cr.image_hash || cr.video_id, 'Upload or select an image or video first.');
      const isWa = c.objective === 'WHATSAPP';
      const isLeads = c.objective === 'OUTCOME_LEADS';
      const cta = isWa ? 'WHATSAPP_MESSAGE' : CTAS.includes(cr.call_to_action) ? cr.call_to_action : (isLeads ? 'SIGN_UP' : 'LEARN_MORE');
      const linkUrl = isWa ? 'https://api.whatsapp.com/send' : (cr.link && /^https?:\/\//i.test(String(cr.link)) ? cr.link : 'https://fb.me/');
      const ctaValue = isWa
        ? { app_destination: 'WHATSAPP' }
        : (isLeads && b.lead_form_id ? { lead_gen_form_id: b.lead_form_id } : { link: linkUrl });
      const baseStory = buildBaseStorySpec({ cr, cta, ctaValue, linkUrl, message: String(cr.primary_text || '').trim() || 'Preview' });
      const r = await runWithInstagramIdentity(acct, token, baseStory, cr.instagram_actor_id, (story) =>
        graph('GET', `${acct}/generatepreviews`, {
          access_token: token,
          ad_format: adFormat,
          creative: JSON.stringify({ object_story_spec: story }),
        }),
      );
      const bodyHtml = r && r.data && r.data[0] && r.data[0].body;
      const iframeUrl = extractPreviewIframeSrc(bodyHtml);
      if (!iframeUrl) throw new CrmError(502, 'upstream_error', 'Meta did not return an embeddable preview frame.');
      res.json({ iframe_url: iframeUrl, ad_format: adFormat });
    } catch (e) { send(res, explain(e)); }
  });

  // ---------------------------------------------------------------- publish (campaign -> ad set -> creative -> ad)
  app.post(`${base}/publish`, async (req, res) => {
    const made = {};
    let me;
    let draftId = null;
    let publishToken = null;
    try {
      me = await caller(req, PUBLISH_ROLES);
      const b = req.body || {};
      confirmed(b);
      draftId = b.draft_id || null;
      const { token } = await metaToken(me.companyId);
      publishToken = token;
      const acct = String(b.ad_account_id || '');
      need(b, /^act_\d+$/.test(acct), 'Choose an ad account.');
      const { data: accRows } = await db().from('crm_ad_accounts').select('id, currency').eq('company_id', me.companyId).eq('provider', 'facebook').eq('external_id', acct).limit(1);
      const currency = (accRows && accRows[0] && accRows[0].currency) || b.currency || 'INR';
      const c = b.campaign || {};
      const s = b.adset || {};
      const cr = b.creative || {};
      need(b, String(c.name || '').trim(), 'Give the campaign a name.');
      const isWa = c.objective === 'WHATSAPP';   // Click to WhatsApp: Engagement objective, chats start in WhatsApp
      const objective = isWa ? 'OUTCOME_ENGAGEMENT' : c.objective;
      need(b, isWa || OBJECTIVES.includes(c.objective), 'Choose a campaign objective.');
      need(b, String(s.name || '').trim(), 'Give the ad set a name.');
      need(b, cr.page_id, 'Choose the Facebook Page that runs the ad.');
      need(b, String(cr.primary_text || '').trim(), 'Write the primary text.');
      need(b, cr.image_hash || cr.video_id, 'Upload an image or a video.');
      need(b, !cr.video_id || cr.image_hash || cr.thumbnail_url, 'A video ad needs a thumbnail image too.');
      const isLeads = c.objective === 'OUTCOME_LEADS';
      need(b, !isLeads || b.lead_form_id || b.new_lead_form, 'A lead ad needs a lead form: pick one or create one.');
      need(b, isLeads || isWa || /^https?:\/\//i.test(String(cr.link || '')), 'Give the destination URL.');
      const waCheck = normalizeWhatsAppNumber(cr.whatsapp_number);
      need(b, !waCheck.error, waCheck.error || 'The WhatsApp number must include country code (e.g. 919876543210).');
      const waNumber = waCheck.digits;
      const cta = isWa ? 'WHATSAPP_MESSAGE' : CTAS.includes(cr.call_to_action) ? cr.call_to_action : (isLeads ? 'SIGN_UP' : 'LEARN_MORE');
      const budgetAt = c.budget_level === 'campaign' ? 'campaign' : 'adset';
      const budgetKey = s.budget_type === 'lifetime' ? 'lifetime_budget' : 'daily_budget';
      const budget = Number(budgetAt === 'campaign' ? c.budget : s.budget);
      need(b, Number.isFinite(budget) && budget > 0, 'Give a budget of more than 0.');
      const schedule = buildAdSetSchedule(s, budgetKey);
      need(b, !schedule.error, schedule.error || 'Invalid ad set schedule.');
      const go = b.start_active === true ? 'ACTIVE' : 'PAUSED';

      // lead form (existing or new)
      let formId = b.lead_form_id || null;
      if (isLeads && !formId) { const f = await createLeadForm(me.companyId, token, { ...b.new_lead_form, page_id: cr.page_id }); formId = f.id; made.lead_form = f.id; }

      // 1. campaign (always made paused; switched on at the end only when asked and everything else worked)
      // Meta requires is_adset_budget_sharing_enabled when the budget is on the ad set (error 100 / 4834011 otherwise)
      const campaignParams = {
        access_token: token, name: String(c.name).trim(), objective, status: 'PAUSED',
        special_ad_categories: Array.isArray(c.special_ad_categories) ? c.special_ad_categories : [],
        buying_type: c.buying_type === 'RESERVED' ? 'RESERVED' : 'AUCTION',
        ...(budgetAt === 'campaign' ? { [budgetKey]: minor(budget, currency), bid_strategy: 'LOWEST_COST_WITHOUT_CAP' } : { is_adset_budget_sharing_enabled: false }),
      };
      const camp = await stepOf('Creating the campaign', () => graph('POST', `${acct}/campaigns`, campaignParams).catch((e) => {
        // an older API version that does not know the field: try once without it
        if (budgetAt !== 'campaign' && /is_adset_budget_sharing_enabled/i.test(String(e && e.message)) && !/must specify/i.test(String(e && e.message))) {
          const { is_adset_budget_sharing_enabled: _drop, ...rest } = campaignParams;
          return graph('POST', `${acct}/campaigns`, rest);
        }
        throw e;
      }));
      made.campaign = camp.id;

      // 2. ad set
      const t = s.targeting || {};
      const targeting = {
        geo_locations: geoOf(t.geo_locations),
        age_min: Math.max(13, Math.min(65, Number(t.age_min) || 18)),
        age_max: Math.max(13, Math.min(65, Number(t.age_max) || 65)),
        ...(Array.isArray(t.genders) && t.genders.length ? { genders: t.genders } : {}),
        ...buildPlacementTargeting(s),
      };
      const adsetBase = {
        access_token: token, name: String(s.name).trim(), campaign_id: camp.id, status: 'PAUSED', targeting,
        billing_event: 'IMPRESSIONS',
        optimization_goal: isWa ? 'CONVERSATIONS' : isLeads ? 'LEAD_GENERATION' : c.objective === 'OUTCOME_TRAFFIC' ? 'LINK_CLICKS' : c.objective === 'OUTCOME_AWARENESS' ? 'REACH' : 'IMPRESSIONS',
        ...(isLeads ? { destination_type: 'ON_AD', promoted_object: { page_id: cr.page_id } } : {}),
        ...(isWa ? { destination_type: 'WHATSAPP', promoted_object: { page_id: cr.page_id, ...(waNumber ? { whatsapp_phone_number: waNumber } : {}) } } : {}),
        ...(budgetAt === 'adset' ? { [budgetKey]: minor(budget, currency), bid_strategy: 'LOWEST_COST_WITHOUT_CAP' } : {}),
        ...schedule.params,
      };
      const adset = await stepOf('Creating the ad set', () => graph('POST', `${acct}/adsets`, adsetBase).catch((e) => {
        // Retry once with E.164 '+' prefix when Meta rejects digits-only whatsapp_phone_number
        if (isWa && waNumber && /whatsapp.*not linked|not linked to your account/i.test(String((e && e.message) || ''))) {
          return graph('POST', `${acct}/adsets`, {
            ...adsetBase,
            promoted_object: { page_id: cr.page_id, whatsapp_phone_number: `+${waNumber}` },
          });
        }
        throw e;
      }));
      made.adset = adset.id;

      // 3. creative
      const ctaValue = isWa ? { app_destination: 'WHATSAPP' } : isLeads ? { lead_gen_form_id: formId } : { link: cr.link };
      const linkUrl = isWa ? 'https://api.whatsapp.com/send' : isLeads ? (cr.link || 'https://fb.me/') : cr.link;
      const baseStory = buildBaseStorySpec({ cr, cta, ctaValue, linkUrl, message: cr.primary_text });
      const creative = await stepOf('Creating the ad creative', () =>
        runWithInstagramIdentity(acct, token, baseStory, cr.instagram_actor_id, (story) =>
          graph('POST', `${acct}/adcreatives`, { access_token: token, name: `${String(c.name).trim()} creative`, object_story_spec: story }),
        ),
      );
      made.creative = creative.id;

      // 4. ad
      const ad = await stepOf('Creating the ad', () => graph('POST', `${acct}/ads`, { access_token: token, name: String(cr.ad_name || c.name).trim(), adset_id: adset.id, creative: { creative_id: creative.id }, status: 'PAUSED' }));
      made.ad = ad.id;

      // 5. switch on only when asked
      if (go === 'ACTIVE') {
        await stepOf('Switching the ads on', async () => {
          await graph('POST', ad.id, { access_token: token, status: 'ACTIVE' });
          await graph('POST', adset.id, { access_token: token, status: 'ACTIVE' });
          await graph('POST', camp.id, { access_token: token, status: 'ACTIVE' });
        });
      }

      // 6. what Meta says it now has
      const back = await graph('GET', camp.id, { access_token: token, fields: 'id,name,objective,status,effective_status,buying_type,daily_budget,lifetime_budget,start_time,stop_time' });
      const row = { ...campaignRow(back, currency, accRows && accRows[0] ? accRows[0].id : null), draft: null, created_by: me.userId };
      let campaignUuid;
      if (draftId) {
        const r = await db().from('crm_campaigns').update({ ...row, external_id: back.id, provider: 'facebook' }).eq('id', draftId).eq('company_id', me.companyId).select('id');
        if (r.error) throw r.error;
        campaignUuid = r.data && r.data[0] ? r.data[0].id : await upsertBy('crm_campaigns', me.companyId, 'facebook', back.id, row);
      } else {
        campaignUuid = await upsertBy('crm_campaigns', me.companyId, 'facebook', back.id, row);
      }
      const asBack = await graph('GET', adset.id, { access_token: token, fields: 'id,name,status,effective_status,daily_budget,lifetime_budget,targeting,start_time,end_time' });
      const adsetUuid = await upsertBy('crm_ad_sets', me.companyId, 'facebook', adset.id, {
        campaign_id: campaignUuid, name: asBack.name, status: asBack.effective_status || asBack.status,
        daily_budget: major(asBack.daily_budget, currency), lifetime_budget: major(asBack.lifetime_budget, currency),
        targeting: asBack.targeting || null, start_time: asBack.start_time || null, end_time: asBack.end_time || null,
      });
      const adBack = await graph('GET', ad.id, { access_token: token, fields: 'id,name,status,effective_status' });
      await upsertBy('crm_ads', me.companyId, 'facebook', ad.id, {
        campaign_id: campaignUuid, ad_set_id: adsetUuid, name: adBack.name, status: adBack.effective_status || adBack.status,
        creative: { creative_id: creative.id, ...cr, lead_gen_form_id: formId || null },
      });
      await logEvent(me.companyId, 'facebook', 'campaign_published', `Campaign "${back.name}" created on Meta (${back.effective_status || back.status}).`, { createdBy: me.userId, payload: made });
      res.json({ ok: true, campaign: { id: campaignUuid, external_id: back.id, status: back.status, effective_status: back.effective_status }, created: made });
    } catch (e) {
      const err = explain(e);
      // Roll back newly created paused campaign/adset/creative/ad from this failed request so retries don't leave duplicates
      const remaining = [];
      if (publishToken) {
        for (const key of ['ad', 'creative', 'adset', 'campaign']) {
          const objId = made[key];
          if (!objId) continue;
          try { await graph('DELETE', objId, { access_token: publishToken }); }
          catch { remaining.push(`${key} ${objId}`); }
        }
      } else {
        for (const key of ['ad', 'creative', 'adset', 'campaign']) {
          if (made[key]) remaining.push(`${key} ${made[key]}`);
        }
      }
      const partial = remaining.length
        ? ` Already made on Meta (paused, not running): ${remaining.join(', ')}. Delete them in Meta Ads Manager or publish again.`
        : Object.keys(made).some((k) => ['ad', 'creative', 'adset', 'campaign'].includes(k))
          ? ' Cleaned up the incomplete paused campaign on Meta so you can fix this and publish again.'
          : '';
      if (draftId && me) { try { await db().from('crm_campaigns').update({ last_error: `${err.message}${partial}`.slice(0, 1000) }).eq('id', draftId).eq('company_id', me.companyId); } catch { /* keep the error */ } }
      if (me) await logEvent(me.companyId, 'facebook', 'campaign_publish_failed', `${err.message}${partial}`, { level: 'error', createdBy: me.userId, payload: made });
      if (err instanceof CrmError) { err.message = `${err.message}${partial}`; err.details = { ...(err.details || {}), created: made, remaining }; }
      send(res, err);
    }
  });
}
mountMetaAds.readStory = readStory;
mountMetaAds.editStorySpec = editStorySpec;
mountMetaAds.buildPlacementTargeting = buildPlacementTargeting;
mountMetaAds.buildAdSetSchedule = buildAdSetSchedule;
mountMetaAds.normalizeWhatsAppNumber = normalizeWhatsAppNumber;
mountMetaAds.classifyMediaExt = classifyMediaExt;
mountMetaAds.validateRemoteMediaUrl = validateRemoteMediaUrl;
mountMetaAds.isPrivateIpAddress = isPrivateIpAddress;
mountMetaAds.normalizeInstagramMedia = normalizeInstagramMedia;
mountMetaAds.normalizeFacebookPageMedia = normalizeFacebookPageMedia;
mountMetaAds.extractPreviewIframeSrc = extractPreviewIframeSrc;
module.exports = mountMetaAds;

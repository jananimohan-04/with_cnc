/**
 * Leads CRM -> Create Post (Social Content Studio): unified organic publishing across all connected platforms.
 *
 * Supports creating & publishing (and scheduling where supported):
 *   - Posts (text / link), Photos, Videos, Reels, Stories
 *   - Facebook Page (feed, photos, videos, 3-step video_reels, photo/video stories, scheduling)
 *   - Instagram Business (image, REELS video, STORIES image/video)
 *   - LinkedIn (organization Pages & member profile: text/article, image, multi-part video)
 *   - Connected Additional Channels (Threads w/ photo & video, Pinterest Pins, X, Bluesky, Mastodon, Google Business Profile)
 *
 * Endpoints:
 *   GET  /api/crm/companies/:companyId/posts/channels     Connected targets, account lists, capabilities & recent posts
 *   POST /api/crm/companies/:companyId/posts/upload-url   Signed upload URL to crm-ad-media for device uploads (images & videos)
 *   GET  /api/crm/companies/:companyId/posts/media-sign   Signed download URL for previewing uploaded storage media
 *   POST /api/crm/companies/:companyId/posts/publish      Publish or schedule a post/video/reel/story to 1..N selected channels
 */
'use strict';

const crypto = require('crypto');
const dns = require('dns').promises;
const addReg = require('./additional/registry.cjs');
const metaAds = require('./metaAds.cjs');

const READ_ROLES = ['owner', 'admin', 'manager', 'marketing'];
const MANAGE_ROLES = ['owner', 'admin', 'marketing'];
const MEDIA_BUCKET = 'crm-ad-media';
const POST_KINDS = new Set(['post', 'photo', 'video', 'reel', 'story']);
const IMAGE_EXTS = { jpg: 'jpg', jpeg: 'jpg', png: 'png', webp: 'webp', gif: 'gif' };
const VIDEO_EXTS = { mp4: 'mp4', mov: 'mov', webm: 'webm', m4v: 'm4v' };
const ADDITIONAL_PUBLISH_KEYS = ['threads', 'pinterest', 'x', 'bluesky', 'mastodon', 'google_business'];

const PLATFORM_CAPABILITIES = {
  facebook:        { key: 'facebook',        label: 'Facebook Page',   group: 'primary',    formats: ['post', 'photo', 'video', 'reel', 'story'], schedule: true,  max_text: 63206, image_required: false, link_supported: true,  account_label: 'Facebook Page' },
  instagram:       { key: 'instagram',       label: 'Instagram',       group: 'primary',    formats: ['photo', 'video', 'reel', 'story'],         schedule: false, max_text: 2200,  image_required: false, link_supported: false, account_label: 'Instagram account' },
  linkedin:        { key: 'linkedin',        label: 'LinkedIn',        group: 'primary',    formats: ['post', 'photo', 'video'],                  schedule: false, max_text: 3000,  image_required: false, link_supported: true,  account_label: 'Page or profile' },
  threads:         { key: 'threads',         label: 'Threads',         group: 'additional', formats: ['post', 'photo', 'video'],                  schedule: false, max_text: 500,   image_required: false, link_supported: true,  account_label: null },
  pinterest:       { key: 'pinterest',       label: 'Pinterest',       group: 'additional', formats: ['photo'],                                   schedule: false, max_text: 500,   image_required: true,  link_supported: true,  account_label: 'Pinterest board' },
  x:               { key: 'x',               label: 'X (Twitter)',     group: 'additional', formats: ['post'],                                    schedule: false, max_text: 280,   image_required: false, link_supported: true,  account_label: null },
  bluesky:         { key: 'bluesky',         label: 'Bluesky',         group: 'additional', formats: ['post'],                                    schedule: false, max_text: 300,   image_required: false, link_supported: true,  account_label: null },
  mastodon:        { key: 'mastodon',        label: 'Mastodon',        group: 'additional', formats: ['post'],                                    schedule: true,  max_text: 500,   image_required: false, link_supported: true,  account_label: null },
  google_business: { key: 'google_business', label: 'Google Business', group: 'additional', formats: ['post', 'photo'],                           schedule: false, max_text: 1500,  image_required: false, link_supported: true,  account_label: 'Business location' },
};

function buildTargetCapabilities(provider) {
  return PLATFORM_CAPABILITIES[String(provider || '')] || null;
}

function isMissingAdditionalTable(err) {
  const msg = String(err && err.message || err || '');
  return /additional_social_(connections|accounts|posts)|PGRST205|42P01|schema cache|does not exist/i.test(msg);
}

/** Checks if a selected provider can publish the requested format + media combination. */
function isTargetCompatible(provider, postKind, mediaKind) {
  const cap = buildTargetCapabilities(provider);
  if (!cap) return { ok: false, reason: 'Unsupported publishing channel.' };
  if (!cap.formats.includes(postKind)) {
    const names = cap.formats.map((f) => (f === 'post' ? 'Text/Link' : f[0].toUpperCase() + f.slice(1))).join(', ');
    return { ok: false, reason: `${cap.label} supports ${names} here (not ${postKind}).` };
  }
  if (postKind === 'photo' && mediaKind !== 'image') return { ok: false, reason: 'Photo posts need an image.' };
  if ((postKind === 'video' || postKind === 'reel') && mediaKind !== 'video') {
    return { ok: false, reason: `${postKind === 'reel' ? 'Reels' : 'Video posts'} need a video file or HTTPS MP4 URL.` };
  }
  if (postKind === 'story' && !mediaKind) return { ok: false, reason: 'Stories need an image or video.' };
  if (cap.image_required && mediaKind !== 'image') return { ok: false, reason: `${cap.label} requires an image.` };
  return { ok: true, reason: null };
}

/** Validates and normalizes the incoming publish request payload (pure function). */
function validatePostInput(body) {
  const b = body && typeof body === 'object' ? body : {};
  if (b.confirm !== true) return { error: 'Confirm before publishing to live channels.', code: 'confirmation_required' };

  const postKind = String(b.post_kind || 'post').trim().toLowerCase();
  if (!POST_KINDS.has(postKind)) return { error: 'Choose Post, Photo, Video, Reel, or Story.' };

  const caption = String(b.caption || '').trim();
  const title = String(b.title || '').trim() || null;
  const rawLink = String(b.link || '').trim() || null;
  if (rawLink && !metaAds.validateRemoteMediaUrl(rawLink)) {
    return { error: 'Use a valid public https:// link URL.' };
  }

  const m = b.media && typeof b.media === 'object' ? b.media : {};
  const mediaKind = m.kind === 'image' || m.kind === 'video' ? m.kind : null;
  const storagePath = m.storage_path ? String(m.storage_path).trim() : null;
  const storageBucket = m.storage_bucket === 'retail-media' ? 'retail-media' : MEDIA_BUCKET;
  const externalUrl = m.external_url ? String(m.external_url).trim() : null;
  const coverUrl = m.cover_url ? String(m.cover_url).trim() : null;

  if (externalUrl && !metaAds.validateRemoteMediaUrl(externalUrl)) {
    return { error: 'External media URLs must be valid public https:// links.' };
  }
  if (coverUrl && !metaAds.validateRemoteMediaUrl(coverUrl)) {
    return { error: 'Reel/video cover image URLs must be valid public https:// links.' };
  }

  const hasMedia = Boolean(storagePath || externalUrl);
  if (hasMedia && !mediaKind) return { error: 'Specify whether the attached media is an image or video.' };
  if (postKind === 'photo' && (!hasMedia || mediaKind !== 'image')) return { error: 'Photo posts require an uploaded image or HTTPS image URL.' };
  if ((postKind === 'video' || postKind === 'reel') && (!hasMedia || mediaKind !== 'video')) {
    return { error: `${postKind === 'reel' ? 'Reels' : 'Video posts'} require an uploaded video or HTTPS MP4/MOV URL.` };
  }
  if (postKind === 'story' && !hasMedia) return { error: 'Stories require an image or video.' };
  if (postKind === 'post' && !caption && !rawLink && !hasMedia) return { error: 'Write a caption, add a link, or attach media to publish.' };

  let scheduledAt = null;
  if (b.scheduled_at) {
    const d = new Date(String(b.scheduled_at));
    const ms = d.getTime();
    if (!Number.isFinite(ms) || ms < Date.now() + 10 * 60000 || ms > Date.now() + 365 * 86400000) {
      return { error: 'Scheduled time must be at least 10 minutes ahead and within 1 year.' };
    }
    scheduledAt = d.toISOString();
  }

  const rawTargets = Array.isArray(b.targets) ? b.targets : [];
  if (!rawTargets.length) return { error: 'Select at least one platform to publish to.' };
  if (rawTargets.length > 15) return { error: 'Select at most 15 publishing targets at once.' };

  const targets = [];
  for (const t of rawTargets) {
    const provider = String(t && t.provider || '').trim();
    const cap = buildTargetCapabilities(provider);
    if (!cap) return { error: `Unknown publishing channel: ${provider || '(empty)'}.` };
    const compat = isTargetCompatible(provider, postKind, hasMedia ? mediaKind : null);
    if (!compat.ok) return { error: compat.reason };
    if (cap.max_text && caption.length > cap.max_text) {
      return { error: `Caption is ${caption.length} characters, but ${cap.label} allows at most ${cap.max_text}.` };
    }
    if (scheduledAt && !cap.schedule) {
      return { error: `${cap.label} does not support native scheduling from here — deselect it or publish immediately.` };
    }
    targets.push({
      provider,
      account_id: t && t.account_id ? String(t.account_id).trim() : null,
      label: t && t.label ? String(t.label).trim() : cap.label,
    });
  }

  return {
    error: null,
    value: {
      post_kind: postKind,
      caption,
      title,
      link: rawLink,
      track_link: b.track_link === true,
      utm_campaign: b.utm_campaign ? String(b.utm_campaign).trim() : null,
      scheduled_at: scheduledAt,
      media: {
        kind: hasMedia ? mediaKind : null,
        storage_path: storagePath,
        storage_bucket: storageBucket,
        external_url: externalUrl,
        cover_url: coverUrl,
      },
      targets,
    },
  };
}

/** Normalizes an additional_social_posts database row into the recent_posts feed item shape. */
function normalizePostMediaRow(row) {
  const mediaArr = Array.isArray(row && row.media) ? row.media : [];
  const firstMedia = mediaArr[0] && typeof mediaArr[0] === 'object' ? mediaArr[0] : null;
  const cap = buildTargetCapabilities(row && row.provider);
  return {
    id: row.id,
    provider: row.provider,
    provider_label: cap ? cap.label : (addReg.PROVIDERS[row.provider] ? addReg.PROVIDERS[row.provider].name : row.provider),
    kind: row.kind || 'post',
    body: row.body || '',
    link: row.link || null,
    media_type: firstMedia && firstMedia.type ? firstMedia.type : null,
    media_url: firstMedia && firstMedia.url ? firstMedia.url : null,
    storage_path: firstMedia && firstMedia.storage_path ? firstMedia.storage_path : null,
    storage_bucket: firstMedia && firstMedia.storage_bucket ? firstMedia.storage_bucket : MEDIA_BUCKET,
    status: row.status,
    external_id: row.external_id || null,
    url: row.url || null,
    error: row.error || null,
    scheduled_at: row.scheduled_at || null,
    published_at: row.published_at || null,
    created_at: row.created_at,
  };
}

const captionWithOptionalLink = (caption, link) => [caption, link].filter(Boolean).join('\n\n');
const joinLiErr = (json, status) => (json && json.message) || `LinkedIn answered ${status}.`;
const liDigits = (v) => String(v || '').replace(/\D/g, '');

function mountSocialPublisher(app, h) {
  const { db, P, CrmError, caller, findConnection, decryptToken, pageToken, logEvent, send, additionalPublish } = h;
  const base = '/api/crm/companies/:companyId/posts';

  async function assertSafePublicHost(rawUrl) {
    const clean = metaAds.validateRemoteMediaUrl(rawUrl);
    if (!clean) throw new CrmError(422, 'validation_error', 'Use a valid public https:// media URL.');
    const host = new URL(clean).hostname;
    let addrs;
    try { addrs = await dns.lookup(host, { all: true }); }
    catch { throw new CrmError(422, 'validation_error', 'Could not resolve the media host.'); }
    if (!addrs || !addrs.length || addrs.some((a) => metaAds.isPrivateIpAddress(a.address))) {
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

  async function resolveMediaUrl(companyId, media) {
    if (!media || !media.kind) return { url: null, coverUrl: null };
    let coverUrl = null;
    if (media.cover_url) coverUrl = await assertSafePublicHost(media.cover_url);
    if (media.storage_path) {
      if (!media.storage_path.startsWith(`${companyId}/`) || media.storage_path.includes('..')) {
        throw new CrmError(422, 'validation_error', 'Invalid uploaded file reference. Please upload again.');
      }
      const bucket = media.storage_bucket === 'retail-media' ? 'retail-media' : MEDIA_BUCKET;
      const { data, error } = await db().storage.from(bucket).createSignedUrl(media.storage_path, 3600);
      if (error || !data || !data.signedUrl) {
        throw new CrmError(422, 'validation_error', `The uploaded file could not be read (${error ? error.message : 'no link'}).`);
      }
      return { url: data.signedUrl, coverUrl };
    }
    if (media.external_url) {
      return { url: await assertSafePublicHost(media.external_url), coverUrl };
    }
    return { url: null, coverUrl };
  }

  async function fetchMetaPages(userToken) {
    const v = P.META_VERSION();
    const r = await P.httpGet(`${P.GRAPH}/${v}/me/accounts`, {
      access_token: userToken,
      fields: 'id,name,picture{url},instagram_business_account{id,username,profile_picture_url}',
      limit: '100',
    });
    return Array.isArray(r.data) ? r.data : [];
  }

  async function fetchLinkedInTargets(conn, access) {
    const version = P.env('LINKEDIN_API_VERSION') || '202610';
    const headers = { Authorization: `Bearer ${access}`, 'LinkedIn-Version': version, 'X-Restli-Protocol-Version': '2.0.0' };
    const targets = [];

    // 1. Personal member profile (w_member_social)
    let meInfo = null;
    try {
      const r = await fetch('https://api.linkedin.com/v2/userinfo', { headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(12000) });
      if (r.ok) meInfo = await r.json();
    } catch { /* optional fallback below */ }
    if (meInfo && meInfo.sub) {
      const label = [meInfo.given_name, meInfo.family_name].filter(Boolean).join(' ') || conn.external_account_name || 'Personal Profile';
      targets.push({ id: `urn:li:person:${meInfo.sub}`, name: `${label} (Profile)`, kind: 'profile' });
    } else if (conn.external_account_id) {
      targets.push({ id: `urn:li:person:${conn.external_account_id}`, name: `${conn.external_account_name || 'Personal Profile'} (Profile)`, kind: 'profile' });
    }

    // 2. Administered Organization Pages (w_organization_social)
    try {
      const r = await fetch('https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED', {
        headers, signal: AbortSignal.timeout(12000),
      });
      if (r.ok) {
        const json = await r.json();
        for (const o of (json.elements || []).slice(0, 20)) {
          const oid = liDigits(o.organization || o.organizationTarget);
          if (!oid) continue;
          let orgName = `Organization ${oid}`;
          try {
            const or = await fetch(`https://api.linkedin.com/rest/organizations/${oid}`, { headers, signal: AbortSignal.timeout(8000) });
            if (or.ok) {
              const oj = await or.json();
              orgName = oj.localizedName || (oj.name && oj.name.localized && Object.values(oj.name.localized)[0]) || orgName;
            }
          } catch { /* keep ID fallback */ }
          targets.push({ id: `urn:li:organization:${oid}`, name: `${orgName} (Page)`, kind: 'organization' });
        }
      }
    } catch { /* skip org lookup if unavailable */ }

    if (!targets.some((t) => t.kind === 'organization') && conn.organization_id) {
      targets.push({ id: `urn:li:organization:${liDigits(conn.organization_id)}`, name: `Organization ${conn.organization_id} (Page)`, kind: 'organization' });
    }
    return targets;
  }

  async function bestEffortStorePost(companyId, userId, payload) {
    try {
      await db().from('additional_social_posts').insert({
        id: payload.id || crypto.randomUUID(),
        company_id: companyId,
        provider: payload.provider,
        account_id: null,
        kind: payload.kind || 'post',
        body: payload.body || '',
        link: payload.link || null,
        media: payload.media || [],
        status: payload.status || 'published',
        external_id: payload.external_id ? String(payload.external_id) : null,
        url: payload.url || null,
        scheduled_at: payload.scheduled_at || null,
        published_at: payload.status === 'published' ? new Date().toISOString() : null,
        error: payload.error || null,
        created_by: userId,
      });
    } catch (e) {
      if (!isMissingAdditionalTable(e)) console.warn('crm posts history save skipped:', e.message);
    }
  }

  // ------------------------------------------------------------------ GET /posts/channels
  app.get(`${base}/channels`, async (req, res) => {
    try {
      const me = await caller(req, READ_ROLES);
      const [fbConn, igConn, liConn] = await Promise.all([
        findConnection(me.companyId, 'facebook'),
        findConnection(me.companyId, 'instagram'),
        findConnection(me.companyId, 'linkedin'),
      ]);

      const metaConn = (fbConn && fbConn.status === 'connected') ? fbConn : (igConn && igConn.status === 'connected' ? igConn : fbConn || igConn);
      let metaPages = [];
      let metaLookupError = null;
      if (metaConn && metaConn.status === 'connected') {
        try {
          const raw = await findConnection(me.companyId, metaConn.provider, 'id, access_token');
          if (raw && raw.access_token) metaPages = await fetchMetaPages(decryptToken(raw.access_token));
        } catch (e) {
          metaLookupError = e.message;
        }
      }

      const metaScopes = Array.isArray(metaConn && metaConn.scopes) ? metaConn.scopes.map(String) : [];
      const fbConnected = Boolean(fbConn && fbConn.status === 'connected');
      const igAccounts = metaPages
        .filter((p) => p.instagram_business_account && p.instagram_business_account.id)
        .map((p) => ({
          id: p.instagram_business_account.id,
          name: p.instagram_business_account.username ? `@${p.instagram_business_account.username}` : `IG ${p.instagram_business_account.id}`,
          avatar_url: p.instagram_business_account.profile_picture_url || null,
          page_id: p.id,
          page_name: p.name,
        }));
      const igConnected = Boolean((igConn && igConn.status === 'connected') || igAccounts.length);

      let liTargets = [];
      let liLookupError = null;
      const liConnected = Boolean(liConn && liConn.status === 'connected');
      if (liConnected) {
        try {
          const raw = await findConnection(me.companyId, 'linkedin', 'id, external_account_id, external_account_name, organization_id, access_token, token_expires_at');
          if (raw && raw.access_token) {
            if (raw.token_expires_at && new Date(raw.token_expires_at).getTime() < Date.now()) {
              liLookupError = 'LinkedIn sign-in has expired. Reconnect LinkedIn in Integrations.';
            } else {
              liTargets = await fetchLinkedInTargets(raw, decryptToken(raw.access_token));
            }
          }
        } catch (e) {
          liLookupError = e.message;
        }
      }

      let addConns = [];
      let addAccounts = [];
      let recentRows = [];
      let historyReady = true;
      try {
        const [cRes, aRes, pRes] = await Promise.all([
          db().from('additional_social_connections').select('provider, status, external_account_id, external_account_name, instance_url, last_error').eq('company_id', me.companyId),
          db().from('additional_social_accounts').select('id, provider, kind, external_id, name, is_selected').eq('company_id', me.companyId),
          db().from('additional_social_posts').select('id, provider, kind, body, link, media, status, external_id, url, error, scheduled_at, published_at, created_at').eq('company_id', me.companyId).order('created_at', { ascending: false }).limit(25),
        ]);
        if (cRes.error) throw cRes.error;
        addConns = cRes.data || [];
        addAccounts = aRes.data || [];
        recentRows = pRes.data || [];
      } catch (e) {
        if (isMissingAdditionalTable(e)) historyReady = false;
        else throw e;
      }

      const addByKey = new Map(addConns.map((c) => [c.provider, c]));
      const channels = [
        {
          ...buildTargetCapabilities('facebook'),
          connected: fbConnected,
          status: fbConn ? fbConn.status : 'not_connected',
          account_name: fbConn ? fbConn.external_account_name : null,
          accounts: metaPages.map((p) => ({ id: p.id, name: p.name, avatar_url: p.picture && p.picture.data && p.picture.data.url || null })),
          scope_warning: fbConnected && metaScopes.length && !metaScopes.includes('pages_manage_posts')
            ? 'Reconnect Facebook in Integrations to grant Page publishing permission (pages_manage_posts).'
            : metaLookupError,
        },
        {
          ...buildTargetCapabilities('instagram'),
          connected: igConnected,
          status: igConnected ? 'connected' : (igConn ? igConn.status : 'not_connected'),
          account_name: (igAccounts[0] && igAccounts[0].name) || (igConn && igConn.external_account_name) || null,
          accounts: igAccounts,
          scope_warning: igConnected && metaScopes.length && !metaScopes.includes('instagram_content_publish')
            ? 'Reconnect Meta in Integrations to grant Instagram publishing permission (instagram_content_publish).'
            : metaLookupError,
        },
        {
          ...buildTargetCapabilities('linkedin'),
          connected: liConnected && !liLookupError,
          status: liLookupError ? 'auth_expired' : (liConn ? liConn.status : 'not_connected'),
          account_name: liConn ? liConn.external_account_name : null,
          accounts: liTargets,
          scope_warning: liLookupError,
        },
        ...ADDITIONAL_PUBLISH_KEYS.map((key) => {
          const cap = buildTargetCapabilities(key);
          const conn = addByKey.get(key);
          const fields = addReg.PROVIDERS[key];
          const accs = addAccounts.filter((a) => a.provider === key).map((a) => ({ id: a.id, name: a.name, kind: a.kind, is_selected: a.is_selected }));
          return {
            ...cap,
            connected: Boolean(conn && conn.status === 'connected'),
            status: conn ? conn.status : 'not_connected',
            account_name: (conn && (conn.external_account_name || conn.instance_url)) || null,
            accounts: accs,
            scope_warning: conn && conn.status !== 'connected' ? (conn.last_error || `${fields.name} needs attention on Integrations.`) : null,
          };
        }),
      ];

      const recentPosts = [];
      for (const r of recentRows) {
        const item = normalizePostMediaRow(r);
        if (!item.media_url && item.storage_path && item.storage_path.startsWith(`${me.companyId}/`)) {
          try {
            const { data } = await db().storage.from(item.storage_bucket).createSignedUrl(item.storage_path, 3600);
            if (data && data.signedUrl) item.media_url = data.signedUrl;
          } catch { /* skip missing object */ }
        }
        recentPosts.push(item);
      }

      res.json({
        channels,
        recent_posts: recentPosts,
        history_ready: historyReady,
      });
    } catch (e) {
      send(res, e);
    }
  });

  // ------------------------------------------------------------------ POST /posts/upload-url
  app.post(`${base}/upload-url`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const b = req.body || {};
      const kind = b.kind === 'video' ? 'video' : 'image';
      const rawName = String(b.filename || (kind === 'video' ? 'video.mp4' : 'image.jpg'));
      const extRaw = (rawName.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const extMap = kind === 'video' ? VIDEO_EXTS : IMAGE_EXTS;
      const ext = extMap[extRaw];
      if (!ext) {
        throw new CrmError(422, 'validation_error', kind === 'video'
          ? 'Videos must be MP4, MOV, WebM, or M4V.'
          : 'Images must be JPG, PNG, WebP, or GIF.');
      }
      const maxBytes = kind === 'video' ? 250 * 1024 * 1024 : 30 * 1024 * 1024;
      if (b.size_bytes != null && Number(b.size_bytes) > maxBytes) {
        throw new CrmError(422, 'validation_error', kind === 'video' ? 'Videos can be up to 250 MB.' : 'Images can be up to 30 MB.');
      }
      const path = `${me.companyId}/posts-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
      const { data, error } = await db().storage.from(MEDIA_BUCKET).createSignedUploadUrl(path);
      if (error || !data) throw new CrmError(500, 'upload_error', error ? error.message : 'Could not prepare media upload.');
      res.json({ bucket: MEDIA_BUCKET, path: data.path || path, token: data.token, signed_url: data.signedUrl });
    } catch (e) {
      send(res, e);
    }
  });

  // ------------------------------------------------------------------ GET /posts/media-sign
  app.get(`${base}/media-sign`, async (req, res) => {
    try {
      const me = await caller(req, READ_ROLES);
      const path = String((req.query && req.query.path) || '').trim();
      const bucket = (req.query && req.query.bucket) === 'retail-media' ? 'retail-media' : MEDIA_BUCKET;
      if (!path || !path.startsWith(`${me.companyId}/`) || path.includes('..')) {
        throw new CrmError(422, 'validation_error', 'Invalid media file path.');
      }
      const { data, error } = await db().storage.from(bucket).createSignedUrl(path, 3600);
      if (error || !data || !data.signedUrl) throw new CrmError(404, 'not_found', 'Uploaded media could not be signed.');
      res.json({ url: data.signedUrl });
    } catch (e) {
      send(res, e);
    }
  });

  // ------------------------------------------------------------------ Platform publish handlers
  async function uploadRuploadVideo(uploadUrl, accessToken, sourceUrl) {
    // 1) Ask Meta rupload to pull our signed HTTPS URL directly
    const pull = await fetch(uploadUrl, {
      method: 'POST',
      headers: { Authorization: `OAuth ${accessToken}`, file_url: sourceUrl },
      signal: AbortSignal.timeout(90000),
    });
    const pullJson = await pull.json().catch(() => ({}));
    if (pull.ok && pullJson.success !== false) return;

    // 2) Fallback: fetch bytes and stream directly to rupload
    const dl = await fetchPublic(sourceUrl, { signal: AbortSignal.timeout(60000) });
    if (!dl.ok) throw new CrmError(422, 'validation_error', 'The video file could not be read for upload.');
    const buf = Buffer.from(await dl.arrayBuffer());
    const bin = await fetch(uploadUrl, {
      method: 'POST',
      headers: { Authorization: `OAuth ${accessToken}`, offset: '0', file_size: String(buf.length) },
      body: buf,
      signal: AbortSignal.timeout(120000),
    });
    const binJson = await bin.json().catch(() => ({}));
    if (!bin.ok || binJson.success === false) {
      const errMsg = (binJson.debug_info && binJson.debug_info.message) || (pullJson.debug_info && pullJson.debug_info.message) || `Facebook video upload failed (${bin.status}).`;
      throw new CrmError(502, 'upstream_error', errMsg);
    }
  }

  async function publishFacebook(companyId, userId, target, input, mediaUrl, coverUrl) {
    const conn = await findConnection(companyId, 'facebook', 'id, status, access_token, page_id');
    if (!conn || conn.status !== 'connected' || !conn.access_token) {
      throw new CrmError(409, 'not_connected', 'Facebook is not connected. Connect Meta in Integrations first.');
    }
    const userToken = decryptToken(conn.access_token);
    const pageId = target.account_id || conn.page_id;
    if (!pageId) throw new CrmError(422, 'validation_error', 'Choose a Facebook Page first.');
    const pt = await pageToken(userToken, pageId);
    const v = P.META_VERSION();
    const schedSec = input.scheduled_at ? Math.floor(new Date(input.scheduled_at).getTime() / 1000) : null;
    const scheduleParams = schedSec ? { published: 'false', scheduled_publish_time: String(schedSec) } : {};
    const text = captionWithOptionalLink(input.caption, input.link);
    let externalId = null;
    let permalink = null;

    if (input.post_kind === 'reel') {
      const start = await P.httpPostForm(`${P.GRAPH}/${v}/${pageId}/video_reels`, { upload_phase: 'start', access_token: pt });
      if (!start.video_id || !start.upload_url) throw new CrmError(502, 'upstream_error', 'Facebook did not start the Reel upload.');
      await uploadRuploadVideo(start.upload_url, pt, mediaUrl);
      await P.httpPostForm(`${P.GRAPH}/${v}/${pageId}/video_reels`, {
        upload_phase: 'finish',
        video_id: start.video_id,
        video_state: schedSec ? 'SCHEDULED' : 'PUBLISHED',
        ...(schedSec ? { scheduled_publish_time: String(schedSec) } : {}),
        ...(text ? { description: text } : {}),
        access_token: pt,
      });
      externalId = start.video_id;
      permalink = `https://www.facebook.com/reel/${externalId}`;
    } else if (input.post_kind === 'story') {
      if (input.media.kind === 'video') {
        const start = await P.httpPostForm(`${P.GRAPH}/${v}/${pageId}/video_stories`, { upload_phase: 'start', access_token: pt });
        if (!start.video_id || !start.upload_url) throw new CrmError(502, 'upstream_error', 'Facebook did not start the video story upload.');
        await uploadRuploadVideo(start.upload_url, pt, mediaUrl);
        const fin = await P.httpPostForm(`${P.GRAPH}/${v}/${pageId}/video_stories`, { upload_phase: 'finish', video_id: start.video_id, access_token: pt });
        externalId = (fin && fin.post_id) || start.video_id;
      } else {
        const up = await P.httpPostForm(`${P.GRAPH}/${v}/${pageId}/photos`, { url: mediaUrl, published: 'false', access_token: pt });
        const fin = await P.httpPostForm(`${P.GRAPH}/${v}/${pageId}/photo_stories`, { photo_id: up.id, access_token: pt });
        externalId = (fin && fin.post_id) || up.id;
      }
      permalink = `https://www.facebook.com/${pageId}`;
    } else if (input.post_kind === 'video') {
      const vid = await P.httpPostForm(`${P.GRAPH}/${v}/${pageId}/videos`, {
        file_url: mediaUrl,
        ...(input.title ? { title: input.title } : {}),
        ...(text ? { description: text } : {}),
        ...(coverUrl ? { thumb: coverUrl } : {}),
        ...scheduleParams,
        access_token: pt,
      });
      externalId = vid.id;
      permalink = `https://www.facebook.com/${pageId}/videos/${externalId}`;
    } else if (input.post_kind === 'photo' || input.media.kind === 'image') {
      const ph = await P.httpPostForm(`${P.GRAPH}/${v}/${pageId}/photos`, {
        url: mediaUrl,
        ...(text ? { caption: text } : {}),
        ...scheduleParams,
        access_token: pt,
      });
      externalId = ph.post_id || ph.id;
      permalink = `https://www.facebook.com/${externalId}`;
    } else {
      const feed = await P.httpPostForm(`${P.GRAPH}/${v}/${pageId}/feed`, {
        ...(input.caption ? { message: input.caption } : {}),
        ...(input.link ? { link: input.link } : {}),
        ...scheduleParams,
        access_token: pt,
      });
      externalId = feed.id;
      permalink = `https://www.facebook.com/${externalId}`;
    }

    if (externalId && !schedSec && input.post_kind !== 'story') {
      try {
        const info = await P.httpGet(`${P.GRAPH}/${v}/${externalId}`, { fields: 'permalink_url', access_token: pt });
        if (info && info.permalink_url) permalink = info.permalink_url;
      } catch { /* keep fallback URL */ }
    }

    const status = schedSec ? 'scheduled' : 'published';
    await bestEffortStorePost(companyId, userId, {
      provider: 'facebook',
      kind: input.post_kind,
      body: input.caption,
      link: input.link,
      media: input.media.kind ? [{
        type: input.media.kind,
        url: input.media.external_url || mediaUrl,
        ...(input.media.storage_path ? { storage_path: input.media.storage_path, storage_bucket: input.media.storage_bucket } : {}),
      }] : [],
      status,
      external_id: externalId,
      url: permalink,
      scheduled_at: input.scheduled_at,
    });
    await logEvent(companyId, 'facebook', status === 'scheduled' ? 'post_scheduled' : 'post_published',
      `${status === 'scheduled' ? 'Scheduled' : 'Published'} Facebook Page ${input.post_kind}${permalink ? `: ${permalink}` : ''}`,
      { connectionId: conn.id, createdBy: userId });
    return { ok: true, provider: 'facebook', target_id: pageId, external_id: externalId, url: permalink, status };
  }

  async function publishInstagram(companyId, userId, target, input, mediaUrl, coverUrl) {
    const conn = (await findConnection(companyId, 'instagram', 'id, status, access_token, page_id'))
      || (await findConnection(companyId, 'facebook', 'id, status, access_token, page_id'));
    if (!conn || conn.status !== 'connected' || !conn.access_token) {
      throw new CrmError(409, 'not_connected', 'Instagram is not connected. Connect Meta with an Instagram Business account in Integrations.');
    }
    const userToken = decryptToken(conn.access_token);
    const v = P.META_VERSION();
    let igId = target.account_id;
    if (!igId) {
      const pages = await fetchMetaPages(userToken);
      const found = pages.find((p) => p.instagram_business_account && p.instagram_business_account.id);
      igId = found ? found.instagram_business_account.id : null;
    }
    if (!igId) {
      throw new CrmError(422, 'validation_error', 'No Instagram Business/Creator account linked to your Facebook Page was found.');
    }

    const isVideo = input.media.kind === 'video';
    const caption = input.caption || '';
    const containerParams = { access_token: userToken };
    if (input.post_kind === 'story') {
      containerParams.media_type = 'STORIES';
      containerParams[isVideo ? 'video_url' : 'image_url'] = mediaUrl;
    } else if (isVideo || input.post_kind === 'reel' || input.post_kind === 'video') {
      containerParams.media_type = 'REELS';
      containerParams.video_url = mediaUrl;
      containerParams.share_to_feed = 'true';
      if (caption) containerParams.caption = caption;
      if (coverUrl) containerParams.cover_url = coverUrl;
    } else {
      containerParams.image_url = mediaUrl;
      if (caption) containerParams.caption = caption;
    }

    const container = await P.httpPostForm(`${P.GRAPH}/${v}/${igId}/media`, containerParams);
    if (!container || !container.id) throw new CrmError(502, 'upstream_error', 'Instagram did not accept the media container.');

    const maxPolls = isVideo ? 25 : 10;
    for (let i = 0; i < maxPolls; i++) {
      const status = await P.httpGet(`${P.GRAPH}/${v}/${container.id}`, { fields: 'status_code,status', access_token: userToken });
      if (status.status_code === 'FINISHED') break;
      if (status.status_code === 'ERROR' || status.status_code === 'EXPIRED') {
        throw new CrmError(422, 'upstream_error', `Instagram could not process the ${isVideo ? 'video' : 'image'}: ${status.status || status.status_code}`);
      }
      await new Promise((r) => setTimeout(r, isVideo ? 2500 : 1200));
    }

    const published = await P.httpPostForm(`${P.GRAPH}/${v}/${igId}/media_publish`, { creation_id: container.id, access_token: userToken });
    const mediaId = published && published.id;
    let permalink = null;
    if (mediaId) {
      try {
        const info = await P.httpGet(`${P.GRAPH}/${v}/${mediaId}`, { fields: 'permalink', access_token: userToken });
        permalink = info && info.permalink ? info.permalink : null;
      } catch { /* permalink optional */ }
    }

    await bestEffortStorePost(companyId, userId, {
      provider: 'instagram',
      kind: input.post_kind,
      body: caption,
      link: null,
      media: [{
        type: input.media.kind,
        url: input.media.external_url || mediaUrl,
        ...(input.media.storage_path ? { storage_path: input.media.storage_path, storage_bucket: input.media.storage_bucket } : {}),
      }],
      status: 'published',
      external_id: mediaId || container.id,
      url: permalink,
    });
    await logEvent(companyId, 'instagram', 'post_published', `Published Instagram ${input.post_kind}${permalink ? `: ${permalink}` : ''}`, {
      connectionId: conn.id, createdBy: userId,
    });
    return { ok: true, provider: 'instagram', target_id: igId, external_id: mediaId || container.id, url: permalink, status: 'published' };
  }

  async function publishLinkedIn(companyId, userId, target, input, mediaUrl) {
    const conn = await findConnection(companyId, 'linkedin', 'id, status, access_token, token_expires_at, external_account_id, organization_id');
    if (!conn || conn.status !== 'connected' || !conn.access_token) {
      throw new CrmError(409, 'not_connected', 'LinkedIn is not connected. Connect LinkedIn in Integrations first.');
    }
    if (conn.token_expires_at && new Date(conn.token_expires_at).getTime() < Date.now()) {
      throw new CrmError(401, 'token_expired', 'LinkedIn sign-in has expired. Reconnect LinkedIn in Integrations.');
    }
    const access = decryptToken(conn.access_token);
    const version = P.env('LINKEDIN_API_VERSION') || '202610';
    const liCall = async (method, path, body) => {
      const r = await fetch(`https://api.linkedin.com/rest/${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${access}`,
          'LinkedIn-Version': version,
          'X-Restli-Protocol-Version': '2.0.0',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(45000),
      });
      const text = await r.text();
      let json = {};
      try { json = text ? JSON.parse(text) : {}; } catch { json = {}; }
      if (!r.ok) {
        if (r.status === 401) throw new CrmError(401, 'token_expired', 'LinkedIn refused the sign-in. Reconnect LinkedIn.');
        if (r.status === 403) throw new CrmError(403, 'permission_required', `LinkedIn refused posting: ${joinLiErr(json, r.status)} (ensure w_member_social or w_organization_social is granted).`);
        throw new CrmError(502, 'upstream_error', joinLiErr(json, r.status));
      }
      return { json, id: r.headers.get('x-restli-id') || r.headers.get('x-linkedin-id') || null };
    };

    let authorUrn = target.account_id;
    if (!authorUrn) {
      const available = await fetchLinkedInTargets(conn, access);
      authorUrn = available[0] ? available[0].id : (conn.organization_id ? `urn:li:organization:${liDigits(conn.organization_id)}` : `urn:li:person:${conn.external_account_id}`);
    }
    if (!authorUrn || authorUrn.endsWith(':null')) {
      throw new CrmError(422, 'validation_error', 'Choose a LinkedIn Page or profile target first.');
    }

    let content = null;
    if (input.media.kind === 'image' && mediaUrl) {
      const init = await liCall('POST', 'images?action=initializeUpload', { initializeUploadRequest: { owner: authorUrn } });
      const v = init.json.value || {};
      if (!v.uploadUrl || !v.image) throw new CrmError(502, 'upstream_error', 'LinkedIn did not return an image upload URL.');
      const dl = await fetchPublic(mediaUrl, { signal: AbortSignal.timeout(30000) });
      if (!dl.ok) throw new CrmError(422, 'validation_error', 'The image file could not be read for LinkedIn upload.');
      const put = await fetch(v.uploadUrl, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${access}` },
        body: Buffer.from(await dl.arrayBuffer()),
        signal: AbortSignal.timeout(60000),
      });
      if (!put.ok) throw new CrmError(502, 'upstream_error', `LinkedIn image upload failed (${put.status}).`);
      content = { media: { ...(input.title ? { title: input.title } : {}), id: v.image } };
    } else if (input.media.kind === 'video' && mediaUrl) {
      const dl = await fetchPublic(mediaUrl, { signal: AbortSignal.timeout(60000) });
      if (!dl.ok) throw new CrmError(422, 'validation_error', 'The video file could not be read for LinkedIn upload.');
      const buf = Buffer.from(await dl.arrayBuffer());
      const init = await liCall('POST', 'videos?action=initializeUpload', {
        initializeUploadRequest: { owner: authorUrn, fileSizeBytes: buf.length, uploadCaptions: false, uploadThumbnail: false },
      });
      const v = init.json.value || {};
      const parts = Array.isArray(v.uploadInstructions) ? v.uploadInstructions : [];
      if (!v.video || !parts.length) throw new CrmError(502, 'upstream_error', 'LinkedIn did not return video upload parts.');
      const uploadedPartIds = [];
      for (const part of parts) {
        const slice = buf.subarray(part.firstByte, part.lastByte + 1);
        const put = await fetch(part.uploadUrl, {
          method: 'PUT',
          headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/octet-stream' },
          body: slice,
          signal: AbortSignal.timeout(90000),
        });
        if (!put.ok) throw new CrmError(502, 'upstream_error', `LinkedIn video chunk upload failed (${put.status}).`);
        const etag = put.headers.get('etag') || put.headers.get('ETag') || '';
        uploadedPartIds.push(etag.replace(/^"+|"+$/g, ''));
      }
      await liCall('POST', 'videos?action=finalizeUpload', {
        finalizeUploadRequest: { video: v.video, uploadToken: v.uploadToken || '', uploadedPartIds },
      });
      content = { media: { title: (input.title || 'Video').slice(0, 400), id: v.video } };
    } else if (input.link) {
      content = { article: { source: input.link, title: input.title || input.link } };
    }

    const commentary = input.media.kind && input.link
      ? captionWithOptionalLink(input.caption, input.link)
      : (input.caption || input.title || '');
    const postPayload = {
      author: authorUrn,
      commentary,
      visibility: 'PUBLIC',
      distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
      ...(content ? { content } : {}),
    };
    const created = await liCall('POST', 'posts', postPayload);
    const externalId = created.id || '';
    const postUrl = externalId ? `https://www.linkedin.com/feed/update/${encodeURIComponent(externalId)}/` : null;

    await bestEffortStorePost(companyId, userId, {
      provider: 'linkedin',
      kind: input.post_kind,
      body: input.caption,
      link: input.link,
      media: input.media.kind ? [{
        type: input.media.kind,
        url: input.media.external_url || mediaUrl,
        ...(input.media.storage_path ? { storage_path: input.media.storage_path, storage_bucket: input.media.storage_bucket } : {}),
      }] : [],
      status: 'published',
      external_id: externalId,
      url: postUrl,
    });
    await logEvent(companyId, 'linkedin', 'post_published', `Published LinkedIn ${input.post_kind}${postUrl ? `: ${postUrl}` : ''}`, {
      connectionId: conn.id, createdBy: userId,
    });
    return { ok: true, provider: 'linkedin', target_id: authorUrn, external_id: externalId, url: postUrl, status: 'published' };
  }

  // ------------------------------------------------------------------ POST /posts/publish
  app.post(`${base}/publish`, async (req, res) => {
    try {
      const me = await caller(req, MANAGE_ROLES);
      const checked = validatePostInput(req.body);
      if (checked.error) {
        throw new CrmError(422, checked.code || 'validation_error', checked.error);
      }
      const input = checked.value;
      const { url: mediaUrl, coverUrl } = await resolveMediaUrl(me.companyId, input.media);

      const settled = await Promise.allSettled(input.targets.map(async (target) => {
        if (target.provider === 'facebook') return publishFacebook(me.companyId, me.userId, target, input, mediaUrl, coverUrl);
        if (target.provider === 'instagram') return publishInstagram(me.companyId, me.userId, target, input, mediaUrl, coverUrl);
        if (target.provider === 'linkedin') return publishLinkedIn(me.companyId, me.userId, target, input, mediaUrl);
        if (!additionalPublish) throw new CrmError(500, 'internal_error', 'Additional channels publisher is unavailable.');

        const out = await additionalPublish(me.companyId, me.userId, target.provider, {
          confirm: true,
          post_kind: input.post_kind,
          text: input.caption,
          title: input.title,
          link: input.link,
          image_url: input.media.kind === 'image' ? mediaUrl : null,
          video_url: input.media.kind === 'video' ? mediaUrl : null,
          account_id: target.account_id,
          scheduled_at: input.scheduled_at,
          track_link: input.track_link,
          utm_campaign: input.utm_campaign,
        });
        return {
          ok: true,
          provider: target.provider,
          target_id: target.account_id || target.provider,
          external_id: out.external_id,
          url: out.url || null,
          status: out.status || 'published',
        };
      }));

      const results = settled.map((r, i) => {
        const target = input.targets[i];
        if (r.status === 'fulfilled') return r.value;
        const err = r.reason;
        return {
          ok: false,
          provider: target.provider,
          target_id: target.account_id || target.provider,
          status: 'failed',
          error: (err && err.message) || 'Publishing failed.',
        };
      });

      const succeeded = results.filter((r) => r.ok).length;
      const failed = results.length - succeeded;
      res.status(succeeded === 0 ? 422 : 200).json({
        ok: failed === 0,
        partial: succeeded > 0 && failed > 0,
        succeeded,
        failed,
        results,
      });
    } catch (e) {
      send(res, e);
    }
  });
}

mountSocialPublisher.validatePostInput = validatePostInput;
mountSocialPublisher.buildTargetCapabilities = buildTargetCapabilities;
mountSocialPublisher.isTargetCompatible = isTargetCompatible;
mountSocialPublisher.normalizePostMediaRow = normalizePostMediaRow;
module.exports = mountSocialPublisher;

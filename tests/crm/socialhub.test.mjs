// Leads CRM / SocialHub tests: webhook signature checks, platform lead mapping, duplicate keys and role permissions.
// Run: npm run test:crm   (Node's own test runner; permissions.ts is loaded with Node's TypeScript type stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const P = require('../../server/crm/providers.cjs');
const metaAds = require('../../server/crm/metaAds.cjs');
const { can, PERMISSIONS, mayTouchLead } = await import('../../src/crm/lib/permissions.ts');

const hmac = (secret, body) => crypto.createHmac('sha256', secret).update(body).digest('hex');

// ------------------------------------------------------------------ webhook verification
test('Meta webhook: a correct X-Hub-Signature-256 is accepted', () => {
  const body = Buffer.from('{"object":"page","entry":[]}');
  assert.equal(P.verifyMetaSignature(body, `sha256=${hmac('app-secret', body)}`, 'app-secret'), true);
});

test('Meta webhook: wrong secret, changed body, missing prefix or no header are rejected', () => {
  const body = Buffer.from('{"object":"page"}');
  const good = hmac('app-secret', body);
  assert.equal(P.verifyMetaSignature(body, `sha256=${hmac('other', body)}`, 'app-secret'), false);
  assert.equal(P.verifyMetaSignature(Buffer.from('{"object":"PAGE"}'), `sha256=${good}`, 'app-secret'), false);
  assert.equal(P.verifyMetaSignature(body, good, 'app-secret'), false);
  assert.equal(P.verifyMetaSignature(body, undefined, 'app-secret'), false);
  assert.equal(P.verifyMetaSignature(body, `sha256=${good}`, ''), false);
});

test('Website form webhook: X-Argus-Signature is checked against the company secret', () => {
  const body = Buffer.from('{"email":"a@b.co"}');
  assert.equal(P.verifyFormSignature('s3cret', body, `sha256=${hmac('s3cret', body)}`), true);
  assert.equal(P.verifyFormSignature('s3cret', body, `sha256=${hmac('nope', body)}`), false);
  assert.equal(P.verifyFormSignature('', body, `sha256=${hmac('', body)}`), false);
});

// ------------------------------------------------------------------ lead mapping and duplicate keys
test('Meta lead: answers map to lead columns, other answers are kept in the notes', () => {
  const m = P.metaToLead(P.metaFields([
    { name: 'full_name', values: ['Asha Kumar'] }, { name: 'email', values: ['asha@x.in'] },
    { name: 'phone_number', values: ['+91 98400 12345'] }, { name: 'city', values: ['Chennai'] },
  ]));
  assert.equal(m.full_name, 'Asha Kumar');
  assert.equal(m.email, 'asha@x.in');
  assert.equal(m.phone, '+91 98400 12345');
  assert.deepEqual(m.extra, { city: 'Chennai' });
  m.external_id = '1234567890';
  const row = P.leadRow('company-1', 'facebook', m);
  assert.equal(row.source, 'facebook');
  assert.equal(row.status, 'new');
  assert.equal(row.external_id, '1234567890', 'the platform lead id is the duplicate key (with company and source)');
  assert.match(row.notes, /city=Chennai/);
});

test('Lead row: a lead without a name uses the e-mail, values are trimmed to the column limits', () => {
  const row = P.leadRow('c', 'linkedin', { email: 'x@y.com', job_title: 'a'.repeat(500), external_id: 'e'.repeat(400) });
  assert.equal(row.full_name, 'x@y.com');
  assert.equal(row.job_title.length, 200);
  assert.equal(row.external_id.length, 255);
});

test('LinkedIn: only lead events become leads', () => {
  assert.equal(P.linkedinToLead({ eventType: 'SOMETHING_ELSE' }), null);
  const m = P.linkedinToLead({ eventType: 'LEAD_GEN_NEW_LEAD', formResponse: { fields: [{ name: 'email', value: 'p@q.com' }, { name: 'first-name', value: 'Ravi' }, { name: 'last-name', value: 'S' }] } });
  assert.equal(m.email, 'p@q.com');
  assert.equal(m.full_name, 'Ravi S');
});

test('Website form: a posted status / owner / external id is ignored (cannot place a lead where it did not earn)', () => {
  const m = P.formToLead({ name: 'Meena', email: 'm@n.com', status: 'converted', assigned_to: 'someone', external_id: 'x', priority: 'urgent' });
  assert.equal(m.full_name, 'Meena');
  assert.equal(m.status, undefined);
  assert.equal(m.assigned_to, undefined);
  assert.equal(m.external_id, undefined);
  assert.equal(m.priority, undefined);
  assert.equal(P.formToLead({ message: 'no name or mail' }), null);
});

// ------------------------------------------------------------------ permissions
test('Sales Executive (salesperson): works leads, cannot manage campaigns, automations, integrations or read the audit log', () => {
  assert.equal(can('salesperson', PERMISSIONS.LEAD_CREATE), true);
  assert.equal(can('salesperson', PERMISSIONS.INBOX_REPLY), true);
  assert.equal(can('salesperson', PERMISSIONS.CAMPAIGN_READ), true);
  assert.equal(can('salesperson', PERMISSIONS.CAMPAIGN_MANAGE), false);
  assert.equal(can('salesperson', PERMISSIONS.CAMPAIGN_PUBLISH), false);
  assert.equal(can('salesperson', PERMISSIONS.AUTOMATION_MANAGE), false);
  assert.equal(can('salesperson', PERMISSIONS.INTEGRATION_MANAGE), false);
  assert.equal(can('salesperson', PERMISSIONS.AUDIT_READ), false);
});

test('Sales Manager: works every lead and runs automations; sees campaigns and connections but cannot change them', () => {
  assert.equal(can('manager', PERMISSIONS.LEAD_UPDATE_ANY), true);
  assert.equal(can('manager', PERMISSIONS.FOLLOW_UP_UPDATE_ANY), true);
  assert.equal(can('manager', PERMISSIONS.AUTOMATION_MANAGE), true);
  assert.equal(can('manager', PERMISSIONS.INBOX_REPLY), true);
  assert.equal(can('manager', PERMISSIONS.CAMPAIGN_READ), true);
  assert.equal(can('manager', PERMISSIONS.INTEGRATION_READ), true);
  assert.equal(can('manager', PERMISSIONS.CAMPAIGN_MANAGE), false);
  assert.equal(can('manager', PERMISSIONS.INTEGRATION_MANAGE), false);
  assert.equal(can('manager', PERMISSIONS.CAMPAIGN_PUBLISH), false);
  assert.equal(can('manager', PERMISSIONS.AUDIT_READ), false);
});

test('Marketing Manager: drafts campaigns, connects platforms and runs automations, reads leads without editing them', () => {
  assert.equal(can('marketing', PERMISSIONS.CAMPAIGN_MANAGE), true);
  assert.equal(can('marketing', PERMISSIONS.INTEGRATION_MANAGE), true);
  assert.equal(can('marketing', PERMISSIONS.AUTOMATION_MANAGE), true);
  assert.equal(can('marketing', PERMISSIONS.INBOX_REPLY), true);
  assert.equal(can('marketing', PERMISSIONS.LEAD_READ), true);
  assert.equal(can('marketing', PERMISSIONS.LEAD_CREATE), false);
  assert.equal(can('marketing', PERMISSIONS.LEAD_UPDATE_ANY), false);
  assert.equal(can('marketing', PERMISSIONS.TEAM_MANAGE), false);
  assert.equal(can('marketing', PERMISSIONS.CAMPAIGN_PUBLISH), false);
  assert.equal(mayTouchLead('marketing', { assigned_to: 'u1', created_by: 'u1' }, 'u1'), false);
});

test('Organization Admin and Owner: everything in SocialHub; viewer: read only', () => {
  for (const role of ['admin', 'owner']) {
    assert.equal(can(role, PERMISSIONS.CAMPAIGN_PUBLISH), true, role);
    assert.equal(can(role, PERMISSIONS.AUDIT_READ), true, role);
  }
  assert.equal(can('viewer', PERMISSIONS.LEAD_READ), true);
  assert.equal(can('viewer', PERMISSIONS.LEAD_CREATE), false);
  assert.equal(can('viewer', PERMISSIONS.INBOX_REPLY), false);
  assert.equal(can(null, PERMISSIONS.LEAD_READ), false);
});

test('A salesperson may only change leads assigned to them or created by them', () => {
  const lead = { assigned_to: 'u2', created_by: 'u3' };
  assert.equal(mayTouchLead('salesperson', lead, 'u1'), false);
  assert.equal(mayTouchLead('salesperson', lead, 'u2'), true);
  assert.equal(mayTouchLead('salesperson', lead, 'u3'), true);
  assert.equal(mayTouchLead('manager', lead, 'u1'), true);
});

// ------------------------------------------------------------------ Google Ads lead form webhook
test('Google Ads lead: columns map to the lead, other answers go to the notes, the lead id is the duplicate key', () => {
  const m = P.googleToLead({
    lead_id: 'TeSter-123', form_id: 9, campaign_id: 77, google_key: 'k', is_test: false,
    user_column_data: [
      { column_id: 'FULL_NAME', string_value: 'Priya N' }, { column_id: 'EMAIL', string_value: 'priya@x.in' },
      { column_id: 'PHONE_NUMBER', string_value: '+919840000000' }, { column_id: 'CITY', string_value: 'Coimbatore' },
      { column_id: 'COMPANY_NAME', string_value: 'Kovai Tools' },
    ],
  });
  assert.equal(m.full_name, 'Priya N');
  assert.equal(m.email, 'priya@x.in');
  assert.equal(m.phone, '+919840000000');
  assert.equal(m.organization, 'Kovai Tools');
  assert.deepEqual(m.extra, { city: 'Coimbatore' });
  const row = P.leadRow('c', 'google_ads', m);
  assert.equal(row.source, 'google_ads');
  assert.equal(row.external_id, 'TeSter-123');
});

test('Google Ads lead: first + last name are joined; a payload without a lead id or any contact is ignored', () => {
  const m = P.googleToLead({ lead_id: 'x', user_column_data: [{ column_id: 'FIRST_NAME', string_value: 'Arun' }, { column_id: 'LAST_NAME', string_value: 'K' }, { column_id: 'WORK_EMAIL', string_value: 'a@k.co' }] });
  assert.equal(m.full_name, 'Arun K');
  assert.equal(m.email, 'a@k.co');
  assert.deepEqual(m.extra, {});
  assert.equal(P.googleToLead({ user_column_data: [{ column_id: 'EMAIL', string_value: 'a@b.c' }] }), null);
  assert.equal(P.googleToLead({ lead_id: 'y', user_column_data: [{ column_id: 'CITY', string_value: 'Madurai' }] }), null);
});

test('Google Ads OAuth asks for offline access (refresh token) with the adwords scope', () => {
  const p = P.getProvider('google_ads');
  const url = new URL(p.authorizeUrl({ redirect: 'https://x/cb', state: 's' }));
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('prompt'), 'consent');
  assert.match(url.searchParams.get('scope'), /auth\/adwords/);
  assert.deepEqual(P.missingScopes(p, ['https://www.googleapis.com/auth/adwords']), []);
});

test('LinkedIn: advertising scopes are asked for only after the Advertising API is switched on (LinkedIn refuses the sign-in otherwise)', () => {
  const li = P.getProvider('linkedin');
  const scopeOf = () => new URL(li.authorizeUrl({ redirect: 'https://x/cb', state: 's' })).searchParams.get('scope');
  delete process.env.LINKEDIN_ADS_API;
  assert.doesNotMatch(scopeOf(), /r_ads/);
  process.env.LINKEDIN_ADS_API = 'yes';
  try { assert.match(scopeOf(), /r_ads_reporting/); assert.match(scopeOf(), /rw_ads/); }
  finally { delete process.env.LINKEDIN_ADS_API; }
});

// ------------------------------------------------------------------ duplicate prevention
/**
 * A tiny stand-in for the database: crm_leads with the same unique index as the real one
 * (company_id, source, external_id) where external_id is not blank and deleted_at is null.
 * `blindReads` makes the pre-check miss existing rows, like two webhook deliveries arriving at the same moment.
 */
function fakeDb({ blindReads = false } = {}) {
  const rows = [];
  const key = (r) => (r.external_id && String(r.external_id).trim() && !r.deleted_at ? `${r.company_id}|${r.source}|${r.external_id}` : null);
  return {
    rows,
    from() {
      const filters = [];
      const q = {
        select() { return q; },
        eq(col, val) { filters.push((r) => r[col] === val); return q; },
        is(col, val) { filters.push((r) => (r[col] ?? null) === val); return q; },
        async limit() { return { data: blindReads ? [] : rows.filter((r) => filters.every((f) => f(r))), error: null }; },
        insert(row) {
          return {
            async select() {
              const k = key(row);
              if (k && rows.some((r) => key(r) === k)) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "crm_leads_company_source_external_id_key"' } };
              const saved = { id: `lead-${rows.length + 1}`, ...row };
              rows.push(saved);
              return { data: [saved], error: null };
            },
          };
        },
      };
      return q;
    },
  };
}
const metaLead = (id, extra = {}) => P.leadRow('company-1', 'facebook', { full_name: 'Asha', email: 'asha@x.in', external_id: id, ...extra });

test('Duplicates: the same platform lead delivered twice is stored once', async () => {
  const db = fakeDb();
  assert.equal((await P.insertLeadOnce(db, metaLead('111'))).outcome, 'created');
  assert.equal((await P.insertLeadOnce(db, metaLead('111'))).outcome, 'duplicate');
  assert.equal(db.rows.length, 1);
});

test('Duplicates: two deliveries at the same moment still give one lead (the unique index decides)', async () => {
  const db = fakeDb({ blindReads: true });
  const [a, b] = await Promise.all([P.insertLeadOnce(db, metaLead('222')), P.insertLeadOnce(db, metaLead('222'))]);
  assert.deepEqual([a.outcome, b.outcome].sort(), ['created', 'duplicate']);
  assert.equal(db.rows.length, 1);
});

test('Duplicates: the key is company + source + platform id, so other companies, other sources and other ids are separate leads', async () => {
  const db = fakeDb();
  assert.equal((await P.insertLeadOnce(db, metaLead('333'))).outcome, 'created');
  assert.equal((await P.insertLeadOnce(db, P.leadRow('company-2', 'facebook', { full_name: 'Asha', external_id: '333' }))).outcome, 'created');
  assert.equal((await P.insertLeadOnce(db, P.leadRow('company-1', 'instagram', { full_name: 'Asha', external_id: '333' }))).outcome, 'created');
  assert.equal((await P.insertLeadOnce(db, metaLead('334'))).outcome, 'created');
  assert.equal(db.rows.length, 4);
});

test('Duplicates: leads without a platform id (typed in, imported) are never merged by this rule', async () => {
  const db = fakeDb();
  const typed = () => P.leadRow('company-1', 'manual', { full_name: 'Walk-in', phone: '9840000000' });
  assert.equal((await P.insertLeadOnce(db, typed())).outcome, 'created');
  assert.equal((await P.insertLeadOnce(db, typed())).outcome, 'created');
  assert.equal(db.rows.length, 2, 'same-person matching for these is the duplicate_lead automation, not a silent skip');
});

test('Duplicates: a lead that was deleted can arrive again; any other database error is reported, not hidden', async () => {
  const db = fakeDb();
  await P.insertLeadOnce(db, metaLead('444'));
  db.rows[0].deleted_at = '2026-12-01T00:00:00Z';
  assert.equal((await P.insertLeadOnce(db, metaLead('444'))).outcome, 'created');
  const broken = { from: () => ({ select() { return this; }, eq() { return this; }, is() { return this; }, limit: async () => ({ data: [], error: null }),
    insert: () => ({ select: async () => ({ data: null, error: { code: '23514', message: 'new row violates check constraint "crm_leads_source_check"' } }) }) }) };
  const r = await P.insertLeadOnce(broken, metaLead('555'));
  assert.equal(r.outcome, 'failed');
  assert.match(r.error, /check constraint/);
});

// ------------------------------------------------------------------ Meta placements targeting
test('Meta placements: automatic mode omits manual platform and position fields', () => {
  assert.deepEqual(
    metaAds.buildPlacementTargeting({ placements: 'automatic', publisher_platforms: ['facebook'], facebook_positions: ['feed'] }),
    {},
  );
});

test('Meta placements: manual mode forwards all 5 platforms, single device, and valid per-platform positions while dropping deselected or unknown slots', () => {
  const res = metaAds.buildPlacementTargeting({
    placements: 'manual',
    device_platforms: ['mobile'],
    publisher_platforms: ['facebook', 'instagram', 'messenger', 'threads', 'audience_network', 'unknown_platform'],
    facebook_positions: ['feed', 'facebook_reels', 'bogus_slot'],
    instagram_positions: ['stream', 'reels', 'explore_home'],
    messenger_positions: ['messenger_home', 'story'],
    threads_positions: ['threads_stream'],
    audience_network_positions: ['classic', 'rewarded_video'],
  });
  assert.deepEqual(res, {
    publisher_platforms: ['facebook', 'instagram', 'messenger', 'threads', 'audience_network'],
    device_platforms: ['mobile'],
    facebook_positions: ['feed', 'facebook_reels'],
    instagram_positions: ['stream', 'reels', 'explore_home'],
    messenger_positions: ['messenger_home', 'story'],
    threads_positions: ['threads_stream'],
    audience_network_positions: ['classic', 'rewarded_video'],
  });

  // Deselected platform positions are dropped even if present in payload
  const partial = metaAds.buildPlacementTargeting({
    placements: 'manual',
    device_platforms: ['mobile', 'desktop'],
    publisher_platforms: ['instagram'],
    facebook_positions: ['feed'],
    instagram_positions: [],
  });
  assert.deepEqual(partial, { publisher_platforms: ['instagram'] });
});

// ------------------------------------------------------------------ Meta ad scheduling
test('Meta schedule: validates start/end order, 24h daily budget rule, and lifetime end requirement', () => {
  const noEnd = metaAds.buildAdSetSchedule({ start_time: '2026-12-10T09:00:00Z' }, 'lifetime_budget');
  assert.match(noEnd.error, /end date/i);

  const reversed = metaAds.buildAdSetSchedule(
    { start_time: '2026-12-12T10:00:00Z', end_time: '2026-12-10T10:00:00Z' },
    'daily_budget',
  );
  assert.match(reversed.error, /after the start/i);

  const shortDaily = metaAds.buildAdSetSchedule(
    { start_time: '2026-12-10T09:00:00Z', end_time: '2026-12-10T18:00:00Z' },
    'daily_budget',
  );
  assert.match(shortDaily.error, /24 hours/i);

  const okDaily = metaAds.buildAdSetSchedule(
    { start_time: '2026-12-10T09:00:00Z', end_time: '2026-12-15T09:00:00Z' },
    'daily_budget',
  );
  assert.equal(okDaily.error, null);
  assert.deepEqual(okDaily.params, {
    start_time: '2026-12-10T09:00:00.000Z',
    end_time: '2026-12-15T09:00:00.000Z',
  });
});

test('Meta schedule: lifetime dayparting emits pacing_type and sanitized adset_schedule while blocking daily budgets', () => {
  const dailyDaypart = metaAds.buildAdSetSchedule({
    start_time: '2026-12-10T09:00:00Z',
    end_time: '2026-12-20T09:00:00Z',
    adset_schedule: [{ days: [1, 2, 3], start_minute: 540, end_minute: 1080 }],
  }, 'daily_budget');
  assert.match(dailyDaypart.error, /lifetime budget/i);

  const ok = metaAds.buildAdSetSchedule({
    start_time: '2026-12-10T09:00:00Z',
    end_time: '2026-12-24T23:00:00Z',
    adset_schedule: [
      { days: [5, 1, 3, 1], start_minute: 540, end_minute: 1080, timezone_type: 'advertiser' },
      { days: [6], start_minute: 600, end_minute: 840 },
    ],
  }, 'lifetime_budget');
  assert.equal(ok.error, null);
  assert.deepEqual(ok.params, {
    start_time: '2026-12-10T09:00:00.000Z',
    end_time: '2026-12-24T23:00:00.000Z',
    pacing_type: ['day_parting'],
    adset_schedule: [
      { start_minute: 540, end_minute: 1080, days: [1, 3, 5], timezone_type: 'ADVERTISER' },
      { start_minute: 600, end_minute: 840, days: [6], timezone_type: 'USER' },
    ],
  });
});

// ------------------------------------------------------------------ Meta media library & preview helpers
test('Meta media library: classifies extensions, validates safe HTTPS URLs, and normalizes Instagram & Facebook Page media', () => {
  assert.equal(metaAds.classifyMediaExt('banner.JPG?v=1'), 'image');
  assert.equal(metaAds.classifyMediaExt('reel.mp4'), 'video');
  assert.equal(metaAds.classifyMediaExt('notes.pdf'), null);

  assert.equal(metaAds.validateRemoteMediaUrl('http://scontent.fbcdn.net/a.jpg'), null);
  assert.equal(metaAds.validateRemoteMediaUrl('https://127.0.0.1/x.jpg'), null);
  assert.equal(metaAds.validateRemoteMediaUrl('https://localhost/x.mp4'), null);
  assert.equal(metaAds.validateRemoteMediaUrl('https://scontent.cdninstagram.com/v/video.mp4'), 'https://scontent.cdninstagram.com/v/video.mp4');

  const ig = metaAds.normalizeInstagramMedia([
    {
      id: '17901',
      caption: '5-axis CNC demo',
      media_type: 'VIDEO',
      media_product_type: 'REELS',
      media_url: 'https://video.cdninstagram.com/reel.mp4',
      thumbnail_url: 'https://scontent.cdninstagram.com/reel-thumb.jpg',
      permalink: 'https://instagram.com/reel/abc',
    },
    {
      id: '17902',
      caption: 'Shop floor',
      media_type: 'CAROUSEL_ALBUM',
      children: {
        data: [
          { id: 'c1', media_type: 'IMAGE', media_url: 'https://scontent.cdninstagram.com/c1.jpg' },
          { id: 'c2', media_type: 'VIDEO', media_url: 'https://video.cdninstagram.com/c2.mp4', thumbnail_url: 'https://scontent.cdninstagram.com/c2.jpg' },
        ],
      },
    },
  ]);
  assert.equal(ig.length, 3);
  assert.equal(ig[0].kind, 'video');
  assert.equal(ig[0].thumbnail_url, 'https://scontent.cdninstagram.com/reel-thumb.jpg');
  assert.equal(ig[1].kind, 'image');
  assert.equal(ig[2].kind, 'video');

  const fb = metaAds.normalizeFacebookPageMedia(
    [
      {
        id: 'p1',
        message: 'New machine',
        full_picture: 'https://scontent.fbcdn.net/p1.jpg',
        attachments: { data: [{ type: 'photo', media: { image: { src: 'https://scontent.fbcdn.net/p1.jpg' } } }] },
      },
    ],
    [
      {
        id: 'v1',
        title: 'Demo run',
        source: 'https://video.fbcdn.net/v1.mp4',
        picture: 'https://scontent.fbcdn.net/v1-thumb.jpg',
      },
    ],
  );
  assert.equal(fb.length, 2);
  assert.equal(fb[0].kind, 'video');
  assert.equal(fb[1].kind, 'image');
});

test('Meta preview: extracts only verified https://facebook.com preview iframe URLs', () => {
  assert.equal(
    metaAds.extractPreviewIframeSrc('<iframe src="https://www.facebook.com/ads/api/preview_iframe.php?d=abc&amp;t=xyz" width="320"></iframe>'),
    'https://www.facebook.com/ads/api/preview_iframe.php?d=abc&t=xyz',
  );
  assert.equal(metaAds.extractPreviewIframeSrc('<iframe src="https://evil.example.com/phish"></iframe>'), null);
  assert.equal(metaAds.extractPreviewIframeSrc('<script>alert(1)</script>'), null);
});

test('Meta WhatsApp number: accepts empty or country-coded numbers and rejects bare 10-digit local numbers', () => {
  assert.deepEqual(metaAds.normalizeWhatsAppNumber(''), { error: null, digits: '' });
  assert.deepEqual(metaAds.normalizeWhatsAppNumber('+91 93442-74944'), { error: null, digits: '919344274944' });
  assert.deepEqual(metaAds.normalizeWhatsAppNumber('919344274944'), { error: null, digits: '919344274944' });
  const localOnly = metaAds.normalizeWhatsAppNumber('9344274944');
  assert.match(localOnly.error, /country code/i);
  assert.match(localOnly.error, /919344274944/);
  const tooShort = metaAds.normalizeWhatsAppNumber('12345');
  assert.match(tooShort.error, /8-15 digits/i);
});

const socialPublisher = require('../../server/crm/socialPublisher.cjs');
const threadsAdapter = require('../../server/crm/additional/threads/index.cjs');

test('Create Post scopes & Threads video: optional Meta publishing scopes and Threads video_url are registered', () => {
  assert.equal(P.META_OPTIONAL_SCOPES.includes('pages_manage_posts'), true);
  assert.equal(P.META_OPTIONAL_SCOPES.includes('instagram_content_publish'), true);
  const t = threadsAdapter({ form: async () => ({}), today: () => '2026-12-08', soft: async (_w, _l, fn) => fn() });
  assert.equal(t.publishFields.video_url, true);
  assert.equal(t.publishFields.image_url, true);
});

test('Social publisher validation: enforces confirmation, format compatibility, character limits & scheduling rules', () => {
  const unconfirmed = socialPublisher.validatePostInput({ post_kind: 'post', caption: 'Hi', targets: [{ provider: 'facebook' }] });
  assert.equal(unconfirmed.code, 'confirmation_required');

  const reelNoVideo = socialPublisher.validatePostInput({
    confirm: true, post_kind: 'reel', caption: 'Watch',
    media: { kind: 'image', external_url: 'https://example.com/a.jpg' },
    targets: [{ provider: 'instagram' }],
  });
  assert.match(reelNoVideo.error, /require an uploaded video/i);

  const reelWrongTarget = socialPublisher.validatePostInput({
    confirm: true, post_kind: 'reel', caption: 'Watch',
    media: { kind: 'video', storage_path: 'c1/posts-1.mp4' },
    targets: [{ provider: 'facebook' }, { provider: 'linkedin' }],
  });
  assert.match(reelWrongTarget.error, /LinkedIn supports/i);

  const overX = socialPublisher.validatePostInput({
    confirm: true, post_kind: 'post', caption: 'a'.repeat(281),
    targets: [{ provider: 'facebook' }, { provider: 'x' }],
  });
  assert.match(overX.error, /at most 280/i);

  const badSchedule = socialPublisher.validatePostInput({
    confirm: true, post_kind: 'photo', caption: 'Hi',
    media: { kind: 'image', external_url: 'https://example.com/p.jpg' },
    scheduled_at: new Date(Date.now() + 3600000).toISOString(),
    targets: [{ provider: 'instagram' }],
  });
  assert.match(badSchedule.error, /Instagram does not support native scheduling/i);

  const validReel = socialPublisher.validatePostInput({
    confirm: true, post_kind: 'reel', caption: 'New drop!',
    scheduled_at: new Date(Date.now() + 3600000).toISOString(),
    media: { kind: 'video', storage_path: 'c1/posts-123.mp4', cover_url: 'https://example.com/cover.jpg' },
    targets: [{ provider: 'facebook', account_id: '12345' }],
  });
  assert.equal(validReel.error, null);
  assert.equal(validReel.value.post_kind, 'reel');
  assert.equal(validReel.value.targets.length, 1);

  const privateMedia = socialPublisher.validatePostInput({
    confirm: true, post_kind: 'photo', caption: 'Test',
    media: { kind: 'image', external_url: 'https://127.0.0.1/secret.jpg' },
    targets: [{ provider: 'facebook' }],
  });
  assert.match(privateMedia.error, /valid public https/i);
});

test('Social publisher row normalizer: maps additional_social_posts media and provider labels cleanly', () => {
  const row = socialPublisher.normalizePostMediaRow({
    id: 'p-1',
    provider: 'facebook',
    kind: 'reel',
    body: 'Summer reel',
    link: null,
    media: [{ type: 'video', url: 'https://cdn.example.com/v.mp4', storage_path: 'co/v.mp4', storage_bucket: 'crm-ad-media' }],
    status: 'published',
    external_id: 'vid_9',
    url: 'https://www.facebook.com/reel/vid_9',
    created_at: '2026-12-08T00:00:00Z',
  });
  assert.equal(row.provider_label, 'Facebook Page');
  assert.equal(row.media_type, 'video');
  assert.equal(row.storage_path, 'co/v.mp4');
  assert.equal(row.kind, 'reel');
});

// Editing a running Meta ad: only the changed fields move, everything else on Meta stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const metaAds = createRequire(import.meta.url)('../../server/crm/metaAds.cjs');
const { readStory, editStorySpec } = metaAds;

const lead = { page_id: '9', instagram_user_id: '7', link_data: { message: 'old', name: 'Head', link: 'https://fb.me/', image_hash: 'h1', picture: 'https://x/p.jpg', call_to_action: { type: 'SIGN_UP', value: { lead_gen_form_id: '55' } } } };
const site = { page_id: '9', video_data: { video_id: '1', message: 'old', title: 'T', image_hash: 'h', image_url: 'https://x/p.jpg', call_to_action: { type: 'LEARN_MORE', value: { link: 'https://a.in' } } } };
const chat = { page_id: '9', link_data: { message: 'hi', link: 'https://api.whatsapp.com/send', image_hash: 'h', call_to_action: { type: 'WHATSAPP_MESSAGE', value: { app_destination: 'WHATSAPP' } } } };

test('a lead ad keeps its form; the picture is sent once', () => {
  const s = editStorySpec(lead, { primary_text: 'new', link: 'https://evil.in' });
  assert.equal(s.link_data.message, 'new');
  assert.equal(s.link_data.name, 'Head');
  assert.equal(s.link_data.link, 'https://fb.me/');
  assert.equal(s.link_data.call_to_action.value.lead_gen_form_id, '55');
  assert.equal(s.link_data.picture, undefined);
  assert.equal(lead.link_data.message, 'old');
});
test('website video ad: link and button change, video stays', () => {
  const s = editStorySpec(site, { link: 'https://b.in', call_to_action: 'GET_QUOTE' });
  assert.deepEqual(s.video_data.call_to_action, { type: 'GET_QUOTE', value: { link: 'https://b.in' } });
  assert.equal(s.video_data.video_id, '1');
  assert.equal(s.video_data.image_url, undefined);
});
test('a photo can become a video and back, with its texts', () => {
  const v = editStorySpec(lead, { media: { kind: 'video', video_id: '3', thumbnail_url: 'https://x/t.jpg' } });
  assert.equal(v.link_data, undefined);
  assert.deepEqual([v.video_data.title, v.video_data.video_id, v.video_data.image_url, v.video_data.image_hash], ['Head', '3', 'https://x/t.jpg', undefined]);
  assert.equal(v.video_data.call_to_action.value.lead_gen_form_id, '55');
  const p = editStorySpec(site, { media: { kind: 'image', image_hash: 'n' } });
  assert.deepEqual([p.link_data.link, p.link_data.name, p.link_data.image_hash, p.video_data], ['https://a.in', 'T', 'n', undefined]);
});
test('WhatsApp button and link are fixed; carousel, mixed and post ads are refused', () => {
  const r = readStory({ object_story_spec: chat });
  assert.deepEqual([r.cta_editable, r.link_editable], [false, false]);
  assert.equal(editStorySpec(chat, { call_to_action: 'SHOP_NOW' }).link_data.call_to_action.type, 'WHATSAPP_MESSAGE');
  assert.equal(readStory({}).editable, false);
  assert.equal(readStory({ object_story_spec: lead, asset_feed_spec: { bodies: [] } }).editable, false);
  assert.equal(readStory({ object_story_spec: { link_data: { child_attachments: [{}] } } }).editable, false);
});

function server({ table = 'crm_ad_sets', live = {}, failSave = false, role = null } = {}) {
  const routes = {}; const posts = []; const deleted = []; const updates = [];
  const row = { id: 'u1', external_id: '100', provider: 'facebook', name: 'N', campaign_id: 'c1', currency: 'INR' };
  const from = (t) => {
    const q = { select: () => q, eq: () => q, limit: async () => ({ data: t === table || t === 'crm_campaigns' && table !== 'crm_campaigns' && q.sel === 'currency' ? [row] : [], error: null }), update: (p) => { updates.push([t, p]); const u = { eq: () => u, then: (r) => r({ error: null }) }; return u; } };
    q.select = (s) => { q.sel = s; return q; };
    return q;
  };
  class CrmError extends Error { constructor(status, code, m, details) { super(m); Object.assign(this, { status, code, details }); } }
  const P = {
    META_VERSION: () => 'v21.0', GRAPH: 'https://g',
    httpGet: async () => ({ name: 'N', status: 'PAUSED', ...live }),
    call: async (url, init) => {
      const path = url.split('v21.0/')[1].split('?')[0];
      if (init.method === 'DELETE') { deleted.push(path); return {}; }
      const body = Object.fromEntries(new URLSearchParams(init.body)); posts.push([path, body]);
      if (path.endsWith('adcreatives')) return { id: '777' };
      if (failSave) throw new CrmError(502, 'upstream_error', 'no');
      return { success: true };
    },
  };
  const app = new Proxy({}, { get: (_, m) => (p, fn) => { routes[`${m} ${p.split('/meta/')[1]}`] = fn; } });
  metaAds(app, { db: () => ({ from }), P, CrmError, caller: async (_r, roles) => { if (role && !roles.includes(role)) throw new CrmError(403, 'forbidden', 'no'); return { companyId: 'co', userId: 'u' }; },
    findConnection: async () => ({ access_token: 'x' }), decryptToken: () => 't', pageToken: async () => 'p', logEvent: async () => {}, send: (res, e) => res.json({ error: e.message, status: e.status }) });
  const run = async (m, body) => { let out; await routes[`${m} objects/:objectId/edit`]({ params: { objectId: 'u1' }, body }, { json: (x) => { out = x; } }); return out; };
  return { run, posts, deleted, updates };
}

test('ad set: interests, placements and location types survive a change of places and age', async () => {
  const targeting = { geo_locations: { countries: ['IN'], location_types: ['home'] }, age_min: 25, age_max: 65, genders: [1], flexible_spec: [{ interests: [{ id: '1' }] }], publisher_platforms: ['facebook'] };
  const s = server({ live: { targeting, daily_budget: '50000' } });
  const r = await s.run('post', { confirm: true, budget: 750, targeting: { geo_locations: { cities: [{ key: '5', radius: 40 }] }, age_min: 30, genders: [] } });
  assert.equal(r.ok, true, JSON.stringify(r));
  const sent = s.posts[0][1];
  assert.equal(sent.daily_budget, '75000');
  assert.equal(sent.name, undefined);
  assert.deepEqual(JSON.parse(sent.targeting), { geo_locations: { location_types: ['home'], cities: [{ key: '5', radius: 40, distance_unit: 'kilometer' }] }, age_min: 30, age_max: 65, flexible_spec: targeting.flexible_spec, publisher_platforms: ['facebook'] });
});
test('nothing is sent without confirm, without a change, or by a marketing user', async () => {
  const a = server(); assert.match((await a.run('post', { name: 'x' })).error, /Confirm/);
  assert.match((await a.run('post', { confirm: true })).error, /Nothing/);
  const m = server({ role: 'marketing' }); assert.equal((await m.run('post', { confirm: true, name: 'x' })).status, 403);
  assert.equal(a.posts.length + m.posts.length, 0);
});
test('ad: a new creative is attached; if Meta refuses, the unused one is removed', async () => {
  const live = { account_id: '42', creative: { id: '1', object_story_spec: lead, url_tags: 'utm=1' } };
  const ok = server({ table: 'crm_ads', live });
  assert.equal((await ok.run('post', { confirm: true, creative: { primary_text: 'new' } })).ok, true);
  assert.equal(ok.posts[0][0], 'act_42/adcreatives');
  assert.equal(ok.posts[0][1].url_tags, 'utm=1');
  assert.equal(JSON.parse(ok.posts[0][1].object_story_spec).instagram_actor_id, '7');
  assert.deepEqual(JSON.parse(ok.posts[1][1].creative), { creative_id: '777' });
  const bad = server({ table: 'crm_ads', live, failSave: true });
  assert.ok((await bad.run('post', { confirm: true, creative: { headline: 'x' } })).error);
  assert.deepEqual(bad.deleted, ['777']);
  assert.equal(bad.updates.length, 0);
});

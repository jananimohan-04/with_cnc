// Daily call report: every line leads to the recording it came from.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'report-calls-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
const outfile = path.join(OUT, 'r.cjs');
require('esbuild').buildSync({ entryPoints: [path.join(ROOT, 'src/lib/simcalls/reportCalls.ts')], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
const { recordingsOf } = require(outfile);

const rec = (id, number, at) => ({ id, number, user_id: 'u', started_at: `2026-12-30T${at}:00Z`, duration_sec: 60, recording_path: `${id}.m4a` });
const day = [rec('b', '0000000001', '09:00'), rec('a', '+910000000001', '08:00'), rec('c', '+910000000002', '07:00')];

test('the exact call when the report knows it, else every recording of that number in order', () => {
  const ids = (line) => recordingsOf(line, day).map((c) => c.id);
  assert.deepEqual(ids({ phone: '+910000000001', call_id: 'b' }), ['b']);
  assert.deepEqual(ids({ phone: '0000000001' }), ['a', 'b']);
  assert.deepEqual(ids({ phone: '0000000001', call_id: 'deleted' }), ['a', 'b']);
  assert.deepEqual([ids({}), ids({ phone: '' }), ids({ phone: 'private' }), ids({ phone: '9999999999' })], [[], [], [], []]);
});

test('the server keeps the call of a line only when its phone number agrees', async () => {
  const calls = [['id-1', '+910000000001'], ['id-2', '+910000000002']].map(([id, number]) => ({ id, user_id: 'u', number, number_key: number.slice(-10), contact_name: '', direction: 'outgoing', started_at: '2026-12-30T05:00:00Z', duration_sec: 60, recording_path: 'x.m4a', transcript: 'Hello, please send the price list today.', transcript_summary: '' }));
  let saved;
  const rows = { sim_calls: calls.map((c) => ({ ...c, company_id: 'co' })), company_users: [{ id: 'u', full_name: 'Caller A' }], crm_leads: calls.map((c) => ({ id: `lead-${c.id}`, full_name: 'Lead', phone: c.number })) };
  const from = (t) => {
    const q = new Proxy({}, { get: (_, k) => (k === 'then' ? (ok, no) => Promise.resolve({ data: rows[t] ?? null, error: null }).then(ok, no)
      : k === 'upsert' ? async (row) => { saved = row; return { error: null }; } : () => q) });
    return q;
  };
  const routes = {};
  const add = (p, h) => { routes[p] = h; };
  require('../../server/simcalls/routes.cjs')({ get: add, post: add }, { enabled: true, admin: { from } });
  const answer = {
    overview: 'x',
    interested: [{ call: 2, customer: 'B', phone: '0000000002' }, { call: 1, customer: 'wrong', phone: '+910000000002' }, { call: 9, customer: 'none', phone: '0000000001' }],
    follow_ups: [{ call: 1, customer: 'A', phone: '+910000000001', what: 'send' }, { call: 1, customer: 'no phone', call_id: 'made-up' }],
  };
  const old = { fetch: globalThis.fetch, secret: process.env.CRON_SECRET, key: process.env.GROQ_API_KEY };
  let asked = '';
  process.env.CRON_SECRET = 's'; process.env.GROQ_API_KEY = 'k';
  globalThis.fetch = async (_u, o) => { asked = JSON.parse(o.body).messages[1].content; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(answer) } }] }) }; };
  try {
    const res = { status() { return res; }, json(b) { res.body = b; return res; } };
    await routes['/api/simcalls/cron/daily-report']({ headers: { authorization: 'Bearer s' } }, res);
    assert.equal(res.body.made, 1);
  } finally {
    globalThis.fetch = old.fetch;
    for (const [k, v] of [['CRON_SECRET', old.secret], ['GROQ_API_KEY', old.key]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
  assert.match(asked, /Call 1 \| Caller: Caller A[\s\S]*Call 2 \| Caller: Caller A/);
  assert.deepEqual(saved.report.interested.map((x) => x.call_id), ['id-2', undefined, undefined]);
  assert.deepEqual(saved.report.follow_ups, [{ customer: 'A', phone: '+910000000001', what: 'send', call_id: 'id-1' }, { customer: 'no phone' }]);
});

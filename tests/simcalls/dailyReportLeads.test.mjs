// The daily call report counts only calls with a lead's phone number (server side).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const mountSimCalls = require('../../server/simcalls/routes.cjs');

const call = (i, number, over = {}) => ({ id: `c${i}`, company_id: 'co', user_id: 'u1', number, direction: 'outgoing', started_at: '2026-12-30T06:00:00Z', duration_sec: 60, recording_path: '', transcript: '', ...over });

async function nightly(tables) {
  const saved = [];
  const from = (t) => {
    let rows = tables[t] ?? [];
    const q = {};
    for (const k of ['select', 'gte', 'lt', 'eq', 'is', 'in', 'order']) q[k] = () => q;
    q.limit = () => q;
    // like the database: never more than 1000 rows at a time
    q.range = (a, b) => { rows = rows.slice(a, Math.min(b + 1, a + 1000)); return q; };
    q.upsert = async (row) => { saved.push(row); return { error: null }; };
    q.then = (ok, no) => Promise.resolve({ data: rows, error: null }).then(ok, no);
    return q;
  };
  const routes = {};
  const app = { post: () => {}, get: (p, h) => { routes[p] = h; }, delete: () => {} };
  mountSimCalls(app, { enabled: true, admin: { from } });
  const before = process.env.CRON_SECRET;
  process.env.CRON_SECRET = 'test';
  try {
    await routes['/api/simcalls/cron/daily-report']({ headers: { authorization: 'Bearer test' } }, { status() { return this; }, json(b) { this.b = b; assert.equal(b.ok, true); return this; } });
  } finally { if (before === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = before; }
  return saved[0];
}

test('calls to other numbers are left out of every count', async () => {
  // the called lead is after the first 1000, so the leads must be read page by page
  const leads = [...Array.from({ length: 1100 }, (_, i) => ({ id: `x${i}`, full_name: 'x', phone: null })), { id: 'L', full_name: 'Lead', phone: '+91 00000 00001' }];
  const row = await nightly({
    crm_leads: leads, company_users: [{ id: 'u1', full_name: 'Caller A' }],
    sim_calls: [call(1, '0000000001'), call(2, '+910000000001', { direction: 'missed', duration_sec: 0 }), call(3, '0000000099', { duration_sec: 6000 }), call(4, '')],
  });
  const { stats, leads_only } = row.report;
  assert.equal(leads_only, true);
  assert.deepEqual([stats.calls, stats.talked, stats.missed, stats.minutes], [2, 1, 1, 1]);
  assert.deepEqual(stats.callers.map((c) => [c.name, c.calls]), [['Caller A', 2]]);
});

test('a day with calls but none to a lead', async () => {
  const row = await nightly({ crm_leads: [], sim_calls: [call(1, '0000000001')] });
  assert.equal(row.report.stats.calls, 0);
  assert.equal(row.report.overview, 'No calls to leads on this day.');
});

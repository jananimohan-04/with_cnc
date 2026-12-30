// Leads > Google Sheets: switching a sheet off hides everyone who is in it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'sheet-switch-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
const outfile = path.join(OUT, 's.cjs');
require('esbuild').buildSync({
  entryPoints: [path.join(ROOT, 'src/crm/backend/googleSheets.ts')], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
  alias: { '@': path.join(ROOT, 'src') }, define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://localhost","VITE_SUPABASE_ANON_KEY":"test"}' },
});
const { googleSheetRoutes } = require(outfile);
const { hiddenLeads } = require('../../server/crm/sheetOff.cjs');
const route = (method, p) => googleSheetRoutes.find((r) => r.method === method && r.path === p).handler;

const LONG = 'l:1234567890123';
const leads = [
  { id: 'long', external_id: LONG, email: null, phone: null },
  { id: 'short-same', external_id: '2', email: 'b@x.test', phone: null },
  { id: 'short-other', external_id: '3', email: 'someone@else.test', phone: '0000000009' },
  { id: 'elsewhere', external_id: 'other-list-0001', email: 'A@x.test', phone: null },
  { id: 'by-phone', external_id: null, email: null, phone: '+91 00000 00003' },
  { id: 'nobody', external_id: null, email: null, phone: null },
];
const CSV = `id,full_name,email,phone\n${LONG},A,a@x.test,\n2,B,B@x.test,\n3,C,c@x.test,0000000003\n`;

function ctxOf(sheet) {
  const calls = [];
  const from = (t) => {
    let rows = t === 'crm_settings' ? [{ value: { sheets: [sheet] } }] : leads;
    const q = new Proxy({}, { get: (_, k) => (k === 'then' ? (ok, no) => Promise.resolve({ data: rows, error: null }).then(ok, no)
      : (...a) => { if (k === 'in') rows = rows.filter((l) => a[1].includes(l[a[0]])); return q; }) });
    return q;
  };
  return { calls, companyId: 'co', userId: 'u', role: 'owner', db: { from, rpc: async (name, args) => { calls.push([name, args]); return { data: /sheet/.test(name) ? 2 : [], error: null }; } } };
}
async function withFetch(answer, run) {
  const old = globalThis.fetch;
  globalThis.fetch = answer;
  try { return await run(); } finally { globalThis.fetch = old; }
}
const sheet = { id: 's1', name: 'Sheet', sheet_id: 'x', gid: '0', published: false, auto: true };
const req = (body) => ({ params: { id: 's1' }, body, query: new URLSearchParams() });

test('off: tells which leads are the sheet\'s, then switches', async () => {
  const ctx = ctxOf(sheet);
  const out = await withFetch(async () => new Response(CSV, { headers: { 'content-type': 'text/csv' } }), () => route('PATCH', '/google-sheets/:id')(ctx, req({ off: true })));
  assert.deepEqual(ctx.calls.map((c) => c[0]), ['crm_tag_sheet_leads', 'crm_switch_sheet']);
  assert.deepEqual(ctx.calls[0][1].p_leads.sort(), ['by-phone', 'elsewhere', 'long', 'short-same']);
  assert.equal(ctx.calls[1][1].p_off, true);
  assert.deepEqual([out.off, out.leads, out.unread], [true, 2, false]);
});
test('a sync marks only the leads its own rows brought in', async () => {
  const ctx = ctxOf(sheet);
  const out = await withFetch(async () => new Response(CSV, { headers: { 'content-type': 'text/csv' } }), () => route('POST', '/google-sheets/:id/sync')(ctx, req({})));
  assert.equal(out.result.error, undefined);
  const tag = ctx.calls.find((c) => c[0] === 'crm_tag_sheet_leads');
  assert.deepEqual(tag[1].p_leads.sort(), ['long', 'short-same']);
});
test('off still works, and says so, when the sheet can no longer be read', async () => {
  const ctx = ctxOf(sheet);
  const out = await withFetch(async () => { throw new Error('blocked'); }, () => route('PATCH', '/google-sheets/:id')(ctx, req({ off: true })));
  assert.deepEqual([ctx.calls.map((c) => c[0]), out.unread], [['crm_switch_sheet'], true]);
});
test('a sheet that is off is not synced and cannot be disconnected', async () => {
  const none = async () => { throw new Error('must not be read'); };
  await withFetch(none, async () => {
    const ctx = ctxOf({ ...sheet, off: true });
    assert.deepEqual((await route('POST', '/google-sheets/sync')(ctx, req({}))).data, []);
    await assert.rejects(async () => route('POST', '/google-sheets/:id/sync')(ctx, req({})), /Turn it on first/);
    await assert.rejects(async () => route('DELETE', '/google-sheets/:id')(ctx, req({})), /Turn it on first/);
  });
});
test('server: hidden leads, and none before the database update', async () => {
  const db = (answer) => ({ from: () => { const q = new Proxy({}, { get: (_, k) => (k === 'then' ? (ok) => Promise.resolve(answer).then(ok) : () => q) }); return q; } });
  assert.deepEqual([...await hiddenLeads(db({ data: [{ lead_id: 'a' }], error: null }), 'co')], ['a']);
  assert.equal((await hiddenLeads(db({ data: null, error: { message: "Could not find the table 'public.crm_sheet_leads'" } }), 'co')).size, 0);
});

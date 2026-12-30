// Daily call report: total leads, leads called on the day and by whom.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'lead-calls-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
const outfile = path.join(OUT, 'l.cjs');
require('esbuild').buildSync({ entryPoints: [path.join(ROOT, 'src/lib/simcalls/leadCalls.ts')], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
const { leadCalls } = require(outfile);

const lead = (id, phone) => ({ id, full_name: id, phone });
const call = (id, number, user_id, direction, sec, at = '10:00') => ({ id, number, user_id, direction, duration_sec: sec, started_at: `2026-12-30T${at}:00Z` });
const leads = [lead('L1', '+91 00000 00001'), lead('L2', '00000-00002'), lead('L3', '0000000003'), lead('L4', null), lead('L5', '0000000005'), lead('Twin', '910000000001')];
const calls = [
  call('a', '+910000000001', 'A', 'outgoing', 60, '09:00'), call('b', '0000000001', 'B', 'incoming', 30, '12:00'),
  call('c', '0000000002', 'A', 'outgoing', 0), call('d', '0000000003', 'A', 'missed', 0), call('e', '0000000005', 'A', 'incoming', 0),
  call('f', '0000000099', 'A', 'outgoing', 500), call('g', '', 'A', 'incoming', 20),
];

test('counts leads, not calls; missed calls and numbers that are not leads do not count', () => {
  const r = leadCalls(leads, calls);
  assert.deepEqual([r.total, r.called, r.talked, r.noPhone], [6, 3, 2, 1]);
  assert.deepEqual(r.lines.map((l) => l.lead.id), ['L1', 'Twin', 'L2']);
  assert.deepEqual([r.lines[0].calls, r.lines[0].seconds, r.lines[0].callers, r.lines[0].last], [2, 90, ['A', 'B'], '2026-12-30T12:00:00Z']);
});
test('by whom: a phone shared by two leads adds its calls and minutes once', () => {
  assert.deepEqual(leadCalls(leads, calls).callers, [
    { user_id: 'A', leads: 3, assigned: 0, talked: 2, calls: 2, seconds: 60 },
    { user_id: 'B', leads: 2, assigned: 0, talked: 2, calls: 1, seconds: 30 },
  ]);
});
test('counts the leads that are assigned to the person who called', () => {
  const own = leads.map((l) => ({ ...l, assigned_to: { L1: 'sign-A', L2: 'sign-B' }[l.id] ?? null }));
  const r = leadCalls(own, calls, (id) => `sign-${id}`);
  assert.deepEqual(r.callers.map((c) => [c.user_id, c.assigned]), [['A', 1], ['B', 0]]);
});
test('no calls, no leads', () => {
  assert.equal(leadCalls(leads, []).called, 0);
  assert.equal(leadCalls([], calls).total, 0);
});

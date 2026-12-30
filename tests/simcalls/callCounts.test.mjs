// Calls page: the top boxes and "No duplicate numbers".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { code } = require('esbuild').transformSync(require('node:fs').readFileSync(path.join(ROOT, 'src/lib/simcalls/callCounts.ts'), 'utf8'), { loader: 'ts', format: 'cjs' });
const m = { exports: {} };
new Function('module', 'exports', code)(m, m.exports);
const { callTotals, onePerNumber } = m.exports;

const call = (id, number, direction, min, o = {}) => ({ id, number, direction, started_at: `2026-12-30T10:${String(min).padStart(2, '0')}:00Z`, duration_sec: 10, ...o });
const calls = [
  call('a', '+910000000001', 'outgoing', 1, { recording_path: 'x.m4a', transcript_at: 'x' }),
  call('b', '00000 00001', 'outgoing', 9),
  call('c', '0000000001', 'incoming', 5, { recording_path: 'y.m4a' }),
  call('d', '+910000000002', 'missed', 3),
  call('e', '', 'incoming', 2),
  call('f', '', 'rejected', 4),
];
const has = (c) => !!c.transcript_at;

test('every call is counted when duplicates are kept', () => {
  assert.deepEqual(callTotals(calls, false, has), { all: 6, incoming: 2, outgoing: 2, missed: 2, recorded: 2, transcript: 1, talk: 60 });
});
test('without duplicates each number counts once in every box; private calls stay separate; talk time is the total', () => {
  assert.deepEqual(callTotals(calls, true, has), { all: 4, incoming: 2, outgoing: 1, missed: 2, recorded: 1, transcript: 1, talk: 60 });
});
test('one row per number: its latest call, newest first, with the number of calls', () => {
  const { rows, times } = onePerNumber(calls);
  assert.deepEqual(rows.map((r) => [r.id, times.get(r.id)]), [['b', 3], ['f', 1], ['d', 1], ['e', 1]]);
});

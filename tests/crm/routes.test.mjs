// Every address the CRM pages call must be in the CRM's route list (backend/routes.ts); a missing one shows
// "Not available here" to the person. Also: a change of a Meta campaign really reaches the server.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-routes-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
const outfile = path.join(OUT, 'routes.cjs');
const supabaseStub = path.join(OUT, 'supabase.js');
fs.writeFileSync(supabaseStub, "export const supabase = { auth: { getSession: async () => ({ data: { session: { access_token: 't', user: { id: 'u' } } } }) } };");
await require('esbuild').build({
  entryPoints: [path.join(ROOT, 'src/crm/backend/routes.ts')], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent',
  alias: { '@': path.join(ROOT, 'src') }, define: { 'import.meta.env': '{"VITE_SUPABASE_URL":"http://localhost","VITE_SUPABASE_ANON_KEY":"test"}' },
  plugins: [{ name: 'stub', setup: (b) => { b.onResolve({ filter: /\/supabase$/ }, () => ({ path: supabaseStub })); } }],
});
const { routes } = require(outfile);
const find = (method, url) => {
  const seg = url.split('?')[0].split('/').filter(Boolean);
  return routes.find((r) => {
    const p = r.path.split('/').filter(Boolean);
    return r.method === method && p.length === seg.length && p.every((x, i) => x.startsWith(':') || x === seg[i] || seg[i].includes('*'));
  });
};

test('every address the pages call is in the route list', () => {
  const missing = []; let calls = 0;
  for (const rel of fs.readdirSync(path.join(ROOT, 'src/crm'), { recursive: true })) {
    if (!/\.tsx?$/.test(rel) || /^backend/.test(rel)) continue;
    const code = fs.readFileSync(path.join(ROOT, 'src/crm', rel), 'utf8');
    for (const m of code.matchAll(/\bapi\s*\.(get|post|put|patch|delete)\s*(?:<(?:[^()]|\(\))*?>)?\(\s*(["'`])(\/.*?)\2/gs)) {
      calls++;
      const url = m[3].replace(/\$\{[^}]*\}/g, '*');
      if (!find(m[1].toUpperCase(), url)) missing.push(`${rel}: ${m[1].toUpperCase()} ${m[3]}`);
    }
  }
  assert.ok(calls > 80, `only ${calls} calls found`);
  assert.deepEqual(missing, []);
});

test('editing on Meta reaches the server for owners, and is refused for others', async () => {
  const sent = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url, o) => { sent.push([o.method, String(url).replace(/^.*\/companies/, ''), o.body]); return new Response('{"ok":true}'); };
  try {
    const run = (method, role, body) => find(method, '/meta/objects/a1/edit').handler({ companyId: 'c', userId: 'u', role, db: {} }, { params: { object_id: 'a1', change: 'edit' }, query: new URLSearchParams(), body });
    await run('GET', 'owner');
    await run('POST', 'owner', { name: 'N', confirm: true });
    assert.deepEqual(sent, [['GET', '/c/meta/objects/a1/edit', undefined], ['POST', '/c/meta/objects/a1/edit', '{"name":"N","confirm":true}']]);
    for (const m of ['GET', 'POST']) await assert.rejects(run(m, 'marketing', {}), /Only owners and admins/);
  } finally { globalThis.fetch = real; }
});

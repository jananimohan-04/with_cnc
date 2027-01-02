// Library folders: the tree on the page (what is inside what, counts, where a folder may be moved).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-folders-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
const outfile = path.join(OUT, 't.cjs');
require('esbuild').buildSync({ entryPoints: [path.join(ROOT, 'src/lib/folderTree.ts')], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
const t = require(outfile);

const tree = {
  modules: [{ place: 'library', name: 'Uploaded in Library' }, { place: 'crm', name: 'CRM' }, { place: 'retail', name: 'Retail' }],
  folders: [{ id: 'a', name: 'Offers', parent: '' }, { id: 'b', name: 'Diwali 10', parent: 'a' }, { id: 'c', name: 'Diwali 2', parent: 'a' }, { id: 'd', name: 'Ads', parent: 'crm' }],
  counts: { crm: 2, b: 3, a: 1, d: 4 },
};
const names = (l) => l.map((n) => n.name);

test('the first level has the modules in use, then own folders in number order', () => {
  assert.deepEqual(names(t.foldersIn(tree, '')), ['Uploaded in Library', 'CRM', 'Offers']);
  assert.deepEqual(names(t.foldersIn(tree, 'a')), ['Diwali 2', 'Diwali 10']);
});
test('counts include the folders inside', () => {
  assert.equal(t.filesIn(tree, 'a'), 4);
  assert.equal(t.filesIn(tree, 'crm'), 6);
});
test('path and move list', () => {
  assert.equal(t.pathName(tree, 'b'), 'Offers / Diwali 10');
  assert.deepEqual(t.allFolders(tree).map((n) => [n.name, n.depth]), [['Uploaded in Library', 0], ['CRM', 0], ['Ads', 1], ['Offers', 0], ['Diwali 2', 1], ['Diwali 10', 1]]);
});
test('a folder cannot go into itself, into its own inside, or where it already is', () => {
  assert.equal(t.canMoveFolder(tree, 'a', 'a'), false);
  assert.equal(t.canMoveFolder(tree, 'a', 'b'), false);
  assert.equal(t.canMoveFolder(tree, 'b', 'a'), false);
  assert.equal(t.canMoveFolder(tree, 'b', 'crm'), true);
  assert.equal(t.canMoveFolder(tree, 'b', ''), true);
});
test('a broken circle of folders does not hang the page', () => {
  const bad = { ...tree, folders: [{ id: 'x', name: 'X', parent: 'y' }, { id: 'y', name: 'Y', parent: 'x' }] };
  assert.equal(t.within(bad, 'x').length, 2);
  assert.equal(t.trail(bad, 'x').length, 3);
});
test('a hidden module folder: out of the first level and "Move to", back with showHidden, still a place with its files', () => {
  const h = { ...tree, modules: [{ place: 'library', name: 'Ours' }, { place: 'crm', name: 'CRM', hidden: true }, { place: 'retail', name: 'Retail', hidden: true }] };
  assert.deepEqual(names(t.foldersIn(h, '')), ['Ours', 'Offers']);
  assert.ok(!names(t.allFolders(h)).includes('Ads'));
  assert.deepEqual(names(t.foldersIn({ ...h, showHidden: true }, '')), ['Ours', 'CRM', 'Offers']);
  assert.equal(t.hiddenCount(h), 1); // Retail has nothing in it
  assert.ok(t.placeExists(h, 'crm') && t.filesIn(h, 'crm') === 6);
});

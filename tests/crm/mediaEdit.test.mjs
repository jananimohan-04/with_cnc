// Library editor: crop boxes stay inside the picture and keep their shape; file endings stay with the file.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'media-edit-'));
after(() => fs.rmSync(OUT, { recursive: true, force: true }));
const outfile = path.join(OUT, 'm.cjs');
require('esbuild').buildSync({ entryPoints: [path.join(ROOT, 'src/lib/mediaEdit.ts')], outfile, bundle: true, platform: 'node', format: 'cjs', logLevel: 'silent' });
const m = require(outfile);

const inside = (c) => c.x >= -1e-9 && c.y >= -1e-9 && c.x + c.w <= 1 + 1e-9 && c.y + c.h <= 1 + 1e-9 && c.w > 0 && c.h > 0;

test('a shape gives the largest centred box', () => {
  assert.deepEqual(m.cropPixels(m.cropForShape(1, 1200, 800), 1200, 800), { left: 200, top: 0, width: 800, height: 800 });
  assert.deepEqual(m.cropPixels(m.cropForShape(16 / 9, 800, 1200), 800, 1200), { left: 0, top: 375, width: 800, height: 450 });
  assert.equal(m.isFull(m.cropForShape(null, 5, 5)), true);
});

test('pulling any corner anywhere keeps the box inside and in shape', () => {
  for (const shape of [null, 1, 4 / 5, 9 / 16, 16 / 9]) for (const corner of ['nw', 'ne', 'sw', 'se']) for (const px of [-1, 0, 0.3, 0.7, 2]) for (const py of [-1, 0.1, 0.9, 3]) {
    const c = m.pullCorner(m.cropForShape(shape, 1200, 800), corner, px, py, shape, 1200, 800);
    assert.ok(inside(c), JSON.stringify({ shape, corner, px, py, c }));
    if (shape) assert.ok(Math.abs((c.w * 1200) / (c.h * 800) - shape) < 1e-6);
  }
});

test('moving stops at the edges; video sizes are even and fit', () => {
  assert.deepEqual(m.moveCrop({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, 9, -9), { x: 0.5, y: 0, w: 0.5, h: 0.5 });
  const b = m.cropPixels({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, 479, 851, true);
  assert.equal(b.width % 2 + b.height % 2, 0);
  assert.ok(b.left + b.width <= 479 && b.top + b.height <= 851);
});

test('file names: the ending stays apart', () => {
  assert.deepEqual(m.splitName('Lathe v1.2.JPG'), { stem: 'Lathe v1.2', ext: '.JPG' });
  assert.deepEqual(m.splitName('photo'), { stem: 'photo', ext: '' });
});

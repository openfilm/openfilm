// @ts-check
/** What of a person's materials is made ready for the Community (community-materials.mjs): each kind's file read, refused or sent. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PAGE_GUARD } from '../../src/own-page.mjs';
import { materialShareable, prepared, sharedVars } from './community-materials.mjs';

const cube = (/** @type {(r: number, g: number, b: number) => number[]} */ of, n = 5) => {
  const lines = [`LUT_3D_SIZE ${n}`];
  for (let b = 0; b < n; b += 1) for (let g = 0; g < n; g += 1) for (let r = 0; r < n; r += 1) lines.push(of(r / (n - 1), g / (n - 1), b / (n - 1)).map((v) => v.toFixed(6)).join(' '));
  return `${lines.join('\n')}\n`;
};

test('each material is its own sort of file, and what can not go is said', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'of-materials-'));
  try {
    const put = async (/** @type {string} */ name, /** @type {string} */ text) => { await mkdir(dir, { recursive: true }); await writeFile(join(dir, name), text); return join(dir, name); };
    const warm = await put('Warm.cube', cube((r, g, b) => [Math.min(1, r * 1.1), g, b * 0.9]));
    const look = await put('Neon.json', JSON.stringify({ vars: { '--color': '#fff', '--shadow': '0 0 .3em #f0f' } }));
    const page = await put('Ink.html', '<!doctype html><i id="a"></i><script>window.film={duration:.8,frame(){}}</script>');
    assert.deepEqual([(await materialShareable(warm, 'filter')).media, (await materialShareable(look, 'text')).media, (await materialShareable(page, 'transition')).media], ['image', 'style', 'page']);
    assert.equal((await materialShareable(warm, 'text')).problem, 'not-media');
    assert.equal((await materialShareable(await put('bad.cube', 'hello'), 'filter')).problem, 'no-look');
    assert.equal((await materialShareable(await put('bad.json', '{"vars":{"--fill":"url(a.png)"}}'), 'text')).problem, 'no-look');
    assert.equal((await materialShareable(await put('none.html', '<p>hello</p>'), 'effect')).problem, 'no-film');
    assert.equal((await materialShareable(await put('out.html', '<script src="https://example.com/a.js"></script><script>window.film={}</script>'), 'effect')).problem, 'outside');
    assert.equal((await materialShareable(join(dir, 'gone.html'), 'effect')).problem, 'not-media');

    /* a filter: its grade as data, and the picture it is seen on */
    const filter = await prepared('filter', { abs: warm }, { sample: async () => Buffer.from('jpeg') });
    assert.deepEqual([filter.fields.media, filter.fields.ext, filter.fields.durationMs, filter.files.length], ['image', 'jpg', 0, 1]);
    const { grade } = /** @type {{ grade: Record<string, number[]> }} */ (filter.fields);
    assert.ok(Object.keys(grade).length && ['r', 'g', 'b'].every((k) => !grade[k] || grade[k].length === 17));
    /* a look, from its file or as it is kept with none */
    const from = await prepared('text', { abs: look }), kept = await prepared('text', { vars: { '--color': '#fff', '--shadow': '0 0 .3em #f0f' } });
    assert.deepEqual(from, kept);
    assert.deepEqual(from.fields.vars, { '--color': '#fff', '--shadow': '0 0 .3em #f0f' });
    await assert.rejects(prepared('text', { vars: { '--shadow': 'x'.repeat(201) } }), { status: 422 });
    /* a page: behind the guard, once, with its picture and how it plays */
    /** @type {string[]} */
    const seen = [];
    const made = await prepared('transition', { abs: page }, { drawn: async (html) => { seen.push(html); return { durationMs: 800, poster: Buffer.from('p'), preview: Buffer.from('v') }; } });
    assert.ok(seen[0]?.startsWith(PAGE_GUARD) && !seen[0].slice(PAGE_GUARD.length).includes('<!doctype'));
    assert.deepEqual([made.fields.media, made.fields.ext, made.fields.durationMs, made.files.map((f) => f.bytes)], ['page', 'html', 800, [Buffer.byteLength(seen[0]), 1, 1]]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the variables others may have: plain values that load nothing', () => {
  assert.deepEqual(sharedVars({ '--color': 'red' }), { '--color': 'red' });
  for (const bad of [null, [], {}, { color: 'red' }, { '--color': 1 }, { '--font': '思源黑体' }, { '--fill': 'var(--x)' }, { '--fill': 'a;b' }]) assert.equal(sharedVars(bad), null);
});

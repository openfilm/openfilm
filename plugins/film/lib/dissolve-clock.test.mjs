import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { filmHtml } from './film-doc.mjs';
import { metalLayers } from './metal-layers.mjs';
import { open } from './shared.mjs';
import { applyOps } from '../server/ops.mjs';

const stage = { w: 7424, h: 1280 };
const attrs = { 'data-link': 'b' };
const style = 'animation: push var(--clip-length) linear both';
const keyframes = { push: 'from { scale: 1 } to { scale: 1.416 }' };
const shot = src => ({ stage, keyframes, tracks: [
  { clips: [{ id: 'b', src, attrs, at: 3.24, time: [0, 0.46], style, overrides: [{ fade: [0.46, 0] }] }] },
  { clips: [
    { id: 'a', src, time: [0, 3.7] },
    { id: 'rest', src, attrs, at: 3.7, time: [0.46, 4.16], style },
  ] },
] });

test('a 460 ms dissolve keeps a single camera push at the cut in the viewer and the compositor', {
  skip: spawnSync('ffmpeg', ['-version']).status !== 0 && 'no ffmpeg',
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-dissolve-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180', '-frames:v', '1', join(dir, 'photo.png')]);
  const value = shot('photo.png');
  value.tracks[1].clips[1].time = [0, 3.7];
  writeFileSync(join(dir, 'film.html'), filmHtml(value));
  const s = await open(dir);
  t.after(() => s.close());
  const { page } = s.film;
  const scale = async (at, id) => {
    await s.film.seek(at);
    return page.locator('#' + id).evaluate(el => Number(getComputedStyle(el).scale));
  };
  for (const at of [3.68, 3.7, 3.72, 3.24, 3.69]) {
    assert.ok(Math.abs(await scale(at, at < 3.7 ? 'b' : 'rest') - (1 + (at - 3.24) / 10)) < 0.00001, 'viewer at ' + at);
  }
  const plan = await metalLayers(page, 4, 50, 7.4, 183, false, true);
  assert.ok(plan);
  for (const [i, layers] of plan.frames.entries()) {
    const incoming = layers.find(l => l.id !== 'a');
    assert.ok(incoming && Math.abs(incoming.look.matrix[0] - (1 + (183 + i - 162) / 500)) < 0.00001, 'compositor frame ' + i);
  }
  delete value.tracks[0].clips[0].attrs;
  assert.equal(await page.evaluate(v => window.__filmEditor.update(v), value), true);
  assert.equal(await scale(3.7, 'rest'), 1, 'an independent photo starts its own motion');
});

test('a linked page times its exit from the end of its continuation, without changing a regular split', () => {
  const film = shot('card.html');
  for (const c of [film.tracks[0].clips[0], film.tracks[1].clips[1]]) {
    c.attrs = { ...attrs, 'data-props': JSON.stringify([{ type: 'var', var: '--clip-length' }]) };
  }
  const update = () => applyOps(film, [{ op: 'props', edits: [{ clip: 'a', prop: 'at', value: 0 }] }])
    .tracks[0].clips[0].overrides.find(o => o.at === ':root').style['--clip-length'];
  assert.equal(update(), '4.16s');
  film.tracks[1].clips[1].time = [0, 3.7];
  assert.equal(update(), '0.46s', 'a repeated page with a different source range is not a continuation');
});

test('old duplicated keyframes continue across a dissolve, independently timed keys keep their own clock', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-dissolve-old-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'card.html'), '<script>window.film={width:320,height:180,duration:5,frame(){}}</script>');
  const value = shot('card.html');
  value.stage = { w: 320, h: 180 };
  const head = value.tracks[0].clips[0], rest = value.tracks[1].clips[1];
  for (const clip of [head, rest]) {
    value.keyframes[clip.id + '--scale'] = '0% { scale: 1 } 100% { scale: 1.416 }';
    value.keyframes[clip.id + '--rotate'] = '0% { rotate: 0deg } 100% { rotate: 90deg }';
    clip.style = 'animation: ' + clip.id + '--scale 4.16s linear both, ' + clip.id + '--rotate ' + (clip === head ? 4 : 2) + 's linear both';
  }
  writeFileSync(join(dir, 'film.html'), filmHtml(value));
  const s = await open(dir);
  t.after(() => s.close());
  await s.film.seek(3.7);
  const css = await s.film.page.locator('#rest').evaluate(el => {
    const style = getComputedStyle(el);
    return [Number(style.scale), parseFloat(style.rotate)];
  });
  assert.deepEqual(css, [1.046, 0]);
});

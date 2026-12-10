import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acquireSlot, createSlots, probe, soundAhead, soundsOfVideoFiles, waveform, weightForBytes } from './derived.mjs';

/** a project with a 3 s video with a tone, and a silent one */
function project() {
  const root = mkdtempSync(join(tmpdir(), 'derived-ahead-'));
  mkdirSync(join(root, 'assets'));
  mkdirSync(join(root, '.openfilm'));
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=3:r=24', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
    '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'assets/talk.mp4')]);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=2:r=24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets/mute.mp4')]);
  return root;
}

const listed = (/** @type {string} */ root, /** @type {string} */ path) => {
  const info = statSync(join(root, path));
  return { path, kind: 'video', size: info.size, mtime: info.mtimeMs };
};

test("the listing carries a video's facts once it was probed, so a clip of it shows its sound as it lands", async (t) => {
  const root = project();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = [listed(root, 'assets/talk.mp4'), listed(root, 'assets/mute.mp4')];
  /* not probed yet: nothing said */
  assert.equal(soundsOfVideoFiles(root, { files }).files[0].facts, undefined);
  await probe(root, 'assets/talk.mp4');
  await probe(root, 'assets/mute.mp4');
  const [talk, mute] = soundsOfVideoFiles(root, { files }).files;
  assert.equal(talk.kind, 'video');
  assert.equal(talk.facts?.audio, true);
  assert.deepEqual([talk.facts?.width, talk.facts?.height], [320, 180]);
  assert.ok(Math.abs(Number(talk.facts?.duration) - 3) < 0.15);
  assert.equal(mute.facts?.audio, false);
});

test("a file's waveform and preview copy are made ahead, once, and a waveform asked for meanwhile is the same one", async (t) => {
  const root = project();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  soundAhead(root, 'assets/talk.mp4');
  /* asked for while it is being made ahead: one ffmpeg, one answer */
  const [now, again] = await Promise.all([waveform(root, 'assets/talk.mp4'), waveform(root, 'assets/talk.mp4')]);
  assert.deepEqual(now, again);
  assert.ok(Math.abs(now.duration - 3) < 0.15);
  assert.ok(now.peaks.length > 100);
  /* the copy the preview plays comes after the waveform, in the same lane */
  const copies = join(root, '.openfilm/cache/audio');
  for (let i = 0; i < 100 && !(existsSync(copies) && readdirSync(copies).some((f) => f.endsWith('.m4a'))); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(readdirSync(copies).some((f) => f.endsWith('.m4a')));
  assert.equal(readdirSync(join(root, '.openfilm/cache/waves')).length, 1);
  /* made already: asked again, nothing is queued */
  soundAhead(root, 'assets/talk.mp4');
  soundAhead(root, 'assets/gone.mp4');
});

test('weighted priority semaphore keeps full ceiling for small files, throttles huge files, prioritizes foreground & SJF, and brakes under memory pressure', async () => {
  assert.equal(weightForBytes(50 * 1024 * 1024, 6), 1);
  assert.equal(weightForBytes(500 * 1024 * 1024, 6), 2);
  assert.equal(weightForBytes(5 * 1024 ** 3, 6), 3);

  let memLow = false;
  const pool = createSlots(6, { memoryPressure: () => memLow });

  /* 6 small tasks run concurrently without lowering ceiling */
  const smallReleases = await Promise.all(Array.from({ length: 6 }, () => acquireSlot(pool, { weight: 1 })));
  assert.equal(pool.used, 6);

  /* Queue background huge, background small, and foreground tasks while pool is full */
  const order = [];
  const pBgHuge = acquireSlot(pool, { weight: 3, low: true, bytes: 5 * 1024 ** 3 }).then((r) => { order.push('bg-huge'); return r; });
  const pBgSmall = acquireSlot(pool, { weight: 1, low: true, bytes: 10 * 1024 ** 2 }).then((r) => { order.push('bg-small'); return r; });
  const pFg = acquireSlot(pool, { weight: 1, low: false, bytes: 100 * 1024 ** 2 }).then((r) => { order.push('fg'); return r; });

  /* Release 1 slot: foreground must preempt both background waiters */
  smallReleases.pop()();
  const rFg = await pFg;
  assert.deepEqual(order, ['fg']);

  /* Release remaining 5 + fg: bg-small (SJF) runs before bg-huge */
  rFg();
  for (const r of smallReleases) r();
  const [rBgSmall, rBgHuge] = await Promise.all([pBgSmall, pBgHuge]);
  assert.deepEqual(order, ['fg', 'bg-small', 'bg-huge']);
  rBgSmall();
  rBgHuge();
  assert.equal(pool.used, 0);

  /* Under memory pressure, background concurrency dynamically shrinks to 1 while foreground still runs */
  memLow = true;
  const rBg1 = await acquireSlot(pool, { weight: 1, low: true });
  let bg2Started = false;
  const pBg2 = acquireSlot(pool, { weight: 1, low: true }).then((r) => { bg2Started = true; return r; });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(bg2Started, false, 'second background task waits under memory pressure');
  const rFgDuringPressure = await acquireSlot(pool, { weight: 1, low: false });
  assert.equal(pool.used, 2, 'foreground still bypasses background memory brake');
  rFgDuringPressure();
  rBg1();
  const rBg2 = await pBg2;
  assert.equal(bg2Started, true);
  rBg2();
});

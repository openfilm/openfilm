import assert from 'node:assert/strict';
import child from 'node:child_process';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { dolbyProfile5 } from 'openfilm/kernel/seekable';
import { checkDolbyPicture, defaultAppleMP4, deliveryView } from './dolby-picture.mjs';

const side = { side_data_type: 'DOVI configuration record', dv_profile: 5, rpu_present_flag: 1, bl_present_flag: 1, dv_bl_signal_compatibility_id: 0 };

test('only standard Apple Silicon MP4 commands opt into the frozen delivery view', () => {
  const command = (opts = {}, samples = 1) => defaultAppleMP4(opts, samples, 'darwin', 'arm64');
  assert.equal(command(), true);
  assert.equal(command({ out: 'test.MP4', fps: 30, '4k': true, workers: 2 }), true);
  assert.equal(command({}, 8), false);
  for (const [platform, arch] of [['darwin', 'x64'], ['win32', 'arm64'], ['linux', 'arm64']]) {
    assert.equal(defaultAppleMP4({}, 1, platform, arch), false);
  }
  for (const opts of [
    { out: 'test.mov' }, { out: 'test.webm' }, { out: 'test.mp4.mov' }, { alpha: true }, { format: {} },
    { hardware: false }, { metal: false }, { compose: false }, { straight: false }, { verifyDolbyPicture: false },
    { timeline: '<video>' }, { root: 'burn' }, { clipView: 'clip' }, { browsers: {} }, { dependencies: true },
    { ranges: [[1, 2]] }, { fine: true }, { keepsChange: {} }, { partSeconds: 1 }, { holdStill: true }, { draftLayer: true },
  ]) assert.equal(command(opts), false, JSON.stringify(opts));
});

const eligible = { defaultMP4: true, frozen: true, canCompose: true, qualityEncoder: true, graded: false };

test('implicit picture checks require the frozen main film and a working quality encoder, explicit views survive fallbacks', () => {
  assert.deepEqual(deliveryView(undefined, eligible), { burn: false });
  for (const key of Object.keys(eligible)) {
    const fallback = { ...eligible, [key]: !eligible[key] };
    assert.equal(deliveryView(undefined, fallback), undefined, key);
    const view = { burn: true, crop: { x: 4, y: 6, width: 64, height: 64 } };
    assert.equal(deliveryView(view, fallback), view);
  }
  assert.equal(deliveryView(false, eligible), false);
});

test('the Apple Silicon command view rejects visible Profile 5 footage before native planning', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-dolby-command-'));
  const mock = t.mock.method(child, 'execFile', (_, args, options, reply) => {
    setImmediate(reply, null, JSON.stringify({ streams: [{ codec_name: 'hevc', side_data_list: [side] }] }));
  });
  t.after(async () => {
    mock.mock.restore();
    syncBuiltinESMExports();
    await rm(dir, { recursive: true, force: true });
  });
  syncBuiltinESMExports();
  await writeFile(join(dir, 'test.mp4'), '');
  const stage = {
    evaluate: async () => [{ id: 'video', src: 'test.mp4', at: 0, end: 1 }],
    evaluateHandle: async () => ({ asElement: () => ({ evaluate: async () => {} }), dispose: async () => {} }),
  };
  const frames = ['visible', 'hidden', 'visible'];
  const film = { page: { mainFrame: () => stage }, capture: async () => Buffer.from(frames.shift()), seek: async () => {} };
  const view = deliveryView(undefined, { ...eligible, defaultMP4: defaultAppleMP4({}, 1, 'darwin', 'arm64') });
  await assert.rejects(checkDolbyPicture(film, dir, 'film.html', [{ first: 0, last: 1 }], 1, 1, 0, 1, view), /Profile 5/);
});

test('Dolby checks probe selected sources in bounded parallel, then inspect every use in timeline order', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-dolby-order-'));
  const asked = [], inspected = [];
  const pending = new Map();
  const mock = t.mock.method(child, 'execFile', (_, args, { signal }, reply) => {
    const name = basename(args.at(-1));
    asked.push(name);
    const abort = () => { pending.delete(name); reply(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
    pending.set(name, () => {
      signal.removeEventListener('abort', abort);
      pending.delete(name);
      const stream = { codec_name: 'hevc', side_data_list: ['a.mp4', 'b.mp4'].includes(name) ? [side] : [] };
      reply(null, JSON.stringify({ streams: [stream] }));
    });
  });
  t.after(async () => {
    mock.mock.restore();
    syncBuiltinESMExports();
    await rm(dir, { recursive: true, force: true });
  });
  syncBuiltinESMExports();
  const files = ['a.mp4', 'b.mp4', 'c.mp4', 'd.mp4', 'e.mp4'];
  for (const file of [...files, 'outside.mp4']) await writeFile(join(dir, file), '');
  const clips = ['a.mp4', 'b.mp4', './a.mp4', ...files.slice(2), 'outside.mp4']
    .map((src, id) => ({ id, src, at: src === 'outside.mp4' ? 3 : 2, end: 4 }));
  const stage = {
    evaluate: async () => clips,
    evaluateHandle: async (_, id) => { inspected.push(id); return { asElement: () => null, dispose: () => {} }; },
  };
  const film = { page: { mainFrame: () => stage }, seek: async () => {} };
  const run = (signal) => checkDolbyPicture(film, dir, 'film.html', [{ first: 2, last: 3 }], 1, 1, 0, 4, {}, signal);
  const cancel = new AbortController();
  const stopped = run(cancel.signal);
  await new Promise(setImmediate);
  assert.deepEqual(asked, files.slice(0, 4));
  cancel.abort();
  await assert.rejects(stopped, { name: 'AbortError' });
  assert.equal(pending.size, 0);
  assert.equal(asked.length, 4);

  asked.length = 0;
  const done = run(new AbortController().signal);
  await new Promise(setImmediate);
  pending.get('b.mp4')();
  await new Promise(setImmediate);
  assert.deepEqual(asked, files);
  for (const finish of pending.values()) finish();
  await done;
  assert.deepEqual(inspected, [0, 1, 2]);
});

// Stream facts are fixtures here. Real Dolby metadata is needed only by the external, licensed footage check.
test('only confirmed IPTPQc2 footage visible inside the delivered frame stops a video export', { skip: process.platform === 'win32' }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-dolby-test-'));
  const previous = process.env.PATH;
  t.after(async () => { process.env.PATH = previous; await rm(dir, { recursive: true, force: true }); });
  const probe = join(dir, 'ffprobe');
  await writeFile(probe, '#!/bin/sh\nfor f do :; done\ncase "$f" in *stalled*) exec sleep 90;; esac\ncat "$f"\n');
  await chmod(probe, 0o755);
  process.env.PATH = dir + ':' + previous;
  for (const [name, codec, metadata, result] of [
    ['picture', 'hevc', side, true],
    ['hdr10', 'hevc', {}, false],
    ['compatible', 'hevc', { ...side, dv_profile: 8, dv_bl_signal_compatibility_id: 1 }, false],
    ['no-rpu', 'hevc', { ...side, rpu_present_flag: 0 }, false],
    ['no-base', 'hevc', { ...side, bl_present_flag: 0 }, false],
    ['unknown', 'hevc', { ...side, dv_bl_signal_compatibility_id: undefined }, false],
    ['other-codec', 'h264', side, false],
  ]) {
    const file = join(dir, name + '.mp4');
    await writeFile(file, JSON.stringify({ streams: [{ codec_name: codec, side_data_list: [metadata] }] }));
    assert.equal(await dolbyProfile5(file), result, name);
  }
  const stalled = join(dir, 'stalled.mp4');
  await writeFile(stalled, '');
  const cancel = new AbortController();
  const pending = dolbyProfile5(stalled, cancel.signal);
  setTimeout(() => cancel.abort(), 50);
  await assert.rejects(pending, { name: 'AbortError' });

  await t.test('crop, overlay, visibility, selected time and burned-subtitle iframe use the delivered picture', { skip: !existsSync(chromium.executablePath()) }, async () => {
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 120, height: 80 } });
      const film = { page, capture: () => page.screenshot(), seek: async () => {} };
      const contents = '<body style="margin:0;background:red"><div id="pic" style="width:40px;height:60px;background:blue"></div><div id="overlay"></div><script>window.__filmEditor={stage:{clips:()=>[{kind:"video",id:"a",src:"picture.mp4",at:1,end:2,shown:true,node:pic}]}};</script>';
      await page.setContent(contents);
      const run = (view = {}, first = 1) => checkDolbyPicture(film, dir, 'film.html', [{ first, last: first + 1 }], 1, 1, 0, 3, view);
      await run({}, 0);
      await run({ crop: { x: 60, y: 0, width: 60, height: 80 } });
      await assert.rejects(run(), /picture\.mp4.*Profile 5.*HDR10.*editing project/);
      assert.equal(await page.locator('#pic').evaluate(el => el.style.visibility), '');
      await page.locator('#overlay').evaluate(el => el.style.cssText = 'position:absolute;inset:0;background:green');
      await run();
      await page.locator('#overlay').evaluate(el => el.removeAttribute('style'));
      await page.locator('#pic').evaluate(el => el.style.opacity = '0');
      await run();
      await page.setContent('<body style="margin:0"><iframe id="film" style="border:0"></iframe>');
      await page.locator('iframe').evaluate((el, source) => el.srcdoc = source, contents);
      await page.frameLocator('#film').locator('#pic').waitFor();
      await assert.rejects(run({ burn: true }), /picture\.mp4.*Profile 5/);
    } finally { await browser.close(); }
  });
});

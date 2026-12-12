import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { dolbyProfile5 } from 'openfilm/kernel/seekable';
import { checkDolbyPicture } from './dolby-picture.mjs';

// Stream facts are fixtures here. Real Dolby metadata is needed only by the external, licensed footage check.
test('only confirmed IPTPQc2 footage visible inside the delivered frame stops a video export', { skip: process.platform === 'win32' }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-dolby-test-'));
  const previous = process.env.PATH;
  t.after(async () => { process.env.PATH = previous; await rm(dir, { recursive: true, force: true }); });
  const probe = join(dir, 'ffprobe');
  await writeFile(probe, '#!/bin/sh\nfor f do :; done\ncase "$f" in *stalled*) exec sleep 90;; esac\ncat "$f"\n');
  await chmod(probe, 0o755);
  process.env.PATH = dir + ':' + previous;
  const side = { side_data_type: 'DOVI configuration record', dv_profile: 5, rpu_present_flag: 1, bl_present_flag: 1, dv_bl_signal_compatibility_id: 0 };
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

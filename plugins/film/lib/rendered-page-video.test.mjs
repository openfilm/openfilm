import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { filmHtml } from './film-doc.mjs';
import { open } from './shared.mjs';

const available = process.platform === 'darwin' && spawnSync('ffmpeg', ['-version']).status === 0;

// A page may install its listener on an ancestor in its own frame, outside the host's execution context.
for (const observing of [false, true]) {
  test(`a revealed page video respects the author's seek clock (document listener: ${observing})`, { skip: !available, timeout: 60000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'of-page-reveal-'));
    let session;
    try {
      execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=160x90:r=10:d=1',
        '-f', 'lavfi', '-i', 'color=blue:s=160x90:r=10:d=1', '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'colors.mp4')]);
      writeFileSync(join(dir, 'page.html'), `<style>*{margin:0}body{background:#24ab38}div{opacity:0}video{width:160px;height:90px}</style>
        <div><video src="colors.mp4" muted playsinline preload="auto"></video></div><script>
        const video = document.querySelector('video');
        window.authorEvents = 0;
        if (${observing}) document.addEventListener('seeked', () => window.authorEvents++, true);
        window.film = {
          width:160, height:90, duration:3,
          ready:new Promise(done => video.readyState >= 2 ? done() : video.addEventListener('loadeddata', done, {once:true})),
          async frame(time) {
            video.parentElement.style.opacity = time < 1 ? '0' : '1';
            const expected = time < .5 ? 0 : time < 1 ? .5 : 1.25;
            if (Math.abs(expected-video.currentTime) < .002) return;
            const complete = new Promise(done => video.addEventListener('seeked', done, {once:true}));
            video.currentTime = expected;
            await complete;
          }
        };</script>`);
      writeFileSync(join(dir, 'film.html'), filmHtml({ stage:{w:160,h:90}, tracks:[{ clips:[{src:'page.html',time:[0,3]}] }] }));
      session = await open(dir);
      const { film } = session;
      await film.page.evaluate(() => {
        const refresh = window.__filmRefreshPageReveals;
        window.callsOnReveal = 0;
        window.__filmRefreshPageReveals = (...args) => { window.callsOnReveal++; return refresh(...args); };
      });
      const sample = async time => {
        await film.seek(time);
        const image = await film.capture();
        const author = film.page.frames().find(f => f.url().includes('/page.html'));
        assert.ok(author);
        const clock = await author.evaluate(() => ({ events:window.authorEvents, at:document.querySelector('video').currentTime }));
        const calls = await film.page.evaluate(() => window.callsOnReveal);
        return { image, clock, calls };
      };
      await sample(.1);
      const hidden = await sample(.6);
      const first = await sample(1.1);
      const held = await sample(1.2);
      assert.equal(first.calls-hidden.calls, observing ? 0 : 1);
      if (observing) assert.equal(first.clock.events-hidden.clock.events, 1);
      assert.deepEqual(held.clock, first.clock);
      assert.equal(held.calls, first.calls);
      assert.ok(Math.abs(first.clock.at-1.25) < .000002);
      const rgb = execFileSync('ffmpeg', ['-v','error','-i','pipe:0','-vf','crop=2:2:80:44','-frames:v','1',
        '-f','rawvideo','-pix_fmt','rgb24','pipe:1'], { input:first.image });
      assert.ok(rgb[2] > Math.max(rgb[0], rgb[1]) + 128, `blue source at 1.25s, got ${[...rgb.subarray(0,3)]}`);
      assert.deepEqual(first.image, held.image, 'the first visible frame has the same complete picture as its later hold');
    } finally {
      await session?.close();
      rmSync(dir, { recursive:true, force:true });
    }
  });
}

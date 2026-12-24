// Play the 11-second UHD fixture at its full stage resolution. Supply the
// relative MP4 name for the cached pass, or omit it for live composition.
import { resolve } from 'node:path';
import { launch, serve } from '../lib/host.mjs';

const [, , project, preview] = process.argv;
if (!project || (preview && !/^[\w.-]+\.mp4$/i.test(preview))) throw new Error('Expected project directory and optional preview MP4 name');
const site = await serve(resolve(project), { everyPicture: false });
let browser;
try {
  browser = await launch();
  const page = await browser.newPage({ viewport: { width: 2160, height: 3840 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(site.url + '/film.html?film-missing=skip');
  await page.waitForFunction(() => !!window.film);
  const result = await page.evaluate(async src => {
    await window.film.ready;
    const editor = window.__filmEditor;
    const clips = editor.stage.clips().filter(c => c.kind === 'video');
    const now = window.filmHost.now;
    if (clips.length !== 3) throw new Error('Expected the three-track 4K fixture');
    await editor.watch(.08);
    if (src) editor.renders([{ a: 0, b: 11, src }]);
    const render = src ? [...document.querySelectorAll('body > video')].at(-1) : null;
    const start = now(), stats = [], snapshots = [];
    let prev = start;
    const sample = v => {
      const {totalVideoFrames, droppedVideoFrames} = v.getVideoPlaybackQuality();
      return {totalVideoFrames, droppedVideoFrames, position:v.currentTime, paused:v.paused};
    };
    while (now()-start < 10840) {
      await new Promise(done => requestAnimationFrame(done));
      const ts = now(), t = .08 + (ts-start)/1000;
      const ready = await editor.watch(t, {rate:1,now:t});
      if (!stats.length || t >= .5 + snapshots.length*.5) snapshots.push({
        t, sources:clips.map(c => sample(c.el)), preview:render && sample(render),
      });
      stats.push({ms:ts-prev,ready,covered:editor.rendering()});
      prev = ts;
    }
    if (clips.some(c => c.el.error) || render?.error) throw new Error('Video playback failed');
    const q = stats.map(s => s.ms).sort((a,b) => a-b);
    return {calls:stats.length, p95:q[Math.floor(.95*q.length)], max:q.at(-1),
      late:stats.filter(s => !s.ready).length, covered:stats.filter(s => s.covered).length, snapshots};
  },preview);
  if (errors.length || (preview && result.covered < .90*result.calls)) throw new Error(errors.join('\n') || 'Preview did not cover the edit');
  console.log(JSON.stringify(result));
} finally {
  await browser?.close();
  await site.close();
}

// Run on a disposable local project copy. Studio's proxy service writes to its cache.
import { readFileSync, statSync } from 'node:fs';
import { readFilmFile } from '../lib/film-doc.mjs';
import { resolve, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { launch, serve } from '../lib/host.mjs';
import { filmVideos } from '../lib/film-videos.mjs';
import { probe } from '../../../packages/openfilm/studio/server/derived.mjs';
import { ensureProxies, readyProxy } from '../../../packages/openfilm/studio/server/proxies.mjs';

if (!process.argv[2]) throw new Error('Expected a local project copy');
const root = resolve(process.argv[2]);
const { doc } = readFilmFile(readFileSync(resolve(root, 'film.html'), 'utf8'));
if (!doc) throw new Error('Invalid film.html');
const files = filmVideos(root, 'film.html');
const media = files.map((file) => relative(root, file).replaceAll('\\', '/'));
const facts = await Promise.all(media.map((path) => probe(root, path)));
const paths = media.filter((_, i) => facts[i].width && facts[i].height);
const proxies = new Map();
const start = performance.now();
const height = 720;
if (!paths.length) throw new Error('No video clips');
while (true) {
  const states = await ensureProxies(root, paths, height);
  for (const path of paths) {
    const proxy = readyProxy(root, path, height);
    if (proxy) proxies.set(resolve(root, path), proxy);
  }
  if (proxies.size === paths.length) break;
  if (performance.now() - start > 180_000 || Object.values(states).some((s) => s.state === 'failed')) {
    throw new Error('Could not create every proxy. Use a project with full length UHD sources.');
  }
  await sleep(150);
}
console.log('720p proxies', proxies.size, 'ready in', Math.round(performance.now() - start), 'ms');
console.log('Canvas', doc.stage.w, doc.stage.h, 'tracks', doc.tracks.length, 'proxy bytes',
  [...proxies.values()].reduce((n, file) => n + statSync(file).size, 0));
const site = await serve(root, { swap: (file) => proxies.get(file) });
let browser;
try {
  browser = await launch();
  const page = await browser.newPage({ viewport: { width: doc.stage.w, height: doc.stage.h } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(site.url + '/film.html?film-missing=skip');
  await page.waitForFunction(() => !!window.film);
  const results = await page.evaluate(async (drag) => {
    await window.film.ready;
    const { watch, stage } = window.__filmEditor;
    const now = window.filmHost.now;
    const clips = stage.clips().filter((c) => c.kind === 'video' && c.nw && c.nh && !c.hidden && !c.disabled);
    const end = Math.max(...clips.map((c) => c.end));
    const rows = [];
    await watch(0.2);
    const jumps = Array.from({ length: 80 }, (_, i) => ((i * 37 + 5) % 80 + 0.5) * end / 80);
    // Replay the bridge's one-in-flight, latest-pending policy. A fresh page
    // starts without earlier random seeks. Only actual input may start a read.
    if (drag) {
      const start = now(), latencies = [], gaps = [];
      let pending = null, drawing = false, missing = 0, last = start, calls = 0;
      let resolve, reject;
      const done = new Promise((yes, no) => { resolve = yes; reject = no; });
      const drain = async () => {
        drawing = true;
        while (pending) {
          const { t, at, final } = pending;
          pending = null;
          const result = await watch(t, null, { scrub: true, moving: drag === 'ahead' });
          const finished = now();
          if (result !== true || clips.some((c) => c.at <= t && t < c.end && (!c.seen || c.el.error || c.el.readyState < 2))) missing++;
          latencies.push(finished - at);
          gaps.push(finished - last);
          last = finished;
          if (final) resolve();
        }
        drawing = false;
      };
      // 60 Hz shuttle across the whole edit, then reverse, about 2 seconds.
      for (let i = 0; i < 120; i++) {
        await new Promise((ready) => requestAnimationFrame(ready));
        const t = (i < 60 ? i + 0.5 : 119.5 - i) * end / 60;
        pending = { t, at: now(), final: i === 119 };
        if (!drawing) void drain().catch(reject);
        else if (drag === 'ahead') { window.__filmEditor.prepareScrub(t); calls++; }
      }
      await done;
      const p95 = a => +a.sort((a,b) => a-b)[Math.ceil(a.length * .95) - 1].toFixed(2);
      return { rows: [{ name: drag, input: 120, drawn: gaps.length, missing, overlap: calls,
        elapsed: Math.round(last - start), gap95: p95(gaps), latency95: p95(latencies) }] };
    }
    const dense = Array.from({ length: 240 }, (_, i) => 0.14 + i / 120);
    const shuttle = Array.from({ length: 90 }, (_, i) => 0.1 + (i < 45 ? i : 89 - i) * end / 46);
    for (const [name, times] of [['jumps', jumps], ['scrub', dense], ['shuttle', shuttle]]) {
      const samples = [];
      let awake = 0, missing = 0;
      for (const t of times) {
        const before = now();
        const result = await watch(t, null, { scrub: true });
        samples.push(now() - before);
        awake = Math.max(awake, clips.filter((c) => c.awake).length);
        if (result !== true || clips.some((c) => c.at <= t && t < c.end && (!c.seen || c.el.error || c.el.readyState < 2))) missing++;
      }
      samples.sort((a, b) => a - b);
      rows.push({ name, n: samples.length, mean: samples.reduce((a, b) => a + b, 0) / samples.length,
        p50: samples[Math.floor(samples.length / 2)], p95: samples[Math.ceil(samples.length * 0.95) - 1], awake, missing });
    }
    const active = clips.find((c) => c.awake && c.el.videoWidth);
    if (!active || Math.min(active.el.videoWidth, active.el.videoHeight) !== 720) throw new Error('Proxy not active');
    await watch(0.12);
    // HTMLVideoElement counters can span earlier seeks and reset on a new source.
    const counts = new Map();
    let decoded = 0, dropped = 0;
    function sample() {
      for (const c of clips) {
        const v = c.el, prev = counts.get(v);
        const { totalVideoFrames: n, droppedVideoFrames: d } = v.getVideoPlaybackQuality();
        if (prev && c.awake && c.seen) {
          decoded += n >= prev.n ? n - prev.n : n;
          dropped += d >= prev.d ? d - prev.d : d;
        }
        counts.set(v, { n, d });
      }
    }
    sample();
    const started = now();
    let calls = 0, late = 0, worst = 0, last = started;
    while (now() - started < Math.min(end * 1000 - 200, 10000)) {
      await new Promise((done) => requestAnimationFrame(done));
      const at = now(), t = 0.12 + (at - started) / 1000;
      worst = Math.max(worst, at - last);
      last = at;
      if (!await watch(t, { now: t, rate: 1 })) late++;
      sample();
      calls++;
    }
    return { rows, playback: { calls, late, worst, decoded, dropped } };
  }, process.argv.includes('--ahead') ? 'ahead' : process.argv.includes('--serial') ? 'serial' : null);
  if (errors.length) throw new Error(errors.join('\n'));
  console.log(JSON.stringify(results));
  if (results.rows.some(({ missing }) => missing)) process.exitCode = 1;
} finally { await browser?.close(); await site.close(); }

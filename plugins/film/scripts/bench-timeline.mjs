// Run with node plugins/film/scripts/bench-timeline.mjs [clip count].
// Time the film's actual frame calls in headless Chromium. No vsync, decoding, screenshots or encoding.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { open } from '../lib/shared.mjs';

const count = Number(process.argv[2] ?? 2000);
assert.ok(Number.isInteger(count) && count >= 1 && count <= 20000);
const dir = mkdtempSync(join(tmpdir(), 'of-timeline-bench-'));
try {
  const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23);
  const cues = Array.from({ length: count * 4 }, (_, i) =>
    `${stamp(i / 2)} --> ${stamp((i + 1) / 2)}\nCaption ${i}\n`);
  writeFileSync(join(dir, 'text.vtt'), 'WEBVTT\n\n' + cues.join('\n'));
  writeFileSync(join(dir, 'still.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="green"/></svg>');
  const clips = Array.from({ length: count }, (_, i) => `<img id="s${i}" src="still.svg#t=0,2" at="${2 * i}">`);
  writeFileSync(join(dir, 'film.html'), `<!doctype html><meta name="viewport" content="width=320,height=180">
    <section><track kind="captions" src="text.vtt"></section>
    <section>${clips.join('\n')}</section>`);
  const session = await open(dir);
  try {
    const results = await session.film.page.evaluate(async (n) => {
      const editor = window.__filmEditor;
      const now = window.filmHost.now;
      const rows = [];
      for (const mode of ['play', 'scrub', 'exact']) {
        const times = [];
        for (let batch = -3; batch < 25; batch++) {
          const start = now();
          let t;
          for (let i = 0; i < 60; i++) {
            const j = (batch + 3) * 60 + i;
            t = mode === 'scrub' ? ((j * 997) % n) * 2 + 0.125 : (j % (60 * n)) / 30;
            if (mode === 'exact') await window.film.frame(t);
            else if (mode === 'play') await editor.watch(t, { rate: 1, now: t });
            else await editor.watch(t, null, { scrub: true });
          }
          if (batch >= 0) times.push((now() - start) / 60);
          const shown = editor.stage.clips().filter((c) => c.seen);
          if (shown.length !== 1 || shown[0].id !== 's' + Math.floor(t / 2)
            || document.querySelector('[data-film-captions]').textContent.trim() !== 'Caption ' + Math.floor(t * 2)) {
            throw new Error(`Wrong picture or caption at ${t} during ${mode}`);
          }
        }
        times.sort((a, b) => a - b);
        rows.push({ mode, clips: n, cues: 4 * n, medianMs: +times[12].toFixed(4), p95Ms: +times[23].toFixed(4) });
      }
      return rows;
    }, count);
    console.table(results);
  } finally { await session.close(); }
} finally { rmSync(dir, { recursive: true, force: true }); }

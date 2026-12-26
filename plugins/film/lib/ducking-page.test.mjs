import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { speechIn } from 'openfilm/kernel/speech';
import { HOST_FLAG, folderFiles, launch, listenLocal } from './host.mjs';
import { open } from './shared.mjs';
import { filmHtml, levelAt } from './film-doc.mjs';

const RATE = 48_000;
const available = ['ffmpeg', 'ffprobe'].every((cmd) => spawnSync(cmd, ['-version'], { windowsHide: true }).status === 0);
/** A mono WAV of `at(t)`. */
function wav(seconds, at) {
  const n = seconds * RATE, data = Buffer.alloc(44 + n * 2);
  data.write('RIFF', 0); data.writeUInt32LE(36 + n * 2, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(RATE, 24); data.writeUInt32LE(RATE * 2, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, at(i / RATE))) * 32767), 44 + i * 2);
  return data;
}
/** What a voice is to the ear that looks for one: a low note with its vowels' harmonics, at the pace of syllables; from 1 to 3 s and from 5 to 7. */
const HARMONICS = [[140, 1], [280, 0.7], [420, 0.6], [560, 0.8], [700, 0.7], [980, 0.4], [1120, 0.3], [2240, 0.2]];
const says = (t) => ((t > 1 && t < 3) || (t > 5 && t < 7) ? 0.175 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t)) * HARMONICS.reduce((n, [hz, a]) => n + a * Math.sin(2 * Math.PI * hz * t), 0) : 0);
const film = (at, duck = 20) => ({ stage: { w: 320, h: 180 }, tracks: [
  { clips: [{ id: 'line', src: 'line.wav', at }] },
  { clips: [{ id: 'bed', src: 'bed.wav', ...(duck ? { overrides: [{ audio: { duck } }] } : {}) }] },
] });
const near = (spans, wanted) => {
  assert.equal(spans.length, wanted.length, JSON.stringify(spans));
  spans.forEach((span, i) => span.forEach((v, k) => assert.ok(Math.abs(v - wanted[i][k]) < 0.25, JSON.stringify(spans))));
};
/** Where the bed is down, to a tenth of a second. */
const down = (levels) => {
  const spans = [];
  for (let i = 0; i <= 200; i++) {
    if (levelAt(levels, i / 10) > 0.11) continue;
    const last = spans.at(-1);
    if (last && i / 10 - last[1] < 0.15) last[1] = i / 10; else spans.push([i / 10, i / 10]);
  }
  return spans;
};

test('music gives way to speech where it is on the film, and to where it is moved', { skip: !available && 'no FFmpeg', timeout: 90_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-duck-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'line.wav'), wav(9, says));
  writeFileSync(join(dir, 'bed.wav'), wav(20, (x) => 0.2 * Math.sin(2 * Math.PI * 277 * x)));
  near(await speechIn(dir, join(dir, 'line.wav'), { ranges: [[0, 9]] }), [[1, 3], [5, 7]]);
  assert.deepEqual(await speechIn(dir, join(dir, 'bed.wav'), { ranges: [[4, 5]], stream: 3 }), [], 'a sound that is not there has none');
  writeFileSync(join(dir, 'film.html'), filmHtml(film(2)));

  const s = await open(dir);
  const bed = () => s.film.page.evaluate(() => window.__filmSounds().find((x) => x.clip === 'bed'));
  try {
    const heard = await bed();
    near(down(heard.levels), [[3, 5], [7, 9]]);
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), film(8)), true);
    near(down((await bed()).levels), [[9, 11], [13, 15]]);
    assert.equal(await s.film.page.evaluate((v) => window.__filmEditor.update(v), film(8, 0)), true);
    assert.equal((await bed()).levels, undefined);
  } finally { await s.close(); }

  /* a person watching: the film is up at once, and its sounds are told again when it is known where someone speaks */
  rmSync(join(dir, '.openfilm'), { recursive: true, force: true });
  writeFileSync(join(dir, 'other.wav'), wav(9, says));
  const watched = film(2);
  watched.tracks[0].clips[0].src = 'other.wav';
  writeFileSync(join(dir, 'film.html'), filmHtml(watched));
  const files = folderFiles(dir, { timelineInject: `<script>${HOST_FLAG}window.filmHost.studioPreview=true;</script>` });
  const server = createServer((req, res) => { const url = new URL(req.url, 'http://x'); if (!files(req, res, url.pathname, url.searchParams)) res.writeHead(404).end(); });
  await listenLocal(server);
  const { port } = server.address();
  const browser = await launch();
  try {
    const page = await browser.newPage();
    let release;
    const held = new Promise((done) => { release = done; });
    await page.route('**/__film/speech**', async (route) => { await held; await route.continue(); });
    await page.goto(`http://127.0.0.1:${port}/film.html`);
    await page.waitForFunction(() => window.film);
    await page.evaluate(async () => { await window.film.ready; window.told = new Promise((done) => { window.__filmEditor.heard = () => done(window.__filmSounds()); }); });
    assert.equal(await page.evaluate(() => window.__filmSounds().find((x) => x.clip === 'bed').levels), undefined);
    release();
    near(down((await page.evaluate(() => window.told)).find((x) => x.clip === 'bed').levels), [[3, 5], [7, 9]]);
  } finally { await browser.close(); server.closeAllConnections(); server.close(); }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captionsLeftOut, createExports } from './exports.mjs';
import { filmHtml, readFilmFile } from '../lib/film-doc.mjs';

const film = filmHtml({ stage: { w: 640, h: 360 }, tracks: [
  { clips: [], captions: { src: 'captions/en.vtt', srclang: 'en' } },
  { clips: [{ id: 'c0', src: 'assets/clip.mp4', at: 0 }] },
  { clips: [], hidden: true, captions: { src: 'captions/draft.vtt' } },
] });

test('a video without its captions in the picture renders the film with its caption tracks hidden, nothing else changed', () => {
  const out = captionsLeftOut(film);
  const { doc } = readFilmFile(out);
  assert.deepEqual(doc.tracks.map((t) => Boolean(t.hidden)), [true, false, true]);
  /* the rest of the file as it was: only the caption track's section says it is hidden now */
  const before = film.split('\n'), after = out.split('\n');
  assert.equal(after.length, before.length);
  assert.deepEqual(after.filter((line, i) => line !== before[i]), ['<section hidden>']);
  /* one with no caption track shown is rendered as it is */
  assert.equal(captionsLeftOut(out), out);
  const plain = filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'c0', src: 'assets/clip.mp4', at: 0 }] }] });
  assert.equal(captionsLeftOut(plain), plain);
  assert.equal(captionsLeftOut('not a film'), 'not a film');
});

test('captions: false is asked of a whole film\'s video, as true or false', () => {
  const exports = createExports();
  const project = { id: 'p', name: 'p', path: '/nowhere/p' };
  assert.throws(() => exports.start(project, { kind: 'video', captions: 'no' }), /captions: true, or false/);
  assert.throws(() => exports.start(project, { kind: 'video', captions: false, clip: 'c0' }), /captions: for the whole film/);
});

test('single and batched video exports hide the requested picture captions and keep their original sidecar cues', {
  skip: spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0 && 'no ffmpeg', timeout: 120_000,
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-subtitle-picture-'));
  const previousHome = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(root, 'state');
  const project = { id: 'caption-picture', path: root, name: 'Captions' };
  let settle;
  const ended = new Promise((resolve) => { settle = resolve; });
  const completed = [];
  const queue = createExports({ onChange(job) {
    if (['done', 'failed', 'cancelled'].includes(job.status) && !completed.some((other) => other.id === job.id)) {
      completed.push(job);
      if (completed.length === 3) settle();
    }
  } });
  try {
    writeFileSync(join(root, 'black.html'), '<body style="margin:0;background:#4060a0"><script>window.film={width:320,height:180,duration:1,frame(){}}</script>');
    writeFileSync(join(root, 'words.vtt'), 'WEBVTT\n\n00:00:00.250 --> 00:00:00.750\nVISIBLE CAPTION\n\n00:00:00.750 --> 00:00:01.000\n<i></i>\n');
    writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [], captions: { src: 'words.vtt', srclang: 'en' } },
      { clips: [{ id: 'black', src: 'black.html', time: [0, 1] }] },
    ] }));
    const base = { kind: 'video', codec: 'h264', fps: 4, hardware: false, audio: false };
    const single = queue.start(project, { ...base, name: 'single', captions: false, sidecar: 'vtt' }, { folder: root });
    const [shown, clean] = queue.startAll(project, { folder: root, jobs: [
      { ...base, name: 'shown', captions: true },
      { ...base, name: 'clean', captions: false, sidecar: 'srt' },
    ] });
    await ended;
    for (const id of [single.id, shown.id, clean.id]) {
      const job = completed.find((item) => item.id === id);
      assert.equal(job.status, 'done', job.error);
      const raw = execFileSync('ffmpeg', ['-v', 'error', '-threads', '1', '-i', job.out, '-frames:v', '4', '-pix_fmt', 'gray', '-f', 'rawvideo', '-']);
      assert.equal(raw.length, 4 * 320 * 180);
      const counts = [0, 1, 2, 3].map((n) => raw.subarray(n * 320 * 180, (n + 1) * 320 * 180).reduce((total, code) => total + Number(code > 150), 0));
      const first = raw.subarray(0, 320 * 180);
      const last = raw.subarray(3 * 320 * 180);
      const emptyChanges = first.reduce((count, value, i) => count + Number(Math.abs(value - last[i]) > 32), 0);
      assert.equal(emptyChanges, 0, 'the blank final cue draws no box');
      if (id === shown.id) {
        assert.ok(counts[1] > 20 && counts[2] > 20, String(counts));
        assert.equal(counts[0] + counts[3], 0);
      } else {
        assert.deepEqual(counts, [0, 0, 0, 0]);
        const sidecar = job.outputs.find((file) => file.endsWith(id === single.id ? '.vtt' : '.srt'));
        assert.match(readFileSync(sidecar, 'utf8'), /00:00:00[.,]250 --> 00:00:00[.,]750\nVISIBLE CAPTION/);
      }
    }
  } finally {
    await queue.stopAll();
    if (previousHome === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = previousHome;
    rmSync(root, { recursive: true, force: true });
  }
});

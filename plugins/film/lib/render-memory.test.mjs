import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from './film-doc.mjs';
import { render } from './render.mjs';
import { chunkFolder } from './render-resume.mjs';

const GB = 2 ** 30;
const ffmpeg = { skip: (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return false; } catch { return 'no ffmpeg'; } })(), timeout: 300_000 };
/* a page that writes each frame's number in it, as eleven boxes lit or not, and the numbers read back from a movie of it */
const counting = (seconds) => `<!doctype html><body style="margin:0;background:#000"><script>
  const boxes = Array.from({ length: 11 }, (_, i) => Object.assign(document.body.appendChild(document.createElement('i')), { style: \`position:absolute;top:0;left:\${i * 16}px;width:16px;height:90px\` }));
  window.film = { duration: ${seconds}, width: 176, height: 90, async frame(t) {
    const n = Math.round(t * 30);
    boxes.forEach((box, i) => { box.style.background = (n >> i) & 1 ? '#fff' : '#000'; });
    await new Promise((r) => setTimeout(r, 4));
  } };</script>`;
const numbers = (file) => {
  const lit = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-an', '-vf', 'scale=11:1:flags=area,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 2 ** 26 });
  return Array.from({ length: lit.length / 11 }, (_, f) => lit.subarray(f * 11, f * 11 + 11).reduce((n, v, i) => n + (v > 127 ? 2 ** i : 0), 0));
};

test('Auto draws with fewer browsers while memory is short and with more once it is back, every frame there once', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-memory-'));
  try {
    writeFileSync(join(dir, 'index.html'), counting(60));
    let available = 32 * GB;
    const machine = () => ({ cores: 8, efficiencyCores: 0, physical: available, available });
    /** @type {number[]} */
    const browsers = [];
    const { out, workerLimitUsed } = await render([dir], { out: join(dir, 'followed.mp4'), hardware: false, growAfterMs: 300, machine,
      onWorkerLimit: (n) => {
        browsers.push(n);
        /* other apps have taken the memory (below): they let go of it once one browser is left */
        if (n === 1) available = 32 * GB;
      },
      onProgress: (done) => { if (done >= 60 && !browsers.includes(1)) available = GB / 2; } });
    assert.deepEqual(browsers, [4, 3, 2, 1, 2, 3], 'down to one, never none, then up past half of what the processor takes');
    assert.equal(workerLimitUsed, 4);
    assert.deepEqual(numbers(out), Array.from({ length: 1800 }, (_, f) => f));

    available = GB / 2;
    /** @type {number[]} */
    const told = [];
    await render([dir, '0-9'], { out: join(dir, 'asked.mp4'), hardware: false, workers: 2, growAfterMs: 10, machine, onWorkerLimit: (n) => told.push(n), onProgress() {} });
    assert.deepEqual(told, [2], 'as many as asked for, whatever the memory');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a render that failed goes on with fewer browsers from every chunk it finished, and says how far it got', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-goes-on-'));
  const machine = () => ({ cores: 8, efficiencyCores: 0, physical: 32 * GB, available: 32 * GB });
  /* footage under a title that changes ten times a second: drawn when several browsers share it, composed when one would
     draw it alone, the film cut otherwise */
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'shot.mp4')]);
    writeFileSync(join(dir, 'title.html'), `<!doctype html><body style="margin:0;background:transparent;color:#fff"><p id="n"></p><script>window.film = { duration: 8, width: 320, height: 180,
      frame(t) { document.getElementById('n').textContent = Math.floor(t * 10 + 1e-6); } };</script>`);
    const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'title', src: 'title.html', at: 0, time: [0, 8] }] }, { clips: [{ id: 'shot', src: 'shot.mp4', time: [0, 8], volume: 0 }] },
    ] });
    writeFileSync(join(dir, 'film.html'), timeline);
    const out = join(dir, 'film.mp4');
    const folder = chunkFolder(join(dir, '.openfilm', 'cache', 'render'), out);
    const opts = { out, hardware: false, metal: false, machine, timeline };
    let kept = 0;
    const onKept = (n, where) => { assert.ok(n >= kept && where === folder); kept = n; };
    await assert.rejects(render([dir], { ...opts, onKept, onProgress() { if (kept >= 90) throw new Error('the browser drawing the page closed'); } }), /browser drawing the page closed/);
    assert.ok(kept >= 90 && kept < 240, `${kept} frames kept`);

    const before = kept;
    const told = [];
    const rest = await render([dir], { ...opts, startWith: 1, onKept, onWorkerLimit: (n) => told.push(n), onProgress(done) { told.push(done); } });
    assert.equal(told[0], 1, 'half the browsers');
    assert.ok(told[1] >= before && told[1] % 30 === 0, `goes on from frame ${told[1]}, ${before} kept`);
    assert.equal(kept, 240);
    assert.ok(rest.lines.some((l) => l.includes(`${before / 30} of 8 chunks were drawn by a render that stopped`)), rest.lines.join('\n'));
    assert.equal(existsSync(folder), false);

    const alone = await render([dir], { ...opts, out: join(dir, 'alone.mp4'), startWith: 1, onProgress() {} });
    if (process.platform === 'darwin') assert.equal(alone.composed, 240, 'the film one browser would have composed');
    assert.equal(Number(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', rest.out], { encoding: 'utf8' })), 240);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

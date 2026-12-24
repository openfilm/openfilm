import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { firstFrame } from 'openfilm/kernel/seekable';
import { filmHtml } from './film-doc.mjs';
import { FilmPage, folderFiles, launch, listenLocal, serve } from './host.mjs';

const x265 = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8', windowsHide: true }).stdout?.includes('libx265');
const ff = (args, input) => execFileSync('ffmpeg', ['-v', 'error', ...args], { input, windowsHide: true, maxBuffer: 1 << 26 });
/** How many bytes a <video> is told the clip has. */
async function told(files) {
  const server = createServer((req, res) => files(req, res, req.url)), port = await listenLocal(server);
  const answer = await fetch(`http://127.0.0.1:${port}/clip.mp4`, { headers: { 'sec-fetch-dest': 'video', range: 'bytes=0-0' } });
  await answer.arrayBuffer();
  server.close();
  return Number(answer.headers.get('content-range').split('/')[1]);
}

/* Every picture says its number: eight fields across its top, white for a bit that is set. A key frame every 20, with
   three pictures before it that a player shows as the key frame itself when it starts there (openfilm/kernel/open-gop) */
for (const [groups, front] of [['open', true], ['open', false], ['closed', true]]) {
  test(`a film draws every picture of HEVC in ${groups} groups, its index ${front ? 'before' : 'after'} the pictures`, { skip: !x265 && 'requires libx265', timeout: 90_000 }, async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'of-open-gop-'));
    const site = await serve(dir), browser = await launch();
    t.after(async () => { await browser.close(); await site.close(); rmSync(dir, { recursive: true, force: true }); });
    ff(['-f', 'lavfi', '-i', 'color=gray:s=640x360:r=30:d=2', '-vf', "format=yuv420p,geq=lum='if(lt(Y,80),if(gte(mod(floor(N/pow(2,floor(X/80))),2),1),235,16),128)':cb=128:cr=128",
      '-c:v', 'libx265', '-preset', 'ultrafast', '-crf', '12', '-x265-params', `log-level=error:keyint=20:min-keyint=20:scenecut=0:open-gop=${groups === 'open' ? 1 : 0}:bframes=3:b-adapt=0`,
      '-tag:v', 'hvc1', ...(front ? ['-movflags', '+faststart'] : []), join(dir, 'clip.mp4')]);
    /* Studio's preview, dragged through, has the file as it is: it would wait for a group more around each key frame */
    const { size } = statSync(join(dir, 'clip.mp4'));
    assert.deepEqual([await told(folderFiles(dir)), await told(folderFiles(dir, { everyPicture: true })) > size], [size, groups === 'open']);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ src: 'clip.mp4', time: [0, 2] }] }] }));
    const blank = await browser.newPage();
    await blank.goto(`${site.url}/film.html`);
    if (!await blank.evaluate(firstFrame, `${site.url}/clip.mp4`)) return t.skip('this browser plays no HEVC');
    await blank.close();
    const film = await FilmPage.open(browser, site.url, 'film.html');
    /* one after another past both key frames, then from anywhere to the pictures before them */
    const wanted = [16, 17, 18, 19, 20, 21, 36, 37, 38, 39, 40, 41, 18, 3, 39, 20, 17, 55, 38, 19], shots = [];
    for (const n of wanted) { await film.seek(n / 30); shots.push(await film.capture()); }
    const fields = ff(['-f', 'image2pipe', '-c:v', 'png', '-i', '-', '-vf', 'crop=iw:ih*2/9:0:0,scale=8:1:flags=area,format=gray', '-f', 'rawvideo', '-'], Buffer.concat(shots));
    assert.deepEqual(wanted.map((_, i) => [...fields.subarray(8 * i, 8 * i + 8)].reduce((n, level, bit) => n + (level > 125 ? 2 ** bit : 0), 0)), wanted);
  });
}

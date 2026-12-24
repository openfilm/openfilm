import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { FilmPage, serve, launch } from './host.mjs';
import { filmHtml } from './film-doc.mjs';

/* The line around a cutout, measured on shapes whose edge is known, and the effects of still pictures in a film: what
   needs no model, so it runs everywhere. */

const home = mkdtempSync(join(tmpdir(), 'of-outline-home-'));
process.env.OPENFILM_HOME = home;
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
let root, site, browser;
before(async () => {
  root = mkdtempSync(join(tmpdir(), 'of-outline-'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><body>Outline</body>');
  site = await serve(root);
  browser = await launch();
});
after(async () => {
  await browser?.close();
  await site?.close();
  await quitStudio(home);
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

test('the line follows the silhouette: as wide and as far off as it says at any size, solid, dashed or glowing', { timeout: 60_000 }, async () => {
  const page = await browser.newPage();
  await page.goto(site.url + '/index.html');
  const runs = await page.evaluate(async () => {
    const { outlined } = await import('/__film/vision-outline.mjs');
    /* a disc with a hole, a speck of a matte, and somebody the picture's lower edge cuts off; parts of the height */
    const subject = (k) => {
      const ctx = new OffscreenCanvas(960 * k, 640 * k).getContext('2d');
      ctx.scale(k, k);
      ctx.fillStyle = '#0000ff';
      ctx.beginPath();
      ctx.arc(300, 300, 160, 0, 2 * Math.PI);
      ctx.moveTo(370, 300);
      ctx.arc(300, 300, 70, 0, 2 * Math.PI, true);
      ctx.fill();
      ctx.fillRect(700, 400, 120, 240);
      ctx.fillRect(560, 60, 6, 6);
      return ctx.canvas.transferToImageBitmap();
    };
    const line = (settings, { k = 1, ...o } = {}) => {
      const t0 = performance.now(), bitmap = outlined(subject(k), { outlineColor: '#ff0000', ...settings }, o), ms = performance.now() - t0;
      const ctx = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      const { data, width } = ctx.getImageData(0, 0, 960 * k, 640 * k);
      const at = (x, y) => [...data.subarray((Math.round(y * k) * width + Math.round(x * k)) * 4, (Math.round(y * k) * width + Math.round(x * k)) * 4 + 4)];
      const red = ([r, , b, a]) => (r > b ? a / 255 : 0);
      /* outward from the disc's middle, in all directions: where the line starts and how wide it is, px of 640 */
      const rays = [], ring = [];
      for (let turn = 0; turn < 360; turn += 5) {
        const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
        let from = null, wide = 0, hollow = 0;
        for (let r = 150; r < 260; r += .5) {
          const p = at(300 + r * c, 300 + r * s);
          if (red(p) > .5) { from ??= r; wide += .5; } else if (from == null && p[3] < 128) hollow += .5;
        }
        rays.push({ from: from == null ? null : from - 160, wide, hollow });
      }
      const middle = 160 + ((settings.outlineOffset ?? 0) + settings.outline / 2) * .05 * 640;
      for (let turn = 0; turn < 720; turn++) ring.push(red(at(300 + middle * Math.cos((turn * Math.PI) / 360), 300 + middle * Math.sin((turn * Math.PI) / 360))) > .5);
      const out = (n) => 160 + n * settings.outline * .05 * 640;
      return {
        ms, rays, ring, subject: at(300, 185), hole: at(300, 300), inner: red(at(300, 300 + 70 - 5)), far: at(20, 20),
        light: [.1, .5, 1, 2, 4].map((n) => red(at(300 - out(n), 300))),
        speck: Math.max(...[-14, -9, 15, 20].map((d) => red(at(563 + d, 63)))),
        cut: { side: red(at(695, 560)), top: red(at(760, 395)), under: at(760, 637), foot: red(at(690, 637)) },
      };
    };
    const solid = { outline: .5 };
    return {
      solid: line(solid), large: line(solid, { k: 3 }), draft: line(solid, { draft: true }), off: line({ ...solid, outlineOffset: .5 }),
      thin: line({ outline: .05 }), wide: line({ outline: 1 }),
      dashed: line({ ...solid, outlineStyle: 'dashed' }), apart: line({ ...solid, outlineStyle: 'dashed', outlineOffset: .5 }), glow: line({ ...solid, outlineStyle: 'glow' }),
    };
  });
  const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
  for (const [name, width, gap] of [['solid', 16, 0], ['large', 16, 0], ['draft', 16, 0], ['off', 16, 16], ['wide', 32, 0]]) {
    const { rays } = runs[name];
    for (const { from, wide } of rays) {
      assert.ok(from != null && Math.abs(from - gap) < 3, `${name}: the line starts ${from} px from the edge, ${gap} wanted`);
      assert.ok(Math.abs(wide - width) < 3.5, `${name}: ${wide} px wide, ${width} wanted`);
    }
    assert.ok(Math.abs(middle(rays.map((ray) => ray.wide)) - width) < 2, `${name}: ${middle(rays.map((ray) => ray.wide))} px wide`);
    assert.ok(rays.every((ray) => (gap ? ray.hollow > gap - 5 : ray.hollow < 1)), `${name}: ${gap ? 'clear' : 'nothing clear'} between them`);
  }
  assert.ok(runs.thin.rays.every(({ wide }) => wide > .5 && wide < 5), 'the thinnest line is still one');
  for (const [name, run] of Object.entries(runs)) {
    assert.deepEqual(run.subject, [0, 0, 255, 255], `${name}: the subject itself is not painted over`);
    assert.equal(run.far[3], 0, `${name}: nothing far from it`);
    assert.ok(run.speck < .1, `${name}: a speck of the matte gets no line`);
    if (name === 'glow') continue;
    assert.deepEqual(run.cut.under, [0, 0, 255, 255], `${name}: no line along the picture's edge`);
  }
  const { solid } = runs;
  assert.ok(solid.inner > .9 && solid.hole[3] === 0, 'the hole has its line and stays clear');
  assert.ok(solid.cut.side > .9 && solid.cut.top > .9 && solid.cut.foot > .9, `around who is cut off, down to the edge: ${JSON.stringify(solid.cut)}`);
  for (const name of ['dashed', 'apart']) {
    const { ring } = runs[name], start = ring.findIndex((on, i) => on && !ring.at(i - 1)), turned = [...ring.slice(start), ...ring.slice(0, start)];
    const runsOf = [];
    for (const on of turned) if (runsOf.at(-1)?.on === on) runsOf.at(-1).n++; else runsOf.push({ on, n: 1 });
    const dashes = runsOf.filter((one) => one.on).map((one) => one.n), gaps = runsOf.filter((one) => !one.on).map((one) => one.n);
    assert.ok(dashes.length >= 12 && dashes.length === gaps.length, `${name}: ${dashes.length} dashes`);
    assert.ok(Math.max(...dashes) < 1.35 * Math.min(...dashes) && Math.max(...gaps) < 1.6 * Math.min(...gaps), `${name}: none is cut short: ${dashes} | ${gaps}`);
  }
  const { light } = runs.glow;
  assert.ok(light[0] > .6 && light.every((v, i) => !i || v <= light[i - 1] + .02) && light[1] > .3 && light[4] < .05, `the light falls off: ${light}`);
  await page.close();
});

/** A JPEG taken with the camera turned: its picture is stored lying down, and EXIF says which way is up. */
function turned(file) {
  const jpeg = readFileSync(file);
  const tiff = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]), head = Buffer.from([0xff, 0xe1, 0, body.length + 2]);
  writeFileSync(file, Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)]));
}

test('a still is cut out, outlined and shaped as footage is: live, while a slider moves, exactly and in the export', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = join(root, 'stills');
  mkdirSync(dir);
  const make = (filter, ...out) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', filter, ...out]);
  const disc = (x) => `geq=r='if(lt(hypot(X-${x},Y-90),40),255,0)':g='if(lt(hypot(X-${x},Y-90),40),0,255)':b=0`;
  make(`color=black:s=320x180,format=rgb24,${disc(160)}`, '-frames:v', '1', join(dir, 'disc.png'));
  /* a moving picture: the disc on the left for half a second, then on the right */
  make(`color=black:s=320x180:r=2:d=1,format=rgb24,geq=r='if(lt(hypot(X-if(N,240,80),Y-90),40),255,0)':g='if(lt(hypot(X-if(N,240,80),Y-90),40),0,255)':b=0`, '-loop', '0', join(dir, 'moving.gif'));
  /* red over blue as it is seen, stored lying on its side */
  make("color=black:s=180x320,format=rgb24,geq=r='if(lt(X,90),255,0)':g=0:b='if(lt(X,90),0,255)'", '-frames:v', '1', '-q:v', '1', join(dir, 'camera.jpg'));
  turned(join(dir, 'camera.jpg'));
  /* half clear already */
  make("color=black:s=320x180,format=rgba,geq=r=255:g=255:b=0:a='if(lt(X,160),255,0)'", '-frames:v', '1', join(dir, 'clear.png'));
  writeFileSync(join(dir, 'back.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><path fill="#808080" d="M0 0h320v180H0z"/></svg>');
  const key = '--of-cutout: 1; --of-cutout-mode: 3; --of-cutout-color: #00ff00; --of-cutout-outline: 1; --of-cutout-outline-color: #0000ff';
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [
      { id: 'disc', src: 'disc.png', time: [0, 2], style: key }, { id: 'moving', src: 'moving.gif', at: 2, time: [0, 2], style: key },
      { id: 'camera', src: 'camera.jpg', at: 4, time: [0, 2], style: '--of-body-zoom: 0.01' }, { id: 'clear', src: 'clear.png', at: 6, time: [0, 2], style: '--of-body-zoom: 0.01' },
    ] },
    { clips: [{ id: 'back', src: 'back.svg', time: [0, 8] }] },
  ] }));
  const film = await FilmPage.open(browser, site.url, 'stills/film.html');
  const errors = [];
  film.page.on('pageerror', (error) => errors.push(error.message));
  const colors = async (points) => {
    const png = (await film.capture({ format: 'png' })).toString('base64');
    return film.page.evaluate(async ({ png, points }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const ctx = new OffscreenCanvas(image.naturalWidth, image.naturalHeight).getContext('2d');
      ctx.drawImage(image, 0, 0);
      return points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3));
    }, { png, points });
  };
  const like = (got, want, what) => assert.ok(got.every((v, i) => Math.abs(v - want[i]) < 40), `${what}: ${got}, ${want} wanted`);
  const RED = [255, 0, 0], BLUE = [0, 0, 255], GREY = [128, 128, 128], YELLOW = [255, 255, 0];
  /* the line is 9 px wide around a disc of 40 */
  const around = (x) => [[x, 90], [x, 90 - 45], [x, 90 - 60], [x - 70, 90]];
  const seen = async (x, what) => { const [middle, line, over, beside] = await colors(around(x)); like(middle, RED, what); like(line, BLUE, `${what}: its line`); like(over, GREY, `${what}: over it`); like(beside, GREY, `${what}: beside it`); };
  await film.seek(.5, { timeoutMs: 60_000 });
  await seen(160, 'a still, exactly');
  const pixels = (id) => film.page.evaluate((id) => { const c = document.querySelector(`[data-film-vision="${id}"]`); return [...c.getContext('2d').getImageData(0, 0, c.width, c.height).data]; }, id);
  const exact = await pixels('disc');
  /* watched: the same picture, made once for all the frames it is on */
  const live = await film.page.evaluate(async () => {
    const { stage, watch } = window.__filmEditor, wait = (ms) => new Promise((done) => setTimeout(done, ms));
    await watch(.6);
    for (let i = 0; i < 100 && (stage.vision('disc').refining || stage.vision('disc').phase !== 'ready'); i++) await wait(50);
    const frames = stage.vision('disc').frames;
    await watch(.7);
    await wait(300);
    return { state: stage.vision('disc'), again: stage.vision('disc').frames - frames };
  });
  assert.equal(live.state.phase, 'ready');
  assert.equal(live.again, 0, 'a still that stays is not drawn again');
  assert.deepEqual(await pixels('disc'), exact, 'live and exact are the same picture');
  /* a slider moving: its values are drawn as they come, and the last one stands */
  const dragged = await film.page.evaluate(async (key) => {
    const { stage } = window.__filmEditor, wait = (ms) => new Promise((done) => setTimeout(done, ms)), before = stage.vision('disc').frames;
    for (let i = 30; i >= 0; i--) { stage.look('disc', key.replace('outline: 1', `outline: ${i / 30}`)); await wait(16); }
    const during = stage.vision('disc').frames - before;
    await wait(300);
    return during;
  }, key);
  assert.ok(dragged >= 5, `${dragged} pictures drawn during a drag of half a second`);
  like((await colors([[160, 45]]))[0], GREY, 'the line dragged to nothing');
  await film.page.evaluate(() => window.__filmEditor.stage.look('disc', ''));
  assert.equal(await film.page.locator('[data-film-vision="disc"]').count(), 0);
  like((await colors([[20, 20]]))[0], [0, 255, 0], 'without its effects the picture is as it was');
  await film.seek(2.2, { timeoutMs: 60_000 });
  await seen(80, "a moving picture's first");
  await film.seek(2.7, { timeoutMs: 60_000 });
  await seen(240, "a moving picture's second");
  await film.seek(2.3, { timeoutMs: 60_000 });
  await seen(80, 'and back');
  await film.seek(5, { timeoutMs: 60_000 });
  const [above, below] = await colors([[160, 30], [160, 150]]);
  like(above, RED, 'a turned photo stands upright');
  like(below, BLUE, 'a turned photo stands upright');
  await film.seek(7, { timeoutMs: 60_000 });
  const [full, clear] = await colors([[60, 90], [260, 90]]);
  like(full, YELLOW, 'a clear picture');
  like(clear, GREY, 'what was clear in a picture stays clear');
  assert.deepEqual(errors, []);
  await film.close();
  /* the file written */
  const out = join(dir, 'still.mp4');
  mkdirSync(join(dir, '.openfilm'), { recursive: true });
  writeFileSync(join(dir, '.openfilm', 'opened'), '');
  const bin = fileURLToPath(new URL('bin/openfilm.mjs', import.meta.resolve('openfilm/package.json')));
  execFileSync(process.execPath, [bin, 'film', 'render', dir, '0-0.4', '--fps', '5', '--workers', '2', '--out', out], { timeout: 90_000, stdio: 'pipe' });
  const frame = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const written = around(160).map(([x, y]) => [...frame.subarray((y * 320 + x) * 3, (y * 320 + x) * 3 + 3)]);
  written.forEach((got, i) => like(got, [RED, BLUE, GREY, GREY][i], `the export, ${around(160)[i]}`));
});

test('a still graded by a cube has its effects drawn from the graded picture, the stage behind it too', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 90_000 }, async () => {
  const dir = join(root, 'graded');
  mkdirSync(dir);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "color=black:s=320x180,format=rgb24,geq=r='if(lt(hypot(X-160,Y-90),40),255,0)':g='if(lt(hypot(X-160,Y-90),40),0,255)':b=0", '-frames:v', '1', join(dir, 'disc.png')]);
  /* red and blue changed over, green kept */
  writeFileSync(join(dir, 'swap.cube'), `LUT_3D_SIZE 2\n${Array.from({ length: 8 }, (_, i) => `${(i >> 2) & 1} ${(i >> 1) & 1} ${i & 1}`).join('\n')}\n`);
  const grade = '--of-lut: url(swap.cube)', key = `${grade}; --of-cutout: 1; --of-cutout-mode: 3; --of-cutout-color: #00ff00`;
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'disc', src: 'disc.png', time: [0, 2], style: key }, { id: 'small', src: 'disc.png', at: 2, time: [0, 2], style: `${key}; --of-fill: blur 50`, box: { x: 120, y: 60, w: 80, h: 45 } }] },
    { clips: [{ id: 'back', src: 'back.svg', time: [0, 4] }] },
  ] }));
  writeFileSync(join(dir, 'back.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><path fill="#808080" d="M0 0h320v180H0z"/></svg>');
  const film = await FilmPage.open(browser, site.url, 'graded/film.html');
  const colors = async (...points) => {
    const png = (await film.capture({ format: 'png' })).toString('base64');
    return film.page.evaluate(async ({ png, points }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const ctx = new OffscreenCanvas(image.naturalWidth, image.naturalHeight).getContext('2d');
      ctx.drawImage(image, 0, 0);
      return points.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3));
    }, { png, points });
  };
  const like = (got, want, what) => assert.ok(got.every((v, i) => Math.abs(v - want[i]) < 40), `${what}: ${got}, ${want} wanted`);
  const seen = async (middle, beside, what) => { const [a, b] = await colors([160, 90], [40, 90]); like(a, middle, what); like(b, beside, `${what}: beside it`); };
  const RED = [255, 0, 0], BLUE = [0, 0, 255], GREEN = [0, 255, 0], GREY = [128, 128, 128];
  const settled = () => film.page.evaluate(async () => {
    for (let i = 0; i < 100; i++) {
      const s = window.__filmEditor.stage.vision('disc');
      if (s.phase === 'ready' && !s.refining) return;
      await new Promise((done) => setTimeout(done, 50));
    }
  });
  await film.seek(.5, { timeoutMs: 60_000 });
  await seen(BLUE, GREY, 'exactly');
  assert.equal(await film.page.locator('[data-film-lut]').count(), 0, 'nothing of the graded picture itself is left behind it');
  await film.page.evaluate(() => window.__filmEditor.watch(.6));
  await settled();
  await seen(BLUE, GREY, 'watched');
  /* before and after */
  await film.page.evaluate(async () => { window.__filmEditor.stage.compare(true); await window.__filmEditor.watch(.6); });
  await settled();
  await seen(RED, GREY, 'its grade left off');
  await film.page.evaluate(async () => { window.__filmEditor.stage.compare(false); await window.__filmEditor.watch(.6); });
  await settled();
  await seen(BLUE, GREY, 'and on again');
  /* its cutout taken off, and put on */
  await film.page.evaluate(async (style) => { window.__filmEditor.stage.look('disc', style); await window.__filmEditor.watch(.6); }, grade);
  await seen(BLUE, GREEN, 'graded alone');
  await film.page.evaluate(async (style) => { window.__filmEditor.stage.look('disc', style); await window.__filmEditor.watch(.6); }, key);
  await settled();
  await seen(BLUE, GREY, 'cut out again');
  assert.equal(await film.page.locator('[data-film-lut]').count(), 0);
  /* a small one, the stage behind it filled with it: green around, and the graded disc's blue in the middle of the blur, never red */
  await film.seek(2.5, { timeoutMs: 60_000 });
  const [disc, , corner] = await colors([160, 82], [160, 90], [10, 10]);
  like(disc, BLUE, 'the small one');
  assert.ok(corner[1] > 120 && corner[0] < 60, `filled with its own picture: ${corner}`);
  const middle = await film.page.evaluate(() => { const c = document.querySelector('[data-film-fill="small"]'), g = c.getContext('2d'); const all = g.getImageData(0, 0, c.width, c.height).data; let r = 0, b = 0; for (let i = 0; i < all.length; i += 4) { r += all[i]; b += all[i + 2]; } return { r, b }; });
  assert.ok(middle.b > 20 * Math.max(1, middle.r), `the fill is graded too: ${JSON.stringify(middle)}`);
  await film.close();
});

/** The Studio `film render` started for itself, asked to quit before its home goes, and ended where it does not. */
async function quitStudio(folder) {
  let run;
  try { run = JSON.parse(readFileSync(join(folder, 'run.json'), 'utf8')); } catch { return; }
  await fetch(`${run.origin}/api/quit`, { method: 'POST', headers: { 'x-studio-key': run.key }, signal: AbortSignal.timeout(5000) }).catch(() => {});
  const pids = [run.supervisor, run.pid].filter(Boolean);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (const end = Date.now() + 15_000; Date.now() < end && pids.some(alive);) await new Promise((r) => setTimeout(r, 100));
  for (const pid of pids.filter(alive)) process.kill(pid, 'SIGKILL');
}

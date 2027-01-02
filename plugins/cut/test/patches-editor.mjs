// The editor open in a browser on a film of footage whose color is known, for the tests of what the inspector does to a
// picture: its fields by their keyframe rows, the playhead by its frames, film.html, and what the picture shows.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { readMotion } from '@openfilm/film/page';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

export const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
/** Four patches side by side: a gray, a red, a green, a blue. */
const PATCHES = "geq=r='if(lt(X,160),110,if(lt(X,320),170,if(lt(X,480),60,60)))':g='if(lt(X,160),110,if(lt(X,320),60,if(lt(X,480),150,70)))':b='if(lt(X,160),110,if(lt(X,320),55,if(lt(X,480),70,170)))'";

/** A video with a light speckled square of 112 px that goes over a dark speckled ground, 640 × 360 for 4 s at 25: `x`, `y`, its top left at a second `t`, as ffmpeg says it; `shake`, how far down all of the picture is then. */
function movingVideo(file, { x, y, shake = '0' }) {
  const speck = (size, from, wide, scale) => `nullsrc=s=${size}:r=25:d=0.04,format=gray,geq=lum='${from}+random(1)*${wide}',scale=${scale}:flags=neighbor,format=yuv420p,loop=99:1:0,setpts=N/25/TB`;
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `${speck('50x33', 25, 75, '800:528')}[ground];${speck('14x14', 150, 95, '112:112')}[thing];[ground][thing]overlay=x='80+${x}':y='84+${y}':eval=frame,crop=640:360:80:'84-(${shake})'`,
    '-t', '4', '-c:v', 'libx264', '-qp', '10', '-pix_fmt', 'yuv420p', file]);
}

/** The editor open on a film of these clips (footage and a photo of those patches, 640 × 360), or of several tracks of them (`[…], […]`, the top one first); `fps`: the frames it goes by, a photo alone by 30. */
export async function editor(t, clips, fps = 25, { moving = null } = {}) {
  const tracks = Array.isArray(clips[0]) ? clips : [clips];
  const scratch = await mkdtemp(join(tmpdir(), 'of-color-keys-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const root = join(process.env.OPENFILM_LIBRARY, 'Colors');
  await mkdir(root, { recursive: true });
  const make = (name, ...how) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `nullsrc=s=640x360:r=25:d=4,format=rgb24,${PATCHES}`, ...how, join(root, name)]);
  const h264 = ['-c:v', 'libx264', '-qp', '6', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-vf', 'scale=out_color_matrix=bt709:out_range=tv'];
  make('shot.mp4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-map', '0:v', '-map', '1:a', '-c:a', 'aac', ...h264);
  make('other.mp4', ...h264);
  make('photo.png', '-frames:v', '1');
  if (moving) movingVideo(join(root, 'moving.mp4'), moving);
  /* a LUT that turns everything over: what is dark is bright */
  const cube = ['LUT_3D_SIZE 2'];
  for (const b of [1, 0]) for (const g of [1, 0]) for (const r of [1, 0]) cube.push(`${r} ${g} ${b}`);
  await writeFile(join(scratch, 'Over.cube'), `${cube.join('\n')}\n`);
  const path = join(root, 'film.html');
  await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks: tracks.map((clips) => ({ clips })) }));
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ executablePath: process.env.OPENFILM_TEST_CHROME, headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { if (location.protocol === 'http:' || location.protocol === 'https:') localStorage.setItem('openfilm.language', 'en'); });
  const text = () => readFile(path, 'utf8');
  const rows = async () => { const { value } = readFilmFile(await text()); return value.tracks.flatMap((tr) => tr.clips).map((clip) => ({ clip, motion: readMotion(clip, value.keyframes) })); };
  /** Its keyframes: `color-exposure` → [[s, value]…]. */
  const keys = async (n = 0) => Object.fromEntries(Object.entries((await rows())[n]?.motion ?? {}).map(([prop, list]) => [prop, list.map((k) => [k.t, k.v])]));
  const layer = (id) => readFile(join(root, 'looks', `shot-${id}.ctf`), 'utf8').catch(() => null);
  const until = async (check, why) => {
    let last;
    for (const end = Date.now() + 30_000; Date.now() < end; await page.waitForTimeout(60)) { try { last = await check(); if (last) return last; } catch (e) { last = e; } }
    assert.fail(`${why}: ${last instanceof Error ? last.message : ''}\n${await text()}\n${await layer('one')}`);
  };
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  const blocks = page.locator('[data-timeline] [data-block-kind="video"], [data-timeline] [data-block-kind="image"]');
  await blocks.first().waitFor({ timeout: 60_000 });
  const inspector = page.locator('[data-inspector-workspace]');
  const row = (part) => inspector.locator(`[data-key-row="${part}"]`);
  const blur = () => page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  const step = async (key, times) => { await blur(); for (let i = 0; i < times; i++) await page.keyboard.press(key); };
  const block = async (n) => {
    const now = async () => (await Promise.all((await page.locator('[data-timeline] [data-block-id]').all()).map((b) => b.boundingBox()))).filter(Boolean).sort((a, b) => a.x - b.x);
    let boxes = await now(), still = 0;
    for (let i = 0; i < 100 && still < 4; i++) {
      await page.waitForTimeout(50);
      const next = await now();
      still = JSON.stringify(next) === JSON.stringify(boxes) ? still + 1 : 0;
      boxes = next;
    }
    return boxes[n];
  };
  const e = {
    page, errors, text, rows, keys, until, inspector, row, block, layer, scratch, root,
    style: async (n = 0) => (await rows())[n].clip.style ?? '',
    async pick(...ns) {
      for (const [i, n] of ns.entries()) {
        const at = await block(n);
        if (i) await page.keyboard.down('Shift');
        await page.mouse.click(at.x + 20, at.y + 10);
        if (i) await page.keyboard.up('Shift');
      }
    },
    /* the playhead at a second of the film, by its frames */
    async at(s) { await step('Home', 1); await step('Shift+ArrowRight', Math.floor(Math.round(s * fps) / 10)); await step('ArrowRight', Math.round(s * fps) % 10); },
    mark: (part) => row(part).getByRole('button', { name: /keyframe/ }).first(),
    async type(part, value) {
      const field = row(part).getByRole('textbox');
      await field.click();
      await field.fill(String(value));
      await field.press('Enter');
    },
    /* what a row's field says where the playhead is */
    says: (part, value, why) => until(async () => { const v = await row(part).getByRole('textbox').inputValue(); if (v !== value) throw new Error(v); return true; }, why),
    async open(tab, sub) {
      await inspector.getByRole('tab', { name: tab, exact: true }).click();
      if (sub) await inspector.getByRole('tab', { name: sub, exact: true }).click();
    },
    async undo() { await blur(); await page.keyboard.press('ControlOrMeta+z'); },
    /** The four patches as the picture shows them now: [r, g, b] of each. */
    patches: () => e.colors([[0.125, 0.5], [0.375, 0.5], [0.625, 0.5], [0.875, 0.5]]),
    /** What the picture shows at these places of it, in shares of its width and height: [r, g, b] of each. */
    async colors(places) {
      const at = await page.locator('iframe[title="film"]:not([data-loading]):not([data-leaving])').first().boundingBox();
      const png = await page.screenshot({ clip: at, style: ':root:has([data-viewer-picture]) body *:not(iframe[title="film"]):not(:has(iframe[title="film"])) { opacity: 0 !important; }' });
      return page.evaluate(async ([data, places]) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const c = new OffscreenCanvas(image.width, image.height).getContext('2d');
        c.drawImage(image, 0, 0);
        return places.map(([x, y]) => [...c.getImageData(Math.round(x * image.width), Math.round(y * image.height), 1, 1).data].slice(0, 3));
      }, [png.toString('base64'), places]);
    },
    /** The picture once it shows what `is` says of its patches. */
    shows: (is, why) => until(async () => { const p = await e.patches(); if (!is(p)) throw new Error(JSON.stringify(p)); return p; }, why),
  };
  return e;
}
export const near = (a, b, by = 6) => a.every((v, i) => Math.abs(v - b[i]) <= by);
/** The patches' own numbers. */
export const OWN = [110, 110, 110, 170, 60, 55, 60, 150, 70, 60, 70, 170];

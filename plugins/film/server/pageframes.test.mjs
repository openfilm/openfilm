import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio } from 'openfilm/server';
import { filmHtml } from '../lib/film-doc.mjs';
import { launch } from '../lib/host.mjs';
import { listCovers, mainCover, makeCover, setMainCover } from './covers.mjs';

let studio, scratch;
before(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'of-pageframes-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_LIBRARY = join(scratch, 'library');
  process.env.OPENFILM_TRASH_DIR = join(scratch, 'trash');
  mkdirSync(process.env.OPENFILM_TRASH_DIR);
  studio = await startStudio({ port: 0, openBrowser: () => {} });
});
after(() => studio.close());

const api = (path, { method = 'GET', body } = {}) => fetch(`${studio.origin}${path}`, {
  method,
  headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});
const posterOf = async (id) => {
  const res = await api(`/api/projects/${id}/poster`);
  assert.equal(res.status, 200);
  return Buffer.from(await res.arrayBuffer());
};
/* a film's first poster, asked for again while it is being drawn (503), as a card does */
const firstPosterOf = async (id, at = '') => {
  for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) {
    const res = await api(`/api/projects/${id}/poster${at}`);
    if (res.status !== 503) {
      assert.equal(res.status, 200);
      return Buffer.from(await res.arrayBuffer());
    }
  }
  assert.fail('never drawn');
};

test('a project\'s card shows its film\'s first frame with something in it, past a fade in from black', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Fade') } })).json();
  /* black for its first 0.6 s, then a picture with plenty in it */
  writeFileSync(join(project.path, 'p.html'), `<!doctype html><body style="margin:0;background:#000"><div id="b" style="width:1920px;height:1080px"></div><script>
    const b = document.getElementById('b');
    window.film = { duration: 3, frame(t) {
      b.style.background = t < 0.6 ? '#000' : 'repeating-linear-gradient(37deg, #e33 0 23px, #3a7 23px 41px, #fd3 41px 67px, #36f 67px 89px)';
    } };
  </script></body>`);
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: 'p.html' }] }] }));
  const first = await firstPosterOf(project.id);
  assert.ok(first.length > 5_000, `a picture, not the black of the fade (${first.length} bytes)`);
  /* and as it is published, 1920 wide: black that wide is more than 5 KB, and films went out with a black cover */
  const wide = await firstPosterOf(project.id, '?w=1920');
  assert.ok(wide.length > 100_000, `the same picture, not the black before it (${wide.length} bytes)`);
});

test('a film black for its first seconds: its cover is a moment of its middle, as wide as it is asked for', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Dark') } })).json();
  writeFileSync(join(project.path, 'p.html'), `<!doctype html><body style="margin:0;background:#000"><div id="b" style="width:1920px;height:1080px"></div><script>
    const b = document.getElementById('b');
    window.film = { duration: 12, frame(t) {
      b.style.background = t < 4 ? '#000' : 'repeating-linear-gradient(37deg, #e33 0 23px, #3a7 23px 41px, #fd3 41px 67px, #36f 67px 89px)';
    } };
  </script></body>`);
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: 'p.html' }] }] }));
  const [card, wide] = [await firstPosterOf(project.id), await firstPosterOf(project.id, '?w=1920')];
  assert.ok(card.length > 5_000 && wide.length > 100_000, `${card.length} and ${wide.length} bytes`);
});

test('a project\'s card: its film\'s first frame; once the film changes, the last one at once while the new one is drawn', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Card') } })).json();
  /* a page slow to get ready: its film takes a while to draw, as a film of many pages does */
  const page = (color) => writeFileSync(join(project.path, 'p.html'), `<!doctype html><body style="margin:0"><div id="b" style="width:1920px;height:1080px"></div><script>
    window.film = { duration: 2, ready: new Promise((r) => setTimeout(r, 1500)), frame(t) { document.getElementById('b').style.background = '${color}'; } };
  </script></body>`);
  page('#f00');
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: 'p.html' }] }] }));
  /* never drawn: drawn, asked for again meanwhile */
  const red = await firstPosterOf(project.id);
  assert.deepEqual([...red.subarray(0, 2)], [0xff, 0xd8]);
  assert.ok(existsSync(join(project.path, '.openfilm', 'cache', 'film-first.jpg')), 'kept as the film\'s last first frame');

  page('#00f');
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: 'p.html', id: 'blue' }] }] }));
  const t0 = Date.now();
  const stale = await posterOf(project.id);
  assert.ok(Date.now() - t0 < 1200, 'not waiting for the new one');
  assert.ok(stale.equals(red), 'the last poster');
  /* the new one was drawn meanwhile, once however often it is asked for */
  let fresh = stale;
  for (const end = Date.now() + 30_000; fresh.equals(red) && Date.now() < end;) {
    await new Promise((r) => setTimeout(r, 200));
    fresh = await posterOf(project.id);
  }
  assert.ok(!fresh.equals(red), 'the changed film\'s poster, next time');
});

test('a card waits a moment only for a film\'s first poster: drawn on, it is asked for again (the request held no connection)', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Slow') } })).json();
  writeFileSync(join(project.path, 'p.html'), `<!doctype html><body style="margin:0;background:#0a0"><script>
    window.film = { duration: 2, ready: new Promise((r) => setTimeout(r, 6000)), frame() {} };
  </script></body>`);
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: 'p.html' }] }] }));
  const t0 = Date.now();
  const res = await api(`/api/projects/${project.id}/poster`);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get('retry-after'), '5');
  assert.equal((await res.json()).code, 'drawing');
  assert.ok(Date.now() - t0 < 4000, 'answered within moments');
  const poster = await firstPosterOf(project.id);
  assert.deepEqual([...poster.subarray(0, 2)], [0xff, 0xd8]);
});

test('a picture made the cover replaces the designed one on its card, and the design is kept to be chosen again', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Covered') } })).json();
  writeFileSync(join(project.path, 'p.html'), `<!doctype html><body style="margin:0;background:#f00"><script>window.film = { duration: 2, frame() {} };</script></body>`);
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: 'p.html' }] }] }));
  const designed = await makeCover(project.path, { name: 'square', stage: { w: 200, h: 200 }, color: '#00ff00' });
  await setMainCover(project.path, designed);
  /* the designed one shown, drawn */
  let shown;
  for (let tries = 0; tries < 40 && !shown; tries += 1) {
    const res = await api(`/api/projects/${project.id}/poster?design=1`);
    if (res.status === 200) shown = Buffer.from(await res.arrayBuffer());
    else await new Promise((r) => setTimeout(r, 250));
  }
  assert.ok(shown, 'the designed cover drawn');
  /* a picture put in its place, as the publish page uploads one */
  const png = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=64x36', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-']);
  const put = await fetch(`${studio.origin}/api/projects/${project.id}/cover`, { method: 'PUT', headers: { 'x-studio-key': studio.key, 'content-type': 'image/png' }, body: png });
  assert.equal(put.status, 200);
  const card = await api(`/api/projects/${project.id}/poster`);
  assert.equal(card.headers.get('content-type'), 'image/png');
  assert.ok(Buffer.from(await card.arrayBuffer()).equals(png), 'the picture, not the design');
  assert.equal((await api(`/api/projects/${project.id}/poster?design=1`)).status, 404);
  const covers = await listCovers(project.path);
  assert.equal(await mainCover(project.path, covers), null);
  assert.deepEqual(covers.map((c) => c.folder), [designed], 'the design kept');
});

test('a card\'s picture asked for at a width of its own (the publish page\'s cover opened large) is drawn that wide', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Large') } })).json();
  writeFileSync(join(project.path, 'p.html'), `<!doctype html><body style="margin:0;background:#c60"><script>window.film = { duration: 2, frame() {} };</script></body>`);
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: 'p.html' }] }] }));
  /* asked for again while it is drawn (503), as the large view does */
  const drawn = async (q) => {
    for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 250))) {
      const res = await api(`/api/projects/${project.id}/poster${q}`);
      if (res.status !== 503) {
        assert.equal(res.status, 200);
        return jpegSize(Buffer.from(await res.arrayBuffer()));
      }
    }
    assert.fail('never drawn');
  };
  /* no cover designed: the film's first frame */
  assert.deepEqual(await drawn(''), { w: 480, h: 270 }, 'the card\'s');
  assert.deepEqual(await drawn('?w=960'), { w: 960, h: 540 });
  /* a designed one, of a portrait film: its picture's width is the film's, drawn as a 1920 wide one is at that width */
  await setMainCover(project.path, await makeCover(project.path, { name: 'tall', stage: { w: 1080, h: 1920 }, color: '#00ff00' }));
  assert.deepEqual(await drawn(''), { w: 270, h: 480 }, 'the card\'s');
  assert.deepEqual(await drawn('?w=960'), { w: 540, h: 960 });
  assert.deepEqual(await drawn('?w=1920'), { w: 1080, h: 1920 }, 'its own size');
});

test('a film that has nothing in it has no poster', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Empty') } })).json();
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [] }] }));
  assert.equal((await api(`/api/projects/${project.id}/poster`)).status, 404);
});

test('a page\'s thumbnail follows the files the page loads: a stylesheet it shares changed, it is drawn again', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Shared') } })).json();
  writeFileSync(join(project.path, 'look.css'), 'body { margin: 0; background: #f00 }');
  writeFileSync(join(project.path, 'p.html'), '<!doctype html><link rel="stylesheet" href="look.css"><body><script>window.film = { duration: 2, frame() {} };</script></body>');
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: 'p.html' }] }] }));
  const frame = async (tag) => {
    const res = await api(`/api/projects/${project.id}/media?what=frame&path=p.html&ms=500&w=160`, tag ? { headers: {} } : undefined);
    return { status: res.status, etag: res.headers.get('etag'), cache: res.headers.get('cache-control'), body: Buffer.from(await res.arrayBuffer()) };
  };
  const red = await frame();
  assert.equal(red.status, 200);
  assert.match(red.cache, /no-cache/, 'asked again each time');
  const again = await fetch(`${studio.origin}/api/projects/${project.id}/media?what=frame&path=p.html&ms=500&w=160`, { headers: { 'x-studio-key': studio.key, 'if-none-match': red.etag } });
  assert.equal(again.status, 304, 'unchanged: answered in a word');
  writeFileSync(join(project.path, 'look.css'), 'body { margin: 0; background: #00f }');
  const blue = await frame();
  assert.ok(!blue.body.equals(red.body), 'the page drawn again with its new style');
});

test('a page\'s poster is drawn clear, what it leaves unpainted transparent; its frames on the timeline, on black', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Clear') } })).json();
  writeFileSync(join(project.path, 'p.html'), '<!doctype html><body style="margin:0"><div style="margin:40px;width:200px;height:200px;background:#fc0"></div><script>window.film = { duration: 2, frame() {} };</script></body>');
  const media = async (q) => {
    const res = await api(`/api/projects/${project.id}/media?path=p.html&${q}`);
    assert.equal(res.status, 200);
    return { type: res.headers.get('content-type'), body: Buffer.from(await res.arrayBuffer()) };
  };
  /* asked while the film plays whether it is made already: that draws nothing, and is true once it was drawn */
  const kept = async (q) => (await (await api(`/api/projects/${project.id}/media?path=p.html&${q}&kept=1`)).json()).kept;
  assert.deepEqual([await kept('what=poster'), await kept('what=poster')], [false, false]);
  const poster = await media('what=poster');
  assert.equal(poster.type, 'image/webp');
  assert.deepEqual([await kept('what=poster'), await kept('what=frame&ms=500&w=160'), await kept('what=probe')], [true, false, false]);
  assert.ok(poster.body.includes(Buffer.from('ALPH')), 'it keeps an alpha channel');
  const frame = await media('what=frame&ms=500&w=160');
  assert.equal(frame.type, 'image/jpeg');
});

test('a fast scrub can borrow a current page poster, then commits the exact frame with no poster left', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Scrub') } })).json();
  const card = '<body style="background:tomato"><script>window.film={duration:3,frame(t){window.last=t}}</script>';
  const clips = Array.from({ length: 32 }, (_, i) => ({ id: 'p' + i, src: i === 30 ? '镜头 30.html' : 'card.html', at: 3 * i, time: [0, 3] }));
  const file = clips[30].src;
  writeFileSync(join(project.path, 'card.html'), card);
  writeFileSync(join(project.path, file), card);
  mkdirSync(join(project.path, 'captions'), { recursive: true });
  writeFileSync(join(project.path, 'captions/en.vtt'), 'WEBVTT\n\n00:01:30.000 --> 00:01:32.000\nChapter 30\n');
  writeFileSync(join(project.path, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [], captions: { kind: 'captions', src: 'captions/en.vtt' } }, { clips },
  ] }));
  const { folder } = await (await api(`/api/projects/${project.id}`)).json();
  const poster = (of) => fetch(folder + '__film/scrub-poster?' + new URLSearchParams({ of, w: '320', h: '180' }));
  assert.equal((await poster(file)).status, 204, 'a miss cannot schedule a render');
  const ready = await api(`/api/projects/${project.id}/media?path=${encodeURIComponent(file)}&what=poster`);
  assert.equal(ready.status, 200);
  assert.deepEqual(await (await poster(file)).arrayBuffer(), await ready.arrayBuffer());
  assert.equal((await poster('../' + file)).status, 204);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    // Hold the real page until after the fallback appears, even on a slow test runner.
    const gate = Promise.withResolvers();
    await page.route(url => decodeURIComponent(url.pathname).endsWith('/' + file), async route => {
      if (route.request().isNavigationRequest()) await gate.promise;
      await route.continue().catch(() => {});
    });
    await page.goto(folder + 'film.html?film-missing=skip');
    await page.waitForFunction(() => !!window.film);
    const result = await page.evaluate(async () => {
      await window.film.ready;
      const { watch } = window.__filmEditor;
      await watch(1, null, { scrub: true, moving: true });
      return watch(90.5, null, { scrub: true, moving: true });
    });
    assert.equal(result, 'partial');
    try {
      await page.waitForSelector('[data-scrub-poster="p30"]', { timeout: 5000 });
      const caption = await page.evaluate(() => {
        const layer = document.querySelector('[data-film-captions]');
        return [layer.querySelector('.cue-text')?.textContent, +layer.style.zIndex > +document.querySelector('[data-scrub-poster]').style.zIndex];
      });
      assert.deepEqual(caption, ['Chapter 30', true], 'the current subtitle remains above the poster');
    } finally { gate.resolve(); }
    const committed = await page.evaluate(async () => {
      const { watch, prepareSeekPages, stage } = window.__filmEditor;
      await prepareSeekPages(90.75);
      const complete = await watch(90.75);
      return [complete, stage.clips().find(c => c.id === 'p30').win.last, !!document.querySelector('[data-scrub-poster]')];
    });
    assert.deepEqual(committed, [true, 0.75, false]);
  } finally { await browser.close(); }
  writeFileSync(join(project.path, file), card + '<!-- changed -->');
  assert.equal((await poster(file)).status, 204, 'the old poster is no longer usable');
});

test('a page with no size of its own has its poster in the film\'s shape, filled to its edges', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Four by three') } })).json();
  writeFileSync(join(project.path, 'film.html'), filmHtml({ stage: { w: 1440, h: 1080 }, tracks: [{ clips: [{ id: 'p', src: 'p.html', time: [0, 2] }] }] }));
  /* as pages are made for a film of one size: a stage of that size, in the page's corner */
  writeFileSync(join(project.path, 'p.html'), '<!doctype html><body style="margin:0"><div style="width:1440px;height:1080px;background:#fc0"></div><script>window.film = { duration: 2, frame() {} }</script>');
  const res = await api(`/api/projects/${project.id}/media?path=p.html&what=poster`);
  assert.equal(res.status, 200);
  const file = join(scratch, 'four-by-three.webp');
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  assert.equal(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim(), '480,360');
  const right = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'crop=2:2:476:180,format=rgba', '-frames:v', '1', '-f', 'rawvideo', '-']);
  assert.ok(right[0] > 240 && right[1] > 190 && right[2] < 20 && right[3] === 255, `no empty strip at its right: ${[...right.subarray(0, 4)]}`);
});

test('a page clip\'s thumbnail shows the changes made in it (its overrides): another change, another picture', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Tweaked') } })).json();
  writeFileSync(join(project.path, 'p.html'), '<!doctype html><body style="margin:0;background:#fff"><div id="box" style="width:960px;height:1080px;background:#f00"></div><script>window.film = { duration: 2, frame() {} };</script></body>');
  const film = (overrides) => writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ id: 'p', src: 'p.html', ...(overrides ? { overrides } : {}) }] }] }));
  const frame = async (clip) => Buffer.from(await (await api(`/api/projects/${project.id}/media?what=frame&path=p.html&ms=500&w=160${clip ? '&clip=p' : ''}`)).arrayBuffer());
  film(null);
  const plain = await frame(true);
  assert.ok(plain.equals(await frame(false)), 'no changes: the page as it is');
  film([{ at: '#box', t: [960, 0] }]);
  const moved = await frame(true);
  assert.ok(!moved.equals(plain), 'the box moved across');
  assert.ok((await frame(false)).equals(plain), 'the page itself, asked without its clip, is as it was');
  film([{ at: '#box', style: { backgroundColor: '#00f' } }]);
  assert.ok(!(await frame(true)).equals(moved), 'changed again: drawn again');
});

/** A JPEG's width and height, from its frame header. @param {Buffer} jpeg */
function jpegSize(jpeg) {
  for (let i = 2; i + 9 < jpeg.length;) {
    const marker = jpeg[i + 1];
    if (marker >= 0xc0 && marker <= 0xc3) return { w: jpeg.readUInt16BE(i + 7), h: jpeg.readUInt16BE(i + 5) };
    i += 2 + jpeg.readUInt16BE(i + 2);
  }
  return null;
}

test('a page clip with a size is drawn laid out at it, as the film lays it out: a portrait page is a portrait picture', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Portrait') } })).json();
  /* a page with no size of its own: laid out at what it is given, its box half of the width it gets */
  writeFileSync(join(project.path, 'p.html'), '<!doctype html><body style="margin:0;background:#fff"><div style="width:50vw;height:100vh;background:#f00"></div><script>window.film = { duration: 2, frame() {} };</script></body>');
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ id: 'p', src: 'p.html', size: { w: 1080, h: 1920 } }] }] }));
  const frame = async (clip) => Buffer.from(await (await api(`/api/projects/${project.id}/media?what=frame&path=p.html&ms=500&w=160${clip ? '&clip=p' : ''}`)).arrayBuffer());
  assert.deepEqual(jpegSize(await frame(true)), { w: 160, h: 284 }, 'the clip: 1080 × 1920');
  assert.deepEqual(jpegSize(await frame(false)), { w: 160, h: 90 }, 'the page on its own: 1920 × 1080');
});

test('a page that never gets ready (a loop that never ends) fails in its own time, and the pages after it are drawn', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Stuck') } })).json();
  writeFileSync(join(project.path, 'loop.html'), '<!doctype html><body><script>window.film = { duration: 2, ready: new Promise(() => setTimeout(() => { for (;;) {} }, 100)), frame() {} };</script></body>');
  writeFileSync(join(project.path, 'p.html'), '<!doctype html><body style="background:#0a0"><script>window.film = { duration: 2, frame() {} };</script></body>');
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: 'loop.html' }, { src: 'p.html' }] }] }));
  const frame = (path, ms) => api(`/api/projects/${project.id}/media?what=frame&path=${path}&ms=${ms}&w=160`);
  const t0 = Date.now();
  const [stuck, next] = await Promise.all([frame('loop.html', 500), frame('p.html', 500)]);
  assert.equal(stuck.status, 422);
  assert.match((await stuck.json()).error, /film\.ready did not finish within 15 s \(the page is still running code/);
  assert.equal(next.status, 200, 'the page queued behind it');
  assert.ok(Date.now() - t0 < 25_000, 'not waited on for ever');
  /* its other frames fail at once for a while, rather than each waiting out the same page */
  const t1 = Date.now();
  assert.equal((await frame('loop.html', 1500)).status, 422);
  assert.ok(Date.now() - t1 < 2000);
});

test('a thumbnails browser that is ended (it crashed, or took too much memory) is let go: the next frame starts another', { skip: process.platform === 'win32' && 'no ps', timeout: 120_000 }, async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Ended') } })).json();
  writeFileSync(join(project.path, 'p.html'), '<!doctype html><body style="background:#06c"><script>window.film = { duration: 4, frame() {} };</script></body>');
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: 'p.html' }] }] }));
  const frame = (ms) => api(`/api/projects/${project.id}/media?what=frame&path=p.html&ms=${ms}&w=160`);
  assert.equal((await frame(500)).status, 200);
  /* the browsers this process started (the host marks each), ended as the system or the memory guard ends one */
  const ours = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }).split('\n')
    .map((r) => r.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter((m) => m && Number(m[2]) === process.pid && m[3].includes('--openfilm-browser='));
  assert.ok(ours.length >= 1);
  for (const m of ours) process.kill(Number(m[1]), 'SIGKILL');
  await new Promise((r) => setTimeout(r, 500));
  const t0 = Date.now();
  assert.equal((await frame(1500)).status, 200, 'drawn by a new browser');
  assert.ok(Date.now() - t0 < 20_000, 'at once, not after the old one is given up on');
});

test('a page asked for by a path out of the project (`../`) is not there: never opened, probed or drawn', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Asker') } })).json();
  mkdirSync(join(scratch, 'Elsewhere'), { recursive: true });
  writeFileSync(join(scratch, 'Elsewhere', 'p.html'), '<!doctype html><body><script>window.film = { duration: 2, frame() {} };</script></body>');
  for (const what of ['frame&ms=0&w=160', 'poster', 'probe']) {
    const res = await api(`/api/projects/${project.id}/media?what=${what}&path=${encodeURIComponent('../Elsewhere/p.html')}`);
    assert.equal(res.status, 404, what);
    assert.match((await res.json()).error, /is not there/);
  }
});

test('a page\'s facts: its own size, or none (reflows: shown alone at 1920 × 1080, in a film at what it is given)', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Facts') } })).json();
  writeFileSync(join(project.path, 'chart.html'), '<!doctype html><script>window.film = { width: 480, height: 320, frame() {} };</script>');
  writeFileSync(join(project.path, 'cards.html'), '<!doctype html><script>window.film = { duration: 5, frame() {} };</script>');
  const facts = async (path) => (await api(`/api/projects/${project.id}/media?what=probe&path=${path}`)).json();
  assert.deepEqual(await facts('chart.html'), { width: 480, height: 320 });
  assert.deepEqual(await facts('cards.html'), { duration: 5, width: 1920, height: 1080, reflows: true });
});

test('a page\'s facts are kept while its files are as they were, and one that cannot say them is not opened again each time', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Kept facts') } })).json();
  writeFileSync(join(project.path, 'long.js'), 'window.film = { duration: 5, frame() {} };');
  writeFileSync(join(project.path, 'cards.html'), '<!doctype html><script src="long.js"></script>');
  /* a draft whose film never comes ready: one of its files is not there */
  writeFileSync(join(project.path, 'draft.html'), '<!doctype html><script>window.film = { duration: 2, ready: Promise.reject(new Error("no data.json")), frame() {} };</script>');
  const ask = (path) => api(`/api/projects/${project.id}/media?what=probe&path=${path}`);
  assert.deepEqual(await (await ask('cards.html')).json(), { duration: 5, width: 1920, height: 1080, reflows: true });
  const kept = join(project.path, '.openfilm', 'cache', 'pagefacts');
  assert.equal(readdirSync(kept).length, 1, 'kept with the files the page loaded');
  assert.ok(JSON.parse(readFileSync(join(kept, readdirSync(kept)[0]), 'utf8')).files.includes('long.js'));
  const t0 = Date.now();
  assert.deepEqual(await (await ask('cards.html')).json(), { duration: 5, width: 1920, height: 1080, reflows: true });
  assert.ok(Date.now() - t0 < 500, 'answered from what was kept, the page not opened');
  /* a file the page loads changed: its facts are read again */
  writeFileSync(join(project.path, 'long.js'), 'window.film = { duration: 8.5, frame() {} };');
  assert.equal((await (await ask('cards.html')).json()).duration, 8.5);
  /* the draft: said once it cannot be read, then said again at once, as long as its file is as it was */
  const failed = await ask('draft.html');
  assert.equal(failed.status, 422);
  const why = (await failed.json()).error;
  assert.match(why, /no data\.json/);
  const t1 = Date.now();
  const again = await ask('draft.html');
  assert.equal(again.status, 422);
  assert.equal((await again.json()).error, why);
  assert.ok(Date.now() - t1 < 500);
  /* written again, it is read again */
  writeFileSync(join(project.path, 'draft.html'), '<!doctype html><script>window.film = { duration: 2, frame() {} };</script>');
  assert.equal((await (await ask('draft.html')).json()).duration, 2);
});

test('a page whose ready fails on a file not there says which, by its path in the project, and is asked again once it is there', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Missing art') } })).json();
  mkdirSync(join(project.path, 'assets', 'art'), { recursive: true });
  /* a scene that loads its art at run time, as a remixed film does: its art left behind */
  writeFileSync(join(project.path, 'scene.html'), `<!doctype html><body><script type="module">
    const img = new Image();
    img.src = 'assets/art/' + 'hero' + '.png';
    window.film = { duration: 3, ready: img.decode(), frame() {} };
  </script></body>`);
  const ask = () => api(`/api/projects/${project.id}/media?what=probe&path=scene.html`);
  const failed = await ask();
  assert.equal(failed.status, 422);
  const said = await failed.json();
  assert.deepEqual(said.missing, ['assets/art/hero.png']);
  assert.match(said.error, /404 assets\/art\/hero\.png/, 'named as the project names it, not by the pages server\'s path');
  assert.doesNotMatch(said.error, /\bp\/[^ ]+\/assets/);
  /* kept: the same answer at once, the file it missed with it */
  const t0 = Date.now();
  const again = await ask();
  assert.equal(again.status, 422);
  assert.deepEqual(await again.json(), said);
  assert.ok(Date.now() - t0 < 500, 'answered from what was kept');
  /* the art put back: read again at once, not a minute later */
  writeFileSync(join(project.path, 'assets', 'art', 'hero.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  const fixed = await ask();
  assert.equal(fixed.status, 200);
  assert.equal((await fixed.json()).duration, 3);
});

test('an abandoned export strip releases its frame only after the last reader leaves and can reopen it immediately', { timeout: 30_000 }, async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Strip') } })).json();
  const began = Promise.withResolvers();
  const gone = Promise.withResolvers();
  let attempts = 0;
  const hold = createServer((req, res) => {
    if (req.url !== '/draw' || ++attempts > 1) { res.writeHead(204); res.end(); return; }
    res.once('close', () => gone.resolve());
    began.resolve();
  });
  await new Promise((done) => hold.listen(0, '127.0.0.1', () => done(undefined)));
  try {
    writeFileSync(join(project.path, 'p.html'), `<!doctype html><body style="background:#06c"><script>
      window.film = { duration: 4, frame(t) {
        if (Math.abs(t - 1) > .01) return;
        return new Promise(resolve => {
          const img = new Image();
          img.onload = img.onerror = () => resolve();
          img.src = 'http://127.0.0.1:${hold.address().port}/draw';
        });
      } };
    </script></body>`);
    writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ src: 'p.html' }] }] }));
    const url = `${studio.origin}/api/projects/${project.id}/media?what=frame&path=film.html&ms=1000&w=240`;
    const draw = signal => fetch(url, { headers: { 'x-studio-key': studio.key }, signal });
    const a = new AbortController(), b = new AbortController();
    const first = draw(a.signal), second = draw(b.signal);
    await began.promise;
    a.abort();
    await assert.rejects(first, { name: 'AbortError' });
    const stillOpen = await Promise.race([gone.promise.then(() => false), new Promise(ok => setTimeout(() => ok(true), 150))]);
    assert.equal(stillOpen, true);
    b.abort();
    await assert.rejects(second, { name: 'AbortError' });
    await gone.promise;
    const fresh = await draw();
    assert.equal(fresh.status, 200);
    const kept = await draw();
    assert.deepEqual(Buffer.from(await kept.arrayBuffer()), Buffer.from(await fresh.arrayBuffer()));
    assert.equal(attempts, 2);
  } finally {
    hold.closeAllConnections();
    hold.close();
  }
});


test('a page is opened once for its poster, its thumbnails and its facts, each picture at its own width', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Opened once') } })).json();
  /* each time the page is opened it says so, to a server of the test's */
  const opened = [];
  const counter = createServer((req, res) => { opened.push(req.url); res.writeHead(204); res.end(); });
  await new Promise((done) => counter.listen(0, '127.0.0.1', () => done(undefined)));
  try {
    writeFileSync(join(project.path, 'p.html'), `<!doctype html><body style="margin:0;background:#06c"><script>
      new Image().src = 'http://127.0.0.1:${counter.address().port}/opened';
      window.film = { duration: 4, frame() {} };
    </script></body>`);
    const media = async (q) => {
      const res = await api(`/api/projects/${project.id}/media?path=p.html&${q}`);
      assert.equal(res.status, 200);
      return Buffer.from(await res.arrayBuffer());
    };
    /* a JPEG's size: in its frame header (SOF0 or SOF2) */
    const sizeOf = (jpeg) => {
      for (let i = 2; i < jpeg.length - 8; i += 2 + jpeg.readUInt16BE(i + 2)) {
        if (jpeg[i] === 0xff && (jpeg[i + 1] === 0xc0 || jpeg[i + 1] === 0xc2)) return { w: jpeg.readUInt16BE(i + 7), h: jpeg.readUInt16BE(i + 5) };
      }
      return null;
    };
    await media('what=poster');
    assert.deepEqual(sizeOf(await media('what=frame&ms=1000&w=160')), { w: 160, h: 90 }, 'a thumbnail is its own width, taken of the page open at the poster\'s');
    assert.deepEqual(sizeOf(await media('what=frame&ms=3000&w=160')), { w: 160, h: 90 });
    assert.deepEqual(sizeOf(await media('what=frame&ms=3000&w=480')), { w: 480, h: 270 });
    const t0 = Date.now();
    assert.deepEqual(await (await api(`/api/projects/${project.id}/media?what=probe&path=p.html`)).json(), { duration: 4, width: 1920, height: 1080, reflows: true });
    assert.ok(Date.now() - t0 < 500, 'its facts were learnt as its pictures were drawn');
    assert.deepEqual(opened, ['/opened'], 'opened once for all of them');
  } finally {
    counter.close();
  }
});

test('pages\' pictures are drawn a few at once where the machine has the cores: one slow to get ready does not hold the next', { skip: availableParallelism() < 6 && 'one at a time on a small machine' }, async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'At once') } })).json();
  writeFileSync(join(project.path, 'slow.html'), '<!doctype html><body style="background:#a00"><script>window.film = { duration: 2, ready: new Promise((r) => setTimeout(r, 3000)), frame() {} };</script></body>');
  writeFileSync(join(project.path, 'quick.html'), '<!doctype html><body style="background:#0a0"><script>window.film = { duration: 2, frame() {} };</script></body>');
  const frame = (path) => api(`/api/projects/${project.id}/media?what=frame&path=${path}&ms=500&w=160`);
  const t0 = Date.now();
  const slow = frame('slow.html');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal((await frame('quick.html')).status, 200);
  assert.ok(Date.now() - t0 < 2500, `drawn beside the slow one: ${Date.now() - t0} ms`);
  assert.equal((await slow).status, 200);
  assert.ok(Date.now() - t0 >= 3000);
});

test('a page kept open is not what a file it loads has become: a frame and its facts are of the file as it is now', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Kept open') } })).json();
  const scene = (seconds, color) => writeFileSync(join(project.path, 'scene.js'), `document.body.style.background = '${color}'; window.film = { duration: ${seconds}, frame() {} };`);
  scene(5, '#a00');
  writeFileSync(join(project.path, 'p.html'), '<!doctype html><body style="margin:0"><script src="scene.js"></script></body>');
  const media = (q) => api(`/api/projects/${project.id}/media?path=p.html&${q}`);
  const facts = async () => (await media('what=probe')).json();
  /* its poster: the page is open, and what it says of itself is kept */
  assert.equal((await media('what=poster')).status, 200);
  assert.equal((await facts()).duration, 5);
  const red = Buffer.from(await (await media('what=frame&ms=1000&w=160')).arrayBuffer());
  /* the script it loads changes: its length, and its look */
  await new Promise((r) => setTimeout(r, 30));
  scene(8, '#00a');
  assert.equal((await facts()).duration, 8);
  /* a frame never drawn before knows only the page's own file, and finds the page still open from before: drawn
     on it, it showed the old look, and the old length was kept as the page's */
  const blue = Buffer.from(await (await media('what=frame&ms=2000&w=160')).arrayBuffer());
  assert.notDeepEqual(blue, red, 'drawn as the script is now');
  assert.equal((await facts()).duration, 8, 'its facts are still the ones of the script as it is');
  /* what is kept of a page, cut short (a disk that filled): read again, not an error for ever */
  const kept = join(project.path, '.openfilm', 'cache', 'pagefacts');
  for (const name of readdirSync(kept)) writeFileSync(join(kept, name), '{"facts":');
  const again = await media('what=probe');
  assert.equal(again.status, 200);
  assert.equal((await again.json()).duration, 8);
});

test('a page that is long in failing to say its facts holds no other page\'s picture behind it', { timeout: 60_000 }, async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Apart') } })).json();
  /* its film never comes ready: the browser waits for it until it gives it up, a quarter of a minute */
  writeFileSync(join(project.path, 'never.html'), '<!doctype html><script>window.film = { duration: 2, ready: new Promise(() => {}), frame() {} };</script>');
  writeFileSync(join(project.path, 'p.html'), '<!doctype html><body style="background:#0a0"><script>window.film = { duration: 2, frame() {} };</script></body>');
  const t0 = Date.now();
  const facts = api(`/api/projects/${project.id}/media?what=probe&path=never.html`);
  await new Promise((r) => setTimeout(r, 300));
  const frame = await api(`/api/projects/${project.id}/media?what=frame&path=p.html&ms=500&w=160`);
  assert.equal(frame.status, 200);
  assert.ok(Date.now() - t0 < 10_000, `the picture came while the facts were still waited for: ${Date.now() - t0} ms`);
  assert.equal((await facts).status, 422);
  assert.ok(Date.now() - t0 >= 10_000, 'which took as long as the browser waits');
});

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a film whose footage no browser decodes (ProRes) has its picture on its card, through a copy', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'ProRes') } })).json();
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x2060c0:size=320x180:rate=30', '-t', '2', '-c:v', 'prores_ks', '-profile:v', '3', join(project.path, 'a.mov')]);
  writeFileSync(join(project.path, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'v', src: 'a.mov', at: 0, time: [0, 2] }] }] }));
  const jpeg = await firstPosterOf(project.id);
  const [r, g, b] = execFileSync('ffmpeg', ['-v', 'error', '-f', 'image2pipe', '-i', '-', '-frames:v', '1', '-vf', 'crop=4:4:iw/2:ih/2,format=rgb24', '-f', 'rawvideo', '-'], { input: jpeg });
  assert.ok(Math.abs(r - 0x20) < 20 && Math.abs(g - 0x60) < 20 && Math.abs(b - 0xc0) < 20, `the footage's colour: ${r},${g},${b}`);
});

test('project cards only prepare compatibility copies for the opening, even across projects', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 90_000 }, async () => {
  const source = join(scratch, 'late.mov');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:size=96x64:rate=10:d=1',
    '-c:v', 'prores_ks', '-profile:v', '3', source]);
  const projects = await Promise.all(Array.from({ length: 3 }, async (_, i) => {
    const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Card ' + i) } })).json();
    writeFileSync(join(project.path, 'late.mov'), readFileSync(source));
    writeFileSync(join(project.path, 'card.html'), '<body style="background:green"><script>window.film={duration:4,frame(){}}</script>');
    writeFileSync(join(project.path, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
      { id: 'cover', src: 'card.html', time: [0, 4] }, { id: 'late', src: 'late.mov', at: 4, time: [0, 1] },
    ] }] }));
    return project;
  }));
  const copies = (p) => {
    const dir = join(p.path, '.openfilm', 'cache', 'seek');
    return existsSync(dir) ? readdirSync(dir).filter(name => /\.(mp4|webm)$/.test(name)) : [];
  };
  await Promise.all(projects.map(p => firstPosterOf(p.id)));
  for (const p of projects) assert.deepEqual(copies(p), [], 'a card must not transcode later footage');
  const frame = await api(`/api/projects/${projects[0].id}/media?what=frame&path=film.html&ms=4400&w=480`);
  assert.equal(frame.status, 200);
  const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-frames:v', '1', '-vf', 'scale=1:1:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { input: Buffer.from(await frame.arrayBuffer()) });
  assert.ok(rgb[0] > 190 && rgb[1] < 80, 'the requested late frame uses the playable copy');
  assert.equal(copies(projects[0]).length, 1);
  assert.equal(copies(projects[1]).length, 0);
});

test('a nested film with an offline timed soundtrack still draws previews without relaxing the sound check', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Offline sound') } })).json();
  const folder = join(project.path, 'parts', 'intro');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'card.html'), '<script>window.film={duration:4,frame(){document.body.style.background="lime"}}</script>');
  writeFileSync(join(folder, 'film.html'), filmHtml({ tracks: [
    { clips: [{ id: 'card', src: 'card.html' }] },
    { clips: [{ id: 'sound', src: 'offline.mp3', time: [27, 39] }] },
  ] }));
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [
    { clips: [{ id: 'intro', src: 'parts/intro/film.html' }] },
  ] }));
  const media = `/api/projects/${project.id}/media`;
  const frame = await api(`${media}?what=frame&path=film.html&ms=0&w=480`);
  assert.equal(frame.status, 200);
  assert.deepEqual([...new Uint8Array(await frame.arrayBuffer()).slice(0, 2)], [0xff, 0xd8]);
  const sound = await api(`${media}?what=wave&path=parts/intro/film.html`);
  assert.equal(sound.status, 422);
  assert.match(await sound.text(), /offline\.mp3/);
});

test('retrying the export preview after restoring a picture also clears failed strip frames', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Retry still') } })).json();
  writeFileSync(join(project.path, 'film.html'), filmHtml({ tracks: [{ clips: [{ id: 'art', src: 'art.svg', time: [0, 5] }] }] }));
  const url = `/api/projects/${project.id}/media?what=frame&path=film.html`;
  const still = url + '&ms=0&w=1920';
  const strip = url + '&ms=2500&w=240';
  for (const at of [still, strip]) {
    const missing = await api(at);
    assert.equal(missing.status, 422);
    assert.match(await missing.text(), /art\.svg/);
  }
  writeFileSync(join(project.path, 'art.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="lime"/></svg>');
  for (const at of [still + '&retry=1', strip]) {
    const frame = await api(at);
    assert.equal(frame.status, 200);
    assert.match(frame.headers.get('content-type'), /image\/jpeg/);
  }
});

test('explicit frame times within one millisecond stay distinct after upgrading the thumbnail cache', async () => {
  const { project } = await (await api('/api/projects', { method: 'POST', body: { path: join(scratch, 'Frame clock') } })).json();
  writeFileSync(join(project.path, 'edge.html'), `<style>*{margin:0}</style><script>
    window.film = {duration: 4, frame(t) {document.documentElement.style.background = t >= 1.50025 ? 'lime' : 'purple';}};
  </script>`);
  const frame = async (ms) => {
    const res = await api(`/api/projects/${project.id}/media?what=frame&path=edge.html&ms=${ms}&w=160`);
    assert.equal(res.status, 200);
    return Buffer.from(await res.arrayBuffer());
  };
  const later = await frame(1500 + 1 / 3);
  const cache = join(project.path, '.openfilm', 'cache', 'pageframes');
  const legacy = createHash('sha256').update(['black', 'edge.html', '1500', '160'].join('\0')).digest('hex').slice(0, 24);
  // The old reader saved the later picture at the rounded integer key, with a still-valid dependency stamp.
  const current = readdirSync(cache).find(name => name.endsWith('.jpg') && readFileSync(join(cache, name)).equals(later)).slice(0, -4);
  for (const extension of ['jpg', 'json', 'stamp']) writeFileSync(join(cache, `${legacy}.${extension}`), readFileSync(join(cache, `${current}.${extension}`)));
  const integer = await frame(1500);
  assert.notDeepEqual(integer, later);
  assert.deepEqual(await frame(1499), integer);
  assert.deepEqual(await frame(1500 + 1 / 3), later);
});

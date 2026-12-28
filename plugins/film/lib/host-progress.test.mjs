import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from './film-doc.mjs';
import { FilmPage, launch, serve } from './host.mjs';
import { render } from './render.mjs';
import { browserFailed } from './browser-pool.mjs';
import { failureOf } from './render-retry.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/* a page whose frame takes `steps` × 0.2 s; `say` the steps after which it says it got further */
const slow = (say, steps = 12) => `<!doctype html><body style="margin:0;background:#234"><script>window.film={duration:2,width:320,height:180,
async frame(){for(let i=0;i<${steps};i++){await new Promise((r)=>setTimeout(r,200));if(${say})window.filmHost.progress()}}}</script></body>`;

test('a frame that keeps saying it gets further is waited for; one that says nothing, or goes quiet, fails in time', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-progress-frame-'));
  writeFileSync(join(dir, 'moving.html'), slow('true'));
  /* these two take 4.8 s: they fail well before they would end */
  writeFileSync(join(dir, 'mute.html'), slow('false', 24));
  writeFileSync(join(dir, 'quiet.html'), slow('i<2', 24));
  /* inside a film: a page clip's progress is the film's */
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'moving.html' }] }] }));
  const site = await serve(dir);
  const browser = await launch();
  try {
    for (const [entry, fails] of [
      ['moving.html', null],
      ['film.html', null],
      ['mute.html', /frame\(0\.5\) did not finish within 1 s$/],
      ['quiet.html', /frame\(0\.5\) did not finish within 1 s of its last filmHost\.progress\(\)$/],
    ]) {
      const film = await FilmPage.open(browser, site.url, entry);
      try {
        const began = Date.now();
        const drawn = film.seek(0.5, { timeoutMs: 1000 });
        if (fails) await assert.rejects(drawn, fails, entry);
        else {
          await drawn;
          assert.ok(Date.now() - began > 2000, `${entry}: drawn whole, past the limit`);
        }
      } finally { await film.close(); }
    }
  } finally {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a page\'s own ready that says it gets further is waited for past the limit', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-progress-ready-'));
  const ready = (say) => `<!doctype html><script>window.film={duration:1,frame(){},ready:(async()=>{for(let i=0;i<12;i++){await new Promise((r)=>setTimeout(r,200));${say ? 'window.filmHost.progress()' : ''}}})()}</script>`;
  writeFileSync(join(dir, 'moving.html'), ready(true));
  writeFileSync(join(dir, 'mute.html'), ready(false));
  const site = await serve(dir);
  const browser = await launch();
  try {
    const film = await FilmPage.open(browser, site.url, 'moving.html', { readyMs: 1000 });
    assert.equal(film.meta.duration, 1);
    await film.close();
    await assert.rejects(FilmPage.open(browser, site.url, 'mute.html', { readyMs: 1000 }), /film\.ready did not finish within 1 s/);
  } finally {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a page that waits for an address elsewhere names it and is not tried again; one slow with its own files is', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-open-elsewhere-'));
  /* answers nothing, but `/late` after its headers */
  const silent = createServer((req, res) => { if (req.url?.startsWith('/late')) res.writeHead(200, { 'content-type': 'text/css' }).flushHeaders(); });
  await new Promise((done) => silent.listen(0, '127.0.0.1', () => done(undefined)));
  const far = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (silent.address()).port}`;
  const film = '<script>window.film={duration:1,frame(){}}</script>';
  writeFileSync(join(dir, 'font.html'), `<!doctype html><link rel="stylesheet" href="${far}/css2?family=Inter&key=secret">${film}`);
  writeFileSync(join(dir, 'late.html'), `<!doctype html><link rel="stylesheet" href="${far}/late.css">${film}`);
  writeFileSync(join(dir, 'video.html'), `<!doctype html><video src="${far}/clip.mp4" preload="auto"></video>${film}`);
  /* its own file is still on its way as well: the computer may be busy */
  writeFileSync(join(dir, 'both.html'), `<!doctype html><link rel="stylesheet" href="${far}/css2"><img src="own.png">${film}`);
  /* what a script asks for holds no page up */
  writeFileSync(join(dir, 'asked.html'), `<!doctype html><script>fetch('${far}/count')</script><img src="own.png">${film}`);
  writeFileSync(join(dir, 'own.png'), '');
  const site = await serve(dir);
  const browser = await launch();
  try {
    const opened = (entry) => FilmPage.open(browser, site.url, entry, { loadMs: 1500 }).then(() => assert.fail(`${entry} loaded`), (e) => e);
    for (const [entry, address] of [['font.html', '/css2'], ['late.html', '/late.css'], ['video.html', '/clip.mp4']]) {
      const error = await opened(entry);
      assert.equal(error.message, `${entry} did not load within 1.5 s: no answer from ${far}${address}. Keep a copy of it in the project, or take it out of the page`);
      assert.equal(failureOf(error), 'other', `${entry}: another try would wait the same`);
    }
    /* the page's own file is held back, as a busy computer holds it back */
    const newContext = browser.newContext.bind(browser);
    browser.newContext = async (...args) => {
      const context = await newContext(...args);
      await context.route('**/own.png', () => {});
      return context;
    };
    for (const entry of ['both.html', 'asked.html']) {
      const error = await opened(entry);
      assert.equal(error.name, 'TimeoutError', entry);
      assert.equal(failureOf(error), 'passing', `${entry}: its own file may come the next time`);
    }
  } finally {
    await browser.close();
    silent.closeAllConnections();
    await new Promise((done) => silent.close(done));
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a browser ended while its page loads is a browser that failed, drawn again; a page whose film never comes is its own', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-open-crash-'));
  /* window.film comes after 5 s: the browser is ended before, as a crash would end it */
  writeFileSync(join(dir, 'late.html'), '<!doctype html><script>setTimeout(()=>{window.film={duration:1,frame(){}}},5000)</script>');
  writeFileSync(join(dir, 'never.html'), '<!doctype html><p>no film here</p>');
  const site = await serve(dir);
  try {
    const browser = await launch();
    const opening = FilmPage.open(browser, site.url, 'late.html', { waitMs: 10_000 });
    /* once its page has loaded, while it waits for window.film */
    setTimeout(() => { void browser.close(); }, 2000);
    /* what ended it, as the wait for window.film met it: not a film that did not come, nor the closing of what was gone */
    await assert.rejects(opening, (e) => browserFailed(e) && !/did not appear|browserContext\.close/.test(e.message));
    const other = await launch();
    try {
      await assert.rejects(FilmPage.open(other, site.url, 'never.html', { waitMs: 500 }), (e) => /did not appear within 0\.5 s/.test(e.message) && !browserFailed(e));
    } finally { await other.close(); }
  } finally {
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/* the host's Math.random as it was seeded by t alone, before samples: its first number at t */
const firstRandom = (t) => {
  let seed = (Math.round(t * 1e6) ^ 0x2545f491) | 0;
  seed = seed + 0x6d2b79f5 | 0;
  let x = Math.imul(seed ^ seed >>> 15, 1 | seed);
  x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x;
  return ((x ^ x >>> 14) >>> 0) / 4294967296;
};

test('every frame is told which picture of it it draws, a page clip in a film too, and Math.random is seeded by t and the sample', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-sampling-'));
  writeFileSync(join(dir, 'told.html'), `<!doctype html><script>window.film={duration:2,width:320,height:180,
frame(t,how){window.told=how===undefined?'nothing':JSON.stringify(how);window.drawn=Math.random()}}</script>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'told.html' }] }] }));
  const site = await serve(dir);
  const browser = await launch();
  try {
    const page = await FilmPage.open(browser, site.url, 'told.html');
    const at = async (t, how) => {
      await page.seek(t, how);
      return page.page.evaluate(() => ({ told: JSON.parse(window.told), drawn: window.drawn }));
    };
    const first = await at(1);
    assert.deepEqual(first.told, { sample: 0, samples: 1, preview: false });
    assert.equal(first.drawn, firstRandom(1), 'sample 0 is seeded as before, by t alone');
    const third = await at(1, { sample: 2, samples: 4 });
    assert.deepEqual(third.told, { sample: 2, samples: 4, preview: false });
    assert.notEqual(third.drawn, first.drawn, 'another sample at the same t draws other random numbers');
    assert.equal((await at(1, { sample: 2, samples: 4 })).drawn, third.drawn, 'the same t and sample, the same numbers');
    const preview = await at(1, { preview: true });
    assert.deepEqual(preview.told, { sample: 0, samples: 1, preview: true });
    assert.equal(preview.drawn, first.drawn);
    await page.close();

    const film = await FilmPage.open(browser, site.url, 'film.html');
    const clip = async (t, how) => {
      await film.seek(t, how);
      return film.page.evaluate(() => {
        const w = /** @type {any} */ (document.querySelector('iframe')).contentWindow;
        return { told: JSON.parse(w.told), drawn: w.drawn };
      });
    };
    assert.deepEqual(await clip(1), first, 'a page clip is told what the film is, and draws as it does alone');
    assert.deepEqual(await clip(1, { sample: 2, samples: 4 }), third);
    assert.deepEqual((await clip(1, { preview: true })).told, preview.told);
    await film.close();
  } finally {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('render --samples averages the pictures a page draws for each sample, alone and in a film', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-samples-'));
  /* gray by its sample: 0, 80, 160 and 240 average to 120; drawn alone (sample 0 of 1) it is black */
  writeFileSync(join(dir, 'gray.html'), `<!doctype html><body style="margin:0;width:320px;height:180px"><script>window.film={duration:0.2,width:320,height:180,
frame(t,{sample=0}={}){const v=[0,80,160,240][sample]??255;document.body.style.background='rgb('+v+','+v+','+v+')'}}</script></body>`);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'gray.html' }] }] }));
  const pixel = (file) => [...execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'select=eq(n\\,1),format=rgba,crop=1:1:160:90', '-frames:v', '1', '-f', 'rawvideo', '-']).subarray(0, 3)];
  const near = (got, want) => assert.ok(got.every((v) => Math.abs(v - want) <= 3), `${got} is not about ${want}`);
  try {
    for (const target of [join(dir, 'gray.html'), dir]) {
      const out = join(dir, 'out.mp4');
      await render([target], { fps: 10, samples: 4, shutter: 0, workers: 1, silent: true, out });
      near(pixel(out), 120);
      await render([target], { fps: 10, workers: 1, silent: true, out });
      near(pixel(out), 0);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

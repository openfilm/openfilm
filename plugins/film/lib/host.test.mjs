import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import fs from 'node:fs';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from './film-doc.mjs';
import { drawingOf, drawsTiles, FilmPage, firstWay, GraphicsStuck, HOST_FLAG, launch, LINUX_WAYS, listenLocal, measuredPages, observeCanvas, PageFrameError, presentsVideo, serve, webglContextsOf, WINDOWS_WAYS } from './host.mjs';
import { locate, open } from './shared.mjs';

test('a render worker revalidates the D3D11 adapter and only shares a fresh successful Studio check', async () => {
  const checks = [];
  const make = () => firstWay(WINDOWS_WAYS, {
    renderer: async () => { checks.push('renderer'); return 'ANGLE (NVIDIA, D3D11)'; },
    presents: async () => { checks.push('video'); return true; },
    tiles: async () => { checks.push('tiles'); return true; },
  });
  const open = async () => ({ version: () => '156', close: async () => {} });
  const studio = make();
  await studio(open);
  const recent = studio.verified();
  assert.deepEqual(checks, ['renderer', 'video', 'tiles']);
  for (const [proof, hit] of [[recent, true], [{ ...recent, at: Date.now() - 61000 }, false],
    [{ ...recent, version: '155' }, false], [{ ...recent, renderer: 'other GPU' }, false]]) {
    checks.length = 0;
    const worker = make();
    worker.inherit(proof);
    await worker(open);
    assert.deepEqual(checks, hit ? ['renderer'] : ['renderer', 'video', 'tiles']);
    assert.equal(await worker.videoNotShown(), true);
    assert.equal(worker.verified(), undefined);
  }
  const failed = firstWay(WINDOWS_WAYS, { renderer: async () => recent.renderer,
    presents: async () => { throw new Error('timeout'); }, tiles: async () => true });
  await failed(open);
  assert.equal(failed.verified(), undefined);
});

test('a frozen timeline receives its text on the first response on Windows and Mac', { skip: !['win32', 'darwin'].includes(process.platform) }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-frozen-timeline-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const frozen = '<!-- 字幕与作者的 </script> 标记 --><section></section>';
  const updated = '<section><!-- edited after submission --></section>';
  const nested = '<section><!-- separate timeline --></section>';
  mkdirSync(join(root, 'timelines', 'part'), { recursive: true });
  writeFileSync(join(root, 'film.html'), updated);
  writeFileSync(join(root, 'timelines', 'part', 'film.html'), nested);

  const queued = await serve(root, { timeline: frozen });
  const live = await serve(root);
  t.after(() => Promise.all([queued.close(), live.close()]));
  const read = async (/** @type {string} */ url) => {
    const response = await fetch(url);
    assert.equal(response.status, 200);
    return response.text();
  };
  const page = await read(queued.url + '/film.html');
  const embedded = page.match(/window\.filmHost\.frozenTimeline=(.*?)<\/script>/s);
  assert.ok(embedded);
  assert.equal(JSON.parse(embedded[1]), frozen);
  assert.equal(await read(queued.url + '/film.html?film-host=0'), frozen);
  assert.equal(await read(live.url + '/film.html?film-host=0'), updated);
  assert.doesNotMatch(await read(live.url + '/film.html'), /window\.filmHost\.frozenTimeline=/);
  assert.equal(await read(queued.url + '/timelines/part/film.html?film-host=0'), nested);
  assert.doesNotMatch(await read(queued.url + '/timelines/part/film.html'), /window\.filmHost\.frozenTimeline=/);
});

test('a frozen render measures page clips once per edit, checks their files and draws them on demand', {
  skip: !['win32', 'darwin'].includes(process.platform),
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-measured-pages-'));
  const timeline = `<meta name="viewport" content="width=320,height=180">
    <section><iframe id="intro" src="page.html"></iframe><iframe id="end" src="page.html" at="10"></iframe>
    <iframe id="nested" src="part/film.html" at="5"></iframe></section>`;
  const page = join(root, 'page.html');
  mkdirSync(join(root, 'part'));
  writeFileSync(join(root, 'part', 'film.html'), '<section><iframe id="child" src="child.html"></iframe></section>');
  writeFileSync(join(root, 'part', 'child.html'), '<script>window.film={duration:1,frame(){}}</script>');
  writeFileSync(join(root, 'film.html'), timeline);
  writeFileSync(page, `<body><script>
    const intro = frameElement.id === 'intro', layout = [innerWidth, innerHeight];
    window.film={...(intro ? {width:160,height:90,duration:2} : {duration:3}),
      async ready(){await Promise.resolve(); this.loaded=true},
      frame(t){if (!this.loaded) throw Error('not ready'); window.shown=t; window.layout=layout; document.body.style.background='teal'}};
  </script>`);
  const site = await serve(root, { timeline }), other = await serve(root, { timeline }), live = await serve(root);
  const browser = await launch();
  t.after(async () => {
    await browser.close();
    await Promise.all([site.close(), other.close(), live.close()]);
    rmSync(root, { recursive: true, force: true });
  });
  const openTab = (options, from = site) => FilmPage.open(browser, from.url, 'film.html', options);
  const opened = tab => tab.page.evaluate(() => window.__filmEditor.stage.clips().filter(c => c.child).map(c => c.id));
  const dimensions = tab => tab.page.evaluate(() => window.__filmEditor.stage.clips().map(c => [c.id, c.native, c.nw, c.nh, c.end]));
  const probe = await openTab();
  const all = ['intro', 'end', 'nested'];
  assert.deepEqual(await opened(probe), all);
  const pageFacts = await measuredPages(probe);
  assert.ok(pageFacts);
  const overlay = await openTab({ transparent: true, overlayFrom: probe.page });
  assert.deepEqual(await opened(overlay), ['nested'], 'nested films still read their own clock and mix');
  await overlay.close();
  const expected = await dimensions(probe);
  await probe.seek(0.25);
  const layout = tab => tab.page.evaluate(() => document.getElementById('intro').contentWindow.layout);
  const firstLayout = await layout(probe);
  const picture = await probe.capture({ format: 'png' });
  await probe.close();
  const worker = await openTab({ pageFacts });
  assert.deepEqual(await opened(worker), ['nested']);
  assert.deepEqual(await dimensions(worker), expected, 'two clips can use the same file at different native sizes and durations');
  assert.equal(worker.meta.duration, 13);
  await worker.seek(0.25);
  assert.deepEqual(await layout(worker), firstLayout, 'scripts see the same viewport while reporting their own size');
  assert.equal(await worker.page.evaluate(() => document.getElementById('intro').contentDocument.scripts[0].text),
    HOST_FLAG, 'caption and CSS planners must still recognize the host script');
  assert.deepEqual(await worker.capture({ format: 'png' }), picture);
  await worker.seek(11.5);
  assert.equal(await worker.page.evaluate(() => document.getElementById('end').contentWindow.shown), 1.5);
  await worker.close();
  for (const [from, scale] of [[site, 2], [other, 1], [live, 1]]) {
    const tab = await openTab({ pageFacts, scale }, from);
    assert.deepEqual(await opened(tab), all, 'different scale, server, or an editable film');
    if (from === live) assert.equal(await measuredPages(tab), null);
    await tab.close();
  }

  const pending = await openTab({ pageFacts });
  writeFileSync(page, '<script>window.film={duration:4,frame(){}}</script>');
  await assert.rejects(pending.seek(0), /page changed after the film was measured/);
  await pending.close();
  const changed = await openTab({ pageFacts });
  assert.deepEqual(await opened(changed), all);
  assert.equal(changed.meta.duration, 14, 'a new worker remeasures a replaced file');
  await changed.close();
  rmSync(page);
  await assert.rejects(openTab({ pageFacts }), /page\.html: there is no such file/);
});

test('a file render freezes the validated edit before opening the tab and still tracks other files', async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-file-snapshot-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'film.html'), title = join(root, 'title.html');
  const original = '<meta name="viewport" content="width=854, height=480"><section><iframe src="title.html#t=0,1"></iframe></section>';
  const edited = original.replace('0,1', '0,2');
  writeFileSync(file, original);
  writeFileSync(title, 'title');
  const used = new Set(), observer = () => {};
  t.mock.method(FilmPage, 'open', async (browser, origin, entry, options) => ({
    observer: options.pageObserver, async close() {},
  }));
  const options = { browser: {}, onSource: asked => used.add(asked) };
  const frozen = await open(file, { ...options, freezeTimeline: true, onTimeline(text, snapshot, stage) {
    assert.equal(text, original);
    assert.deepEqual(snapshot, { root, entry: 'film.html' });
    assert.deepEqual(stage, { w: 854, h: 480 });
    writeFileSync(file, edited);
    return { pageObserver: observer };
  } });
  t.after(() => frozen.close());
  assert.equal(frozen.frozenTimeline, original);
  assert.equal(frozen.film.observer, observer);
  const read = async (probe, path = probe.entry) => {
    const response = await fetch(`${probe.site.url}/${path}?film-host=0`);
    assert.equal(response.status, 200);
    return response.text();
  };
  assert.equal(await read(frozen), original);
  assert.equal(await read(frozen, 'title.html'), 'title');
  assert.deepEqual([...used], [title]);
  const live = await open(root, { ...options, onTimeline(text, snapshot, stage) {
    assert.equal(text, edited);
    assert.equal(snapshot, undefined);
    assert.equal(stage, undefined);
  } });
  t.after(() => live.close());
  assert.equal(live.frozenTimeline, undefined);
  assert.equal(await read(live), edited);
  assert.ok(used.has(file));
  const queued = await open(root, { ...options, freezeTimeline: true, timeline: original });
  t.after(() => queued.close());
  assert.equal(queued.frozenTimeline, original);
  assert.equal(await read(queued), original);
});

test('a linked timeline outside the project cannot become a frozen render', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-linked-timeline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = join(dir, 'project'), away = join(dir, 'outside'), link = join(root, 'timelines', 'part');
  mkdirSync(join(root, 'timelines'), { recursive: true });
  mkdirSync(away);
  for (const folder of [root, away]) writeFileSync(join(folder, 'film.html'), '<section></section>');
  symlinkSync(away, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(locate(link).root, root);
  await assert.rejects(open(link, { freezeTimeline: true, onTimeline() { assert.fail('unauthorized text'); } }),
    /link out of the film's folder/);
});

test('a full-stage 2D canvas commits once before a new-surface capture and keeps both waits for changes and callbacks', {
  skip: process.platform !== 'darwin' || !!process.env.PLAYWRIGHT_LEGACY_SCREENSHOT,
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-canvas-capture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'film.html'), `<!doctype html><meta name="viewport" content="width=320, height=180">
    <section><track src="word.vtt" kind="captions"></section>
    <section><iframe id="one" src="card.html#t=0,1"></iframe><iframe id="two" at="1" src="card.html#t=0,1"></iframe></section>`);
  writeFileSync(join(dir, 'word.vtt'), 'WEBVTT\n\n00:00:00.200 --> 00:00:00.400\nHello\n');
  writeFileSync(join(dir, 'card.html'), `<!doctype html><body style="margin:0;overflow:hidden">
    <canvas width="320" height="180"></canvas><script>
    const canvas = document.querySelector('canvas'), ctx = canvas.getContext('2d');
    window.film = { width:320, height:180, duration:1, frame(t) {
      const paint = () => {
        ctx.fillStyle = 'rgb(' + Math.round(t * 250) + ',60,100)';
        ctx.fillRect(0, 0, 320, 180);
        ctx.fillStyle = 'white';
        ctx.fillRect(Math.round(t * 300), 0, 20, 180);
      };
      canvas.style.filter = t >= .55 && t < .65 ? 'blur(2px)' : 'none';
      if (t >= .8) requestAnimationFrame(() => requestAnimationFrame(paint)); else paint();
    }};
    </script>`);
  const site = await serve(dir);
  t.after(() => site.close());
  const browser = await launch();
  t.after(() => browser.close());
  const reference = await FilmPage.open(browser, site.url, 'film.html');
  const observed = await FilmPage.open(browser, site.url, 'film.html', { pageObserver: observeCanvas });
  await observed.page.evaluate(() => {
    const raf = window.requestAnimationFrame;
    window.waits = 0;
    window.requestAnimationFrame = cb => { window.waits++; return raf(cb); };
  });
  const counts = [];
  for (const time of [0, .1, .2, .3, .4, .5, .6, .7, .75, .8, .9, .1, 1, 1.25, 1.15]) {
    await reference.seek(time);
    const expected = await reference.capture();
    await observed.seek(time, { captureNext: true });
    assert.ok(expected.equals(await observed.capture()), 'frame at ' + time);
    counts.push(await observed.page.evaluate(() => { const n = window.waits; window.waits = 0; return n; }));
  }
  assert.deepEqual(counts, [2, 1, 2, 1, 2, 1, 2, 2, 1, 2, 2, 2, 2, 1, 1]);
});

test('a timeline frame error identifies the actual clip and the requested timeline second', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-page-frame-error-'));
  const scene = `<script>window.__filmFailedPage=()=>({clip:'wrong',source:'one/title.html'});window.film={duration:4,frame(t){if(t>=1.5)throw Error('clip "wrong" (other.html): failed')}}</script>`;
  mkdirSync(join(root, 'one')); mkdirSync(join(root, 'two'));
  writeFileSync(join(root, 'one/title.html'), '<script>window.film={duration:4,frame(){}}</script>');
  writeFileSync(join(root, 'two/title.html'), scene);
  writeFileSync(join(root, 'film.html'), '<section><iframe id="intro" src="one/title.html#t=0,2"></iframe><iframe id="片段-B" src="two/title.html#t=1,3" at="2"></iframe></section>');
  const site = await serve(root);
  let browser;
  try {
    browser = await launch();
    const timeline = await FilmPage.open(browser, site.url, 'film.html');
    await timeline.seek(2.25);
    await assert.rejects(timeline.seek(2.5), error => {
      assert.deepEqual(error.pageFrameFailure, { clip: '片段-B', source: 'two/title.html', time: 2.5 });
      assert.match(error.message, /at its 1.5s/);
      return true;
    });
    await timeline.close();
    const alone = await FilmPage.open(browser, site.url, 'two/title.html');
    await assert.rejects(alone.seek(2), error => {
      assert.equal(error.pageFrameFailure, undefined);
      assert.match(error.message, /wrong/);
      return true;
    });
    await alone.close();
  } finally {
    await browser?.close();
    await site.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('analysis fingerprints distinguish replaced media even when its name, size and modified date match', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-media-identity-')), file = join(root,'v.mp4');
  writeFileSync(file, 'first'); const site = await serve(root);
  try {
    const identity = async () => (await fetch(`${site.url}/v.mp4`,{method:'HEAD'})).headers.get('x-openfilm-media-id');
    const original = await identity(), { atime, mtime } = fs.statSync(file);
    assert.match(original,/^[0-9a-f]{64}$/); assert.equal(await identity(),original);
    const replacement = join(root,'next.mp4'); writeFileSync(replacement,'other'); fs.utimesSync(replacement,atime,mtime); fs.renameSync(replacement,file);
    assert.notEqual(await identity(),original);
  } finally { await site.close(); rmSync(root,{recursive:true,force:true}); }
});

test('Windows frame clock and media facts recheck a junction even when the source has already been probed', {
  skip: process.platform !== 'win32',
}, async t => {
  try { execFileSync('ffprobe', ['-version'], { stdio: 'ignore', windowsHide: true }); }
  catch { return t.skip('no ffprobe'); }
  const dir = mkdtempSync(join(tmpdir(), 'of-clock-links-'));
  const home = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(dir, 'home');
  const root = join(dir, 'project'), link = join(root, 'assets', 'reel');
  const local = join(root, 'local'), away = join(dir, 'outside');
  let site;
  t.after(async () => {
    await site?.close();
    if (home === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = home;
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  mkdirSync(join(root, 'assets'), { recursive: true });
  for (const folder of [local, away]) {
    mkdirSync(folder);
    writeFileSync(join(folder, 'take.y4m'), 'YUV4MPEG2 W2 H2 F25:1 Ip A1:1 C420jpeg\nFRAME\n000000');
  }
  symlinkSync(local, link, 'junction');
  site = await serve(root);
  const ask = route => fetch(`${site.url}/__film/${route}?of=assets/reel/take.y4m`).then(r => r.json());
  const probe = () => Promise.all([ask('frame-duration'), ask('media-facts')]);
  const [clock, facts] = await probe();
  assert.equal(clock.seconds, .04);
  assert.deepEqual([facts.w, facts.h], [2, 2]);
  fs.unlinkSync(link);
  symlinkSync(away, link, 'junction');
  assert.deepEqual(await probe(), [{ seconds: null }, null]);
});

test('cancelled media requests close their files so the project can be renamed', { timeout: 10000 }, async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-host-cancel-'));
  const root = join(scratch, 'film');
  mkdirSync(root);
  const data = Buffer.alloc(16 * 1024 * 1024);
  data.write('0123456789');
  writeFileSync(join(root, 'video.mp4'), data);
  const streams = [];
  const create = fs.createReadStream;
  const mocked = t.mock.method(fs, 'createReadStream', (...args) => {
    const stream = create(...args);
    streams.push(stream);
    return stream;
  });
  syncBuiltinESMExports();
  const site = await serve(root);
  try {
    const head = await fetch(`${site.url}/video.mp4`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(streams.length, 0, 'HEAD opens no file stream');
    const part = await fetch(`${site.url}/video.mp4`, { headers: { range: 'bytes=0-7' } });
    assert.equal(part.status, 206);
    assert.equal(await part.text(), '01234567');
    for (const range of [undefined, 'bytes=0-']) {
      await new Promise((done, fail) => {
        const req = get(`${site.url}/video.mp4`, { headers: range ? { range } : {} }, (res) => {
          res.on('error', () => {});
          res.once('data', () => { res.destroy(); done(); });
        });
        req.on('error', fail);
      });
      const stream = streams.at(-1);
      if (!stream.closed) await new Promise((done, fail) => {
        const timer = setTimeout(() => fail(new Error('cancelled request left its file open')), 1500);
        stream.once('close', () => { clearTimeout(timer); done(); });
      });
      assert.equal(stream.closed, true, `${range ?? 'full'} request releases its file`);
    }
    await fs.promises.rename(root, join(scratch, 'renamed'));
    assert.equal(fs.existsSync(join(scratch, 'renamed', 'video.mp4')), true);
  } finally {
    for (const stream of streams) {
      stream.destroy();
      if (!stream.closed) await once(stream, 'close');
    }
    await site.close();
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

test('a port the OS hands out that browsers refuse (ERR_UNSAFE_PORT) is let go for another; a port asked for is kept', async () => {
  const fake = (/** @type {number[]} */ handed) => {
    const server = Object.assign(new EventEmitter(), {
      asked: /** @type {number[]} */ ([]), port: 0,
      listen(/** @type {number} */ port, /** @type {string} */ _host, /** @type {() => void} */ done) {
        server.asked.push(port);
        server.port = port || /** @type {number} */ (handed.shift());
        setImmediate(done);
      },
      address: () => ({ port: server.port }),
      close(/** @type {() => void} */ done) { setImmediate(done); },
    });
    return server;
  };
  const any = fake([3659, 6000, 51234]);
  assert.equal(await listenLocal(/** @type {any} */ (any)), 51234);
  assert.deepEqual(any.asked, [0, 0, 0]);
  const chosen = fake([]);
  assert.equal(await listenLocal(/** @type {any} */ (chosen), 3659), 3659);
  assert.deepEqual(chosen.asked, [3659]);
});

test('an open-ended media range returns at most 2 MiB', async () => {
  const cap = 2 * 1024 * 1024;
  const dir = mkdtempSync(join(tmpdir(), 'of-host-range-'));
  const data = Buffer.alloc(cap + 2, '0123456789');
  writeFileSync(join(dir, 'video.mp4'), data);
  const site = await serve(dir);
  try {
    const res = await fetch(`${site.url}/video.mp4`, { headers: { range: 'bytes=1-' } });
    assert.equal(res.status, 206);
    assert.equal(res.headers.get('content-length'), String(cap));
    assert.equal(res.headers.get('content-range'), `bytes 1-${cap}/${data.length}`);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), data.subarray(1, cap + 1));
  } finally {
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the served folder is all a page reads: no way out through .., a link or a malformed address', { skip: process.platform === 'win32' && 'links need Developer Mode on Windows' }, async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-host-'));
  const root = join(scratch, 'film');
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets', 'a.txt'), 'mine');
  writeFileSync(join(scratch, 'secret.txt'), 'secret');
  /* a film from elsewhere can bring links to anywhere: to a file, and to a folder above it */
  symlinkSync(join(scratch, 'secret.txt'), join(root, 'assets', 'notes.txt'));
  symlinkSync(scratch, join(root, 'assets', 'up'));
  /* a link that stays inside is followed */
  symlinkSync(join(root, 'assets', 'a.txt'), join(root, 'same.txt'));
  /* what a page asked for and did not get, for a render to key its chunks on: a file not there, a link refused */
  const missed = [];
  const site = await serve(root, { missed: (file) => missed.push(file) });
  try {
    const get = async (path) => { const r = await fetch(site.url + path); return [r.status, await r.text()]; };
    assert.deepEqual(await get('/assets/a.txt'), [200, 'mine']);
    assert.deepEqual(await get('/same.txt'), [200, 'mine']);
    assert.equal((await get('/assets/notes.txt'))[0], 403);
    assert.equal((await get('/assets/up/secret.txt'))[0], 403);
    assert.notEqual((await get('/%2e%2e/secret.txt'))[1], 'secret');
    assert.notEqual((await get('/assets/..%2f..%2fsecret.txt'))[1], 'secret');
    assert.equal((await get('/%E0%A4%A'))[0], 400);
    assert.equal((await get('/assets/logo.png'))[0], 404);
    assert.deepEqual(await get('/assets/a.txt'), [200, 'mine'], 'and it still serves');
    /* (`/../secret.txt` is the folder's own secret.txt, asked for and not there) */
    assert.deepEqual(missed, [join(root, 'assets', 'notes.txt'), join(root, 'assets', 'up', 'secret.txt'), join(root, 'secret.txt'), join(root, 'assets', 'logo.png')],
      'the links refused and the files not there; never a file served, nor an address out of the folder');
  } finally {
    await site.close();
  }
});

test('look and render serve the film\'s project, never the folders around it', () => {
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'of-work-')));
  const film = join(work, 'forked');
  mkdirSync(join(film, 'scenes'), { recursive: true });
  writeFileSync(join(film, 'film.html'), '{"stage":{"w":16,"h":9},"tracks":[]}');
  writeFileSync(join(film, 'scenes', 'title.html'), '<!doctype html>');
  mkdirSync(join(work, 'page'));
  writeFileSync(join(work, 'page', 'index.html'), '<!doctype html>');
  writeFileSync(join(work, '.env'), 'SECRET=1');
  const was = process.cwd();
  process.chdir(work);
  try {
    /* run from a folder that holds other things (a workspace, a home folder) */
    assert.equal(locate('forked').root, film);
    assert.equal(locate('forked/scenes/title.html').root, film, 'a scene page still reaches ../ inside its project');
    assert.equal(locate('page').root, join(work, 'page'), 'a page on its own is served from its own folder');
    /* a host that names the project serves it */
    assert.equal(locate(join(film, 'scenes', 'title.html'), film).root, film);
  } finally {
    process.chdir(was);
  }
});

test('Windows: Direct3D on the stronger chip when it reaches a GPU, shows videos and draws tiles right, found once for every later browser; else Vulkan, else the default', async () => {
  const d3d11 = ['--use-angle=d3d11', '--force_high_performance_gpu'];
  const d3d11Decoded = [...d3d11, '--disable-accelerated-video-decode'];
  const vulkan = ['--use-angle=vulkan'];
  const vulkanDecoded = [...vulkan, '--disable-accelerated-video-decode'];
  const nvidiaD3d = 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4050 Laptop GPU (0x000028A1) Direct3D11 vs_5_0 ps_5_0, D3D11)';
  const nvidiaVk = 'ANGLE (NVIDIA, Vulkan 1.4.329 (NVIDIA GeForce RTX 4050 Laptop GPU (0x000028A1)), NVIDIA)';
  /* WARP is Microsoft's own software Direct3D: a machine with no GPU driver, a virtual one or a CI runner reads it */
  const warp = 'ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)';
  const swiftShader = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)';
  /**
   * A computer: what each backend's renderer reads, the ways that show a video's frames and draw tiles right (every
   * way when null), and the backends whose launch fails.
   * @param {{ d3d?: string | (() => Promise<string>), vk?: string, showing?: string[][] | null, tiling?: string[][] | null, fails?: string[] }} [machine]
   */
  const computer = ({ d3d = nvidiaD3d, vk = nvidiaVk, showing = null, tiling = null, fails = [] } = {}) => {
    const opened = /** @type {string[][]} */ ([]), closed = /** @type {string[][]} */ ([]), reads = { n: 0 };
    const open = async (/** @type {string[]} */ angle) => {
      opened.push(angle);
      if (fails.includes(angle[0])) throw new Error('no driver for it');
      return /** @type {any} */ ({ angle, close: async () => { closed.push(angle); } });
    };
    const renderer = async (/** @type {any} */ b) => {
      reads.n++;
      if (b.angle[0] === '--use-angle=d3d11') return typeof d3d === 'function' ? d3d() : d3d;
      return b.angle[0] === '--use-angle=vulkan' ? vk : swiftShader;
    };
    const has = (/** @type {string[][] | null} */ list, /** @type {any} */ b) => list == null || list.some((a) => a.join() === b.angle.join());
    const presents = async (/** @type {any} */ b) => has(showing, b);
    const tiles = async (/** @type {any} */ b) => has(tiling, b);
    return { pick: firstWay(WINDOWS_WAYS, { renderer, presents, tiles }), open, opened, closed, reads };
  };

  /* a GPU: Direct3D on it, read once, every browser opened at the same time waiting for the answer */
  let m = computer();
  const browsers = await Promise.all([m.pick(m.open), m.pick(m.open), m.pick(m.open)]);
  assert.deepEqual(browsers.map((b) => b.angle), [d3d11, d3d11, d3d11]);
  assert.deepEqual([m.opened, m.closed, m.reads.n], [[d3d11, d3d11, d3d11], [], 1]);

  /* no GPU either way (WARP, SwiftShader, no WebGL, a page that crashed): the default, each backend asked once */
  for (const d3d of [warp, 'none', async () => { throw new Error('page crashed'); }]) {
    m = computer({ d3d, vk: d3d === warp ? swiftShader : 'none' });
    const [first, second] = await Promise.all([m.pick(m.open), m.pick(m.open)]);
    assert.deepEqual([first.angle, second.angle], [[], []]);
    assert.deepEqual([m.opened, m.closed, m.reads.n], [[d3d11, vulkan, [], []], [d3d11, vulkan], 2]);
  }

  /* Direct3D that will not start, or reaches no GPU where Vulkan does (a driver with Vulkan alone): Vulkan */
  m = computer({ fails: ['--use-angle=d3d11'] });
  assert.deepEqual((await m.pick(m.open)).angle, vulkan);
  assert.deepEqual([m.opened, m.closed], [[d3d11, vulkan], []]);
  m = computer({ d3d: warp });
  assert.deepEqual((await m.pick(m.open)).angle, vulkan);
  assert.deepEqual([m.opened, m.closed], [[d3d11, vulkan], [d3d11]]);

  /* Direct3D's pages drawn wrong (tiles copied, as Vulkan's were): not with its videos decoded on the CPU either, but Vulkan */
  m = computer({ tiling: [] });
  assert.deepEqual((await m.pick(m.open)).angle, vulkan);
  assert.deepEqual([m.opened, m.closed], [[d3d11, vulkan], [d3d11]]);

  /* Direct3D never showing a video's frames: the same with videos decoded on the CPU, its pages still on the GPU */
  m = computer({ showing: [d3d11Decoded, vulkan] });
  assert.deepEqual((await m.pick(m.open)).angle, d3d11Decoded);
  assert.deepEqual((await m.pick(m.open)).angle, d3d11Decoded);
  assert.deepEqual([m.opened, m.closed], [[d3d11, d3d11Decoded, d3d11Decoded], [d3d11]]);
  /* neither: Vulkan, then Vulkan decoding on the CPU, then the default */
  m = computer({ showing: [vulkan] });
  assert.deepEqual((await m.pick(m.open)).angle, vulkan);
  assert.deepEqual(m.opened, [d3d11, d3d11Decoded, vulkan]);
  m = computer({ showing: [vulkanDecoded] });
  assert.deepEqual((await m.pick(m.open)).angle, vulkanDecoded);
  m = computer({ showing: [] });
  assert.deepEqual((await m.pick(m.open)).angle, []);
  assert.deepEqual([m.opened, m.closed], [[d3d11, d3d11Decoded, vulkan, vulkanDecoded, []], [d3d11, d3d11Decoded, vulkan, vulkanDecoded]]);
});

test('Windows: a film whose video was never seen, though its check passed, moves every later browser to the same backend decoding videos on the CPU, once', async () => {
  const d3d11 = ['--use-angle=d3d11', '--force_high_performance_gpu'];
  const d3d11Decoded = [...d3d11, '--disable-accelerated-video-decode'];
  const opened = /** @type {string[][]} */ ([]);
  const open = async (/** @type {string[]} */ angle) => { opened.push(angle); return /** @type {any} */ ({ angle, close: async () => {} }); };
  const renderer = async () => 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4050 Laptop GPU (0x000028A1) Direct3D11 vs_5_0 ps_5_0, D3D11)';
  const pick = firstWay(WINDOWS_WAYS, { renderer, presents: async () => true, tiles: async () => true });
  assert.equal(await pick.videoNotShown(), false, 'nothing chosen yet');
  assert.deepEqual((await pick(open)).angle, d3d11);
  assert.equal(await pick.videoNotShown(), true);
  assert.deepEqual((await pick(open)).angle, d3d11Decoded);
  assert.deepEqual((await pick(open)).angle, d3d11Decoded);
  assert.deepEqual(opened, [d3d11, d3d11Decoded, d3d11Decoded]);
  assert.equal(await pick.videoNotShown(), false, 'its videos are decoded on the CPU already');

  /* the default, drawn without a GPU, has nowhere further to go */
  const none = firstWay(WINDOWS_WAYS, { renderer: async () => 'none', presents: async () => true, tiles: async () => true });
  assert.deepEqual((await none(open)).angle, []);
  assert.equal(await none.videoNotShown(), false);
});

test('Windows: a page whose graphics stopped answering moves every later browser past its way, each one in turn, to the CPU at last (#705)', async () => {
  const d3d11 = ['--use-angle=d3d11', '--force_high_performance_gpu'];
  const d3d11Decoded = [...d3d11, '--disable-accelerated-video-decode'];
  const vulkan = ['--use-angle=vulkan'];
  const vulkanDecoded = [...vulkan, '--disable-accelerated-video-decode'];
  const opened = /** @type {string[][]} */ ([]);
  const open = async (/** @type {string[]} */ angle) => { opened.push(angle); return /** @type {any} */ ({ angle, close: async () => {} }); };
  const renderer = async (/** @type {any} */ b) => (b.angle[0] === '--use-angle=d3d11'
    ? 'ANGLE (NVIDIA, NVIDIA GeForce RTX 4050 Laptop GPU (0x000028A1) Direct3D11 vs_5_0 ps_5_0, D3D11)'
    : 'ANGLE (NVIDIA, Vulkan 1.3.277 (NVIDIA GeForce RTX 4050 Laptop GPU (0x000028A1)), NVIDIA)');
  const pick = firstWay(WINDOWS_WAYS, { renderer, presents: async () => true, tiles: async () => true });
  assert.equal(await pick.graphicsStuck(), false, 'nothing chosen yet');
  assert.deepEqual((await pick(open)).angle, d3d11);
  /* first the same backend with its videos decoded on the CPU, and stuck there too (unlike a video never shown), the
     next backend, the same way */
  for (const next of [d3d11Decoded, vulkan, vulkanDecoded]) {
    assert.equal(await pick.graphicsStuck(), true);
    assert.deepEqual((await pick(open)).angle, next);
    assert.deepEqual((await pick(open)).angle, next, 'every later browser');
  }
  /* then the default, drawn without a GPU, which has nowhere further to go */
  assert.equal(await pick.graphicsStuck(), true);
  assert.deepEqual((await pick(open)).angle, []);
  assert.equal(await pick.graphicsStuck(), false);
  assert.deepEqual(opened, [d3d11, d3d11Decoded, d3d11Decoded, vulkan, vulkan, vulkanDecoded, vulkanDecoded, []]);

  /* a page of a browser opened a way already left (another render's, stuck at the same time) moves them no further,
     before the next way is opened or after; one of the way taken (its browser's switches, more than the way's) does */
  const shared = firstWay(WINDOWS_WAYS, { renderer, presents: async () => true, tiles: async () => true });
  assert.deepEqual((await shared(open)).angle, d3d11);
  assert.equal(await shared.graphicsStuck(d3d11), true);
  assert.equal(await shared.graphicsStuck(d3d11), true, 'moved already');
  assert.deepEqual((await shared(open)).angle, d3d11Decoded);
  assert.equal(await shared.graphicsStuck(d3d11), true, 'moved already');
  assert.deepEqual((await shared(open)).angle, d3d11Decoded);
  assert.equal(await shared.graphicsStuck(['--enable-gpu-rasterization', '--disable-skia-graphite', ...d3d11Decoded]), true);
  assert.deepEqual((await shared(open)).angle, vulkan);
});

test('a page that cannot say which chip draws it in time has its graphics stuck, and is not waited on for ever (#705)', { timeout: 60_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-graphics-stuck-'));
  writeFileSync(join(root, 'index.html'), '<script>window.film={duration:2,frame(){}}</script>');
  const site = await serve(root);
  let browser;
  try {
    browser = await launch();
    const film = await FilmPage.open(browser, site.url, 'index.html');
    assert.match(await film.gpu(), /\S/, 'a page that answers says its chip');
    /* its main thread held (as a graphics process that no longer answers holds it, every WebGL context it asks for
       waiting on it), for longer than it is given */
    await film.page.evaluate(() => { setTimeout(() => { const end = Date.now() + 3000; while (Date.now() < end); }, 0); });
    const asked = Date.now();
    await assert.rejects(film.gpu({ ms: 500 }), (error) => {
      assert.ok(error instanceof GraphicsStuck, String(error));
      assert.equal(error.code, 'EXPORT_GRAPHICS_STUCK');
      assert.match(error.message, /did not say which graphics chip draws it in 0\.5 s/);
      return true;
    });
    assert.ok(Date.now() - asked < 2500, 'given up on in its time, not when the page answers again');
    await film.close();
  } finally {
    await browser?.close();
    await site.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('Linux: Vulkan when its renderer is a GPU and shows videos, read once; else Vulkan decoding on the CPU; else the default, never Direct3D (#458)', async () => {
  const vulkan = ['--use-angle=vulkan'];
  const decoded = [...vulkan, '--disable-accelerated-video-decode'];
  /** A launcher that records what each browser was opened with; `fails` makes a Vulkan launch throw. */
  const launcher = (fails = false) => {
    const opened = /** @type {string[][]} */ ([]), closed = /** @type {string[][]} */ ([]);
    const open = async (/** @type {string[]} */ angle) => {
      opened.push(angle);
      if (fails && angle[0] === vulkan[0]) throw new Error('no Vulkan device');
      return /** @type {any} */ ({ angle, close: async () => { closed.push(angle); } });
    };
    return { open, opened, closed };
  };
  const reads = (/** @type {() => Promise<string>} */ said) => {
    let count = 0;
    return { renderer: async () => { count++; return said(); }, get count() { return count; } };
  };
  const always = async () => true;
  /* no tile check on Linux: one that fails would be asked of no way */
  const tiles = async () => false;

  const gpu = reads(async () => 'ANGLE (NVIDIA, Vulkan 1.4.312 (NVIDIA NVIDIA GeForce RTX 2070 (0x00001F07)), NVIDIA)');
  let l = launcher(), pick = firstWay(LINUX_WAYS, { renderer: gpu.renderer, presents: always, tiles });
  const browsers = await Promise.all([pick(l.open), pick(l.open), pick(l.open)]);
  assert.deepEqual(browsers.map((b) => b.angle), [vulkan, vulkan, vulkan]);
  assert.equal(gpu.count, 1);
  assert.deepEqual(l.closed, []);

  /* no GPU (a CI runner, a server; llvmpipe is Mesa's software rasteriser): the default, which draws 2D canvases on
     the CPU, not SwiftShader by name */
  for (const said of [
    async () => 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)',
    async () => 'ANGLE (Mesa, Vulkan 1.3.255 (llvmpipe (LLVM 15.0.7, 256 bits) (0x00000000)), llvmpipe)',
    async () => 'none',
    async () => { throw new Error('page crashed'); },
  ]) {
    const software = reads(said);
    l = launcher(); pick = firstWay(LINUX_WAYS, { renderer: software.renderer, presents: always, tiles });
    const [first, second] = await Promise.all([pick(l.open), pick(l.open)]);
    assert.deepEqual([first.angle, second.angle], [[], []]);
    assert.deepEqual(l.opened, [vulkan, [], []]);
    assert.deepEqual(l.closed, [vulkan]);
    assert.equal(software.count, 1);
  }

  /* no Vulkan device at all (a sandbox with no GPU device nodes): the launch itself fails */
  const never = reads(async () => 'unused');
  l = launcher(true); pick = firstWay(LINUX_WAYS, { renderer: never.renderer, presents: always, tiles });
  assert.deepEqual((await pick(l.open)).angle, []);
  assert.deepEqual((await pick(l.open)).angle, []);
  assert.deepEqual(l.opened, [vulkan, [], []]);
  assert.equal(never.count, 0);

  /* Vulkan on a GPU that never shows a video's frames: decoding on the CPU when that shows them, else the default */
  for (const [shown, way] of /** @type {[string[] | null, string[]][]} */ ([[decoded, decoded], [null, []]])) {
    l = launcher();
    pick = firstWay(LINUX_WAYS, { renderer: gpu.renderer, presents: async (/** @type {any} */ b) => shown != null && b.angle.join() === shown.join(), tiles });
    assert.deepEqual((await pick(l.open)).angle, way);
    assert.deepEqual(l.opened, shown ? [vulkan, decoded] : [vulkan, decoded, []]);
  }

  /* a film whose video Vulkan never showed: Vulkan decoding on the CPU from then on */
  l = launcher();
  pick = firstWay(LINUX_WAYS, { renderer: gpu.renderer, presents: always, tiles });
  assert.deepEqual((await pick(l.open)).angle, vulkan);
  assert.equal(await pick.videoNotShown(), true);
  assert.deepEqual((await pick(l.open)).angle, decoded);
  assert.equal(await pick.videoNotShown(), false);
});

test('a browser that draws a page whose layers change frame after frame where they are passes the tile check; one that copies a tile into the one below fails it', { timeout: 60_000 }, async () => {
  const browser = await launch();
  try {
    assert.equal(await drawsTiles(browser), true);
    /* the red mark's drawing again in the tile below, as Vulkan drew it */
    const copied = `<!doctype html><style>html,body{margin:0;width:1920px;height:1080px;background:#04112a}
      i{position:absolute;left:528px;width:120px;height:75px;background:#f00022}</style>
      <i style="top:508px"></i><i style="top:764px"></i><script>window.drawAt = () => {};</script>`;
    assert.equal(await drawsTiles(browser, copied), false);
    /* nothing where the mark should be */
    assert.equal(await drawsTiles(browser, '<!doctype html><body style="margin:0;background:#04112a"><script>window.drawAt = () => {};</script>'), false);
  } finally {
    await browser.close();
  }
});

test('a browser launch opened says how it draws: its backend, chip, raster and video decoding', { timeout: 60_000 }, async () => {
  const browser = await launch();
  try {
    const switches = drawingOf(browser);
    assert.ok(switches.includes('--enable-gpu-rasterization') || switches.includes('--disable-gpu-rasterization'), switches.join(' '));
    assert.ok(switches.includes('--max-active-webgl-contexts=64'), switches.join(' '));
    assert.equal(webglContextsOf(browser), 64);
    if (process.platform === 'darwin') assert.ok(switches.includes('--use-angle=metal') && switches.includes('--force_high_performance_gpu'), switches.join(' '));
    if (process.platform === 'win32') assert.ok(switches.includes('--disable-dawn-features=use_dxc'), switches.join(' '));
    assert.ok(switches.every((s) => !s.startsWith('--openfilm-browser=')), 'not its marker');
    assert.deepEqual(drawingOf(/** @type {any} */ ({})), [], 'none for a browser it did not open');
  } finally {
    await browser.close();
  }
});

test('an explicit WebGL context limit overrides the default, malformed overrides are ignored, and FilmPage.gpu does not evict authored contexts', { timeout: 60_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-webgl-cap-'));
  writeFileSync(join(root, 'index.html'), `<!doctype html><style>body{margin:0;display:flex}canvas{width:40px;height:40px}</style><body><script>
const gls = Array.from({ length: 8 }, () => {
  const c = document.body.appendChild(document.createElement('canvas'));
  c.width = 40; c.height = 40;
  return c.getContext('webgl2', { preserveDrawingBuffer: true });
});
window.lostCount = () => gls.filter((g) => g.isContextLost()).length;
window.film = { duration: 1, frame() { for (const g of gls) { g.clearColor(0, 1, 0, 1); g.clear(g.COLOR_BUFFER_BIT); } } };
</script></body>`);
  writeFileSync(join(root, 'unread.html'), `<!doctype html><body><script>
window.seenInitSize = [window.innerWidth, window.innerHeight];
window.film = { duration: 1, frame() {} };
</script></body>`);
  writeFileSync(join(root, 'film.html'), filmHtml({
    stage: { w: 240, h: 320 },
    tracks: [{ clips: [{ id: 'u', src: 'unread.html', time: [0, 1], size: { w: 320, h: 180 }, box: { x: 0, y: 0, w: 240, h: 135 } }] }],
  }));
  const site = await serve(root, { renderRanges: [] });
  const browser = await launch({ args: ['--max-active-webgl-contexts=16', '--max-active-webgl-contexts=8', '--max-active-webgl-contexts=bad', '--max-active-webgl-contexts', '--max-active-webgl-contexts=4294967297'] });
  const fallbackBrowser = await launch({ args: ['--max-active-webgl-contexts=0', '--max-active-webgl-contexts'] });
  try {
    assert.deepEqual(drawingOf(browser).filter((s) => s.startsWith('--max-active-webgl-contexts=')), ['--max-active-webgl-contexts=16', '--max-active-webgl-contexts=8']);
    assert.equal(webglContextsOf(browser), 8);
    assert.equal(webglContextsOf(fallbackBrowser), 64);
    const film = await FilmPage.open(browser, site.url, 'index.html', { size: { w: 320, h: 40 } });
    try {
      assert.equal(film.maxGL, 8);
      assert.match(await film.gpu(), /\S/);
      assert.equal(await film.page.evaluate(() => window.lostCount()), 0, 'gpu() probed in its own tab without evicting the 8th context');
      await film.seek(0.5);
      assert.equal(film.lostGL.length, 0);
    } finally {
      await film.close();
    }
    const unreadFilm = await FilmPage.open(browser, site.url, 'film.html');
    try {
      await unreadFilm.seek(0.5);
      const seen = await unreadFilm.page.evaluate(() => document.getElementById('u').contentWindow.seenInitSize);
      assert.deepEqual(seen, [320, 180], 'unread clip initializes at its authored clip size before placement');
    } finally {
      await unreadFilm.close();
    }
  } finally {
    await fallbackBrowser.close();
    await browser.close();
    await site.close();
    rmSync(root, { recursive: true, force: true });
  }
});

if (process.platform === 'win32') test('Windows headless respects explicit Dawn compiler switches without overriding or duplicating them', { timeout: 60_000 }, async () => {
  for (const flag of ['--enable-dawn-features=use_dxc', '--disable-dawn-features=use_dxc']) {
    const browser = await launch({ args: [flag] });
    try {
      assert.deepEqual(drawingOf(browser).filter(s => s.includes('dawn-features=')), [flag]);
    } finally { await browser.close(); }
  }
});

for (const angle of ['d3d11', 'vulkan', 'swiftshader']) {
  test(`Windows 无界面渲染不会把图形复制到下一块（${angle}）`, { skip: process.platform !== 'win32', timeout: 60_000 }, async (t) => {
    const site = await serve(join(import.meta.dirname, '..', 'test', 'gpu-raster-tiles'));
    t.after(() => site.close());
    const browser = await launch({ args: [`--use-angle=${angle}`] });
    t.after(() => browser.close());
    const film = await FilmPage.open(browser, site.url, 'index.html');
    for (const frame of [40, 41]) {
      await film.seek(frame / 30);
      await film.capture();
    }
    await film.seek(42 / 30);
    const picture = await film.capture();
    const [marker, below] = await film.page.evaluate(async (base64) => {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const ctx = new OffscreenCanvas(1, 1).getContext('2d');
      return [520, 805].map((y) => {
        ctx.drawImage(image, 565, y, 1, 1, 0, 0, 1, 1);
        return [...ctx.getImageData(0, 0, 1, 1).data];
      });
    }, picture.toString('base64'));
    assert.deepEqual(marker, [240, 0, 34, 255], '图形应位于原位置');
    assert.ok(below[0] < 40 && below[3] === 255, `图形下方应只有背景，实际像素为 ${below}`);
  });
}

test('a browser shows a paused video\'s frame once sought; one that never presents it is told', { timeout: 60_000 }, async () => {
  const browser = await launch();
  try {
    assert.equal(await presentsVideo(browser), true);
    /* a compositor that never presents: the frame callback never comes */
    const never = { newPage: async () => {
      const page = await browser.newPage();
      await page.evaluate(() => { HTMLVideoElement.prototype.requestVideoFrameCallback = () => 0; });
      return page;
    } };
    assert.equal(await presentsVideo(/** @type {any} */ (never)), false);
    /* one that shows a frame, never the one sought: as slow as none at all */
    const wrong = { newPage: async () => {
      const page = await browser.newPage();
      await page.evaluate(() => {
        HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
          setTimeout(() => callback(performance.now(), /** @type {any} */ ({ mediaTime: this.currentTime + 1 })), 10);
          return 0;
        };
      });
      return page;
    } };
    assert.equal(await presentsVideo(/** @type {any} */ (wrong)), false);
  } finally {
    await browser.close();
  }
});

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a page\'s own video, moved and not waited for, is drawn once its frame is on screen: no second lost on one presented before `seeked` or there already, no other frame taken for it, and one coming on waited for as before', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-own-video-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=30:duration=3', '-pix_fmt', 'yuv420p', '-g', '15', join(dir, 'rec.mp4')]);
  /* a page that sets its video's time and does not wait for the seek (the host does): a frame on each time for a
     second, then held on one (a seek to where the video already is presents nothing) */
  writeFileSync(join(dir, 'page.html'), `<!doctype html><body style="margin:0"><video id="v" src="rec.mp4" muted playsinline preload="auto" style="width:320px;height:180px"></video>
<script>
const v = document.getElementById('v');
window.film = {
  duration: 3, width: 320, height: 180,
  ready: new Promise((r) => (v.readyState >= 2 ? r() : v.addEventListener('loadeddata', r, { once: true }))),
  frame(t) { v.style.visibility = window.hidden ? 'hidden' : 'visible'; v.currentTime = Math.min(t, 1); },
};
</script></body>`);
  const site = await serve(dir);
  const browser = await launch();
  try {
    const film = await FilmPage.open(browser, site.url, 'page.html');
    /* the first seek after the file loaded may never be presented (Chromium): not counted */
    await film.seek(0.4);
    const took = [];
    const pictures = [];
    for (let f = 15; f < 45; f++) {
      const t0 = performance.now();
      await film.seek(f / 30);
      took.push(performance.now() - t0);
      pictures.push(await film.capture());
      /* now and then, the same moment once every wait would have run out: the picture taken was the settled one */
      if (f % 7 === 0) {
        await new Promise((r) => setTimeout(r, 1500));
        assert.ok(pictures.at(-1).equals(await film.capture()), `frame ${f}: the picture taken is the one that stays`);
      }
    }
    /* the wait's limit is a second: before, most moving frames and every held one ran it out */
    const slow = took.filter((ms) => ms >= 900);
    assert.ok(slow.length <= 2, `${slow.length} of ${took.length} frames waited a second: ${took.map(Math.round)}`);
    /* each moving frame is its own picture, and the held ones the last of them */
    for (let i = 1; i <= 15; i++) assert.ok(!pictures[i].equals(pictures[i - 1]), `frame ${15 + i} is not frame ${14 + i}'s picture`);
    for (let i = 16; i < 30; i++) assert.ok(pictures[i].equals(pictures[15]), `frame ${15 + i}, held, is frame 30's picture`);
    await film.close();
    /* a browser whose frames presented are never the one the video holds (told by its time): none is taken for it,
       and the wait runs to its limit rather than draw another frame's picture */
    const other = await FilmPage.open(browser, site.url, 'page.html');
    await other.page.evaluate(() => {
      HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
        setTimeout(() => callback(0, /** @type {any} */ ({ mediaTime: this.currentTime + 1 })), 5);
        return 0;
      };
    });
    const t0 = performance.now();
    await other.seek(0.5);
    const waited = performance.now() - t0;
    assert.ok(waited >= 900 && waited < 2900, `${Math.round(waited)} ms`);
    await other.close();
    /* a video coming on (hidden as the last frame was drawn) is waited for as before: what was said presented while
       it was out of the picture proves nothing, the picture can keep the frame it had (Chromium). Here every seek's
       frame is said presented as the seek starts, before `seeked`, and never again */
    const coming = await FilmPage.open(browser, site.url, 'page.html');
    await coming.page.evaluate(() => {
      const asked = new WeakMap();
      HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
        if (!asked.has(this)) {
          asked.set(this, []);
          this.addEventListener('seeking', () => {
            const mediaTime = Math.round(Math.floor(this.currentTime * 30 + 1e-6) * 1e6 / 30) / 1e6;
            for (const said of asked.get(this).splice(0)) said(0, /** @type {any} */ ({ mediaTime }));
          });
        }
        asked.get(this).push(callback);
        return 1;
      };
      HTMLVideoElement.prototype.cancelVideoFrameCallback = function () { asked.get(this)?.splice(0); };
    });
    const timed = async (/** @type {number} */ t, hidden = false) => {
      await coming.page.evaluate((hidden) => { /** @type {any} */ (window).hidden = hidden; }, hidden);
      const t0 = performance.now();
      await coming.seek(t);
      return performance.now() - t0;
    };
    const first = await timed(15 / 30);
    const steady = await timed(16 / 30);
    const out = await timed(17 / 30, true);
    const on = await timed(18 / 30);
    const after = await timed(19 / 30);
    const all = `${[first, steady, out, on, after].map(Math.round)} ms`;
    assert.ok(first >= 900, `not followed yet, it is waited for as before: ${all}`);
    assert.ok(steady < 500, `in the picture since the last frame, its frame said presented before \`seeked\` counts: ${all}`);
    assert.ok(out < 500, `hidden, it is not waited for: ${all}`);
    assert.ok(on >= 900 && on < 2900, `coming on, it is waited for as before: ${all}`);
    assert.ok(after < 500, `in the picture again: ${all}`);
    await coming.close();
  } finally {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a page\'s own video whose file has no picture (a song kept as an .mp4) is not waited for: it presents no frame', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-own-sound-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:a', 'aac', join(dir, 'song.mp4')]);
  writeFileSync(join(dir, 'page.html'), `<!doctype html><body style="margin:0"><video id="v" src="song.mp4" preload="auto" style="width:320px;height:180px"></video>
<script>
const v = document.getElementById('v');
window.film = {
  duration: 3, width: 320, height: 180,
  ready: new Promise((r) => (v.readyState >= 2 ? r() : v.addEventListener('loadeddata', r, { once: true }))),
  frame(t) { v.currentTime = t; },
};
</script></body>`);
  const site = await serve(dir);
  const browser = await launch();
  try {
    const film = await FilmPage.open(browser, site.url, 'page.html');
    const took = [];
    for (let f = 0; f < 10; f++) {
      const t0 = performance.now();
      await film.seek(0.5 + f / 10);
      took.push(performance.now() - t0);
    }
    /* before, each ran out the wait for a frame (a second) */
    assert.ok(took.every((ms) => ms < 500), `${took.map(Math.round)} ms`);
    assert.ok(Math.abs(await film.page.evaluate(() => document.getElementById('v').currentTime) - 1.4) < 0.01, 'and it is where the page asked');
    await film.close();
  } finally {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a film drawn at twice its size stays there after its first picture: what it draws later is drawn at that pixel ratio, on a screen of its size', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-scale-'));
  /* a canvas sized as pages size theirs, by the pixel ratio at the frame */
  writeFileSync(join(dir, 'page.html'), `<!doctype html><body style="margin:0"><canvas id="c" style="width:320px;height:180px"></canvas>
<script>
const c = document.getElementById('c');
window.film = {
  duration: 1, width: 320, height: 180,
  frame() { c.width = Math.round(320 * devicePixelRatio); c.height = Math.round(180 * devicePixelRatio); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); },
};
</script></body>`);
  const site = await serve(dir);
  const browser = await launch();
  try {
    const film = await FilmPage.open(browser, site.url, 'page.html', { scale: 2 });
    const size = (/** @type {Buffer} */ png) => [png.readUInt32BE(16), png.readUInt32BE(20)];
    for (const t of [0, 0.5]) {
      await film.seek(t);
      assert.deepEqual(size(await film.capture()), [640, 360]);
    }
    /* before, the first picture put the page back at 1×, its screen 800 × 600: what it drew after was drawn at 1080p
       in a 4K export, and scaled up */
    assert.deepEqual(await film.page.evaluate(() => [devicePixelRatio, screen.width, screen.height, document.getElementById('c').width]), [2, 320, 180, 640]);
    assert.deepEqual(size(await film.capture({ width: 160 })), [160, 90], 'a smaller picture, as asked');
    await film.close();
  } finally {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A FilmPage whose CDP session fails `fails` times with `error`, then gives a picture. */
const flakyCapture = (fails, error) => {
  const page = new FilmPage();
  page.meta = { width: 4, height: 2 };
  page.scale = 1;
  page.asked = 0;
  page.waited = 0;
  page.cdp = { send: async () => { page.asked++; if (page.asked <= fails) throw new Error(error); return { data: Buffer.from('png').toString('base64') }; } };
  page.page = { evaluate: async () => { page.waited++; } };
  return page;
};

test('a revealed video with a seek listener gets a fresh picture without seeking again', async () => {
  const page = flakyCapture(0, '');
  page.pageReveals = true;
  page.unobservedReveals = async () => false;
  page.cdp.send = async () => ({ data: Buffer.from(++page.asked === 1 ? 'stale' : 'visible').toString('base64') });
  page.page.evaluate = async (task) => {
    assert.doesNotMatch(String(task), /__filmRefreshPageReveals/);
    page.waited++;
  };
  assert.equal(String(await page.capture()), 'visible');
  assert.equal(page.asked, 2);
  assert.equal(String(await page.capture()), 'visible');
  assert.equal(page.asked, 3);
  assert.equal(page.waited, 1);
});

test('a frame whose picture Chromium could not give is asked for again after two frames', async () => {
  const empty = 'cdpSession.send: Protocol error (Page.captureScreenshot): Unable to capture screenshot';
  const page = flakyCapture(2, empty);
  assert.equal(String(await page.capture()), 'png');
  assert.equal(page.asked, 3);
  assert.equal(page.waited, 2, 'two frames waited before each new ask');
  /* none at all: it fails with Chromium's words, which draw the render again in new browsers (browserFailed) */
  const never = flakyCapture(Infinity, empty);
  await assert.rejects(never.capture(), /Unable to capture screenshot/);
  assert.equal(never.asked, 4);
  /* another error is not asked again */
  const other = flakyCapture(1, 'cdpSession.send: Target closed');
  await assert.rejects(other.capture(), /Target closed/);
  assert.equal(other.asked, 1);
});

test('empty Mac and Windows capture replies retry the current composited frame and stop at the existing bound', { skip: !['darwin', 'win32'].includes(process.platform) }, async () => {
  for (const empties of [0, 1, 3, 4]) {
    const frame = flakyCapture(0, '');
    frame.cdp.send = async () => ({ data: ++frame.asked <= empties ? '' : Buffer.from('image').toString('base64') });
    if (empties < 4) assert.equal(String(await frame.capture()), 'image');
    else await assert.rejects(frame.capture(), /Unable to capture screenshot/);
    assert.equal(frame.asked, Math.min(empties + 1, 4));
    assert.equal(frame.waited, Math.min(empties, 3));
  }
});

test('media preparation sees the same requester as byte range substitution', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-media-reference-')));
  writeFileSync(join(root, 'cut.mp4'), 'abcdefgh');
  const prepared = [], served = [];
  const site = await serve(root, {
    prepare: (file, query, source, referer) => { prepared.push(referer); return Promise.resolve(); },
    swap: (file, query, source, referer) => { served.push(referer); return null; },
  });
  try {
    const sources = [site.url + '/film.html?x=1', site.url + '/child.html', undefined];
    for (const referer of sources) {
      const res = await fetch(site.url + '/cut.mp4', { headers: { range: 'bytes=1-3', ...(referer ? { referer } : {}) } });
      assert.equal(res.status, 206);
      assert.equal(await res.text(), 'bcd');
    }
    assert.deepEqual(prepared, sources);
    assert.deepEqual(served, sources);
    for (const flag of ['film-facts', 'of-original']) {
      const res = await fetch(site.url + '/cut.mp4?' + flag);
      await res.arrayBuffer();
    }
    assert.deepEqual(prepared, sources);
    assert.deepEqual(served, sources);
  } finally {
    await site.close();
    rmSync(root, { recursive: true, force: true });
  }
});

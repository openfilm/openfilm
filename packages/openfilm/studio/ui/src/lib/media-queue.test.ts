import { test } from 'node:test';
import assert from 'node:assert/strict';

/* the browser's side, as the queue sees it: requests that answer when told, pictures that load when told */
const asked: string[] = [];
const answers = new Map<string, () => void>();
let out = 0;
let most = 0;
const settle = (url: string) => new Promise<void>((done) => {
  out += 1;
  most = Math.max(most, out);
  answers.set(url, () => { out -= 1; answers.delete(url); done(); });
});
/* what Studio has made already, asked while the film plays (`kept=1`), and the pictures it was asked about */
const made = new Set<string>();
const looked: string[] = [];
(globalThis as { fetch: unknown }).fetch = async (url: string) => {
  if (url.endsWith('&kept=1')) { looked.push(url.slice(0, -7)); return Response.json({ kept: made.has(url.slice(0, -7)) }); }
  asked.push(url); await settle(url); return new Response('{}');
};
(globalThis as { Image: unknown }).Image = class {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(url: string) { asked.push(url); void settle(url).then(() => (url.includes('broken') ? this.onerror : this.onload)?.()); }
};
const { LIBRARY_PICTURES_IN_FLIGHT, MEDIA_IN_FLIGHT, holdMediaQueue, mediaFetch, mediaImage } = await import('./media-queue.ts');

const tick = () => new Promise((done) => setTimeout(done, 0));
const answer = async (url: string) => { answers.get(url)!(); await tick(); await tick(); };

test('scrubbing holds bulk probes and pictures without checking cached copies, but admits a direct request', async () => {
  asked.length = looked.length = 0;
  const release = holdMediaQueue('seek');
  const poster = '/api/projects/p1/media?what=poster&path=scrub.html';
  const folder = '/media?what=probe&path=folder.html';
  const film = '/media?what=probe&path=film-scene.html';
  const direct = '/media?what=probe&path=just-added.html';
  const pending = [mediaFetch(folder, undefined, 'background'), mediaFetch(film, undefined, 'timeline'),
    mediaImage(poster, undefined, 'visible'), mediaFetch(direct, undefined, 'visible')];
  await answer(direct);
  assert.deepEqual(asked, [direct]);
  assert.deepEqual(looked, []);
  release();
  assert.deepEqual(asked, [direct, film, poster]);
  await answer(film);
  await answer(folder);
  await answer(poster);
  await Promise.all(pending);
  asked.length = 0;
});

test('playback following a seek can show kept pictures without releasing the background queue', async () => {
  asked.length = looked.length = 0;
  const poster = '/api/projects/p1/media?what=poster&path=overlap.html';
  made.add(poster);
  const endSeek = holdMediaQueue('seek');
  const stop = holdMediaQueue();
  const pending = [mediaFetch('bulk-probe', undefined, 'timeline'), mediaImage(poster)];
  await tick();
  assert.deepEqual(looked, []);
  endSeek();
  endSeek();
  await tick();
  assert.deepEqual(asked, [poster]);
  await answer(poster);
  assert.equal(out, 0);
  stop();
  await answer('bulk-probe');
  await Promise.all(pending);
  asked.length = 0;
});

test('aborting a held probe settles it before playback stops without taking a slot', async () => {
  const release = holdMediaQueue();
  const controller = new AbortController();
  const url = '/cancelled-probe';
  let failure: unknown;
  const done = mediaFetch(url, { signal: controller.signal }, 'background').catch((error) => { failure = error; });
  controller.abort();
  await tick();
  release();
  assert.equal(failure, controller.signal.reason);
  await done;
  assert.ok(!asked.includes(url));
  await assert.rejects(mediaFetch(url, { signal: controller.signal }), { name: 'AbortError' });
  const next = ['slot-a', 'slot-b', 'slot-c'].map((path) => mediaFetch(path));
  assert.equal(out, MEDIA_IN_FLIGHT);
  for (const path of ['slot-a', 'slot-b', 'slot-c']) await answer(path);
  await Promise.all(next);
  asked.length = 0;
});

test('a few at a time; what a file is goes before its pictures; a picture no longer wanted is never asked for', async () => {
  let wanted = true;
  const got = [
    mediaImage('frame-1'), mediaImage('frame-2'), mediaImage('frame-3', () => wanted),
    mediaImage('frame-4'), mediaFetch('probe-1'),
  ];
  /* the same picture asked again while it waits: one request */
  const again = mediaImage('frame-4');
  await tick();
  assert.deepEqual(asked, ['frame-1', 'frame-2']);
  assert.equal(out, MEDIA_IN_FLIGHT);
  wanted = false;
  await answer('frame-1');
  assert.deepEqual(asked, ['frame-1', 'frame-2', 'probe-1'], 'the facts jump the pictures waiting');
  await answer('frame-2');
  assert.deepEqual(asked, ['frame-1', 'frame-2', 'probe-1', 'frame-4'], 'frame-3, no longer wanted, is skipped');
  await answer('probe-1');
  await answer('frame-4');
  assert.deepEqual(await Promise.all(got.map((p) => p.then((r) => (r instanceof Response ? 'response' : r)))), [true, true, null, true, 'response']);
  assert.equal(await again, true);
  assert.equal(most, MEDIA_IN_FLIGHT);
  /* loaded once: shown again without a turn or a request */
  assert.equal(await mediaImage('frame-1'), true);
  assert.equal(asked.filter((u) => u === 'frame-1').length, 1);
});

test('a picture that does not load says so, and is asked for again next time', async () => {
  asked.length = 0;
  const first = mediaImage('broken-1');
  await tick();
  await answer('broken-1');
  assert.equal(await first, false);
  const second = mediaImage('broken-1');
  await tick();
  await answer('broken-1');
  assert.equal(await second, false);
  assert.deepEqual(asked, ['broken-1', 'broken-1']);
});

test('web pages\' pictures, drawn a few at a time by the server, go two at a time; a media file\'s go beside them', async () => {
  asked.length = 0;
  const page = (n: number) => `/media?what=frame&path=scene-${n}.html`;
  const got = [mediaImage(page(1)), mediaImage(page(2)), mediaImage(page(3)), mediaFetch('/media?what=wave&path=assets/song.mp3')];
  await tick();
  assert.deepEqual(asked, [page(1), page(2), '/media?what=wave&path=assets/song.mp3'], 'two pages, and the sound is not behind them');
  await answer(page(1));
  assert.deepEqual(asked, [page(1), page(2), '/media?what=wave&path=assets/song.mp3', page(3)]);
  await answer('/media?what=wave&path=assets/song.mp3');
  await answer(page(2));
  await answer(page(3));
  await Promise.all(got);
});

test('a page\'s pictures do not wait behind a page\'s facts: one that is long in saying them holds no thumbnail', async () => {
  asked.length = 0;
  const p = (what: string, n: number) => `/media?what=${what}&path=scene-${n}.html`;
  /* the facts of a page that will not answer for a long while, asked first; then pictures, and other facts */
  const got = [mediaFetch(p('probe', 1)), mediaImage(p('poster', 2)), mediaFetch(p('probe', 3)), mediaImage(p('frame', 4)), mediaImage(p('frame', 5))];
  await tick();
  assert.deepEqual(asked, [p('probe', 1), p('poster', 2), p('frame', 4)], 'pictures are asked for beside the facts');
  await answer(p('poster', 2));
  assert.deepEqual(asked, [p('probe', 1), p('poster', 2), p('frame', 4), p('frame', 5)], 'the pictures go on, two at a time, while the facts are still out');
  await answer(p('frame', 4));
  await answer(p('frame', 5));
  assert.deepEqual(asked, [p('probe', 1), p('poster', 2), p('frame', 4), p('frame', 5)], 'the other facts wait for the first');
  await answer(p('probe', 1));
  await answer(p('probe', 3));
  await Promise.all(got);
});

test('visible cards go before timeline thumbnails and background scans', async () => {
  asked.length = 0;
  /* this line's own count: the pages before it went beside the files, in lines of their own */
  most = 0;
  const got = [
    mediaFetch('scan-running-1', undefined, 'background'),
    mediaFetch('scan-running-2', undefined, 'background'),
    mediaFetch('scan-waiting', undefined, 'background'),
    mediaImage('timeline-frame'),
    mediaImage('visible-card', undefined, 'visible'),
  ];
  await tick();
  assert.deepEqual(asked, ['scan-running-1', 'scan-running-2']);
  await answer('scan-running-1');
  assert.equal(asked.at(-1), 'visible-card');
  await answer('scan-running-2');
  assert.equal(asked.at(-1), 'timeline-frame');
  await answer('visible-card');
  assert.equal(asked.at(-1), 'scan-waiting');
  await answer('timeline-frame');
  await answer('scan-waiting');
  await Promise.all(got);
  assert.equal(most, MEDIA_IN_FLIGHT);
});

test('playback holds queued pictures, strips and scans while letting probes use the freed connections', async () => {
  asked.length = 0;
  most = 0;
  const running = [mediaImage('running-picture'), mediaFetch('running-scan', undefined, 'background')];
  const queued = [
    mediaFetch('scan-after-play', undefined, 'background'),
    mediaImage('normal-picture'),
    mediaFetch('visible-strip', undefined, 'thumbnail'),
    mediaImage('visible-picture', undefined, 'visible'),
  ];
  const release = holdMediaQueue();
  const another = holdMediaQueue();
  const probes = [mediaFetch('normal-probe'), mediaFetch('visible-probe', undefined, 'visible')];
  await answer('running-picture');
  await answer('running-scan');
  assert.deepEqual(asked, ['running-picture', 'running-scan', 'visible-probe', 'normal-probe']);
  release();
  release();
  await answer('visible-probe');
  await answer('normal-probe');
  assert.equal(out, 0, 'the second hold still applies');
  another();
  await tick();
  assert.deepEqual(asked.slice(4), ['visible-strip', 'visible-picture']);
  await answer('visible-strip');
  await answer('visible-picture');
  assert.deepEqual(asked.slice(6), ['normal-picture', 'scan-after-play']);
  await answer('normal-picture');
  await answer('scan-after-play');
  await Promise.all([...running, ...probes, ...queued]);
  assert.equal(most, MEDIA_IN_FLIGHT);
});

test('holds also cover idle page lines and recheck whether a picture is wanted on each resume', async () => {
  asked.length = 0;
  const page = (n: number) => `/media?what=frame&path=held-${n}.html`;
  const scan = '/media?what=probe&path=held-scan.html';
  const probe = '/media?what=probe&path=held-probe.html';
  const release = holdMediaQueue();
  let wanted = true;
  const stale = mediaImage(page(0), () => wanted);
  const shared = mediaImage(page(1), () => wanted);
  const again = mediaImage(page(1));
  const queued = [mediaImage(page(2)), mediaImage(page(3)), mediaFetch(scan, undefined, 'background')];
  const active = mediaFetch(probe);
  await tick();
  assert.deepEqual(asked, [probe]);
  await answer(probe);
  wanted = false;
  release();
  assert.equal(await stale, null);
  await tick();
  assert.deepEqual(asked, [probe, scan, page(1), page(2)]);
  const resume = holdMediaQueue();
  await answer(page(1));
  await answer(page(2));
  await answer(scan);
  assert.equal(out, 0);
  resume();
  await tick();
  assert.equal(asked.at(-1), page(3));
  await answer(page(3));
  assert.deepEqual(await Promise.all([shared, again]), [true, true]);
  await Promise.all([...queued, active]);
});

test('while the film plays, a picture made already is shown, one at a time; one still to be made waits for the pause', async () => {
  asked.length = 0; looked.length = 0;
  const poster = (n: number) => `/api/projects/p1/media?what=poster&path=s0${n}.html&v=1`;
  const saved = '/api/saved/media?what=poster&path=clip.mp4&v=1', library = '/api/library/file?path=community/v1/sticker/play-1/poster.png';
  const soon = async () => { for (let i = 0; i < 6; i++) await tick(); };
  for (const url of [poster(1), poster(3), saved]) made.add(url);
  const release = holdMediaQueue();
  /* a media pane opened over a film that is playing */
  const got = [1, 2, 3].map((n) => mediaImage(poster(n), undefined, 'visible'));
  const others = [mediaImage(saved, undefined, 'visible'), mediaImage(library, undefined, 'visible'), mediaImage('https://film.test/photo.png', undefined, 'visible')];
  const gone = mediaImage(poster(4), () => false, 'visible');
  await soon();
  assert.deepEqual(asked, [poster(1)], 'one at a time');
  await answer(poster(1)); await soon();
  assert.deepEqual(asked, [poster(1), poster(3)], 'the second is not made: it is passed over');
  await answer(poster(3)); await soon();
  assert.equal(await gone, null, 'not wanted any more: Studio is not asked of it');
  await answer(saved); await soon();
  await answer(library); await soon();
  assert.deepEqual(asked, [poster(1), poster(3), saved, library]);
  assert.deepEqual(looked, [poster(1), poster(2), poster(3), saved], 'each asked about once');
  assert.equal(out, 0);
  release();
  await soon();
  assert.deepEqual(asked.slice(4).sort(), [poster(2), 'https://film.test/photo.png'].sort(), 'the rest once it is paused');
  await answer(poster(2)); await answer('https://film.test/photo.png');
  assert.deepEqual(await Promise.all([...got, ...others]), [true, true, true, true, true, true]);
});

test('paused while Studio is asked: the picture has its turn once', async () => {
  asked.length = 0;
  const url = '/api/projects/p1/media?what=poster&path=once.html&v=1';
  made.add(url);
  const release = holdMediaQueue();
  const got = mediaImage(url, undefined, 'visible');
  release();
  for (let i = 0; i < 6; i++) await tick();
  assert.deepEqual(asked, [url]);
  await answer(url);
  assert.equal(await got, true);
});

test('the library\'s own pictures: many at a time in the desktop app, in turn with the others in a browser', async () => {
  const poster = (where: string, n: number) => `/api/library/file?path=community/v1/sticker/${where}-${n}/poster.png`;
  asked.length = 0;
  const few = [mediaImage(poster('browser', 1)), mediaImage(poster('browser', 2)), mediaImage(poster('browser', 3))];
  await tick();
  assert.equal(asked.length, MEDIA_IN_FLIGHT);
  for (let n = 1; n <= 3; n++) await answer(poster('browser', n));
  await Promise.all(few);
  const page = globalThis as { window?: unknown };
  try {
    /* an app that does not say it takes as many is a browser in this */
    page.window = { openfilmHost: {} };
    asked.length = 0;
    const two = [1, 2, 3].map((n) => mediaImage(poster('older', n)));
    await tick();
    assert.equal(asked.length, MEDIA_IN_FLIGHT);
    for (let n = 1; n <= 3; n++) await answer(poster('older', n));
    await Promise.all(two);
    page.window = { openfilmHost: { manyConnections: true } };
    asked.length = 0;
    const many = Array.from({ length: LIBRARY_PICTURES_IN_FLIGHT + 4 }, (_, n) => mediaImage(poster('app', n)));
    /* a file of the person's own still finds its place at once: another line */
    const own = mediaImage('/api/saved/media?what=poster&path=saved/a.jpg');
    await tick();
    assert.equal(asked.length, LIBRARY_PICTURES_IN_FLIGHT + 1);
    assert.equal(asked.at(-1), '/api/saved/media?what=poster&path=saved/a.jpg');
    while (answers.size) await answer([...answers.keys()][0]!);
    assert.ok((await Promise.all([...many, own])).every((had) => had === true));
  } finally { delete page.window; }
});

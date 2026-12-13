import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastSpeed, preconnect, rememberSpeed, streamConfig, touchOrigin, waitedPicture, warmStream } from './film-stream.ts';

const MASTER = 'https://media.test/films/mika/f/v1/master.m3u8';
const files: Record<string, string> = {
  [MASTER]: [
    '#EXTM3U', '#EXT-X-VERSION:7',
    '#EXT-X-STREAM-INF:BANDWIDTH=5755668,RESOLUTION=1440x1080', 'v0/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=3364008,RESOLUTION=960x720', 'v1/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=1563288,RESOLUTION=640x480', 'v2/index.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=977010,RESOLUTION=480x360', 'v3/index.m3u8',
  ].join('\n'),
  ...Object.fromEntries([0, 1, 2, 3].map((n) => [`https://media.test/films/mika/f/v1/v${n}/index.m3u8`,
    ['#EXTM3U', '#EXT-X-TARGETDURATION:4', `#EXT-X-MAP:URI="init_${n}.mp4"`, '#EXTINF:4.0,', 'seg_00000.m4s', '#EXTINF:4.0,', 'seg_00001.m4s', '#EXT-X-ENDLIST'].join('\n')])),
};
/** The media server: each address asked kept, in order. */
function media() {
  const asked: string[] = [];
  globalThis.fetch = (async (url: string) => {
    asked.push(String(url));
    return new Response(files[String(url)] ?? 'piece', { status: 200 });
  }) as typeof fetch;
  return asked;
}
const settle = () => new Promise((r) => setTimeout(r, 10));

test('a film starts with no test piece, at the speed last measured (2.5 Mb/s before any), a minute held ahead', () => {
  const config = streamConfig();
  assert.equal(config.testBandwidth, false);
  assert.equal(config.startLevel, -1);
  assert.equal(config.maxBufferLength, 60);
  assert.equal(config.abrEwmaDefaultEstimate, lastSpeed() ?? 2_500_000);
});

test('pieces from the cache say nothing of the connection; the rest are averaged and kept within bounds', () => {
  const before = lastSpeed();
  rememberSpeed(2_000_000, 5);
  rememberSpeed(50_000, 900);
  assert.equal(lastSpeed(), before, 'a piece read in 5 ms came from the cache; a small one says too little');
  rememberSpeed(1_000_000, 1000);
  assert.equal(lastSpeed(), before === null ? 8_000_000 : Math.round(before * 0.6 + 8_000_000 * 0.4));
  for (let i = 0; i < 20; i++) rememberSpeed(100_000_000, 100);
  assert.ok((lastSpeed() ?? 0) <= 12_000_000 && (lastSpeed() ?? 0) > 11_900_000, 'no more than 12 Mb/s is kept');
  for (let i = 0; i < 40; i++) rememberSpeed(200_000, 10_000);
  assert.ok((lastSpeed() ?? 0) >= 300_000 && (lastSpeed() ?? 0) < 301_000, 'nor less than 0.3 Mb/s');
});

test('a film read ahead: its master, the playlist of the size it starts in and its init piece; its first piece once asked whole', async () => {
  for (let i = 0; i < 40; i++) rememberSpeed(1_000_000, 2500); /* 3.2 Mb/s: 720p's 3.36 is past it, 480p starts */
  const asked = media();
  warmStream(MASTER);
  await settle();
  assert.deepEqual(asked, [MASTER, 'https://media.test/films/mika/f/v1/v2/index.m3u8', 'https://media.test/films/mika/f/v1/v2/init_2.mp4']);
  warmStream(MASTER);
  await settle();
  assert.equal(asked.length, 3, 'read once');
  warmStream(MASTER, true);
  await settle();
  assert.deepEqual(asked.slice(3), ['https://media.test/films/mika/f/v1/v2/seg_00000.m4s']);
  warmStream(MASTER, true);
  await settle();
  assert.equal(asked.length, 4, 'its first piece read once');
});

test('what is not a stream is not read ahead', async () => {
  const asked = media();
  warmStream('https://media.test/films/mika/f/v1/preview.mp4', true);
  warmStream(null, true);
  await settle();
  assert.deepEqual(asked, []);
});

test('a poster sent to the CDN and not there yet is asked for again from Studio, which waits; once only, and only a poster', () => {
  assert.equal(waitedPicture('/api/community/films/nenov/or/poster?v=abc'), '/api/community/films/nenov/or/poster?v=abc&wait=1');
  assert.equal(waitedPicture('/api/community/films/nenov/or/poster?v=abc&wait=1'), null);
  assert.equal(waitedPicture('/api/community/tutorials/nenov/or/cover?v=1'), null);
  assert.equal(waitedPicture('https://assets.openfilm.dev/films/nenov/or/picture-a.jpg'), null);
});

test('a connection to where films come from is opened each way once, again after a while; the link it took is taken away', async () => {
  const head: Array<{ rel: string; href: string; crossOrigin: string | null; gone: boolean }> = [];
  const was = (globalThis as { document?: unknown }).document;
  (globalThis as { document?: unknown }).document = {
    createElement: () => { const link = { rel: '', href: '', crossOrigin: null as string | null, gone: false, remove() { link.gone = true; } }; return link; },
    head: { appendChild: (link: (typeof head)[number]) => { head.push(link); } },
  };
  const realTimeout = globalThis.setTimeout;
  const later: Array<() => void> = [];
  globalThis.setTimeout = ((fn: () => void) => { later.push(fn); return 0; }) as unknown as typeof setTimeout;
  try {
    const t = 5_000_000;
    assert.equal(preconnect('https://cdn.test/films/a/b/picture-1.jpg', { pictures: true, now: t }), true);
    assert.equal(preconnect('https://cdn.test/films/a/b/v1/master.m3u8', { now: t }), true);
    assert.equal(preconnect('https://cdn.test/films/c/d/v1/master.m3u8', { now: t + 1000 }), false, 'one each way');
    assert.equal(preconnect('not an address', { now: t }), false);
    assert.equal(preconnect('https://cdn.test/x.jpg', { pictures: true, now: t + 9_000 }), true, 'asked again after a while');
    assert.deepEqual(head.map((l) => [l.rel, l.href, l.crossOrigin]), [
      ['preconnect', 'https://cdn.test', null], ['preconnect', 'https://cdn.test', 'anonymous'], ['preconnect', 'https://cdn.test', null]]);
    for (const fn of later) fn();
    assert.ok(head.every((l) => l.gone));
  } finally {
    globalThis.setTimeout = realTimeout;
    (globalThis as { document?: unknown }).document = was;
  }
});

test('a connection used, not only opened: one small request a while, with cookies as a picture asks, never from the cache', async () => {
  const asked: Array<[string, RequestInit | undefined]> = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => { asked.push([String(url), init]); return new Response(''); }) as typeof fetch;
  const t = 9_000_000;
  assert.equal(touchOrigin('https://touch.test/films/a/b/v1/master.m3u8', { now: t }), true);
  assert.equal(touchOrigin('https://touch.test/films/c/d/v1/master.m3u8', { now: t + 5_000 }), false);
  assert.equal(touchOrigin('http://touch.test/x', { now: t }), false, 'only https');
  assert.equal(touchOrigin(undefined, { now: t }), false);
  assert.equal(touchOrigin('https://touch.test/films/c/d/v1/master.m3u8', { now: t + 31_000 }), true);
  assert.deepEqual(asked.map(([u, i]) => [u, i?.mode, i?.credentials, i?.cache]), [
    ['https://touch.test/films/a/b/v1/master.m3u8', 'no-cors', 'include', 'no-store'],
    ['https://touch.test/films/c/d/v1/master.m3u8', 'no-cors', 'include', 'no-store']]);
});

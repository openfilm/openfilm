import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverLook, fetchLibraryItem, libraryBox, fromLibrary, libraryDragItem, mayNeedFetch, soundLook, waveUrl, type LibraryItem } from './library.ts';

const page: LibraryItem = { id: 'effects/snow', cat: 'effect', group: 'ambience', name: { en: 'Snow' }, kind: 'page', durationMs: 4000, src: 'snow.html' };
const sound: LibraryItem = { id: 'sounds/whoosh.m4a', cat: 'sound', group: 'transition', name: { en: 'Whoosh' }, kind: 'sound', durationMs: 700 };
const look: LibraryItem = { id: 'filters/bw', cat: 'filter', group: 'mono', name: { en: 'Black and white' }, kind: 'look', filter: 'grayscale(1)' };

test('filter and transition parameters need no asset availability check, while pages and music still do', () => {
  const id = 'community/v1/filter/warm-film';
  for (const kind of ['look', 'fade', 'motion', 'textstyle', 'textmotion'] as const) {
    assert.equal(mayNeedFetch({ id, kind }), false, kind);
  }
  assert.equal(mayNeedFetch({ ...page, id: 'community/v1/effect/snow' }), true);
  assert.equal(mayNeedFetch({ id: 'templates/intro', kind: 'group', music: 'audio/intro.mp3' }), true);
});

test('preview and insertion await one shared download, then a failed attempt can be retried', async () => {
  const fetch = globalThis.fetch;
  let requests = 0;
  let finish!: (response: Response) => void;
  globalThis.fetch = () => { requests += 1; return new Promise<Response>((done) => { finish = done; }); };
  try {
    const preview = fetchLibraryItem('stickers/emoji/shared');
    const insertion = fetchLibraryItem('stickers/emoji/shared');
    assert.equal(requests, 1);
    assert.equal(preview, insertion);
    finish(new Response('{"ok":false}', { headers: { 'content-type': 'application/json' } }));
    assert.deepEqual(await Promise.all([preview, insertion]), [false, false]);
    const retry = fetchLibraryItem('stickers/emoji/shared');
    assert.equal(requests, 2);
    finish(new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }));
    assert.equal(await retry, true);
  } finally { globalThis.fetch = fetch; }
});

test('a page or a sound is dragged as a thing to take into the project; a look as what goes on a clip', () => {
  assert.deepEqual(libraryDragItem(page, 'Snow'), {
    path: 'openfilm/effects/snow/files/snow.html', name: 'Snow', kind: 'mg', durationMs: 4000, reflows: true, saved: 'openfilm/effects/snow',
  });
  const sticker = libraryDragItem({ ...page, id: 'stickers/heart', src: 'heart.html', w: 400, h: 400 }, 'Heart');
  assert.equal(sticker?.w, 400);
  assert.equal(sticker?.reflows, undefined);
  assert.deepEqual(libraryDragItem(sound, 'Whoosh'), { path: 'openfilm/sounds/whoosh.m4a', name: 'Whoosh', kind: 'audio', durationMs: 700, saved: 'openfilm/sounds/whoosh.m4a' });
  assert.deepEqual(libraryDragItem(look, 'B&W'), { path: 'openfilm/filters/bw', name: 'B&W', kind: 'other', saved: 'openfilm/filters/bw', apply: 'look' });
});

test('a project file came from the library when it is a page taken from it, or one of its sounds by its name', () => {
  assert.ok(fromLibrary('saved/openfilm/effects-snow/snow.html', [page, sound]));
  assert.ok(fromLibrary('assets/whoosh.m4a', [page, sound]));
  assert.ok(!fromLibrary('assets/voice/whoosh.m4a', [page, sound]));
  assert.ok(!fromLibrary('assets/talk.mp4', [page, sound]));
  assert.ok(!fromLibrary('saved/mine/clip.html', [page, sound]));
});

test('a sound\'s waveform is beside it in waves/', () => {
  assert.equal(waveUrl(sound), '/api/library/file?path=sounds%2Fwaves%2Fwhoosh.png&v=2');
  assert.equal(waveUrl({ ...sound, id: 'audio/music/cozy-morning-3f2a1c.mp3', cat: 'music' }), '/api/library/file?path=audio%2Fmusic%2Fwaves%2Fcozy-morning-3f2a1c.png&v=2');
});

test('a sound\'s tile and a track\'s cover are its own, the same each time, in its group\'s colors', () => {
  const a = { id: 'audio/sfx/door-knock-1a2b3c.mp3', group: 'foley' };
  const b = { id: 'audio/sfx/rain-on-glass-4d5e6f.mp3', group: 'foley' };
  assert.deepEqual(soundLook(a), soundLook({ ...a }));
  assert.notDeepEqual(soundLook(a), soundLook(b));
  const hues = (look: { background: string }) => [...look.background.matchAll(/hsl\((\d+) /g)].map((m) => Number(m[1]));
  assert.ok(hues(soundLook(a)).every((h) => h >= 28 && h <= 58), 'foley is amber');
  const track = { id: 'audio/music/cozy-morning-abc123.mp3', group: 'calm' };
  assert.deepEqual(coverLook(track), coverLook({ ...track }));
  assert.notDeepEqual(coverLook(track), coverLook({ ...track, id: 'audio/music/night-drive-def456.mp3' }));
});

test('a sticker goes in the middle of the picture, a third of its height, in its own shape; a page without a size covers it', () => {
  assert.deepEqual(libraryBox({ w: 400, h: 200 }, { w: 1920, h: 1080 }), { x: 636, y: 378, w: 648, h: 324 });
  assert.equal(libraryBox({}, { w: 1920, h: 1080 }), null);
});

test('a line of words goes in a wide box of its own: no wider than the picture allows, a line below near the bottom', () => {
  assert.deepEqual(libraryBox({ w: 1600, h: 260, fit: 0.14 }, { w: 1920, h: 1080 }), { x: 496, y: 465, w: 929, h: 151 });
  assert.deepEqual(libraryBox({ w: 1600, h: 260, fit: 0.14 }, { w: 1080, h: 1920 }), { x: 54, y: 881, w: 972, h: 158 });
  assert.equal(libraryBox({ w: 1600, h: 260, fit: 0.1, low: true }, { w: 1920, h: 1080 })!.y, 853);
});

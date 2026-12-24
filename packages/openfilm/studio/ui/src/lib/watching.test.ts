/** A video to follow, watched before anything is made: one at a time, waited for, let go of, known again. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HostWatching } from './host.ts';
import { createWatching, watchedReference, type Watched, type Ways } from './watching.ts';

const film = (more: Partial<Watched> = {}): Watched => ({
  id: '0123456789abcdef0123', title: 'Three days by the sea', page: 'https://web.test/a', site: 'Web', length: 3000, w: 720, h: 1280, sound: true,
  shots: [{ at: 0, for: 1200 }, { at: 1200, for: 1800 }], stills: 2, colors: ['#104030'], file: '/cache/film.mp4', until: Date.now() + 86_400_000, ...more,
});
/** Playing that goes on until it is told to end. */
function played() {
  const calls: { address: string; told: (now: HostWatching) => void; end: (got: Watched | { failed: 'none' | 'left' }) => void; left: boolean }[] = [];
  const play: Ways['play'] = (address, told, signal) => new Promise((done) => {
    const call = { address, told, end: done, left: false };
    signal.addEventListener('abort', () => { call.left = true; done({ failed: 'left' }); });
    calls.push(call);
  });
  return { calls, ways: (more: Partial<Ways> = {}): (() => Ways) => () => ({ play, had: async () => null, apart: async () => film({ page: undefined }), ...more }) };
}
const soon = () => new Promise((done) => { setTimeout(done, 5); });

test('what is known of it as it goes on, and once it is over', async () => {
  const { calls, ways } = played();
  const watching = createWatching(ways());
  const states: string[] = [];
  watching.subscribe(() => { const now = watching.get(); if (now && states.at(-1) !== now.state) states.push(now.state); });
  watching.begin('https://web.test/a');
  await soon();
  const [call] = calls;
  call!.told({ do: 'seen', page: { url: 'https://web.test/a', title: 'Three days by the sea' } });
  call!.told({ do: 'before' });
  call!.told({ do: 'watching', at: 1500, length: 3000, still: 'data:1' });
  call!.told({ do: 'watching', at: 1800, length: 3000 });
  assert.deepEqual([watching.get()?.seen?.title, watching.get()?.at, watching.get()?.stills], ['Three days by the sea', 1800, [{ share: 0.5, src: 'data:1' }]]);
  call!.told({ do: 'learning' });
  call!.end(film());
  await soon();
  assert.deepEqual(states, ['looking', 'before', 'playing', 'learning', 'known']);
  /* known for as long as it is there: not played again */
  watching.end();
  watching.begin('https://web.test/a');
  assert.equal(watching.get()?.state, 'known');
  assert.equal(calls.length, 1);
  /* its day is nearly over: it is */
  watching.begin('https://web.test/b');
  await soon();
  calls[1]!.end(film({ until: Date.now() + 60_000 }));
  await soon();
  assert.equal(watching.get()?.state, 'known');
  watching.begin('https://web.test/b');
  await soon();
  assert.deepEqual([watching.get()?.state, calls.length], ['looking', 3]);
});

test('one at a time: another takes its place, and what is still said of the first is not heard', async () => {
  const { calls, ways } = played();
  const watching = createWatching(ways());
  watching.begin('https://web.test/a');
  await soon();
  watching.begin('https://web.test/b');
  await soon();
  calls[0]!.told({ do: 'watching', at: 1, length: 2 });
  assert.deepEqual([calls[0]!.left, calls[1]!.left, watching.get()?.of, watching.get()?.state], [true, false, 'https://web.test/b', 'looking']);
  watching.end();
  assert.deepEqual([calls[1]!.left, watching.get()], [true, null]);
});

test('waited for: what comes of it, nothing when nothing did, nothing when one does not want to wait', async () => {
  const { calls, ways } = played();
  const watching = createWatching(ways());
  const got = watching.settled('https://web.test/a');
  await soon();
  assert.equal(watching.get()?.awaited, true);
  calls[0]!.end(film());
  assert.equal((await got)?.title, 'Three days by the sea');
  assert.equal(watching.get()?.awaited, false);
  const none = watching.settled('https://web.test/b');
  await soon();
  calls[1]!.end({ failed: 'none' });
  assert.equal(await none, null);
  assert.deepEqual([watching.get()?.state, watching.get()?.why, watching.get()?.awaited], ['failed', 'none', false]);
  const skipped = watching.settled('https://web.test/c');
  await soon();
  watching.skip();
  assert.equal(await skipped, null);
  assert.deepEqual([calls[2]!.left, watching.get()?.why], [true, 'left']);
});

test('one taken apart that day is not played again; a file is read where it is; without the app no link is watched', async () => {
  const { calls, ways } = played();
  const again = createWatching(ways({ had: async () => film() }));
  assert.equal((await again.settled('https://web.test/a'))?.id, film().id);
  assert.equal((await again.settled('/Movies/a.mp4'))?.page, undefined);
  assert.equal(calls.length, 0);
  const broken = createWatching(ways({ apart: async () => { throw new Error('unread'); } }));
  assert.equal(await broken.settled('/Movies/b.mp4'), null);
  assert.equal(broken.get()?.why, 'file');
  const plain = createWatching(() => ({ had: async () => null, apart: async () => film() }));
  assert.deepEqual([plain.can('https://web.test/a'), plain.can('/a.mp4'), plain.can('')], [false, true, false]);
  assert.equal(await plain.settled('https://web.test/a'), null);
});

test('what the agent is told: where it is and until when, that nothing of it is used, its shots, within what a reference may say', () => {
  const said = watchedReference(film({ part: true, until: Date.UTC(2026, 11, 25, 9, 30) }), [['Shots', '2']]);
  assert.deepEqual([said.link, said.label, said.kind, said.image?.src, said.card?.rows], ['https://web.test/a', 'Three days by the sea', 'watched', '/api/watched/0123456789abcdef0123/0.jpg', [['Shots', '2']]]);
  for (const words of ['at /cache/film.mp4 until 2026-12-25T09:30Z', '720×1280, 3 s (only its beginning', 'neither it nor any picture, music or voice of it goes into the project or the film', 'begin at (s): 0, 1.2.', '#104030']) assert.ok(said.facts.includes(words), words);
  const many = watchedReference(film({ shots: Array.from({ length: 400 }, (_, i) => ({ at: i * 1234, for: 1234 })) }), []);
  assert.ok(many.facts.length <= 2000 && many.facts.includes('280 more'), `${many.facts.length}`);
});

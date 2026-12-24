import assert from 'node:assert/strict';
import test from 'node:test';
import { factsOf, fitOf, fitting, looksFitting } from './library-fit.ts';

const film = { name: '京都旅行', durationMs: 30_000, shotMs: 1200, talks: true };
const song = (id: string, more: Partial<{ tags: string[]; durationMs: number; bpm: number; energy: number }>) => ({ id, tags: [], durationMs: 60_000, ...more });

test('a piece is offered with what makes it go with the film, the strongest reason first', () => {
  assert.equal(fitOf(song('a', { tags: ['travel'], durationMs: 30_500 }), film, 'zh-CN')?.why, '适合旅行，31 秒，和片子差不多长');
  assert.equal(fitOf(song('b', { tags: ['calm'], energy: 1 }), film, 'zh-CN')?.why, '安静，不抢说话');
  assert.equal(fitOf(song('c', { bpm: 140, energy: 4 }), film, 'en')?.why, 'keeps up with quick cuts');
});
test('one that nothing speaks for is not offered', () => {
  assert.equal(fitOf(song('d', { tags: ['horror'], bpm: 100 }), film, 'en'), null);
  assert.deepEqual(fitting([song('d', { tags: ['horror'] })], (one) => one, film, 'en', 3), []);
});
test('the best come first, and not all for the same reason', () => {
  const songs = [song('1', { tags: ['travel'] }), song('2', { tags: ['travel'] }), song('3', { tags: ['travel'] }), song('4', { tags: ['travel'], durationMs: 30_000 })];
  const picked = fitting(songs, (one) => one, film, 'en', 3).map((one) => one.song.id);
  assert.equal(picked[0], '4');
  assert.equal(picked.length, 3);
  assert.equal(fitting(songs, (one) => one, film, 'en', 4).length, 4);
});
test('a film is known by its document: its length, its shots, whether someone talks', () => {
  const doc = { tracks: [{ clips: [{ src: 'assets/a.mp4#t=2,3' }, { src: 'assets/b.jpg#t=0,3' }] }, { clips: [{ src: 'assets/audio/vo/line-1.mp3#t=0,4', at: 1 }] }] };
  assert.deepEqual(factsOf('x', doc), { name: 'x', durationMs: 5000, shotMs: 2000, talks: true });
  assert.deepEqual(factsOf('y', null), { name: 'y', durationMs: 0, shotMs: 0, talks: false });
});
test('the length of a film with a clip that plays its whole file is not guessed', () => {
  assert.equal(factsOf('z', { tracks: [{ clips: [{ src: 'assets/a.mp4' }, { src: 'assets/b.jpg#t=0,3' }] }] }).durationMs, 0);
});
test('the looks a film goes in are told by what its name says it is about', () => {
  const looks = [{ id: 'bw', tags: ['bw'] }, { id: 'coast', tags: ['nature'] }, { id: 'sun', tags: ['travel', 'warm-tone'] }, { id: 'sea', tags: ['nature', 'travel'] }, { id: 'tasty', tags: ['cooking'] }];
  const ids = (name: string, most = 6) => looksFitting(looks, (one) => one.tags, name, most).map((one) => one.id);
  assert.deepEqual(ids('京都旅行'), ['sea', 'sun', 'coast']);
  assert.deepEqual(ids('京都旅行', 1), ['sea']);
  assert.deepEqual(ids('夏天的咖啡店'), ['tasty']);
  assert.deepEqual(ids('未命名 3'), []);
});

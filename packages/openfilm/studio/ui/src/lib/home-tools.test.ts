import assert from 'node:assert/strict';
import test from 'node:test';
import { COMMON_SCENES } from './home-page.ts';
import { besideTop, found, headingFor, installedBefore, parseRecent, parseStandings, standingOf, starOf, withRecent } from './home-tools.ts';

test('a tool is starred as the same thing wherever it is', () => {
  assert.equal(starOf('scene:follow-Video'), 'skill:chat/follow-video');
  assert.equal(starOf('skill:mira/rain'), 'skill:mira/rain');
  assert.equal(starOf('voice:doubao/a_b'), 'voice:doubao/a_b');
  assert.equal(starOf('voice:openfilm/my:0f3c-1'), 'own-voice:0f3c-1');
  assert.equal(starOf('connector:pexels'), 'connector:pexels');
});

test('what was used last comes first, once, and what is no thing is left out', () => {
  assert.deepEqual(withRecent(['skill:a/b', 'skill:c/d'], 'skill:c/d'), ['skill:c/d', 'skill:a/b']);
  assert.equal(withRecent(Array.from({ length: 12 }, (_, i) => `skill:a/${i}`), 'skill:a/new').length, 12);
  assert.deepEqual(parseRecent('["skill:a/b","nothing",3]'), ['skill:a/b']);
  assert.deepEqual(parseRecent('{'), []);
});

test('named so comes before told of so', () => {
  const all = [{ name: 'Clean up speech', more: 'adds captions too' }, { name: 'Auto captions', more: '' }, { name: 'Captions in two languages', more: '' }, { name: 'Zoom', more: '' }];
  assert.deepEqual(found(all, 'Captions', (one) => one).map(({ name }) => name), ['Captions in two languages', 'Auto captions', 'Clean up speech']);
});

test('the card beside the list goes down only for a row under it, and never out of the list', () => {
  assert.equal(besideTop(120, 440, 300), 0);
  assert.equal(besideTop(380, 440, 300), 90);
  assert.equal(besideTop(440, 440, 300), 140);
  assert.equal(besideTop(440, 340, 400), 0);
});

test('a pointer on its way to the card beside the list is told from one going down it', () => {
  const card = { edge: 332, top: 0, bottom: 300 };
  assert.equal(headingFor({ x: 100, y: 100 }, { x: 130, y: 110 }, card), true);
  assert.equal(headingFor({ x: 100, y: 100 }, { x: 102, y: 130 }, card), false);
  assert.equal(headingFor({ x: 100, y: 200 }, { x: 110, y: 240 }, card), false);
  assert.equal(headingFor({ x: 230, y: 100 }, { x: 200, y: 105 }, { edge: 0, top: 0, bottom: 300, left: true }), true);
});

test('one is installed from the start, the others once they are; what was used before counts as installed', () => {
  assert.deepEqual(COMMON_SCENES.filter((id) => standingOf({}, id) === 'on'), ['scene:follow-video']);
  assert.equal(standingOf({}, 'scene:birthday-wishes'), 'gone');
  const kept = parseStandings('{"scene:follow-video":"gone","scene:birthday-wishes":"off","nothing":"on","scene:explain-why":"maybe"}');
  assert.deepEqual(kept, { 'scene:follow-video': 'gone', 'scene:birthday-wishes': 'off' });
  assert.equal(standingOf(kept, 'scene:follow-video'), 'gone');
  assert.deepEqual([parseStandings(null), parseStandings('{'), parseStandings('[1]')], [{}, {}, {}]);
  assert.deepEqual(installedBefore(['scene:explain-why', 'voice:doubao/a'], ['scene:photo-alive', 'connector:canva']), { 'scene:explain-why': 'on', 'scene:photo-alive': 'on' });
});

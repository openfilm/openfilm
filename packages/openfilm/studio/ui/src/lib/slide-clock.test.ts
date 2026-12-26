import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HERO_SLIDE_MS, slideClock } from './slide-clock.ts';

test('a slide plays its whole time, what was played before a pause counted once', () => {
  const clock = slideClock();
  assert.equal(clock.left(0), HERO_SLIDE_MS, 'not yet played');
  clock.run(1000);
  assert.equal(clock.left(3000), HERO_SLIDE_MS - 2000);
  /* paused: nothing passes */
  clock.stop(3000);
  assert.equal(clock.left(60_000), HERO_SLIDE_MS - 2000);
  /* played again: from where it was */
  clock.run(60_000);
  clock.run(61_000);
  assert.equal(clock.left(61_000), HERO_SLIDE_MS - 3000, 'a second run does not restart it');
  assert.equal(clock.left(70_000), 0, 'never less than nothing');
  clock.stop(62_000);
  clock.stop(63_000);
  assert.equal(clock.left(99_000), HERO_SLIDE_MS - 4000, 'a second stop adds nothing');
});

test('the banner turns on its own clock, never when an animation ends', () => {
  /* a system set to reduce motion ends every animation at once (globals.css): turning on the ring's end turned the
     banner at every frame */
  const hero = readFileSync(new URL('../components/chat-home/ActivityDeck.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(hero, /onAnimationEnd/);
  assert.match(hero, /window\.setInterval\(/);
});

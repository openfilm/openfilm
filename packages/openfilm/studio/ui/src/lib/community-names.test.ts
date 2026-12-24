import { test } from 'node:test';
import assert from 'node:assert/strict';
import { namesOf } from './community-names.ts';

test('someone\'s names are the one they have now and those they had, in any case: what they shared before a rename is theirs (issue 718)', () => {
  /* shared as the name OpenFilm picked for them, then took their own */
  const names = namesOf({ name: 'louis_brilliant', formerNames: ['user_a5c1f92c'] });
  assert.deepEqual([...names], ['louis_brilliant', 'user_a5c1f92c']);
  for (const owner of ['louis_brilliant', 'user_a5c1f92c', 'USER_A5C1F92C']) assert.ok(names.has(owner.toLowerCase()), owner);
  assert.equal(names.has('noor'), false);
  /* one who never renamed (or a page read from a service from before) has their name alone; no one known, none */
  assert.deepEqual([...namesOf({ name: 'Noor' })], ['noor']);
  assert.equal(namesOf(null).size, 0);
});

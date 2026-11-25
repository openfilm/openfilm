import { test } from 'node:test';
import assert from 'node:assert/strict';
import { profileProblems, refusedField } from './profile-check.ts';

const ok = { name: 'openfilm', displayName: 'OpenFilm', headline: '', pronouns: '', location: '', bio: 'What OpenFilm makes itself.' };

test('a display name is any words up to 60, never held to the @name\'s rule', () => {
  for (const displayName of ['OpenFilm', 'OpenFilm 官方', 'River Chen', '🎬 一个人的电影', 'x'.repeat(60), '']) {
    assert.deepEqual(profileProblems({ ...ok, displayName }, []), {}, displayName);
  }
  assert.deepEqual(profileProblems({ ...ok, displayName: 'x'.repeat(61) }, []), { displayName: true });
});

test('the @name has the @name\'s rule; each other word its own length', () => {
  assert.deepEqual(profileProblems({ ...ok, name: 'Open Film' }, []), { name: true });
  assert.deepEqual(profileProblems({ ...ok, name: 'no' }, []), { name: true });
  assert.deepEqual(profileProblems({ ...ok, headline: '签'.repeat(61), pronouns: 'x'.repeat(25), location: 'x'.repeat(41), bio: 'x'.repeat(161) }, []),
    { headline: true, pronouns: true, location: true, bio: true });
  assert.deepEqual(profileProblems({ ...ok, headline: '签'.repeat(60), bio: '字'.repeat(160) }, []), {});
});

test('links: up to ten, each an https address of at most 200 characters', () => {
  const ten = Array.from({ length: 10 }, (_, i) => `https://example.com/${i}`);
  assert.deepEqual(profileProblems(ok, ten), {});
  assert.deepEqual(profileProblems(ok, [...ten, 'https://example.com/11']), { links: true });
  assert.deepEqual(profileProblems(ok, ['http://example.com']), { links: true });
  assert.deepEqual(profileProblems(ok, [`https://example.com/${'x'.repeat(200)}`]), { links: true });
});

test('a refusal names its word', () => {
  assert.equal(refusedField('invalid_banner'), 'banner');
  assert.equal(refusedField('invalid_displayName'), 'displayName');
  assert.equal(refusedField('invalid_request'), null);
  assert.equal(refusedField('name_taken'), null);
});

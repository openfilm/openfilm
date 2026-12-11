import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLinks, linkFromArgv, parseLink, schemeOf } from './deep-links.mjs';

test('only openfilm://community/<owner>/<name> is taken, strictly', () => {
  assert.deepEqual(parseLink('openfilm://community/openfilm/replicate'), { kind: 'community', uid: 'openfilm/replicate' });
  assert.deepEqual(parseLink('openfilm://community/some-one/my.skill_2'), { kind: 'community', uid: 'some-one/my.skill_2' });
  for (const bad of ['https://community/a/b', 'openfilm://community/a', 'openfilm://community/a/b/c', 'openfilm://settings/a/b',
    'openfilm://community/../etc', 'openfilm://community/a/%2e%2e', 'openfilm://community/-a/b', `openfilm://community/a/${'x'.repeat(80)}`, 42, null]) {
    assert.equal(parseLink(bad), null, String(bad));
  }
});

test('a link is found among a process\'s arguments, kept until the page takes it once, or sent when it is up', () => {
  assert.equal(linkFromArgv(['/app', '--flag', 'openfilm://community/a/b']), 'openfilm://community/a/b');
  assert.equal(linkFromArgv(['/app', '--flag', 'OPENFILM://community/a/b']), 'OPENFILM://community/a/b');
  assert.deepEqual(parseLink('OPENFILM://community/a/b'), { kind: 'community', uid: 'a/b' });
  assert.equal(linkFromArgv(['/app']), null);
  const sent = [];
  let up = false;
  const links = createLinks({ send: (link) => (up ? (sent.push(link), true) : false) });
  links.came('openfilm://community/a/b');
  links.came('openfilm://evil');
  assert.deepEqual(links.take(), { kind: 'community', uid: 'a/b' });
  assert.equal(links.take(), null);
  up = true;
  links.came('openfilm://community/c/d');
  assert.deepEqual(sent, [{ kind: 'community', uid: 'c/d' }]);
  assert.equal(links.take(), null);
});

test('openfilm:// is the installed OpenFilm\'s alone; every other app takes a scheme of its own, the bench none', () => {
  assert.equal(schemeOf('release', 'dev.openfilm.desktop'), 'openfilm');
  assert.equal(schemeOf('dev', 'dev.openfilm.desktop.dev'), 'openfilm-dev');
  assert.equal(schemeOf('dev', 'dev.openfilm.desktop.dev.sound'), 'openfilm-dev-sound');
  assert.equal(schemeOf('preview', 'dev.openfilm.desktop.preview'), 'openfilm-preview');
  assert.equal(schemeOf('bench', 'dev.openfilm.desktop.bench'), null);
  /* OpenFilm Dev takes its own links, never openfilm.dev's */
  assert.deepEqual(parseLink('openfilm-dev://community/a/b', 'openfilm-dev'), { kind: 'community', uid: 'a/b' });
  assert.equal(parseLink('openfilm://community/a/b', 'openfilm-dev'), null);
  assert.equal(parseLink('openfilm://community/a/b', null), null);
  assert.equal(linkFromArgv(['/app', 'openfilm://community/a/b'], 'openfilm-dev'), null);
  assert.equal(linkFromArgv(['/app', 'openfilm-dev://community/a/b'], 'openfilm-dev'), 'openfilm-dev://community/a/b');
  assert.equal(linkFromArgv(['/app', 'OPENFILM-DEV://community/a/b'], 'openfilm-dev'), 'OPENFILM-DEV://community/a/b');
  const sent = [];
  const links = createLinks({ send: (link) => (sent.push(link), true) }, 'openfilm-dev');
  links.came('openfilm://community/a/b');
  links.came('openfilm-dev://community/c/d');
  assert.deepEqual(sent, [{ kind: 'community', uid: 'c/d' }]);
});

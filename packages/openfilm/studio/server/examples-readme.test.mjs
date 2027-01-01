/**
 * A film's 说明 as the Community's index carries it (examples.mjs readmeOf): passed on to its page as it is, the
 * languages it was also written in with it; one not well formed, or an index without it (a Community of before), none.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filmPictureKey } from './community-pictures.mjs';
import { indexLook, posterFileOf, readExamples, readTutorials } from './examples.mjs';

const film = (readme) => ({ owner: 'mira', name: 'night', title: 'Night', via: 'openfilm', hosted: { manifest: 'a'.repeat(64) }, ...(readme === undefined ? {} : { readme }) });

test('a film\'s 说明 from the index reaches its page; one not well formed, or none, is left out', () => {
  const readme = { text: '# Night\n\nRain on a window.', whole: false, languages: ['ja', 'zh-CN'] };
  assert.deepEqual(readExamples({ examples: [film(readme)] })[0]?.readme, readme);
  assert.deepEqual(readExamples({ examples: [film({ text: 'All of it.', whole: true, languages: ['zh-CN', 'not a language', 7, 'zh-CN'] })] })[0]?.readme, { text: 'All of it.', whole: true, languages: ['zh-CN'] });
  for (const bad of [undefined, null, 'text', { text: '', whole: true }, { text: 'x' }, { text: 'x'.repeat(8001), whole: false }, { text: 7, whole: true }]) {
    assert.equal(readExamples({ examples: [film(bad)] })[0]?.readme, undefined, JSON.stringify(bad));
  }
});

test('a film\'s poster has its own address beside its playback, named by its digest; none without playback or a digest', () => {
  const sha = 'a'.repeat(64);
  assert.equal(posterFileOf({ sha256: sha }, 'https://assets.openfilm.dev/films/nenov/or/v3/master.m3u8'), `https://assets.openfilm.dev/films/nenov/or/picture-${sha}.jpg`);
  assert.equal(posterFileOf({ sha256: 'nope' }, 'https://assets.openfilm.dev/films/nenov/or/v3/master.m3u8'), null);
  assert.equal(posterFileOf(null, 'https://assets.openfilm.dev/films/nenov/or/v3/master.m3u8'), null);
  assert.equal(posterFileOf({ sha256: sha }, undefined), null);
  assert.equal(posterFileOf({ sha256: sha }, 'http://127.0.0.1:3000/films/nenov/or/v3/master.m3u8'), null, 'only an https CDN');
  const [film] = readExamples({ examples: [{ owner: 'nenov', name: 'or', via: 'openfilm', title: 'Or', poster: { sha256: sha }, hosted: { manifest: 'b'.repeat(64) },
    playback: { master: 'https://assets.openfilm.dev/films/nenov/or/v1/master.m3u8' } }] });
  assert.equal(film?.posterFile, `https://assets.openfilm.dev/films/nenov/or/picture-${sha}.jpg`);
});

test('a picture\'s look the index carries reaches its card: its colour, itself small and its shape; one not well formed, none', () => {
  const lqip = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  assert.deepEqual(indexLook({ color: '#1A2B3C', lqip, shape: 1.77777 }), { color: '#1a2b3c', lqip, shape: 1.778 });
  assert.deepEqual(indexLook({ color: '#1a2b3c', lqip, shape: 40 }), { color: '#1a2b3c', lqip }, 'a shape no picture has is left out');
  for (const bad of [null, 'x', { color: 'red', lqip }, { color: '#1a2b3c', lqip: 'https://elsewhere.test/x.jpg' }, { color: '#1a2b3c', lqip: 'data:image/svg+xml;base64,PHN2Zz4=' },
    { color: '#1a2b3c', lqip: `data:image/jpeg;base64,${'A'.repeat(7000)}` }]) assert.equal(indexLook(bad), null, JSON.stringify(bad)?.slice(0, 60));
  const [film] = readExamples({ examples: [{ owner: 'nenov', name: 'or', via: 'openfilm', title: 'Or', hosted: { manifest: 'b'.repeat(64) }, poster: { sha256: 'a'.repeat(64), look: { color: '#102030', lqip } } }] });
  assert.deepEqual(film?.look, { color: '#102030', lqip });
  const [post, words] = readTutorials({ tutorials: [
    { kind: 'tutorial', owner: 'pic', name: 'rain', title: 'Rain', cover: { sha256: 'c'.repeat(64), look: { color: '#405060', lqip, shape: 0.75 } } },
    { kind: 'tutorial', owner: 'pic', name: 'words', title: 'Words' },
  ] });
  assert.deepEqual(post?.look, { color: '#405060', lqip, shape: 0.75 });
  assert.equal(post?.coverSha256, 'c'.repeat(64));
  assert.equal(words?.look, undefined);
});

test('a cover-only update invalidates the Community card even without a streaming address', () => {
  const listed = (sha256) => readExamples({ examples: [{ ...film(), poster: { sha256 } }] })[0];
  const before = listed('b'.repeat(64));
  const after = listed('c'.repeat(64));
  assert.equal(before.url, after.url, 'the project manifest stays the same');
  assert.notEqual(filmPictureKey(before), filmPictureKey(after));
  assert.equal(filmPictureKey(after), filmPictureKey(listed('c'.repeat(64))));
  assert.equal(filmPictureKey(listed('invalid')), filmPictureKey(listed(undefined)));
});

test('a hosted film remains watchable and only a verified project offers a remix', () => {
  const master = 'https://assets.openfilm.dev/films/mira/night/v1/master.m3u8';
  for (const flag of [undefined, false, true]) {
    const entry = film();
    const [example] = readExamples({ examples: [{ ...entry, hosted: { ...entry.hosted, remixable: flag }, playback: { master } }] });
    assert.equal(example.playback.master, master);
    assert.equal(example.remixable !== false, flag === true);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTutorials } from './examples.mjs';
import { PLUGINS } from '../../src/plugins.mjs';
import { workScore } from '../../src/community-match.mjs';
import { ownMatches, postMatches } from './community-search.mjs';

const film = {
  id: 'pic.022', owner: 'pic', title: '022_建筑均衡器',
  description: '将抽象城市变成一件巨型乐器，让建筑、街道与灯光随音乐演奏。',
  words: { source: 'zh-CN', machine: {}, title: { en: 'Building equalizer' }, description: { en: 'A city played as one giant instrument.' } },
  tags: ['OpenFilm', 'MiniMaxM4', '音乐视频'], models: ['MiniMax-M4', 'GPT-6.3 Astra'],
};

test('a film is found by its title first, in any language it is written in', () => {
  assert.equal(workScore('022 建筑均衡器', film), 0);
  assert.equal(workScore('building', film), 1);
  assert.equal(workScore('均衡器', film), 2);
});

test('a film is found by a tag or a model it was made with, however the name is spaced', () => {
  assert.equal(workScore('minimaxm4', film), 3);
  assert.equal(workScore('MiniMax M4', film), 3);
  assert.equal(workScore('#MiniMaxM4', film), 3);
  assert.equal(workScore('音乐视频', film), 3);
  assert.equal(workScore('minimax', film), 4);
  assert.equal(workScore('astra', film), 4);
  /* any dash, as a model's name is written */
  assert.equal(workScore('minimax m4', { ...film, tags: [], models: ['MiniMax–M4'] }), 3);
});

test('a film is found by its description after its title, tags and models', () => {
  assert.equal(workScore('巨型乐器', film), 5);
  assert.equal(workScore('giant instrument', film), 5);
  /* the title's own match is the one that ranks it */
  assert.equal(workScore('openfilm', { ...film, title: 'OpenFilm intro' }), 1);
});

test('a film that says the words nowhere is not found, and a film with a title alone still is', () => {
  assert.equal(workScore('blender', film), -1);
  assert.equal(workScore('#', film), -1);
  assert.equal(workScore('', film), -1);
  /* a mark or one character is in nearly every film's models and description: only a title or a whole tag is found by it */
  for (const typed of ['.', '，', '。', 'p', '6', '将']) assert.equal(workScore(typed, film), -1, typed);
  assert.equal(workScore('...', { ...film, description: 'Wait... what?' }), -1);
  assert.equal(workScore('猫', { ...film, tags: ['猫'] }), 3);
  assert.equal(workScore('0', film), 1);
  assert.equal(workScore('intro', { id: 'a', title: 'OpenFilm intro' }), 2);
  assert.equal(workScore('astra', { id: 'a', title: 'OpenFilm intro' }), -1);
});

test('search finds public posts by title, tag or summary, including translations, without a service result', () => {
  const post = { kind: 'tutorial', owner: 'mika', title: 'Getting started' };
  const posts = readTutorials({ tutorials: [
    { ...post, name: 'summary', description: 'A guide to OpenFilm' },
    { ...post, name: 'tag', tags: ['Open-Film'] },
    { ...post, name: 'intro', title: '全面认识 OpenFilm' },
    { ...post, name: 'translated', words: { source: 'en', title: { 'zh-CN': '快速开始' }, description: { 'zh-CN': '如何使用社区' } } },
    { ...post, name: 'unlisted', kind: 'draft', title: 'OpenFilm' },
  ] });
  assert.deepEqual(postMatches('ＯＰＥＮＦＩＬＭ', posts), ['tutorial:mika/intro', 'tutorial:mika/tag', 'tutorial:mika/summary']);
  assert.deepEqual(postMatches('快速', posts), ['tutorial:mika/translated']);
  assert.deepEqual(postMatches('社区', posts), ['tutorial:mika/translated']);
  assert.deepEqual(postMatches('openfilm', posts, ['tutorial:sam/older', null, 'example:mika/rain', 'tutorial:mika/tag']),
    ['tutorial:sam/older', 'tutorial:mika/tag', 'tutorial:mika/intro', 'tutorial:mika/summary']);
});

test("OpenFilm's own plugins are found by their names, in any language: an editor, a connector to a server, one through a company's command line", () => {
  assert.deepEqual(ownMatches('canvas', PLUGINS), ['plugin:canvas']);
  assert.deepEqual(ownMatches('notion', PLUGINS), ['plugin:notion']);
  assert.deepEqual(ownMatches('百度网盘', PLUGINS), ['plugin:baidu-netdisk']);
  assert.deepEqual(ownMatches('wecom', PLUGINS), ['plugin:wecom']);
  /* the whole name first, then those that begin with it, then those it is in */
  assert.equal(ownMatches('Box', PLUGINS)[0], 'plugin:box');
  /* a library and a service are in no list of the Community's */
  assert.deepEqual(ownMatches('film', PLUGINS.filter((p) => p.library)), []);
  assert.deepEqual(ownMatches('fal', PLUGINS.filter((p) => p.service)), []);
  assert.deepEqual(ownMatches('  ', PLUGINS), []);
});

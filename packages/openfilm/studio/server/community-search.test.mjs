import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmScore } from './community-search.mjs';

const film = {
  id: 'pic.022', owner: 'pic', title: '022_建筑均衡器',
  description: '将抽象城市变成一件巨型乐器，让建筑、街道与灯光随音乐演奏。',
  words: { source: 'zh-CN', machine: {}, title: { en: 'Building equalizer' }, description: { en: 'A city played as one giant instrument.' } },
  tags: ['OpenFilm', 'MiniMaxM4', '音乐视频'], models: ['MiniMax-M4', 'GPT-6.3 Astra'],
};

test('a film is found by its title first, in any language it is written in', () => {
  assert.equal(filmScore('022 建筑均衡器', film), 0);
  assert.equal(filmScore('building', film), 1);
  assert.equal(filmScore('均衡器', film), 2);
});

test('a film is found by a tag or a model it was made with, however the name is spaced', () => {
  assert.equal(filmScore('minimaxm4', film), 3);
  assert.equal(filmScore('MiniMax M4', film), 3);
  assert.equal(filmScore('#MiniMaxM4', film), 3);
  assert.equal(filmScore('音乐视频', film), 3);
  assert.equal(filmScore('minimax', film), 4);
  assert.equal(filmScore('astra', film), 4);
  /* any dash, as a model's name is written */
  assert.equal(filmScore('minimax m4', { ...film, tags: [], models: ['MiniMax–M4'] }), 3);
});

test('a film is found by its description after its title, tags and models', () => {
  assert.equal(filmScore('巨型乐器', film), 5);
  assert.equal(filmScore('giant instrument', film), 5);
  /* the title's own match is the one that ranks it */
  assert.equal(filmScore('openfilm', { ...film, title: 'OpenFilm intro' }), 1);
});

test('a film that says the words nowhere is not found, and a film with a title alone still is', () => {
  assert.equal(filmScore('blender', film), -1);
  assert.equal(filmScore('#', film), -1);
  assert.equal(filmScore('', film), -1);
  /* a mark or one character is in nearly every film's models and description: only a title or a whole tag is found by it */
  for (const typed of ['.', '，', '。', 'p', '6', '将']) assert.equal(filmScore(typed, film), -1, typed);
  assert.equal(filmScore('...', { ...film, description: 'Wait... what?' }), -1);
  assert.equal(filmScore('猫', { ...film, tags: ['猫'] }), 3);
  assert.equal(filmScore('0', film), 1);
  assert.equal(filmScore('intro', { id: 'a', title: 'OpenFilm intro' }), 2);
  assert.equal(filmScore('astra', { id: 'a', title: 'OpenFilm intro' }), -1);
});

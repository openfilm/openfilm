import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectNameFrom } from 'openfilm/studio-ui/lib/project-name.ts';

test('the folder name never ends with half an emoji at the 40 character limit', () => {
  const prefix = 'a'.repeat(39);
  assert.equal(projectNameFrom(prefix + '🎬more', 'Untitled'), prefix);
  assert.equal(projectNameFrom('a'.repeat(38) + '🎬more', 'Untitled'), 'a'.repeat(38) + '🎬');
});

test('a conversation begun with no project open names its folder from its first words', () => {
  assert.equal(projectNameFrom('A launch film for our app', 'Untitled'), 'A launch film for our app');
  /* its first line, spaces made one; a reference read as its words, as a conversation's title is */
  assert.equal(projectNameFrom('\n  Cut   [1: interview.mp4] down\nto two minutes', 'Untitled'), 'Cut interview.mp4 down');
  assert.equal(projectNameFrom('Cut [1: interview.mp4](assets/interview.mp4) down', 'Untitled'), 'Cut interview.mp4 down');
  /* at most 40 characters, cut where a word ends when one ends late enough, no punctuation left at the end */
  assert.equal(projectNameFrom('Make a thirty second teaser from the footage in the assets folder, with music', 'Untitled'), 'Make a thirty second teaser from the');
  assert.equal(projectNameFrom('给我们的新产品做一支三十秒的发布短片，配上音乐和字幕，节奏要快一点，结尾放标志', '未命名'), '给我们的新产品做一支三十秒的发布短片，配上音乐和字幕，节奏要快一点，结尾放标志');
  assert.equal(projectNameFrom('给我们的新产品做一支三十秒的发布短片，配上音乐和字幕，节奏要快一点，结尾放标志，再加一段幕后花絮。', '未命名').length <= 40, true);
  /* nothing said: the name it is given then */
  assert.equal(projectNameFrom('   \n ', 'Untitled'), 'Untitled');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DESCRIPTION_MAX, parseSkillFile, skillFileProblems } from './skill-file.mjs';
import { coreSkills } from './skills.mjs';

const skill = (/** @type {string} */ description, body = 'Do it well.\n') => `---\nname: remake\ndescription: ${description}\n---\n\n${body}`;

test('a description any YAML reader reads: one with ": " or " #" unquoted is said, quoted or as a block it is not', () => {
  const refused = 'its description has `: `, ` #` or a first character a YAML reader takes as its own, and is not quoted: Pi and Codex do not read it. Put it in double quotes';
  assert.deepEqual(skillFileProblems(skill('Remake a video: yours.')).warnings, [refused]);
  assert.deepEqual(skillFileProblems(skill('Remake a video #1.')).warnings, [refused]);
  assert.deepEqual(skillFileProblems(skill('[draft] Remake a video.')).warnings, [refused]);
  /* the lines a plain value goes on over are read as it */
  assert.deepEqual(skillFileProblems('---\nname: remake\ndescription: Remake a video,\n  and say why: plainly.\n---\n').warnings, [refused]);
  assert.deepEqual(skillFileProblems(skill('"Remake a video: yours."')).warnings, []);
  assert.deepEqual(skillFileProblems(skill("'Remake a video: yours.'")).warnings, []);
  assert.deepEqual(skillFileProblems('---\nname: remake\ndescription: >\n  Remake a video: yours.\n---\n').warnings, []);
  assert.equal(parseSkillFile(skill('"Remake a video: yours."')).fields.description, 'Remake a video: yours.');
});

test('a description past the standard\'s length, or with a tag, is said; within it and in words, nothing', () => {
  const long = `"${'Remake a video. '.repeat(70).trim()}"`;
  assert.match(skillFileProblems(skill(long)).warnings.join('\n'), new RegExp(`is 1119 characters: the Agent Skills standard, Claude's and Codex's take at most ${DESCRIPTION_MAX}`));
  assert.deepEqual(skillFileProblems(skill('Remake a video <b>now</b>.')).warnings, ['its description has a tag in it: an agent is given it inside tags of OpenFilm\'s, so say it in words']);
  assert.deepEqual(skillFileProblems(skill('Remake a video when a < b.')).warnings, []);
});

test('advice: a long description, words in another script, each with its line', () => {
  const long = skillFileProblems(skill(`"Remake a video. ${'Read it when they ask for one like it. '.repeat(14).trim()}"`)).advice;
  assert.deepEqual(long.map((a) => a.rule), ['description-long']);
  const mixed = skillFileProblems(skill('"Remake a video (复刻, 照着做)."', [
    'Read the request.', '', '| 做个同款 | the same video |', '', '```', '字幕 in code is an example', '```', 'Say `一模一样` in code too.', 'いいね', '',
  ].join('\n')));
  assert.deepEqual(mixed.advice.map((a) => [a.rule, a.line]), [['not-english', 3], ['not-english', 8]]);
  assert.match(mixed.advice[0].quote, /words in another script than English \("复刻"\)/);
  assert.match(mixed.advice[1].quote, /^2 lines are in another script than English \("\| 做个同款 \| the same video \|"\)/);
  /* written as the rules say: nothing */
  assert.deepEqual(skillFileProblems(skill('"Make a video from a reference video, or take one apart. Read it whenever the person gives a video to copy."')), { warnings: [], advice: [] });
});

test('OpenFilm\'s own skills are written as the rules say: English, nothing to put right', () => {
  const files = [...coreSkills().map((s) => s.file), fileURLToPath(new URL('../../../skills/openfilm/SKILL.md', import.meta.url))];
  assert.ok(files.length >= 6, files.join('\n'));
  for (const file of files) assert.deepEqual(skillFileProblems(readFileSync(file, 'utf8')), { warnings: [], advice: [] }, file);
});

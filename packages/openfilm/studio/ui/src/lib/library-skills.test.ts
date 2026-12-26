import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSkillId, skillsFor, skillsOn } from './library-skills.ts';

const day = new Date(2026, 5, 10);
const t = (path: string) => path;

test('what the agent does is Chat’s own cards, no templates, each once and with a name', () => {
  const skills = skillsOn(day, 'zh-CN', t);
  assert.equal(skills.length, 8, 'those put away are not among them');
  assert.ok(skills.every(({ scene, title }) => scene.kind !== 'template' && title));
  assert.equal(new Set(skills.map(({ id }) => id)).size, skills.length);
  /* a star on one is kept: the server takes an owner and a name of these letters alone */
  assert.ok(skills.every(({ id }) => /^chat\/[a-z0-9-]{1,64}$/.test(id) && isSkillId(id)));
  assert.equal(isSkillId('river/remake'), false);
  assert.equal(skillsOn(day, 'zh-CN', t), skills);
});

test('what can be made of a photo needs a photo, and one of many looks is offered once', () => {
  const made = skillsFor(skillsOn(day, 'en', t), 'photo', day);
  assert.ok(made.length);
  assert.ok(made.every(({ scene }) => scene.needs === 'photo' || scene.needs === 'pictures'));
  assert.equal(new Set(made.map(({ scene }) => scene)).size, made.length);
});

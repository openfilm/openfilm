// A project's own skill (its `skills/`, beside film.html) is in that project alone; moved to the person's skills
// (POST /api/skills/<uid>/mine?project=), every project has it (src/skills.mjs moveToMine). Reported 2026-12-14: one an
// agent made in a project's `skills/` was in no other project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startStudio } from './server.mjs';

const skillFile = (description) => `---\nname: science-anim\ndescription: ${description}\n---\nPlan the explainer, then animate it.\n`;

test('a project\'s own skill is in that project alone, until moved to the person\'s skills: then in every project, its allowance gone with it', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-project-skills-'));
  const variables = {
    OPENFILM_HOME: join(root, 'home'), OPENFILM_SHARED_HOME: join(root, 'shared'), OPENFILM_LIBRARY: join(root, 'library'),
    OPENFILM_SKILLS: join(root, 'mine'), OPENFILM_TRASH_DIR: join(root, 'trash'),
  };
  const previous = Object.fromEntries(Object.keys(variables).map((key) => [key, process.env[key]]));
  Object.assign(process.env, variables);
  mkdirSync(variables.OPENFILM_HOME);
  mkdirSync(variables.OPENFILM_SHARED_HOME);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(root, { recursive: true, force: true });
  });
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(() => studio.close());
  const api = (path, { method = 'GET', body } = {}) => fetch(studio.origin + path, {
    method, headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const made = async (name) => (await (await api('/api/projects', { method: 'POST', body: { name } })).json()).project;
  const a = await made('Explainer A');
  const b = await made('Explainer B');
  const listed = async (project) => (await (await api(`/api/skills?project=${encodeURIComponent(project.id)}`)).json()).skills
    .filter((s) => !s.core && s.installed !== false).map((s) => [s.uid, s.source, Boolean(s.waits)]);
  const move = (uid, project, body = {}) => api(`/api/skills/${encodeURIComponent(uid)}/mine?project=${encodeURIComponent(project.id)}`, { method: 'POST', body });
  const allowed = () => { try { return JSON.parse(readFileSync(join(variables.OPENFILM_SHARED_HOME, 'prefs.json'), 'utf8')).projectSkillsAllowed ?? []; } catch { return []; } };

  /* made by an agent in A's skills/: A has it (waiting to be let in), B has nothing */
  mkdirSync(join(a.path, 'skills', 'science-anim'), { recursive: true });
  writeFileSync(join(a.path, 'skills', 'science-anim', 'SKILL.md'), skillFile('A clear science explainer.'));
  assert.deepEqual(await listed(a), [['project/science-anim', 'project', true]]);
  assert.deepEqual(await listed(b), []);
  assert.equal((await api(`/api/skills/project%2Fscience-anim/allow?project=${encodeURIComponent(a.id)}`, { method: 'PUT', body: { on: true } })).status, 200);
  assert.deepEqual(await listed(a), [['project/science-anim', 'project', false]]);
  assert.equal(allowed().length, 1);

  /* moved: the person's own, in A and in B, out of A's folder; A's allowance of it gone, as nothing needs it */
  const moved = await move('project/science-anim', a);
  assert.equal(moved.status, 200);
  assert.deepEqual(await moved.json(), { uid: 'local/science-anim' });
  assert.ok(!existsSync(join(a.path, 'skills', 'science-anim')), 'moved, not copied');
  assert.equal(readFileSync(join(variables.OPENFILM_SKILLS, 'science-anim', 'SKILL.md'), 'utf8'), skillFile('A clear science explainer.'));
  assert.deepEqual(await listed(a), [['local/science-anim', 'mine', false]]);
  assert.deepEqual(await listed(b), [['local/science-anim', 'mine', false]]);
  assert.deepEqual(allowed(), []);
  /* made, as one made in the person's folder is: its page names no folder, the project's being gone */
  const entry = (await (await api(`/api/skills?project=${encodeURIComponent(b.id)}`)).json()).skills.find((s) => s.uid === 'local/science-anim');
  assert.deepEqual(entry.origin, { from: 'made' });

  /* one of the same name made in A again: one of the person's has its uid, so it is asked first, replaced only when said */
  mkdirSync(join(a.path, 'skills', 'science-anim'), { recursive: true });
  writeFileSync(join(a.path, 'skills', 'science-anim', 'SKILL.md'), skillFile('A clearer science explainer.'));
  const asked = await move('project/science-anim', a);
  assert.equal(asked.status, 409);
  assert.deepEqual(await asked.json(), { error: 'One of your skills is local/science-anim already.', code: 'replaces', uid: 'local/science-anim' });
  assert.ok(existsSync(join(a.path, 'skills', 'science-anim', 'SKILL.md')), 'nothing moved');
  assert.equal((await move('project/science-anim', a, { replace: true })).status, 200);
  assert.match(readFileSync(join(variables.OPENFILM_SKILLS, 'science-anim', 'SKILL.md'), 'utf8'), /A clearer science explainer\./);
  assert.equal(readdirSync(variables.OPENFILM_TRASH_DIR).length, 1, 'the one it replaced, in the trash');
  assert.deepEqual(await listed(b), [['local/science-anim', 'mine', false]]);

  /* only a project's own, in a project Studio has */
  assert.equal((await move('local/science-anim', a)).status, 404);
  assert.equal((await move('project/none', a)).status, 404);
  assert.equal((await api('/api/skills/project%2Fscience-anim/mine', { method: 'POST', body: {} })).status, 404);
});

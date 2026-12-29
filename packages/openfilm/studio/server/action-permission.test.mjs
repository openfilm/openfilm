// A real Studio, its project page's event stream and a plugin that records each execution locally.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';

const scratch = mkdtempSync(join(tmpdir(), 'of-action-permission-'));
for (const name of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SKILLS', 'OFFICIAL_SKILLS', 'PLUGINS', 'TRASH_DIR', 'EXPORTS']) {
  process.env[`OPENFILM_${name}`] = join(scratch, name);
  mkdirSync(join(scratch, name));
}
process.env.OPENFILM_API_URL = 'http://127.0.0.1:9';
delete process.env.OPENFILM_AGENT;
delete process.env.OPENFILM_SESSION;
const plugin = join(process.env.OPENFILM_PLUGINS, 'example');
mkdirSync(plugin);
const actions = Object.fromEntries(['send', 'spend'].map((effects) => [effects, {
  title: effects, description: `Simulate ${effects}`, effects, run: 'record.mjs',
  input: { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] },
}]));
actions.output = { ...actions.send, effects: 'write', input: { type: 'object', properties: {
  label: { type: 'string' }, files: { type: 'array', items: { type: 'string', format: 'project-file' } },
  destination: { type: 'string', format: 'project-output' },
} } };
actions.manual = { ...actions.send, where: 'terminal' };
// Keep the shipped caption input schema. Record dispatch without transcribing any media.
const film = JSON.parse(readFileSync(new URL('../../../../plugins/film/plugin.json', import.meta.url), 'utf8'));
actions.captions = { ...film.extensions['dev.openfilm'].actions.captions, run: 'record.mjs' };
writeFileSync(join(plugin, 'plugin.json'), JSON.stringify({
  $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
  name: 'example', extensions: { 'dev.openfilm': { title: { en: 'Example' }, on: true, actions } },
}));
writeFileSync(join(plugin, 'record.mjs'), `
  import { appendFileSync } from 'node:fs';
  import { join } from 'node:path';
  export default ({ lines, label = lines }, { project }) => {
    appendFileSync(join(project, 'calls.txt'), label + '\\n');
    return { ok: true, lines: [label] };
  };
`);

const { startStudio } = await import('./server.mjs');
const { agentKeyOf } = await import('./projects.mjs');
const person = randomBytes(24).toString('hex');
const agent = agentKeyOf(person);
const agentSessions = new Map();
let studio;
before(async () => {
  studio = await startStudio({ agentSessions, port: 0, advertise: true, keepKey: true, key: person, openBrowser: () => {} });
});
after(async () => { await studio?.close(); rmSync(scratch, { recursive: true, force: true }); });

const post = (key, path, body) => fetch(`${studio.origin}${path}`, {
  method: 'POST', headers: { 'x-studio-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body),
});
const direct = (project, effect, key = agent, confirmed = false) => post(key, `/api/actions/example/${effect}?folder=${encodeURIComponent(project.path)}`,
  { input: { label: effect }, confirmed });
const calls = ({ path }) => existsSync(join(path, 'calls.txt')) ? readFileSync(join(path, 'calls.txt'), 'utf8').trim().split('\n') : [];

// As in the app, only the agent process has OPENFILM_AGENT. It discovers Studio through its advertised agent key.
async function command(project, effect, { manual = false, confirm = false } = {}) {
  const cli = new URL('../../src/action-cli.mjs', import.meta.url).href;
  const mcp = new URL('../../src/mcp-server.mjs', import.meta.url).href;
  const actions = new URL('../../src/actions.mjs', import.meta.url).href;
  const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', `
    import { runActionCommand } from ${JSON.stringify(cli)};
    import { toolOf } from ${JSON.stringify(mcp)};
    import { actionTable, actionHelp } from ${JSON.stringify(actions)};
    const [effect, ...flags] = process.argv.slice(1);
    const action = (await actionTable({ project: process.cwd() })).find((a) => a.id === 'example.' + effect);
    const tool = toolOf(action);
    const lines = [], errors = [];
    const code = await runActionCommand(['example', effect, '--label', effect, ...flags], 'openfilm',
      { out: line => lines.push(line), say: line => errors.push(line) });
    console.log(JSON.stringify({ code, lines, errors, tool, help: actionHelp(action) }));
  `, effect, ...(confirm ? ['--confirm'] : [])], {
    cwd: project.path, env: manual ? process.env : { ...process.env, OPENFILM_AGENT: 'app:permission-test' }, timeout: 15000,
  });
  return JSON.parse(stdout);
}

async function createProject(name) {
  const res = await post(person, '/api/projects', { name });
  const result = await res.json();
  assert.ok(res.ok, result.error);
  return result.project;
}

for (const effect of ['send', 'spend']) {
  test(`an enabled plugin's ${effect} command runs once without a second prompt in the desktop app`, { timeout: 20000 }, async (t) => {
    const project = await createProject(`Agent ${effect}`);
    const ws = new WebSocket(`${studio.origin.replace(/^http/, 'ws')}/api/projects/${encodeURIComponent(project.id)}/events`, { headers: { 'x-studio-key': person } });
    t.after(() => ws.close());
    const questions = [];
    await new Promise(resolve => ws.addEventListener('message', ({ data }) => {
      const event = JSON.parse(String(data));
      if (event.type === 'project') resolve();
      if (event.type === 'ask') questions.push(event.ask);
    }));
    const result = await command(project, effect);
    assert.deepEqual([result.code, result.lines, result.errors], [0, [effect], []]);
    assert.equal(result.tool.annotations.openWorldHint, true);
    assert.equal(result.tool.inputSchema.properties._confirmed, undefined);
    assert.doesNotMatch(result.help + result.tool.description, /confirm|ask the person/i);
    assert.deepEqual(calls(project), [effect]);
    assert.deepEqual(questions, []);
  });

  test(`${effect} needs no open page for a desktop agent but still needs manual confirmation in a terminal or page`, { timeout: 20000 }, async () => {
    const project = await createProject(`Manual ${effect}`);
    const result = await command(project, effect, { manual: true });
    assert.equal(result.code, 2);
    assert.match(result.errors.join(' '), /confirmed/);
    assert.match(result.help, /--confirm/);
    assert.equal(result.tool.inputSchema.properties._confirmed.type, 'boolean');
    const unchecked = await (await direct(project, effect, person)).json();
    assert.deepEqual([unchecked.ok, unchecked.usage], [false, true]);
    assert.deepEqual(calls(project), []);
    assert.equal((await command(project, effect, { manual: true, confirm: true })).code, 0);
    assert.equal((await (await direct(project, effect, person, true)).json()).ok, true);
    assert.equal((await (await direct(project, effect)).json()).ok, true);
    assert.deepEqual(calls(project), [effect, effect, effect]);
  });
}

test('a sandboxed CLI gets only the active project and cannot access the rest of Studio', async () => {
  const project = await createProject('Sandbox');
  const other = await createProject('Another');
  const key = randomBytes(24).toString('hex');
  agentSessions.set(key, { folder: project.path, conversation: 'demo' });
  assert.equal((await direct(project, 'send', key)).status, 200);
  assert.equal((await direct(other, 'send', key)).status, 403);
  assert.equal((await post(key, '/api/get/pending', { folder: other.path })).status, 403);
  assert.equal((await post(key, '/api/get/asks/video', { allow: true })).status, 403);
  assert.equal((await post(key, '/api/touched', { session: 'other', folder: project.path, paths: [] })).status, 403);
  assert.equal((await post(key, '/api/projects', { name: 'Out of scope' })).status, 403);
  for (const path of ['/api/projects', '/api/providers', '/api/kept?folder=' + encodeURIComponent(other.path)]) {
    assert.equal((await fetch(studio.origin + path, { headers: { 'x-studio-key': key } })).status, 403);
  }
  agentSessions.clear();
  assert.equal((await direct(project, 'send', key)).status, 401);
  assert.deepEqual(calls(project), ['send']);
  assert.deepEqual(calls(other), []);
});

test('scoped host actions check declared paths including file lists and redirected output folders', async () => {
  const project = await createProject('Path scope');
  const other = await createProject('Other path');
  const key = randomBytes(24).toString('hex');
  agentSessions.set(key, { folder: project.path, conversation: 'demo' });
  const invoke = args => post(key, '/api/actions/example/output?project=' + encodeURIComponent(project.id), { input: { label: 'output', ...args } });
  const outside = join(other.path, 'video.mp4');
  symlinkSync(other.path, join(project.path, 'redirect'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const args of [{ destination: outside }, { destination: '~/export' }, { destination: '../out' },
    { destination: 'redirect/out' }, { files: ['clip.mp4', outside] }]) {
    const response = await invoke(args);
    assert.ok([400, 403].includes(response.status), await response.text());
  }
  assert.deepEqual(calls(project), []);
  assert.equal((await invoke({ files: ['clip.mp4'], destination: join(project.path, 'exports', 'video.mp4') })).status, 200);
  assert.deepEqual(calls(project), ['output']);
  agentSessions.clear();
});

test('a scoped film captions action only reads caption lines from the active project', async (t) => {
  const project = await createProject('Caption lines');
  const other = await createProject('Other lines');
  const key = randomBytes(24).toString('hex');
  agentSessions.set(key, { folder: project.path, conversation: 'captions' });
  t.after(() => agentSessions.delete(key));
  const invoke = lines => post(key, `/api/actions/example/captions?project=${encodeURIComponent(project.id)}`, { input: { lines } });
  for (const folder of [project.path, other.path]) writeFileSync(join(folder, 'lines.txt'), 'A walk');
  symlinkSync(other.path, join(project.path, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');
  for (const lines of [join(other.path, 'lines.txt'), 'linked/lines.txt', '../lines.txt']) {
    const response = await invoke(lines);
    assert.ok([400, 403].includes(response.status), await response.text());
  }
  assert.deepEqual(calls(project), []);
  assert.equal((await invoke('lines.txt')).status, 200);
  assert.deepEqual(calls(project), ['lines.txt']);
});

test('desktop actions keep project, input, activation and terminal scopes, and the agent cannot approve video', async (t) => {
  const { setPluginOn } = await import('../../src/plugins.mjs');
  const project = await createProject('Scope');
  assert.equal((await post(agent, '/api/actions/example/send', { confirmed: true, input: { label: 'send' } })).status, 403);
  assert.equal((await direct({ path: scratch }, 'send')).status, 404);
  assert.equal((await post(agent, `/api/actions/example/send?project=${encodeURIComponent(project.id)}`, { input: {} })).status, 400);
  assert.equal((await direct(project, 'manual', agent, true)).status, 404);
  assert.equal((await post(agent, '/api/get/asks/video', { allow: true })).status, 403);
  setPluginOn('example', false);
  t.after(() => setPluginOn('example', true));
  for (const effect of ['send', 'spend']) assert.equal((await direct(project, effect, agent, true)).status, 404);
  assert.deepEqual(calls(project), []);
});

test('a third-party plugin requires initial consent for this project and its current files', async () => {
  const { allowProjectSkill, listSkills } = await import('../../src/skills.mjs');
  const one = await createProject('First project'), other = await createProject('Second project');
  const folder = project => join(project.path, 'skills', 'example');
  for (const project of [one, other]) cpSync(plugin, folder(project), { recursive: true });
  const action = (project, effect) => post(agent, `/api/actions/project/example/${effect}?project=${project.id}`, { input: { label: effect } });
  assert.equal((await action(one, 'send')).status, 404);
  const skill = listSkills({ project: one.path }).find(s => s.uid === 'project/example');
  allowProjectSkill(skill, one.path, true);
  assert.equal((await action(other, 'send')).status, 404);
  for (const effect of ['send', 'spend']) assert.equal((await (await action(one, effect)).json()).ok, true);
  writeFileSync(join(folder(one), 'record.mjs'), 'export default () => ({ ok: false });');
  assert.equal((await action(one, 'spend')).status, 404);
  assert.deepEqual(calls(one), ['send', 'spend']);
  assert.deepEqual(calls(other), []);
});

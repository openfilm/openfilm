import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { actionNamed, actionsOf, actionTable, inputFromWords, runAction } from '../../packages/openfilm/src/actions.mjs';
import { answerMcp, toolOf } from '../../packages/openfilm/src/mcp-server.mjs';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { PLUGINS, pluginsDir, setPluginOn } from '../../packages/openfilm/src/plugins.mjs';

const BIN = fileURLToPath(new URL('../../packages/openfilm/bin/openfilm.mjs', import.meta.url));
/** A Studio home and a project with a film and a picture, apart from the person's. */
const places = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-actions-')));
  const home = join(root, 'home'), film = join(root, 'film');
  mkdirSync(home, { recursive: true });
  mkdirSync(join(film, '.openfilm'), { recursive: true });
  writeFileSync(join(film, '.openfilm', 'opened'), '');
  mkdirSync(join(film, 'assets'));
  writeFileSync(join(film, 'assets', 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#486b8e"/></svg>');
  writeFileSync(join(film, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
  return { root, home, film };
};
const cli = (/** @type {string[]} */ args, /** @type {{ cwd: string, home: string }} */ at) => {
  const env = { ...process.env, OPENFILM_SHARED_HOME: at.home, OPENFILM_HOME: at.home, OPENFILM_NO_UPDATE_CHECK: '1', OPENFILM_NO_STATS: '1', OPENFILM_RUN: '' };
  delete env.npm_command;
  return spawnSync(process.execPath, [BIN, ...args], { cwd: at.cwd, env, encoding: 'utf8' });
};

test('an action is read as its manifest declares it, and one not as it must be is left out', () => {
  const read = actionsOf({
    add: { title: { en: 'Add', 'zh-CN': '加' }, description: 'Puts files in.', effects: 'write', args: ['files', 'nope'], input: { type: 'object', properties: { files: { type: 'array' } } }, run: 'add.mjs#add' },
    look: { title: 'Look', description: 'Looks.', effects: 'read', run: 'look.mjs', default: true },
    open: { title: 'Open', description: 'Opens.', effects: 'read', run: 'x.mjs' },
    Bad: { title: 'x', description: 'x', effects: 'read', run: 'x.mjs' },
    away: { title: 'x', description: 'x', effects: 'read', run: '../x.mjs' },
    loud: { title: 'x', description: 'x', effects: 'shout', run: 'x.mjs' },
  }, 'demo', '/p/demo');
  assert.deepEqual(read.map((a) => [a.id, a.effects, a.args, a.run, a.default ?? null]), [
    ['demo.add', 'write', ['files'], { file: join('/p/demo', 'add.mjs'), export: 'add' }, null],
    ['demo.look', 'read', [], { file: join('/p/demo', 'look.mjs'), export: 'default' }, true],
    ['demo.open', 'read', [], { file: join('/p/demo', 'x.mjs'), export: 'default' }, null],
  ]);
  assert.deepEqual(read[1].input, { type: 'object', properties: {}, additionalProperties: false });
});

test('the caption action declares its lines as a project file for scoped dispatch', async () => {
  const { root, home, film } = places();
  try {
    const actions = await actionTable({ home, project: film });
    const captions = actions.find(a => a.id === 'film.captions');
    assert.equal(captions.input.properties.lines.format, 'project-file');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('OpenFilm lists the actions of enabled plugins and their shared libraries', async () => {
  const { root, home, film } = places();
  try {
    const ids = async () => (await actionTable({ home, project: film })).map((a) => a.id);
    const filmActions = ['film.look', 'film.render', 'film.export', 'film.history', 'film.track', 'film.captions', 'film.markers'];
    const canvasActions = ['media.get', 'canvas.read', 'canvas.apply', 'canvas.add', 'canvas.save-library'];
    const soundActions = ['sound.mix', 'sound.analyze', 'sound.repair', 'sound.restore'];
    const cutActions = ['cut.add', 'cut.color-get', 'cut.color-preset-list', 'cut.color-preset-save', 'cut.color-preset-delete',
      'cut.color-set', 'cut.color-filter-apply', 'cut.color-measure'];
    assert.deepEqual(await ids(), [...filmActions, ...cutActions, ...canvasActions, ...soundActions]);
    setPluginOn('cut', false, home);
    assert.deepEqual(await ids(), [...filmActions, ...canvasActions, ...soundActions], 'Sound keeps Film available');
    setPluginOn('sound', false, home);
    /* Screening keeps the film library's */
    assert.deepEqual(await ids(), [...filmActions, ...canvasActions]);
    for (const p of PLUGINS) if (!p.library) setPluginOn(p.id, false, home);
    assert.deepEqual(await ids(), []);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a command\'s words are the action and its input: its args in order, --field value, --json, JSON for a list', async () => {
  const table = actionsOf({
    add: { title: 'Add', description: 'Adds.', effects: 'write', args: ['files'], input: { type: 'object', properties: { files: { type: 'array', items: { type: 'string' } }, at: { type: 'number' }, loop: { type: 'boolean' } }, required: ['files'], additionalProperties: false }, run: 'a.mjs#add' },
    read: { title: 'Read', description: 'Reads.', effects: 'read', run: 'a.mjs#read', default: true },
    steps: { title: 'Steps', description: 'Steps.', effects: 'write', args: ['steps'], input: { type: 'object', properties: { steps: { type: 'array' } } }, run: 'a.mjs#steps' },
  }, 'demo', '/p/demo');
  const add = /** @type {any} */ (actionNamed(table, ['demo', 'add', 'a.png', 'b.mp4', '--at', '2.5', '--loop'])).action;
  assert.equal(add.id, 'demo.add');
  assert.deepEqual(inputFromWords(add, ['a.png', 'b.mp4', '--at', '2.5', '--loop']), { files: ['a.png', 'b.mp4'], at: 2.5, loop: true });
  /* a switch before a word leaves the word to the command; a yes or a no after it is its value */
  assert.deepEqual(inputFromWords(add, ['--loop', 'a.png', 'b.mp4']), { files: ['a.png', 'b.mp4'], loop: true });
  for (const yes of ['true', 'yes', 'on', '1', 'True']) assert.deepEqual(inputFromWords(add, ['--loop', yes, 'a.png']), { files: ['a.png'], loop: true }, yes);
  for (const no of ['false', 'no', 'off', '0', 'False']) assert.deepEqual(inputFromWords(add, ['--loop', no, 'a.png']), { files: ['a.png'], loop: false }, no);
  assert.deepEqual(inputFromWords(add, ['--loop=no', 'a.png']), { files: ['a.png'], loop: false });
  assert.deepEqual(inputFromWords(add, ['--json', '{"files":["c.png"]}']), { files: ['c.png'] });
  assert.deepEqual(inputFromWords(add, ['a,b.png']), { files: ['a,b.png'] });
  const limit = { ...add, args: [], input: { properties: { max_chars: { type: 'integer' } } } };
  assert.deepEqual(inputFromWords(limit, ['--max-chars', '6000']), { max_chars: 6000 });
  const both = { ...limit, input: { properties: { ...limit.input.properties, maxChars: { type: 'integer' } } } };
  assert.throws(() => inputFromWords(both, ['--max-chars', '5']), /Ambiguous/);
  assert.deepEqual(inputFromWords(both, ['--maxChars=4', '--max_chars=5']), { maxChars: 4, max_chars: 5 });
  const measure = { ...add, args: ['points'], input: { properties: { points: { type: 'array', items: { type: 'number' } } } } };
  for (const words of [['--points', '0,3.5'], ['--points', '0', '--points', '3.5'], ['0', '3.5'], ['[0,3.5]']]) {
    assert.deepEqual(inputFromWords(measure, words), { points: [0, 3.5] });
  }
  for (const invalid of ['2,', '1,,2', '0,NaN', '0,Infinity']) {
    assert.throws(() => inputFromWords(measure, ['--points', invalid]), /needs numbers/);
  }
  assert.throws(() => inputFromWords(add, ['a.png', '--at', 'soon']), /--at is a number, not soon/);
  assert.throws(() => inputFromWords(add, ['--nope', '1']), /it has no --nope/);
  /* a schema that takes other fields takes any other --name value, as text (the media's get: a service's own options) */
  const open = { ...add, input: { ...add.input, additionalProperties: true } };
  assert.deepEqual(inputFromWords(open, ['a.png', '--mood', 'calm']), { files: ['a.png'], mood: 'calm' });
  /* and a switch of its own said with no value, at the end or before another option (`--fresh`, `--force`) */
  assert.deepEqual(inputFromWords(open, ['a.png', '--fresh']), { files: ['a.png'], fresh: true });
  assert.deepEqual(inputFromWords(open, ['a.png', '--force', '--mood', 'calm']), { files: ['a.png'], force: true, mood: 'calm' });
  /* the plugin alone: its default action, its words its own */
  assert.equal(/** @type {any} */ (actionNamed(table, ['demo'])).action.id, 'demo.read');
  /* a list given as JSON, or read from standard input */
  const steps = /** @type {any} */ (actionNamed(table, ['demo', 'steps', '[{"op":"remove","id":"n1"}]'])).action;
  assert.deepEqual(inputFromWords(steps, ['[{"op":"remove","id":"n1"}]']), { steps: [{ op: 'remove', id: 'n1' }] });
  assert.deepEqual(inputFromWords(steps, ['-'], { stdin: () => '[{"op":"wire"}]' }), { steps: [{ op: 'wire' }] });
  assert.equal(actionNamed(table, ['other']), null);
  assert.equal(actionNamed(table, ['steps']), null, 'an action is named under its plugin, never alone');
});

test('--no-studio leaves frame times positional without changing existing numeric switches (#952)', async (t) => {
  const { root, home, film } = places();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const table = await actionTable({ home, project: film });
  const parse = (id, ...words) => inputFromWords(table.find(a => a.id === id), words);
  for (const time of ['0', '1']) {
    assert.deepEqual(parse('film.look', '--no-studio', time), { noStudio: true, target: [time] });
    assert.deepEqual(parse('film.look', '--no-studio=' + time), { noStudio: time === '1' });
    assert.deepEqual(parse('film.look', '--loudness=-14', '--apply', time), { loudness: -14, apply: time === '1' });
    assert.deepEqual(parse('film.render', '--4k', time), { '4k': time === '1' });
    assert.deepEqual(parse('cut.add', 'a.mp4', '--end', time), { files: ['a.mp4'], end: time === '1' });
  }
  const thirdParty = { ...table.find(a => a.id === 'film.look'), own: false };
  assert.deepEqual(inputFromWords(thirdParty, ['--no-studio', '0']), { noStudio: false });
  assert.deepEqual(parse('film.look', '--no-studio', 'false', '0'), { noStudio: false, target: ['0'] });
  for (const action of ['look', 'render']) {
    assert.match(cli(['film', action, '--help'], { cwd: film, home }).stdout, /--no-studio/);
  }
});

test('an action runs checked by its schema; one that spends or sends runs once the person said yes; anyone\'s runs apart', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'of-actions-run-')));
  try {
    writeFileSync(join(dir, 'a.mjs'), 'export const echo = async (input, c) => { console.log("said aside"); return { ok: true, lines: [JSON.stringify(input), c.project ?? "none", String(process.env.OPENFILM_PROJECT ?? "")], data: { n: 1 } }; };\nexport const fail = () => { throw new Error("broke"); };\n');
    const declared = { title: 'Echo', description: 'Says what it was given.', effects: 'read', input: { type: 'object', properties: { n: { type: 'integer', maximum: 3 } }, additionalProperties: false }, run: 'a.mjs#echo' };
    const [own] = actionsOf({ echo: declared }, 'mine', dir, { own: true });
    const said = /** @type {string[]} */ ([]);
    assert.deepEqual(await runAction(own, { n: 2 }, { project: dir, say: (l) => said.push(l) }), { ok: true, lines: ['{"n":2}', dir, ''], data: { n: 1 } });
    assert.deepEqual(await runAction(own, { n: 9 }), { ok: false, usage: true, lines: ['mine.echo: n: must be at most 3'] });
    /* one someone made: in a process of its own, what it prints said aside, its answer as it gave it */
    const [apart] = actionsOf({ echo: declared }, 'local/mine', dir);
    const asideSaid = /** @type {string[]} */ ([]);
    assert.deepEqual(await runAction(apart, { n: 1 }, { project: dir, say: (l) => asideSaid.push(l) }), { ok: true, lines: ['{"n":1}', dir, dir], data: { n: 1 } });
    assert.deepEqual(asideSaid, ['said aside']);
    const [failing] = actionsOf({ fail: { ...declared, run: 'a.mjs#fail' } }, 'local/mine', dir);
    assert.deepEqual(await runAction(failing, {}), { ok: false, lines: ['broke'] });
    const [spends] = actionsOf({ buy: { ...declared, effects: 'spend' } }, 'mine', dir, { own: true });
    assert.match((await runAction(spends, {})).lines[0], /costs money: it runs once the person says so/);
    assert.equal((await runAction(spends, {}, { confirmed: true })).ok, true);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a long answer of an action run apart keeps its text: a character cut between two pieces of it is read whole', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'of-actions-long-')));
  try {
    writeFileSync(join(dir, 'l.mjs'), 'export const long = async ({ start }) => { const text = start + "字".repeat(100_000); console.log(text); return { ok: true, lines: [text] }; };\n');
    const [long] = actionsOf({ long: { title: 'Long', description: 'Answers long.', effects: 'read', input: { type: 'object', properties: { start: { type: 'string' } } }, run: 'l.mjs#long' } }, 'local/mine', dir);
    /* each starts a byte later than the last, so a piece of any length cuts a character in two of them */
    for (const start of ['a', 'ab', 'abc']) {
      const said = /** @type {string[]} */ ([]);
      const { lines } = await runAction(long, { start }, { say: (l) => said.push(l) });
      /* not assert.equal: its message would be the whole text */
      assert.ok(lines[0] === start + '字'.repeat(100_000), `the answer has ${lines[0].split('�').length - 1} broken characters`);
      assert.ok(!said.join('').includes('�'), 'what it says meanwhile has broken characters');
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the files an action writes through the kernel\'s atomic writes come back with its answer, here or apart, for Studio\'s journal to give its conversation\'s turn (River, 2026-12-05: "我们各个情况都能做好吗")', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'of-actions-written-')));
  try {
    const atomic = new URL('../../packages/openfilm/studio/server/atomic.mjs', import.meta.url).href;
    writeFileSync(join(dir, 'w.mjs'), `import { writeFile } from 'node:fs/promises';\nimport { join } from 'node:path';\nimport { replaceFile } from ${JSON.stringify(atomic)};\nexport const put = async (input, c) => { const to = join(c.project, 'out.txt'); await writeFile(to + '.tmp', 'x'); await replaceFile(to + '.tmp', to); return { ok: true, lines: ['put'] }; };\n`);
    const declared = { title: 'Put', description: 'Writes a file.', effects: 'write', run: 'w.mjs#put' };
    const [own] = actionsOf({ put: declared }, 'mine', dir, { own: true });
    assert.deepEqual(await runAction(own, {}, { project: dir }), { ok: true, lines: ['put'], written: [join(dir, 'out.txt')] });
    const [apart] = actionsOf({ put: declared }, 'local/mine', dir);
    assert.deepEqual(await runAction(apart, {}, { project: dir, say: () => {} }), { ok: true, lines: ['put'], written: [join(dir, 'out.txt')] });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('as a command: Cut\'s add puts files in the film, the film\'s look says where its pictures are, an action\'s help is its declaration', { timeout: 120_000 }, () => {
  const { root, home, film } = places();
  try {
    const add = cli(['cut', 'add', 'assets/card.svg'], { cwd: film, home });
    assert.equal(add.status, 0, add.stderr);
    assert.match(add.stdout, /^film\.html#card {2}assets\/card\.svg, 4 s from 0 s on track 1\n$/);
    assert.match(readFileSync(join(film, 'film.html'), 'utf8'), /assets\/card\.svg/);
    const help = cli(['cut', 'add', '--help'], { cwd: film, home });
    assert.equal(help.status, 0);
    assert.match(help.stdout, /^openfilm cut add <files…>\n\n {2}Put files of the project into the film/);
    assert.equal(cli(['cut', 'add'], { cwd: film, home }).status, 2, 'no files: a wrong command');
    /* an action that takes options of its own answers --help after a word itself: the media's get, a kind's options */
    const kind = cli(['media', 'get', 'image', '--help'], { cwd: film, home });
    assert.equal(kind.status, 0, kind.stderr);
    assert.match(kind.stdout, /--prompt <text>/);
    assert.doesNotMatch(kind.stdout, /^openfilm media get \[what\]/);
    assert.match(cli(['media', 'get', '--help'], { cwd: film, home }).stdout, /^openfilm media get \[what\]/);
    const look = cli(['film', 'look', '1', '--count', '2'], { cwd: film, home });
    assert.equal(look.status, 0, look.stderr);
    assert.match(look.stdout, /→ \.openfilm[\\/]cache[\\/]look[\\/]/);
    assert.equal(cli(['film', 'look', '--count', '0'], { cwd: film, home }).status, 2, 'out of its range: a wrong command');
    /* the old words are gone: `openfilm look` is no command */
    const old = cli(['look'], { cwd: film, home });
    assert.equal(old.status, 2, old.stderr);
    assert.doesNotMatch(old.stdout, /→ \.openfilm[\\/]cache[\\/]look/);
    assert.doesNotMatch(cli(['--help'], { cwd: film, home }).stdout, /openfilm (look|render|get)\b/);
    /* `openfilm actions` lists them; with every plugin off, the film's words say whose they are */
    const catalogue = cli(['actions'], { cwd: film, home }).stdout;
    assert.match(catalogue, /openfilm cut add +Put into the film {2}\[write\]/);
    assert.match(catalogue, /openfilm sound analyze +.+? {2}\[read\]/);
    assert.match(catalogue, /openfilm sound repair +.+? {2}\[write\]/);
    assert.match(catalogue, /openfilm sound restore +.+? {2}\[write\]/);
    for (const p of PLUGINS) if (!p.library) setPluginOn(p.id, false, home);
    const off = cli(['film', 'look'], { cwd: film, home });
    assert.equal(off.status, 1);
    assert.match(off.stderr, /^openfilm film look: it is the film library's, and no plugin on uses it now/);
    assert.match(cli(['canvas'], { cwd: film, home }).stderr, /^openfilm canvas: the canvas plugin is off/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('as an agent\'s tools (openfilm mcp): each action a tool by its schema, called as the command runs it', { timeout: 60_000 }, async () => {
  const { root, home, film } = places();
  const saved = { HOME: process.env.OPENFILM_HOME, SHARED: process.env.OPENFILM_SHARED_HOME };
  process.env.OPENFILM_HOME = home;
  process.env.OPENFILM_SHARED_HOME = home;
  try {
    const where = { cwd: film, run: 'openfilm', say: () => {} };
    const init = /** @type {any} */ (await answerMcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, where));
    assert.deepEqual([init.result.protocolVersion, init.result.serverInfo.name, init.result.capabilities], ['2025-03-26', 'openfilm', { tools: { listChanged: false } }]);
    assert.match(init.result.instructions, /is the tool `<plugin>_<action>`/);
    assert.ok(init.result.instructions.includes(`The project open now: ${film}`) && init.result.instructions.includes('`openfilm/film`'), 'how to work here, and the skills');
    assert.equal(await answerMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, where), null);
    const listed = /** @type {any} */ (await answerMcp({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, where)).result.tools;
    assert.deepEqual(listed.map((t) => t.name), ['open', 'skill', 'list_files', 'read_file', 'write_file', 'edit_file', 'delete_file', 'bring_in', 'wait',
      'film_look', 'film_render', 'film_export', 'film_history', 'film_track', 'film_captions', 'film_markers',
      'cut_add', 'cut_color-get', 'cut_color-preset-list', 'cut_color-preset-save', 'cut_color-preset-delete',
      'cut_color-set', 'cut_color-filter-apply', 'cut_color-measure',
      'media_get', 'canvas_read', 'canvas_apply', 'canvas_add', 'canvas_save-library', 'sound_mix', 'sound_analyze', 'sound_repair', 'sound_restore']);
    assert.deepEqual(listed.filter((t) => t.name.startsWith('sound_')).map((t) => t.annotations.readOnlyHint), [false, true, false, false]);
    const cutAdd = listed.find((t) => t.name === 'cut_add');
    assert.deepEqual([cutAdd.inputSchema.required, cutAdd.annotations.readOnlyHint, cutAdd.annotations.openWorldHint], [['files'], false, false]);
    assert.equal(listed.find((t) => t.name === 'film_look').annotations.readOnlyHint, true);
    const called = /** @type {any} */ (await answerMcp({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'cut_add', arguments: { files: ['assets/card.svg'] } } }, where)).result;
    assert.deepEqual(called, { content: [{ type: 'text', text: 'film.html#card  assets/card.svg, 4 s from 0 s on track 1' }], isError: false });
    const wrong = /** @type {any} */ (await answerMcp({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'cut_add', arguments: {} } }, where)).result;
    assert.deepEqual([wrong.isError, wrong.content[0].text], [true, 'cut.add: it: must have files']);
    assert.equal(/** @type {any} */ (await answerMcp({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'nope' } }, where)).error.code, -32602);
    assert.equal(/** @type {any} */ (await answerMcp({ jsonrpc: '2.0', id: 6, method: 'resources/list' }, where)).error.code, -32601);
    /* a field it does not take is said, and what it does not do is said by its tool */
    const own = async (name, args) => /** @type {any} */ (await answerMcp({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } }, where)).result;
    assert.deepEqual([(await own('read_file', { path: 'film.html' })).isError, (await own('read_file', {})).content[0].text], [false, 'read_file: it: must have path']);
    assert.equal((await own('read_file', { path: '../x' })).isError, true);
    assert.match((await own('skill', { names: ['openfilm/film'] })).content[0].text, /^<skill name="openfilm\/film"/);
    /* one that spends asks the agent to ask the person first */
    const [spends] = actionsOf({ buy: { title: 'Buy', description: 'Buys a thing.', effects: 'spend', run: 'x.mjs' } }, 'shop', '/p');
    assert.match(toolOf(spends).description, /costs money: ask the person first, then call it with _confirmed: true/);
    assert.equal(toolOf(spends).annotations.openWorldHint, true);
    /* over standard input and output, the protocol alone on standard output */
    const child = spawn(process.execPath, [BIN, 'mcp'], { cwd: film, env: { ...process.env, OPENFILM_NO_UPDATE_CHECK: '1', OPENFILM_NO_STATS: '1' }, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stdin.end(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    await new Promise((done) => child.on('exit', done));
    const answers = out.trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(answers.map((a) => a.id), [1, 2]);
    assert.deepEqual(answers[1].result.tools.map((t) => t.name), listed.map((t) => t.name));
  } finally {
    if (saved.HOME === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = saved.HOME;
    if (saved.SHARED === undefined) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = saved.SHARED;
    rmSync(root, { recursive: true, force: true });
  }
});

test('OpenFilm\'s own plugins declare their actions as anyone\'s plugin would', () => {
  for (const p of PLUGINS) for (const a of p.actions ?? []) {
    assert.ok(a.run.file.startsWith(join(pluginsDir(), p.id)), a.id);
    assert.ok(a.description.length > 40, `${a.id} says what it does for an agent`);
    for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es']) assert.ok(a.title[lang], `${a.id}: ${lang}`);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { PLUGIN_SCHEMA } from './plugin-manifest.mjs';

/** A plugin folder's plugin.json (Agent Plugins), OpenFilm's part (`ours`) under its namespace. */
const writeManifest = (folder, ours, name = folder.split(/[\\/]/).pop()) => writeFileSync(join(folder, 'plugin.json'), JSON.stringify({ $schema: PLUGIN_SCHEMA, name, extensions: { 'dev.openfilm': ours } }));
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CATEGORIES, PLUGINS, inPersonsOrder, pluginOfSkill, pluginSkillDir, pluginStates, pluginsDir, pluginsOffLine, profileOf, readPlugins, removePlugin, setPluginOn, setWorkbenchOrder, workbenchOrder, workbenchesOn } from './plugins.mjs';
import { offeredSkills, promptSkills, setSkillOn } from './skills.mjs';
import { readBlocks } from './plugin-blocks.mjs';

const home = () => mkdtempSync(join(tmpdir(), 'of-plugins-'));
const where = (h) => ({ home: h, mine: join(h, 'mine'), official: join(h, 'official') });

test('the cut, the canvas and the browser come with OpenFilm and are on until the person says; the choice is kept by plugin', () => {
  const h = home();
  assert.deepEqual(workbenchesOn(h), ['cut', 'canvas', 'browser']);
  assert.deepEqual(pluginStates(h).filter((p) => p.workbench).map((p) => [p.id, p.on]), [['cut', true], ['canvas', true], ['browser', true]]);
  setPluginOn('canvas', false, h);
  assert.deepEqual(workbenchesOn(h), ['cut', 'browser']);
  /* only what was chosen is kept: a default changed in a later version reaches those who did not choose */
  assert.deepEqual(JSON.parse(readFileSync(join(h, 'prefs.json'), 'utf8')).plugins, { canvas: false });
  assert.throws(() => setPluginOn('colour', true, h), /no plugin/);
});

test('one OpenFilm comes with is only turned off, never removed (the plugins got from the Community are src/plugins-catalog.test.mjs\'s)', () => {
  const h = home();
  const state = (id) => { const p = pluginStates(h).find((x) => x.id === id); return [p.installed, p.on, p.builtIn]; };
  for (const id of ['cut', 'canvas', 'browser']) assert.deepEqual(state(id), [true, true, true], id);
  assert.throws(() => removePlugin('cut', h), /comes with OpenFilm/);
  setPluginOn('cut', false, h);
  assert.deepEqual(state('cut'), [true, false, true]);
  assert.throws(() => removePlugin('colour', h), /no plugin/);
});

test('every plugin can be off at once: no workbench is shown then', () => {
  const h = home();
  for (const id of ['cut', 'canvas', 'browser']) setPluginOn(id, false, h);
  assert.deepEqual(workbenchesOn(h), []);
  assert.deepEqual(pluginStates(h).filter((p) => p.on), [], 'the libraries too: nothing on needs them');
  setPluginOn('canvas', true, h);
  assert.deepEqual(workbenchesOn(h), ['canvas']);
  /* a prefs.json written by hand: what is no plugin, or no true or false, is not followed; what else it holds is left */
  mkdirSync(h, { recursive: true });
  writeFileSync(join(h, 'prefs.json'), JSON.stringify({ plugins: { cut: false, canvas: false, browser: 'yes', other: true, media: false }, kept: 1 }));
  assert.deepEqual(workbenchesOn(h), ['browser']);
  setPluginOn('browser', false, h);
  assert.deepEqual(workbenchesOn(h), []);
  assert.equal(JSON.parse(readFileSync(join(h, 'prefs.json'), 'utf8')).kept, 1);
});

test('an agent is given the skills the plugins on bring and require, each after those it builds on', () => {
  const h = home();
  const names = () => offeredSkills(where(h)).given.map((s) => s.name);
  /* as made: the cut and the canvas on; the film and the media are theirs to need */
  assert.deepEqual(names(), ['film', 'media', 'canvas']);
  assert.equal(pluginsOffLine(h), null, 'all there are to turn on are on');
  assert.match(promptSkills(h), /^- `canvas` \(after `media`\):/m);
  /* the skills each in a line, and no more */
  const [given] = promptSkills(h).split('\n\n');
  assert.deepEqual(given.trim().split('\n').map((line) => /^- `([a-z]+)`( \(after [^)]+\))?: \S/.exec(line)?.[1]), ['film', 'media', 'canvas'], 'each in a line, and no more');
  /* the canvas alone: no film to write, so the agent is not told how one is */
  setPluginOn('cut', false, h);
  assert.deepEqual(names(), ['media', 'canvas']);
  assert.doesNotMatch(promptSkills(h), /^- `film`/m);
  assert.equal(pluginsOffLine(h).startsWith('OpenFilm plugins not on here, not got yet or turned off (the person gets one, or turns it on, from its page in the Community: Community › Plugins): cut (the film itself and its timeline'), true);
  /* every plugin off: a plain agent in a folder with the person, given no skill of OpenFilm's own, told what to turn on */
  setPluginOn('canvas', false, h);
  assert.deepEqual(names(), []);
  assert.match(pluginsOffLine(h), /cut \(.*; canvas \(/);
});

test('a skill of OpenFilm\'s own has no switch of its own: the plugin it goes with turns it, and one that goes with none is there while needed', () => {
  const h = home();
  const names = () => offeredSkills(where(h)).given.map((s) => s.name);
  /* a choice kept before plugins had the one switch is not followed */
  setSkillOn('openfilm/media', false, h);
  setSkillOn('openfilm/canvas', false, h);
  assert.match(promptSkills(h), /^- `media`:/m);
  assert.deepEqual(names(), ['film', 'media', 'canvas']);
  /* the cut is a plugin like any other, and brings no skill: the film's is its library's, there while anything on
     needs it, as the media's is while the canvas is; a library goes first, as what the others build on */
  assert.throws(() => setPluginOn('media', false, h), /is a library/);
  setPluginOn('canvas', false, h);
  assert.deepEqual(names(), ['film', 'media'], 'the cut needs the media too');
});

test('OpenFilm comes with the cut, the canvas and the browser, the connectors, the services, and the two libraries they build on', async () => {
  const { coreSkills } = await import('./skills.mjs');
  /* a library has no switch: what is listed for the person is what can be turned; the cut, the canvas and the browser
     are on from the start, a connector is OpenFilm's for the person to install, as a service is */
  const CONNECTORS = ['dropbox', 'frameio', 'notion', 'adobe', 'canva', 'vimeo'];
  /* the services, in the order Settings lists them: a service is a plugin that brings one (Settings › Services and the
     Community's Services show it, src/service-manifest.mjs), installed there, so off as a plugin */
  const SERVICES = ['elevenlabs', 'inworld', 'cartesia', 'openai', 'google', 'fal', 'openrouter', 'volcengine', 'pexels', 'pixabay', 'brave', 'tavily', 'groq', 'azure', 'doubao', 'dashscope', 'mimo', 'keenable'];
  assert.deepEqual(PLUGINS.filter((p) => !p.library).map((p) => [p.id, p.on]), [['cut', true], ['canvas', true], ['browser', true], ...CONNECTORS.map((id) => [id, false]), ...SERVICES.map((id) => [id, false])]);
  assert.deepEqual(PLUGINS.filter((p) => p.mcpServers).map((p) => p.id), CONNECTORS, 'a connector is a plugin with MCP servers, and only one');
  assert.deepEqual(PLUGINS.filter((p) => p.service).map((p) => p.id), SERVICES, 'a service is a plugin with a service, and only one');
  assert.deepEqual(PLUGINS.filter((p) => p.service?.comesWith).map((p) => p.id), ['elevenlabs', 'openai', 'google'], 'the ones that come with OpenFilm');
  assert.deepEqual(PLUGINS.filter((p) => p.library).map((p) => p.id), ['film', 'media']);
  assert.equal(PLUGINS.some((p) => p.soon), false, 'nothing listed that is not made: the Community lists what can be got');
  /* the film's and the media's skills are their libraries': each there while a plugin on needs it */
  assert.deepEqual(coreSkills().map((skill) => [skill.name, pluginOfSkill(skill.name)]), [['film', 'film'], ['media', 'media'], ['canvas', 'canvas']]);
  assert.deepEqual(PLUGINS.map((p) => [p.id, p.skills, p.requires]),
    [['film', ['film'], []], ['cut', [], ['film', 'media']], ['media', ['media'], []], ['canvas', ['canvas'], ['media']], ['browser', [], []], ...CONNECTORS.map((id) => [id, [], []]), ...SERVICES.map((id) => [id, [], []])]);
});

test('a plugin is a folder whose plugin.json has a title in OpenFilm\'s part; they are listed in their order; its skills are its skills/ folder\'s', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-plugin-folders-'));
  const put = (id, json) => { mkdirSync(join(dir, id), { recursive: true }); if (json) writeManifest(join(dir, id), json); };
  put('late', { order: 9, title: { en: 'Late' }, on: true, workbench: 'canvas', requires: ['media', 7], beta: true });
  mkdirSync(join(dir, 'late', 'skills', 'canvas'), { recursive: true });
  writeFileSync(join(dir, 'late', 'skills', 'canvas', 'SKILL.md'), '---\nname: canvas\n---\n');
  mkdirSync(join(dir, 'late', 'skills', 'Not A Name'), { recursive: true });
  put('early', { order: 1, title: { en: 'Early', 'zh-CN': '早' }, summary: { en: 'First.' }, about: 'comes first', soon: true, on: true, workbench: 'edit' });
  /* a workbench of its own, by the name Studio shows its surface by; a name that is none is left out */
  put('own', { order: 5, title: { en: 'Own' }, on: true, workbench: 'color-room' });
  put('odd', { order: 6, title: { en: 'Odd' }, workbench: 'Not A Name' });
  put('untitled', { order: 0 });
  put('empty');
  put('Not-An-Id', { title: { en: 'No' } });
  const read = readPlugins(dir);
  assert.deepEqual(read.map((p) => [p.id, p.workbench]), [['early', 'edit'], ['own', 'color-room'], ['odd', undefined], ['late', 'canvas']]);
  /* The catalog can label upcoming editors while keeping them off. */
  assert.deepEqual(read[0], { id: 'early', title: { en: 'Early', 'zh-CN': '早' }, summary: { en: 'First.' }, about: 'comes first', skills: [], requires: [], on: false, workbench: 'edit', soon: true });
  assert.deepEqual(read[3], { id: 'late', title: { en: 'Late' }, summary: {}, about: '', skills: ['canvas'], requires: ['media'], on: true, workbench: 'canvas', beta: true });
  assert.deepEqual(readPlugins(join(dir, 'none')), []);
});

test('a plugin can ask for a tab of the library: its words and mark, or its own; one not made yet has none', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-plugin-tabs-'));
  const put = (id, json) => { mkdirSync(join(dir, id), { recursive: true }); writeManifest(join(dir, id), { title: { en: id }, ...json }); };
  put('notes', { tab: { icon: 'film', title: { en: 'Notes', 'zh-CN': '笔记', bad: 2 } } });
  put('plain', { tab: true });
  put('odd', { tab: { icon: 'Big Icon', title: 7 } });
  put('none', { tab: 'yes' });
  put('later', { tab: true, soon: true });
  const tabs = Object.fromEntries(readPlugins(dir).map((p) => [p.id, p.tab]));
  assert.deepEqual(tabs, { later: undefined, none: undefined, notes: { icon: 'film', title: { en: 'Notes', 'zh-CN': '笔记' } }, odd: {}, plain: {} });
});

test('an official plugin is one folder: each skill it names is in its skills/<name>/, and the canvas\'s is nowhere else', async () => {
  const { coreSkills } = await import('./skills.mjs');
  for (const p of PLUGINS) {
    let folders = [];
    try { folders = readdirSync(join(pluginsDir(), p.id, 'skills')); } catch { /* none */ }
    assert.deepEqual(folders.sort(), [...p.skills].sort(), p.id);
    for (const skill of p.skills) assert.ok(existsSync(join(pluginSkillDir(p.id, skill), 'SKILL.md')), `${p.id}: ${skill}`);
  }
  /* every skill of OpenFilm's own is a plugin's, a library's too: none goes with no plugin */
  assert.deepEqual(coreSkills().map((s) => [s.name, s.uid, s.folder]), [
    ['film', 'openfilm/film', pluginSkillDir('film', 'film')], ['media', 'openfilm/media', pluginSkillDir('media', 'media')],
    ['canvas', 'openfilm/canvas', pluginSkillDir('canvas', 'canvas')],
  ]);
  /* a skill is no plugin of its own: the plugin's element and commands are the plugin's, not its skill's */
  for (const s of coreSkills()) assert.deepEqual([s.element, s.commands, s.scripts], [undefined, undefined, []], s.name);
});

test('every plugin says what it is for, and names skills there are', async () => {
  const { coreSkills } = await import('./skills.mjs');
  const own = new Set(coreSkills().map((s) => s.name));
  for (const p of PLUGINS) {
    assert.ok(p.about.length > 10, p.id);
    for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es']) assert.ok(p.title[lang] && p.summary[lang], `${p.id}: ${lang}`);
    for (const skill of p.skills) assert.ok(own.has(skill), `${p.id}: ${skill}`);
  }
});

test('each plugin of OpenFilm\'s own is in one category, and one made is rated, for whom and at what cost, in every language', () => {
  const langs = ['en', 'zh-CN', 'ja', 'ko', 'es'];
  /* a library is in no list of the person's, so in no category: what the others build on; a service is shown as a
     service (Settings › Services, the Community's Services), not among the plugins */
  for (const p of PLUGINS.filter((q) => !q.library && !q.service)) {
    assert.ok(CATEGORIES.includes(p.profile?.category ?? ''), `${p.id}: its category`);
    for (const lang of langs) assert.ok(p.profile?.audience?.[lang], `${p.id}: who it is for, ${lang}`);
    if (p.soon) continue;
    assert.ok(p.profile?.difficulty && p.profile.ease && p.profile.cost, `${p.id}: rated`);
    for (const lang of langs) assert.ok((p.details?.[lang]?.split('\n').length ?? 0) >= 2, `${p.id}: its details, ${lang}`);
  }
  /* by what it helps make, in the order a film is made */
  assert.deepEqual(Object.fromEntries(PLUGINS.filter((p) => !p.library && !p.service).map((p) => [p.id, p.profile?.category])), { cut: 'edit', canvas: 'material', browser: 'tool',
    dropbox: 'material', frameio: 'edit', notion: 'tool', adobe: 'picture', canva: 'picture', vimeo: 'tool' });
});

test('a profile reads what is right and leaves out the rest', () => {
  const words = (/** @type {unknown} */ v) => (v && typeof v === 'object' ? /** @type {Record<string, string>} */ (v) : {});
  assert.deepEqual(profileOf({ category: 'picture', difficulty: 4, ease: 2, cost: 'free', audience: { en: 'Colorists' } }, words),
    { category: 'picture', difficulty: 4, ease: 2, cost: 'free', audience: { en: 'Colorists' } });
  assert.deepEqual(profileOf({ category: 'colour', difficulty: 6, ease: 2.5, cost: 'cheap', audience: 3 }, words), undefined);
  assert.deepEqual(profileOf({ difficulty: 1 }, words), { difficulty: 1 });
  assert.equal(profileOf(null, words), undefined);
});

test('a plugin declares the blocks its workbench is laid out in, each checked', () => {
  const cut = PLUGINS.find((p) => p.id === 'cut');
  assert.deepEqual(cut?.blocks?.map((b) => (typeof b === 'string' ? b : [b.id, b.edge])), [['layers', 'left'], ['viewer', 'center'], ['inspector', 'right'], ['timeline', 'bottom']]);
  assert.deepEqual(PLUGINS.find((p) => p.id === 'canvas')?.blocks?.map((b) => (typeof b === 'string' ? b : b.id)), ['canvas']);
  assert.deepEqual(readBlocks([
    { id: 'scopes', edge: 'left', size: 300, title: { en: 'Scopes', xx: 1 }, min: [200, 120], range: [10, 5] },
    { id: 'wheels' }, { id: 'curves', edge: 'center' }, { id: 'scopes' }, { id: 'Bad' }, 'cut:viewer', 'cut:viewer', 'nope', { id: 'tall', size: 1e9, open: false },
  ]), [
    { id: 'scopes', edge: 'left', title: { en: 'Scopes' }, size: 300, min: [200, 120] },
    { id: 'wheels', edge: 'center' }, { id: 'curves', edge: 'right' }, 'cut:viewer', { id: 'tall', edge: 'right', open: false },
  ]);
  assert.equal(readBlocks('cut'), 'cut');
  for (const none of [undefined, [], 'Bad Name', [{ id: '' }], 3]) assert.equal(readBlocks(none), undefined);
});

test('what the top bar and the layout menu do with a workbench is what its manifest says: Cut has the project\'s history, Cut\'s and the canvas\'s layouts are fixed, Cut was edit', () => {
  const of = (id) => PLUGINS.find((p) => p.id === id);
  assert.deepEqual(PLUGINS.filter((p) => p.history).map((p) => p.id), ['cut']);
  assert.deepEqual(PLUGINS.filter((p) => p.fixedLayout).map((p) => p.id).sort(), ['canvas', 'cut']);
  assert.deepEqual(of('cut')?.formerly, ['edit']);
  assert.deepEqual(PLUGINS.filter((p) => p.formerly).map((p) => p.id), ['cut']);
});

test('the person puts the workbenches in their own order; what the order leaves out keeps its place after it', () => {
  const h = home();
  assert.deepEqual(workbenchesOn(h), ['cut', 'canvas', 'browser']);
  setWorkbenchOrder(['browser', 'someone/bench', 'canvas', 'browser', 7, '../x'], h);
  assert.deepEqual(workbenchOrder(h), ['browser', 'someone/bench', 'canvas']);
  assert.deepEqual(workbenchesOn(h), ['browser', 'canvas', 'cut']);
  setWorkbenchOrder(['edit', 'canvas', 'cut', 'browser'], h);
  assert.deepEqual(workbenchOrder(h), ['cut', 'canvas', 'browser'], 'an id a plugin had before (Cut\'s `formerly`, edit) is read as its own');
  assert.deepEqual(inPersonsOrder([{ id: 'a' }, { id: 'b' }, { id: 'c' }], ['c', 'x', 'a']).map((p) => p.id), ['c', 'a', 'b']);
  assert.throws(() => setWorkbenchOrder('cut', h), /list/);
});

test('a connector is a plugin whose .mcp.json names its MCP servers: a remote one at an https address, or a program', async () => {
  const { readMcpServers } = await import('./plugins.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'of-plugin-connector-'));
  const put = (id, mcp) => { mkdirSync(join(dir, id), { recursive: true }); writeManifest(join(dir, id), { title: { en: id } }); if (mcp) writeFileSync(join(dir, id, '.mcp.json'), JSON.stringify(mcp)); };
  put('notes', { mcpServers: {
    notes: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { 'X-Team': 'a', bad: 3 } },
    local: { type: 'stdio', command: 'npx', args: ['-y', 'notes-mcp', 7], env: { A: '1' } },
    plain: { type: 'http', url: 'http://insecure.example.com/mcp' },
    'Bad Name': { type: 'http', url: 'https://x.example.com' },
    none: { type: 'sse', url: 'https://old.example.com/sse' },
  } });
  put('editor');
  put('broken', { mcpServers: 'no' });
  assert.deepEqual(readMcpServers(join(dir, 'notes')), {
    notes: { type: 'http', url: 'https://mcp.example.com/mcp', headers: { 'X-Team': 'a' } },
    local: { type: 'stdio', command: 'npx', args: ['-y', 'notes-mcp'], env: { A: '1' } },
  });
  const read = Object.fromEntries(readPlugins(dir).map((p) => [p.id, p.mcpServers]));
  assert.deepEqual(Object.keys(read.notes ?? {}), ['notes', 'local']);
  assert.equal(read.editor, undefined, 'no .mcp.json: no connector');
  assert.equal(read.broken, undefined);
});

test('a plugin\'s page words: examples said with what the agent does, and highlights and keys (showcase); what is not so is left out', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-showcase-'));
  mkdirSync(join(dir, 'demo'));
  writeManifest(join(dir, 'demo'), {
    title: { en: 'Demo' },
    examples: { en: ['Plain words', { say: 'Cut it', does: 'Cuts it' }, { say: 'Alone' }, { does: 'no words' }, 7] },
    showcase: {
      highlights: { en: [{ icon: 'scissors', title: 'Fast', text: 'Cuts fast.' }, { icon: 'Bad Icon', title: 'x', text: 'y' }, { icon: 'eye', title: '', text: 'no title' }] },
      keys: ['play-pause', 'Not An Id', { keys: ['M'], label: { en: 'Mark' } }, { keys: [], label: { en: 'no keys' } }],
    },
  });
  const [demo] = readPlugins(dir);
  assert.deepEqual(demo.examples, { en: ['Plain words', { say: 'Cut it', does: 'Cuts it' }, 'Alone'] });
  assert.deepEqual(demo.showcase, { highlights: { en: [{ icon: 'scissors', title: 'Fast', text: 'Cuts fast.' }] }, keys: ['play-pause', { keys: ['M'], label: { en: 'Mark' } }] });
});

test('a plugin\'s recording at work (showcase.video): a video and a poster in its folder, nothing outside it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-showcase-video-'));
  const write = (id, video) => { mkdirSync(join(dir, id)); writeManifest(join(dir, id), { title: { en: id }, showcase: { video } }); };
  write('good', { src: 'preview.mp4', poster: 'preview.jpg' });
  write('away', { src: '../x.mp4', poster: 'a/b.jpg' });
  write('wrong', { src: 'preview.gif', poster: 'preview.mp4' });
  const byId = Object.fromEntries(readPlugins(dir).map((p) => [p.id, p.showcase]));
  assert.deepEqual(byId.good, { video: { src: 'preview.mp4', poster: 'preview.jpg' } });
  assert.equal(byId.away, undefined);
  assert.equal(byId.wrong, undefined);
});

test('OpenFilm\'s editors have their page words in every language', () => {
  const editors = readPlugins().filter((x) => ['cut', 'canvas'].includes(x.id));
  assert.equal(editors.length, 2);
  for (const p of editors) {
    for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es']) {
      assert.equal(p.examples?.[lang]?.length, 3, `${p.id} ${lang} examples`);
      assert.equal(p.showcase?.highlights?.[lang]?.length, 4, `${p.id} ${lang} highlights`);
    }
  }
});

test('a library has no switch and is no one\'s to see: it is on while a plugin on requires it, its skills given then', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-plugin-libraries-'));
  const put = (id, ours) => { mkdirSync(join(dir, id), { recursive: true }); writeManifest(join(dir, id), { title: { en: id }, ...ours }); };
  put('reel', { library: true, workbench: 'reel', requires: ['tape'] });
  put('tape', { library: true });
  put('cutter', { on: true, workbench: 'cutter', requires: ['reel'] });
  put('notes', { on: true, workbench: 'notes' });
  const read = Object.fromEntries(readPlugins(dir).map((p) => [p.id, p]));
  /* a library brings no workbench, whatever it says */
  assert.deepEqual([read.reel.library, read.reel.workbench, read.reel.on], [true, undefined, false]);
  assert.equal(read.cutter.library, undefined);
});

test('OpenFilm\'s film library is on while an editor that builds on it is, and cannot be turned or removed by itself', () => {
  const h = home();
  const on = (id) => pluginStates(h).find((p) => p.id === id).on;
  const film = pluginStates(h).find((p) => p.id === 'film');
  assert.deepEqual([film.library, film.on, film.installed, film.builtIn], [true, true, true, true], 'the cut is on as made, and builds on it');
  assert.throws(() => setPluginOn('film', false, h), /is a library/);
  assert.throws(() => removePlugin('film', h), /is a library/);
  setPluginOn('cut', false, h);
  assert.deepEqual([on('film'), on('media')], [false, true], 'no editor that builds on the film on: it is not; the canvas still needs the media');
  setPluginOn('canvas', false, h);
  assert.equal(on('media'), false);
  setPluginOn('cut', true, h);
  assert.deepEqual([on('film'), on('media')], [true, true]);
  assert.doesNotMatch(pluginsOffLine(h) ?? '', /\b(film|media) \(/, 'a library is never named as one to turn on');
});

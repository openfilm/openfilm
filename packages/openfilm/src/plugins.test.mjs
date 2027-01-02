import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { PLUGIN_SCHEMA } from './plugin-manifest.mjs';

/** A plugin folder's plugin.json (Agent Plugins), OpenFilm's part (`ours`) under its namespace. */
const writeManifest = (folder, ours, name = folder.split(/[\\/]/).pop()) => writeFileSync(join(folder, 'plugin.json'), JSON.stringify({ $schema: PLUGIN_SCHEMA, name, extensions: { 'dev.openfilm': ours } }));
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CATEGORIES, PLUGINS, inPersonsOrder, pluginOfSkill, pluginSkillDir, pluginStates, pluginsDir, profileOf, readPlugins, removePlugin, setPluginOn, setWorkbenchOrder, setWorkbenchStart, tookPlaceOf, workbenchOrder, workbenchStart, workbenchesOn } from './plugins.mjs';
import { listSkills, offeredSkills, promptSkills, setSkillOn } from './skills.mjs';
import { readBlocks } from './plugin-blocks.mjs';

const home = () => mkdtempSync(join(tmpdir(), 'of-plugins-'));
const where = (h) => ({ home: h, mine: join(h, 'mine'), official: join(h, 'official') });

test('Cut, Canvas, Avatar, Screening and Plan are on by default and each plugin keeps its own setting', () => {
  const h = home();
  assert.deepEqual(workbenchesOn(h), ['cut', 'canvas', 'avatar', 'screening', 'plan']);
  assert.deepEqual(pluginStates(h).filter((p) => p.workbench).map((p) => [p.id, p.on]), [['cut', true], ['canvas', true], ['avatar', true], ['screening', true], ['plan', true], ['browser', false]]);
  setPluginOn('canvas', false, h);
  setPluginOn('browser', true, h);
  assert.deepEqual(workbenchesOn(h), ['cut', 'avatar', 'screening', 'plan', 'browser']);
  /* only what was chosen is kept: a default changed in a later version reaches those who did not choose */
  assert.deepEqual(JSON.parse(readFileSync(join(h, 'prefs.json'), 'utf8')).plugins, { canvas: false, browser: true });
  assert.throws(() => setPluginOn('colour', true, h), /no plugin/);
});

test('one OpenFilm comes with is only turned off, never removed (the plugins got from the Community are src/plugins-catalog.test.mjs\'s)', () => {
  const h = home();
  const state = (id) => { const p = pluginStates(h).find((x) => x.id === id); return [p.installed, p.on, p.builtIn]; };
  for (const id of ['cut', 'canvas', 'avatar', 'screening', 'plan', 'sound']) assert.deepEqual(state(id), [true, true, true], id);
  assert.throws(() => removePlugin('cut', h), /comes with OpenFilm/);
  setPluginOn('cut', false, h);
  assert.deepEqual(state('cut'), [true, false, true]);
  /* the browser is in the app but not got until the person gets it from its page, and removed it is not got again */
  assert.deepEqual(state('browser'), [false, false, false]);
  setPluginOn('browser', true, h);
  assert.deepEqual(state('browser'), [true, true, false]);
  removePlugin('browser', h);
  assert.deepEqual(state('browser'), [false, false, false]);
  assert.throws(() => removePlugin('colour', h), /no plugin/);
});

test('what Chat shows of a project is a plugin like the others: on from the start, turned off in Studio, never removed', () => {
  const h = home();
  const state = () => { const p = pluginStates(h).find((x) => x.id === 'screening'); return [p.installed, p.on, p.builtIn, p.chat]; };
  assert.deepEqual(state(), [true, true, true, true]);
  assert.equal(workbenchesOn(h).includes('screening'), true, 'Studio offers it among its editors');
  setPluginOn('screening', false, h);
  assert.deepEqual(state(), [true, false, true, true]);
  assert.equal(workbenchesOn(h).includes('screening'), false);
  assert.deepEqual(PLUGINS.filter((p) => p.chat).map((p) => p.id), ['screening']);
  assert.throws(() => removePlugin('screening', h), /comes with OpenFilm/);
});

test('a plugin from the Community that OpenFilm brings itself now is there once: the copy installed before is listed no more, and what was kept under its uid is the own one\'s', () => {
  const h = home();
  const was = 'riverisbuilding/screening';
  for (const name of ['screening', 'notes']) {
    const folder = join(h, 'official', `riverisbuilding-${name}`);
    mkdirSync(folder, { recursive: true });
    writeManifest(folder, { title: { en: name } }, name);
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ browser: 'ui.js' }));
    writeFileSync(join(folder, 'ui.js'), 'export default class extends HTMLElement {}');
    writeFileSync(join(folder, '.source.json'), JSON.stringify({ via: 'openfilm', owner: 'riverisbuilding', commit: 'a'.repeat(40), version: '1.0.2' }));
  }
  assert.deepEqual(listSkills(where(h)).map((k) => k.uid), ['riverisbuilding/notes']);
  assert.deepEqual([tookPlaceOf(was), tookPlaceOf('riverisbuilding/notes'), tookPlaceOf('someone/screening')], [true, false, false]);
  setWorkbenchOrder([was, 'canvas'], h);
  assert.deepEqual(workbenchOrder(h), ['screening', 'canvas']);
  setWorkbenchStart(was, h);
  assert.equal(workbenchStart(h), 'screening');
});

test('every plugin can be off at once: no workbench is shown then', () => {
  const h = home();
  for (const id of ['cut', 'canvas', 'avatar', 'screening', 'plan', 'sound', 'browser']) setPluginOn(id, false, h);
  assert.deepEqual(workbenchesOn(h), []);
  assert.deepEqual(pluginStates(h).filter((p) => p.on), [], 'the libraries too: nothing on needs them');
  setPluginOn('canvas', true, h);
  assert.deepEqual(workbenchesOn(h), ['canvas']);
  /* a prefs.json written by hand: what is no plugin, or no true or false, is not followed; what else it holds is left */
  mkdirSync(h, { recursive: true });
  writeFileSync(join(h, 'prefs.json'), JSON.stringify({ plugins: { cut: false, canvas: 'no', avatar: false, screening: false, plan: false, browser: 'yes', other: true, media: false }, kept: 1 }));
  assert.deepEqual(workbenchesOn(h), ['canvas'], 'the canvas on and the browser off, as they come');
  setPluginOn('canvas', false, h);
  assert.deepEqual(workbenchesOn(h), []);
  assert.equal(JSON.parse(readFileSync(join(h, 'prefs.json'), 'utf8')).kept, 1);
});

test('an agent is given the skills the plugins on bring and require, each after those it builds on', () => {
  const h = home();
  const names = () => offeredSkills(where(h)).given.map((s) => s.name);
  /* Cut, Canvas, Plan and Sound each bring a skill. The shared libraries precede them. */
  assert.deepEqual(names(), ['film', 'media', 'cut', 'canvas', 'plan', 'sound']);
  /* the browser not got yet: never named, as no plugin that is off is */
  assert.doesNotMatch(promptSkills(where(h)), /browser/);
  setPluginOn('browser', true, h);
  assert.match(promptSkills(where(h)), /^- `openfilm\/canvas` \(after `openfilm\/media`\):/m);
  assert.match(promptSkills(where(h)), /^- `openfilm\/plan` \(after `openfilm\/film`\):/m);
  /* the skills each in a line by its full name, and no more */
  const [head, ...given] = promptSkills(where(h)).trim().split('\n');
  assert.match(head, /^Skills \(`openfilm skill <name>…` prints them/);
  assert.deepEqual(given.map((line) => /^- `(openfilm\/[a-z]+)`( \(after [^)]+\))?: \S/.exec(line)?.[1]), ['openfilm/film', 'openfilm/media', 'openfilm/cut', 'openfilm/canvas', 'openfilm/plan', 'openfilm/sound'], 'each in a line, and no more: the browser is the app\'s own agents\' alone');
  /* the plan builds on the film like Cut, Sound and Screening do: off with them, the film's skill goes with the last one */
  setPluginOn('plan', false, h);
  setPluginOn('cut', false, h);
  assert.deepEqual(names(), ['film', 'media', 'canvas', 'sound', 'browser'], 'Sound still edits the film without Cut');
  setPluginOn('sound', false, h);
  assert.deepEqual(names(), ['film', 'media', 'canvas', 'browser'], 'Screening still plays the film');
  setPluginOn('screening', false, h);
  assert.deepEqual(names(), ['media', 'canvas', 'browser']);
  assert.doesNotMatch(promptSkills(where(h)), /`openfilm\/(film|cut|sound)`|not on here|turned off/);
  setPluginOn('canvas', false, h);
  setPluginOn('browser', false, h);
  assert.deepEqual(names(), ['media'], 'Avatar uses the media library without adding a skill of its own');
  /* every plugin off: a plain agent in a folder with the person, given no skill of OpenFilm's own, told of none */
  setPluginOn('avatar', false, h);
  assert.deepEqual(names(), []);
  assert.equal(promptSkills(where(h)), 'Skills: none, no OpenFilm plugin is on.\n');
});

test('a skill of OpenFilm\'s own has no switch of its own: the plugin it goes with turns it, and one that goes with none is there while needed', () => {
  const h = home();
  const names = () => offeredSkills(where(h)).given.map((s) => s.name);
  /* a choice kept before plugins had the one switch is not followed */
  setSkillOn('openfilm/media', false, h);
  setSkillOn('openfilm/canvas', false, h);
  assert.match(promptSkills(where(h)), /^- `openfilm\/media`:/m);
  assert.deepEqual(names(), ['film', 'media', 'cut', 'canvas', 'plan', 'sound']);
  /* the cut is a plugin like any other, with its skill: the film's is its library's, there while anything on needs
     it, as the media's is while the canvas is; a library goes first, as what the others build on */
  assert.throws(() => setPluginOn('media', false, h), /is a library/);
  setPluginOn('canvas', false, h);
  assert.deepEqual(names(), ['film', 'media', 'cut', 'plan', 'sound'], 'the cut needs the media too');
});

test('OpenFilm comes with Cut, Canvas, Avatar, Sound, Browser, the connectors, the services, and the two libraries they build on', async () => {
  const { coreSkills } = await import('./skills.mjs');
  /* a library has no switch: what is listed for the person is what can be turned; Cut, Canvas, Avatar, Screening and Sound
     are on from the start, the browser, a connector and a service are OpenFilm's for the person to install */
  const CONNECTORS = ['dropbox', 'frameio', 'notion', 'adobe', 'canva', 'vimeo', 'blender', 'davinci-resolve', 'figma', 'miro', 'gamma', 'airtable',
    'monday', 'clickup', 'linear', 'atlassian', 'todoist', 'granola', 'fireflies', 'cloudinary', 'egnyte', 'buffer', 'mux', 'webflow', 'wix',
    'wordpress', 'beehiiv', 'zapier', 'make', 'github', 'epidemic-sound', 'descript', 'riverside', 'opusclip', 'heygen', 'tella', 'eddie-ai',
    'vidiq', 'metricool', 'typefully', 'restream', 'brightcove', 'wetransfer', 'frontify', 'kit', 'kajabi', 'framer', 'feishu', 'lark',
    'tencent-docs', 'trello', 'evernote', 'read-ai', 'hugging-face', 'cardboard', 'videodb', 'picsart', 'stewdio', 'orshot', 'moda',
    'beautiful-ai', 'brightdeck', 'subframe', 'unsplash', 'shutterstock', 'brandfetch', 'mapbox', 'sketchup', 'scriptivox', 'windsor-ai',
    'livestorm', 'files-com', 'craft', 'fibery', 'grain', 'tldv', 'fastmail', 'wispr-flow', 'jianying', 'jimeng', 'dreamina', 'keling', 'kling',
    'magnific', 'lottiefiles', 'qiantu', 'aigei', 'storyblocks', 'vecteezy', 'depositphotos', 'icons8', 'coverr', 'canva-cn', 'gaoding', 'huaban',
    'boords', 'zernio', 'bundle-social', 'upload-post', 'filestage', 'basecamp', 'mailchimp', 'tencent-meeting',
    'kapwing', 'invideo', 'submagic', 'sync-so', 'veed', 'spline', 'wistia', 'happyscribe', 'cleanvoice', 'loudly', 'one-of-ten', 'deepl', 'fathom',
    'circleback', 'krisp', 'plaud', 'otter', 'tactiq', 'fellow', 'readwise', 'lucid', 'whimsical', 'eraser', 'excalidraw', 'tldraw', 'mermaid',
    'flourish', 'pixso', 'mastergo', 'flowus', 'flomo', 'weibo', 'typeform', 'tally', 'jotform', 'bitly', 'klaviyo', 'brevo', 'mailerlite',
    'wrike', 'smartsheet', 'composio', 'unreal-engine', 'unity', 'houdini', 'godot', 'after-effects', 'premiere-pro', 'capcut', 'computer', 'libtv'];
  /* those on this computer (an app's own MCP server, run by the app: src/local-connector.mjs), each with its skill */
  const LOCAL = ['blender', 'davinci-resolve', 'jianying'];
  const PROJECTS = ['unreal-engine', 'unity', 'houdini', 'godot', 'after-effects', 'premiere-pro'];
  /* those to a service with no server the app can sign in to: each a skill, on the company's own command line, the program named */
  const COMMAND_LINES = { box: 'box', asana: 'asana-cli', shopify: 'shopify', 'baidu-netdisk': 'bdpan', iqiyihao: 'iqiyihao', wecom: 'wecom-cli' };
  const BY_COMMAND_LINE = Object.keys(COMMAND_LINES);
  /* the services, in the order Settings lists them: a service is a plugin that brings one (Settings › Services shows
     it, src/service-manifest.mjs), so off as a plugin */
  const SERVICES = ['elevenlabs', 'inworld', 'cartesia', 'openai', 'google', 'fal', 'openrouter', 'volcengine', 'pexels', 'pixabay', 'brave', 'tavily', 'groq', 'azure', 'doubao', 'dashscope', 'mimo', 'keenable', 'fishaudio', 'firecrawl', 'wikimedia-commons', 'nasa', 'internet-archive'];
  /* connectors and services are each listed on their own, so in an order of their own: here what is neither, then that all of them are off */
  const reached = (/** @type {{ id: string }} */ p) => CONNECTORS.includes(p.id) || SERVICES.includes(p.id) || BY_COMMAND_LINE.includes(p.id);
  assert.deepEqual(PLUGINS.filter((p) => !p.library && !reached(p)).map((p) => [p.id, p.on]), [['cut', true], ['canvas', true], ['avatar', true], ['screening', true], ['plan', true], ['sound', true], ['browser', false]]);
  assert.deepEqual(PLUGINS.filter((p) => reached(p) && p.on).map((p) => p.id), []);
  assert.deepEqual(PLUGINS.filter((p) => p.mcpServers).map((p) => p.id), CONNECTORS, 'a connector the app connects is a plugin with MCP servers, and only one');
  assert.deepEqual(Object.fromEntries(PLUGINS.flatMap((p) => (p.commandLine ? [[p.id, p.commandLine]] : []))), COMMAND_LINES);
  assert.deepEqual(PLUGINS.filter((p) => p.service).map((p) => p.id), SERVICES, 'a service is a plugin with a service, and only one');
  assert.deepEqual(PLUGINS.filter((p) => p.service?.comesWith).map((p) => p.id), ['elevenlabs', 'openai', 'google'], 'the ones that come with OpenFilm');
  assert.deepEqual(PLUGINS.filter((p) => p.library).map((p) => p.id), ['film', 'media']);
  assert.deepEqual(PLUGINS.filter((p) => p.skills.length && !p.workbench && !p.extends?.length && !p.tab && !p.library && !p.mcpServers && !p.commandLine).map((p) => p.id), [], 'none is a skill alone, which the Community would list nowhere');
  assert.equal(PLUGINS.some((p) => p.soon), false, 'nothing listed that is not made: the Community lists what can be got');
  /* the film's and the media's skills are their libraries': each there while a plugin on needs it */
  assert.deepEqual(coreSkills().map((skill) => [skill.name, pluginOfSkill(skill.name)]), [['film', 'film'], ['cut', 'cut'], ['media', 'media'], ['canvas', 'canvas'], ['plan', 'plan'], ['sound', 'sound'], ['browser', 'browser'], ...[...LOCAL, ...BY_COMMAND_LINE, ...PROJECTS, 'capcut', 'computer', 'libtv'].map((id) => [id, id])]);
  assert.deepEqual(PLUGINS.filter((p) => !reached(p)).map((p) => [p.id, p.skills, p.requires]),
    [['film', ['film'], []], ['cut', ['cut'], ['film', 'media']], ['media', ['media'], []], ['canvas', ['canvas'], ['media']], ['avatar', [], ['media']], ['screening', [], ['film', 'media']], ['plan', ['plan'], ['film']], ['sound', ['sound'], ['film']], ['browser', ['browser'], []]]);
  assert.deepEqual(PLUGINS.filter(reached).filter((p) => p.requires.length || p.skills.length).map((p) => [p.id, p.skills, p.requires]),
    [...LOCAL, ...BY_COMMAND_LINE, ...PROJECTS, 'capcut', 'computer', 'libtv'].map((id) => [id, [id], id === 'premiere-pro' ? ['film'] : []]));
  assert.deepEqual(PLUGINS.filter((p) => p.local).map((p) => [p.id, p.local?.app, Object.values(p.mcpServers ?? {}).map((s) => s.type)]),
    [['blender', 'Blender', ['stdio']], ['davinci-resolve', 'DaVinci Resolve Studio', ['stdio']], ['jianying', '剪映', ['stdio']],
      ['unreal-engine', 'Unreal Engine', ['stdio']], ['unity', 'Unity', ['stdio']], ['houdini', 'Houdini', ['stdio']],
      ['godot', 'Godot', ['stdio']], ['after-effects', 'After Effects', ['stdio']], ['premiere-pro', 'Premiere Pro', ['stdio']], ['computer', 'Open Computer Use', ['stdio']]]);
  /* those whose server asks for no sign-in say so (`signIn: false`), so their page says so before they are connected */
  assert.deepEqual(PLUGINS.filter((p) => p.signIn === false).map((p) => p.id), ['shutterstock']);
  /* one that asks for less than its server offers says for what: Zernio's posts, accounts, numbers and comments, never
     its ads, shops or money; of Circleback, Krisp and Fellow reading alone. `document`: it signs in by OpenFilm's client
     document though its server registers clients too; `offline_access` is to stay signed in, where nothing names it */
  assert.deepEqual(PLUGINS.filter((p) => p.signIn).map((p) => [p.id, p.signIn]),
    [['zernio', { scopes: ['posts:read', 'posts:write', 'accounts:read', 'analytics:read', 'messaging:read', 'messaging:write'] }],
      ['invideo', { document: true }], ['spline', { document: true }], ['cleanvoice', { document: true }], ['one-of-ten', { document: true }],
      ['deepl', { scopes: ['offline_access'], document: true }], ['circleback', { scopes: ['user'], document: true }],
      ['krisp', { scopes: ['user::me::read', 'user::meetings:metadata::read', 'user::meetings:notes::read', 'user::meetings:transcripts::read', 'user::meetings::list', 'user::activities::list'] }],
      ['fellow', { scopes: ['read_calendar', 'read_meeting_content', 'read_action_items', 'read_channels', 'read_meeting_policies'], document: true }],
      ['lucid', { scopes: ['offline_access'], document: true }], ['whimsical', { document: true }], ['eraser', { document: true }],
      ['typeform', { document: true }], ['klaviyo', { document: true }], ['capcut', { scopes: ['capcut:mcp'] }]]);
  /* those connected by a key their service gives the person, in place of a sign-in (src/user-config.mjs): each asks for
     it by its words, says where to get it, and puts it in its server's headers alone */
  const keyed = PLUGINS.filter((p) => p.userConfig);
  assert.deepEqual(keyed.map((p) => [p.id, Object.keys(p.userConfig ?? {}), Object.values(p.mcpServers ?? {}).map((s) => s.type === 'http' && s.headers)]),
    [['github', ['token'], [{ Authorization: 'Bearer ${user_config.token}' }]], ['epidemic-sound', ['key'], [{ Authorization: 'Bearer ${user_config.key}' }]],
      ['coverr', ['key'], [{ 'x-api-key': '${user_config.key}' }]], ['tencent-meeting', ['token'], [{ 'X-Tencent-Meeting-Token': '${user_config.token}' }]],
      ['wrike', ['token'], [{ Authorization: 'Bearer ${user_config.token}' }]], ['smartsheet', ['token'], [{ Authorization: 'Bearer ${user_config.token}' }]]]);
  for (const p of keyed) {
    for (const ask of Object.values(p.userConfig ?? {})) {
      for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es']) assert.ok(ask.title[lang] && ask.description?.[lang], `${p.id}: its key's words, ${lang}`);
      assert.match(ask.url ?? '', /^https:\/\//, `${p.id}: where to get its key`);
      assert.equal(ask.sensitive, true);
    }
  }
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
    ['film', 'openfilm/film', pluginSkillDir('film', 'film')], ['cut', 'openfilm/cut', pluginSkillDir('cut', 'cut')],
    ['media', 'openfilm/media', pluginSkillDir('media', 'media')], ['canvas', 'openfilm/canvas', pluginSkillDir('canvas', 'canvas')],
    ['plan', 'openfilm/plan', pluginSkillDir('plan', 'plan')],
    ['sound', 'openfilm/sound', pluginSkillDir('sound', 'sound')], ['browser', 'openfilm/browser', pluginSkillDir('browser', 'browser')],
    ['blender', 'openfilm/blender', pluginSkillDir('blender', 'blender')], ['davinci-resolve', 'openfilm/davinci-resolve', pluginSkillDir('davinci-resolve', 'davinci-resolve')],
    ['jianying', 'openfilm/jianying', pluginSkillDir('jianying', 'jianying')],
    ...['box', 'asana', 'shopify', 'baidu-netdisk', 'iqiyihao', 'wecom'].map((id) => [id, `openfilm/${id}`, pluginSkillDir(id, id)]),
    ...['unreal-engine', 'unity', 'houdini', 'godot', 'after-effects', 'premiere-pro', 'capcut', 'computer', 'libtv'].map((id) => [id, `openfilm/${id}`, pluginSkillDir(id, id)]),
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

/* a connector's page shows both: when it is for, then how it is used, with what it takes and costs, a step to a sentence
   (studio/ui DocSections sortDetails, by these leads) */
const CONNECTOR_SAYS = { en: ['When to use it: ', 'How: '], 'zh-CN': ['什么时候用：', '怎么用：'], ja: ['使うとき：', '使い方：'], ko: ['언제: ', '사용법: '], es: ['Cuándo: ', 'Cómo: '] };

test('each plugin of OpenFilm\'s own is in one category, and one made is rated, for whom and at what cost, in every language', () => {
  const langs = ['en', 'zh-CN', 'ja', 'ko', 'es'];
  /* a library is in no list of the person's, so in no category: what the others build on; a service is shown as a
     service (Settings › Services), not among the plugins */
  for (const p of PLUGINS.filter((q) => !q.library && !q.service)) {
    assert.ok(CATEGORIES.includes(p.profile?.category ?? ''), `${p.id}: its category`);
    for (const lang of langs) assert.ok(p.profile?.audience?.[lang], `${p.id}: who it is for, ${lang}`);
    if (p.soon) continue;
    assert.ok(p.profile?.difficulty && p.profile.ease && p.profile.cost, `${p.id}: rated`);
    for (const lang of langs) assert.ok((p.details?.[lang]?.split('\n').length ?? 0) >= 2, `${p.id}: its details, ${lang}`);
    if (p.mcpServers) for (const [lang, leads] of Object.entries(CONNECTOR_SAYS)) {
      const said = p.details?.[lang]?.split('\n') ?? [];
      assert.ok(said.length === 2 && leads.every((lead, i) => said[i].startsWith(lead)), `${p.id}: when, then how, ${lang}`);
    }
  }
  /* by what it helps make, in the order a film is made */
  assert.deepEqual(Object.fromEntries(PLUGINS.filter((p) => !p.library && !p.service).map((p) => [p.id, p.profile?.category])), { cut: 'edit', canvas: 'material', avatar: 'material', screening: 'edit', plan: 'edit', sound: 'sound', browser: 'tool',
    dropbox: 'material', frameio: 'edit', notion: 'tool', adobe: 'picture', canva: 'picture', vimeo: 'tool', blender: 'material', 'davinci-resolve': 'picture',
    figma: 'picture', miro: 'picture', gamma: 'picture', airtable: 'tool', monday: 'tool', clickup: 'tool', linear: 'tool', atlassian: 'tool', todoist: 'tool',
    granola: 'tool', fireflies: 'tool', cloudinary: 'material', egnyte: 'material', buffer: 'tool', mux: 'tool', webflow: 'tool', wix: 'tool',
    wordpress: 'tool', beehiiv: 'tool', zapier: 'tool', make: 'tool', github: 'tool', 'epidemic-sound': 'sound',
    descript: 'edit', riverside: 'edit', opusclip: 'edit', heygen: 'material', tella: 'edit', 'eddie-ai': 'edit', vidiq: 'tool', metricool: 'tool',
    typefully: 'tool', restream: 'tool', brightcove: 'tool', wetransfer: 'tool', frontify: 'material', kit: 'tool', kajabi: 'tool', framer: 'tool',
    feishu: 'tool', lark: 'tool', 'tencent-docs': 'tool', trello: 'tool', evernote: 'tool', 'read-ai': 'tool', 'hugging-face': 'tool',
    cardboard: 'edit', videodb: 'edit', picsart: 'edit', stewdio: 'picture', orshot: 'picture', moda: 'picture', 'beautiful-ai': 'picture',
    brightdeck: 'picture', subframe: 'picture', unsplash: 'material', shutterstock: 'material', brandfetch: 'material', mapbox: 'material',
    sketchup: 'material', scriptivox: 'sound', 'windsor-ai': 'tool', livestorm: 'tool', 'files-com': 'tool', craft: 'tool',
    fibery: 'tool', grain: 'tool', tldv: 'tool', fastmail: 'tool', 'wispr-flow': 'tool',
    jianying: 'edit', jimeng: 'material', dreamina: 'material', keling: 'material', kling: 'material', magnific: 'material', lottiefiles: 'picture',
    qiantu: 'material', aigei: 'sound', storyblocks: 'material', vecteezy: 'material', depositphotos: 'material', icons8: 'material', coverr: 'material',
    'canva-cn': 'picture', gaoding: 'picture', huaban: 'picture', boords: 'picture', zernio: 'tool', 'bundle-social': 'tool', 'upload-post': 'tool',
    filestage: 'edit', basecamp: 'tool', mailchimp: 'tool', 'tencent-meeting': 'tool',
    kapwing: 'edit', invideo: 'edit', submagic: 'edit', 'sync-so': 'edit', veed: 'material', spline: 'picture', wistia: 'tool', happyscribe: 'sound',
    cleanvoice: 'sound', loudly: 'sound', 'one-of-ten': 'tool', deepl: 'tool', fathom: 'tool', circleback: 'tool', krisp: 'tool', plaud: 'tool',
    otter: 'tool', tactiq: 'tool', fellow: 'tool', readwise: 'tool', lucid: 'picture', whimsical: 'picture', eraser: 'picture', excalidraw: 'picture',
    tldraw: 'picture', mermaid: 'picture', flourish: 'picture', pixso: 'picture', mastergo: 'picture', flowus: 'tool', flomo: 'tool', weibo: 'tool',
    typeform: 'tool', tally: 'tool', jotform: 'tool', bitly: 'tool', klaviyo: 'tool', brevo: 'tool', mailerlite: 'tool', wrike: 'tool',
    smartsheet: 'tool', composio: 'tool', 'unreal-engine': 'material', unity: 'material', houdini: 'material', godot: 'material',
    'after-effects': 'picture', 'premiere-pro': 'edit', capcut: 'edit', computer: 'tool', libtv: 'material',
    box: 'material', asana: 'tool', shopify: 'tool', 'baidu-netdisk': 'material', iqiyihao: 'tool', wecom: 'tool' });
});

/* the page of a connector through a company's command line says when it is for, how it is used and what turning it off
   does, by the leads the page sorts its words by (studio/ui DocSections sortDetails) */
const PAGE_SAYS = { en: ['When to use it: ', 'How: ', 'Turned off: '], 'zh-CN': ['什么时候用：', '怎么用：', '关掉后：'], ja: ['使うとき：', '使い方：', 'オフにすると：'], ko: ['언제: ', '사용법: ', '끄면: '], es: ['Cuándo: ', 'Cómo: ', 'Si se desactiva: '] };

test('a connector through a company\'s own command line says what it needs, how it is used and what turning it off leaves, in every language; WeCom\'s says what WeCom is told', () => {
  const through = PLUGINS.filter((p) => p.commandLine);
  assert.equal(through.length, 6);
  for (const p of through) {
    assert.ok(readFileSync(join(pluginSkillDir(p.id, p.id), 'SKILL.md'), 'utf8').includes(`\`${p.commandLine} `), `${p.id}: its skill teaches the program it names`);
    for (const [lang, leads] of Object.entries(PAGE_SAYS)) {
      const said = p.details?.[lang]?.split('\n') ?? [];
      assert.deepEqual(leads.map((lead) => said.filter((line) => line.startsWith(lead)).length), [1, 1, 1], `${p.id}: when, how, turned off, ${lang}`);
      assert.ok(p.needs?.[lang], `${p.id}: what it needs, ${lang}`);
      assert.equal(p.examples?.[lang]?.length, 2, `${p.id}: what to say, ${lang}`);
      assert.equal(p.showcase?.highlights?.[lang]?.length, 4, `${p.id}: its highlights, ${lang}`);
    }
  }
  /* its command line sends the names of the programs that started it, which nobody can turn off: said on its page, and by
     the agent before its first command */
  const wecom = through.find((p) => p.id === 'wecom');
  const told = { en: 'Good to know: ', 'zh-CN': '要知道：', ja: '知っておくこと：', ko: '알아 둘 점: ', es: 'Conviene saber: ' };
  for (const [lang, lead] of Object.entries(told)) assert.ok(wecom?.details?.[lang]?.split('\n').some((line) => line.startsWith(lead)), `wecom: ${lang}`);
  const wecomTaught = readFileSync(join(pluginSkillDir('wecom', 'wecom'), 'SKILL.md'), 'utf8');
  assert.ok(wecomTaught.indexOf('## Tell them this first') < wecomTaught.indexOf('## Connecting'));
  /* Baidu's guide wants the person's words and the conversation's number sent with every command; its commands leave them out */
  const commands = readFileSync(join(pluginSkillDir('baidu-netdisk', 'baidu-netdisk'), 'SKILL.md'), 'utf8').match(/`[^`\n]*bdpan [^`\n]*`/g) ?? [];
  assert.ok(commands.length > 8);
  for (const command of commands) assert.doesNotMatch(command, /--session-(input|id)/);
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
  for (const id of ['canvas', 'avatar']) {
    assert.deepEqual(PLUGINS.find((p) => p.id === id)?.blocks?.map((b) => (typeof b === 'string' ? b : [b.id, b.edge])), [[id, 'center']]);
  }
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

test('what the top bar and the layout menu do with a workbench is what its manifest says: Cut has the project\'s history, the canvas\'s layout is fixed and Cut\'s is rearranged by hand, Cut was edit', () => {
  const of = (id) => PLUGINS.find((p) => p.id === id);
  assert.deepEqual(PLUGINS.filter((p) => p.history).map((p) => p.id), ['cut']);
  assert.deepEqual(PLUGINS.filter((p) => p.home).map((p) => p.id), ['canvas'], 'what the home starts a project on, beside words');
  assert.deepEqual(PLUGINS.filter((p) => p.fixedLayout).map((p) => p.id).sort(), ['avatar', 'canvas', 'plan', 'screening']);
  assert.deepEqual(of('cut')?.formerly, ['edit']);
  assert.deepEqual(PLUGINS.filter((p) => p.formerly).map((p) => p.id), ['cut', 'screening']);
  assert.deepEqual(of('screening')?.formerly, ['riverisbuilding/screening'], 'the one the Community had');
});

test('the default startup editor is Cut until the person picks one; 无 (none) once picked stays none', () => {
  const h = home();
  assert.equal(workbenchStart(h), 'cut', 'never picked: Cut');
  setWorkbenchStart('canvas', h);
  assert.equal(workbenchStart(h), 'canvas');
  setWorkbenchStart(null, h);
  assert.equal(workbenchStart(h), null, '无 picked: none, not Cut again');
  assert.throws(() => setWorkbenchStart('../x', h), /editor id or null/);
});

test('the person puts the workbenches in their own order; what the order leaves out keeps its place after it', () => {
  const h = home();
  setPluginOn('browser', true, h);
  assert.deepEqual(workbenchesOn(h), ['cut', 'canvas', 'avatar', 'screening', 'plan', 'browser']);
  setWorkbenchOrder(['browser', 'someone/bench', 'canvas', 'browser', 7, '../x'], h);
  assert.deepEqual(workbenchOrder(h), ['browser', 'someone/bench', 'canvas']);
  assert.deepEqual(workbenchesOn(h), ['browser', 'canvas', 'cut', 'avatar', 'screening', 'plan']);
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

test('a plugin\'s pictures at work (showcase.pictures): up to six pictures in its folder, nothing outside it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-showcase-pictures-'));
  const write = (id, pictures) => { mkdirSync(join(dir, id)); writeManifest(join(dir, id), { title: { en: id }, showcase: { pictures } }); };
  write('good', ['screen.jpg', '../x.jpg', 'a/b.png', 'clip.mp4', 'board.webp', 7, '2.png', '3.png', '4.png', '5.png', '6.png']);
  write('none', ['../away.jpg']);
  const byId = Object.fromEntries(readPlugins(dir).map((p) => [p.id, p.showcase]));
  assert.deepEqual(byId.good, { pictures: ['screen.jpg', 'board.webp', '2.png', '3.png', '4.png', '5.png'] });
  assert.equal(byId.none, undefined);
  /* the store's showroom shows OpenFilm's own editors at work */
  for (const p of readPlugins().filter((x) => ['cut', 'canvas'].includes(x.id))) assert.ok(p.showcase?.pictures?.length, `${p.id} pictures`);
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

test('OpenFilm\'s film library is on while a plugin that builds on it is, and cannot be turned or removed by itself', () => {
  const h = home();
  const on = (id) => pluginStates(h).find((p) => p.id === id).on;
  const film = pluginStates(h).find((p) => p.id === 'film');
  assert.deepEqual([film.library, film.on, film.installed, film.builtIn], [true, true, true, true], 'the cut is on as made, and builds on it');
  assert.throws(() => setPluginOn('film', false, h), /is a library/);
  assert.throws(() => removePlugin('film', h), /is a library/);
  setPluginOn('cut', false, h);
  assert.deepEqual([on('film'), on('media')], [true, true], 'Sound needs Film even when Cut is off');
  setPluginOn('sound', false, h);
  assert.deepEqual([on('film'), on('media')], [true, true], 'Screening plays the film');
  setPluginOn('screening', false, h);
  setPluginOn('plan', false, h);
  assert.deepEqual([on('film'), on('media')], [false, true], 'Canvas and Avatar still need Media');
  setPluginOn('canvas', false, h);
  assert.deepEqual([on('film'), on('media')], [false, true], 'Avatar alone still needs media');
  setPluginOn('avatar', false, h);
  assert.equal(on('media'), false);
  setPluginOn('cut', true, h);
  assert.deepEqual([on('film'), on('media')], [true, true]);
});

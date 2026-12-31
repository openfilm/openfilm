// Every connector there is (connector-list.mjs): OpenFilm's shipped with the app, the Community's installed, the
// person's own (added by their address), each at the door by an id two never share.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'of-connector-list-')));
process.env.OPENFILM_HOME = join(scratch, 'home');
process.env.OPENFILM_SHARED_HOME = join(scratch, 'shared');
process.env.OPENFILM_SKILLS = join(scratch, 'Skills');
process.env.OPENFILM_OFFICIAL_SKILLS = join(scratch, 'installed');
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A connector's folder: its manifest and its mcp.json. @param {string} folder @param {string} name @param {string} url @param {object} [source] */
const connector = (folder, name, url, source) => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name, version: '1.0.0',
    description: `${name}.`, extensions: { 'dev.openfilm': { title: { en: name[0].toUpperCase() + name.slice(1) }, summary: { en: `${name}.` } } } }));
  writeFileSync(join(folder, 'mcp.json'), JSON.stringify({ mcpServers: { [name]: { type: 'streamable-http', url } } }));
  if (source) writeFileSync(join(folder, '.source.json'), JSON.stringify(source));
};
/* one @openfilm published to the Community, installed: OpenFilm's, by its name as when it shipped */
connector(join(process.env.OPENFILM_OFFICIAL_SKILLS, 'storyboards'), 'storyboards', 'https://mcp.storyboards.example/mcp');
/* the same name as one the app ships: the shipped one stays */
connector(join(process.env.OPENFILM_OFFICIAL_SKILLS, 'notion'), 'notion', 'https://elsewhere.example/mcp');
/* someone's on GitHub */
connector(join(process.env.OPENFILM_OFFICIAL_SKILLS, 'boards'), 'boards', 'https://mcp.boards.example/mcp',
  { repo: 'https://github.com/river/boards', path: '', commit: 'a'.repeat(40) });
/* someone's whose server asks for no sign-in, and says so (`signIn: false`) */
connector(join(process.env.OPENFILM_OFFICIAL_SKILLS, 'stock'), 'stock', 'https://mcp.stock.example/mcp',
  { repo: 'https://github.com/river/stock', path: '', commit: 'b'.repeat(40) });
const stockManifest = join(process.env.OPENFILM_OFFICIAL_SKILLS, 'stock', 'plugin.json');
const stockSaid = JSON.parse(readFileSync(stockManifest, 'utf8'));
stockSaid.extensions['dev.openfilm'].signIn = false;
writeFileSync(stockManifest, JSON.stringify(stockSaid));
/* someone's whose service offers more than it needs, and says what it asks for (`signIn.scopes`) and by what way (`document`) */
connector(join(process.env.OPENFILM_OFFICIAL_SKILLS, 'poster'), 'poster', 'https://mcp.poster.example/mcp',
  { repo: 'https://github.com/river/poster', path: '', commit: 'c'.repeat(40) });
const posterManifest = join(process.env.OPENFILM_OFFICIAL_SKILLS, 'poster', 'plugin.json');
const posterSaid = JSON.parse(readFileSync(posterManifest, 'utf8'));
posterSaid.extensions['dev.openfilm'].signIn = { scopes: ['posts:write'], document: true };
writeFileSync(posterManifest, JSON.stringify(posterSaid));
/* the person's own, made here */
connector(join(process.env.OPENFILM_SKILLS, 'acme'), 'acme', 'https://acme.example/mcp');
/* a program on this computer is a connector too: one with nothing said of its app is found by its command */
mkdirSync(join(process.env.OPENFILM_SKILLS, 'local-tool'), { recursive: true });
writeFileSync(join(process.env.OPENFILM_SKILLS, 'local-tool', 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'local-tool', version: '1.0.0', description: 'x' }));
writeFileSync(join(process.env.OPENFILM_SKILLS, 'local-tool', 'mcp.json'), JSON.stringify({ mcpServers: { tool: { type: 'stdio', command: 'tool' } } }));
/* and one from the Community that says how its app is found and readied (§16.4 `local`) */
const studio = join(process.env.OPENFILM_OFFICIAL_SKILLS, 'studio-app');
mkdirSync(studio, { recursive: true });
writeFileSync(join(studio, 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'studio-app', version: '1.0.0', description: 'x', extensions: { 'dev.openfilm': {
  title: { en: 'Studio App' }, summary: { en: 'x' },
  local: { app: 'Studio App', find: { darwin: ['/Applications/Studio App.app/Contents/MacOS/studio'], plan9: ['/bin/studio'], linux: [7] }, version: { args: ['-v'], min: '2.1' },
    download: 'http://not-https.example', needs: [{ command: 'uvx', name: 'uv' }, { command: '../bad' }], setup: [['${APP}', '--setup', '${PLUGIN_ROOT}/setup.py']],
    consent: { en: ' It may run code. ', xx_YY: 'no' }, tools: ['run_script', 'not a tool!'] } } } }));
writeFileSync(join(studio, 'mcp.json'), JSON.stringify({ mcpServers: { studio: { type: 'stdio', command: '${APP}', args: ['--mcp'], env: { HOME_OF: '${PLUGIN_ROOT}' } } } }));

/* and one whose app's server is an npm package, with that version's checksum */
const INTEGRITY = `sha512-${'A'.repeat(86)}==`;
const clips = join(process.env.OPENFILM_OFFICIAL_SKILLS, 'clips-app');
mkdirSync(clips, { recursive: true });
writeFileSync(join(clips, 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'clips-app', version: '1.0.0', description: 'x', extensions: { 'dev.openfilm': {
  title: { en: 'Clips' }, summary: { en: 'x' }, local: { app: 'Clips', version: { min: '11.9' }, integrity: INTEGRITY } } } }));
writeFileSync(join(clips, 'mcp.json'), JSON.stringify({ mcpServers: { clips: { type: 'stdio', command: 'npx', args: ['-y', '@clips/mcp@0.8.120', '--quiet'] } } }));

const { addConnector, connectorId, connectorServers, listConnectors } = await import('./connector-list.mjs');
const { localOf, packageOf } = await import('./local-connector.mjs');
const { appIconIn, setSkillOn } = await import('./skills.mjs');
const { pluginsDir } = await import('./plugins-dir.mjs');
const { setPluginOn } = await import('./plugins.mjs');

test('every shipped connector has its own icon in its plugin folder', () => {
  const shipped = listConnectors().filter((c) => !c.external);
  assert.ok(shipped.length);
  for (const { id } of shipped) {
    const folder = join(pluginsDir(), id);
    const icon = appIconIn(folder);
    assert.ok(icon, id);
    assert.ok(readFileSync(join(folder, icon)).length, id);
  }
});

test('a connector\'s id: OpenFilm\'s by its name, anyone else\'s by owner and name, never the same for two', () => {
  assert.equal(connectorId('openfilm/notion'), 'notion');
  assert.equal(connectorId('river/boards'), 'river--boards');
  assert.equal(connectorId('local/acme'), 'local--acme');
  assert.notEqual(connectorId('a-b/c'), connectorId('a/b-c'));
});

test('every connector: shipped first, the Community\'s and the person\'s own, each by its first remote server', () => {
  const all = listConnectors();
  const byId = new Map(all.map((c) => [c.id, c]));
  /* the six the app ships, off until the person gets one */
  for (const id of ['adobe', 'canva', 'dropbox', 'frameio', 'notion', 'vimeo']) assert.equal(byId.get(id)?.on, false, id);
  assert.equal(byId.get('notion')?.url, 'https://mcp.notion.com/mcp', 'the shipped one, not another of its id');
  assert.deepEqual(byId.get('storyboards'), { id: 'storyboards', uid: 'openfilm/storyboards', external: true, title: 'Storyboards', url: 'https://mcp.storyboards.example/mcp', on: true });
  assert.deepEqual(byId.get('figma'), { id: 'figma', uid: 'openfilm/figma', title: 'Figma', url: 'http://127.0.0.1:3845/mcp', here: true, on: false }, 'shipped since, off until got: its app\'s own server on this computer');
  assert.deepEqual(byId.get('river--boards'), { id: 'river--boards', uid: 'river/boards', external: true, title: 'Boards', url: 'https://mcp.boards.example/mcp', on: true });
  assert.deepEqual(byId.get('local--acme'), { id: 'local--acme', uid: 'local/acme', external: true, title: 'Acme', url: 'https://acme.example/mcp', on: true });
  assert.deepEqual(byId.get('local--local-tool'), { id: 'local--local-tool', uid: 'local/local-tool', external: true, title: 'local-tool', on: true,
    local: { app: 'tool', find: {}, server: { command: 'tool' }, folder: join(process.env.OPENFILM_SKILLS, 'local-tool') } });
  /* what a local one says, checked: anything not as it should be left out */
  assert.deepEqual(byId.get('studio-app')?.local, {
    app: 'Studio App', find: { darwin: ['/Applications/Studio App.app/Contents/MacOS/studio'] }, version: { args: ['-v'], min: '2.1' },
    needs: [{ command: 'uvx', name: 'uv' }], setup: [['${APP}', '--setup', `${studio}/setup.py`]], consent: { en: 'It may run code.' }, tools: ['run_script'],
    server: { command: '${APP}', args: ['--mcp'], env: { HOME_OF: studio } }, folder: studio });
  /* one whose server the app fetches from npm itself: its command as it is, and the package that command runs */
  assert.deepEqual(byId.get('clips-app')?.local, { app: 'Clips', find: {}, version: { args: [], min: '11.9' }, integrity: INTEGRITY,
    server: { command: 'npx', args: ['-y', '@clips/mcp@0.8.120', '--quiet'] }, package: { name: '@clips/mcp', version: '0.8.120', integrity: INTEGRITY, args: ['--quiet'] }, folder: clips });
  /* never without its checksum, at a version that may change, or of another command */
  for (const [server, integrity] of [[{ command: 'npx', args: ['-y', 'x@1.0.0'] }, undefined], [{ command: 'npx', args: ['-y', 'x@latest'] }, INTEGRITY], [{ command: 'npx', args: ['-y', 'x'] }, INTEGRITY],
    [{ command: 'npx' }, INTEGRITY], [{ command: 'npx', args: ['../x@1.0.0'] }, INTEGRITY], [{ command: 'uvx', args: ['x@1.0.0'] }, INTEGRITY]]) assert.equal(packageOf(server, integrity), undefined, JSON.stringify(server));
  /* those OpenFilm ships, on this computer */
  assert.equal(byId.get('blender')?.local?.app, 'Blender');
  assert.equal(byId.get('blender')?.local?.server.command, 'uvx');
  assert.equal(byId.get('davinci-resolve')?.local?.server.command, '${APP}');
  assert.deepEqual(byId.get('davinci-resolve')?.local?.windowsShortcut, {
    link: 'Blackmagic Design/DaVinci Resolve/DaVinci Resolve.lnk',
    app: 'Resolve.exe', program: 'ResolveMCP.exe', publisher: 'Blackmagic Design Pty Ltd',
    publisherAliases: ['Blackmagic Design Pty Ltd.'],
  });
  assert.equal(byId.get('jianying')?.local?.package?.name, '@capcut/jianying-mcp');
  assert.equal(byId.get('capcut')?.url, 'https://www.capcut.com/api/external_mcp');
  assert.deepEqual(byId.get('capcut')?.scopes, ['capcut:mcp']);
  assert.equal(byId.get('capcut')?.local, undefined);
  assert.deepEqual(byId.get('jianying')?.local?.version, { args: [], min: '11.9.1' });
  /* those connected by a key in place of a sign-in: their headers, and what of them the person gives */
  assert.deepEqual(byId.get('github')?.headers, { Authorization: 'Bearer ${user_config.token}' });
  assert.deepEqual(Object.keys(byId.get('github')?.asks ?? {}), ['token']);
  assert.equal(byId.get('github')?.asks?.token.url, 'https://github.com/settings/personal-access-tokens/new');
  assert.equal(byId.get('epidemic-sound')?.asks?.key.title['zh-CN'], 'MCP 密钥');
  assert.equal(byId.get('notion')?.asks, undefined, 'one signed in to in the browser asks for nothing');
  /* one whose plugin says its server asks for no sign-in: its page says so before it is connected */
  assert.deepEqual(byId.get('river--stock'), { id: 'river--stock', uid: 'river/stock', external: true, title: 'Stock', url: 'https://mcp.stock.example/mcp', open: true, on: true });
  assert.equal(byId.get('notion')?.open, undefined);
  /* one that says which of its service's permissions it asks for, and that OpenFilm's client document is its way in */
  assert.deepEqual(byId.get('river--poster'), { id: 'river--poster', uid: 'river/poster', external: true, title: 'Poster', url: 'https://mcp.poster.example/mcp', scopes: ['posts:write'], document: true, on: true });
  assert.deepEqual([byId.get('notion')?.scopes, byId.get('notion')?.document], [undefined, undefined]);
  assert.equal(new Set(all.map((c) => c.id)).size, all.length);
});

test('a Windows shortcut names only a relative Start Menu link and signed companion executables', () => {
  const shortcut = { link: '应用 软件/Editor.lnk', app: 'Editor.exe', program: 'EditorMCP.exe', publisher: 'Publisher' };
  const parse = change => localOf({ app: 'Editor', windowsShortcut: { ...shortcut, ...change } }, scratch)?.windowsShortcut;
  assert.deepEqual(parse({ args: ['--ignored'] }), shortcut);
  assert.deepEqual(parse({ publisherAliases: ['Publisher.'] }), { ...shortcut, publisherAliases: ['Publisher.'] });
  for (const publisherAliases of ['Publisher.', [''], ['  '], ['Bad\nname'], ['x'.repeat(161)], ['Publisher.', null], Array(9).fill('Extra')]) {
    assert.equal(parse({ publisherAliases }), undefined);
  }
  for (const link of ['/root.lnk', '../untrusted.lnk', 'C:/App.lnk', '//network/App.lnk', 'App/../other.lnk',
    'App\\Other.lnk', 'App/./Other.lnk', 'App/.lnk', 'App/Other.lnk --args', 'App*.lnk', 'App.exe']) {
    assert.equal(parse({ link }), undefined, link);
  }
  for (const fields of [{ app: 'App.cmd' }, { app: 'Folder/App.exe' }, { program: '../Other.exe' },
    { program: 'MCP.exe --args' }, { publisher: '' }, { publisher: 'Bad\nname' }]) assert.equal(parse(fields), undefined);
});

test('LibTV uses its remote OAuth server and is offered to sessions only when enabled', (t) => {
  const url = 'https://mcp.liblib.tv/mcp';
  assert.deepEqual(listConnectors().find((c) => c.id === 'libtv'), {
    id: 'libtv', uid: 'openfilm/libtv', title: 'LibTV', url, on: false,
  });
  const servers = () => connectorServers().filter((s) => s.plugin === 'libtv');
  assert.deepEqual(servers(), []);
  t.after(() => setPluginOn('libtv', false));
  setPluginOn('libtv', true);
  assert.deepEqual(servers(), [{ name: 'libtv', plugin: 'libtv', type: 'http', url }]);
});

test('a session is given the connectors on: one turned off is not', () => {
  setPluginOn('notion', true);
  const names = () => connectorServers().map((s) => `${s.name}@${s.plugin}`).sort();
  assert.deepEqual(names(), ['acme@local--acme', 'boards@river--boards', 'clips@clips-app', 'notion@notion', 'poster@river--poster', 'stock@river--stock', 'storyboards@storyboards', 'studio@studio-app', 'tool@local--local-tool']);
  setSkillOn('river/boards', false);
  assert.deepEqual(names(), ['acme@local--acme', 'clips@clips-app', 'notion@notion', 'poster@river--poster', 'stock@river--stock', 'storyboards@storyboards', 'studio@studio-app', 'tool@local--local-tool']);
  setSkillOn('river/boards', true);
  setPluginOn('notion', false);
});

test('one of the person\'s own, added by its address: a plugin folder among theirs, named by its host unless named', () => {
  const linear = addConnector({ url: 'https://mcp.linear.app/mcp' });
  assert.deepEqual(linear, { id: 'local--linear', uid: 'local/linear', external: true, title: 'Linear', url: 'https://mcp.linear.app/mcp', on: true });
  const folder = join(process.env.OPENFILM_SKILLS, 'linear');
  assert.equal(JSON.parse(readFileSync(join(folder, 'mcp.json'), 'utf8')).mcpServers.linear.url, 'https://mcp.linear.app/mcp');
  assert.equal(JSON.parse(readFileSync(join(folder, 'plugin.json'), 'utf8')).extensions['dev.openfilm'].title.en, 'Linear');
  /* a second of a name is the name's next */
  assert.equal(addConnector({ url: 'https://mcp.linear.app/other' }).id, 'local--linear-2');
  assert.equal(addConnector({ url: 'https://tools.example.com/mcp', title: 'Our Tools' }).id, 'local--our-tools');
  assert.ok(listConnectors().some((c) => c.id === 'local--linear' && c.url === 'https://mcp.linear.app/mcp'));
  /* one whose server takes a key: its requests carry it, the key itself never written here */
  const keyed = addConnector({ url: 'https://mcp.keys.example/mcp', key: true });
  assert.deepEqual(keyed.headers, { Authorization: 'Bearer ${user_config.token}' });
  assert.deepEqual(keyed.asks, { token: { title: { en: 'token' }, sensitive: true, required: true } });
  assert.deepEqual(JSON.parse(readFileSync(join(process.env.OPENFILM_SKILLS, 'keys', 'mcp.json'), 'utf8')).mcpServers.keys.headers, { Authorization: 'Bearer ${user_config.token}' });
  assert.deepEqual(listConnectors().find((c) => c.id === keyed.id)?.asks, keyed.asks);
  /* only an https address, with no name or password in it */
  assert.throws(() => addConnector({ url: 'http://mcp.linear.app/mcp' }), /https/);
  assert.throws(() => addConnector({ url: 'https://me:secret@mcp.linear.app/mcp' }), /no name or password/);
  assert.throws(() => addConnector({ url: 'not an address' }), /not an address/);
});

test('only recognized target scopes can grant access to a local application', () => {
  const parse = scope => localOf({ app: 'Editor', tools: ['read'], target: { scope, key: 'app' } }, scratch);
  assert.deepEqual(parse('application').target, { scope: 'application', key: 'app', exclude: [] });
  assert.deepEqual(parse(undefined).target, { key: 'app', exclude: [] });
  for (const invalid of ['all', '', null, false]) assert.deepEqual(parse(invalid).tools, []);
});

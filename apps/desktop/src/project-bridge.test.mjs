import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { macInset, overlayButtons, windowsInset } from './titlebar.mjs';
import { DESKTOP_TITLEBAR_HEIGHT, workspaceChatWidth } from '../../../packages/openfilm/studio/ui/src/lib/workspaces.ts';
import { parseLink } from '../../../packages/openfilm/studio/ui/src/lib/links.ts';
import { buildTold } from '../../../packages/openfilm/studio/ui/src/lib/fresh-page.ts';
import { fileAroundPart, linkIntoPart, referenceId, referenceIntoPart, referenceOutOfPart } from '../../../packages/openfilm/studio/ui/src/lib/references.ts';

const bridgeSource = readFileSync(new URL('../shell/bridge.ts', import.meta.url), 'utf8');
const initialTheme = readFileSync(new URL('../shell/index.html', import.meta.url), 'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
const apiSource = readFileSync(new URL('../../../packages/openfilm/studio/ui/src/api.ts', import.meta.url), 'utf8');

// Run the real bridge and API together; only their native, DOM and network boundaries are replaced.
function loadSource(context, source) {
  const js = ts.transpileModule(source.replace(/^import .*;\n/gm, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  vm.runInContext(js.replace(/^export /gm, '').replace(/^\{\s*\};?$/gm, ''), context);
}
function harness(pathname = '/projects/a', { saved = null, dark = false } = {}) {
  const requests = [], sockets = [], timers = [], themes = [];
  let themeObserver;
  const parts = { now: null, told: [], asked: [] };
  const events = new Map();
  const element = () => ({ style: {}, dataset: {}, toggleAttribute() {} });
  const column = element();
  const location = { pathname, protocol: 'http:', host: 'localhost:4787' };
  const native = {
    platform: 'linux',
    hello: async () => ({ chatOpen: true, chatWidth: 420, chatMin: 340, studioMin: 640, fullScreen: false }),
    agents: {}, localAgents: {}, chat: {}, skills: {},
    social: { bilibili: async request => ({ status: 'opened', request }) },
    onPausePreview() {}, previewResumed() {},
    conversations: { onSelect() {}, onEdit() {} },
    setTheme(mode) { themes.push(mode); }, setLanguage() {}, onFullScreen() {}, onToggleChat() {}, zoomFactor: () => 1, zoomed() {},
  };
  const context = vm.createContext({
    window: { openfilmNative: native, addEventListener: (name, listener) => events.set(name, listener) },
    location,
    localStorage: { getItem: (key) => key === 'openfilm.theme' ? saved : null },
    matchMedia: (query) => ({ matches: query === '(prefers-color-scheme: dark)' && dark }),
    history: Object.fromEntries(['pushState', 'replaceState'].map((method) => [method, (_state, _title, url) => { location.pathname = url; }])),
    document: { documentElement: element(), getElementById: () => column, createElement: element, head: { append() {} } },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe(_, options) { if (options.attributeFilter?.includes('data-theme-mode')) themeObserver = this.callback; }
    },
    WebSocket: class {
      constructor(url) { this.url = url; sockets.push(this); }
      close() { this.closed = true; }
      emit(event) { this.onmessage({ data: JSON.stringify(event) }); }
    },
    setTimeout: (fn) => { timers.push(fn); return timers.length; },
    clearTimeout: (id) => { timers[id - 1] = null; },
    innerWidth: 1280,
    macInset, overlayButtons, windowsInset,
    DESKTOP_TITLEBAR_HEIGHT,
    workspaceChatWidth,
    parseLink, fileAroundPart, linkIntoPart, referenceId, referenceIntoPart, referenceOutOfPart,
    /* Studio's record of a project's parts (lib/part-tabs), which the bridge reads and tells: none until a test lists some */
    partTabs: { get: () => parts.now, subscribe: (listener) => { parts.told.push(listener); return () => {}; } }, setRunningTurns() {}, showPart: (id) => { parts.asked.push(id); }, setPartAim() {}, answerPartTabs: () => () => {},
    /* what a window that loads itself anew is told of it (lib/fresh-page): the real one, nothing asks it here */
    buildTold,
    /* the projects page's word that a project was renamed (lib/projects-page): no other list here to tell */
    notifyProjectRenamed() {},
    addEventListener: (name, listener) => events.set(name, listener),
    flushSync: (fn) => fn(),
    fetch: (url, init) => new Promise((resolve) => {
      requests.push({ url, init, respond: (body, status = 200) => resolve({ ok: status < 400, status, json: async () => body }) });
    }),
  });
  vm.runInContext(initialTheme, context);
  loadSource(context, bridgeSource);
  context.studioHost = context.window.openfilmHost;
  loadSource(context, apiSource);
  const api = vm.runInContext('api', context);
  const projectEvents = vm.runInContext('projectEvents', context);
  const bridge = context.window.openfilmDesktop;
  const changed = [];
  bridge.onProject((project) => changed.push({ ...project }));
  return {
    api, bridge, native, requests, changed, sockets, column, host: context.window.openfilmHost, panel: context.window.openfilmHost.panel, notifications: context.window.openfilmHost.notifications,
    themes, initialColor: context.document.documentElement.dataset.theme, showTheme: (themeMode, theme) => {
      Object.assign(context.document.documentElement.dataset, { themeMode, theme });
      themeObserver();
    },
    subscribe: (id = 'a', listener = () => {}) => projectEvents(id, listener),
    reconnect: () => { sockets.at(-1).onclose(); timers.at(-1)(); sockets.at(-1).onopen(); },
    navigate: (path) => context.history.pushState(null, '', path),
    /* the parts shown as they went to `showPart`, and Studio saying which are there and which is in front */
    partsAsked: parts.asked, listParts: (next) => { parts.now = next; for (const listener of parts.told) listener(); },
  };
}
const project = (name = 'Untitled', id = 'a') => ({ id, name, path: `/projects/${name}`, openedAt: 1, missing: false });
const shown = (p) => ({ id: p.id, name: p.name, path: p.path });
const tick = () => new Promise((resolve) => setImmediate(resolve));
async function opened(h) {
  h.requests[0].respond({ projects: [project()] });
  await h.bridge.hello();
}

test('the built-in creator browser receives the same account-scoped request through the Studio bridge', async () => {
  const h = harness();
  const request = { op: 'login', owner: 'local', accountId: 'bilibili' };
  assert.deepEqual(await h.host.social.bilibili(request), { status: 'opened', request });
});

test('a sidebar click while local drafts load opens the requested draft once and only in its project', async () => {
  const h = harness();
  await opened(h);
  const selected = [];
  const select = (id, message) => selected.push([id, message]);
  await h.host.conversations.open('a', 'unsent');
  h.bridge.onSelectConversation('other', select)();
  assert.deepEqual(selected, []);
  h.bridge.onSelectConversation('a', select)();
  h.bridge.onSelectConversation('a', select)();
  assert.deepEqual(selected, [['unsent', undefined]]);
});

test('the conversation is docked at the window edge below the project titlebar', async () => {
  const h = harness();
  await opened(h);
  assert.equal(h.column.style.top, `${DESKTOP_TITLEBAR_HEIGHT}px`);
  assert.equal(h.column.style.left, '0px');
  h.panel.setWidth(800);
  assert.equal(h.column.style.width, '640px', 'Studio keeps its minimum in the full 1280px window');
  h.panel.setPlacement({ side: 'right', libraryDock: 'left' });
  assert.equal(h.column.style.left, 'auto');
  assert.equal(h.column.style.right, '0px');
});

test('the chat places its own column from its menu, and Studio and the chat are both told', async () => {
  const h = harness();
  await opened(h);
  const told = [], seen = [];
  h.panel.onChange((state) => told.push([state.side, state.libraryDock]));
  h.bridge.onPlacement((placement) => seen.push(placement));
  h.panel.setPlacement({ side: 'left', libraryDock: 'chat' });
  h.bridge.setPlacement({ side: 'right', libraryDock: 'top' });
  assert.equal(h.column.style.right, '0px');
  assert.equal(`${h.panel.side}/${h.panel.libraryDock}`, 'right/top');
  assert.equal(told.at(-1).join('/'), 'right/top', 'Studio keeps it for every editor');
  assert.equal(JSON.stringify(seen.at(-1)), JSON.stringify({ side: 'right', libraryDock: 'top' }));
  assert.equal(JSON.stringify(h.bridge.placement()), JSON.stringify({ side: 'right', libraryDock: 'top' }));
  h.panel.setAssetsTop(300);
  assert.equal(h.column.style.top, `${DESKTOP_TITLEBAR_HEIGHT}px`, 'closed, the assets take nothing');
  h.bridge.setAssetsOpen(true);
  assert.equal(h.bridge.assetsOverlay(), false, 'above the chat, the assets leave the conversation showing');
  assert.equal(h.column.style.top, `${DESKTOP_TITLEBAR_HEIGHT + 300}px`, 'the column split: the chat below the assets');
  h.native.saveLayout = () => {};
  h.panel.setOpen(false);
  assert.equal(h.bridge.assetsOpen(), false, 'in the column, they close with it');
  h.panel.setOpen(true);
  h.bridge.setPlacement({ side: 'right', libraryDock: 'chat' });
  h.bridge.setAssetsOpen(true);
  assert.equal(h.bridge.assetsOverlay(), true, 'in the column, over the chat');
  assert.equal(h.column.style.top, `${DESKTOP_TITLEBAR_HEIGHT}px`);
});

test('reopening the sidebar after a download shows the same ready update as the bell', async () => {
  const { native, host } = harness('/');
  const listeners = new Set();
  let state = { status: 'downloading', availableVersion: '1.1.0' };
  native.updateState = async () => state;
  native.onUpdate = listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const bell = [], card = [];
  const stopBell = host.update.onChange(value => bell.push(value));
  const open = () => host.update.onChange(value => card.push(value));
  const close = open();
  await tick();
  assert.deepEqual(card, [null]);
  close();
  state = { ...state, status: 'ready' };
  for (const listener of listeners) listener(state);
  assert.equal(bell.at(-1).version, '1.1.0');
  assert.deepEqual(card, [null]);
  const closeAgain = open();
  await tick();
  assert.deepEqual(card.at(-1), bell.at(-1));
  closeAgain();
  stopBell();
  assert.equal(listeners.size, 0);
});

test('a pending update snapshot cannot undo a newer event or reach a closed sidebar', async () => {
  const { native, host } = harness('/');
  const pending = Promise.withResolvers();
  native.updateState = () => pending.promise;
  let publish;
  native.onUpdate = listener => { publish = listener; return () => {}; };
  const seen = [];
  const stop = host.update.onChange(value => seen.push(value?.status));
  stop();
  const close = host.update.onChange(value => seen.push(value?.status));
  publish({ status: 'ready', availableVersion: '1.1.0' });
  pending.resolve({ status: 'downloading' });
  await tick();
  assert.deepEqual(seen, ['ready']);
  close();
});

test('the notification bridge defaults missing preferences to off and keeps explicit choices', async () => {
  const h = harness();
  let prefs = {}, changed;
  h.native.prefs = {
    get: async () => prefs,
    set: async (next) => { prefs = { ...prefs, ...next }; },
    onChange: (listener) => { changed = listener; return () => {}; },
  };
  assert.equal(await h.notifications.get(), false);
  const seen = [];
  h.notifications.onChange((on) => seen.push(on));
  changed({}); changed({ notify: true }); changed({ notify: false });
  assert.deepEqual(seen, [false, true, false]);
  await h.notifications.set(true);
  assert.equal(await h.notifications.get(), true);
  await h.notifications.set(false);
  assert.equal(await h.notifications.get(), false);
});

test('a confirmed rename updates the existing chat immediately, ahead of its pending project lookup', async () => {
  const h = harness();
  const chat = h.bridge.chat;
  const renamed = project('My film');
  const rename = h.api.rename('a', renamed.name);
  assert.equal(h.requests[1].url, '/api/projects/a');
  assert.equal(h.requests[1].init.method, 'PATCH');
  h.requests[1].respond({ project: renamed });
  assert.equal((await rename).path, renamed.path);
  assert.deepEqual(h.changed, [shown(renamed)]);
  h.requests[0].respond({ projects: [project()] });
  assert.deepEqual({ ...(await h.bridge.hello()).project }, shown(renamed));
  assert.equal(h.bridge.chat, chat, 'the same chat bridge stays attached');
});

test('project reads cannot restore an old folder after a confirmed rename', async () => {
  const h = harness();
  await opened(h);
  const oldFilm = h.api.read('a');
  const rename = h.api.rename('a', 'My film');
  h.requests[2].respond({ project: project('My film') });
  await rename;
  h.requests[1].respond({ project: project(), text: '', rev: '' });
  await oldFilm;
  assert.deepEqual({ ...(await h.bridge.hello()).project }, shown(project('My film')));
  assert.deepEqual(h.changed.map((p) => p.name), ['Untitled', 'My film']);
});

test('the shared project stream updates chat for a rename in another page', async () => {
  const h = harness();
  await opened(h);
  const received = [];
  h.subscribe('a', (event) => received.push(event.type));
  h.subscribe('a');
  assert.equal(h.sockets.length, 1);
  const renamed = project('Renamed elsewhere');
  h.sockets[0].emit({ type: 'project', project: renamed });
  h.sockets[0].emit({ type: 'followed', file: null, rev: '' });
  assert.deepEqual({ ...(await h.bridge.hello()).project }, shown(renamed));
  assert.deepEqual(h.changed.map((p) => p.name), ['Untitled', 'Renamed elsewhere']);
  assert.deepEqual(received, ['project', 'followed']);
  assert.equal(h.requests.length, 1, 'current project metadata needs no extra HTTP lookup');
});

test('the project snapshot on reconnect repairs a rename missed while disconnected', async () => {
  const h = harness();
  await opened(h);
  const received = [];
  h.subscribe('a', (event) => received.push(event.type));
  h.reconnect();
  assert.equal(h.sockets.length, 2);
  h.sockets[1].emit({ type: 'project', project: project('Renamed while offline') });
  assert.deepEqual({ ...(await h.bridge.hello()).project }, shown(project('Renamed while offline')));
  assert.deepEqual(received, ['followed', 'files', 'history', 'project']);
});

test('an initial project snapshot prevents an older list response from restoring the old folder', async () => {
  const h = harness();
  h.subscribe();
  h.sockets[0].emit({ type: 'project', project: project('Current folder') });
  h.requests[0].respond({ projects: [project()] });
  assert.deepEqual({ ...(await h.bridge.hello()).project }, shown(project('Current folder')));
});

test('an earlier project-list response cannot replace the project reached by navigation', async () => {
  const h = harness();
  h.navigate('/projects/b');
  h.requests[1].respond({ projects: [project('Project B', 'b')] });
  await h.bridge.hello();
  h.requests[0].respond({ projects: [project()] });
  await tick();
  assert.deepEqual(h.changed, [shown(project('Project B', 'b'))]);
  assert.deepEqual({ ...(await h.bridge.hello()).project }, shown(project('Project B', 'b')));
});

test('a previous project rename does not cancel the newly opened project lookup', async () => {
  const h = harness();
  await opened(h);
  const rename = h.api.rename('a', 'Renamed A');
  h.subscribe('a');
  h.navigate('/projects/b');
  h.requests[1].respond({ project: project('Renamed A') });
  await rename;
  h.sockets[0].emit({ type: 'project', project: project('Renamed A again') });
  h.requests[2].respond({ projects: [project('Project B', 'b')] });
  assert.deepEqual({ ...(await h.bridge.hello()).project }, shown(project('Project B', 'b')));
});

test('leaving keeps the chat mounted and returning invalidates reads from the earlier visit', async () => {
  const h = harness();
  await opened(h);
  const chat = h.bridge.chat;
  h.navigate('/projects/a');
  h.navigate('/');
  assert.equal(h.column.hidden, true);
  assert.deepEqual({ ...(await h.bridge.hello()).project }, shown(project()));
  assert.equal(h.bridge.chat, chat);
  assert.deepEqual(h.changed, [shown(project())], 'no null/reset project notification on leaving');
  h.navigate('/projects/a');
  assert.equal(h.column.hidden, false);
  h.requests[1].respond({ projects: [project('Earlier visit')] });
  await tick();
  assert.deepEqual(h.changed.map((p) => p.name), ['Untitled']);
  h.requests[2].respond({ projects: [project('Current visit')] });
  assert.deepEqual({ ...(await h.bridge.hello()).project }, shown(project('Current visit')));
});

test('late events from an unsubscribed project stream cannot overwrite its next visit', async () => {
  const h = harness();
  await opened(h);
  const stop = h.subscribe();
  stop();
  assert.equal(h.sockets[0].closed, true);
  h.navigate('/');
  h.navigate('/projects/a');
  h.subscribe();
  h.sockets[1].emit({ type: 'project', project: project('Current visit') });
  h.sockets[0].emit({ type: 'project', project: project('Previous visit') });
  h.requests[1].respond({ projects: [project()] });
  assert.deepEqual({ ...(await h.bridge.hello()).project }, shown(project('Current visit')));
});

test('a refused rename leaves the chat path unchanged and preserves the reason for Studio', async () => {
  const h = harness();
  await opened(h);
  const rename = h.api.rename('a', 'My film');
  h.requests[1].respond({ error: 'Stop the agent first.', code: 'agent-running' }, 409);
  await assert.rejects(rename, (error) => error.status === 409 && error.body.code === 'agent-running');
  assert.deepEqual(h.changed, [shown(project())]);
});

test('a timeline of the project shown (a project in a folder of it): the chat stays the project\'s, and what is pointed at is named from there', async () => {
  const h = harness();
  await opened(h);
  h.native.takeLink = async () => null;
  h.native.onOpenLink = () => {};
  const commands = [];
  h.host.onCommand((command) => commands.push(JSON.parse(JSON.stringify(command)))); // the page's objects, as plain ones
  const refers = [], selections = [];
  h.bridge.onRefer((reference) => refers.push(reference));
  h.bridge.onSelection((selection) => selections.push(selection));

  h.navigate('/projects/t1');
  h.requests[1].respond({ projects: [project()] }); // a part is not listed
  await tick();
  assert.equal(h.requests[2].url, '/api/projects/t1');
  h.requests[2].respond({ project: { id: 't1', name: 'Vertical', path: '/projects/Untitled/timelines/Vertical' } });
  await tick();
  assert.equal(h.bridge.shownPart(), 'timelines/Vertical/');
  assert.equal(h.changed.at(-1).id, 'a', 'the chat stays the project\'s');

  const clip = { id: 'film.html#c3', link: 'film.html#c3', owner: 'edit', kind: 'clip', label: 'Intro', facts: 'clip `c3`' };
  h.host.refer(clip);
  await tick();
  assert.equal(refers.at(-1).link, 'timelines/Vertical/film.html#c3');
  h.host.onSelection({ projectId: 't1', refs: [clip], moment: { ...clip, id: 'film.html#t=2', link: 'film.html#t=2' } });
  assert.equal(selections.at(-1).projectId, 'a', 'the chat\'s ⌘L takes it');
  assert.equal(selections.at(-1).refs[0].id, 'timelines/Vertical/film.html#c3');
  assert.equal(selections.at(-1).moment.link, 'timelines/Vertical/film.html#t=2');

  h.bridge.showInStudio(refers.at(-1));
  assert.deepEqual(commands.at(-1), { type: 'show-reference', reference: clip }, 'shown in Studio as Studio named it');
  h.bridge.openInStudio('film.html#t=3');
  assert.deepEqual(commands.at(-1), { type: 'open', link: 'film.html' }, 'the main film is not in the timeline shown: the edit first, which lists the project\'s timelines');
  h.bridge.openInStudio('timelines/Vertical/film.html#t=3');
  assert.deepEqual(commands.at(-1), { type: 'open', link: 'film.html#t=3' });
  h.bridge.draftRefsInStudio([refers.at(-1), clip]);
  assert.deepEqual(commands.at(-1).references.map((r) => [r.id, r.link]), [['film.html#c3', 'film.html#c3'], ['chat:film.html#c3', undefined]], 'numbered by their place');

  h.navigate('/projects/a');
  assert.equal(h.bridge.shownPart(), '', 'the project itself again');
});

test('what an unsent message points at is told to Studio once it listens: after a reload the chat is there first', async () => {
  const h = harness();
  await opened(h);
  h.native.takeLink = async () => null;
  h.native.onOpenLink = () => {};
  const box = { id: 'film.html#t=0&xywh=1,2,30,40', link: 'film.html#t=0&xywh=1,2,30,40', owner: '', kind: 'region', label: 'c1', facts: '' };
  const listen = () => { const commands = []; h.host.onCommand((command) => commands.push(JSON.parse(JSON.stringify(command)))); return commands; };
  h.bridge.draftRefsInStudio([box]);
  assert.deepEqual(listen().map((c) => [c.type, c.references.map((r) => r.id)]), [['draft-references', [box.id]]]);
  h.bridge.draftRefsInStudio([]);
  assert.deepEqual(listen(), [], 'a message that points at nothing any more: nothing to tell');
});

test('another timeline shown is told what the message points at anew: a mark on the one left is not one on it', async () => {
  const h = harness();
  await opened(h);
  h.native.takeLink = async () => null;
  h.native.onOpenLink = () => {};
  const commands = [];
  h.host.onCommand((command) => commands.push(JSON.parse(JSON.stringify(command))));
  const tabs = [{ id: 'a', label: 'Timeline 01', file: 'film.html' }, { id: 'b', label: 'Teaser', file: 'timelines/Teaser/film.html' }];
  const show = (shown) => h.listParts({ owner: 'a', shown, tabs });
  const box = { id: 'film.html#t=0&xywh=1,2,30,40', link: 'film.html#t=0&xywh=1,2,30,40', owner: '', kind: 'region', label: 'c1', facts: '' };
  show('a');
  h.bridge.draftRefsInStudio([box]);
  assert.deepEqual(commands.at(-1).references.map((r) => r.link), [box.link]);
  show('b');
  assert.deepEqual(commands.at(-1).references.map((r) => [r.id, r.link]), [[`chat:${box.id}`, undefined]]);
  show('a');
  assert.deepEqual(commands.at(-1).references.map((r) => r.link), [box.link], 'back on it, the mark is there again');
  const told = commands.length;
  show('a');
  assert.equal(commands.length, told, 'the same one still shown: nothing told');
});

test('a moment or a clip of another timeline pressed in the chat: that timeline comes to the front, then the place in it', async () => {
  const h = harness();
  await opened(h);
  h.native.takeLink = async () => null;
  h.native.onOpenLink = () => {};
  const commands = [];
  h.host.onCommand((command) => commands.push(JSON.parse(JSON.stringify(command))));
  const tabs = [{ id: 'a', label: 'Timeline 01', file: 'film.html' }, { id: 't5', label: '05', file: 'timelines/05 Same budget/film.html' }, { id: 't6', label: '06', file: 'timelines/06/film.html' }];
  const front = async (shown) => { h.listParts(shown && { owner: 'a', shown, tabs }); await tick(); };
  const pill = (link, more) => ({ id: link, link, owner: '', kind: 'time', label: 'film.html', facts: link, ...more });
  await front('a');

  h.bridge.showInStudio(pill('timelines/05 Same budget/film.html#t=0'));
  assert.deepEqual(h.partsAsked, ['t5']);
  assert.equal(commands.length, 0, 'nothing is told to the timeline it leaves');
  await front(null); // between two pages
  assert.equal(commands.length, 0);
  await front('t5');
  assert.deepEqual(commands, [{ type: 'show-reference', reference: pill('film.html#t=0', { facts: 'timelines/05 Same budget/film.html#t=0' }) }]);
  await front('t5');
  assert.equal(commands.length, 1, 'told once');

  /* the one shown already: at once; a link with its folder written as an address writes it; a link's own menu */
  h.bridge.openInStudio('timelines/05%20Same%20budget/film.html#s3');
  assert.deepEqual([commands.at(-1), h.partsAsked.length], [{ type: 'open', link: 'film.html#s3' }, 1]);
  h.bridge.openInStudio('film.html#t=2');
  await front('a');
  assert.deepEqual([commands.at(-1), h.partsAsked.at(-1)], [{ type: 'open', link: 'film.html#t=2' }, 'a'], 'and back to the project\'s own film');

  /* two pressed one after the other: the last one's place, and nothing in the one passed on the way */
  const told = commands.length;
  h.bridge.openInStudio('timelines/05 Same budget/film.html#t=1');
  h.bridge.openInStudio('timelines/06/film.html#t=6');
  await front('t5');
  assert.deepEqual([commands.length, h.partsAsked.slice(-2)], [told, ['t5', 't6']]);
  await front('t6');
  assert.deepEqual(commands.slice(told), [{ type: 'open', link: 'film.html#t=6' }]);

  /* another workbench shown, which lists no timelines: the edit first, then the same */
  await front(null);
  h.bridge.showInStudio(pill('timelines/05 Same budget/film.html#t=4'));
  assert.deepEqual(commands.at(-1), { type: 'open', link: 'film.html' });
  await front('t6');
  assert.equal(h.partsAsked.at(-1), 't5');
  await front('t5');
  assert.equal(commands.at(-1).reference.link, 'film.html#t=4');

  /* a timeline that is gone leaves things as they are */
  const asked = h.partsAsked.length;
  h.bridge.openInStudio('timelines/07/film.html#t=1');
  assert.equal(h.partsAsked.length, asked);
});

test('the project\'s media and boards pressed in the chat while a timeline is shown are shown there', async () => {
  const h = harness();
  await opened(h);
  h.native.takeLink = async () => null;
  h.native.onOpenLink = () => {};
  const commands = [];
  h.host.onCommand((command) => commands.push(JSON.parse(JSON.stringify(command))));
  const tabs = [{ id: 'a', label: 'Timeline 01', file: 'film.html' }, { id: 't5', label: '05', file: 'timelines/05/film.html' }];
  const last = () => commands.at(-1);
  h.listParts({ owner: 'a', shown: 't5', tabs });

  const media = { id: 'assets/a.mp4', link: 'assets/a.mp4', owner: '', kind: 'file', label: 'a.mp4', facts: 'assets/a.mp4' };
  h.bridge.showInStudio(media);
  assert.deepEqual(last(), { type: 'show-file', path: '../../assets/a.mp4' }, 'as the timeline\'s library lists it');
  h.bridge.openInStudio('assets/two%20words.mp4#t=3,6');
  assert.deepEqual(last(), { type: 'show-file', path: '../../assets/two words.mp4' });
  h.bridge.openInStudio('timelines/05/still.png');
  assert.deepEqual(last(), { type: 'open', link: 'still.png' }, 'its own');
  h.bridge.openInStudio('.openfilm/canvas.json#n7');
  assert.deepEqual(last(), { type: 'open', link: '.openfilm/canvas.json#n7' }, 'a board is the project\'s');

  /* one pointed at in the timeline (its library, its canvas) is the project's to the chat, and shown wherever it is pressed */
  const refers = [];
  h.bridge.onRefer((reference) => refers.push(reference));
  h.navigate('/projects/t5');
  h.requests[1].respond({ projects: [project()] });
  await tick();
  h.requests[2].respond({ project: { id: 't5', name: '05', path: '/projects/Untitled/timelines/05' } });
  await tick();
  h.host.refer({ ...media, id: '../../assets/a.mp4', link: '../../assets/a.mp4', owner: 'library', data: { kind: 'file', path: '../../assets/a.mp4', fileKind: 'video' } });
  await tick();
  assert.equal(refers.at(-1).link, 'assets/a.mp4');
  h.host.refer({ id: '.openfilm/canvas.json#n7', link: '.openfilm/canvas.json#n7', owner: 'canvas', kind: 'node', label: 'n7', facts: 'node n7' });
  await tick();
  assert.equal(refers.at(-1).link, '.openfilm/canvas.json#n7');
  h.bridge.showInStudio(refers.at(0));
  assert.deepEqual(last(), { type: 'show-file', path: '../../assets/a.mp4' });
  h.listParts({ owner: 'a', shown: 'a', tabs });
  h.bridge.showInStudio(refers.at(0));
  assert.deepEqual([last().type, last().reference.link], ['show-reference', 'assets/a.mp4']);
});

test('a page opened on a timeline (reloaded there, the app reopened on it): the chat is the project\'s around it', async () => {
  const vertical = { id: 't1', name: 'Vertical', path: '/projects/Untitled/timelines/Vertical', openedAt: 1, missing: false };
  /* the list first */
  let h = harness('/projects/t1');
  h.requests[0].respond({ projects: [project(), project('Other', 'b')] }); // a part is not listed
  await tick();
  assert.equal(h.requests[1].url, '/api/projects/t1');
  h.requests[1].respond({ project: vertical });
  await tick();
  assert.deepEqual({ ...(await h.bridge.hello()).project }, shown(project()), 'the chat is the project\'s');
  assert.equal(h.bridge.shownPart(), 'timelines/Vertical/');
  /* Studio's events first: they give the part as the page's project, then the list puts the project around it */
  h = harness('/projects/t1');
  h.subscribe('t1');
  h.sockets[0].emit({ type: 'project', project: vertical });
  assert.equal(h.changed.at(-1).id, 't1');
  h.requests[0].respond({ projects: [project()] });
  await tick();
  h.requests[1].respond({ project: vertical });
  await tick();
  assert.deepEqual({ ...(await h.bridge.hello()).project }, shown(project()));
  assert.equal(h.bridge.shownPart(), 'timelines/Vertical/');
  /* its events again (a reconnect): it stays the project's */
  h.sockets[0].emit({ type: 'project', project: vertical });
  assert.equal(h.changed.at(-1).id, 'a');
  /* Even if the rename was missed, the reconnected timeline belongs to the same chat. */
  h.reconnect();
  const parent = project('Renamed');
  h.sockets.at(-1).emit({ type: 'project', parent, project: { ...vertical, path: parent.path + '/timelines/Vertical' } });
  assert.deepEqual(h.changed.at(-1), shown(parent));
  assert.equal(h.bridge.shownPart(), 'timelines/Vertical/');
});

test('the first paint follows the system without locking Electron to its current color', () => {
  for (const [saved, dark, mode, color] of [
    [null, false, 'system', 'light'], [null, true, 'system', 'dark'],
    ['system', true, 'system', 'dark'], ['invalid', false, 'system', 'light'],
    ['light', true, 'light', 'light'], ['dark', false, 'dark', 'dark'],
  ]) {
    const h = harness('/', { saved, dark });
    assert.equal(h.initialColor, color);
    assert.deepEqual(h.themes, [mode]);
  }
});

test('switching to System reaches Electron even when the current colour stays dark', () => {
  const h = harness();
  h.showTheme('dark', 'dark');
  h.showTheme('system', 'dark');
  h.showTheme('system', 'light');
  h.showTheme('light', 'light');
  assert.deepEqual(h.themes.slice(-4), ['dark', 'system', 'system', 'light']);
});

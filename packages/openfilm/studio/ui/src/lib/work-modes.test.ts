import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { pluginHere } from './plugins.ts';
import { baseOf, drawnBy, isKept, isWithPage, startOf, workbenchHere, type Placed } from './work-modes.ts';

/* OpenFilm's own plugins, as Studio reads where the page has their workbenches (src/plugins.mjs placingOf); Chat's own
   (`chat`) is none of Studio's */
const PLUGINS = new URL('../../../../../../plugins/', import.meta.url);
const own: Placed[] = readdirSync(PLUGINS, { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => {
  try {
    const m = (JSON.parse(readFileSync(new URL(`${e.name}/plugin.json`, PLUGINS), 'utf8')) as { extensions?: Record<string, Record<string, unknown>> }).extensions?.['dev.openfilm'];
    if (!m || typeof m.workbench !== 'string' || m.soon === true || m.chat === true) return [];
    return [{ workbench: m.workbench, on: m.on === true, ...(m.start === true ? { start: true } : {}), ...(typeof m.view === 'string' ? { view: m.view } : {}), ...(m.kept === true ? { kept: true } : {}), ...(m.web === true ? { web: true } : {}) }];
  } catch { return []; }
});

test('Cut opens a project and the desktop app keeps Canvas and Avatar available', () => {
  assert.deepEqual(own.map((p) => p.workbench).sort(), ['avatar', 'browser', 'canvas', 'cut']);
  assert.deepEqual(own.filter((p) => p.start).map((p) => p.workbench), ['cut']);
  assert.deepEqual(own.filter((p) => p.view), [], 'none of those OpenFilm comes with is a view of another');
  assert.deepEqual(own.filter((p) => p.kept).map((p) => p.workbench).sort(), ['avatar', 'canvas']);
  for (const name of ['cut', 'canvas', 'avatar', 'browser']) assert.equal(drawnBy(name, own), name);
  assert.deepEqual(own.map((p) => p.workbench!).filter((name) => isKept(name, own)).sort(), ['avatar', 'canvas']);
  assert.deepEqual(own.map((p) => p.workbench!).filter((name) => isWithPage(name, own)), ['cut']);
  assert.equal(baseOf(own), 'cut', 'the cut\'s arrangement is laid out under the canvas and a surface');
  /* a plugin someone made can be a view of the cut (a grading room, say): drawn by the cut's element, put in the page with it */
  const graded: Placed[] = [...own, { workbench: 'grade', on: true, view: 'cut' }];
  assert.equal(drawnBy('grade', graded), 'cut');
  assert.equal(isWithPage('grade', graded), true);
  assert.equal(isKept('grade', graded), false);
  assert.equal(own.every((p) => workbenchHere(p, true)), true, 'the app offers every one');
});

test('browser Studio offers only Cut and Canvas, even when desktop editors are enabled', () => {
  const web = own.filter((p) => workbenchHere(p, false));
  assert.deepEqual(web.map((p) => p.workbench).sort(), ['canvas', 'cut']);
  assert.equal(startOf(web.map((p) => p.workbench!), web, 'avatar'), 'cut');
  const shared = { id: 'mine/notes', skill: 'mine/notes', workbench: 'mine/notes', web: true, on: true, skills: [] };
  assert.equal(workbenchHere(shared, true), true);
  assert.equal(workbenchHere(shared, false), false);
  assert.equal(pluginHere({ id: 'connector', connector: 'local', on: true, skills: [] }), true);
  assert.equal(pluginHere({ id: 'tools', extends: ['cut'], on: true, skills: [] }), true);
});

test('a project opens on the first workbench on that says start, else the first on, in the person\'s order', () => {
  assert.equal(startOf(['canvas', 'cut', 'browser'], own), 'cut');
  assert.equal(startOf(['browser', 'canvas'], own), 'browser');
  assert.equal(startOf([], own), null);
  /* one someone made says it too: the first that does, in the person's order */
  const mine: Placed[] = [...own, { workbench: 'local/notes', on: true, start: true }];
  assert.equal(startOf(['local/notes', 'cut'], mine), 'local/notes');
  /* a view is drawn by the element of the one it is a view of, which is kept or put in the page with it as that one is */
  const views: Placed[] = [{ workbench: 'board', on: true, kept: true }, { workbench: 'board-notes', on: true, view: 'board' }];
  assert.equal(drawnBy('board-notes', views), 'board');
  assert.equal(isKept('board-notes', views), true);
  assert.equal(baseOf(views), '', 'none put in the page with it: no arrangement under the others');
});

/* the shell names no workbench: what it does with each is read from the plugins' manifests (lib/work-modes) */
test('Studio\'s shell and its layout name no workbench', () => {
  const files = [
    ...readdirSync(new URL('../shell/', import.meta.url)).map((name) => `../shell/${name}`),
    './workspaces.ts', './work-modes.ts', './workbench-start.ts', './use-workspaces.ts', './blocks.ts', './project-plugins.ts', './workspace-dock.ts', './workspace-preview.ts',
    './app-mode.ts', './scene-begin.ts',
  ].filter((path) => /\.tsx?$/.test(path) && !path.includes('.test.'));
  const named = /['"`](cut|edit|canvas|avatar|browser|motion|color|screening)['"`]/;
  for (const path of files) {
    readFileSync(new URL(path, import.meta.url), 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '');
      if (/^\s*(\*|\/\*)/.test(line)) return;
      assert.doesNotMatch(code, named, `${path}:${i + 1} names a workbench: read what its plugin's manifest says instead (lib/work-modes)`);
    });
  }
});

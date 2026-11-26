import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { baseOf, drawnBy, isKept, isWithPage, startOf, workbenchHere, type Placed } from './work-modes.ts';

/* OpenFilm's own plugins, as Studio reads where the page has their workbenches (src/plugins.mjs placingOf) */
const PLUGINS = new URL('../../../../plugins/', import.meta.url);
const own: Placed[] = readdirSync(PLUGINS, { withFileTypes: true }).filter((e) => e.isDirectory()).flatMap((e) => {
  try {
    const m = (JSON.parse(readFileSync(new URL(`${e.name}/plugin.json`, PLUGINS), 'utf8')) as { extensions?: Record<string, Record<string, unknown>> }).extensions?.['dev.openfilm'];
    if (!m || typeof m.workbench !== 'string' || m.soon === true) return [];
    return [{ workbench: m.workbench, on: m.on === true, ...(m.start === true ? { start: true } : {}), ...(typeof m.view === 'string' ? { view: m.view } : {}), ...(m.kept === true ? { kept: true } : {}), ...(m.web === true ? { web: true } : {}) }];
  } catch { return []; }
});

test('where the page has each workbench is what its manifest says: the edit opens a project and draws Motion and Color, the canvas is kept, both are in a browser', () => {
  assert.deepEqual(own.filter((p) => p.start).map((p) => p.workbench), ['edit']);
  assert.deepEqual(own.filter((p) => p.view).map((p) => [p.workbench, p.view]).sort(), [['color', 'edit'], ['motion', 'edit']]);
  assert.deepEqual(own.filter((p) => p.kept).map((p) => p.workbench), ['canvas']);
  assert.deepEqual(own.filter((p) => p.web).map((p) => p.workbench).sort(), ['canvas', 'edit']);
  for (const name of ['edit', 'motion', 'color']) assert.equal(drawnBy(name, own), 'edit', `${name} is drawn by the edit's element`);
  for (const name of ['canvas', 'screening', 'stage']) assert.equal(drawnBy(name, own), name);
  assert.deepEqual(own.map((p) => p.workbench!).filter((name) => isKept(name, own)), ['canvas']);
  assert.deepEqual(own.map((p) => p.workbench!).filter((name) => isWithPage(name, own)).sort(), ['color', 'edit', 'motion']);
  assert.equal(baseOf(own), 'edit', 'the edit\'s arrangement is laid out under the canvas and a surface');
  /* Studio in a browser is the lite edition: what the manifests say `web` */
  assert.deepEqual(own.filter((p) => workbenchHere(p, false)).map((p) => p.workbench).sort(), ['canvas', 'edit']);
  assert.equal(own.every((p) => workbenchHere(p, true)), true, 'the app offers every one');
});

test('a project opens on the first workbench on that says start, else the first on, in the person\'s order', () => {
  assert.equal(startOf(['canvas', 'edit', 'screening'], own), 'edit');
  assert.equal(startOf(['screening', 'canvas'], own), 'screening');
  assert.equal(startOf([], own), null);
  /* one someone made says it too: the first that does, in the person's order */
  const mine: Placed[] = [...own, { workbench: 'local/notes', on: true, start: true }];
  assert.equal(startOf(['local/notes', 'edit'], mine), 'local/notes');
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
  ].filter((path) => /\.tsx?$/.test(path) && !path.includes('.test.'));
  const named = /['"`](edit|canvas|motion|color)['"`]/;
  for (const path of files) {
    readFileSync(new URL(path, import.meta.url), 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '');
      if (/^\s*(\*|\/\*)/.test(line)) return;
      assert.doesNotMatch(code, named, `${path}:${i + 1} names a workbench: read what its plugin's manifest says instead (lib/work-modes)`);
    });
  }
});

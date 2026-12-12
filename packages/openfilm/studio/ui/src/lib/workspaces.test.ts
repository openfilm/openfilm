import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CURRENT_WORKSPACE_KEY, MAX_CONTEXTS, WORKSPACES_KEY, contextKey, defaultWorkspace, parseContextLayouts, parseWorkspaceStarts, serializeContextLayouts, normalizeLayout, parseWorkspaces, readSavedWorkspaces, readWorkspaceLayout, readWorkspaceProfiles, sameWorkspace, serializeProfiles, serializeWorkspaces, keepWorkspace, besideBlocks, MAX_WORKSPACES, PAGE_FIELDS, shapeTree, workspaceGeometry, workspacePresets } from './workspaces.ts';
import { dockFrames, visibleDockPanels, panelMinimum } from './workspace-dock.ts';
import { arrangementOf, arrangementSpecs } from './blocks.ts';
import { CANVAS, DEFAULT_CANVAS_WORKSPACE, DEFAULT_WORKSPACE, EDIT, SPECS } from './test-arrangements.fixture.ts';

const storage = (entries: Record<string, string>) => ({ getItem: (key: string) => entries[key] ?? null });
const placed = (layout = DEFAULT_WORKSPACE, blocks: Record<string, object>) => ({ ...layout, blocks: { ...layout.blocks, ...Object.fromEntries(Object.entries(blocks).map(([k, v]) => [k, { ...layout.blocks[k], ...v }])) } });

test('the edit and the canvas declare their blocks; Motion is laid out as the edit is', () => {
  assert.deepEqual(EDIT.blocks.map((b) => [b.key, b.edge, b.size, b.open]), [['layers', 'left', 240, false], ['viewer', 'center', null, true], ['inspector', 'right', 360, true], ['timeline', 'bottom', null, true]]);
  assert.deepEqual(CANVAS.blocks.map((b) => [b.key, b.edge]), [['canvas', 'center']]);
  assert.equal(arrangementOf('motion', [...SPECS.values()].map((s) => ({ workbench: s.name, blocks: [] })).concat([{ workbench: 'motion', blocks: 'edit' } as never])), null, 'a named arrangement must be declared');
  const plugins = [{ workbench: 'edit', blocks: [{ id: 'viewer', edge: 'center' as const }, { id: 'timeline', edge: 'bottom' as const }] }, { workbench: 'motion', blocks: 'edit' }, { workbench: 'mine' }];
  assert.equal(arrangementOf('motion', plugins), 'edit');
  assert.equal(arrangementOf('mine', plugins), null);
});

test('a workbench arranges its own blocks and those it borrows from another, as that one declares them', () => {
  const specs = arrangementSpecs([
    { workbench: 'edit', blocks: [{ id: 'viewer', edge: 'center', min: [240, 220] }, { id: 'timeline', edge: 'bottom', min: [240, 104], range: [104, 1600] }] },
    { workbench: 'color', blocks: [{ id: 'scopes', edge: 'left', size: 300 }, { id: 'wheels', edge: 'bottom', size: 220 }, 'edit:viewer', 'edit:timeline', 'gone:thing'] },
  ]);
  const color = specs.get('color')!;
  assert.deepEqual(color.blocks.map((b) => [b.key, b.owner, b.id, b.edge]), [['scopes', 'color', 'scopes', 'left'], ['wheels', 'color', 'wheels', 'bottom'], ['edit:viewer', 'edit', 'viewer', 'center'], ['edit:timeline', 'edit', 'timeline', 'bottom']]);
  const layout = defaultWorkspace(color);
  assert.deepEqual(Object.keys(layout.blocks), ['scopes', 'wheels', 'edit:viewer', 'edit:timeline']);
  assert.ok(readWorkspaceLayout(JSON.parse(JSON.stringify(layout))));
});

test('portable workspaces round-trip mode, docks, hidden blocks, preferred sizes and automatic timeline fitting', () => {
  const edit = placed({ ...DEFAULT_WORKSPACE, libraryDock: 'bottom', chatSide: 'right', assetsWidth: 375, libraryHeight: 420, chatWidth: 520 }, { layers: { open: true, edge: 'right' }, inspector: { open: false, edge: 'left' }, timeline: { edge: 'top' } });
  const saved = [{ id: 'my-edit', name: 'My edit', layout: edit }, { id: 'board', name: 'Board', layout: DEFAULT_CANVAS_WORKSPACE }];
  assert.deepEqual(parseWorkspaces(serializeWorkspaces(saved)), saved);
  assert.equal(parseWorkspaces(serializeWorkspaces(saved))[0]!.layout.blocks.timeline!.size, null);
});

test('named layouts are read as kept; one malformed row does not lose others', () => {
  const valid = { id: 'a', name: '  My   layout  ', layout: DEFAULT_WORKSPACE };
  const raw = JSON.stringify({ version: 3, layouts: [{ id: 'broken', name: 'Broken', layout: {} }, valid, valid, { ...valid, id: 'blank', name: ' ' }, { ...valid, id: 'duplicate-name', name: 'MY LAYOUT' }] });
  const rows = parseWorkspaces(raw);
  assert.deepEqual(rows.map(row => [row.id, row.name]), [['a', 'My layout']]);
  assert.deepEqual(rows[0]!.layout, DEFAULT_WORKSPACE);
  assert.deepEqual(readSavedWorkspaces(storage({ [WORKSPACES_KEY]: raw })).map((row) => row.id), ['a']);
  const collision = parseWorkspaces(JSON.stringify({ version: 3, layouts: ['first','second'].map((name, i) => ({ id: 'x'.repeat(128) + i, name, layout: DEFAULT_WORKSPACE })) }));
  assert.equal(collision.length, 1, 'normalizing imported ids cannot produce duplicate React keys');
  for (const broken of [null, '{', '{}', '{"version":99,"layouts":[]}']) assert.deepEqual(parseWorkspaces(broken), []);
});

test('imported dimensions are bounded and invalid dimensions, docks or blocks are rejected', () => {
  const layout = readWorkspaceLayout({ ...DEFAULT_WORKSPACE, assetsWidth: -100, libraryHeight: 2000 });
  assert.equal(layout?.assetsWidth, 220);
  assert.equal(layout?.libraryHeight, 900);
  const sized = normalizeLayout(readWorkspaceLayout(placed(DEFAULT_WORKSPACE, { inspector: { size: 1e9 }, timeline: { size: -1 } }))!, EDIT);
  assert.equal(sized.blocks.inspector!.size, 800);
  assert.equal(sized.blocks.timeline!.size, 104);
  for (const patch of [{ chatWidth: NaN }, { libraryHeight: '400' }, { libraryDock: 'floating' }, { mode: 'Bad' }, { blocks: { viewer: { open: true, edge: 'middle', size: null } } }, { blocks: { 'Bad Key': { open: true, edge: 'left', size: 1 } } }, { blocks: { chat: { open: true, edge: 'left', size: 1 } } }]) assert.equal(readWorkspaceLayout({ ...DEFAULT_WORKSPACE, ...patch }), null);
  const { blocks: _blocks, ...noBlocks } = DEFAULT_WORKSPACE;
  assert.equal(readWorkspaceLayout(noBlocks), null, 'an arrangement without its blocks is none');
});

test('an arrangement gains a block its workbench declares later, keeps one it no longer declares, and the main block always shows', () => {
  const { layers: _layers, ...rest } = DEFAULT_WORKSPACE.blocks;
  const kept = { ...DEFAULT_WORKSPACE, blocks: { ...rest, viewer: { open: false, edge: 'left' as const, size: 5 }, old: { open: true, edge: 'right' as const, size: 300 } }, tree: { axis: 'x' as const, ratio: 0.5, first: { panel: 'viewer' }, second: { panel: 'chat' } } };
  const next = normalizeLayout(kept, EDIT);
  assert.deepEqual(next.blocks.layers, { open: false, edge: 'left', size: 240 });
  assert.deepEqual(next.blocks.viewer, { open: true, edge: 'center', size: 5 });
  assert.deepEqual(next.blocks.old, { open: true, edge: 'right', size: 300 });
  const leaves = JSON.stringify(next.tree);
  for (const key of ['viewer', 'layers', 'inspector', 'timeline']) assert.ok(leaves.includes(`"${key}"`), key);
  for (const key of ['chat', 'library']) assert.ok(!leaves.includes(`"${key}"`), `${key}: the page's, not the tree's`);
  assert.equal(normalizeLayout(DEFAULT_WORKSPACE, EDIT), DEFAULT_WORKSPACE, 'unchanged: the same object');
});

test('fixed panel positions ignore saved splits and incompatible sizes while keeping docked panel preferences', () => {
  const spec = { ...EDIT, fixedLayout: true as const };
  const old = placed({ ...DEFAULT_WORKSPACE, tree: { axis: 'x', ratio: 0.5, first: { panel: 'timeline' }, second: { panel: 'viewer' } } }, {
    timeline: { edge: 'left', size: 400 }, inspector: { size: 390 }, layers: { open: true },
  });
  const layout = normalizeLayout(old, spec);
  assert.equal(layout.tree, null);
  assert.deepEqual(layout.blocks.timeline, DEFAULT_WORKSPACE.blocks.timeline);
  assert.equal(layout.blocks.inspector!.size, 390);
  assert.equal(layout.blocks.layers!.open, true);
  assert.ok(old.tree);
});

test('the workspace bank holds 24 layouts, and permits renaming or updating at capacity without duplicate names', () => {
  let rows: import('./workspaces.ts').SavedWorkspace[] = [];
  for (let n = 0; n < MAX_WORKSPACES; n++) rows = keepWorkspace(rows, { id: String(n), name: `Layout ${n}`, layout: { ...DEFAULT_WORKSPACE } })!;
  assert.equal(rows.length, 24);
  assert.equal(keepWorkspace(rows, { id: 'extra', name: 'Extra', layout: DEFAULT_WORKSPACE }), null);
  const renamed = keepWorkspace(rows, { ...rows[1]!, name: ' My   edit ' })!;
  assert.equal(renamed[1]!.name, 'My edit');
  const updated = keepWorkspace(renamed, { ...renamed[1]!, layout: placed(DEFAULT_WORKSPACE, { layers: { open: true } }) })!;
  assert.equal(updated[1]!.layout.blocks.layers!.open, true);
  assert.equal(keepWorkspace(updated, { ...updated[1]!, name: updated[0]!.name.toUpperCase() }), null);
  assert.equal(parseWorkspaces(serializeWorkspaces([...rows, { id: 'extra', name: 'Extra', layout: DEFAULT_WORKSPACE }])).length, 24);
});

test('each arrangement is kept by its name and restores independently, recovering a broken one without losing the others', () => {
  const edit = { ...DEFAULT_WORKSPACE, libraryDock: 'right' as const, assetsWidth: 487 };
  const canvas = { ...DEFAULT_CANVAS_WORKSPACE, libraryDock: 'bottom' as const, libraryHeight: 333, chat: false };
  const color = { ...DEFAULT_WORKSPACE, mode: 'color', blocks: { scopes: { open: true, edge: 'left' as const, size: 300 } } };
  assert.deepEqual(readWorkspaceProfiles(storage({ [CURRENT_WORKSPACE_KEY]: serializeProfiles({ cut: edit, canvas, color }) })), { cut: edit, canvas, color });
  assert.deepEqual(readWorkspaceProfiles(storage({ [CURRENT_WORKSPACE_KEY]: JSON.stringify({ version: 3, arrangements: { cut: {}, canvas, other: { ...canvas } } }) })), { canvas }, 'a broken one, and one kept under another name, are left out');
  assert.deepEqual(readWorkspaceProfiles({ getItem: () => { throw new Error('Storage unavailable'); } }), {});
});

test('a narrow window temporarily docks the library below the workspace, retaining the preferred dock and size', () => {
  const layout = { ...DEFAULT_WORKSPACE, assets:true, libraryDock: 'right' as const, assetsWidth: 480 };
  const narrow = workspaceGeometry(layout, { width: 900, height: 700 }, 420);
  assert.equal(narrow.dock, 'bottom');
  assert.equal(narrow.responsive, true);
  assert.equal(narrow.inset.left, 420);
  assert.equal(narrow.library.width, 480);
  assert.equal(narrow.inset.bottom, 281);
  const wide = workspaceGeometry(layout, { width: 1800, height: 1000 }, 420);
  assert.equal(wide.dock, 'right');
  assert.equal(wide.library.width, 480);
  assert.equal(wide.responsive, false);
  assert.equal(layout.libraryDock, 'right');
  assert.equal(layout.assetsWidth, 480);
  const short = workspaceGeometry({ ...layout, libraryDock: 'bottom' }, { width: 1800, height: 600 }, 420);
  assert.equal(short.library.height, 208, 'the edit retains room for its viewer and timeline');
  assert.equal(workspaceGeometry({ ...DEFAULT_CANVAS_WORKSPACE, libraryDock: 'bottom' }, { width: 1800, height: 600 }, 420).library.height, 280);
});

test('library geometry stays inside the window, reserves chat and never overlaps the workspace for every dock', () => {
  for (const width of [0, 400, 800, 1200, 2200]) for (const height of [32, 400, 1000]) for (const chatSide of ['left', 'right'] as const) for (const libraryDock of ['left', 'right', 'bottom', 'chat'] as const) {
    const layout = { ...DEFAULT_WORKSPACE, assets:true, chatSide, libraryDock };
    const { library: box, inset, dock } = workspaceGeometry(layout, { width, height }, Math.min(width, 420));
    for (const n of Object.values(box)) assert.ok(Number.isFinite(n) && n >= 0);
    assert.ok(box.left + box.width <= width);
    assert.ok(box.top + box.height <= height);
    if (libraryDock === 'chat') assert.equal(inset.bottom, 0);
    else if (dock === 'left') assert.ok(box.left + box.width < inset.left);
    else if (dock === 'right') assert.ok(box.left > width - inset.right);
    else assert.ok(box.top > height - inset.bottom);
  }
});

test('an arrangement compares its own blocks and tree, not the page\'s panels, and presets place the workbench\'s blocks only', () => {
  assert.equal(sameWorkspace(DEFAULT_WORKSPACE, { ...DEFAULT_WORKSPACE, chat: false, chatWidth: 600, chatSide: 'right', libraryDock: 'left', assets: true }), true, 'the chat and the library are the app\'s');
  assert.equal(sameWorkspace(DEFAULT_CANVAS_WORKSPACE, { ...DEFAULT_CANVAS_WORKSPACE, blocks: { ...DEFAULT_CANVAS_WORKSPACE.blocks, layers: { open: true, edge: 'left', size: 800 } } }, CANVAS), true);
  assert.equal(sameWorkspace(DEFAULT_WORKSPACE, { ...DEFAULT_WORKSPACE, blocks: { ...DEFAULT_WORKSPACE.blocks, layers: { ...DEFAULT_WORKSPACE.blocks.layers!, open: true } } }, EDIT), false);
  assert.equal(sameWorkspace(DEFAULT_WORKSPACE, DEFAULT_CANVAS_WORKSPACE), false);
  /* Cut's three (River, 2026-12-12): with the inspector, without it, vertical */
  assert.deepEqual(workspacePresets(EDIT).map((p) => p.id), ['standard', 'without', 'vertical']);
  assert.deepEqual(workspacePresets(CANVAS).map((p) => p.id), ['standard']);
  assert.deepEqual(besideBlocks(EDIT).map((b) => b.key), ['inspector'], 'named by the inspector; the layers first open hidden');
  const [standard, without, right] = workspacePresets(EDIT);
  assert.equal(without!.layout.blocks.inspector?.open, false, 'without the inspector');
  assert.deepEqual({ ...without!.layout.blocks, inspector: standard!.layout.blocks.inspector }, standard!.layout.blocks, 'the rest as declared');
  assert.equal(without!.layout.tree, null);
  for (const key of PAGE_FIELDS) assert.equal(without!.layout[key], standard!.layout[key], `${key} is not a preset's`);
  /* the vertical one is a preset of an arrangement rearranged by hand: its splits, the blocks as declared, kept as they
     are once picked and rearranged from there */
  assert.deepEqual(right!.layout.tree, shapeTree(EDIT, 'portrait-right'));
  assert.deepEqual(right!.layout.blocks, standard!.layout.blocks);
  assert.equal(normalizeLayout(right!.layout, EDIT).tree, right!.layout.tree);
  const moved = { ...right!.layout, tree: { axis: 'y' as const, ratio: 0.4, first: { panel: 'timeline' }, second: right!.layout.tree! } };
  assert.equal(normalizeLayout(moved, EDIT).tree, moved.tree, 'a tree rearranged by hand is kept as it is');
});

test('a fixed arrangement laid out for vertical films: the viewer a full-height column on its side, the timeline under the rest, kept as resized, gone when back to standard', () => {
  const spec = { ...EDIT, fixedLayout: true as const };
  for (const shape of ['portrait-right', 'portrait-left'] as const) {
    const layout = normalizeLayout({ ...DEFAULT_WORKSPACE, shape, tree: null }, spec);
    assert.deepEqual(layout.tree, shapeTree(spec, shape), 'made from the shape');
    const { panels } = dockFrames(layout.tree!, { width: 1600, height: 1000, left: 0, top: 0 }, visibleDockPanels(layout, spec), panelMinimum(spec));
    const viewer = panels.viewer!, timeline = panels.timeline!, inspector = panels.inspector!;
    assert.equal(viewer.top, 0);
    assert.equal(viewer.height, 1000, 'the viewer is as tall as the room');
    assert.ok(viewer.width >= 600 && viewer.width <= 700, `near two fifths of the width: ${viewer.width}`);
    assert.equal(shape === 'portrait-right' ? viewer.left > timeline.left : viewer.left < timeline.left, true, 'on its side');
    assert.ok(timeline.top > inspector.top, 'the timeline under the inspector');
    assert.equal(panels.layers, undefined, 'a hidden block takes no room');
    /* resized by dragging a seam: kept as it is */
    const resized = { ...layout, tree: { ...layout.tree!, ratio: 0.5 } as typeof layout.tree };
    assert.equal(normalizeLayout(resized, spec).tree, resized.tree);
    /* kept and read back */
    assert.equal(readWorkspaceLayout(JSON.parse(JSON.stringify(layout)))!.shape, shape);
  }
  /* standard: no tree, as declared */
  assert.equal(normalizeLayout({ ...DEFAULT_WORKSPACE, shape: null, tree: shapeTree(spec, 'portrait-right') }, spec).tree, null);
  /* a tree a fixed arrangement keeps for its shape must hold its blocks: one that does not is made again */
  const odd = { axis: 'x' as const, ratio: 0.5, first: { panel: 'viewer' }, second: { panel: 'timeline' } };
  assert.deepEqual(normalizeLayout({ ...DEFAULT_WORKSPACE, shape: 'portrait-left', tree: odd }, spec).tree, shapeTree(spec, 'portrait-left'));
});

test('the saved layouts keep the one each arrangement\'s new conversations and timelines open in', () => {
  const cut = { ...DEFAULT_WORKSPACE, mode: 'cut' };
  const rows = [{ id: 'a', name: 'Vertical', layout: cut }, { id: 'b', name: 'Canvas', layout: DEFAULT_CANVAS_WORKSPACE }];
  const raw = serializeWorkspaces(rows, { cut: 'a', canvas: 'a', edit: 'gone' });
  /* only a saved layout of that arrangement is kept as its mark */
  assert.deepEqual(JSON.parse(raw).starts, { cut: 'a' });
  assert.deepEqual(parseWorkspaces(raw).map((row) => row.id), ['a', 'b']);
  assert.deepEqual(parseWorkspaceStarts(raw), { cut: 'a' });
  /* one deleted takes its mark with it; none marked writes none */
  assert.deepEqual(parseWorkspaceStarts(serializeWorkspaces(rows.slice(1), { cut: 'a' })), {});
  assert.equal('starts' in JSON.parse(serializeWorkspaces(rows)), false);
  assert.deepEqual(parseWorkspaceStarts(JSON.stringify({ version: 3, layouts: [{ id: 'a', name: 'Vertical', layout: cut }], starts: { cut: 'a' } })), { cut: 'a' });
  assert.deepEqual(parseWorkspaceStarts('not json'), {});
});

test('each conversation\'s timeline keeps its own arrangements, the ones shown last kept', () => {
  const cut = { ...DEFAULT_WORKSPACE, mode: 'cut', shape: 'portrait-right' as const, tree: shapeTree(EDIT, 'portrait-right') };
  assert.equal(contextKey('timeline-2', 's1'), 'timeline-2#s1');
  assert.equal(contextKey('project', ''), 'project#');
  const raw = serializeContextLayouts({ contexts: { 'p#s1': { at: 2, arrangements: { cut } } }, conversations: { p: 's1' } });
  const read = parseContextLayouts(raw);
  assert.deepEqual(read.contexts['p#s1']?.arrangements.cut, readWorkspaceLayout(cut));
  assert.deepEqual(read.conversations, { p: 's1' });
  /* an arrangement under another name, or one that is not, is left out; anything else is none kept */
  const odd = parseContextLayouts(JSON.stringify({ version: 1, contexts: { 'p#s2': { at: 1, arrangements: { canvas: cut, edit: { mode: 'edit' } } } }, conversations: { p: 3, 'bad id': 's' } }));
  assert.deepEqual(odd.contexts['p#s2']?.arrangements, {});
  assert.deepEqual(odd.conversations, {});
  assert.deepEqual(parseContextLayouts('{"version":2}'), { contexts: {}, conversations: {} });
  assert.deepEqual(parseContextLayouts(null), { contexts: {}, conversations: {} });
  /* past MAX_CONTEXTS, the ones shown longest ago are let go */
  const many = Object.fromEntries(Array.from({ length: MAX_CONTEXTS + 5 }, (_, i) => [`p${i}#`, { at: i, arrangements: {} }]));
  const kept = Object.keys(parseContextLayouts(serializeContextLayouts({ contexts: many, conversations: {} })).contexts);
  assert.equal(kept.length, MAX_CONTEXTS);
  assert.ok(!kept.includes('p0#') && kept.includes(`p${MAX_CONTEXTS + 4}#`));
});

/**
 * The page's arrangements as earlier versions kept them in this browser, read (never written) until this version keeps
 * its own (lib/workspaces). Those versions had two arrangements, the edit's and the canvas's, with the edit's panes as
 * fields of their own, and named them so in what they kept: this module reads that, and is the only one of the page's
 * that names the two. Studio's tests set a layout up this way too (`openfilm.project.timelineH`…).
 */
import type { BlockPlace, LibraryDock, PanelSide, WorkspaceLayout, WorkspaceProfiles } from './workspaces.ts';
import { readDockTree, withoutPage, type DockNode } from './workspace-dock.ts';

/** Named layouts kept by earlier versions, read (never written) while there is none of this version's. */
export const OLDER_WORKSPACES_KEY = 'openfilm.workspaces.v2';
export const LEGACY_WORKSPACES_KEY = 'openfilm.workspaces.v1';
/** The arrangements in use as an earlier version kept them (the edit's and the canvas's), read until this version keeps its own. */
export const OLDER_CURRENT_WORKSPACE_KEY = 'openfilm.workspace.current.v2';

/** The two arrangements earlier versions had, and the panes each was made of. */
const EDIT = 'edit', CANVAS = 'canvas';
/* what each is called now: the edit's workbench is Cut's (plugins/cut) */
const NOW: Readonly<Record<string, string>> = { [EDIT]: 'cut', [CANVAS]: CANVAS };
const PANES: Readonly<Record<string, readonly string[]>> = { [EDIT]: ['viewer', 'chat', 'library', 'layers', 'inspector', 'timeline'], [CANVAS]: [CANVAS, 'chat', 'library'] };
/** The page's own fields as those versions first had them. */
const PAGE = { tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420 } as const;

const bound = (v: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, v)));
const leavesOf = (node: DockNode): string[] => ('panel' in node ? [node.panel] : [...leavesOf(node.first), ...leavesOf(node.second)]);
const sameLeaves = (tree: DockNode, keys: readonly string[]) => { const leaves = leavesOf(tree); return leaves.length === keys.length && keys.every((k) => leaves.includes(k)); };

/**
 * An arrangement as earlier versions kept it (the edit's or the canvas's, with the edit's panes as fields of their
 * own), as this version keeps it; null when it is not one.
 */
export function readOlderLayout(d: Record<string, unknown>): WorkspaceLayout | null {
  for (const k of ['assets', 'layers', 'timeline', 'inspector', 'chat']) if (typeof d[k] !== 'boolean') return null;
  for (const k of ['assetsWidth', 'layersWidth', 'inspectorWidth', 'chatWidth']) if (typeof d[k] !== 'number' || !Number.isFinite(d[k])) return null;
  if (d.timelineHeight !== null && (typeof d.timelineHeight !== 'number' || !Number.isFinite(d.timelineHeight))) return null;
  for (const [key, choices] of Object.entries({ mode: [EDIT, CANVAS], libraryDock: ['left', 'right', 'bottom', 'chat'], chatSide: ['left', 'right'], layersSide: ['left', 'right'], inspectorSide: ['left', 'right'], timelineEdge: ['top', 'bottom'] })) {
    if (d[key] !== undefined && !choices.includes(d[key] as string)) return null;
  }
  if (d.libraryHeight !== undefined && (typeof d.libraryHeight !== 'number' || !Number.isFinite(d.libraryHeight))) return null;
  const mode = (d.mode as string | undefined) ?? EDIT;
  const tree = d.tree == null ? null : readDockTree(d.tree);
  if (d.tree != null && (!tree || !sameLeaves(tree, PANES[mode]!))) return null;
  const blocks: Record<string, BlockPlace> = mode === CANVAS ? { [CANVAS]: { open: true, edge: 'center', size: null } } : {
    viewer: { open: true, edge: 'center', size: null },
    layers: { open: d.layers as boolean, edge: (d.layersSide as PanelSide) ?? 'left', size: bound(d.layersWidth as number, 180, 600) },
    inspector: { open: d.inspector as boolean, edge: (d.inspectorSide as PanelSide) ?? 'right', size: bound(d.inspectorWidth as number, 280, 800) },
    timeline: { open: d.timeline as boolean, edge: (d.timelineEdge as 'top' | 'bottom') ?? 'bottom', size: d.timelineHeight === null ? null : bound(d.timelineHeight as number, 104, 1600) },
  };
  return {
    mode: NOW[mode] ?? mode, tree: tree && withoutPage(tree), assets: d.assets as boolean, chat: d.chat as boolean,
    libraryDock: (d.libraryDock as LibraryDock) ?? 'chat', chatSide: (d.chatSide as PanelSide) ?? 'left',
    assetsWidth: bound(d.assetsWidth as number, 220, 800), libraryHeight: bound((d.libraryHeight as number) ?? 280, 160, 900), chatWidth: bound(d.chatWidth as number, 340, 800),
    blocks,
  };
}

/** The named layouts an earlier version kept (its JSON, as this version's are read: lib/workspaces parseWorkspaces), or null. */
export const olderSaved = (storage: Pick<Storage, 'getItem'>): string | null => storage.getItem(OLDER_WORKSPACES_KEY) ?? storage.getItem(LEGACY_WORKSPACES_KEY);

/** The arrangements in use as an earlier version kept them: the edit's and the canvas's, or the edit's panes alone, before that. */
export function readOlderProfiles(storage: Pick<Storage, 'getItem'>): WorkspaceProfiles {
  const older = JSON.parse(storage.getItem(OLDER_CURRENT_WORKSPACE_KEY) ?? 'null');
  if (older?.version === 2) {
    const out: Record<string, WorkspaceLayout> = {};
    for (const mode of [EDIT, CANVAS]) {
      const layout = older[mode] && typeof older[mode] === 'object' ? readOlderLayout({ ...older[mode], mode }) : null;
      if (layout) out[NOW[mode] ?? mode] = layout;
    }
    return out;
  }
  const kept = (key: string) => storage.getItem(`openfilm.project.${key}`);
  if (!['assets', 'layers', 'timeline', 'inspector', 'assetsW', 'layersW', 'inspectorW', 'timelineH'].some((key) => kept(key) !== null)) return {};
  const flag = (key: string, fallback: boolean) => { const v = kept(key); return v === null ? fallback : v !== '0'; };
  const size = (key: string, fallback: number) => { const n = Number(kept(key)); return Number.isFinite(n) && n > 0 ? n : fallback; };
  const legacy = readOlderLayout({ ...PAGE, mode: EDIT, layersSide: 'left', inspectorSide: 'right', timelineEdge: 'bottom',
    assets: flag('assets', false), layers: flag('layers', false), timeline: flag('timeline', true), inspector: flag('inspector', true),
    assetsWidth: size('assetsW', 320), layersWidth: size('layersW', 240), inspectorWidth: size('inspectorW', 360), timelineHeight: kept('timelineH') ? size('timelineH', 200) : null });
  return legacy ? { [NOW[EDIT]!]: legacy } : {};
}

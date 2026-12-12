import { readDockTree, withoutPage, type DockNode } from './workspace-dock.ts';
/**
 * How the project's page is arranged, one arrangement for each workbench laid out in it (its name: `edit`, `canvas`, a
 * plugin's). An arrangement holds the page's own blocks (the app's chat, the library) and the blocks its workbench
 * declares (its plugin's openfilm.json `blocks`): the edit's viewer, layers, inspector and timeline, the canvas's board,
 * and blocks of another plugin's it borrows (a colour workbench shows the edit's viewer and timeline). Preferred
 * dimensions survive smaller windows.
 */
export type WorkspaceMode = string;
/** Where the library is: docked beside the work (left, right, bottom), or in the app's chat column, over the chat
    (`chat`, only its composer showing) or above it (`top`, the column split in two). */
export type LibraryDock = 'left' | 'right' | 'bottom' | 'chat' | 'top';
export type PanelSide = 'left' | 'right';
/** Where a block sits where the panels are docked: the main block, beside it, or above or below it. */
export type BlockEdge = 'left' | 'right' | 'top' | 'bottom' | 'center';
/** A block as an arrangement has it: shown or not, its edge, and its size (width beside the main block, height above or
 *  below it; null: as its plugin fits it). */
export interface BlockPlace { open: boolean; edge: BlockEdge; size: number | null }
/**
 * The ways an arrangement whose panels keep their places (`fixedLayout`) can be laid out, as 剪映's layouts are: as
 * declared (`standard`), or for vertical films, the main block (the viewer) as a full-height column on the right or the
 * left and the other blocks beside it, the timeline under the rest (2026-11-30, a person's "这个布局剪竖屏视频很不方便").
 */
export const LAYOUT_SHAPES = ['standard', 'portrait-right', 'portrait-left'] as const;
export type LayoutShape = typeof LAYOUT_SHAPES[number];
export interface WorkspaceLayout {
  mode: WorkspaceMode;
  tree: DockNode | null;
  assets: boolean; chat: boolean;
  libraryDock: LibraryDock;
  chatSide: PanelSide;
  assetsWidth: number; libraryHeight: number; chatWidth: number;
  /** The workbench's blocks, by key: a block's id for its workbench's own, `owner:id` for another workbench's. */
  blocks: Readonly<Record<string, BlockPlace>>;
  /** A fixed arrangement's shape other than as declared (LAYOUT_SHAPES); its tree is that shape's, resized as dragged. */
  shape?: Exclude<LayoutShape, 'standard'> | null;
}
/**
 * A block an arrangement is made of, as its workbench declares it: `key` as the arrangement names it, the workbench
 * that draws it (`owner`) and its id there, its words by language, its edge and size as it first opens (`size` null:
 * its plugin fits it), whether it first opens, the smallest it is drawn where panels float (`min`: width, height), and
 * the sizes a person may give it (`range`).
 */
export interface BlockSpec {
  key: string; owner: string; id: string; title?: Readonly<Record<string, string>>;
  edge: BlockEdge; size: number | null; open: boolean; min: readonly [number, number]; range: readonly [number, number];
}
/** An arrangement's blocks, as declared: one is the main block (`center`). */
export interface ArrangementSpec { name: WorkspaceMode; blocks: readonly BlockSpec[]; fixedLayout?: true }
export interface SavedWorkspace { id: string; name: string; layout: WorkspaceLayout }
export const WORKSPACES_KEY = 'openfilm.workspaces.v3';
export const CURRENT_WORKSPACE_KEY = 'openfilm.workspace.current.v3';
export const MAX_WORKSPACES = 24;
/** The page's own blocks as an arrangement first has them. */
const PAGE_DEFAULTS = {
  tree: null, assets: false, chat: true, libraryDock: 'chat' as LibraryDock, chatSide: 'left' as PanelSide,
  assetsWidth: 320, libraryHeight: 280, chatWidth: 420,
};
/**
 * The page's own fields of an arrangement: the chat's column (open, its side, its width) and the library (open, in the
 * chat's column or beside it, its size). They are the app's, the same for every workbench (lib/use-workspaces keeps
 * them once); a workbench's arrangement is its blocks and its tree only.
 */
export const PAGE_FIELDS = ['assets', 'chat', 'libraryDock', 'chatSide', 'assetsWidth', 'libraryHeight', 'chatWidth'] as const;
export type PageLayout = Pick<WorkspaceLayout, typeof PAGE_FIELDS[number]>;
export const pageOf = (layout: PageLayout): PageLayout => Object.fromEntries(PAGE_FIELDS.map((key) => [key, layout[key]])) as unknown as PageLayout;
/** An arrangement's own part: its blocks and its tree, without the page's fields. */
export const ownOf = (layout: Partial<WorkspaceLayout>): Partial<WorkspaceLayout> => Object.fromEntries(Object.entries(layout).filter(([key]) => !(PAGE_FIELDS as readonly string[]).includes(key)));
export const PAGE_DEFAULT_LAYOUT: PageLayout = { ...PAGE_DEFAULTS };
/** The page's fields as kept, validated; null when they are not. */
export function readPageLayout(value: unknown): PageLayout | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const d = value as Record<string, unknown>;
  for (const k of ['assets', 'chat']) if (typeof d[k] !== 'boolean') return null;
  for (const k of ['assetsWidth', 'libraryHeight', 'chatWidth']) if (typeof d[k] !== 'number' || !Number.isFinite(d[k])) return null;
  for (const [key, choices] of Object.entries({ libraryDock: ['left', 'right', 'bottom', 'chat', 'top'], chatSide: ['left', 'right'] })) if (!choices.includes(d[key] as string)) return null;
  return { assets: d.assets as boolean, chat: d.chat as boolean, libraryDock: d.libraryDock as LibraryDock, chatSide: d.chatSide as PanelSide,
    assetsWidth: bound(d.assetsWidth as number, 220, 800), libraryHeight: bound(d.libraryHeight as number, 160, 900), chatWidth: bound(d.chatWidth as number, 340, 800) };
}
const placeOf = (block: BlockSpec): BlockPlace => ({ open: block.open, edge: block.edge, size: block.size });
/** An arrangement as it first is: the page's blocks, and the workbench's as it declares them. */
export const defaultWorkspace = (spec: ArrangementSpec): WorkspaceLayout => ({
  mode: spec.name, ...PAGE_DEFAULTS, blocks: Object.fromEntries(spec.blocks.map((b) => [b.key, placeOf(b)])),
});
/** The main block of an arrangement (`center`; the first, when none says so). */
export const centerOf = (spec: ArrangementSpec): BlockSpec | undefined => spec.blocks.find((b) => b.edge === 'center') ?? spec.blocks[0];

/**
 * A shape's tree of splits (LAYOUT_SHAPES), from the blocks as declared: the main block a full-height column on its
 * side, near two fifths of the room, and the rest beside it: the blocks declared beside the main block in a row (those
 * on its left first, each as wide as declared, the last taking what is left), those above it over the row, those below
 * it (the timeline) under it, half the height when none says how tall. A hidden block's place is kept, its room given
 * to the others.
 */
export function shapeTree(spec: ArrangementSpec, shape: Exclude<LayoutShape, 'standard'>): DockNode {
  const center = centerOf(spec);
  const main: DockNode = { panel: center?.key ?? 'main' };
  const others = spec.blocks.filter((b) => b !== center);
  const leaf = (b: BlockSpec): DockNode => ({ panel: b.key });
  const beside = [...others.filter((b) => b.edge === 'left'), ...others.filter((b) => b.edge === 'right')];
  let rest: DockNode | null = beside.length ? leaf(beside.at(-1)!) : null;
  for (const b of beside.slice(0, -1).reverse()) rest = { axis: 'x', ratio: 0.5, first: leaf(b), second: rest!, size: b.size ?? 240, anchor: 'first' };
  for (const b of others.filter((b) => b.edge === 'top').reverse()) rest = rest ? { axis: 'y', ratio: 0.5, first: leaf(b), second: rest, size: b.size ?? 200, anchor: 'first' } : leaf(b);
  for (const b of others.filter((b) => b.edge === 'bottom')) rest = rest ? { axis: 'y', ratio: 0.5, first: rest, second: leaf(b), ...(b.size != null ? { size: b.size, anchor: 'second' as const } : {}) } : leaf(b);
  if (!rest) return main;
  return shape === 'portrait-right' ? { axis: 'x', ratio: 0.6, first: rest, second: main } : { axis: 'x', ratio: 0.4, first: main, second: rest };
}
const bound = (v: number, min: number, max: number) => Math.round(Math.max(min, Math.min(max, v)));
const cleanName = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 40);
const EDGES: readonly BlockEdge[] = ['left', 'right', 'top', 'bottom', 'center'];
const KEY = /^(?:[a-z][a-z0-9-]{0,31}:)?[a-z][a-z0-9-]{0,31}$/;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}(?:\/[a-z0-9][a-z0-9._-]{0,127})*$/;

function readPlace(value: unknown): BlockPlace | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const p = value as Record<string, unknown>;
  if (typeof p.open !== 'boolean' || !EDGES.includes(p.edge as BlockEdge)) return null;
  if (p.size !== null && (typeof p.size !== 'number' || !Number.isFinite(p.size))) return null;
  return { open: p.open, edge: p.edge as BlockEdge, size: p.size === null ? null : bound(p.size as number, 1, 4000) };
}

/** An arrangement as kept, validated before it reaches CSS or native placement; null when it is not one. */
export function readWorkspaceLayout(value: unknown): WorkspaceLayout | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const d = value as Record<string, unknown>;
  if (typeof d.mode !== 'string' || !NAME.test(d.mode)) return null;
  for (const k of ['assets', 'chat']) if (typeof d[k] !== 'boolean') return null;
  for (const k of ['assetsWidth', 'libraryHeight', 'chatWidth']) if (typeof d[k] !== 'number' || !Number.isFinite(d[k])) return null;
  for (const [key, choices] of Object.entries({ libraryDock: ['left', 'right', 'bottom', 'chat', 'top'], chatSide: ['left', 'right'] })) if (!choices.includes(d[key] as string)) return null;
  if (!d.blocks || typeof d.blocks !== 'object' || Array.isArray(d.blocks)) return null;
  const blocks: Record<string, BlockPlace> = {};
  for (const [key, place] of Object.entries(d.blocks as Record<string, unknown>).slice(0, 32)) {
    const read = KEY.test(key) && !['chat', 'library'].includes(key) ? readPlace(place) : null;
    if (!read) return null;
    blocks[key] = read;
  }
  const tree = d.tree == null ? null : readDockTree(d.tree);
  if (d.tree != null && !tree) return null;
  const shape = d.shape === 'portrait-right' || d.shape === 'portrait-left' ? d.shape : null;
  return {
    ...(shape ? { shape } : {}),
    mode: d.mode, tree: tree && withoutPage(tree), assets: d.assets as boolean, chat: d.chat as boolean,
    libraryDock: d.libraryDock as LibraryDock, chatSide: d.chatSide as PanelSide,
    assetsWidth: bound(d.assetsWidth as number, 220, 800), libraryHeight: bound(d.libraryHeight as number, 160, 900), chatWidth: bound(d.chatWidth as number, 340, 800),
    blocks,
  };
}


const leavesOf = (node: DockNode): string[] => ('panel' in node ? [node.panel] : [...leavesOf(node.first), ...leavesOf(node.second)]);

/**
 * `layout` with every block `spec` declares (each block it does not have yet as declared), sizes within what each
 * block allows, and every block in its tree of splits (one missing goes beside the main block). Blocks it has that the
 * spec does not declare are kept, not drawn: a plugin turned off and on again finds them as they were. The same object
 * when nothing changed.
 */
export function normalizeLayout(layout: WorkspaceLayout, spec: ArrangementSpec): WorkspaceLayout {
  let blocks: Record<string, BlockPlace> | null = null;
  for (const block of spec.blocks) {
    const previous = layout.blocks[block.key];
    const place = spec.fixedLayout && previous && previous.edge !== block.edge
      ? { ...previous, edge: block.edge, size: block.size } : previous;
    const next = !place ? placeOf(block)
      : block.edge === 'center' ? (place.open && place.edge === 'center' ? place : { ...place, open: true, edge: 'center' as const })
        : place.edge === 'center' ? { ...place, edge: block.edge }
          : place.size !== null && (place.size < block.range[0] || place.size > block.range[1]) ? { ...place, size: bound(place.size, block.range[0], block.range[1]) } : place;
    if (next !== previous) (blocks ??= { ...layout.blocks })[block.key] = next;
  }
  /* a fixed arrangement has a tree only for its shape: as it was resized, or the shape's as made (shapeTree) */
  let tree = spec.fixedLayout
    ? (layout.shape ? (layout.tree && readDockTree(withoutPage(layout.tree), spec.blocks.map((b) => b.key)) ? layout.tree : shapeTree(spec, layout.shape)) : null)
    : layout.tree && withoutPage(layout.tree);
  if (tree && !spec.fixedLayout) {
    const leaves = leavesOf(tree);
    const center = centerOf(spec)?.key;
    for (const key of spec.blocks.map((b) => b.key)) {
      if (leaves.includes(key)) continue;
      const beside = (node: DockNode): DockNode => ('panel' in node ? (node.panel === center ? { axis: 'x', ratio: 0.7, first: node, second: { panel: key } } : node) : { ...node, first: beside(node.first), second: beside(node.second) });
      tree = center && center !== key && leaves.includes(center) ? beside(tree) : { axis: 'x', ratio: 0.7, first: tree, second: { panel: key } };
      leaves.push(key);
    }
  }
  return blocks || tree !== layout.tree ? { ...layout, ...(blocks ? { blocks } : {}), tree } : layout;
}

/**
 * The saved layout a new conversation or timeline opens in, one for each arrangement by its name (River, 2026-12-07:
 * bring back custom layouts, so a new one is not always the default): kept with the saved layouts, by a saved layout's id.
 */
export type WorkspaceStarts = Readonly<Record<string, string>>;
export function parseWorkspaceStarts(raw: string | null, rows: readonly SavedWorkspace[] = parseWorkspaces(raw)): WorkspaceStarts {
  try {
    const stored = JSON.parse(raw ?? 'null');
    if (stored?.version !== 3 || !stored.starts || typeof stored.starts !== 'object' || Array.isArray(stored.starts)) return {};
    const out: Record<string, string> = {};
    for (const [name, id] of Object.entries(stored.starts as Record<string, unknown>).slice(0, 64)) {
      /* only a saved layout of that arrangement */
      if (NAME.test(name) && typeof id === 'string' && rows.some((row) => row.id === id && row.layout.mode === name)) out[name] = id;
    }
    return out;
  } catch { return {}; }
}

/**
 * Each conversation's own layout of each of a project's timelines (River, 2026-12-07: "剪辑布局是每个会话每个时间线
 * 独立的，而不是全局共享的"): by the page's project (a timeline's own) and the conversation, every arrangement shown
 * there as it was left, with when it was last shown (the oldest let go past MAX_CONTEXTS); and the conversation each
 * project's chat showed last, for the page opened before its chat says which.
 */
export const CONTEXT_LAYOUTS_KEY = 'openfilm.workspace.contexts.v1';
export const MAX_CONTEXTS = 300;
export interface WorkspaceContext { at: number; arrangements: Readonly<Record<string, WorkspaceLayout>> }
export interface ContextLayouts { contexts: Readonly<Record<string, WorkspaceContext>>; conversations: Readonly<Record<string, string>> }
/** A page's place among the contexts: its project (a timeline's own) and the conversation (none: Studio in a browser). */
export const contextKey = (page: string, conversation: string) => `${page}#${conversation}`;
const ID = /^[\w.:-]{1,128}$/;
export function parseContextLayouts(raw: string | null): ContextLayouts {
  const contexts: Record<string, WorkspaceContext> = {}, conversations: Record<string, string> = {};
  try {
    const stored = JSON.parse(raw ?? 'null');
    if (stored?.version !== 1) return { contexts, conversations };
    for (const [key, value] of Object.entries((stored.contexts ?? {}) as Record<string, unknown>).slice(0, MAX_CONTEXTS * 2)) {
      const entry = value as { at?: unknown; arrangements?: unknown } | null;
      if (key.length > 260 || !entry || typeof entry.at !== 'number' || !entry.arrangements || typeof entry.arrangements !== 'object') continue;
      const arrangements: Record<string, WorkspaceLayout> = {};
      for (const [name, layout] of Object.entries(entry.arrangements as Record<string, unknown>).slice(0, 64)) {
        const read = NAME.test(name) ? readWorkspaceLayout(layout) : null;
        if (read?.mode === name) arrangements[name] = read;
      }
      contexts[key] = { at: entry.at, arrangements };
    }
    for (const [project, conversation] of Object.entries((stored.conversations ?? {}) as Record<string, unknown>).slice(0, MAX_CONTEXTS)) {
      if (ID.test(project) && typeof conversation === 'string' && (conversation === '' || ID.test(conversation))) conversations[project] = conversation;
    }
  } catch { /* none kept */ }
  return { contexts, conversations };
}
/** As kept: the contexts shown last, up to MAX_CONTEXTS. */
export function serializeContextLayouts(value: ContextLayouts): string {
  const contexts = Object.entries(value.contexts).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_CONTEXTS);
  const conversations = Object.entries(value.conversations).slice(-MAX_CONTEXTS);
  return JSON.stringify({ version: 1, contexts: Object.fromEntries(contexts), conversations: Object.fromEntries(conversations) });
}

export function parseWorkspaces(raw: string | null): SavedWorkspace[] {
  try {
    const stored = JSON.parse(raw ?? 'null');
    if (stored?.version !== 3 || !Array.isArray(stored.layouts)) return [];
    const result: SavedWorkspace[] = [];
    for (const entry of stored.layouts.slice(0, 100)) {
      if (typeof entry?.id !== 'string' || !entry.id || typeof entry.name !== 'string') continue;
      const id = entry.id.slice(0, 128), name = cleanName(entry.name), layout = readWorkspaceLayout(entry.layout);
      if (name && layout && !result.some(row => row.id === id || row.name.toLocaleLowerCase() === name.toLocaleLowerCase())) result.push({ id, name, layout });
      if (result.length === MAX_WORKSPACES) break;
    }
    return result;
  } catch { return []; }
}
/** The named layouts kept in this browser. */
export const readSavedWorkspaces = (storage: Pick<Storage, 'getItem'>): SavedWorkspace[] => parseWorkspaces(storage.getItem(WORKSPACES_KEY));
/** The saved layouts as kept, with the one each arrangement's new ones open in (`starts`, of those kept only). */
export const serializeWorkspaces = (rows: readonly SavedWorkspace[], starts: WorkspaceStarts = {}) => {
  const layouts = rows.slice(0, MAX_WORKSPACES);
  const kept = Object.entries(starts).filter(([name, id]) => layouts.some((row) => row.id === id && row.layout.mode === name));
  return JSON.stringify({ version: 3, layouts, ...(kept.length ? { starts: Object.fromEntries(kept) } : {}) });
};
/** Whether two arrangements are the same: their trees, and of the workbench's blocks those `spec` declares (the page's fields are the app's, not theirs). */
export function sameWorkspace(a: WorkspaceLayout, b: WorkspaceLayout, spec?: ArrangementSpec): boolean {
  if (a.mode !== b.mode) return false;
  if (JSON.stringify(a.tree) !== JSON.stringify(b.tree)) return false;
  const keys = spec ? spec.blocks.map((block) => block.key) : [...new Set([...Object.keys(a.blocks), ...Object.keys(b.blocks)])];
  return keys.every((key) => JSON.stringify(a.blocks[key] ?? null) === JSON.stringify(b.blocks[key] ?? null));
}
export function keepWorkspace(rows: readonly SavedWorkspace[], entry: SavedWorkspace): SavedWorkspace[] | null {
  const name = cleanName(entry.name), layout = readWorkspaceLayout(entry.layout);
  if (!name || !layout || (!rows.some(row => row.id === entry.id) && rows.length >= MAX_WORKSPACES)) return null;
  if (rows.some(row => row.id !== entry.id && row.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return null;
  const next = { ...entry, name, layout };
  return rows.some(row => row.id === entry.id) ? rows.map(row => row.id === entry.id ? next : row) : [...rows, next];
}
/** The presets an arrangement may have (workspacePresets). */
export type PresetId = 'standard' | 'without' | 'vertical';
/**
 * The arrangements to pick from, of the workbench's own blocks (the chat and the library are the app's, placed from the
 * chat's … menu), three at most (River, 2026-12-12: Cut's are "with the inspector, without it, and vertical"): its own
 * as declared; with blocks beside its main one shown as declared (besideBlocks, the edit's inspector), the same without
 * them (`without`); and with more than one block, the main block a full-height column on the right and the rest beside
 * it, for vertical films (`vertical`, LAYOUT_SHAPES' portrait-right, 剪映's 竖屏创作). Each is a start: rearranged by
 * hand from there (Edit layout) and saved.
 */
export function workspacePresets(spec: ArrangementSpec): Array<{ id: PresetId; layout: WorkspaceLayout }> {
  const standard = defaultWorkspace(spec);
  const beside = besideBlocks(spec);
  const without = beside.length
    ? [{ id: 'without' as const, layout: { ...standard, blocks: { ...standard.blocks, ...Object.fromEntries(beside.map((b) => [b.key, { ...standard.blocks[b.key]!, open: false }])) } } }] : [];
  const vertical = spec.blocks.length > 1 ? [{ id: 'vertical' as const, layout: { ...standard, tree: shapeTree(spec, 'portrait-right') } }] : [];
  return [{ id: 'standard', layout: standard }, ...without, ...vertical];
}
/** The blocks beside the main one that first open (the edit's inspector): what `without` hides, and what names the presets. */
export const besideBlocks = (spec: ArrangementSpec): BlockSpec[] => spec.blocks.filter((b) => (b.edge === 'left' || b.edge === 'right') && b.open);
/** The arrangements in use, by name, as kept (one not kept yet is its default, made once its blocks are known). */
export type WorkspaceProfiles = Readonly<Record<string, WorkspaceLayout>>;
export function readWorkspaceProfiles(storage: Pick<Storage, 'getItem'>): WorkspaceProfiles {
  try {
    const raw = JSON.parse(storage.getItem(CURRENT_WORKSPACE_KEY) ?? 'null');
    if (raw?.version === 3 && raw.arrangements && typeof raw.arrangements === 'object') {
      const out: Record<string, WorkspaceLayout> = {};
      for (const [name, value] of Object.entries(raw.arrangements as Record<string, unknown>).slice(0, 64)) {
        const layout = NAME.test(name) ? readWorkspaceLayout(value) : null;
        if (layout?.mode === name) out[name] = layout;
      }
      return out;
    }
    return {};
  } catch { return {}; }
}
export const serializeProfiles = (profiles: WorkspaceProfiles) => JSON.stringify({ version: 3, arrangements: profiles });

/**
 * The desktop title bar: on macOS the window's own 1px outline over its top, 34px for what is in it (the 14px window
 * controls 10px from the outline and 10px from the line, everything else on the same middle), and its 1px line.
 */
export const DESKTOP_TITLEBAR_HEIGHT = 36;
/** Coordinates are relative to the window, including any chrome reserved on its top and left. */
export interface WorkspaceViewport { width: number; height: number; left?: number; top?: number }

/** The chat's width in the desktop shell, even when computing an inactive workspace's layout. */
export function workspaceChatWidth(width: number, preferred: number, min = 340, studioMin = 640): number {
  return Math.max(Math.min(preferred, width - studioMin), Math.min(min, width));
}

/** Geometry for the independent library. A narrow window temporarily uses the bottom without overwriting its dock. */
export function workspaceGeometry(layout: WorkspaceLayout, viewport: WorkspaceViewport, chatWidth = 0) {
  const origin = viewport.left ?? 0, top = viewport.top ?? 32;
  const width = Math.max(0, viewport.width - origin), height = Math.max(0, viewport.height - top);
  const chat = Math.max(0, Math.min(chatWidth, width));
  const left = layout.chat && layout.chatSide === 'left' ? chat : 0;
  const right = layout.chat && layout.chatSide === 'right' ? chat : 0;
  const room = Math.max(0, width - left - right);
  const requested = layout.libraryDock;
  const dock = (requested === 'left' || requested === 'right') && room < 580 ? 'bottom' : requested;
  const libraryWidth = Math.min(layout.assetsWidth, Math.max(0, room - 320));
  /* room kept for the workbench: more with a block open above or below its main one (the edit's timeline) */
  const workHeight = Object.values(layout.blocks).some((p) => p.open && (p.edge === 'top' || p.edge === 'bottom')) ? 360 : 240;
  const libraryHeight = Math.min(layout.libraryHeight, Math.max(0, height - workHeight));
  const independent = layout.assets && requested !== 'chat' && requested !== 'top';
  const w = dock === 'bottom' ? room : libraryWidth;
  const h = dock === 'bottom' ? libraryHeight : height;
  return {
    dock, responsive: dock !== requested,
    library: { left: origin + (dock === 'right' ? width - right - w : left), top: dock === 'bottom' ? top + height - h : top, width: w, height: h },
    inset: { left: origin + left + (independent && dock === 'left' ? w + 1 : 0), right: right + (independent && dock === 'right' ? w + 1 : 0), bottom: independent && dock === 'bottom' ? h + 1 : 0 },
  };
}

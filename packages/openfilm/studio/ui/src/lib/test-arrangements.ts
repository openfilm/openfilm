/** For the tests: the arrangements of OpenFilm's own plugins, read from their plugin.json as Studio reads them. */
import { readFileSync } from 'node:fs';
import { readBlocks } from '../../../../src/plugin-blocks.mjs';
import { arrangementSpecs } from './blocks.ts';
import { defaultWorkspace, type ArrangementSpec } from './workspaces.ts';

const manifest = (id: string) => (JSON.parse(readFileSync(new URL(`../../../../../../plugins/${id}/plugin.json`, import.meta.url), 'utf8')) as { extensions: { 'dev.openfilm': { workbench: string; blocks?: unknown } } }).extensions['dev.openfilm'];
export const SPECS = arrangementSpecs(['cut', 'canvas'].map((id) => { const m = manifest(id); return { workbench: m.workbench, blocks: readBlocks(m.blocks) }; }));
/** The cut's (called EDIT here, as the tests named it when the cut was the edit). */
export const EDIT: ArrangementSpec = SPECS.get('cut')!;
export const CANVAS: ArrangementSpec = SPECS.get('canvas')!;
export const DEFAULT_WORKSPACE = defaultWorkspace(EDIT);
export const DEFAULT_CANVAS_WORKSPACE = defaultWorkspace(CANVAS);
/** The cut's arrangement as earlier versions kept it (when the cut was called the edit), its panes as fields of their own. */
export const OLDER_EDIT = {
  mode: 'edit', tree: null, assets: false, layers: false, timeline: true, inspector: true, chat: true, libraryDock: 'chat', chatSide: 'left', layersSide: 'left',
  inspectorSide: 'right', timelineEdge: 'bottom', assetsWidth: 320, libraryHeight: 280, layersWidth: 240, inspectorWidth: 360, timelineHeight: null, chatWidth: 420,
} as const;
export const OLDER_CANVAS = { ...OLDER_EDIT, mode: 'canvas', timeline: false, inspector: false } as const;

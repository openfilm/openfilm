/**
 * For the tests: two workbenches' arrangements, as Studio reads them from a manifest's `blocks` (the cut's and the
 * canvas's as they were declared when these tests were written: data here, so the layouts are tested with no plugin).
 */
import { readBlocks } from '../../../../src/plugin-blocks.mjs';
import { arrangementSpecs } from './blocks.ts';
import { defaultWorkspace, type ArrangementSpec } from './workspaces.ts';

const MANIFESTS: Record<string, { workbench: string; blocks?: unknown }> = {"cut": {"workbench": "cut", "blocks": [{"id": "layers", "title": {"en": "Layers", "zh-CN": "图层", "ja": "レイヤー", "ko": "레이어", "es": "Capas"}, "edge": "left", "size": 240, "open": false, "min": [160, 120], "range": [180, 600]}, {"id": "viewer", "title": {"en": "Viewer", "zh-CN": "预览", "ja": "プレビュー", "ko": "미리보기", "es": "Visor"}, "edge": "center", "min": [240, 220]}, {"id": "inspector", "title": {"en": "Inspector", "zh-CN": "检查器", "ja": "インスペクター", "ko": "인스펙터", "es": "Inspector"}, "edge": "right", "size": 360, "min": [240, 180], "range": [280, 800]}, {"id": "timeline", "title": {"en": "Timeline", "zh-CN": "时间轴", "ja": "タイムライン", "ko": "타임라인", "es": "Línea de tiempo"}, "edge": "bottom", "min": [240, 104], "range": [104, 1600]}]}, "canvas": {"workbench": "canvas", "blocks": [{"id": "canvas", "title": {"en": "Canvas", "zh-CN": "画布", "ja": "キャンバス", "ko": "캔버스", "es": "Lienzo"}, "edge": "center", "min": [240, 220]}]}};
const manifest = (id: string) => MANIFESTS[id]!;
export const SPECS = arrangementSpecs(['cut', 'canvas'].map((id) => { const m = manifest(id); return { workbench: m.workbench, blocks: readBlocks(m.blocks) }; }));
/** The cut's (called EDIT here, as the tests named it when the cut was the edit). */
export const EDIT: ArrangementSpec = SPECS.get('cut')!;
export const CANVAS: ArrangementSpec = SPECS.get('canvas')!;
export const DEFAULT_WORKSPACE = defaultWorkspace(EDIT);
export const DEFAULT_CANVAS_WORKSPACE = defaultWorkspace(CANVAS);

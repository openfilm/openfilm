/**
 * A video clip's color in the inspector, a page for each way of changing it:
 *
 *   Filter   the library's filters, each drawn on the clip's own picture, with how strong the one worn is; and a LUT;
 *            over them the person's own presets (ColorPresets)
 *   Basic    what is worked out from the picture itself (ColorMeasured): Auto, and a match to another picture; then the
 *            sliders in three groups: color (temperature, tint, saturation, vibrance), light (exposure, contrast,
 *            highlights, shadows, whites, blacks, brilliance) and effects (sharpness, clarity, grain, fade, vignette)
 *   HSL      hue, saturation and lightness, one color or several moved together
 *   Curves   the tone curve, of all three channels or of one
 *   Wheels   shadows, midtones, highlights and the whole picture, each pushed toward a color: the primary ones (lift,
 *            gamma, gain, each on all of the picture) or the log ones (each on its own part of it)
 *   Board    the same four parts of the picture on one field (ColorBoardPage): the color, the saturation, the brightness
 *
 * A clip may have several layers of it, one over another (ColorLayers): each has all of the pages but the filter's for
 * itself, on what the ones before it make of the picture, with keyframes, a finish and a place of its own (ColorPlace:
 * the part of the picture, and the colors, it works on).
 *
 * All of it but the effects' finish (declarations of the clip's own style: PictureSections) is files of the project
 * (lib/clip-color): the clip's own layer, and a filter's file at the end of its chain; so the film plays and exports them at the footage's own depth, the color workbench shows the same grade with
 * the rest of a colorist's tools, and an agent's change shows here at once. Dragging shows the grade on the picture as
 * it goes; letting go writes it, one step of the undo. Several clips picked: each slider moves each clip's own from
 * where it is. What is for the whole page is at its foot: put back as it was, saved as a preset, on every clip of the
 * film.
 *
 * Every number of it (a slider, a wheel, a curve, how strong the filter and the LUT are, the finish) may move by
 * keyframes (lib/color-keys), each with its own mark: what moves is seen, and changed, where the playhead is.
 */
import { gradeZh } from '../i18n/grading.zh-CN.ts';
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Ban, BookmarkPlus, ClipboardPaste, CopyCheck, Plus, RotateCcw, SlidersHorizontal, ChevronRight, X } from 'lucide-react';
import { useLanguage, useLibraryAdded, useLibraryIndex, type useT } from 'openfilm/studio/react';
import { PLAIN, inLibrary, libraryUrl, nameOf, setAdded, useColorPresets, type LibraryItem } from 'openfilm/studio';
import { declared, filterNamed, FINISH_KEYS, inLayer, packToAdd, withDeclarations, type FinishKey, type Motion } from '@openfilm/film/page';
import {
  ADJUST_KEYS, ADJUST_RANGE, addLayer, afterDrop, clipFilter, clipLut, colorPaths, copyWrite, dropLayer, filterWrite, finishOf, freeLayer, layerNumbers, layerOff, layerStyleOf, layerWrite, lit, offWrite, LUT_FULL, lutAmountWrite, lutName, lutParts, lutWrite, orderLayers, readLut, wornPath, thenWrite, withFinish, curvePart, LINE_OF,
  type AdjustKey, type ColorClip, type ColorText, type ColorWrite, type LutAmount,
} from '../lib/clip-color';
import type { ClipKeys, ClipsKeys } from '../lib/clip-keys';
import {
  atLayer, colorProp, colorPropsOf, editLayer, editLayerAll, editNumber, isLayerProp, keyedAt, keysOf, layerAt, markColor, movesOf, numbersAt, relayered, withColorKeysOf, withoutKeysOf,  type ColorProp, type LayerChange, type LayerEdit,
} from '../lib/color-keys';
import { layerId as idOf, momentWrite, together, withMotions } from '../lib/color-moment';
import { STANDARD, readColorTexts, useColorFiles, type ColorHost } from '../lib/color-files';
import { legacyLutDigest, resolveLutOriginal } from '../lib/lut-original.mjs';
import type { ColorAssistSnapshot, ColorAssistStore } from '../lib/color-assist';
import { ColorCompareBar, LookPresetPanel } from './look-preset-panel';
import { ColorReadouts } from './color-health-card';
import { useLumaHistogram } from './color-scopes-card';
import { LocalColor } from './LocalColor';
import { ColorMatchCard } from './color-match-card';
import { MIXED } from '../lib/mixed';
import type { Look } from '../lib/look';
import { inspectorPlace, type InspectorPage } from '../lib/inspector-sections';
import { InspectorWorkspaceContext, requestInspectorSection, useSectionShown } from './InspectorWorkspace';
import {
  BALANCE_OP, HSL_COLORS, MATCH_OP, PLAIN_CURVE, PRIMARY_ZONES, RGB_CURVES, ZONES, ZONE_LIMIT, adjustOf, curvesOf, hslOf, measuredOf, newCtf, primaryWheelsOf, setOp, wheelsOf, withAdjust, withCurves, withHsl, withoutMeasured, withPrimaryWheels, withWheels, withZoneSaturation, zoneSaturationOf, HUE_CURVES, HUE_OP, elementsOf, hueCurvesOf, withHueCurves, type HueCurve,
  type HslBand, type HslColor, type Points, type PrimaryZone, type RgbCurve, type Wheel, type Zone,
} from 'openfilm/color';
import { linkedHslChange, restoreLinkedHsl, type Bands, type HslField } from '../adjust/linked-hsl';
import { CurveEditor } from '../adjust/CurveEditor';
import { ColorWheel } from '../adjust/Wheels';
import { editWheel, type WheelLock, type WheelPart } from '../adjust/wheel-drag';
import { overallOf, overallWheel } from '../adjust/overall';
import { BOARD_PARTS, ColorBoardPage } from './ColorBoardPage';
import { ColorLayers } from './ColorLayers';
import { ShotFilterSteps } from './ColorFilterPills';
import { ColorToolNav } from './ColorToolNav';
import styles from './color-controls.module.css';
import { ColorMeasured, measuredWrite } from './ColorMeasured';
import { ColorScopes } from './ColorScopes';
import { ColorPlace, type PlaceStage } from './ColorPlace';
import { ColorExtraTools } from './color-extra-tools';
import { ExposureCheckCard, SelectiveColorPasteDialog, WhiteBalancePickerCard } from './color-batch2-cards';
import { buildWhiteBalanceWrite, whiteBalancePaths } from '../lib/color-wb';
import { ColorPresets, freeName, presetOf } from './ColorPresets';
import { KeyMark, KeyNav } from './KeyframesSection';
import { FinishFields } from './PictureSections';
import { measureAuto, measureEach } from '../lib/measure-color';
import { FieldRow, Note, Section, SectionAction, Segmented, SliderField, Tile, Tiles, fieldStyles, type FieldApply } from './inspector-fields';

type T = ReturnType<typeof useT>;

/** How each slider's number reads: stops for exposure, the rest as they are. */
const UNIT: Partial<Record<AdjustKey, string>> = { exposure: ' EV' };

/** The groups the sliders are shown in, as an editing app's adjust panel has them: color, light, effects. */
const GROUPS: readonly { id: 'color' | 'light' | 'effects'; keys: readonly AdjustKey[] }[] = [
  { id: 'color', keys: ['temperature', 'tint', 'saturation', 'vibrance'] },
  { id: 'light', keys: ['exposure', 'contrast', 'soft-contrast', 'highlights', 'shadows', 'whites', 'blacks', 'brilliance'] },
  { id: 'effects', keys: ['fade'] },
];

function ColorMeterCard({ assist, meter, single, zh }: {
  assist: ColorAssistStore; meter: ColorAssistSnapshot['meter']; single: boolean; zh: boolean;
}) {
  const { active, points, status } = meter;
  const hint = !single ? (zh ? '请选择单个镜头' : 'Select one clip')
    : status === 'paused' ? (zh ? gradeZh.pauseMeter : 'Pause and return to the graded view')
    : status === 'unavailable' ? (zh ? gradeZh.selectedShot : 'Pause on the selected clip')
    : status === 'waiting' ? (zh ? '等候画面…' : 'Waiting for the picture…')
    : (zh ? gradeZh.meterHelp : 'Click to add. Drag to reset the baseline. Points stay in place.');
  const delta = (v: number) => v > 0 ? `+${v}` : String(v);
  return (
    <div data-meter-card="" className="flex flex-col gap-1.5 rounded-[6px] border border-[var(--border)] p-2 text-[11px] text-[var(--text-muted)]">
      <div className="flex items-center gap-2">
        <span className="font-medium text-[var(--text)]">{zh ? '多点测色' : 'Color sampler'}</span>
        <span className="mr-auto tabular-nums">{points.length} / 3</span>
        {points.length ? <button type="button" data-meter-clear="" className="hover:text-[var(--text)]" onClick={() => assist.removeMeterPoint()}>{zh ? '清空测色点' : 'Clear points'}</button> : null}
        <button type="button" data-meter-toggle="" aria-pressed={active} disabled={!single}
          className="rounded-[5px] border border-[var(--border)] bg-[var(--bg-field)] px-2 py-0.5 hover:text-[var(--text)] aria-pressed:border-[var(--accent)] aria-pressed:text-[var(--accent)] disabled:opacity-40"
          onClick={() => assist.setMeterActive(!active)}>
          {active ? (zh ? '退出测色' : 'Stop sampling') : (zh ? '开启测色' : 'Sample colors')}
        </button>
      </div>
      {active || !single ? <span>{hint}</span> : null}
      {active ? points.map(({ id, base, current }) => {
        const value = status === 'ready' ? current : null;
        return (
          <div key={id} data-meter-row={id} className="flex items-center gap-2 border-t border-[var(--border)] pt-1.5 font-mono tabular-nums">
            <b className="text-[var(--text)]">{id}</b>
            <span className="h-5 w-5 shrink-0 rounded border border-white/20" style={{ backgroundColor: value ? `rgb(${value.slice(0, 3).join(',')})` : undefined }} />
            <div className="mr-auto grid flex-1 grid-cols-[1fr_auto] gap-x-1 leading-4">
              <span data-meter-rgb="" className="text-[var(--text)]">RGB {value ? value.slice(0, 3).join(' ') : '—'}</span>
              <span data-meter-y="" className="text-right text-[var(--text)]">{zh ? '亮度' : 'Luma'} {value?.[3] ?? '—'}</span>
              {value ? <><span>Δ {value.slice(0, 3).map((v, i) => delta(v - base[i]!)).join(' ')}</span><span className="text-right">Δ {delta(value[3] - base[3])}</span></> : null}
            </div>
            <button type="button" className="p-1 hover:text-[var(--text)]" aria-label={`${zh ? '移除' : 'Remove'} ${id}`} onClick={() => assist.removeMeterPoint(id)}><X size={13} /></button>
          </div>
        );
      }) : null}
      {active ? <span>{zh ? '镜头预览 0–255 · 5×5 均值 · Rec.709 亮度 · Δ 相对落点时' : 'Clip preview · 0–255 · 5×5 mean · Rec.709 luma · Δ from placement'}</span> : null}
    </div>
  );
}

/** Each color of the HSL page as its dot shows it. */
const HSL_DOT: Record<HslColor, string> = {
  red: '#f0503c', orange: '#f59331', yellow: '#f2d23c', green: '#4cc46a', cyan: '#3fc6c9', blue: '#4f7df2', purple: '#9a5cf0', magenta: '#e04fc8',
};
const HSL_KEYS: readonly (keyof HslBand)[] = ['hue', 'saturation', 'lightness'];
const CHANNEL: Record<RgbCurve, string> = { master: '#e8e8e8', red: '#ff6b5e', green: '#4fd47a', blue: '#5b8cff' };
const PLAIN_WHEEL: Wheel = { r: 1, g: 1, b: 1, m: 1 };
/** How long the pointer rests on a filter before the picture wears it, and how long after it leaves it is taken off (ms). */
const TRY_AFTER = 90;
const MAX_LUT_BYTES = 96 << 20;

const kept = (key: string, fallback: string): string => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* this time only */ } };
/** A layer's text without its operation `name` (no layer yet: an empty one, which is not written). */
const without = (old: string | null, name: string, clip: ColorClip) => (old ? setOp(old, name, null) : newCtf(idOf(clip)));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const emptyWrite = (w: ColorWrite) => !w.styles.length && !w.files.length && !w.motions?.length;

/* ───────────── what moves by keyframes, page by page ───────────── */

const STILL: Motion = {};
const FINISH_PARTS = FINISH_KEYS.map((k): ColorProp => `of-${k}`);
const WHEEL_PARTS = {
  primary: (z: PrimaryZone): ColorProp[] => [colorProp(z)],
  log: (z: Zone): ColorProp[] => [colorProp(`wheel-${z}`), colorProp(LINE_OF[z])],
  overall: (['temperature', 'tint', 'exposure'] as const).map((k) => colorProp(k)),
};
const setParts = (set: 'primary' | 'log'): ColorProp[] => (set === 'log' ? ZONES.flatMap(WHEEL_PARTS.log) : PRIMARY_ZONES.flatMap(WHEEL_PARTS.primary));
/** The finish's sliders, before and after the one the color's own layer has among the effects. */
const FINISH_FIRST: readonly FinishKey[] = ['sharpen', 'clarity', 'grain'], FINISH_LAST: readonly FinishKey[] = ['vignette'];
/** Each page's own, which putting the page back takes away. */
const PAGE_PARTS: Record<'filter' | 'basic' | 'hsl' | 'curves' | 'wheels' | 'board', readonly ColorProp[]> = {
  filter: [colorProp('filter')],
  basic: [...ADJUST_KEYS.map((k) => colorProp(k)), ...FINISH_PARTS],
  hsl: HSL_COLORS.flatMap((c) => HSL_KEYS.map((k) => colorProp(`${c}-${k}`))),
  curves: RGB_CURVES.map((k) => colorProp(curvePart(k))),
  wheels: [...PRIMARY_ZONES.flatMap(WHEEL_PARTS.primary), ...ZONES.flatMap(WHEEL_PARTS.log), ...WHEEL_PARTS.overall],
  board: BOARD_PARTS,
};

/** A box that knows its width: its contents drawn for it. */
function Wide({ children }: { children: (w: number) => React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [w, setW] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return <div ref={ref} className="w-full">{w ? children(w) : null}</div>;
}

/**
 * `look`: the same clips' own style, which their finish is said in; `keys`: one clip's keyframes (or a shot's in pieces,
 * its clips), `each`: several clips', in their order; `place`: what a shape a layer works in is edited on the picture with.
 */
type ColorProps = { clips: readonly ColorClip[]; look: Look; host: ColorHost; t: T; keys?: ClipKeys | null; each?: ClipsKeys | null; place?: PlaceStage };

export function ClipColorSection(props: ColorProps) {
  const workspace = React.useContext(InspectorWorkspaceContext);
  const active = !workspace || workspace.active === inspectorPlace('adjust').tab;
  /* Register the tab immediately, but wait for it to open before requesting each clip's
     grade. Keep the fields mounted across tab changes for the same selection. */
  const selection = JSON.stringify([props.host.projectId, ...props.clips.map((c) => c.id)]);
  const [opened, setOpened] = React.useState<string | null>(null);
  React.useEffect(() => { if (active) setOpened(selection); }, [active, selection]);
  if (active || opened === selection) {
    return (
      <>
        {active && workspace?.above && props.host.scope ? createPortal(<ColorScopes ids={props.clips.map((c) => c.id)} host={props.host} t={props.t} />, workspace.above) : null}
        <ColorFields {...props} page={workspace?.page ?? 'basic'} />
      </>
    );
  }
  return <>{(['filter', 'color-extra', 'color-extra-curves', 'color-measured', 'color-layers', 'adjust', 'hsl', 'curves', 'wheels', 'board'] as const).map((id) => <Section key={id} id={id} title={props.t('plugin.cut.inspector.adjust')} bare>{null}</Section>)}</>;
}

function ColorFields({ clips, look, host, t, page, keys = null, each = null, place = {} }: ColorProps & { page: InspectorPage }) {
  const lang = useLanguage();
  const index = useLibraryIndex();
  const paths = React.useMemo(() => clips.flatMap(colorPaths), [clips]);
  const { text, ready } = useColorFiles(host.projectId, paths);
  /* the LUT each wears, as it was imported */
  const lutPaths = React.useMemo(() => [...new Set(clips.flatMap((c) => { const path = clipLut(c); return path ? [lutParts(path).file] : []; }))], [clips]);
  const lutFiles = useColorFiles(host.projectId, lutPaths);
  // Old capsules need the ledger plus the actual project files. Invalidate the
  // result immediately on a selection, ledger or file change, even mid-read.
  const legacy = clips.flatMap(clip => {
    const path = clipLut(clip);
    return path && legacyLutDigest(path) ? [{ clip, path }] : [];
  });
  const legacyKey = JSON.stringify(legacy);
  // The inspector creates a fresh clips array on each playhead tick.
  const request = React.useMemo(() => ({ legacy, project: host.projectId, entries: host.lutEntries }),
    [legacyKey, host.projectId, host.lutEntries, lutFiles.text]); // eslint-disable-line react-hooks/exhaustive-deps
  type Recovered = Map<string, ReturnType<typeof lutParts> | null>;
  const [recovery, setRecovery] = React.useState<{ request: typeof request; byId: Recovered }>();
  React.useEffect(() => {
    if (!request.legacy.length) return;
    let cancelled = false;
    const read = async (path: string) => (await readColorTexts(request.project, [path]))(path);
    void Promise.all(request.legacy.map(async ({ clip, path }) => {
      const original = await resolveLutOriginal(path, read, clip, request.entries).catch(() => null);
      return [clip.id, original] as const;
    })).then(pairs => {
      if (!cancelled) setRecovery({ request, byId: new Map(pairs) });
    });
    return () => { cancelled = true; };
  }, [request]);
  const recovered = recovery?.request === request ? recovery.byId : null;
  const originalOf = (path: string, clip: ColorClip) => legacyLutDigest(path) ? recovered?.get(clip.id) ?? null : lutParts(path);
  const basicShown = useSectionShown('adjust');
  const filterShown = useSectionShown('filter');
  const zh = lang.startsWith('zh');
  const comparison = React.useSyncExternalStore(host.compare.subscribe, host.compare.getSnapshot);
  const assistSnap = React.useSyncExternalStore(
    host.assist ? host.assist.subscribe : () => () => {},
    host.assist ? host.assist.getSnapshot : () => null,
  );
  const ids = React.useMemo(() => clips.map((c) => c.id), [clips]);
  const first = clips[0]!;
  const [why, setWhy] = React.useState<string | null>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  const [importingLut, setImportingLut] = React.useState(false);
  const [selectiveOpen, setSelectiveOpen] = React.useState(false);
  const lutInput = React.useRef<HTMLInputElement>(null);
  /* which of their layers is in hand: the first, until another is picked */
  const [picked, setPicked] = React.useState(1);
  React.useEffect(() => { setSaid(null); setWhy(null); setPicked(1); setSelectiveOpen(false); }, [ids.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
  const numbers = React.useMemo(() => [...new Set(clips.flatMap(layerNumbers))], [clips]);
  const number = numbers.includes(picked) ? picked : 1;
  const idIn = (c: ColorClip) => idOf(c, number);
  const outAt = (n: number) => clips.some((c) => layerOff(c, text, n));
  const out = outAt(number);

  const common = <V,>(fn: (c: ColorClip) => V): V | typeof MIXED => {
    const value = fn(first);
    for (let i = 1; i < clips.length; i++) {
      const next = fn(clips[i]!);
      if (next !== value && !same(next, value)) return MIXED;
    }
    return value;
  };

  /* ── what moves by keyframes: seen, and changed, where the playhead is ── */
  const motions = keys ? clips.map(() => keys.motion) : each?.motions ?? clips.map(() => STILL);
  const at = keys?.at ?? null, frame = keys?.frame ?? 0;
  const motionOf = (c: ColorClip) => motions[clips.indexOf(c)] ?? STILL;
  /* the pages name the parts as the first layer's; these are the same of the layer in hand */
  const here = (parts: readonly ColorProp[]) => parts.map((p) => atLayer(p, number));
  const moves = (parts: readonly ColorProp[]) => motions.some((m) => movesOf(m, here(parts)));
  /* one that moves cannot be changed while the playhead is off the clip, nor what is in a layer put out */
  const held = (parts: readonly ColorProp[]) => (out && parts.some(isLayerProp)) || Boolean(keys && keys.at == null && moves(parts));
  /* each clip's layer in hand as it is there (what its file says of the parts that stand) */
  const moment = at == null ? 0 : Math.round(at * 1000) / 1000;
  const motionKey = motions.some((m) => colorPropsOf(m).length) ? JSON.stringify(motions) : '';
  const layers = React.useMemo(() => clips.map((c, i) => layerAt(lit(text(wornPath(c, number)) ?? null), motions[i] ?? STILL, moment, idIn(c), number)), [clips, text, number, motionKey, motionKey && moment]); // eslint-disable-line react-hooks/exhaustive-deps
  const own = (c: ColorClip) => layers[clips.indexOf(c)] ?? null;

  const show = (w: ColorWrite | null) => { if (w) host.preview(momentWrite(w, clips, motionOf, (c) => at ?? host.at?.(c.id) ?? 0, lutFiles.text, filterFor, STANDARD), ids); };
  const revert = () => host.preview(null, ids);
  const write = async (w: ColorWrite | null) => {
    if (!w || emptyWrite(w)) { revert(); return false; }
    setWhy(null); setSaid(null);
    const failed = await host.commit(w, 'plugin.cut.history.stepColor');
    if (failed) { host.preview(null, ids); setWhy(failed); }
    return !failed;
  };
  const ownWrite = (clip: ColorClip, motion: Motion, next: LayerEdit): ColorWrite => {
    const layer = layerWrite([clip], text, 'own', () => next.layer, STANDARD, number);
    // An unchanged layer can carry the inspector's empty CSS string. Only write actual edits.
    if (!layer.base) layer.styles = [];
    if (next.motion !== motion && !same(next.motion, motion)) layer.motions = [{ id: clip.id, motion: next.motion }];
    return layer;
  };
  /** Each clip's own layer changed by `edit` (given its text as it is where the playhead is), what moves of it by a keyframe there; null: it cannot be, just now. */
  const onOwn = (edit: (old: string | null, clip: ColorClip) => string, said?: LayerChange['said']): ColorWrite | null => together(clips.map((clip, i) => {
    const had = text(wornPath(clip, number)) ?? null, motion = motions[i] ?? STILL;
    const change: LayerChange = { edit: (old) => edit(old, clip), ...(said ? { said } : {}) };
    const next = keys ? editLayer(had, motion, at, frame, change, idIn(clip), number) : editLayerAll(had, motion, change, idIn(clip), number);
    return next && ownWrite(clip, motion, next);
  }));
  /** Each clip's file itself changed, whatever moves. */
  const onFile = (edit: (old: string | null, clip: ColorClip) => string) => layerWrite(clips, text, 'own', edit, STANDARD, number);
  /** How strong each clip's filter or LUT is changed: by a keyframe where it moves, else by `still`. */
  const onStrength = (part: 'filter' | 'lut', apply: FieldApply, still: (clip: ColorClip) => ColorWrite): ColorWrite | null => together(clips.map((clip, i) => {
    const motion = motions[i] ?? STILL, prop = colorProp(part);
    if (!movesOf(motion, [prop])) return still(clip);
    const next = editNumber(motion, prop, keys ? at : 'all', frame, (v) => Math.max(0, Math.min(100, Math.round(apply(v)))));
    return next && { styles: [], files: [], motions: [{ id: clip.id, motion: next }] };
  }));

  /* a row's keyframe mark, and a head's for all of its rows */
  const press = (parts: readonly ColorProp[]) => {
    if (!keys || at == null || !ready || (out && parts.some(isLayerProp)) || (parts.includes('color-lut') && !lutReady)) return;
    void write(together(clips.map((clip) => {
      const worn = clipFilter(clip), lut = clipLut(clip), finish = finishOf(clip, number);
      const m = markColor({
        text: text(wornPath(clip, number)) ?? null, finish: Object.fromEntries(Object.entries(finish).map(([k, v]) => [k.slice(2), Number(v ?? 0) || 0])),
        filter: worn ? Math.round(worn.amount * 100) : 100, lut: lut ? originalOf(lut, clip)?.strength ?? 100 : 100,
      }, keys.motion, here(parts), at, frame, idIn(clip));
      let w: ColorWrite = m.layer == null ? { styles: [], files: [] } : layerWrite([clip], text, 'own', () => m.layer!, STANDARD, number);
      if (m.finish) {
        const set = Object.fromEntries(Object.entries(m.finish).map(([k, v]) => [`--${k}`, v ? String(Math.round(v * 100) / 100) : null]));
        w = thenWrite(w, [clip], text, ([c]) => ({ files: [], styles: [{ id: c!.id, style: withDeclarations(c!.style ?? '', set) || null }] }));
      }
      const grade = m.filter != null && worn ? filterFor(worn.slug) : null;
      if (m.filter != null && grade) w = thenWrite(w, [clip], text, (c, read) => filterWrite(c, read, grade, m.filter! / 100, STANDARD));
      if (m.lut != null) w = thenWrite(w, [clip], lutFiles.text, (c, read) => lutAmountWrite(c, read, (now) => ({ ...now, strength: m.lut! }), originalOf));
      return { ...w, motions: [{ id: clip.id, motion: m.motion }] };
    })));
  };
  const mark = (parts: readonly ColorProp[]) => (keys ? (
    <KeyMark t={t} keys={keysOf(keys.motion, here(parts))} on={at != null} at={at ?? 0} frame={frame} here={keyedAt(keys.motion, here(parts), at, frame)} onDiamond={() => press(parts)} />
  ) : undefined);
  const nav = (parts: readonly ColorProp[]) => (keys ? (
    <KeyNav t={t} keys={keysOf(keys.motion, here(parts))} on={at != null} at={at ?? 0} frame={frame} here={keyedAt(keys.motion, here(parts), at, frame)}
      label={t(parts.length > 1 ? 'plugin.cut.inspector.colorKeyAll' : 'plugin.cut.inspector.keyAdd')} onDiamond={() => press(parts)} onSeek={keys.onSeek} />
  ) : undefined);

  /* ── basic: the sliders ── */
  /* All sliders read the same adjustment. Parse each clip once, even on a large selection. */
  const values = React.useMemo(() => layers.map(adjustOf), [layers]);
  const slider = (key: AdjustKey, name?: string) => {
    const r = ADJUST_RANGE[key], part = colorProp(key), keyed = mark([part]);
    const change = (apply: FieldApply) => onOwn((old, clip) => withAdjust(old, { [key]: Math.min(r.max, Math.max(r.min, Math.round(apply(adjustOf(old)[key]) / r.step) * r.step)) }, idIn(clip)));
    const firstValue = values[0]![key];
    const v = values.every((a) => a[key] === firstValue) ? firstValue : MIXED;
    return (
      <SliderField key={key} label={name ?? t(`plugin.cut.inspector.colorKeys.${key}`)} row={atLayer(part, number)} {...(keyed ? { nav: keyed } : {})} value={ready ? v : undefined} min={r.min} max={r.max} step={r.step} neutral={0}
        unit={UNIT[key] ?? ''} disabled={!ready || held([part])}
        onPreview={(_, apply) => show(change(apply))} onCommit={(_, apply) => { void write(change(apply)); }} onRevert={revert} />
    );
  };

  /* the saturation of the dark, the middle or the bright part alone (the board's) */
  const saturationAt = (z: Zone, apply: FieldApply) => onOwn((old, clip) => withZoneSaturation(old, { [z]: Math.max(-100, Math.min(100, Math.round(apply(zoneSaturationOf(old)[z])))) }, idIn(clip)));
  const saturationSlider = (z: Zone, name: string) => {
    const part = colorProp(`saturation-${z}`), keyed = mark([part]);
    return (
      <SliderField label={name} row={atLayer(part, number)} {...(keyed ? { nav: keyed } : {})} value={ready ? common((c) => zoneSaturationOf(own(c))[z]) : undefined} min={-100} max={100} neutral={0} disabled={!ready || held([part])}
        onPreview={(_, apply) => show(saturationAt(z, apply))} onCommit={(_, apply) => { void write(saturationAt(z, apply)); }} onRevert={revert} />
    );
  };

  /* ── filter: the library's, when they all wear the same one ── */
  const filters = React.useMemo(() => (index?.items ?? []).filter((i) => i.grade), [index]);
  const worn = common((c) => { const f = clipFilter(c); return f ? { slug: f.slug, amount: f.amount } : null; });
  const item = worn && worn !== MIXED ? filterNamed(worn.slug, filters) ?? undefined : undefined;
  const filterFor = (slug: string) => { const f = filterNamed(slug, filters); return f?.grade ? { id: f.id, title: nameOf(f.name, 'en'), grade: f.grade } : null; };
  /* how strong it is worn: as its keyframes say where the playhead is, else as its file is named */
  const strengthOf = (c: ColorClip) => { const now = numbersAt(motionOf(c), 'color-filter', moment); return now ? Math.round(now[0]!) : Math.round((clipFilter(c)?.amount ?? 1) * 100); };
  const amount = worn && worn !== MIXED ? strengthOf(first) / 100 : 1;
  /* those of the packs in the library, and the one worn whatever pack it is of */
  const added = useLibraryAdded();
  const offered = filters.filter((i) => inLibrary(i, added) || i === item);
  const morePack = offered.length ? null : packToAdd(filters, (i) => inLibrary(i, added));
  const picture = host.picture?.(clips.map((c) => c.id)) ?? null;
  /* one whose strength moves has the whole of the filter in its file; taken off, its keyframes go with it */
  const filterOf = (id: string, k: number): ColorWrite => {
    const f = filters.find((i) => i.id === id), grade = f?.grade ? { id: f.id, title: nameOf(f.name, 'en'), grade: f.grade } : null;
    const w = together(clips.map((c) => filterWrite([c], text, grade, grade && movesOf(motionOf(c), ['color-filter']) ? 1 : k, STANDARD)))!;
    return grade ? w : withMotions(w, clips, motionOf, (m) => withoutKeysOf(m, ['color-filter']));
  };
  /* the one pointed at is worn on the picture, a moment after the pointer came to rest on it */
  const trying = React.useRef<number | undefined>(undefined);
  const tryOn = (id: string | null) => {
    window.clearTimeout(trying.current);
    trying.current = window.setTimeout(() => { if (id == null) revert(); else show(filterOf(id, amount || 1)); }, TRY_AFTER);
  };
  React.useEffect(() => () => window.clearTimeout(trying.current), []);
  const wear = (id: string) => { window.clearTimeout(trying.current); void write(filterOf(id, amount || 1)); };
  const strength = (apply: FieldApply) => onStrength('filter', apply, (c) => {
    const f = clipFilter(c), grade = f ? filterFor(f.slug) : null;
    return f && grade ? filterWrite([c], text, grade, Math.max(0, Math.min(100, Math.round(apply(f.amount * 100)))) / 100, STANDARD) : { styles: [], files: [] };
  });

  /* the LUT they wear, as it was imported (however strong each wears it) */
  const appliedLut = common((c) => { const path = clipLut(c); return path ? originalOf(path, c)?.file ?? path : null; });
  const importLut = async (file: File) => {
    setWhy(null);
    setSaid(null);
    if (!/\.cube$/i.test(file.name)) { setWhy(t('plugin.cut.inspector.lutInvalid')); return; }
    if (file.size > MAX_LUT_BYTES) { setWhy(t('plugin.cut.inspector.lutTooLarge')); return; }
    setImportingLut(true);
    try {
      const lut = await readLut(file);
      const next = lutWrite(clips, lut);
      const existing = await readColorTexts(host.projectId, [lut.path]);
      if (existing(lut.path) === lut.text) next.files = [];
      if (next.styles.length || next.files.length) await write(next);
    } catch { setWhy(t('plugin.cut.inspector.lutInvalid')); }
    finally { setImportingLut(false); }
  };
  /* how strong it is worn, and how far it leaves skin alone: a file made from the imported one (lib/clip-color lutAt) */
  const allWearLut = clips.every(clipLut);
  const lutReady = allWearLut && clips.every(c => {
    const original = originalOf(clipLut(c)!, c);
    return original && lutFiles.text(original.file) != null;
  });
  const missingOriginal = legacy.some(({ clip }) => recovered?.get(clip.id) === null) ? (
    <Note role="status">{lang.startsWith('zh')
      ? gradeZh.originalUnavailable
      : 'The original LUT is missing. The baked look still plays, but strength and skin protection cannot be adjusted.'}</Note>
  ) : null;
  const lutSlider = (key: keyof LutAmount, label: string, title?: string) => {
    const still = (apply: FieldApply) => (c: ColorClip) => lutAmountWrite([c], lutFiles.text, (now) => ({ ...now, [key]: Math.max(0, Math.min(100, Math.round(apply(now[key])))) }), originalOf);
    const change = (apply: FieldApply) => !lutReady ? null : key === 'strength' ? onStrength('lut', apply, still(apply)) : together(clips.map(still(apply)));
    const keyed = lutReady && key === 'strength' ? mark(['color-lut']) : undefined;
    const worn = (c: ColorClip) => { const now = key === 'strength' ? numbersAt(motionOf(c), 'color-lut', moment) : null; return now ? Math.round(now[0]!) : originalOf(clipLut(c)!, c)?.[key]; };
    return (
      <SliderField label={label} {...(title ? { title } : {})} {...(key === 'strength' ? { row: 'color-lut' } : {})} {...(keyed ? { nav: keyed } : {})} value={common(worn)} min={0} max={100} neutral={0} reset={LUT_FULL[key]} unit="%"
        disabled={!lutReady || (key === 'strength' && held(['color-lut']))}
        onPreview={(_, apply) => show(change(apply))} onCommit={(_, apply) => { void write(change(apply)); }} onRevert={revert} />
    );
  };

  /* ── HSL ── */
  const [color, setColorState] = React.useState<HslColor>(() => { const c = kept('openfilm.inspector.hslColor', 'red') as HslColor; return HSL_COLORS.includes(c) ? c : 'red'; });
  const setColor = (c: HslColor) => { setColorState(c); keep('openfilm.inspector.hslColor', c); };
  const hslLayers = page === 'hsl' ? layers.map(hslOf) : [];
  const bands = !hslLayers.length || hslLayers.includes(null) ? null : common(c => hslLayers[clips.indexOf(c)]!);
  const current = hslLayers as Bands[]; // The controls are hidden if any layer is custom.
  const scope = page === 'hsl' ? JSON.stringify([host.projectId, ids, at]) : '';
  const [link, setLink] = React.useState<{
    selected: HslColor[]; anchor: HslBand; original: Bands[]; motion: readonly Motion[]; fields: HslField[];
  } | null>(null);
  const [feedback, setFeedback] = React.useState<{ key: keyof HslBand; note: string; position?: number; preview?: boolean } | null>(null);
  const hslKey = feedback?.key ?? 'saturation';
  const unlink = () => { setLink(null); setFeedback(null); };
  React.useLayoutEffect(unlink, [scope]);
  const namedColor = (c: HslColor) => t(`plugin.cut.inspector.hslColors.${c}`);
  const toggleLink = () => {
    if (link) { setColor(link.selected[0]!); unlink(); return; }
    const original = clips.map(c => hslOf(text(wornPath(c, number)) ?? null));
    if (original.some(b => !b)) return;
    setLink({ selected: [color], anchor: current[0]![color], original: original as Bands[], motion: motions, fields: [] });
    setFeedback(null);
  };
  const pickBand = (c: HslColor) => {
    if (!link) { setColor(c); return; }
    const selected = link.selected.includes(c) ? link.selected.filter(b => b !== c) : [...link.selected, c];
    if (!selected.length) { setFeedback({ key: hslKey, note: zh ? '至少保留一个色系，或关闭联调。' : 'Keep one color selected or turn off linking.' }); return; }
    setFeedback(null);
    setLink({ ...link, selected, anchor: current[0]![selected[0]!] });
  };
  const restoreBands = async () => {
    if (!link) return;
    const restored = together(clips.map((clip, i) => {
      const was = motions[i] ?? STILL;
      const { patch, motion } = restoreLinkedHsl(link.fields, link.original[i]!, link.motion[i]!, was);
      const layer = withHsl(text(wornPath(clip, number), clip.id) ?? null, patch, idIn(clip));
      return ownWrite(clip, was, { layer, motion });
    }))!;
    if (emptyWrite(restored) || await write(restored)) unlink();
  };
  const offset = (k: keyof HslBand) => link ? Math.round((current[0]![link.selected[0]!][k] - link.anchor[k]) * 10) / 10 : 0;
  const previewOffset = feedback?.preview ? feedback.position : undefined;
  const hslNote = feedback && (feedback.preview || feedback.position == null || (bands && feedback.position === offset(hslKey))) ? feedback.note : '';
  const adjustLinked = (key: keyof HslBand, value: number, commit: boolean) => {
    if (!link) return;
    const start = offset(key), requested = Math.round(value) - start;
    const change = linkedHslChange(current, link.selected, key, requested, keys ? undefined : motions);
    const { delta, limit } = change;
    const note = limit && requested ? (zh ? `${namedColor(limit)}已到${requested > 0 ? '上限 +100' : '下限 −100'}，整组同步停下。` : `${namedColor(limit)} reached ${requested > 0 ? '+100' : '−100'}. The group stopped together.`) : '';
    setFeedback({ key, note, position: Math.round((start + delta) * 10) / 10, preview: !commit });
    if (!delta) { revert(); return; }
    const result = onOwn((old, clip) => change.edit(old, idIn(clip)));
    if (!commit) { show(result); return; }
    const added = link.selected.filter(c => !link.fields.some(f => f.color === c && f.key === key));
    void write(result).then(ok => {
      if (ok && added.length) setLink(now => now?.original === link.original
        ? { ...now, fields: [...now.fields, ...added.map(color => ({ color, key }))] } : now);
    });
  };
  const hslAt = (key: keyof HslBand, apply: FieldApply) => onOwn((old, clip) => withHsl(old, { [color]: { [key]: Math.max(-100, Math.min(100, Math.round(apply(hslOf(old)?.[color][key] ?? 0)))) } }, idIn(clip)));
  const hslPlain = Object.fromEntries(HSL_COLORS.map((c) => [c, { hue: 0, saturation: 0, lightness: 0 }]));

  /* ── curves and wheels: the first clip's, written to all of those picked ── */
  const [curveFamily, setCurveFamily] = React.useState<'rgb' | 'hue'>('rgb');
  const [hueKind, setHueKind] = React.useState<HueCurve>('hueSat');
  const lumaHist = useLumaHistogram(host, first.id, page === 'curves' && curveFamily === 'rgb');
  const hueCurveAt = (p: Points) => onOwn((old, clip) => withHueCurves(old, { [hueKind]: p }, idIn(clip)));
  const [channel, setChannelState] = React.useState<RgbCurve>(() => { const c = kept('openfilm.inspector.curve', 'master') as RgbCurve; return RGB_CURVES.includes(c) ? c : 'master'; });
  const setChannel = (c: string) => { setChannelState(c as RgbCurve); keep('openfilm.inspector.curve', c); };
  const curvePoints = (k: RgbCurve): Points => {
    const now = numbersAt(motions[0]!, colorProp(curvePart(k), number), moment);
    return now ? Array.from({ length: now.length / 2 }, (_, i) => [now[2 * i]!, now[2 * i + 1]!]) : curvesOf(own(first))[k];
  };
  const curveAt = (k: RgbCurve, p: Points) => onOwn((old, clip) => withCurves(old, { [k]: p }, idIn(clip)), { [curvePart(k)]: p.flat() });
  const [wheelSet, setWheelSetState] = React.useState<'primary' | 'log'>(() => (kept('openfilm.inspector.wheels', 'primary') === 'log' ? 'log' : 'primary'));
  const setWheelSet = (v: string) => { const set = v === 'log' ? 'log' : 'primary'; setWheelSetState(set); keep('openfilm.inspector.wheels', set); };
  const wheels = wheelsOf(own(first)), primary = primaryWheelsOf(own(first));
  const moved = (w: Wheel) => !same(w, PLAIN_WHEEL);
  const [wheelLocks, setWheelLocks] = React.useState<Partial<Record<Zone | PrimaryZone, WheelLock>>>({});
  const selectionScope = JSON.stringify([host.projectId, ids]);
  React.useLayoutEffect(() => setWheelLocks({}), [selectionScope]);
  const locksFor = (z: Zone | PrimaryZone) => ({
    mode: wheelLocks[z] ?? 'free', zh,
    change: (mode: WheelLock) => setWheelLocks(was => ({ ...was, [z]: mode })),
  });
  const wheelAt = (z: Zone, w: Wheel, part?: WheelPart) => onOwn((old, clip) => withWheels(old, {
    [z]: part ? editWheel(wheelsOf(old)[z], w, part, wheelLocks[z] ?? 'free') : w,
  }, idIn(clip)));
  const primaryAt = (z: PrimaryZone, w: Wheel, part?: WheelPart) => onOwn((old, clip) => withPrimaryWheels(old, {
    [z]: part ? editWheel(primaryWheelsOf(old)[z], w, part, wheelLocks[z] ?? 'free') : w,
  }, idIn(clip)));
  const firstAdjust = values[0]!;
  const { contrast, 'soft-contrast': soft } = firstAdjust;
  const contrastMoves = moves(['color-contrast', 'color-soft-contrast']);
  const canSwap = ready && !contrastMoves && Boolean(contrast) !== Boolean(soft);
  const assist = host.assist;
  React.useLayoutEffect(() => {
    if (!assist || !basicShown) return;
    assist.syncClip(first.id);
    return () => assist.syncClip(null);
  }, [assist, basicShown, first.id, clips.length]);
  React.useEffect(() => { if (ready) assist?.bumpGrade(); }, [assist, ready, text]);
  React.useLayoutEffect(() => {
    if (!assist || !basicShown || clips.length !== 1) return;
    return assist.registerWbHandler(async (pick) => {
      if (!ready || pick.clipId !== first.id) return;
      const current = () => assist.getSnapshot().wb.clipId === first.id && assist.getSnapshot().wb.active;
      try {
        const read = await readColorTexts(host.projectId, whiteBalancePaths(first));
        if (!current()) return;
        const here = host.at?.(first.id) ?? null;
        if (here == null || host.playhead?.clock.line?.() ||
            (host.playhead && Math.abs(host.playhead.clock.get() - pick.time * 1000) > 1.01) ||
            (at != null && Math.abs(here - at) > frame)) {
          assist.setWbNotice(zh ? gradeZh.movedSample : 'Playhead moved. Sample again.');
          return;
        }
        const result = buildWhiteBalanceWrite(first, read, motionOf(first), at ?? here, frame, pick.rgb, pick.source, STANDARD);
        if (result.blocked) {
          assist.setWbNotice(zh ? gradeZh.pauseSample : 'Pause on the selected clip to sample.');
          return;
        }
        const failed = result.write && await host.commit(result.write, 'plugin.cut.history.stepWhiteBalance');
        if (!current()) return;
        if (failed) { assist.setWbNotice(failed); return; }
        const { temperature, tint, clamped } = result;
        const values = zh ? `色温 ${temperature} · 色调 ${tint}` : `Temperature ${temperature} · Tint ${tint}`;
        const status = result.unchanged ? (zh ? '参数未变' : 'Unchanged') : (zh ? '已校正' : 'Applied');
        const limit = clamped ? (zh ? '，已到调节上限' : ' (range limit)') : '';
        assist.setWbResult({ ...pick, temperature, tint, clamped }, `${status} · ${values}${limit}`, clamped ? 'warn' : 'ok');
      } catch (err) {
        if (current()) assist.setWbNotice(err instanceof Error ? err.message : String(err));
      }
    });
  });
  const wbObservedRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    const pt = assistSnap?.wb.clipId === first.id ? assistSnap.wb.point : null;
    if (!pt) { wbObservedRef.current = null; return; }
    const sig = `${first.id}:${pt.u}:${pt.v}:${pt.temperature}:${pt.tint}`;
    const matches = firstAdjust.temperature === pt.temperature && firstAdjust.tint === pt.tint;
    if (matches) {
      wbObservedRef.current = sig;
    } else if (wbObservedRef.current === sig) {
      wbObservedRef.current = null;
      host.assist?.setWbResult(null, null, '');
    }
  }, [assistSnap?.wb.clipId, assistSnap?.wb.point, first.id, firstAdjust.temperature, firstAdjust.tint, host.assist]);
  const overall = overallWheel(firstAdjust.temperature, firstAdjust.tint, firstAdjust.exposure);
  const overallAt = (w: Wheel, part: WheelPart) => {
    const { temperature, tint, exposure } = overallOf(w);
    const change = part === 'disc' ? { temperature, tint } : { exposure };
    return onOwn((old, clip) => withAdjust(old, change, idIn(clip)));
  };

  /* what puts the page shown back as it was, when there is anything to */
  const huePage = page === 'curves' && curveFamily === 'hue';
  const parts = !huePage && page in PAGE_PARTS ? PAGE_PARTS[page as keyof typeof PAGE_PARTS] : [];
  const moving = moves(parts);
  const still0 = (old: string | null, clip: ColorClip, set: readonly AdjustKey[]) => withAdjust(old, Object.fromEntries(set.map((k) => [k, 0])), idIn(clip));
  const back: ColorWrite | null = !ready || (out && page !== 'filter') ? null
    : page === 'filter' ? (worn ? filterOf('', 1) : null)
    : page === 'board' ? (moving || clips.some((c) => Object.values(wheelsOf(own(c))).some(moved) || Object.values(zoneSaturationOf(own(c))).some(Boolean)) || values.some((v) => v.temperature || v.tint || v.exposure || v.saturation)
      ? onFile((old, clip) => withZoneSaturation(still0(withWheels(old, Object.fromEntries(ZONES.map((z) => [z, PLAIN_WHEEL])), idIn(clip)), clip, ['temperature', 'tint', 'exposure', 'saturation']), { shadows: 0, midtones: 0, highlights: 0 }, idIn(clip))) : null)
    : page === 'basic' ? (moving || values.some((v) => ADJUST_KEYS.some((k) => v[k])) || clips.some((c) => measuredOf(own(c), BALANCE_OP) || measuredOf(own(c), MATCH_OP) || Object.values(finishOf(c, number)).some(Boolean))
      ? withFinish(onFile((old, clip) => withoutMeasured(still0(old, clip, ADJUST_KEYS))), Object.fromEntries(FINISH_KEYS.map((k) => [`--of-${inLayer(k, number)}`, null]))) : null)
    : page === 'hsl' ? (moving || bands === null || bands === MIXED || !same(bands, hslPlain) ? onFile((old, clip) => without(old, 'hsl', clip)) : null)
    : huePage ? (clips.some((c) => elementsOf(own(c) ?? '').some((op) => op.name === HUE_OP)) ? onFile((old, clip) => without(old, HUE_OP, clip)) : null)
    : page === 'curves' ? (moving || clips.some((c) => RGB_CURVES.some((k) => !same(curvesOf(own(c))[k], PLAIN_CURVE[k]))) ? onFile((old, clip) => withCurves(old, Object.fromEntries(RGB_CURVES.map((k) => [k, PLAIN_CURVE[k]])), idIn(clip))) : null)
    : (moving || clips.some((c) => Object.values({ ...wheelsOf(own(c)), ...primaryWheelsOf(own(c)) }).some(moved)) || values.some((v) => v.temperature || v.tint || v.exposure)
      ? onFile((old, clip) => withAdjust(withPrimaryWheels(withWheels(old, Object.fromEntries(ZONES.map((z) => [z, PLAIN_WHEEL])), idIn(clip)), Object.fromEntries(PRIMARY_ZONES.map((z) => [z, PLAIN_WHEEL])), idIn(clip)), { temperature: 0, tint: 0, exposure: 0 }, idIn(clip))) : null);
  /* one more layer over those there are, and the one in hand put out or taken away: what moves of it goes with it */
  const add = async () => { const more = addLayer(clips, text, STANDARD); if (more && await write(more.write)) setPicked(more.number); };
  const drop = async () => {
    const i = numbers.indexOf(number);
    if (await write(withMotions(dropLayer(clips, text, number), clips, motionOf, (m, clip) => relayered(m, afterDrop(clip, number))))) setPicked(numbers[i - 1] ?? 1);
  };
  const reset = back && moving ? withMotions(back, clips, motionOf, (m) => withoutKeysOf(m, here(parts))) : back;

  /* the grade and the finish of the clip in hand on every other video and still of the film, when it has any */
  const others = clips.length === 1 ? (host.clips?.() ?? []).filter((c) => c.id !== first.id) : [];
  const colored = colorPropsOf(motionOf(first));
  const graded = Boolean(declared(first.style ?? '', '--of-lut')) || Object.values(layerStyleOf(first)).some(Boolean) || colored.length > 0;
  const [applying, setApplying] = React.useState(false);
  const applyAll = async () => {
    setApplying(true); setWhy(null); setSaid(null);
    try {
      /* what the others have now is read first: each keeps what was measured of its own picture, and with Auto on the
         clip in hand each is put right by its own */
      const targets = others.map(({ id, style }) => ({ id, style }));
      const source = { id: first.id, style: first.style };
      const now = await readColorTexts(host.projectId, targets.flatMap(colorPaths));
      // If source and target shared a file, the source displayed revision came first.
      const texts: ColorText = Object.assign((path: string) => text.revisions?.has(path) ? text(path) : (now(path) ?? text(path)), {
        revisions: new Map([...now.revisions ?? [], ...text.revisions ?? []]),
      });
      let w = withMotions(withFinish(copyWrite(source, targets, texts, STANDARD), finishOf(first)), targets, (c) => host.motion?.(c.id) ?? STILL, (m) => withColorKeysOf(m, motionOf(first)));
      for (const n of layerNumbers(first)) {
        const auto = measuredOf(lit(text(wornPath(first, n)) ?? null), BALANCE_OP);
        if (!auto) continue;
        const cur = w, given: ColorText = Object.assign((path: string) => cur.files.find((f) => f.path === path)?.text ?? texts(path), { revisions: texts.revisions });
        const of = await measureEach(others, (c) => measureAuto(host, c, n, given));
        w = thenWrite(cur, others, texts, (then, read) => measuredWrite(then, read, BALANCE_OP, (c) => ({ whole: of.get(c.id), strength: auto.strength }), n));
      }
      if (await write(w)) setSaid(t('plugin.cut.inspector.colorApplied').replace('{n}', String(others.length)));
    } catch { setWhy(t('plugin.cut.inspector.measureFailed')); }
    finally { setApplying(false); }
  };

  /* the clip in hand's color kept as a preset, on the Filter page from then on */
  const presets = useColorPresets();
  const [saved, setSaved] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);
  const saveColor = async () => {
    setSaving(true); setWhy(null); setSaid(null);
    try {
      const made = await presetOf(host, first, freeName(t('plugin.cut.videoEffects.myPreset'), presets.presets), { motion: motionOf(first), at: moment, filter: filterFor });
      if (!made) return;
      const { id, name } = await presets.save(made);
      setSaved(id);
      if (page !== 'filter') setSaid(t('plugin.cut.inspector.colorSaved').replace('{name}', name));
    } catch (e) { setWhy(e instanceof Error && e.message ? e.message : t('plugin.cut.inspector.colorPresetFailed')); }
    finally { setSaving(false); }
  };

  const finishMoves = { one: keys, each, mark: (prop: ColorProp) => mark([prop]) };
  const extraLayers = clips.map((c) => lit(text(wornPath(c, 1)) ?? null));
  const lutNow = appliedLut === MIXED ? t('plugin.cut.inspector.lutMixed') : appliedLut ? lutName(appliedLut) : null;

  return (
    <div data-color-fields="" className={styles.color}>
      {basicShown && page === 'basic' ? <ColorToolNav zh={zh} /> : null}
      <Section id="color-layers" title={t('plugin.cut.inspector.colorLayers')} bare>
        {clips.length === 1 && host.shotFilters ? <ShotFilterSteps key={first.id} clipId={first.id} track={host.shotFilters} /> : null}
        {page === 'filter' ? null : (
          <>
            <ColorLayers numbers={numbers} at={number} off={outAt} full={freeLayer(clips) == null} disabled={!ready} onPick={setPicked} onAdd={() => { void add(); }} onOrder={(order) => { void write(orderLayers(clips, text, order, STANDARD)); }} onOff={(off) => { void write(offWrite(clips, text, number, off)); }} onDrop={() => { void drop(); }} t={t} />
            <ColorPlace {...place} clips={clips} number={number} out={out} ready={ready} motions={motions} keys={keys} own={own} onOwn={onOwn} host={host} show={show} write={write} revert={revert} t={t} />
            {out ? <Note role="status">{zh ? (clips.length > 1 ? gradeZh.disabledSelection : gradeZh.disabledLayer) : 'This layer is off on at least one selected clip. Enable it to edit its settings.'}</Note> : null}
            {basicShown ? <ColorCompareBar {...comparison} onMode={host.compare.setMode} t={t} /> : null}
          </>
        )}
      </Section>

      {filterShown && page === 'filter' ? (
        <button type="button" className={styles.openBasic} onClick={() => requestInspectorSection('adjust')}>
          <SlidersHorizontal size={15} aria-hidden />
          <strong>{zh ? '基础调色' : 'Basic grading'}</strong>
          <span>{zh ? gradeZh.basicTools : 'Light, mixer & scopes'}</span>
          <ChevronRight size={14} aria-hidden />
        </button>
      ) : null}
      <ColorPresets clips={clips} motions={motions} text={text} ready={ready} picture={picture} fresh={page === 'filter' ? saved : null} show={show} write={write} revert={revert} t={t} />

      <Section id="filter" title={t('plugin.cut.inspector.filter')} bare={!presets.presets.length}>
        <SliderField label={t('plugin.cut.inspector.filterAmount')} row="color-filter" {...(item && keys ? { nav: mark(['color-filter']) } : {})} value={worn === MIXED ? MIXED : item ? common(strengthOf) : undefined} min={0} max={100} neutral={100} unit="%"
          disabled={!ready || !item || held(['color-filter'])}
          onPreview={(_, apply) => show(strength(apply))} onCommit={(_, apply) => { void write(strength(apply)); }} onRevert={revert} />
        <FieldRow label="LUT" {...(appliedLut ? {
          aux: <SectionAction label={t('plugin.cut.inspector.lutRemove')} disabled={importingLut} onClick={() => { void write(withMotions(lutWrite(clips, null), clips, motionOf, (m) => withoutKeysOf(m, ['color-lut']))); }}><X size={13} /></SectionAction>,
        } : {})}>
          <button type="button" aria-label={t('plugin.cut.inspector.lutImport')} title={lutNow ?? undefined} disabled={importingLut} onClick={() => lutInput.current?.click()} className={fieldStyles.swap}>
            <span className={lutNow ? '' : fieldStyles.none}>{lutNow ?? t('plugin.cut.inspector.filterNone')}</span>
            <em>{t(importingLut ? 'plugin.cut.inspector.lutImporting' : 'plugin.cut.inspector.lutPick')}</em>
          </button>
          <input ref={lutInput} type="file" accept=".cube" hidden onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void importLut(file);
          }} />
        </FieldRow>
        {allWearLut ? (
          <>
            {missingOriginal}
            {lutSlider('strength', t('plugin.cut.inspector.lutStrength'))}
            {lutSlider('skin', t('plugin.cut.inspector.lutSkin'), t('plugin.cut.inspector.lutSkinTip'))}
          </>
        ) : null}
        {page === 'filter' && why ? <Note bad>{why}</Note> : null}
        <div className={fieldStyles.gallery} onMouseLeave={() => tryOn(null)}>
          <Tiles cols={3} ratio={1.5} label={t('plugin.cut.inspector.filter')}>
            <Tile label={t('plugin.cut.inspector.filterNone')} on={!worn} onPick={() => { if (worn) wear(''); }} onHover={(over) => { if (over) tryOn(worn ? '' : null); }} data-filter=""><Ban size={18} strokeWidth={1.4} /></Tile>
            {offered.map((f) => (
              <FilterTile key={f.id} item={f} picture={picture} name={nameOf(f.name, lang)} on={f === item} onPick={() => wear(f.id)} onTry={() => tryOn(f.id)} />
            ))}
          </Tiles>
        </div>
        {morePack ? (
          <button type="button" data-add-filters="" onClick={() => setAdded(morePack, true)} className={fieldStyles.button}>
            <Plus size={14} aria-hidden />{t('plugin.cut.inspector.filterAdd')}
          </button>
        ) : null}
      </Section>

      {GROUPS.map((g, i) => (
        <Section key={g.id} id={i ? `adjust-${g.id}` : 'adjust'} title={t(`plugin.cut.inspector.colorGroups.${g.id}`)} aside={
          <>
            {ready && g.id !== 'effects' ? (
              <span className={styles.summary}>
                {clips.length > 1 ? (zh ? `已选 ${clips.length} 个镜头` : `${clips.length} clips`)
                  : (zh ? '已调 ' : 'Adjusted ') + g.keys.filter(k => values[0]![k] !== 0).length + ' / ' + g.keys.length}
              </span>
            ) : null}
            {nav([...g.keys.map((k) => colorProp(k)), ...(g.id === 'effects' ? FINISH_PARTS : [])])}
          </>
        }>
          {g.id === 'effects' ? <FinishFields look={look} t={t} layer={number} disabled={out} keys={FINISH_FIRST} moves={finishMoves} /> : null}
          {g.keys.map(key => key !== 'soft-contrast' || clips.length !== 1 ? slider(key) : (
            <React.Fragment key={key}>
              {slider(key)}
              <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                <span>{contrastMoves ? (zh ? '关键帧已启用' : 'Keyframed')
                  : contrast && soft ? (zh ? '两项正在叠加' : 'Both applied')
                  : (zh ? gradeZh.rollOff : 'Roll off shadows and highlights')}</span>
                <button type="button" data-contrast-swap="" disabled={!canSwap}
                  className="shrink-0 rounded-[5px] bg-[var(--bg-field)] px-2 py-1 text-[var(--text)] hover:text-[var(--accent)] disabled:opacity-40"
                  onClick={() => void write(onOwn((old, clip) => withAdjust(old, { contrast: soft, 'soft-contrast': contrast }, idIn(clip))))}>
                  {!canSwap ? (zh ? gradeZh.swapStrength : 'Swap strength') : contrast ? (zh ? gradeZh.toSoft : 'Switch to soft') : (zh ? gradeZh.toNormal : 'Switch to normal')}
                </button>
              </div>
            </React.Fragment>
          ))}
          {g.id === 'color' || g.id === 'light' ? (
            <div className={styles.tip}>
              <span>{zh ? gradeZh.dragNumber : 'Drag a number · Double-click a slider to reset'}</span>
              <span>{zh ? '↑ ↓ 步进 · Shift ×10 · 回车确认 · Esc 取消' : '↑ ↓ Step · Shift ×10 · Enter apply · Esc cancel'}</span>
            </div>
          ) : null}
          {g.id === 'color' ? (
            <WhiteBalancePickerCard
              host={host}
              clipId={first.id}
              clipCount={clips.length}
              disabled={!ready || held(['color-temperature', 'color-tint'])}
              ungraded={comparison.mode === 'off'}
              zh={zh}
            />
          ) : null}
          {g.id === 'light' ? (
            <ExposureCheckCard
              host={host}
              clipCount={clips.length}
              ungraded={comparison.mode === 'off'}
              zh={zh}
            />
          ) : null}
          {g.id === 'light' && basicShown && assist && assistSnap && host.sampleFrame ? (
            <ColorMeterCard assist={assist} meter={assistSnap.meter} single={clips.length === 1} zh={zh} />
          ) : null}
          {g.id === 'effects' ? <FinishFields look={look} t={t} layer={number} disabled={out} keys={FINISH_LAST} moves={finishMoves} /> : null}
        </Section>
      ))}

      <ColorExtraTools clips={clips} layers={extraLayers} page={page} host={host} text={text} ready={ready} show={show} write={write} revert={revert} t={t} lang={lang} />
      {basicShown ? (
        <Section id="adjust-effects" title={t('plugin.cut.matchUi.title')} bare>
          <ColorReadouts host={host} clipIds={ids} ready={ready} t={t} lang={lang} />
          <ColorMatchCard host={host} clips={clips} text={text} ready={ready} write={write} show={show} revert={revert} t={t} />
        </Section>
      ) : null}
      <ColorMeasured key={number} clips={clips} number={number} text={text} ready={ready && !out} host={host} show={show} write={write} revert={revert} t={t} />
      {basicShown ? (
        <Section id="adjust" title={t('plugin.cut.lookUi.title')} bare>
          <div data-color-preset-panel="1">
            {missingOriginal}
            <LookPresetPanel clips={clips} motions={motions} moment={moment} ownText={own(first)} filterFor={filterFor} host={host} text={text} ready={ready} write={write} show={show} revert={revert} allowHue t={t} lang={lang} />
          </div>
        </Section>
      ) : null}

      <Section id="hsl" title={t('plugin.cut.inspector.colorPages.hsl')} bare>
        {page !== 'hsl' ? null : bands === null ? <Note>{t('plugin.cut.inspector.hslCustom')}</Note> : (
          <>
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <button type="button" data-hsl-link="" aria-pressed={!!link} disabled={!ready} onClick={toggleLink}
                className="rounded-[5px] bg-[var(--bg-field)] px-2 py-1 aria-pressed:bg-[var(--accent)] aria-pressed:text-white">
                {zh ? gradeZh.linkColors : 'Link colors'}
              </button>
              {link ? <button type="button" className="text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-40" disabled={!ready || !link.fields.length} onClick={() => void restoreBands()}>{zh ? '恢复联调前' : 'Restore before linking'}</button>
                : <span className="text-[var(--text-muted)]">{zh ? '单色调节' : 'Single color'}</span>}
            </div>
            <div role={link ? 'group' : 'radiogroup'} aria-label={t('plugin.cut.inspector.colorPages.hsl')} className={fieldStyles.dots}>
              {HSL_COLORS.map((c) => {
                const b = bands === MIXED ? null : bands[c];
                const changed = Boolean(b && (b.hue || b.saturation || b.lightness)) || moves(HSL_KEYS.map((k) => colorProp(`${c}-${k}`)));
                return (
                  <button key={c} type="button" role={link ? 'checkbox' : 'radio'} aria-checked={link ? link.selected.includes(c) : color === c} aria-label={namedColor(c)} title={namedColor(c)} onClick={() => pickBand(c)}>
                    <span style={{ background: HSL_DOT[c] }} />
                    {changed ? <i /> : null}
                  </button>
                );
              })}
            </div>
            {link ? (
              <div className="flex flex-col gap-1 text-[11px]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                  <span className="text-[var(--text-muted)]">{t(`plugin.cut.inspector.hslKeys.${hslKey}`)}</span>
                  {link.selected.map(c => {
                    const by = previewOffset == null ? 0 : previewOffset - offset(hslKey);
                    const v = common(clip => Math.round((current[clips.indexOf(clip)]![c][hslKey] + by) * 10) / 10);
                    return <span key={c} className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full" style={{ background: HSL_DOT[c] }} />{namedColor(c)} {v === MIXED ? '—' : v > 0 ? `+${v}` : v}</span>;
                  })}
                </div>
                <span role="status" className={hslNote ? 'text-amber-400' : 'text-[var(--text-muted)]'}>{hslNote || (zh ? '点色点增减成员，滑杆显示换组后的变化量。' : 'Pick colors to add or remove. Sliders show changes since selection.')}</span>
              </div>
            ) : keys ? (
              <div className={fieldStyles.part}>
                <h4>{namedColor(color)}</h4>
                {nav(HSL_KEYS.map((k) => colorProp(`${color}-${k}`)))}
              </div>
            ) : null}
            {HSL_KEYS.map((k) => {
              if (link) {
                const parts = link.selected.map(c => colorProp(`${c}-${k}`));
                return <SliderField key={`${parts.join(':')}`} label={t(`plugin.cut.inspector.hslKeys.${k}`)} row={atLayer(parts[0], number)} value={offset(k)}
                  min={-100} max={100} neutral={0} disabled={!ready || held(parts)} limitedPreview={hslKey === k ? previewOffset : undefined}
                  onPreview={n => adjustLinked(k, n, false)} onCommit={n => adjustLinked(k, n, true)} onRevert={() => { setFeedback(null); revert(); }} />;
              }
              const part = colorProp(`${color}-${k}`), keyed = mark([part]);
              return (
                <SliderField key={`${color}-${k}`} label={t(`plugin.cut.inspector.hslKeys.${k}`)} row={atLayer(part, number)} {...(keyed ? { nav: keyed } : {})} value={!ready ? undefined : bands === MIXED ? common((c) => hslOf(own(c))?.[color][k] ?? 0) : bands[color][k]}
                  min={-100} max={100} neutral={0} disabled={!ready || held([part])}
                  onPreview={(_, apply) => show(hslAt(k, apply))} onCommit={(_, apply) => { void write(hslAt(k, apply)); }} onRevert={revert} />
              );
            })}
          </>
        )}
        {page === 'hsl' && (clips.length === 1 && look.n === 1
          ? <LocalColor key={first.id} id={first.id} host={host} look={look} zh={lang.startsWith('zh')} />
          : <Note>{lang.startsWith('zh') ? gradeZh.localSingle : 'Select one clip for local color.'}</Note>)}
      </Section>

      <Section id="curves" title={t('plugin.cut.inspector.colorPages.curves')} bare>
        {page === 'curves' ? (
          <>
            <div className={fieldStyles.part}>
              {(['rgb', 'hue'] as const).map((family) => (
                <button key={family} type="button" data-curve-family={family} aria-pressed={curveFamily === family}
                  className={fieldStyles.button} onClick={() => setCurveFamily(family)}>
                  {t(family === 'rgb' ? 'plugin.cut.hueUi.familyRgb' : 'plugin.cut.hueUi.familyHue')}
                </button>
              ))}
            </div>
            {curveFamily === 'rgb' ? (
              <>
                <div className={fieldStyles.part}>
                  <Segmented label={t('plugin.cut.inspector.colorPages.curves')} value={channel} onChange={setChannel}
                    options={RGB_CURVES.map((k) => ({ value: k, changed: moves([colorProp(curvePart(k))]), label: <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: CHANNEL[k] }} />{t(`plugin.cut.inspector.curveKeys.${k}`)}</span> }))} />
                  {nav([colorProp(curvePart(channel))])}
                </div>
                <div title={t('plugin.cut.inspector.curveHint')} data-key-row={atLayer(colorProp(curvePart(channel)), number)} className={held([colorProp(curvePart(channel))]) ? 'pointer-events-none opacity-45' : undefined}>
                  <CurveEditor key={`${selectionScope}-${number}-${channel}`} kind={channel} points={curvePoints(channel)} histogram={lumaHist}
                    precision={{ zh, disabled: !ready || held([colorProp(curvePart(channel))]), keyed: moves([colorProp(curvePart(channel))]) }}
                    onPreview={(p) => show(curveAt(channel, p))} onCommit={(p) => { void write(curveAt(channel, p)); }} />
                </div>
              </>
            ) : (
              <>
                <div className="flex flex-wrap gap-1">
                  {HUE_CURVES.map((kind) => (
                    <button key={kind} type="button" data-hue-kind={kind} aria-pressed={hueKind === kind} onClick={() => setHueKind(kind)}
                      className="rounded-[4px] bg-[var(--bg-field)] px-1.5 py-1 text-[10px] aria-pressed:bg-[var(--accent)] aria-pressed:text-white">
                      {t(`plugin.cut.hueUi.${kind}`)}
                    </button>
                  ))}
                </div>
                <CurveEditor key={`${selectionScope}-${hueKind}`} kind={hueKind} points={hueCurvesOf(own(first))[hueKind]} precision={{ zh, disabled: !ready }}
                  onPreview={(p) => show(hueCurveAt(p))} onCommit={(p) => { void write(hueCurveAt(p)); }} />
                <Note>{t('plugin.cut.hueUi.hint')}</Note>
              </>
            )}
          </>
        ) : null}
      </Section>

      <Section id="wheels" title={t('plugin.cut.inspector.colorPages.wheels')} bare>
        {page === 'wheels' ? (
          <>
          <div className={fieldStyles.part}>
            <Segmented label={t('plugin.cut.inspector.colorPages.wheels')} value={wheelSet} onChange={setWheelSet}
              options={(['primary', 'log'] as const).map((k) => ({ value: k, label: <span className={fieldStyles.changed} {...(Object.values(k === 'log' ? wheels : primary).some(moved) || moves(setParts(k)) ? { 'data-changed': '' } : {})}>{t(`plugin.cut.inspector.wheelSets.${k}`)}</span> }))} />
            {nav([...setParts(wheelSet), ...WHEEL_PARTS.overall])}
          </div>
          <Wide>
            {(w) => {
              const size = Math.round(Math.max(96, Math.min(150, (w - 20) / 2)));
              return (
                <div className="grid grid-cols-2 justify-items-center gap-x-5 gap-y-4 py-1">
                  {wheelSet === 'log' ? ZONES.map((z) => (
                    <ColorWheel key={`${first.id}-${number}-${z}`} locks={locksFor(z)} wheel={wheels[z]} label={t(`plugin.cut.inspector.wheelKeys.${z}`)} size={size} limit={ZONE_LIMIT[z]} nav={mark(WHEEL_PARTS.log(z))} disabled={held(WHEEL_PARTS.log(z))}
                      onPreview={(wh, part) => show(wheelAt(z, wh, part))} onCommit={(wh, part) => { void write(wheelAt(z, wh, part)); }} onReset={() => { void write(wheelAt(z, PLAIN_WHEEL)); }} />
                  )) : PRIMARY_ZONES.map((z) => (
                    <ColorWheel key={`${first.id}-${number}-${z}`} locks={locksFor(z)} wheel={primary[z]} label={t(`plugin.cut.inspector.wheelKeys.${z}`)} size={size} nav={mark(WHEEL_PARTS.primary(z))} disabled={held(WHEEL_PARTS.primary(z))}
                      onPreview={(wh, part) => show(primaryAt(z, wh, part))} onCommit={(wh, part) => { void write(primaryAt(z, wh, part)); }} onReset={() => { void write(primaryAt(z, PLAIN_WHEEL)); }} />
                  ))}
                  <ColorWheel key={`${first.id}-${number}-overall`} wheel={overall} label={t('plugin.cut.inspector.wheelKeys.overall')} size={size} limit={[0, 2]} nav={mark(WHEEL_PARTS.overall)} disabled={held(WHEEL_PARTS.overall)}
                    readout={(wh) => { const e = overallOf(wh).exposure; return `${e > 0 ? '+' : ''}${e.toFixed(2)} EV`; }}
                    onPreview={(wh, part) => show(overallAt(wh, part))} onCommit={(wh, part) => { void write(overallAt(wh, part)); }}
                    onReset={() => { void write(onOwn((old, clip) => withAdjust(old, { temperature: 0, tint: 0, exposure: 0 }, idIn(clip)))); }} />
                </div>
              );
            }}
          </Wide>
          </>
        ) : null}
      </Section>

      <Section id="board" title={t('plugin.cut.inspector.workspace.pages.board')} bare>
        {page === 'board' ? (
          <ColorBoardPage key={`${first.id}-${number}`} wheels={{ ...wheels, overall }} adjust={firstAdjust} saturation={zoneSaturationOf(own(first))} ready={ready} held={held} moves={moves} mark={mark} nav={nav}
            slider={(z, kind, name) => (kind === 'exposure' ? slider(z === 'overall' ? 'exposure' : LINE_OF[z], name) : z === 'overall' ? slider('saturation', name) : saturationSlider(z, name))}
            setWheel={(z, w) => (z === 'overall' ? onOwn((old, clip) => { const { temperature, tint } = overallOf(w); return withAdjust(old, { temperature, tint }, idIn(clip)); }) : wheelAt(z, w))}
            setSliders={(set) => onOwn((old, clip) => withAdjust(old, set, idIn(clip)))} setSaturation={(z, v) => saturationAt(z, () => v)}
            show={show} write={write} revert={revert} t={t} />
        ) : null}
      </Section>

      <Section id="color-all" title={t('plugin.cut.inspector.colorApplyAll')} bare>
        {why && page !== 'filter' ? <Note bad role="alert">{why}</Note> : null}
        {said ? <Note role="status">{said}</Note> : null}
        <div className={fieldStyles.pair}>
          <button type="button" disabled={!reset} onClick={() => { if (reset) { if (page === 'hsl') unlink(); void write(reset); } }} className={fieldStyles.button}>
            <RotateCcw size={13} aria-hidden /><span>{t('plugin.cut.inspector.colorResetPage')}</span>
          </button>
          {clips.length === 1 ? (
            <button type="button" data-color-save="" disabled={!graded || !ready || saving} onClick={() => { void saveColor(); }} className={fieldStyles.button}>
              <BookmarkPlus size={14} aria-hidden /><span>{t('plugin.cut.inspector.colorSave')}</span>
            </button>
          ) : null}
        </div>
        {others.length ? (
          <>
            <button
              type="button"
              data-color-selective-paste="1"
              disabled={!ready || applying}
              onClick={() => setSelectiveOpen(true)}
              className={fieldStyles.button}
            >
              <ClipboardPaste size={14} aria-hidden />
              <span>{zh ? '选择性粘贴调色…' : 'Selective color paste…'}</span>
            </button>
            <button type="button" disabled={!graded || applying} onClick={() => { void applyAll(); }} title={t('plugin.cut.inspector.colorApplyAllTip')} className={fieldStyles.button}>
              <CopyCheck size={14} aria-hidden /><span>{t('plugin.cut.inspector.colorApplyAll')}</span>
            </button>
          </>
        ) : null}
      </Section>
      {others.length ? (
        <SelectiveColorPasteDialog
          open={selectiveOpen}
          source={first}
          sourceName={host.others?.([]).find((o) => o.clip.id === first.id)?.name ?? first.id}
          sourceMotion={motionOf(first)}
          host={host}
          onClose={() => setSelectiveOpen(false)}
          onDone={(msg) => { setWhy(null); setSaid(msg); }}
          zh={zh}
        />
      ) : null}
    </div>
  );
}

/** One filter, on the clip's own picture (without one, on the filter's sample). */
function FilterTile({ item, picture, name, on, onPick, onTry }: { item: LibraryItem; picture: string | null; name: string; on: boolean; onPick: () => void; onTry: () => void }) {
  const [lost, setLost] = React.useState(false);
  const src = picture && !lost ? picture : item.sample ? libraryUrl(item.sample) : PLAIN;
  return (
    <Tile label={name} on={on} onPick={onPick} onHover={(over) => { if (over) onTry(); }} data-filter={item.id}>
      <img src={src} alt="" draggable={false} loading="lazy" decoding="async" onError={() => setLost(true)} style={{ filter: item.filter }} />
    </Tile>
  );
}

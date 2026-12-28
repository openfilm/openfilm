/**
 * A video clip's color in the inspector, a page for each way of changing it:
 *
 *   Filter   the library's filters, each drawn on the clip's own picture, with how strong the one worn is; and a LUT;
 *            over them the person's own presets (ColorPresets)
 *   Basic    what is worked out from the picture itself (ColorMeasured): Auto, and a match to another picture; then the
 *            sliders in three groups: color (temperature, tint, saturation, vibrance), light (exposure, contrast,
 *            highlights, shadows, whites, blacks, brilliance) and effects (sharpness, clarity, grain, fade, vignette)
 *   HSL      a color at a time, eight of them: its hue, saturation and lightness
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
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Ban, BookmarkPlus, CopyCheck, Plus, RotateCcw, X } from 'lucide-react';
import { useLanguage, useLibraryAdded, useLibraryIndex, type useT } from 'openfilm/studio/react';
import { PLAIN, inLibrary, libraryUrl, nameOf, setAdded, useColorPresets, type LibraryItem } from 'openfilm/studio';
import { declared, filterNamed, FINISH_KEYS, inLayer, packToAdd, withDeclarations, type FinishKey, type Motion } from '@openfilm/film/page';
import {
  ADJUST_KEYS, ADJUST_RANGE, addLayer, afterDrop, clipFilter, clipLut, colorPaths, copyWrite, dropLayer, filterWrite, finishOf, freeLayer, layerNumbers, layerOff, layerStyleOf, layerWrite, lit, offWrite, LUT_FULL, lutAmountWrite, lutName, lutParts, lutWrite, orderLayers, readLut, wornPath, thenWrite, withFinish,
  type AdjustKey, type ColorClip, type ColorText, type ColorWrite, type LutAmount,
} from '../lib/clip-color';
import type { ClipKeys, ClipsKeys } from '../lib/clip-keys';
import {
  atLayer, colorProp, colorPropsOf, editLayer, editLayerAll, editNumber, isLayerProp, keyedAt, keysOf, layerAt, markColor, movesOf, numbersAt, relayered, withColorKeysOf, withoutKeysOf,
  type ColorPart, type ColorProp, type LayerChange,
} from '../lib/color-keys';
import { layerId as idOf, momentWrite, together, withMotions } from '../lib/color-moment';
import { STANDARD, readColorTexts, useColorFiles, type ColorHost } from '../lib/color-files';
import { MIXED } from '../lib/mixed';
import type { Look } from '../lib/look';
import { inspectorPlace, type InspectorPage } from '../lib/inspector-sections';
import { InspectorWorkspaceContext } from './InspectorWorkspace';
import {
  BALANCE_OP, HSL_COLORS, MATCH_OP, PLAIN_CURVE, PRIMARY_ZONES, RGB_CURVES, ZONES, ZONE_LIMIT, adjustOf, curvesOf, hslOf, measuredOf, newCtf, primaryWheelsOf, setOp, wheelsOf, withAdjust, withCurves, withHsl, withoutMeasured, withPrimaryWheels, withWheels, withZoneSaturation, zoneSaturationOf,
  type HslBand, type HslColor, type Points, type PrimaryZone, type RgbCurve, type Wheel, type Zone,
} from 'openfilm/color';
import { CurveEditor } from '../adjust/CurveEditor';
import { ColorWheel } from '../adjust/Wheels';
import { overallOf, overallWheel } from '../adjust/overall';
import { BOARD_PARTS, ColorBoardPage } from './ColorBoardPage';
import { ColorLayers } from './ColorLayers';
import { ColorMeasured, measuredWrite } from './ColorMeasured';
import { ColorScopes } from './ColorScopes';
import { ColorPlace, type PlaceStage } from './ColorPlace';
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
  { id: 'light', keys: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'brilliance'] },
  { id: 'effects', keys: ['fade'] },
];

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

/* ───────────── what moves by keyframes, page by page ───────────── */

const STILL: Motion = {};
const FINISH_PARTS = FINISH_KEYS.map((k): ColorProp => `of-${k}`);
const curvePart = (k: RgbCurve): ColorPart => (k === 'master' ? 'curve' : `curve-${k}`);
/** A log wheel's line is a slider of the light (src/color/adjust): the two are one number. */
const LINE_OF: Record<Zone, AdjustKey> = { shadows: 'shadows', midtones: 'brilliance', highlights: 'highlights' };
const WHEEL_PARTS = {
  primary: (z: PrimaryZone): ColorProp[] => [colorProp(z)],
  log: (z: Zone): ColorProp[] => [colorProp(`wheel-${z}`), colorProp(LINE_OF[z])],
  overall: (['temperature', 'tint', 'exposure'] as const).map(colorProp),
};
const setParts = (set: 'primary' | 'log'): ColorProp[] => (set === 'log' ? ZONES.flatMap(WHEEL_PARTS.log) : PRIMARY_ZONES.flatMap(WHEEL_PARTS.primary));
/** The finish's sliders, before and after the one the color's own layer has among the effects. */
const FINISH_FIRST: readonly FinishKey[] = ['sharpen', 'clarity', 'grain'], FINISH_LAST: readonly FinishKey[] = ['vignette'];
/** Each page's own, which putting the page back takes away. */
const PAGE_PARTS: Record<'filter' | 'basic' | 'hsl' | 'curves' | 'wheels' | 'board', readonly ColorProp[]> = {
  filter: [colorProp('filter')],
  basic: [...ADJUST_KEYS.map(colorProp), ...FINISH_PARTS],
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
  return <>{(['filter', 'color-measured', 'adjust', 'hsl', 'curves', 'wheels', 'board'] as const).map((id) => <Section key={id} id={id} title={props.t('plugin.cut.inspector.adjust')} bare>{null}</Section>)}</>;
}

function ColorFields({ clips, look, host, t, page, keys = null, each = null, place = {} }: ColorProps & { page: InspectorPage }) {
  const lang = useLanguage();
  const index = useLibraryIndex();
  const paths = React.useMemo(() => clips.flatMap(colorPaths), [clips]);
  const { text, ready } = useColorFiles(host.projectId, paths);
  /* the LUT each wears, as it was imported */
  const lutPaths = React.useMemo(() => [...new Set(clips.flatMap((c) => { const path = clipLut(c); return path ? [lutParts(path).file] : []; }))], [clips]);
  const lutFiles = useColorFiles(host.projectId, lutPaths);
  const ids = React.useMemo(() => clips.map((c) => c.id), [clips]);
  const first = clips[0]!;
  const [why, setWhy] = React.useState<string | null>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  const [importingLut, setImportingLut] = React.useState(false);
  const lutInput = React.useRef<HTMLInputElement>(null);
  /* which of their layers is in hand: the first, until another is picked */
  const [picked, setPicked] = React.useState(1);
  React.useEffect(() => { setSaid(null); setWhy(null); setPicked(1); }, [ids.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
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
    if (!w) { revert(); return false; }
    setWhy(null); setSaid(null);
    const failed = await host.commit(w, 'plugin.cut.history.stepColor');
    if (failed) { host.preview(null, ids); setWhy(failed); }
    return !failed;
  };
  /** Each clip's own layer changed by `edit` (given its text as it is where the playhead is), what moves of it by a keyframe there; null: it cannot be, just now. */
  const onOwn = (edit: (old: string | null, clip: ColorClip) => string, said?: LayerChange['said']): ColorWrite | null => together(clips.map((clip, i) => {
    const had = text(wornPath(clip, number)) ?? null, motion = motions[i] ?? STILL;
    const change: LayerChange = { edit: (old) => edit(old, clip), ...(said ? { said } : {}) };
    const next = keys ? editLayer(had, motion, at, frame, change, idIn(clip), number) : editLayerAll(had, motion, change, idIn(clip), number);
    return next && { ...layerWrite([clip], text, 'own', () => next.layer, STANDARD, number), ...(next.motion === motion ? {} : { motions: [{ id: clip.id, motion: next.motion }] }) };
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
    if (!keys || at == null || !ready || (out && parts.some(isLayerProp))) return;
    void write(together(clips.map((clip) => {
      const worn = clipFilter(clip), lut = clipLut(clip), finish = finishOf(clip, number);
      const m = markColor({
        text: text(wornPath(clip, number)) ?? null, finish: Object.fromEntries(Object.entries(finish).map(([k, v]) => [k.slice(2), Number(v ?? 0) || 0])),
        filter: worn ? Math.round(worn.amount * 100) : 100, lut: lut ? lutParts(lut).strength : 100,
      }, keys.motion, here(parts), at, frame, idIn(clip));
      let w: ColorWrite = m.layer == null ? { styles: [], files: [] } : layerWrite([clip], text, 'own', () => m.layer!, STANDARD, number);
      if (m.finish) {
        const set = Object.fromEntries(Object.entries(m.finish).map(([k, v]) => [`--${k}`, v ? String(Math.round(v * 100) / 100) : null]));
        w = thenWrite(w, [clip], text, ([c]) => ({ files: [], styles: [{ id: c!.id, style: withDeclarations(c!.style ?? '', set) || null }] }));
      }
      const grade = m.filter != null && worn ? filterFor(worn.slug) : null;
      if (m.filter != null && grade) w = thenWrite(w, [clip], text, (c, read) => filterWrite(c, read, grade, m.filter! / 100, STANDARD));
      if (m.lut != null) w = thenWrite(w, [clip], lutFiles.text, (c, read) => lutAmountWrite(c, read, (now) => ({ ...now, strength: m.lut! })));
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
  const appliedLut = common((c) => { const path = clipLut(c); return path ? lutParts(path).file : null; });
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
  const lutReady = allWearLut && lutPaths.every((p) => lutFiles.text(p) != null);
  const lutSlider = (key: keyof LutAmount, label: string, title?: string) => {
    const still = (apply: FieldApply) => (c: ColorClip) => lutAmountWrite([c], lutFiles.text, (now) => ({ ...now, [key]: Math.max(0, Math.min(100, Math.round(apply(now[key])))) }));
    const change = (apply: FieldApply) => (key === 'strength' ? onStrength('lut', apply, still(apply)) : together(clips.map(still(apply))));
    const keyed = key === 'strength' ? mark(['color-lut']) : undefined;
    const worn = (c: ColorClip) => { const now = key === 'strength' ? numbersAt(motionOf(c), 'color-lut', moment) : null; return now ? Math.round(now[0]!) : lutParts(clipLut(c)!)[key]; };
    return (
      <SliderField label={label} {...(title ? { title } : {})} {...(key === 'strength' ? { row: 'color-lut' } : {})} {...(keyed ? { nav: keyed } : {})} value={common(worn)} min={0} max={100} neutral={0} reset={LUT_FULL[key]} unit="%"
        disabled={!lutReady || (key === 'strength' && held(['color-lut']))}
        onPreview={(_, apply) => show(change(apply))} onCommit={(_, apply) => { void write(change(apply)); }} onRevert={revert} />
    );
  };

  /* ── HSL ── */
  const [color, setColorState] = React.useState<HslColor>(() => { const c = kept('openfilm.inspector.hslColor', 'red') as HslColor; return HSL_COLORS.includes(c) ? c : 'red'; });
  const setColor = (c: HslColor) => { setColorState(c); keep('openfilm.inspector.hslColor', c); };
  const bands = page === 'hsl' ? common((c) => hslOf(own(c))) : null;
  const hslAt = (key: keyof HslBand, apply: FieldApply) => onOwn((old, clip) => withHsl(old, { [color]: { [key]: Math.max(-100, Math.min(100, Math.round(apply(hslOf(old)?.[color][key] ?? 0)))) } }, idIn(clip)));
  const hslPlain = Object.fromEntries(HSL_COLORS.map((c) => [c, { hue: 0, saturation: 0, lightness: 0 }]));

  /* ── curves and wheels: the first clip's, written to all of those picked ── */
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
  const wheelAt = (z: Zone, w: Wheel) => onOwn((old, clip) => withWheels(old, { [z]: w }, idIn(clip)));
  const primaryAt = (z: PrimaryZone, w: Wheel) => onOwn((old, clip) => withPrimaryWheels(old, { [z]: w }, idIn(clip)));
  const firstAdjust = values[0]!;
  const overall = overallWheel(firstAdjust.temperature, firstAdjust.tint, firstAdjust.exposure);
  const overallAt = (w: Wheel) => onOwn((old, clip) => withAdjust(old, overallOf(w), idIn(clip)));

  /* what puts the page shown back as it was, when there is anything to */
  const parts = page in PAGE_PARTS ? PAGE_PARTS[page as keyof typeof PAGE_PARTS] : [];
  const moving = moves(parts);
  const still0 = (old: string | null, clip: ColorClip, set: readonly AdjustKey[]) => withAdjust(old, Object.fromEntries(set.map((k) => [k, 0])), idIn(clip));
  const back: ColorWrite | null = !ready || (out && page !== 'filter') ? null
    : page === 'filter' ? (worn ? filterOf('', 1) : null)
    : page === 'board' ? (moving || clips.some((c) => Object.values(wheelsOf(own(c))).some(moved) || Object.values(zoneSaturationOf(own(c))).some(Boolean)) || values.some((v) => v.temperature || v.tint || v.exposure || v.saturation)
      ? onFile((old, clip) => withZoneSaturation(still0(withWheels(old, Object.fromEntries(ZONES.map((z) => [z, PLAIN_WHEEL])), idIn(clip)), clip, ['temperature', 'tint', 'exposure', 'saturation']), { shadows: 0, midtones: 0, highlights: 0 }, idIn(clip))) : null)
    : page === 'basic' ? (moving || values.some((v) => ADJUST_KEYS.some((k) => v[k])) || clips.some((c) => measuredOf(own(c), BALANCE_OP) || measuredOf(own(c), MATCH_OP) || Object.values(finishOf(c, number)).some(Boolean))
      ? withFinish(onFile((old, clip) => withoutMeasured(still0(old, clip, ADJUST_KEYS))), Object.fromEntries(FINISH_KEYS.map((k) => [`--of-${inLayer(k, number)}`, null]))) : null)
    : page === 'hsl' ? (moving || bands === null || bands === MIXED || !same(bands, hslPlain) ? onFile((old, clip) => without(old, 'hsl', clip)) : null)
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
      const now = await readColorTexts(host.projectId, others.flatMap(colorPaths));
      const texts: ColorText = (path) => now(path) ?? text(path);
      /* a color that moves goes on to the others as it moves, at the same moments of each */
      let w = withMotions(copyWrite(first, others, texts, STANDARD), others, (c) => host.motion?.(c.id) ?? STILL, (m) => withColorKeysOf(m, motionOf(first)));
      for (const n of layerNumbers(first)) {
        const auto = measuredOf(lit(text(wornPath(first, n)) ?? null), BALANCE_OP);
        if (!auto) continue;
        /* of what the layers before it make of each one's picture, as they are by now */
        const now = w, given: ColorText = (path) => now.files.find((f) => f.path === path)?.text ?? texts(path);
        const of = await measureEach(others.map((c) => ({ ...c, style: now.styles.find((s) => s.id === c.id)?.style ?? undefined })), (c) => measureAuto(host, c, n, given));
        w = thenWrite(now, others, texts, (then, read) => measuredWrite(then, read, BALANCE_OP, (c) => ({ whole: of.get(c.id), strength: auto.strength }), n));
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
  const lutNow = appliedLut === MIXED ? t('plugin.cut.inspector.lutMixed') : appliedLut ? lutName(appliedLut) : null;

  return (
    <>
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

      <Section id="color-layers" title={t('plugin.cut.inspector.colorLayers')} bare>
        {page === 'filter' ? null : (
          <>
          <ColorLayers numbers={numbers} at={number} off={outAt} full={freeLayer(clips) == null} disabled={!ready} onPick={setPicked} onAdd={() => { void add(); }} onOrder={(order) => { void write(orderLayers(clips, text, order, STANDARD)); }} onOff={(off) => { void write(offWrite(clips, text, number, off)); }} onDrop={() => { void drop(); }} t={t} />
          <ColorPlace {...place} clips={clips} number={number} out={out} ready={ready} motions={motions} keys={keys} own={own} onOwn={onOwn} host={host} show={show} write={write} revert={revert} t={t} />
          </>
        )}
      </Section>

      <ColorMeasured key={number} clips={clips} number={number} text={text} ready={ready && !out} host={host} show={show} write={write} revert={revert} t={t} />

      {GROUPS.map((g, i) => (
        <Section key={g.id} id={i ? `adjust-${g.id}` : 'adjust'} title={t(`plugin.cut.inspector.colorGroups.${g.id}`)} aside={nav([...g.keys.map((k) => colorProp(k)), ...(g.id === 'effects' ? FINISH_PARTS : [])])}>
          {g.id === 'effects' ? <FinishFields look={look} t={t} layer={number} disabled={out} keys={FINISH_FIRST} moves={finishMoves} /> : null}
          {g.keys.map((k) => slider(k))}
          {g.id === 'effects' ? <FinishFields look={look} t={t} layer={number} disabled={out} keys={FINISH_LAST} moves={finishMoves} /> : null}
        </Section>
      ))}

      <Section id="hsl" title={t('plugin.cut.inspector.colorPages.hsl')} bare>
        {page !== 'hsl' ? null : bands === null ? <Note>{t('plugin.cut.inspector.hslCustom')}</Note> : (
          <>
            <div role="radiogroup" aria-label={t('plugin.cut.inspector.colorPages.hsl')} className={fieldStyles.dots}>
              {HSL_COLORS.map((c) => {
                const b = bands === MIXED ? null : bands[c];
                const changed = Boolean(b && (b.hue || b.saturation || b.lightness)) || moves(HSL_KEYS.map((k) => colorProp(`${c}-${k}`)));
                return (
                  <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={t(`plugin.cut.inspector.hslColors.${c}`)} title={t(`plugin.cut.inspector.hslColors.${c}`)} onClick={() => setColor(c)}>
                    <span style={{ background: HSL_DOT[c] }} />
                    {changed ? <i /> : null}
                  </button>
                );
              })}
            </div>
            {keys ? (
              <div className={fieldStyles.part}>
                <h4>{t(`plugin.cut.inspector.hslColors.${color}`)}</h4>
                {nav(HSL_KEYS.map((k) => colorProp(`${color}-${k}`)))}
              </div>
            ) : null}
            {HSL_KEYS.map((k) => {
              const part = colorProp(`${color}-${k}`), keyed = mark([part]);
              return (
                <SliderField key={`${color}-${k}`} label={t(`plugin.cut.inspector.hslKeys.${k}`)} row={atLayer(part, number)} {...(keyed ? { nav: keyed } : {})} value={!ready ? undefined : bands === MIXED ? common((c) => hslOf(own(c))?.[color][k] ?? 0) : bands[color][k]}
                  min={-100} max={100} neutral={0} disabled={!ready || held([part])}
                  onPreview={(_, apply) => show(hslAt(k, apply))} onCommit={(_, apply) => { void write(hslAt(k, apply)); }} onRevert={revert} />
              );
            })}
          </>
        )}
      </Section>

      <Section id="curves" title={t('plugin.cut.inspector.colorPages.curves')} bare>
        {page === 'curves' ? (
          <>
            <div className={fieldStyles.part}>
              <Segmented label={t('plugin.cut.inspector.colorPages.curves')} value={channel} onChange={setChannel}
                options={RGB_CURVES.map((k) => ({ value: k, changed: moves([colorProp(curvePart(k))]), label: <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: CHANNEL[k] }} />{t(`plugin.cut.inspector.curveKeys.${k}`)}</span> }))} />
              {nav([colorProp(curvePart(channel))])}
            </div>
            <div title={t('plugin.cut.inspector.curveHint')} data-key-row={colorProp(curvePart(channel), number)} className={held([colorProp(curvePart(channel))]) ? 'pointer-events-none opacity-45' : undefined}>
              <CurveEditor key={`${first.id}-${number}-${channel}`} kind={channel} points={curvePoints(channel)} histogram={null}
                onPreview={(p) => show(curveAt(channel, p))} onCommit={(p) => { void write(curveAt(channel, p)); }} />
            </div>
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
                    <ColorWheel key={`${first.id}-${number}-${z}`} wheel={wheels[z]} label={t(`plugin.cut.inspector.wheelKeys.${z}`)} size={size} limit={ZONE_LIMIT[z]} nav={mark(WHEEL_PARTS.log(z))} disabled={held(WHEEL_PARTS.log(z))}
                      onPreview={(wh) => show(wheelAt(z, wh))} onCommit={(wh) => { void write(wheelAt(z, wh)); }} onReset={() => { void write(wheelAt(z, PLAIN_WHEEL)); }} />
                  )) : PRIMARY_ZONES.map((z) => (
                    <ColorWheel key={`${first.id}-${number}-${z}`} wheel={primary[z]} label={t(`plugin.cut.inspector.wheelKeys.${z}`)} size={size} nav={mark(WHEEL_PARTS.primary(z))} disabled={held(WHEEL_PARTS.primary(z))}
                      onPreview={(wh) => show(primaryAt(z, wh))} onCommit={(wh) => { void write(primaryAt(z, wh)); }} onReset={() => { void write(primaryAt(z, PLAIN_WHEEL)); }} />
                  ))}
                  <ColorWheel key={`${first.id}-${number}-overall`} wheel={overall} label={t('plugin.cut.inspector.wheelKeys.overall')} size={size} nav={mark(WHEEL_PARTS.overall)} disabled={held(WHEEL_PARTS.overall)}
                    readout={(wh) => { const e = overallOf(wh).exposure; return `${e > 0 ? '+' : ''}${e.toFixed(2)} EV`; }}
                    onPreview={(wh) => show(overallAt(wh))} onCommit={(wh) => { void write(overallAt(wh)); }}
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
        {why && page !== 'filter' ? <Note bad>{why}</Note> : null}
        {said ? <Note role="status">{said}</Note> : null}
        <div className={fieldStyles.pair}>
          <button type="button" disabled={!reset} onClick={() => { if (reset) void write(reset); }} className={fieldStyles.button}>
            <RotateCcw size={13} aria-hidden /><span>{t('plugin.cut.inspector.colorResetPage')}</span>
          </button>
          {clips.length === 1 ? (
            <button type="button" data-color-save="" disabled={!graded || !ready || saving} onClick={() => { void saveColor(); }} className={fieldStyles.button}>
              <BookmarkPlus size={14} aria-hidden /><span>{t('plugin.cut.inspector.colorSave')}</span>
            </button>
          ) : null}
        </div>
        {others.length ? (
          <button type="button" disabled={!graded || applying} onClick={() => { void applyAll(); }} title={t('plugin.cut.inspector.colorApplyAllTip')} className={fieldStyles.button}>
            <CopyCheck size={14} aria-hidden /><span>{t('plugin.cut.inspector.colorApplyAll')}</span>
          </button>
        ) : null}
      </Section>
    </>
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

/**
 * A video clip's color in the inspector, a page for each way of changing it:
 *
 *   Filter   the library's filters, each drawn on the clip's own picture, with how strong the one worn is; and a LUT
 *   Basic    the sliders in three groups: color (temperature, tint, saturation, vibrance), light (exposure, contrast,
 *            highlights, shadows, whites, blacks, brilliance) and effects (fade)
 *   HSL      a color at a time, eight of them: its hue, saturation and lightness
 *   Curves   the tone curve, of all three channels or of one
 *   Wheels   shadows, midtones, highlights and the whole picture, each pushed toward a color
 *
 * All of it is files of the project (lib/clip-color): the clip's own layer, and a filter's file at the end of its
 * chain; so the film plays and exports them at the footage's own depth, the color workbench shows the same grade with
 * the rest of a colorist's tools, and an agent's change shows here at once. Dragging shows the grade on the picture as
 * it goes; letting go writes it, one step of the undo. Several clips picked: each slider moves each clip's own from
 * where it is. What is for the whole page is at its foot: put back as it was, and on every clip of the film.
 */
import * as React from 'react';
import { Ban, CopyCheck, Plus, RotateCcw, X } from 'lucide-react';
import { useLanguage, useLibraryAdded, useLibraryIndex, type useT } from 'openfilm/studio/react';
import { PLAIN, inLibrary, libraryUrl, nameOf, setAdded, type LibraryItem } from 'openfilm/studio';
import { filterNamed, packToAdd } from '@openfilm/film/page';
import {
  ADJUST_KEYS, ADJUST_RANGE, adjustWrite, clipAdjust, clipFilter, clipLut, colorPaths, copyWrite, filterWrite, layerWrite, lutName, lutWrite, ownPath, readLut,
  type Adjust, type AdjustKey, type ColorClip, type ColorWrite,
} from '../lib/clip-color';
import { STANDARD, readColorTexts, useColorFiles, type ColorHost } from '../lib/color-files';
import { MIXED } from '../lib/mixed';
import { inspectorPlace, type InspectorPage } from '../lib/inspector-sections';
import { InspectorWorkspaceContext } from './InspectorWorkspace';
import { HSL_COLORS, PLAIN_CURVE, RGB_CURVES, ZONES, ZONE_LIMIT, curvesOf, hslOf, wheelsOf, withAdjust, withCurves, withHsl, withWheels, type HslBand, type HslColor, type Points, type RgbCurve, type Wheel, type Zone, elementsOf, newCtf, setOp } from 'openfilm/color';
import { CurveEditor } from '../adjust/CurveEditor';
import { ColorWheel } from '../adjust/Wheels';
import { overallOf, overallWheel } from '../adjust/overall';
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
/** The operation Auto adjust writes: the color plugin's balance (its command writes the same one). */
const AUTO_OP = 'balance';
/** How long the pointer rests on a filter before the picture wears it, and how long after it leaves it is taken off (ms). */
const TRY_AFTER = 90;
const MAX_LUT_BYTES = 96 << 20;

const kept = (key: string, fallback: string): string => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
const keep = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* this time only */ } };
const idOf = (clip: ColorClip) => ownPath(clip).split('/').pop()!.replace(/\.ctf$/, '');
const hasOp = (text: string | null | undefined, name: string) => { try { return Boolean(text) && elementsOf(text!).some((e) => e.name === name); } catch { return false; } };
/** A layer's text without its operation `name` (no layer yet: an empty one, which is not written). */
const without = (old: string | null, name: string, clip: ColorClip) => (old ? setOp(old, name, null) : newCtf(idOf(clip)));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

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

type ColorProps = { clips: readonly ColorClip[]; host: ColorHost; t: T };

export function ClipColorSection(props: ColorProps) {
  const workspace = React.useContext(InspectorWorkspaceContext);
  const active = !workspace || workspace.active === inspectorPlace('adjust').tab;
  /* Register the tab immediately, but wait for it to open before requesting each clip's
     grade. Keep the fields mounted across tab changes for the same selection. */
  const selection = JSON.stringify([props.host.projectId, ...props.clips.map((c) => c.id)]);
  const [opened, setOpened] = React.useState<string | null>(null);
  React.useEffect(() => { if (active) setOpened(selection); }, [active, selection]);
  if (active || opened === selection) return <ColorFields {...props} page={workspace?.page ?? 'basic'} />;
  return <>{(['filter', 'adjust', 'hsl', 'curves', 'wheels'] as const).map((id) => <Section key={id} id={id} title={props.t('plugin.cut.inspector.adjust')} bare>{null}</Section>)}</>;
}

function ColorFields({ clips, host, t, page }: ColorProps & { page: InspectorPage }) {
  const lang = useLanguage();
  const index = useLibraryIndex();
  const paths = React.useMemo(() => clips.flatMap(colorPaths), [clips]);
  const { text, ready } = useColorFiles(host.projectId, paths);
  const ids = React.useMemo(() => clips.map((c) => c.id), [clips]);
  const first = clips[0]!;
  const [why, setWhy] = React.useState<string | null>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  const [importingLut, setImportingLut] = React.useState(false);
  const lutInput = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { setSaid(null); setWhy(null); }, [ids.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps

  const common = <V,>(fn: (c: ColorClip) => V): V | typeof MIXED => {
    const value = fn(first);
    for (let i = 1; i < clips.length; i++) {
      const next = fn(clips[i]!);
      if (next !== value && !same(next, value)) return MIXED;
    }
    return value;
  };
  const own = (c: ColorClip) => text(ownPath(c)) ?? null;
  const show = (w: ColorWrite) => host.preview(w, ids);
  const revert = () => host.preview(null, ids);
  const write = async (w: ColorWrite) => {
    setWhy(null); setSaid(null);
    const failed = await host.commit(w, 'plugin.cut.history.stepColor');
    if (failed) { host.preview(null, ids); setWhy(failed); }
    return !failed;
  };
  /** Each clip's own layer changed by `edit` (given its text as it is). */
  const onOwn = (edit: (old: string | null, clip: ColorClip) => string) => layerWrite(clips, text, 'own', edit, STANDARD);

  /* ── basic: the sliders ── */
  /* All sliders read the same adjustment. Parse each clip once, even on a large selection. */
  const values = React.useMemo(() => clips.map((c) => clipAdjust(c, text)), [clips, text]);
  const slider = (key: AdjustKey) => {
    const r = ADJUST_RANGE[key];
    const at = (apply: FieldApply) => adjustWrite(clips, text, (now: Adjust) => ({ [key]: Math.min(r.max, Math.max(r.min, Math.round(apply(now[key]) / r.step) * r.step)) }), STANDARD);
    const firstValue = values[0]![key];
    const v = values.every((a) => a[key] === firstValue) ? firstValue : MIXED;
    return (
      <SliderField key={key} label={t(`plugin.cut.inspector.colorKeys.${key}`)} value={ready ? v : undefined} min={r.min} max={r.max} step={r.step} neutral={0}
        unit={UNIT[key] ?? ''} disabled={!ready}
        onPreview={(_, apply) => show(at(apply))} onCommit={(_, apply) => { void write(at(apply)); }} onRevert={revert} />
    );
  };

  /* ── filter: the library's, when they all wear the same one ── */
  const filters = React.useMemo(() => (index?.items ?? []).filter((i) => i.grade), [index]);
  const worn = common((c) => { const f = clipFilter(c); return f ? { slug: f.slug, amount: f.amount } : null; });
  const item = worn && worn !== MIXED ? filterNamed(worn.slug, filters) ?? undefined : undefined;
  const amount = worn && worn !== MIXED ? worn.amount : 1;
  /* those of the packs in the library, and the one worn whatever pack it is of */
  const added = useLibraryAdded();
  const offered = filters.filter((i) => inLibrary(i, added) || i === item);
  const morePack = offered.length ? null : packToAdd(filters, (i) => inLibrary(i, added));
  const picture = host.picture?.(clips.map((c) => c.id)) ?? null;
  const filterOf = (id: string, k: number) => {
    const f = filters.find((i) => i.id === id);
    return filterWrite(clips, text, f?.grade ? { id: f.id, title: nameOf(f.name, 'en'), grade: f.grade } : null, k, STANDARD);
  };
  /* the one pointed at is worn on the picture, a moment after the pointer came to rest on it */
  const trying = React.useRef<number | undefined>(undefined);
  const tryOn = (id: string | null) => {
    window.clearTimeout(trying.current);
    trying.current = window.setTimeout(() => { if (id == null) revert(); else show(filterOf(id, amount || 1)); }, TRY_AFTER);
  };
  React.useEffect(() => () => window.clearTimeout(trying.current), []);
  const wear = (id: string) => { window.clearTimeout(trying.current); void write(filterOf(id, amount || 1)); };
  const strength = (apply: FieldApply) => filterOf(item?.id ?? '', Math.max(0, Math.min(100, Math.round(apply(amount * 100)))) / 100);

  const appliedLut = common(clipLut);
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

  /* ── basic: an Auto adjust a clip has (the color plugin's balance, when it is installed: it adds the button); the
     section's reset takes it off ── */
  const auto = page === 'basic' && common((c) => hasOp(own(c), AUTO_OP));

  /* ── HSL ── */
  const [color, setColorState] = React.useState<HslColor>(() => { const c = kept('openfilm.inspector.hslColor', 'red') as HslColor; return HSL_COLORS.includes(c) ? c : 'red'; });
  const setColor = (c: HslColor) => { setColorState(c); keep('openfilm.inspector.hslColor', c); };
  const bands = page === 'hsl' ? common((c) => hslOf(own(c))) : null;
  const hslAt = (key: keyof HslBand, apply: FieldApply) => onOwn((old, clip) => withHsl(old, { [color]: { [key]: Math.max(-100, Math.min(100, Math.round(apply(hslOf(old)?.[color][key] ?? 0)))) } }, idOf(clip)));
  const hslPlain = Object.fromEntries(HSL_COLORS.map((c) => [c, { hue: 0, saturation: 0, lightness: 0 }]));

  /* ── curves and wheels: the first clip's, written to all of those picked ── */
  const [channel, setChannelState] = React.useState<RgbCurve>(() => { const c = kept('openfilm.inspector.curve', 'master') as RgbCurve; return RGB_CURVES.includes(c) ? c : 'master'; });
  const setChannel = (c: string) => { setChannelState(c as RgbCurve); keep('openfilm.inspector.curve', c); };
  const curves = curvesOf(own(first));
  const curveAt = (k: RgbCurve, p: Points) => onOwn((old, clip) => withCurves(old, { [k]: p }, idOf(clip)));
  const wheels = wheelsOf(own(first));
  const wheelAt = (z: Zone, w: Wheel) => onOwn((old, clip) => withWheels(old, { [z]: w }, idOf(clip)));
  const firstAdjust = values[0]!;
  const overall = overallWheel(firstAdjust.temperature, firstAdjust.tint, firstAdjust.exposure);
  const overallAt = (w: Wheel) => adjustWrite(clips, text, () => overallOf(w), STANDARD);

  /* what puts the page shown back as it was, when there is anything to */
  const reset: ColorWrite | null = !ready ? null
    : page === 'filter' ? (worn ? filterOf('', 1) : null)
    : page === 'basic' ? (values.some((v) => ADJUST_KEYS.some((k) => v[k])) || auto !== false
      ? onOwn((old, clip) => setOp(withAdjust(old, Object.fromEntries(ADJUST_KEYS.map((k) => [k, 0])), idOf(clip)), AUTO_OP, null)) : null)
    : page === 'hsl' ? (bands === null || bands === MIXED || !same(bands, hslPlain) ? onOwn((old, clip) => without(old, 'hsl', clip)) : null)
    : page === 'curves' ? (clips.some((c) => RGB_CURVES.some((k) => !same(curvesOf(own(c))[k], PLAIN_CURVE[k]))) ? onOwn((old, clip) => withCurves(old, Object.fromEntries(RGB_CURVES.map((k) => [k, PLAIN_CURVE[k]])), idOf(clip))) : null)
    : (clips.some((c) => ZONES.some((z) => !same(wheelsOf(own(c))[z], PLAIN_WHEEL))) || values.some((v) => v.temperature || v.tint || v.exposure)
      ? onOwn((old, clip) => withAdjust(withWheels(old, Object.fromEntries(ZONES.map((z) => [z, PLAIN_WHEEL])), idOf(clip)), { temperature: 0, tint: 0, exposure: 0 }, idOf(clip))) : null);

  /* the grade of the clip in hand on every other video of the film */
  const others = clips.length === 1 ? (host.clips?.() ?? []).filter((c) => c.id !== first.id) : [];
  const applyAll = async () => {
    /* all but Auto adjust: that is what was measured of this clip's own picture, and says nothing of another's */
    const copy = copyWrite(first, others, text, STANDARD);
    const targets = new Set(others.map(ownPath));
    const ok = await write({ ...copy, files: copy.files.map((f) => (targets.has(f.path) && hasOp(f.text, AUTO_OP) ? { ...f, text: setOp(f.text, AUTO_OP, null) } : f)) });
    if (ok) setSaid(t('plugin.cut.inspector.colorApplied').replace('{n}', String(others.length)));
  };

  const lutNow = appliedLut === MIXED ? t('plugin.cut.inspector.lutMixed') : appliedLut ? lutName(appliedLut) : null;

  return (
    <>
      <Section id="filter" title={t('plugin.cut.inspector.filter')} bare>
        <SliderField label={t('plugin.cut.inspector.filterAmount')} value={worn === MIXED ? MIXED : item ? Math.round(amount * 100) : undefined} min={0} max={100} neutral={100} unit="%" disabled={!ready || !item}
          onPreview={(_, apply) => show(strength(apply))} onCommit={(_, apply) => { void write(strength(apply)); }} onRevert={revert} />
        <FieldRow label="LUT" {...(appliedLut ? {
          aux: <SectionAction label={t('plugin.cut.inspector.lutRemove')} disabled={importingLut} onClick={() => { void write(lutWrite(clips, null)); }}><X size={13} /></SectionAction>,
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
        <Section key={g.id} id={i ? `adjust-${g.id}` : 'adjust'} title={t(`plugin.cut.inspector.colorGroups.${g.id}`)}>
          {g.keys.map(slider)}
        </Section>
      ))}

      <Section id="hsl" title={t('plugin.cut.inspector.colorPages.hsl')} bare>
        {page !== 'hsl' ? null : bands === null ? <Note>{t('plugin.cut.inspector.hslCustom')}</Note> : (
          <>
            <div role="radiogroup" aria-label={t('plugin.cut.inspector.colorPages.hsl')} className={fieldStyles.dots}>
              {HSL_COLORS.map((c) => {
                const b = bands === MIXED ? null : bands[c];
                const changed = Boolean(b && (b.hue || b.saturation || b.lightness));
                return (
                  <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={t(`plugin.cut.inspector.hslColors.${c}`)} title={t(`plugin.cut.inspector.hslColors.${c}`)} onClick={() => setColor(c)}>
                    <span style={{ background: HSL_DOT[c] }} />
                    {changed ? <i /> : null}
                  </button>
                );
              })}
            </div>
            {HSL_KEYS.map((k) => (
              <SliderField key={`${color}-${k}`} label={t(`plugin.cut.inspector.hslKeys.${k}`)} value={!ready ? undefined : bands === MIXED ? common((c) => hslOf(own(c))?.[color][k] ?? 0) : bands[color][k]}
                min={-100} max={100} neutral={0} disabled={!ready}
                onPreview={(_, apply) => show(hslAt(k, apply))} onCommit={(_, apply) => { void write(hslAt(k, apply)); }} onRevert={revert} />
            ))}
          </>
        )}
      </Section>

      <Section id="curves" title={t('plugin.cut.inspector.colorPages.curves')} bare>
        {page === 'curves' ? (
          <>
            <Segmented label={t('plugin.cut.inspector.colorPages.curves')} value={channel} onChange={setChannel}
              options={RGB_CURVES.map((k) => ({ value: k, label: <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: CHANNEL[k] }} />{t(`plugin.cut.inspector.curveKeys.${k}`)}</span> }))} />
            <div title={t('plugin.cut.inspector.curveHint')}>
              <CurveEditor key={`${first.id}-${channel}`} kind={channel} points={curves[channel]} histogram={null}
                onPreview={(p) => show(curveAt(channel, p))} onCommit={(p) => { void write(curveAt(channel, p)); }} />
            </div>
          </>
        ) : null}
      </Section>

      <Section id="wheels" title={t('plugin.cut.inspector.colorPages.wheels')} bare>
        {page === 'wheels' ? (
          <Wide>
            {(w) => {
              const size = Math.round(Math.max(96, Math.min(150, (w - 20) / 2)));
              return (
                <div className="grid grid-cols-2 justify-items-center gap-x-5 gap-y-4 py-1">
                  {ZONES.map((z) => (
                    <ColorWheel key={`${first.id}-${z}`} wheel={wheels[z]} label={t(`plugin.cut.inspector.wheelKeys.${z}`)} size={size} limit={ZONE_LIMIT[z]}
                      onPreview={(wh) => show(wheelAt(z, wh))} onCommit={(wh) => { void write(wheelAt(z, wh)); }} onReset={() => { void write(wheelAt(z, PLAIN_WHEEL)); }} />
                  ))}
                  <ColorWheel key={`${first.id}-overall`} wheel={overall} label={t('plugin.cut.inspector.wheelKeys.overall')} size={size}
                    readout={(wh) => { const e = overallOf(wh).exposure; return `${e > 0 ? '+' : ''}${e.toFixed(2)} EV`; }}
                    onPreview={(wh) => show(overallAt(wh))} onCommit={(wh) => { void write(overallAt(wh)); }}
                    onReset={() => { void write(adjustWrite(clips, text, () => ({ temperature: 0, tint: 0, exposure: 0 }), STANDARD)); }} />
                </div>
              );
            }}
          </Wide>
        ) : null}
      </Section>

      <Section id="color-all" title={t('plugin.cut.inspector.colorApplyAll')} bare>
        {why && page !== 'filter' ? <Note bad>{why}</Note> : null}
        {said ? <Note role="status">{said}</Note> : null}
        <div className={fieldStyles.pair}>
          <button type="button" disabled={!reset} onClick={() => { if (reset) void write(reset); }} className={fieldStyles.button}>
            <RotateCcw size={13} aria-hidden /><span>{t('plugin.cut.inspector.colorResetPage')}</span>
          </button>
          {others.length ? (
            <button type="button" onClick={() => { void applyAll(); }} title={t('plugin.cut.inspector.colorApplyAllTip')} className={fieldStyles.button}>
              <CopyCheck size={14} aria-hidden /><span>{t('plugin.cut.inspector.colorApplyAll')}</span>
            </button>
          ) : null}
        </div>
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

/**
 * A video clip's color in the inspector's Adjust, laid out as an editing app's adjust panel is, four pages of it:
 *
 *   Basic    one click (Auto adjust), a filter of the library with its strength, and the sliders in three groups:
 *            color (temperature, tint, saturation, vibrance), light (exposure, contrast, highlights, shadows, whites,
 *            blacks, brilliance) and effects (fade)
 *   HSL      a color at a time, eight of them: its hue, saturation and lightness
 *   Curves   the tone curve, of all three channels or of one
 *   Wheels   shadows, midtones, highlights and the whole picture, each pushed toward a color
 *
 * All of it is files of the project (lib/clip-color): the clip's own layer, and a filter's file at the end of its
 * chain; so the film plays and exports them at the footage's own depth, the color workbench shows the same grade with
 * the rest of a colorist's tools, and an agent's change shows here at once. Dragging shows the grade on the picture as
 * it goes; letting go writes it, one step of the undo. Several clips picked: each slider moves each clip's own from
 * where it is.
 */
import * as React from 'react';
import { ArrowUpRight, CopyCheck, Minus, RotateCcw, Wand2 } from 'lucide-react';
import { useLanguage, type useT } from 'openfilm/studio/react';
import { pluginApi } from 'openfilm/studio';
import {
  ADJUST_KEYS, ADJUST_RANGE, adjustWrite, clipAdjust, clipFilter, colorPaths, copyWrite, filterWrite, isFilter, layerWrite, ownPath,
  type Adjust, type AdjustKey, type ColorClip, type ColorWrite,
} from '@/lib/clip-color';
import { STANDARD, useColorFiles, type ColorHost } from '@/lib/color-files';
import { nameOf, useLibraryIndex } from '@/lib/library';
import { MIXED } from '@/lib/mixed';
import { withChain } from '../../../../src/color/chain.mjs';
import {
  HSL_COLORS, PLAIN_CURVE, RGB_CURVES, ZONES, ZONE_LIMIT, curvesOf, hslOf, wheelsOf, withAdjust, withCurves, withHsl, withWheels,
  type HslBand, type HslColor, type Points, type RgbCurve, type Wheel, type Zone,
} from '../../../../src/color/adjust.mjs';
import { elementsOf, newCtf, setOp } from '../../../../src/color/edit.mjs';
import { CurveEditor } from '@/plugins/color/CurveEditor';
import { ColorWheel } from '@/plugins/color/Wheels';
import { overallOf, overallWheel } from '@/plugins/color/overall';
import { Section, SectionAction, Segmented, SelectField, SliderField, SubLabel, type FieldApply } from './inspector-fields';

type T = ReturnType<typeof useT>;
type Page = 'basic' | 'hsl' | 'curves' | 'wheels';
const PAGES: readonly Page[] = ['basic', 'hsl', 'curves', 'wheels'];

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
/** The filter menu's first choice: none. */
const NO_FILTER = 'none';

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

export function ClipColorSection({ clips, host, t }: { clips: readonly ColorClip[]; host: ColorHost; t: T }) {
  const lang = useLanguage();
  const index = useLibraryIndex();
  const paths = React.useMemo(() => clips.flatMap(colorPaths), [clips]);
  const { text, ready } = useColorFiles(host.projectId, paths);
  const ids = React.useMemo(() => clips.map((c) => c.id), [clips]);
  const first = clips[0]!;
  const [why, setWhy] = React.useState<string | null>(null);
  const [said, setSaid] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [page, setPageState] = React.useState<Page>(() => { const p = kept('openfilm.inspector.colorPage', 'basic') as Page; return PAGES.includes(p) ? p : 'basic'; });
  const setPage = (p: string) => { setPageState(p as Page); keep('openfilm.inspector.colorPage', p); };
  React.useEffect(() => { setSaid(null); setWhy(null); }, [ids.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps

  const common = <V,>(fn: (c: ColorClip) => V): V | typeof MIXED => {
    const all = clips.map(fn);
    return all.every((v) => same(v, all[0])) ? all[0]! : MIXED;
  };
  const own = (c: ColorClip) => text(ownPath(c)) ?? null;
  const show = (w: ColorWrite) => host.preview(w, ids);
  const revert = () => host.preview(null, ids);
  const write = async (w: ColorWrite) => {
    setWhy(null); setSaid(null);
    const failed = await host.commit(w, 'history.stepColor');
    if (failed) { host.preview(null, ids); setWhy(failed); }
    return !failed;
  };
  /** Each clip's own layer changed by `edit` (given its text as it is). */
  const onOwn = (edit: (old: string | null, clip: ColorClip) => string) => layerWrite(clips, text, 'own', edit, STANDARD);

  /* ── basic: the sliders ── */
  const values = clips.map((c) => clipAdjust(c, text));
  const slider = (key: AdjustKey) => {
    const r = ADJUST_RANGE[key];
    const at = (apply: FieldApply) => adjustWrite(clips, text, (now: Adjust) => ({ [key]: Math.min(r.max, Math.max(r.min, Math.round(apply(now[key]) / r.step) * r.step)) }), STANDARD);
    const v = common((c) => clipAdjust(c, text)[key]);
    return (
      <SliderField key={key} label={t(`inspector.colorKeys.${key}`)} value={ready ? v : undefined} min={r.min} max={r.max} step={r.step} neutral={0}
        unit={UNIT[key] ?? ''} disabled={!ready}
        onPreview={(_, apply) => show(at(apply))} onCommit={(_, apply) => { void write(at(apply)); }} onRevert={revert} />
    );
  };

  /* ── basic: the library's filter, when they all wear the same one ── */
  const filters = React.useMemo(() => (index?.items ?? []).filter((i) => i.grade), [index]);
  const worn = common((c) => { const f = clipFilter(c); return f ? { slug: f.slug, amount: f.amount } : null; });
  const item = worn && worn !== MIXED ? filters.find((i) => isFilter(worn.slug, i.id)) : undefined;
  const amount = worn && worn !== MIXED ? worn.amount : 1;
  const filterOf = (id: string, k: number) => {
    const f = filters.find((i) => i.id === id);
    return filterWrite(clips, text, f?.grade ? { id: f.id, title: nameOf(f.name, 'en'), grade: f.grade } : null, k, STANDARD);
  };
  const strength = (apply: FieldApply) => filterOf(item?.id ?? '', Math.max(0, Math.min(100, Math.round(apply(amount * 100)))) / 100);

  /* ── basic: Auto adjust, the balance the color plugin's command works out, in each clip's own layer ── */
  const auto = common((c) => hasOp(own(c), AUTO_OP));
  const toggleAuto = async () => {
    if (busy) return;
    if (auto === true) { void write(onOwn((old, clip) => without(old, AUTO_OP, clip))); return; }
    setBusy(true); setWhy(null);
    try {
      const out: ColorWrite = { styles: [], files: [] };
      for (const c of clips) {
        const done = await pluginApi('color').post<{ path: string; text: string; chain: string[] }>(`projects/${encodeURIComponent(host.projectId)}/clips/${encodeURIComponent(c.id)}/balance`, { gentle: true });
        out.files.push({ path: done.path, text: done.text });
        out.styles.push({ id: c.id, style: withChain(c.style, done.chain) });
      }
      for (const [path, body] of Object.entries(STANDARD)) if (out.styles.some((s) => s.style?.includes(path)) && text(path) == null && !out.files.some((f) => f.path === path)) out.files.push({ path, text: body });
      await write(out);
    } catch (e) { setWhy(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  /* ── HSL ── */
  const [color, setColorState] = React.useState<HslColor>(() => { const c = kept('openfilm.inspector.hslColor', 'red') as HslColor; return HSL_COLORS.includes(c) ? c : 'red'; });
  const setColor = (c: HslColor) => { setColorState(c); keep('openfilm.inspector.hslColor', c); };
  const bands = common((c) => hslOf(own(c)));
  const hslAt = (key: keyof HslBand, apply: FieldApply) => onOwn((old, clip) => withHsl(old, { [color]: { [key]: Math.max(-100, Math.min(100, Math.round(apply(hslOf(old)?.[color][key] ?? 0)))) } }, idOf(clip)));
  const hslPlain = Object.fromEntries(HSL_COLORS.map((c) => [c, { hue: 0, saturation: 0, lightness: 0 }]));

  /* ── curves and wheels: the first clip's, written to all of those picked ── */
  const [channel, setChannelState] = React.useState<RgbCurve>(() => { const c = kept('openfilm.inspector.curve', 'master') as RgbCurve; return RGB_CURVES.includes(c) ? c : 'master'; });
  const setChannel = (c: string) => { setChannelState(c as RgbCurve); keep('openfilm.inspector.curve', c); };
  const curves = curvesOf(own(first));
  const curveAt = (k: RgbCurve, p: Points) => onOwn((old, clip) => withCurves(old, { [k]: p }, idOf(clip)));
  const wheels = wheelsOf(own(first));
  const wheelAt = (z: Zone, w: Wheel) => onOwn((old, clip) => withWheels(old, { [z]: w }, idOf(clip)));
  const firstAdjust = clipAdjust(first, text);
  const overall = overallWheel(firstAdjust.temperature, firstAdjust.tint, firstAdjust.exposure);
  const overallAt = (w: Wheel) => adjustWrite(clips, text, () => overallOf(w), STANDARD);

  /* what puts the page shown back as it was, when there is anything to */
  const reset: ColorWrite | null = !ready ? null
    : page === 'basic' ? (values.some((v) => ADJUST_KEYS.some((k) => v[k])) || auto !== false || worn
      ? (() => {
        const w = onOwn((old, clip) => setOp(withAdjust(old, Object.fromEntries(ADJUST_KEYS.map((k) => [k, 0])), idOf(clip)), AUTO_OP, null));
        if (!worn) return w;
        /* and the filter off: the styles as the sliders' change leaves them, then without it */
        const off = filterWrite(clips.map((c) => ({ id: c.id, style: w.styles.find((s) => s.id === c.id)?.style ?? undefined })), text, null, 1, STANDARD);
        return { files: [...w.files, ...off.files.filter((f) => !w.files.some((x) => x.path === f.path))], styles: off.styles };
      })() : null)
    : page === 'hsl' ? (bands === null || bands === MIXED || !same(bands, hslPlain) ? onOwn((old, clip) => without(old, 'hsl', clip)) : null)
    : page === 'curves' ? (clips.some((c) => RGB_CURVES.some((k) => !same(curvesOf(own(c))[k], PLAIN_CURVE[k]))) ? onOwn((old, clip) => withCurves(old, Object.fromEntries(RGB_CURVES.map((k) => [k, PLAIN_CURVE[k]])), idOf(clip))) : null)
    : (clips.some((c) => ZONES.some((z) => !same(wheelsOf(own(c))[z], PLAIN_WHEEL))) || values.some((v) => v.temperature || v.tint || v.exposure)
      ? onOwn((old, clip) => withAdjust(withWheels(old, Object.fromEntries(ZONES.map((z) => [z, PLAIN_WHEEL])), idOf(clip)), { temperature: 0, tint: 0, exposure: 0 }, idOf(clip))) : null);

  /* the grade of the clip in hand on every other video of the film */
  const others = (host.clips?.() ?? []).filter((c) => !ids.includes(c.id));
  const applyAll = async () => {
    /* all but Auto adjust: that is what was measured of this clip's own picture, and says nothing of another's */
    const copy = copyWrite(first, others, text, STANDARD);
    const ok = await write({ ...copy, files: copy.files.map((f) => (others.some((c) => ownPath(c) === f.path) && hasOp(f.text, AUTO_OP) ? { ...f, text: setOp(f.text, AUTO_OP, null) } : f)) });
    if (ok) setSaid(t('inspector.colorApplied').replace('{n}', String(others.length)));
  };

  return (
    <Section id="adjust" title={t('inspector.adjust')} bare>
      <div className="flex items-center gap-1.5">
        <div className="min-w-0 flex-1">
          <Segmented label={t('inspector.adjust')} value={page} onChange={setPage} options={PAGES.map((p) => ({ value: p, label: t(`inspector.colorPages.${p}`) }))} />
        </div>
        <SectionAction label={t('inspector.colorResetPage')} disabled={!reset} onClick={() => { if (reset) void write(reset); }}><RotateCcw size={11} /></SectionAction>
      </div>

      {page === 'basic' ? (
        <>
          <button type="button" aria-pressed={auto === true} disabled={!ready || busy} onClick={() => { void toggleAuto(); }} title={t('inspector.colorAutoTip')}
            className={`flex h-[28px] w-full items-center gap-2 rounded-[6px] px-2.5 text-left text-[11.5px] transition disabled:opacity-50 ${auto === true
              ? 'bg-[var(--bg-picked)] font-medium text-[var(--accent)]' : 'bg-[var(--bg-field)] text-[var(--text)] hover:bg-[var(--bg-hover)]'}`}>
            <Wand2 size={13} className={busy ? 'animate-pulse' : ''} />
            <span className="min-w-0 flex-1 truncate">{busy ? t('inspector.colorAutoBusy') : t('inspector.colorAuto')}</span>
            <span className={`text-[10.5px] ${auto === true ? '' : 'text-[var(--text-faint)]'}`}>{auto === true ? t('inspector.colorAutoOn') : t('inspector.colorAutoNote')}</span>
          </button>

          <SubLabel aside={worn ? (
            <SectionAction label={t('inspector.filterRemove')} onClick={() => { void write(filterOf('', 1)); }}><Minus size={12} /></SectionAction>
          ) : null}>{t('inspector.filter')}</SubLabel>
          <SelectField label={t('inspector.filter')} value={worn === MIXED ? MIXED : item?.id ?? NO_FILTER}
            options={[{ value: NO_FILTER, label: t('inspector.filterNone') }, ...filters.map((f) => ({ value: f.id, label: nameOf(f.name, lang) }))]}
            onPreview={(id) => show(filterOf(id, amount))} onRevert={revert} onCommit={(id) => { void write(filterOf(id, amount)); }} />
          {item ? (
            <SliderField label={t('inspector.filterAmount')} value={Math.round(amount * 100)} min={0} max={100} neutral={0} unit="%" disabled={!ready}
              onPreview={(_, apply) => show(strength(apply))} onCommit={(_, apply) => { void write(strength(apply)); }} onRevert={revert} />
          ) : null}

          {GROUPS.map((g) => (
            <div key={g.id} className="flex flex-col gap-2 border-t border-[var(--border)] pt-1.5">
              <SubLabel>{t(`inspector.colorGroups.${g.id}`)}</SubLabel>
              {g.keys.map(slider)}
            </div>
          ))}
        </>
      ) : null}

      {page === 'hsl' ? (
        bands === null ? (
          <p className="text-[10.5px] leading-[15px] text-[var(--text-faint)]">{t('inspector.hslCustom')}</p>
        ) : (
          <>
            <div role="radiogroup" aria-label={t('inspector.colorPages.hsl')} className="flex items-center justify-between py-1">
              {HSL_COLORS.map((c) => {
                const b = bands === MIXED ? null : bands[c];
                const changed = bands === MIXED || Boolean(b && (b.hue || b.saturation || b.lightness));
                return (
                  <button key={c} type="button" role="radio" aria-checked={color === c} aria-label={t(`inspector.hslColors.${c}`)} title={t(`inspector.hslColors.${c}`)} onClick={() => setColor(c)}
                    className={`relative flex h-7 w-7 items-center justify-center rounded-full transition ${color === c ? 'ring-[1.5px] ring-[var(--text)]' : 'ring-1 ring-transparent hover:ring-[var(--border-strong,var(--border))]'}`}>
                    <span className="h-[18px] w-[18px] rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.25)]" style={{ background: HSL_DOT[c] }} />
                    {changed && b ? <span className="absolute -bottom-1 h-1 w-1 rounded-full bg-[var(--accent)]" /> : null}
                  </button>
                );
              })}
            </div>
            {HSL_KEYS.map((k) => (
              <SliderField key={`${color}-${k}`} label={t(`inspector.hslKeys.${k}`)} value={!ready ? undefined : bands === MIXED ? common((c) => hslOf(own(c))?.[color][k] ?? 0) : bands[color][k]}
                min={-100} max={100} neutral={0} disabled={!ready}
                onPreview={(_, apply) => show(hslAt(k, apply))} onCommit={(_, apply) => { void write(hslAt(k, apply)); }} onRevert={revert} />
            ))}
          </>
        )
      ) : null}

      {page === 'curves' ? (
        <>
          <Segmented label={t('inspector.colorPages.curves')} value={channel} small onChange={setChannel}
            options={RGB_CURVES.map((k) => ({ value: k, label: <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: CHANNEL[k] }} />{t(`inspector.curveKeys.${k}`)}</span> }))} />
          <CurveEditor key={`${first.id}-${channel}`} kind={channel} points={curves[channel]} histogram={null}
            onPreview={(p) => show(curveAt(channel, p))} onCommit={(p) => { void write(curveAt(channel, p)); }} />
          <p className="text-[10.5px] leading-[15px] text-[var(--text-faint)]">{t('inspector.curveHint')}</p>
        </>
      ) : null}

      {page === 'wheels' ? (
        <Wide>
          {(w) => {
            const size = Math.round(Math.max(96, Math.min(150, (w - 20) / 2)));
            return (
              <div className="grid grid-cols-2 justify-items-center gap-x-5 gap-y-4 py-1">
                {ZONES.map((z) => (
                  <ColorWheel key={`${first.id}-${z}`} wheel={wheels[z]} label={t(`inspector.wheelKeys.${z}`)} size={size} limit={ZONE_LIMIT[z]}
                    onPreview={(wh) => show(wheelAt(z, wh))} onCommit={(wh) => { void write(wheelAt(z, wh)); }} onReset={() => { void write(wheelAt(z, PLAIN_WHEEL)); }} />
                ))}
                <ColorWheel key={`${first.id}-overall`} wheel={overall} label={t('inspector.wheelKeys.overall')} size={size}
                  readout={(wh) => { const e = overallOf(wh).exposure; return `${e > 0 ? '+' : ''}${e.toFixed(2)} EV`; }}
                  onPreview={(wh) => show(overallAt(wh))} onCommit={(wh) => { void write(overallAt(wh)); }}
                  onReset={() => { void write(adjustWrite(clips, text, () => ({ temperature: 0, tint: 0, exposure: 0 }), STANDARD)); }} />
              </div>
            );
          }}
        </Wide>
      ) : null}

      {why ? <p className="text-[10.5px] leading-[15px] text-[var(--warn)]">{why}</p> : null}
      {said ? <p role="status" className="text-[10.5px] leading-[15px] text-[var(--text-muted)]">{said}</p> : null}

      <div className="mt-1 flex flex-col gap-1.5 border-t border-[var(--border)] pt-2">
        {clips.length === 1 && others.length ? (
          <button type="button" onClick={() => { void applyAll(); }} title={t('inspector.colorApplyAllTip')}
            className="flex h-[26px] w-full items-center justify-center gap-1.5 rounded-[5px] bg-[var(--bg-field)] text-[11px] text-[var(--text)] transition hover:bg-[var(--bg-hover)]">
            <CopyCheck size={12} />{t('inspector.colorApplyAll')}
          </button>
        ) : null}
        {host.openDesk ? (
          <button type="button" onClick={() => host.openDesk?.()} title={t('inspector.colorDeskTip')}
            className="flex h-[26px] w-full items-center justify-center gap-1 rounded-[5px] text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">
            {t('inspector.colorDesk')}<ArrowUpRight size={12} />
          </button>
        ) : null}
      </div>
    </Section>
  );
}

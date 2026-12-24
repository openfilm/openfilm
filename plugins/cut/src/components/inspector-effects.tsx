/**
 * What the cutout and the retouching pages are made of (VideoEffectsSection): a video effect's slider, the line around
 * a cutout, the shape of a face by its parts, the build of a body with its area on the picture, and the button that
 * puts all of a page on every other picture of the film.
 */
import * as React from 'react';
import { CopyCheck } from 'lucide-react';
import {
  bodyArea, BODY_KEYS, OUTLINE_STYLES, SIGNED_KEYS, videoEffects, VISION_DEFAULTS, VISION_PROPERTIES,
  type BeautyKey, type BodyKey, type OutlineStyle, type VideoEffects,
} from '@openfilm/film/page';
import { useT } from 'openfilm/studio/react';
import { areaCss, type Area, type AreaSession } from '../lib/effect-area';
import { areaProperty, BEAUTY_PROPERTIES, CUTOUT_PROPERTIES } from '../lib/effect-properties';
import type { Look, LookRead, LookSet } from '../lib/look';
import { ColorField, FieldRow, MIXED, Note, Section, Segmented, SliderField, Tile, Tiles, fieldStyles, type FieldApply } from './inspector-fields';
import { InspectorReadOnly, useSectionShown } from './InspectorWorkspace';

/** What the editor lends these pages: the area of a body control on the picture, and the film's other pictures. */
export interface EffectsHost {
  /** The area of the control that is open, shown over the clip it is for (null: none). */
  editArea(session: AreaSession | null): void;
  /** Every footage and still of the film on a track that is not locked: where it is, its own CSS. */
  clips(): { loc: string; css: string }[];
}

export type EffectKey = BeautyKey | BodyKey | 'texture' | 'edge' | 'shrink' | 'despill' | 'keyTolerance' | 'keySoftness' | 'outline' | 'outlineOffset';

const worked = new WeakMap<LookRead, VideoEffects>();
/** The effects one thing's CSS asks for, worked out once for each reading of it: a page asks for each control. */
export function effectsOf(read: LookRead): VideoEffects {
  let own = worked.get(read);
  if (!own) worked.set(read, own = videoEffects(read));
  return own;
}

/** One effect's slider; of several clips it says "Mixed" where they differ, and what it is given goes to each. */
export function EffectSlider({ look, name }: { look: Look; name: EffectKey }) {
  const t = useT();
  const signed = SIGNED_KEYS.includes(name);
  const at = (read: LookRead) => Math.round(effectsOf(read)[name] * 100);
  const to = (apply: FieldApply) => (read: LookRead): LookSet => ({ [VISION_PROPERTIES[name]]: String(apply(at(read)) / 100) });
  return (
    <SliderField
      label={t(`plugin.cut.videoEffects.${name}`)}
      value={look.common(at)}
      min={signed ? -100 : 0}
      max={100}
      /* where a double-click puts it back: what a new cutout or a new retouch starts with */
      neutral={Math.round(VISION_DEFAULTS[name] * 100)}
      unit="%"
      row={VISION_PROPERTIES[name]}
      onPreview={(_, apply) => look.preview(to(apply))}
      onCommit={(_, apply) => look.commit(to(apply))}
      onRevert={() => look.revert()}
    />
  );
}

/** Which of a few was open last, for the next clip too. */
const chosen = new Map<string, string>();
function useChoice<T extends string>(key: string, first: T): [T, (next: string) => void] {
  const [now, set] = React.useState<T>((chosen.get(key) as T | undefined) ?? first);
  return [now, (next) => { chosen.set(key, next); set(next as T); }];
}

/** Whether any of the things in hand has one of `keys` set. */
export const anySet = (look: Look, keys: readonly (BeautyKey | BodyKey)[]): boolean => look.common((read) => keys.some((key) => effectsOf(read)[key] !== 0)) !== false;

/* ───────────────────────────── the outline ───────────────────────────── */

/** Somebody, head and shoulders: what the styles are drawn around. */
const FIGURE = 'M12 4.6a3.5 3.5 0 0 1 2.1 6.3c2.7.8 4.6 3.2 4.6 6.1v2.4H5.3V17c0-2.9 1.9-5.3 4.6-6.1A3.5 3.5 0 0 1 12 4.6Z';
function OutlineFace({ style }: { style: 'none' | OutlineStyle }) {
  const around = (width: number, opacity = 1) => (
    <path d={FIGURE} transform="translate(12 12.4) scale(1.32) translate(-12 -12.4)" fill="none" stroke="currentColor" strokeWidth={width} strokeOpacity={opacity}
      strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" {...(style === 'dashed' ? { strokeDasharray: '2.6 3' } : {})} />
  );
  return (
    <svg width={30} height={30} viewBox="0 0 24 24" aria-hidden overflow="visible">
      {style === 'glow' ? <>{around(7, 0.14)}{around(4, 0.25)}{around(1.5)}</> : style === 'none' ? null : around(1.5)}
      <path d={FIGURE} fill="currentColor" fillOpacity={0.4} />
    </svg>
  );
}
/** How wide a line starts: a light needs more than a line. */
const OUTLINE_START: Record<OutlineStyle, number> = { solid: 0.3, dashed: 0.25, glow: 0.5 };

/** The line around what a cutout keeps: none, or one of its styles, and what that one has to set. */
export function OutlineSection({ look }: { look: Look }) {
  const t = useT();
  const styleOf = (read: LookRead) => { const own = effectsOf(read); return own.outline > 0 ? own.outlineStyle : 'none'; };
  const now = look.common(styleOf);
  const color = look.common((read) => effectsOf(read).outlineColor);
  const pick = (next: 'none' | OutlineStyle) => look.commit((read) => (next === 'none' ? { [VISION_PROPERTIES.outline]: null } : {
    '--of-cutout-outline-style': next === 'solid' ? null : next,
    ...(effectsOf(read).outline > 0 ? {} : { [VISION_PROPERTIES.outline]: String(OUTLINE_START[next]) }),
  }));
  const name = t('plugin.cut.videoEffects.outlineTitle');
  return (
    <Section id="cutout-outline" title={name}>
      <Tiles label={name}>
        {(['none', ...OUTLINE_STYLES] as const).map((style) => (
          <Tile key={style} label={t(`plugin.cut.videoEffects.outline_${style}`)} on={now === style} onPick={() => { if (now !== style) pick(style); }} data-outline={style}>
            <OutlineFace style={style} />
          </Tile>
        ))}
      </Tiles>
      {now === 'none' ? null : (
        <>
          <FieldRow label={t('plugin.cut.videoEffects.outlineColor')}>
            <ColorField opaque label={t('plugin.cut.videoEffects.outlineColor')} value={color}
              onPreview={(value) => look.preview(() => ({ '--of-cutout-outline-color': value }))}
              onCommit={(value) => look.commit(() => ({ '--of-cutout-outline-color': value }))} />
          </FieldRow>
          <EffectSlider look={look} name="outline" />
          <EffectSlider look={look} name="outlineOffset" />
        </>
      )}
    </Section>
  );
}

/* ───────────────────────────── the shape of a face ───────────────────────────── */

export const SHAPE_PARTS = {
  face: ['slim', 'smallFace', 'jaw', 'cheekbones', 'chin', 'forehead'],
  eyes: ['eyes', 'eyeDistance', 'eyeHeight', 'browHeight'],
  nose: ['nose', 'noseWing', 'noseLength'],
  mouth: ['smile', 'mouthSize', 'mouthHeight'],
} as const satisfies Record<string, readonly BeautyKey[]>;
type ShapePart = keyof typeof SHAPE_PARTS;

/** The face's shape, a part of it at a time. */
export function ShapeControls({ look }: { look: Look }) {
  const t = useT();
  const [part, setPart] = useChoice<ShapePart>('shape', 'face');
  return (
    <>
      <Segmented label={t('plugin.cut.videoEffects.group_reshape')} value={part} onChange={setPart}
        options={(Object.keys(SHAPE_PARTS) as ShapePart[]).map((one) => ({ value: one, label: t(`plugin.cut.videoEffects.part_${one}`), changed: anySet(look, SHAPE_PARTS[one]) }))} />
      {SHAPE_PARTS[part].map((name) => <EffectSlider key={name} look={look} name={name} />)}
    </>
  );
}

/* ───────────────────────────── the build of a body ───────────────────────────── */


/**
 * Longer legs, slimmer, enlarged: one at a time, its area on the picture while it is open here (one clip in hand). An
 * area is about where somebody stands until it is dragged.
 */
export function BodyControls({ look, clip, host }: {
  look: Look;
  /** The one clip in hand, its picture's width over its height; none for several. */
  clip?: { loc: string; id: string; ratio?: number } | null;
  host?: EffectsHost;
}) {
  const t = useT();
  const [tool, setTool] = useChoice<BodyKey>('body', 'bodyLegs');
  const shown = useSectionShown('beauty-adjust');
  const locked = React.useContext(InspectorReadOnly);
  const on = Boolean(clip && host) && shown && !locked;
  const area = look.common((read) => effectsOf(read)[`${tool}Area`] ?? bodyArea(tool, clip?.ratio));
  const latest = React.useRef(look);
  latest.current = look;
  const edit = host?.editArea;
  const key = on && area !== MIXED ? JSON.stringify([clip!.loc, clip!.id, tool, area]) : null;
  React.useEffect(() => {
    if (!edit) return;
    if (!key) { edit(null); return; }
    const [clipLoc, clipId, tool, area] = JSON.parse(key) as [string, string, BodyKey, Area];
    const put = (next: Area) => () => ({ [areaProperty(tool)]: areaCss(next) });
    edit({
      clipLoc, clipId, tool, area,
      preview: (next) => latest.current.preview(put(next)),
      commit: (next) => latest.current.commit(put(next)),
      cancel: () => latest.current.revert(),
    });
  }, [key, edit]);
  React.useEffect(() => () => edit?.(null), [edit]);
  return (
    <>
      <Segmented label={t('plugin.cut.videoEffects.group_body')} value={tool} onChange={setTool}
        options={BODY_KEYS.map((one) => ({ value: one, label: t(`plugin.cut.videoEffects.${one}`), changed: anySet(look, [one]) }))} />
      <EffectSlider key={tool} look={look} name={tool} />
      {on ? <Note>{t(`plugin.cut.videoEffects.area_${tool}`)}</Note> : null}
    </>
  );
}

/* ───────────────────────────── every other picture ───────────────────────────── */

/** All that a page writes. */
export const PAGE_PROPERTIES = { cutout: CUTOUT_PROPERTIES, beauty: BEAUTY_PROPERTIES } as const;
/** Everything of the retouching and the build taken off. */
export const NO_BEAUTY: LookSet = Object.fromEntries(PAGE_PROPERTIES.beauty.map((property) => [property, null]));

/** Puts all of a page on every other picture of the film, as one change; how many it went to is said for a moment. */
export function ToAll({ page, look, toAll }: { page: keyof typeof PAGE_PROPERTIES; look: Look; toAll: (set: LookSet) => Promise<number | null> }) {
  const t = useT();
  const [said, setSaid] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!said) return;
    const timer = window.setTimeout(() => setSaid(null), 4000);
    return () => window.clearTimeout(timer);
  }, [said]);
  const label = t('plugin.cut.inspector.colorApplyAll');
  const put = async () => {
    const set: LookSet = {};
    look.common((read) => { for (const property of PAGE_PROPERTIES[page]) set[property] = read(property) ?? null; return 0; });
    const n = await toAll(set);
    if (n != null) setSaid(t('plugin.cut.inspector.colorApplied').replace('{n}', String(n)));
  };
  return (
    <Section id={`${page}-all`} title={label} bare>
      {said ? <Note role="status">{said}</Note> : null}
      <button type="button" data-effects-to-all={page} title={t(`plugin.cut.videoEffects.toAll_${page}`)} onClick={() => { void put(); }} className={fieldStyles.button}>
        <CopyCheck size={14} aria-hidden /><span>{label}</span>
      </button>
    </Section>
  );
}

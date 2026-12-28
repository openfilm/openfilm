/**
 * How a picture looks, as the inspector shows it: crop and fill, appearance, adjustments, effects, type — the same
 * sections, the same controls, for a whole clip, a layer inside a page, and several of either.
 *
 * Each section works on a `Look`: one or more things, each read and written as standard CSS properties (see
 * lib/clip-look). A control turns what it is given into the properties to write for each thing (`LookEdit`), from
 * that thing's own values — so `+10` on several opacities raises each. What the properties are stored in (a clip's
 * `style` in film.html, a layer's override) is the panel's business, not the section's.
 */
import * as React from 'react';
import {
  AlignCenter, AlignJustify, AlignLeft, AlignRight, Ban, ChevronDown, Circle, Crop as CropIcon, Heart, Minus, PenTool, Plus, RotateCcw, Scan, Square,
  Star, Strikethrough, Underline,
} from 'lucide-react';

import { useLanguage, useLibraryIndex, useOwnFilter, type useT } from 'openfilm/studio/react';
import {
  ADJUST_KEYS, adjustOf, backdropBlurCss, backdropBlurOf, BLEND_MODES, cropCss, cropForRatio, cropOf, cropRatio,
  declarations, FADE_DEFAULT, filterNamed, filterParts, FINISH_KEYS, finishOf, framingCss, framingOf, gradeFilter, gradeOf, INNER_SHADOW_DEFAULT,
  withBoxShadow, innerShadowOf, outerShadowOf, ownedDeclaration, PLACED_STROKE_DEFAULT, placedStrokeCss, placedStrokeOf, pxOf,
  radiusCorners, SHADOW_DEFAULT, shadowOf, strokeOf, textColorCss, textColorOf, withAdjust, withGrade, withShadow,
  type AdjustKey, type Crop, type Fade, type FadeSide, type InnerShadow, type PlacedStroke, type Shadow,
  type StrokePosition, type StrokeStyle,
  MASK_FIELDS, MASK_SHAPES, MASK_STROKE_POSITIONS, fadeIn, maskCss, maskDefault, maskOf, maskOwned, maskStrokeOf, withFade,
  type Flip, type Mask, type MaskBox, type MaskShape, type MaskStroke, type MaskStrokePosition, type Motion,
  type Place,
} from '@openfilm/film/page';
import { flipIn, seenCorners, seenCrop, seenFade, seenFraming, seenMask, seenShadow } from '../lib/flip-look';
import { fittedPen, type MaskSession } from '../lib/stage-mask';
import type { ClipKeys, ClipsKeys } from '../lib/clip-keys';
import { previewSettled, type Look, type LookEdit, type LookRead, type LookSet } from '../lib/look';
import { apart as maskApart, keptKeys, keyedHere, keysOf, maskAll, maskAt, maskMark, maskMoves, maskSet, seenKeys, stillMask, type MaskChange, type MaskNumber, type MaskPart } from '../lib/mask-keys';
import { KeyMark, KeyNav } from './KeyframesSection';
import { nameOf } from 'openfilm/studio';
import { knownAvailable, stylesOf } from '../lib/font-menu';
import {
  NAMED_WEIGHTS, isItalic, joinFontFamily, parseStyleValue, snapStyle, splitFontFamily, styleOptions, styleValue, weightKey, weightNumber,
  type FontStyles,
} from '../lib/font-styles';
import { FONT_SIZES, metricOf } from '../lib/type-metrics';
import { familyRenders, useInstalledFonts, useProjectFonts } from '../lib/use-fonts';
import {
  ColorField, EdgeGlyph, FIELD, FieldRow, FontSizeGlyph, ICON, IconGroup, LetterSpacingGlyph, LineHeightGlyph, MIXED, MetricField, Note, NumField, ResetAction, RotateGlyph,
  Fold, Section, SectionAction, Segmented, SelectField, Settings, Shapes, SliderField, Switches, Tile, Tiles, ToggleRow, fieldStyles, type FieldApply,
} from './inspector-fields';
import { MaskFollowSection, type Footage } from './inspector-follow';
import { useSectionShown } from './InspectorWorkspace';
import { FinishFields } from './PictureSections';
import { FontFamilyPicker } from './FontFamilyPicker';
import { Popover } from 'openfilm/studio/ui';

type T = ReturnType<typeof useT>;

/** What a property is when nothing sets it: writing "none of mine" over a look the film's CSS gives, this is written. */
export const NEUTRAL: Record<string, string> = {
  opacity: '1', filter: 'none', 'clip-path': 'none', 'border-radius': '0', 'mix-blend-mode': 'normal', 'object-fit': 'contain',
  'object-position': '50% 50%', 'mask-image': 'none', border: 'none', 'text-transform': 'none',
  outline: 'none', 'outline-offset': '0px', 'box-shadow': 'none', 'backdrop-filter': 'none', 'text-decoration-line': 'none',
  'border-top-left-radius': '0', 'border-top-right-radius': '0', 'border-bottom-right-radius': '0', 'border-bottom-left-radius': '0',
};

/** Whether `v` looks as nothing set (`1`, `none`, `0px`, …). */
export function isNeutral(prop: string, v: string | undefined): boolean {
  if (v == null || v === '') return true;
  const s = v.trim().toLowerCase();
  if (s === NEUTRAL[prop]) return true;
  if (prop === 'opacity') return Number(s) === 1;
  if (prop.endsWith('-radius') || prop === 'outline-offset') return pxOf(s) === 0;
  if (prop === 'object-position') { const f = framingOf(s); return f != null && f[0] === 50 && f[1] === 50; }
  if (prop === 'border' || prop === 'outline') return strokeOf(s) === undefined;
  return s === 'none' || s === 'normal';
}

export const camelOf = (prop: string) => prop.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
export const kebabOf = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

/* ───────────────────────────── crop & fill ───────────────────────────── */

/** The crop's shapes, each drawn in its proportions: the whole picture, a crop of one's own, then the ratios. */
const RATIOS: { id: string; w: number; h: number; ratio?: number }[] = [
  { id: 'original', w: 19, h: 12 }, { id: 'free', w: 15, h: 15 }, { id: '16:9', w: 20, h: 11.25, ratio: 16 / 9 }, { id: '9:16', w: 10, h: 17.8, ratio: 9 / 16 },
  { id: '1:1', w: 14, h: 14, ratio: 1 }, { id: '4:3', w: 17.5, h: 13, ratio: 4 / 3 },
  /* portrait 3:4, the feeds' picture, asked for by people (2026-12-02) */
  { id: '3:4', w: 13, h: 17.5, ratio: 3 / 4 },
];

/**
 * A crop to a shape (centered) or of its edges, each by its number (`clip-path: inset()`, in % of the box, its corners
 * kept round; the numbers show once something is cropped), how the picture fills its box (`object-fit`), and, where it
 * fills it past its edges, which part shows (`object-position`). A `clip-path` of another shape is the raw CSS's, and
 * the crop is not shown over it.
 */
export function CropSection({
  look, t, fit, framing, box, own, onStartCrop,
}: {
  look: Look;
  t: T;
  /** Whether the picture can be fitted or framed in its box (a video, a still, an image): a page always shows whole. */
  fit: boolean;
  framing: boolean;
  /** The box on the stage (unturned): what a crop to a shape is worked out on. Unknown: no shapes. */
  box?: { w: number; h: number } | null;
  /** The picture's own size: the "Original" shape. */
  own?: { w: number; h: number } | null;
  onStartCrop?: () => void;
}) {
  /* each edge, and where the picture sits, as they are seen: on a picture turned over, the other side's */
  const cropNow = (read: LookRead) => { const c = cropOf(read('clip-path')); return c && seenCrop(c, flipIn(read)); };
  const framingNow = (read: LookRead) => { const f = framingOf(read('object-position')); return f && seenFraming(f, flipIn(read)); };
  const crop = look.common(cropNow);
  const fitValue = look.common((read) => {
    const v = read('object-fit') ?? 'contain';
    return v === 'cover' || v === 'fill' ? v : 'contain';
  });
  const frame = look.common(framingNow);
  const cropUnreadable = look.common((read) => cropOf(read('clip-path')) == null);
  const touched = look.common((read) => (cropOf(read('clip-path')) ?? [1]).some((v) => v > 0) || !isNeutral('object-position', read('object-position'))
    || (read('object-fit') ?? 'contain') !== 'contain');

  const cropEdit = (side: number, apply: FieldApply): LookEdit => (read): LookSet => {
    const now = cropNow(read);
    if (!now) return {};
    const next = [...now] as Crop;
    /* the opposite edge stays: the two never meet */
    next[side] = Math.max(0, Math.min(99 - now[(side + 2) % 4]!, round(apply(now[side]!), 2)));
    return { 'clip-path': cropCss(seenCrop(next, flipIn(read)), pxOf(read('border-radius')) ?? 0) };
  };
  const cropped = crop === MIXED || Boolean(crop && crop.some((v) => v > 0));
  /* a crop of one's own asked for, nothing cut away yet: its numbers show */
  const [free, setFree] = React.useState(false);
  const shape = (() => {
    if (!cropped) return free ? 'free' : 'original';
    if (!box || crop === MIXED || !crop) return 'free';
    const now = cropRatio(crop, box.w, box.h);
    for (const { id, ratio } of RATIOS) {
      if (!ratio) continue;
      /* a crop to a shape is centered, and as large as fits */
      const want = cropForRatio(box.w, box.h, ratio);
      if (Math.abs(now - ratio) / ratio < 0.005 && want.every((v, i) => Math.abs(v - crop[i]!) < 0.1)) return id;
    }
    return 'free';
  })();
  const toShape = (id: string) => {
    setFree(id === 'free');
    if (id === 'free' || !box) return;
    const ratio = RATIOS.find((r) => r.id === id)?.ratio;
    if (!ratio) { if (cropped) look.commit((read) => ({ 'clip-path': cropCss([0, 0, 0, 0], pxOf(read('border-radius')) ?? 0) })); return; }
    look.commit((read) => ({ 'clip-path': cropCss(cropForRatio(box.w, box.h, ratio), pxOf(read('border-radius')) ?? 0) }));
  };
  const side = (i: 0 | 1 | 2 | 3, edge: FadeSide, label: string) => (
    <NumField
      label={label}
      prefix={<EdgeGlyph side={edge} />}
      value={crop === MIXED || !crop ? MIXED : crop[i]}
      unit="%"
      min={0}
      max={99}
      step={0.5}
      onPreview={(_, apply) => look.preview(cropEdit(i, apply))}
      onCommit={(_, apply) => look.commit(cropEdit(i, apply))}
      onRevert={() => look.revert()}
    />
  );
  const framed = frame !== MIXED && frame != null && (frame[0] !== 50 || frame[1] !== 50);
  const shaped = Boolean(box);
  return (
    <Section
      id="crop"
      title={t('plugin.cut.inspector.cropFill')}
      aside={(
        <>
          <ResetAction
            show={touched === true || touched === MIXED}
            onClick={() => { setFree(false); look.commit(() => ({ 'object-fit': null, 'object-position': null, 'clip-path': null })); }}
          />
          {onStartCrop ? (
            <button type="button" onClick={onStartCrop} className={fieldStyles.link}>
              <CropIcon size={13} />{t('plugin.cut.inspector.cropStart')}
            </button>
          ) : null}
        </>
      )}
    >
      {cropUnreadable === false ? (
        <>
          {shaped ? (
            <Shapes
              label={t('plugin.cut.inspector.cropShape')}
              value={shape}
              options={RATIOS.map((r) => {
                const label = r.id === 'free' ? t('plugin.cut.inspector.cropFree') : r.id === 'original' ? t('plugin.cut.inspector.cropOriginal') : r.id;
                /* the picture's own shape, drawn as it is */
                const k = r.id === 'original' && own && own.h > 0 ? Math.min(20 / own.w, 18 / own.h) : null;
                return { value: r.id, label, w: k ? own!.w * k : r.w, h: k ? own!.h * k : r.h, ...(r.id === 'free' ? { dashed: true } : {}) };
              })}
              onChange={toShape}
            />
          ) : null}
          {!shaped || shape !== 'original' ? (
            <>
              <FieldRow label={t('plugin.cut.inspector.cropVertical')}>
                {side(0, 'top', t('plugin.cut.inspector.cropTop'))}
                {side(2, 'bottom', t('plugin.cut.inspector.cropBottom'))}
              </FieldRow>
              <FieldRow label={t('plugin.cut.inspector.cropHorizontal')}>
                {side(3, 'left', t('plugin.cut.inspector.cropLeft'))}
                {side(1, 'right', t('plugin.cut.inspector.cropRight'))}
              </FieldRow>
            </>
          ) : null}
        </>
      ) : (
        <Note>{t('plugin.cut.inspector.cropCustom')}</Note>
      )}
      {fit ? (
        <FieldRow label={t('plugin.cut.inspector.fitName')} title={t('plugin.cut.inspector.fit')}>
          <Segmented
            label={t('plugin.cut.inspector.fit')}
            value={fitValue}
            options={[
              { value: 'contain', label: t('plugin.cut.inspector.fitContain') },
              { value: 'cover', label: t('plugin.cut.inspector.fitCover') },
              { value: 'fill', label: t('plugin.cut.inspector.fitFill') },
            ]}
            /* said outright: "none of mine" on a picture in a page brings back the page's own, which for an <img> is
               stretched (CSS's fill) */
            onChange={(v) => look.commit(() => ({ 'object-fit': v }))}
          />
        </FieldRow>
      ) : null}
      {/* which part of the picture shows, where it is larger than its box */}
      {framing && frame !== null && (fitValue === 'cover' || fitValue === MIXED || framed) ? (
        <FieldRow label={t('plugin.cut.inspector.framingName')} title={t('plugin.cut.inspector.framing')}>
          {([0, 1] as const).map((axis) => {
            const edit = (apply: FieldApply): LookEdit => (read) => {
              const now = framingNow(read) ?? [50, 50];
              const next: [number, number] = [...now];
              next[axis] = round(apply(now[axis]), 2);
              return { 'object-position': framingCss(seenFraming(next, flipIn(read))) };
            };
            return (
              <NumField
                key={axis}
                label={axis === 0 ? t('plugin.cut.inspector.framingX') : t('plugin.cut.inspector.framingY')}
                prefix={axis === 0 ? 'X' : 'Y'}
                value={frame === MIXED ? MIXED : frame[axis]}
                unit="%"
                min={-100}
                max={200}
                onPreview={(_, apply) => look.preview(edit(apply))}
                onCommit={(_, apply) => look.commit(edit(apply))}
                onRevert={() => look.revert()}
              />
            );
          })}
        </FieldRow>
      ) : null}
    </Section>
  );
}

/* ───────────────────────────── mask ───────────────────────────── */

/** A thing's mask as it is seen (its picture may be turned over), and what is written for it to be seen as `next`. */
const maskNow = (read: LookRead, box: MaskBox | null) => {
  const mask = maskOf(read('mask-image'), read('mask-composite'), box);
  return mask && seenMask(mask, flipIn(read));
};
const maskWritten = (read: LookRead, next: Mask | null, box: MaskBox | null, ...stroke: [MaskStroke | null] | []): LookSet => (
  maskCss(read, next && seenMask(next, flipIn(read)), box, ...stroke) ?? {});

/** The box of the `i`th thing in hand, null where it is not known. */
type BoxAt = (i: number) => MaskBox | null;

/** The shape buttons' glyphs: a line, a band, then lucide's. */
export function MaskGlyph({ shape }: { shape: MaskShape | 'none' }) {
  if (shape === 'linear' || shape === 'mirror') {
    return (
      <svg width={ICON} height={ICON} viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden>
        <rect x="1.5" y="1.5" width="11" height="11" rx="2" />
        {shape === 'linear'
          ? <path d="M1.5 7.5h11V10.5a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2z" fill="currentColor" stroke="none" />
          : <path d="M1.5 5h11v4h-11z" fill="currentColor" stroke="none" />}
      </svg>
    );
  }
  const Icon = { none: Ban, ellipse: Circle, rect: Square, star: Star, heart: Heart, pen: PenTool }[shape];
  return <Icon size={ICON} strokeWidth={1.6} />;
}

/**
 * A mask: a shape the picture shows through (or, inverted, is hidden by), placed, sized, turned and
 * feathered in % of the box. Written as `mask-image` layers (lib/clip-mask: what each shape is in CSS, and how it sits
 * with the faded edges, which share the property, and with the crop's clip-path). A mask written by hand is "custom":
 * the raw CSS (Advanced) has it.
 *
 * While these controls are on screen the mask's outline and handles are on the picture (`onEditMask`, see
 * lib/stage-mask): the stage previews a drag and writes once, at the release. A shape of one's own (the pen) is drawn
 * there: the picture shows whole until its line is closed, and nothing is written before.
 *
 * With `keys` (one clip) each row has its keyframe mark and the head all of them: the numbers are the mask's where the
 * playhead is, and one that moves is changed by a keyframe there.
 */
export function MaskSection({
  look, t, box, boxes, target, onEditMask, ask, onAsked, keys, each, footage,
}: {
  look: Look;
  t: T;
  /** The box on the stage (unturned): its proportions place a line's stops. Unknown: as if square. */
  box?: MaskBox | null;
  /** Several clips: each one's box. */
  boxes?: readonly (MaskBox | null)[];
  /** Whose mask, for the stage's handles. */
  target?: MaskSession['target'] | null;
  onEditMask?: (session: MaskSession | null) => void;
  /** A shape picked on the picture (its clip menu's Mask): put on, with its handles, once. */
  ask?: { shape: MaskShape | 'none'; n: number } | null;
  onAsked?: () => void;
  keys?: ClipKeys | null;
  each?: ClipsKeys | null;
  /** A video's: its mask can go with what is under it. */
  footage?: Footage | null;
}) {
  const usable = (b: MaskBox | null | undefined) => (b && b.w > 0 && b.h > 0 ? b : null);
  const mbox = usable(box);
  const boxAt: BoxAt = (i) => (boxes ? usable(boxes[i]) : mbox);
  /* one shape on all of them, though its numbers differ (a circle is less wide of a wider picture): its rows show, each
     number by itself */
  const shape = look.common((read, i) => { const m = maskNow(read, boxAt(i)); return m === null ? null : m?.shape ?? 'none'; });
  const of = <V,>(part: (m: Mask) => V) => look.common((read, i) => { const m = maskNow(read, boxAt(i)); return m ? part(m) : undefined; });
  const one = shape === MIXED || shape === null || shape === 'none' ? null : shape;
  const custom = shape === null;
  const own = one ? of((m) => m) : null;
  /* as written, before it is turned over with its picture: what keyframes are of */
  const written = keys && one ? look.common((read) => maskOf(read('mask-image'), read('mask-composite'), mbox)) : null;
  const flip = look.common((read) => flipIn(read));
  const at = keys?.at ?? 0;
  /* its keyframes, once it has any: where the playhead is they say the numbers, and take what is changed */
  const moved = keys && written && written !== MIXED && flip !== MIXED && maskMoves(written.shape, keys.motion) ? { keys, written, flip } : null;
  const now = moved ? seenMask(maskAt(moved.written, moved.keys.motion, at), moved.flip) : own;
  const editing = useSectionShown('mask');
  const canEdit = Boolean(onEditMask && target);
  /* a shape is being drawn on the picture of this thing */
  const targetKey = target ? JSON.stringify(target) : null;
  const [drawing, setDrawing] = React.useState<string | null>(null);
  const draws = canEdit && drawing != null && drawing === targetKey;

  /* the shape's stroke (a filter) is drawn again with it */
  const write = (next: Mask | null): LookEdit => (read, i) => maskWritten(read, next, boxAt(i));
  const edit = (fn: (m: Mask) => Mask): LookEdit => (read, i) => {
    const m = maskNow(read, boxAt(i));
    return m ? write(fn(m))(read, i) : {};
  };
  /* one that moves is shown still, as it is changed, at the moment it is changed at */
  const show = (fn: (m: Mask) => Mask) => look.preview(moved
    ? (read) => ({ ...maskWritten(read, fn(now as Mask), mbox), animation: stillMask(read('animation')) })
    : edit(fn));
  /** A mask of its own numbers with its clip's keyframes, written together. */
  const put = (next: MaskChange, k: ClipKeys) => {
    const [set] = look.take((read) => maskCss(read, next.mask, mbox) ?? {});
    k.commit(next.motion, set ?? {});
  };
  /** An edit of several, the keyframes of those that move with it. */
  const together = (next: LookEdit, motionOf: (m: Mask, motion: Motion, flip: Flip | null) => Motion) => {
    if (!each?.motions.some((m) => Object.keys(maskApart(m).mask).length)) { look.commit(next); return; }
    const motions = [...each.motions];
    const sets = look.take((read, i) => {
      const m = maskOf(read('mask-image'), read('mask-composite'), boxAt(i));
      if (m) motions[i] = motionOf(m, each.motions[i]!, flipIn(read));
      return next(read, i);
    });
    each.commit(sets.map((set, i) => ({ set, motion: motions[i]! })));
  };
  const save = (fn: (m: Mask) => Mask, near = false) => {
    if (!moved) { together(edit(fn), (m, motion, turned) => maskAll(m, motion, fn, turned)); return; }
    const next = maskSet(moved.written, moved.keys.motion, moved.keys.at == null ? null : at, now as Mask, fn(now as Mask), moved.keys.frame, { flip: moved.flip, near });
    if (next) put(next, moved.keys); else look.revert();
  };
  /** Keyframes changed as they are seen (what was followed under it), its own numbers left as they are. */
  const followed = (change: (motion: Motion) => Motion) => {
    if (keys && written && written !== MIXED && flip !== MIXED) put({ mask: written, motion: seenKeys(change(seenKeys(keys.motion, flip)), flip) }, keys);
  };
  /** A shape put on, or one of its own (`drawn`) that was drawn on the picture. */
  const pick = (shape: string, drawn?: Mask) => {
    if (drawing) { setDrawing(null); if (!drawn) look.revert(); }
    if (shape === 'pen' && !drawn) { if (canEdit && !custom) { setDrawing(targetKey); look.preview(write(null)); } return; }
    const to = shape === 'none' ? null : shape as MaskShape;
    const next: LookEdit = (read, i) => {
      if (!to) return write(null)(read, i);
      const m = maskNow(read, boxAt(i));
      return m === null ? {} : write(drawn ?? maskDefault(to, boxAt(i), m))(read, i);
    };
    /* keyframes another shape has no use for go with the one there was */
    if (!moved) { together(next, (m, motion) => keptKeys(motion, m.shape, to)); return; }
    const [set] = look.take(next);
    moved.keys.commit(keptKeys(moved.keys.motion, moved.written.shape, to), set ?? {});
  };

  React.useEffect(() => {
    if (!ask) return;
    pick(ask.shape);
    onAsked?.();
  }, [ask?.n]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the stage's handles: the mask as written, written back through this look (one change at the release) */
  /* a line whose points were moved is fitted to them again, as wide and high as it reaches (not one that moves: its
     keyframes are of the size it has) */
  const fit = (m: Mask) => (moved || !mbox || m.shape !== 'pen' ? m : fittedPen(m, mbox));
  const hands = { show, save, followed, revert: () => look.revert(), fit, drawn: (m: Mask) => pick('pen', m), giveUp: () => { setDrawing(null); look.revert(); } };
  const handsRef = React.useRef(hands);
  handsRef.current = hands;
  const maskKey = !editing || !canEdit ? null : draws ? 'draw' : now && now !== MIXED ? JSON.stringify(now) : null;
  const nowRef = React.useRef(now);
  nowRef.current = now;
  const given = React.useRef(false);
  React.useEffect(() => {
    if (!onEditMask) return;
    /* only its own are taken off: a layer of color has its shape's there too (ColorPlace) */
    if (!maskKey || !targetKey) { if (given.current) onEditMask(null); given.current = false; return; }
    given.current = true;
    const was = nowRef.current && nowRef.current !== MIXED ? nowRef.current : maskDefault('ellipse');
    onEditMask({
      target: JSON.parse(targetKey) as MaskSession['target'],
      mask: maskKey === 'draw' ? was : JSON.parse(maskKey) as Mask,
      preview: (m) => handsRef.current.show(() => m),
      commit: (m) => handsRef.current.save(() => handsRef.current.fit(m), true),
      cancel: () => handsRef.current.revert(),
      ...(maskKey === 'draw' ? { draw: { done: (m: Mask) => handsRef.current.drawn(m), cancel: () => handsRef.current.giveUp() } } : {}),
    });
  }, [maskKey, targetKey, onEditMask]);
  React.useEffect(() => () => { if (given.current) onEditMask?.(null); }, [onEditMask]);

  const valueOf = (key: MaskNumber) => (moved ? round((now as Mask)[key], 2) : of((m) => m[key]));
  /* a row's keyframe mark, and the head's for all of them */
  const press = (part: MaskPart | null) => { if (keys && written && written !== MIXED && keys.at != null) put(maskMark(written, keys.motion, part, at, keys.frame), keys); };
  const mark = (part: MaskPart) => (keys && one ? {
    nav: <KeyMark t={t} keys={keysOf(one, keys.motion, part)} on={keys.at != null} at={at} frame={keys.frame} onDiamond={() => press(part)} />,
    'data-key-row': `mask-${part}`,
  } : {});
  const inverted = of((m) => m.invert);

  return (
    <>
      <Section id="mask" title={t('plugin.cut.inspector.mask')} bare>
        {shape === null ? <Note>{t('plugin.cut.inspector.maskCustom')}</Note> : null}
        <Tiles label={t('plugin.cut.inspector.maskShape')}>
          {/* one's own shape is drawn on the picture of the one thing in hand */}
          {(['none', ...MASK_SHAPES] as const).filter((s) => s !== 'pen' || canEdit || shape === 'pen').map((s) => (
            <Tile key={s} label={t(`plugin.cut.inspector.maskShapes.${s}`)} on={draws ? s === 'pen' : shape === s}
              onPick={() => { if (s !== 'pen' || (shape !== 'pen' && !draws)) pick(s); }} data-mask-shape={s}>
              <MaskFace shape={s} />
            </Tile>
          ))}
        </Tiles>
        {draws ? (
          <Note>
            {t('plugin.cut.inspector.maskDrawing')}
            <button type="button" className="ml-1.5 font-medium text-[var(--accent)]" onClick={() => hands.giveUp()}>{t('plugin.cut.inspector.maskDrawCancel')}</button>
          </Note>
        ) : null}
      </Section>
      {one && !draws ? (
        <Section id="mask-shape" title={t(`plugin.cut.inspector.maskShapes.${one}`)}
          {...(keys ? {
            aside: <KeyNav t={t} keys={keysOf(one, keys.motion, null)} on={keys.at != null} at={at} frame={keys.frame} here={keyedHere(one, keys.motion, null, keys.at, keys.frame)}
              label={t('plugin.cut.inspector.maskKeyAll')} onDiamond={() => press(null)} onSeek={keys.onSeek} />,
          } : {})}>
          {one === 'pen' && canEdit ? (
            <FieldRow label={t('plugin.cut.inspector.maskLine')}>
              <button type="button" data-mask-redraw="" onClick={() => pick('pen')} className={fieldStyles.button}><span>{t('plugin.cut.inspector.maskRedraw')}</span></button>
            </FieldRow>
          ) : null}
          <MaskNumbers shape={one} valueOf={valueOf} mark={mark} onPreview={show} onCommit={save} onRevert={() => look.revert()} t={t} />
          <ToggleRow label={t('plugin.cut.inspector.maskInvert')} on={inverted === true} onChange={(on) => save((m) => ({ ...m, invert: on }))} />
          <MaskStrokeFields look={look} t={t} boxAt={boxAt} />
        </Section>
      ) : null}
      {footage && keys && one && mbox && now && now !== MIXED && written && written !== MIXED && flip !== MIXED && !draws ? (
        <MaskFollowSection footage={footage} mask={now} box={mbox} keys={keys} onCommit={(change) => handsRef.current.followed(change)} />
      ) : null}
    </>
  );
}

/**
 * A shape's numbers, a row for each thing it has: where it is, how large, how far turned, how round its corners and how
 * soft its edge. A field's change is a function of the mask it is in (each of several by itself). `row`: what their
 * keyframes are called (`mask-feather`).
 */
export function MaskNumbers<M extends Place>({ shape, valueOf, mark, onPreview, onCommit, onRevert, disabled = false, row = 'mask', t }: {
  shape: Place['shape'];
  valueOf: (key: MaskNumber) => number | undefined | typeof MIXED;
  /** A row's keyframe mark, and its name. */
  mark: (part: MaskPart) => { nav?: React.ReactNode; 'data-key-row'?: string };
  onPreview: (change: (m: M) => M) => void;
  onCommit: (change: (m: M) => M) => void;
  onRevert: () => void;
  disabled?: boolean;
  row?: string;
  t: T;
}) {
  const fields = shape === 'person' ? null : MASK_FIELDS[shape];
  const num = (key: 'x' | 'y' | 'w' | 'h' | 'rotate', label: string, prefix: React.ReactNode, unit: string, range: { min?: number; max?: number } = {}) => {
    const change = (apply: FieldApply) => (m: M) => ({ ...m, [key]: round(apply(m[key]), 2) });
    return <NumField label={label} prefix={prefix} value={valueOf(key)} unit={unit} {...range} disabled={disabled} onPreview={(_, apply) => onPreview(change(apply))} onCommit={(_, apply) => onCommit(change(apply))} onRevert={onRevert} />;
  };
  const slide = (key: 'feather' | 'radius', label: string, max: number, fieldMax: number) => {
    const change = (apply: FieldApply) => (m: M) => ({ ...m, [key]: Math.max(0, Math.min(fieldMax, round(apply(m[key])))) });
    const { nav } = mark(key);
    return (
      <SliderField label={label} row={`${row}-${key}`} {...(nav ? { nav } : {})} value={valueOf(key)} min={0} max={max} fieldMax={fieldMax} neutral={0} unit="%" disabled={disabled}
        onPreview={(_, apply) => onPreview(change(apply))} onCommit={(_, apply) => onCommit(change(apply))} onRevert={onRevert} />
    );
  };
  return (
    <>
      {fields ? (
        <FieldRow label={t('plugin.cut.inspector.place')} {...mark('place')}>
          {num('x', t('plugin.cut.inspector.maskX'), 'X', '%', { min: -500, max: 600 })}
          {num('y', t('plugin.cut.inspector.maskY'), 'Y', '%', { min: -500, max: 600 })}
        </FieldRow>
      ) : null}
      {fields?.size === 'box' ? (
        <FieldRow label={t('plugin.cut.inspector.size')} {...mark('size')}>
          {num('w', t('plugin.cut.inspector.maskW'), 'W', '%', { min: 0.5, max: 1000 })}
          {num('h', t('plugin.cut.inspector.maskH'), 'H', '%', { min: 0.5, max: 1000 })}
        </FieldRow>
      ) : null}
      {fields?.size === 'band' ? (
        <FieldRow label={t('plugin.cut.inspector.maskBand')} {...mark('size')}>
          {num('h', t('plugin.cut.inspector.maskBand'), <LineHeightGlyph />, '%', { min: 0.5, max: 1000 })}
          <span />
        </FieldRow>
      ) : null}
      {fields?.rotate ? (
        <FieldRow label={t('plugin.cut.inspector.rotate')} {...mark('rotate')}>
          {num('rotate', t('plugin.cut.inspector.rotate'), <RotateGlyph />, '°')}
          <span />
        </FieldRow>
      ) : null}
      {fields?.radius ? slide('radius', t('plugin.cut.inspector.radius'), 100, 500) : null}
      {!fields || fields.feather ? slide('feather', t('plugin.cut.inspector.maskFeather'), 50, 100) : null}
    </>
  );
}

/** What a mask leaves of a picture: its shape, light, on the tile. */
export function MaskFace({ shape }: { shape: MaskShape | 'none' }) {
  if (shape === 'none') return <Ban size={18} strokeWidth={1.4} />;
  const solid = { fill: 'currentColor', stroke: 'none' } as const;
  if (shape === 'linear' || shape === 'mirror') {
    return (
      <svg width="100%" height="100%" viewBox="0 0 68 50" preserveAspectRatio="none" aria-hidden>
        <defs>
          <linearGradient id={`of-mask-${shape}`} x1="0" y1="0" x2="0" y2="1">
            {(shape === 'linear' ? [[0, 0], [0.4, 0], [0.62, 1], [1, 1]] : [[0, 0], [0.2, 0], [0.34, 1], [0.66, 1], [0.8, 0], [1, 0]]).map(([at, o]) => <stop key={at} offset={at} stopColor="currentColor" stopOpacity={o} />)}
          </linearGradient>
        </defs>
        <rect width="68" height="50" fill={`url(#of-mask-${shape})`} opacity="0.8" />
      </svg>
    );
  }
  if (shape === 'rect') return <span style={{ width: '56%', height: '58%', borderRadius: 3, background: 'currentColor', opacity: 0.8 }} />;
  if (shape === 'pen') {
    const [d, points] = ['M9 23C5 14 12 5 22 7C31 9 38 3 41 12C44 21 34 31 24 29C17 28 12 30 9 23Z', [[9, 23], [22, 7], [41, 12], [24, 29]]] as const;
    return (
      <svg width="50" height="36" viewBox="0 0 50 36" aria-hidden>
        <path d={d} {...solid} opacity="0.8" />
        {points.map(([x, y]) => <rect key={x} x={x - 2} y={y - 2} width="4" height="4" rx="1" fill="currentColor" stroke="var(--surface-2, #fff)" strokeWidth="1" />)}
      </svg>
    );
  }
  const Icon = { ellipse: Circle, star: Star, heart: Heart }[shape];
  return <Icon size={28} {...solid} opacity={0.8} />;
}

/* a new stroke, px on the stage */
const MASK_STROKE_PX = 4;

/**
 * The mask's stroke (lib/clip-mask maskCss): along the shape's edge, inside, across or outside it, in a color. Its
 * width is in px on the stage, kept as % of the box's shorter side (as the feather), so it scales with the box.
 */
function MaskStrokeFields({ look, t, boxAt }: { look: Look; t: T; boxAt: BoxAt }) {
  const shortAt = (i: number) => { const box = boxAt(i); return box ? Math.min(box.w, box.h) : 100; };
  const drawn = look.common((read) => { const s = maskStrokeOf(read('filter')); return s === null ? null : Boolean(s); });
  /* a filter written by hand takes no stroke from here */
  const readable = look.common((read) => filterParts(read('filter')) != null) !== false;
  const edit = (part: (now: MaskStroke, i: number) => Partial<MaskStroke>): LookEdit => (read, i) => {
    const m = maskNow(read, boxAt(i));
    if (!m) return {};
    const now = maskStrokeOf(read('filter')) ?? { width: (MASK_STROKE_PX / shortAt(i)) * 100, color: '#ffffff', position: 'center' as const };
    return maskWritten(read, m, boxAt(i), { ...now, ...part(now, i) });
  };
  const remove: LookEdit = (read, i) => {
    const m = maskNow(read, boxAt(i));
    return m ? maskWritten(read, m, boxAt(i), null) : {};
  };
  const pxOfWidth = (w: number, i: number) => round((w / 100) * shortAt(i), 1);
  const width = (apply: FieldApply): LookEdit => edit((now, i) => ({ width: (Math.max(0, apply(pxOfWidth(now.width, i))) / shortAt(i)) * 100 }));
  if (drawn === null || (!drawn && !readable)) return null;
  return (
    <ToggleRow
      label={t('plugin.cut.inspector.maskStroke')}
      on={drawn === true}
      onChange={(on) => look.commit(on ? edit(() => ({})) : remove)}
    >
      {drawn === true ? (
        <>
          <FieldRow label={t('plugin.cut.inspector.color')}>
            <ColorField
              label={t('plugin.cut.inspector.strokeColor')}
              value={look.common((read) => maskStrokeOf(read('filter'))?.color ?? '')}
              onPreview={(c) => look.preview(edit(() => ({ color: c })))}
              onCommit={(c) => look.commit(edit(() => ({ color: c })))}
            />
          </FieldRow>
          <SliderField
            label={t('plugin.cut.inspector.strokeWidth')}
            value={look.common((read, i) => { const w = maskStrokeOf(read('filter'))?.width; return w == null ? undefined : pxOfWidth(w, i); })}
            unit="px"
            min={0}
            max={40}
            fieldMax={1000}
            onPreview={(_, apply) => look.preview(width(apply))}
            onCommit={(_, apply) => look.commit(width(apply))}
            onRevert={() => look.revert()}
          />
          <FieldRow label={t('plugin.cut.inspector.strokePosition')}>
            <Segmented
              label={t('plugin.cut.inspector.strokePosition')}
              value={look.common((read) => maskStrokeOf(read('filter'))?.position ?? 'center')}
              options={MASK_STROKE_POSITIONS.map((p) => ({ value: p, label: t(`plugin.cut.inspector.strokePositions.${p}`) }))}
              onChange={(v) => look.commit(edit(() => ({ position: v as MaskStrokePosition })))}
            />
          </FieldRow>
        </>
      ) : null}
    </ToggleRow>
  );
}

/* ───────────────────────────── appearance ───────────────────────────── */

/** Opacity (`opacity`) and blending (`mix-blend-mode`), with names people use; `children` adds fills. */
/** A box's four corners (CSS order: top left, top right, bottom right, bottom left). */
const CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const;
type Corner = (typeof CORNERS)[number];

/**
 * Corner radius: one number for all four, or (the button by its name) each corner its own. A crop cuts the
 * box's own corners away, so it carries the same roundness (one for all: a crop's shape rounds its corners alike).
 */
function RadiusField({ look, t }: { look: Look; t: T }) {
  /* the shorthand, as written or as the page draws it */
  const cornersNow = (read: LookRead) => seenCorners(radiusCorners(read('border-radius')), flipIn(read));
  const cornerOf = (read: LookRead, c: Corner) => cornersNow(read)[CORNERS.indexOf(c)]!;
  const corners = look.common((read) => CORNERS.map((c) => cornerOf(read, c)).join(' '));
  const uneven = corners !== MIXED && new Set(corners.split(' ')).size > 1;
  const [each, setEach] = React.useState(uneven);
  React.useEffect(() => { if (uneven) setEach(true); }, [uneven]);
  const cropped = (read: LookRead) => { const now = cropOf(read('clip-path')); return now && now.some((v) => v > 0) ? now : null; };
  const all = look.common((read) => (CORNERS.every((c) => cornerOf(read, c) === cornerOf(read, 'top-left')) ? cornerOf(read, 'top-left') : MIXED));
  const allEdit = (apply: FieldApply): LookEdit => (read) => {
    const r = Math.max(0, round(apply(cornerOf(read, 'top-left'))));
    const crop = cropped(read);
    return { 'border-radius': r > 0 ? `${r}px` : null, ...(crop ? { 'clip-path': cropCss(crop, r) } : {}) };
  };
  const cornerEdit = (corner: Corner, apply: FieldApply): LookEdit => (read) => {
    const now = cornersNow(read);
    now[CORNERS.indexOf(corner)] = Math.max(0, round(apply(now[CORNERS.indexOf(corner)]!)));
    return { 'border-radius': now.every((v) => v === 0) ? null : seenCorners(now, flipIn(read)).map((v) => `${v}px`).join(' ') };
  };
  const bind = (edit: (apply: FieldApply) => LookEdit) => ({
    onPreview: (_: number, apply: FieldApply) => look.preview(edit(apply)),
    onCommit: (_: number, apply: FieldApply) => look.commit(edit(apply)),
    onRevert: () => look.revert(),
  });
  const croppedNow = look.common((read) => cropped(read) != null) === true;
  const split = each && !croppedNow;
  const eachButton = (
    <SectionAction label={croppedNow ? t('plugin.cut.inspector.cornersCropped') : t('plugin.cut.inspector.cornersEach')} disabled={croppedNow} pressed={split} onClick={() => setEach((v) => !v)}>
      <Scan size={13} />
    </SectionAction>
  );
  const corner = (c: Corner) => (
    <NumField label={t(`plugin.cut.inspector.corners.${c}`)} prefix={<CornerGlyph corner={c} />} unit="px"
      value={look.common((read) => cornerOf(read, c))} min={0} max={100_000} {...bind((apply) => cornerEdit(c, apply))} />
  );
  return split ? (
    <>
      <FieldRow label={t('plugin.cut.inspector.radius')} aux={eachButton}>{corner('top-left')}{corner('top-right')}</FieldRow>
      <FieldRow label="">{corner('bottom-left')}{corner('bottom-right')}</FieldRow>
    </>
  ) : (
    <SliderField label={t('plugin.cut.inspector.radius')} aux={eachButton} value={all} unit="px" min={0} max={200} fieldMax={100_000} {...bind(allEdit)} />
  );
}

/** A corner's mark: the quarter of a rounded square at that corner. */
function CornerGlyph({ corner }: { corner: Corner }) {
  const turn = { 'top-left': 0, 'top-right': 90, 'bottom-right': 180, 'bottom-left': 270 }[corner];
  return (
    <svg width="9" height="9" viewBox="0 0 9 9" aria-hidden style={{ transform: `rotate(${turn}deg)` }}>
      <path d="M1.5 8V5a3.5 3.5 0 0 1 3.5-3.5H8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/**
 * What the things in hand looked like before a menu showed something else on the picture (a hovered font, weight,
 * size or blend mode, shown on the picture before it is picked): the stage measures a layer again after
 * each preview, so by then it reads as the preview. Giving up (`restore`) paints that back; a pick (`commit`) keeps it.
 */
function usePreviewed(look: Look) {
  const before = React.useRef<Record<string, string> | null>(null);
  const remember = (props: readonly string[]) => {
    const now = look.common((read) => Object.fromEntries(props.map((p) => [p, read(p) ?? TYPE_NEUTRAL[p] ?? ''])));
    if (now !== MIXED) before.current = { ...now, ...before.current };
  };
  const restore = () => {
    const was = before.current;
    before.current = null;
    if (was) { look.preview(() => was); previewSettled(); } else look.revert();
  };
  /** Show an edit, what it changes remembered first. */
  const preview = (edit: LookEdit) => {
    const keys = look.common((read, i) => Object.keys(edit(read, i)).sort());
    remember(keys === MIXED ? [] : keys);
    look.preview(edit);
  };
  const commit = (edit: LookEdit) => { before.current = null; look.commit(edit); };
  return { before, remember, restore, preview, commit };
}

/**
 * A clip's opacity keyframes (Cut's: KeyframesSection): its value at the playhead, a value set there as a keyframe
 * once it moves, and its mark before the row.
 */
export interface OpacityKey { value: number; moving: boolean; set: (n: number) => void; nav: React.ReactNode }

/**
 * Opacity, corner radius (`radius`: for what has corners: a box, a picture, a line with its own fill) and blending;
 * `children` follow them (a clip's fades).
 */
export function AppearanceSection({ look, t, children, radius = false, aside, opacityKey }: { look: Look; t: T; children?: React.ReactNode; radius?: boolean; aside?: React.ReactNode; opacityKey?: OpacityKey }) {
  const previewed = usePreviewed(look);
  const opacity = look.common((read) => {
    const v = Number(read('opacity') ?? 1);
    return Number.isFinite(v) ? round(v * 100) : 100;
  });
  const blend = look.common((read) => read('mix-blend-mode') ?? 'normal');
  const opacityEdit = (apply: FieldApply): LookEdit => (read) => {
    const now = Number(read('opacity') ?? 1);
    const n = Math.max(0, Math.min(100, apply(Number.isFinite(now) ? now * 100 : 100)));
    return { opacity: n >= 100 ? null : String(Math.round(n * 10) / 1000) };
  };
  const touched = look.common((read) => !isNeutral('opacity', read('opacity')) || !isNeutral('mix-blend-mode', read('mix-blend-mode'))
    || (radius && radiusCorners(read('border-radius')).some((v) => v > 0))) !== false;
  const slider = {
    label: t('plugin.cut.inspector.opacity'), min: 0, max: 100, neutral: 100, unit: '%', row: 'opacity',
    ...(opacityKey ? { nav: opacityKey.nav } : {}),
  };
  return (
    <Section id="appearance" title={t('plugin.cut.inspector.appearance')} aside={(
      <>
        <ResetAction show={touched} onClick={() => look.commit((read) => {
          const crop = cropOf(read('clip-path'));
          return {
            opacity: null, 'mix-blend-mode': null,
            /* a crop carries the corners' roundness: put back with them */
            ...(radius ? { 'border-radius': null, ...(crop?.some((v) => v > 0) ? { 'clip-path': cropCss(crop, 0) } : {}) } : {}),
          };
        })} />
        {aside}
      </>
    )}>
      {opacityKey?.moving ? (
        <SliderField {...slider} value={Math.round(opacityKey.value)} onCommit={(_, apply) => opacityKey.set(Math.max(0, Math.min(100, apply(opacityKey.value))))} />
      ) : (
        <SliderField {...slider} value={opacity}
          onPreview={(_, apply) => look.preview(opacityEdit(apply))}
          onCommit={(_, apply) => look.commit(opacityEdit(apply))}
          onRevert={() => look.revert()}
        />
      )}
      {radius ? <RadiusField look={look} t={t} /> : null}
      <FieldRow label={t('plugin.cut.inspector.blendShort')}>
        <SelectField
          label={t('plugin.cut.inspector.blend')}
          value={blend}
          options={BLEND_MODES.map((b) => ({ value: b, label: t(`plugin.cut.inspector.blendModes.${b}`) }))}
          onPreview={(v) => previewed.preview(() => ({ 'mix-blend-mode': v }))}
          onRevert={previewed.restore}
          onCommit={(v) => previewed.commit(() => ({ 'mix-blend-mode': v === 'normal' ? null : v }))}
        />
      </FieldRow>
      {children}
    </Section>
  );
}

/* ───────────────────────────── fill ───────────────────────────── */

/**
 * Fill: what paints the thing — a box's background, a shape's fill (the color of words is with their type). One the
 * thing may go without (a box's background) has "−" to take it off, and "+" brings one back.
 */
export function FillSection({ look, t, fills, add }: {
  look: Look;
  t: T;
  /** The fills shown: their CSS property, label, and whether it can be taken off. */
  fills: { prop: string; label: string; removable?: boolean }[];
  /** A fill to offer with "+" when it is not there (a box with no background). */
  add?: { prop: string; label: string; value: string } | null;
}) {
  if (!fills.length && !add) return null;
  return (
    <Section
      id="fill"
      title={t('plugin.cut.inspector.fill')}
      aside={add ? (
        <SectionAction label={t('plugin.cut.inspector.fillAdd')} onClick={() => look.commit(() => ({ [add.prop]: add.value }))}><Plus size={14} /></SectionAction>
      ) : null}
    >
      {fills.map((f) => {
        const to = (c: string): LookEdit => () => ({ [f.prop]: c });
        return (
          <FieldRow key={f.prop} label={f.label} {...(f.removable ? {
            /* see-through, not "none of mine": that would bring back the page's own fill */
            aux: <SectionAction label={t('plugin.cut.inspector.fillRemove')} onClick={() => look.commit(() => ({ [f.prop]: 'transparent' }))}><Minus size={13} /></SectionAction>,
          } : {})}>
            <ColorField
              label={f.label}
              value={look.common((read) => read(f.prop) ?? '')}
              onPreview={(c) => look.preview(to(c))}
              onCommit={(c) => look.commit(to(c))}
            />
          </FieldRow>
        );
      })}
    </Section>
  );
}

/* ───────────────────────────── stroke ───────────────────────────── */

/** A change of a thing's stroke, from its own (the default for one without). */
const strokeEdit = (part: Partial<PlacedStroke> | ((now: PlacedStroke) => Partial<PlacedStroke>)): LookEdit => (read) => {
  const was = placedStrokeOf(read);
  const now: PlacedStroke = was ?? PLACED_STROKE_DEFAULT;
  return placedStrokeCss({ ...now, ...(typeof part === 'function' ? part(now) : part) }, was);
};

/**
 * Stroke: color, weight, where it lies against the edge (inside, across, outside) and its line (solid,
 * dashed, dotted). Drawn as an `outline` with its offset (lib/clip-look placedStrokeOf): it adds nothing to the box,
 * so the layout does not move as it is added or thickened.
 */
function StrokeSettings({ look, t }: { look: Look; t: T }) {
  const edit = strokeEdit;
  const width = (apply: FieldApply): LookEdit => edit((now) => ({ width: Math.max(0, round(apply(now.width))) }));
  /* a mask (faded edges, a mask shape) or a crop shows the box and nothing past it: a stroke outside, or half of one
     across the edge, is cut away with it */
  const cut = look.common((read) => {
    const m = read('mask-image');
    const c = read('clip-path');
    return Boolean((m && m !== 'none') || (c && c !== 'none'));
  });
  const position = look.common((read) => placedStrokeOf(read)?.position);
  return (
    <>
      <FieldRow label={t('plugin.cut.inspector.color')}>
        <ColorField
          label={t('plugin.cut.inspector.strokeColor')}
          value={look.common((read) => placedStrokeOf(read)?.color ?? '')}
          onPreview={(c) => look.preview(edit({ color: c }))}
          onCommit={(c) => look.commit(edit({ color: c }))}
        />
      </FieldRow>
      <SliderField
        label={t('plugin.cut.inspector.strokeWidth')}
        value={look.common((read) => placedStrokeOf(read)?.width)}
        unit="px"
        min={0}
        max={40}
        fieldMax={1000}
        onPreview={(_, apply) => look.preview(width(apply))}
        onCommit={(_, apply) => look.commit(width(apply))}
        onRevert={() => look.revert()}
      />
      <FieldRow label={t('plugin.cut.inspector.strokePosition')}>
        <Segmented
          label={t('plugin.cut.inspector.strokePosition')}
          value={look.common((read) => placedStrokeOf(read)?.position ?? 'inside')}
          options={(['inside', 'center', 'outside'] as const).map((p) => ({ value: p, label: t(`plugin.cut.inspector.strokePositions.${p}`) }))}
          onChange={(v) => look.commit(edit({ position: v as StrokePosition }))}
        />
      </FieldRow>
      <FieldRow label={t('plugin.cut.inspector.strokeStyle')}>
        <Segmented
          label={t('plugin.cut.inspector.strokeStyle')}
          value={look.common((read) => placedStrokeOf(read)?.style ?? '')}
          options={(['solid', 'dashed', 'dotted'] as const).map((s) => ({
            value: s,
            title: t(`plugin.cut.inspector.strokeStyles.${s}`),
            label: <span style={{ display: 'block', width: 20, borderTop: `1.5px ${s} currentColor` }} />,
          }))}
          onChange={(s) => look.commit(edit({ style: s as StrokeStyle }))}
        />
      </FieldRow>
      {cut !== false && position !== 'inside' ? <Note>{t('plugin.cut.inspector.strokeCut')}</Note> : null}
    </>
  );
}

/* ───────────────────────────── adjust ───────────────────────────── */

const ADJUST_RANGE: Record<AdjustKey, { min: number; max: number; unit: string; fieldMax?: number }> = {
  brightness: { min: -100, max: 100, unit: '' },
  contrast: { min: -100, max: 100, unit: '' },
  saturate: { min: -100, max: 100, unit: '' },
  hue: { min: -180, max: 180, unit: '°' },
  blur: { min: 0, max: 40, unit: 'px', fieldMax: 1000 },
  grayscale: { min: 0, max: 100, unit: '%' },
};

/**
 * The picture's color and focus, each a CSS `filter` function (brightness, contrast, saturate, hue-rotate, blur,
 * grayscale): 0 is as is, a double-click puts one back, the reset all. Filter functions without a control here
 * (sepia, a url) are kept as written, in their place.
 */
/* the picture's color; its blur is an effect (a layer blur) */
const COLOR_KEYS = ADJUST_KEYS.filter((k) => k !== 'blur');

/** Whether the picture's CSS changes its color (a video's color is graded by files instead: this is what it had before). */
export const cssColorTouched = (look: Look): boolean => look.common((read) => COLOR_KEYS.some((k) => adjustOf(read('filter'))[k] !== 0)) !== false;

export function AdjustSection({ look, t, id = 'adjust', finish = false }: {
  look: Look;
  t: T;
  /** Words have theirs with their picture (`tone`). */
  id?: 'adjust' | 'tone';
  /** With the picture's finish (FinishFields): a whole clip's, not a layer's inside a page. */
  finish?: boolean;
}) {
  const readable = look.common((read) => filterParts(read('filter')) != null);
  const touched = look.common((read) => COLOR_KEYS.some((k) => adjustOf(read('filter'))[k] !== 0) || (finish && FINISH_KEYS.some((k) => finishOf(`--of-${k}`, read(`--of-${k}`)) !== 0)));
  const edit = (key: AdjustKey, apply: FieldApply): LookEdit => (read) => {
    const now = adjustOf(read('filter'))[key];
    const r = ADJUST_RANGE[key];
    const n = Math.max(r.min, Math.min(r.fieldMax ?? r.max, round(apply(now ?? 0))));
    return { filter: withAdjust(read('filter'), key, n) };
  };
  if (readable === false) {
    return (
      <Section id={id} title={t('plugin.cut.inspector.adjust')} bare>
        <Note>{t('plugin.cut.inspector.adjustCustom')}</Note>
      </Section>
    );
  }
  return (
    <Section
      id={id}
      title={t('plugin.cut.inspector.adjust')}
      aside={(
        <ResetAction
          show={touched !== false}
          onClick={() => look.commit((read) => ({
            filter: COLOR_KEYS.reduce<string | null>((f, k) => withAdjust(f ?? undefined, k, 0), read('filter') ?? null),
            ...(finish ? Object.fromEntries(FINISH_KEYS.map((k) => [`--of-${k}`, null])) : {}),
          }))}
        />
      )}
    >
      {COLOR_KEYS.map((key) => {
        const r = ADJUST_RANGE[key];
        const v = look.common((read) => adjustOf(read('filter'))[key]);
        return (
          <SliderField
            key={key}
            label={t(`plugin.cut.inspector.adjustKeys.${key}`)}
            value={v === null ? undefined : v}
            {...(v === null ? { placeholder: t('plugin.cut.inspector.custom') } : {})}
            min={r.min}
            max={r.max}
            neutral={0}
            unit={r.unit}
            fieldMin={r.min}
            fieldMax={r.fieldMax ?? r.max}
            onPreview={(_, apply) => look.preview(edit(key, apply))}
            onCommit={(_, apply) => look.commit(edit(key, apply))}
            onRevert={() => look.revert()}
          />
        );
      })}
      {finish ? <FinishFields look={look} t={t} keys={FINISH_KEYS} /> : null}
    </Section>
  );
}

/**
 * The library's filter the picture wears (lib/grade), when it has one: its name, how strong it is (0 leaves the
 * picture as it is), and "−" to take it off. Filters are put on from the library; the adjustments go after one.
 */
export function FilterSection({ look, t, id = 'filter' }: { look: Look; t: T; id?: 'filter' | 'tone-filter' }) {
  const lang = useLanguage();
  const index = useLibraryIndex();
  const now = look.common((read) => gradeOf(read('filter')));
  const own = useOwnFilter(now && now !== MIXED ? now.id : undefined);
  const item = now && now !== MIXED ? filterNamed(now.id, index?.items ?? []) ?? own : null;
  if (!item?.grade || !now || now === MIXED) return null;
  const grade = item.grade;
  const edit = (apply: FieldApply): LookEdit => (read) => {
    const n = Math.max(0, Math.min(100, Math.round(apply((gradeOf(read('filter'))?.amount ?? 1) * 100))));
    return { filter: withGrade(read('filter'), gradeFilter(item.id, grade, n / 100)) };
  };
  return (
    <Section
      id={id}
      title={nameOf(item.name, lang)}
      aside={(
        <SectionAction label={t('plugin.cut.inspector.filterRemove')} onClick={() => look.commit((read) => ({ filter: withGrade(read('filter'), null) }))}>
          <Minus size={14} />
        </SectionAction>
      )}
    >
      <SliderField
        label={t('plugin.cut.inspector.filterAmount')}
        value={Math.round(now.amount * 100)}
        min={0}
        max={100}
        neutral={100}
        unit="%"
        onPreview={(_, apply) => look.preview(edit(apply))}
        onCommit={(_, apply) => look.commit(edit(apply))}
        onRevert={() => look.revert()}
      />
    </Section>
  );
}

/* ───────────────────────────── effects ───────────────────────────── */

/** What each effect does, drawn on a square. */
const EFFECT_ICONS = {
  stroke: <rect x="4.25" y="4.25" width="13.5" height="13.5" rx="3" fill="none" stroke="currentColor" strokeWidth="2.5" />,
  shadow: <><rect x="7" y="7" width="12" height="12" rx="3" fill="currentColor" opacity=".35" /><rect x="3.75" y="3.75" width="12" height="12" rx="3" fill="currentColor" /></>,
  'inner-shadow': <><rect x="3.75" y="3.75" width="14.5" height="14.5" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M6.5 15.5V8.5a2 2 0 0 1 2-2h7" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" opacity=".45" /></>,
  blur: <><circle cx="11" cy="11" r="8" fill="currentColor" opacity=".18" /><circle cx="11" cy="11" r="5.75" fill="currentColor" opacity=".32" /><circle cx="11" cy="11" r="3.25" fill="currentColor" opacity=".7" /></>,
  backdrop: <><circle cx="7.5" cy="11" r="5" fill="currentColor" /><rect x="8" y="3.5" width="10.5" height="15" rx="3" fill="currentColor" opacity=".35" /></>,
  fade: <>{[0, 1, 2, 3, 4].map((i) => <rect key={i} x={3.5 + i * 3} y="4" width="3" height="14" fill="currentColor" opacity={1 - i * 0.21} />)}</>,
} as const;
const EffectIcon = ({ of }: { of: keyof typeof EFFECT_ICONS }) => <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden>{EFFECT_ICONS[of]}</svg>;

/**
 * Effects: a switch each, side by side, and under them the numbers of those that are on: a stroke (`stroke`), a drop
 * shadow (`shadow`: words have their own), an inner shadow (`inner`: for what has a box of its own to cast it in), a
 * layer blur, a background blur, faded edges. One written by hand is lit, and says where it is changed.
 *
 * The drop shadow is `filter: drop-shadow()`, not `box-shadow`: it follows what is drawn — the letters of a title on a
 * see-through page, a cut-out PNG — where a box shadow would draw the rectangle behind them. The inner shadow is an
 * `inset` box-shadow; a box of a page that casts its own shadow (an outer box-shadow) has that one changed; the layer blur `filter: blur()`; the background blur `backdrop-filter: blur()`; faded edges are
 * `mask-image` gradients, one an axis, intersected by `mask-composite`.
 */
export function EffectsSection({ look, t, inner = false, stroke = true, shadow: casts = true }: { look: Look; t: T; inner?: boolean; stroke?: boolean; shadow?: boolean }) {
  const shadow = look.common((read) => shadowOf(read('filter')));
  const innerShadow = look.common((read) => innerShadowOf(read('box-shadow')));
  /* what a page's own box casts behind it is a box-shadow: changed there, where nothing else casts one */
  const outerShadow = look.common((read) => outerShadowOf(read('box-shadow')));
  const boxed = shadow === undefined && outerShadow !== undefined;
  const castOf = (read: LookRead): Shadow | null | undefined => {
    if (boxed) return outerShadowOf(read('box-shadow'));
    const cast = shadowOf(read('filter'));
    return cast && seenShadow(cast, flipIn(read));
  };
  /* off: a page's own is hidden, a clip has none to hide */
  const boxShadow = (read: LookRead, side: 'inner' | 'outer', next: InnerShadow | null): LookSet => ({ 'box-shadow': withBoxShadow(read('box-shadow'), side, next) ?? (inner ? 'none' : null) });
  const castWith = (read: LookRead, next: Shadow | null): LookSet => (boxed
    ? boxShadow(read, 'outer', next ? { spread: outerShadowOf(read('box-shadow'))?.spread ?? 0, ...next } : null)
    : { filter: withShadow(read('filter'), next && seenShadow(next, flipIn(read))) });
  const blur = look.common((read) => { const b = adjustOf(read('filter')).blur; return b ? b : undefined; });
  const backdrop = look.common((read) => backdropBlurOf(read('backdrop-filter')));
  /* faded edges share mask-image with the Mask section's shape (clip-mask): read and written beside it */
  const fadeRead = (read: LookRead) => { const now = fadeIn(read('mask-image'), read('mask-composite')); return now && seenFade(now, flipIn(read)); };
  const fadeWrite = (read: LookRead, next: Fade | null): LookSet => withFade(read('mask-image'), read('mask-composite'), next && seenFade(next, flipIn(read))) ?? {};
  const fade = look.common(fadeRead);
  const filterReadable = look.common((read) => filterParts(read('filter')) != null) !== false;
  const has = (v: unknown) => v !== undefined;
  const bind = (edit: (apply: FieldApply) => LookEdit) => ({
    onPreview: (_: number, apply: FieldApply) => look.preview(edit(apply)),
    onCommit: (_: number, apply: FieldApply) => look.commit(edit(apply)),
    onRevert: () => look.revert(),
  });

  /* drop shadow: each thing's own, or the default for one without */
  const shadowEdit = (key: 'x' | 'y' | 'blur') => (apply: FieldApply): LookEdit => (read) => {
    const now: Shadow = castOf(read) ?? SHADOW_DEFAULT;
    const n = round(apply(now[key]));
    return castWith(read, { ...now, [key]: key === 'blur' ? Math.max(0, n) : n });
  };
  const shadowField = (key: 'x' | 'y') => (
    <NumField
      label={t(`plugin.cut.inspector.shadow${key === 'x' ? 'X' : 'Y'}`)}
      prefix={key === 'x' ? 'X' : 'Y'}
      value={look.common((read) => castOf(read)?.[key])}
      unit="px"
      {...bind(shadowEdit(key))}
    />
  );
  const shadowColor = (color: string): LookEdit => (read) => castWith(read, { ...(castOf(read) ?? SHADOW_DEFAULT), color });
  /* inner shadow: x, y, blur, spread and color */
  const innerEdit = (part: (now: InnerShadow) => Partial<InnerShadow>): LookEdit => (read) => {
    const now = innerShadowOf(read('box-shadow')) ?? INNER_SHADOW_DEFAULT;
    return boxShadow(read, 'inner', { ...now, ...part(now) });
  };
  const innerPart = (key: 'x' | 'y' | 'blur' | 'spread') => ({
    value: look.common((read) => innerShadowOf(read('box-shadow'))?.[key]) as number | undefined | typeof MIXED,
    unit: 'px',
    ...bind((apply) => innerEdit((now) => ({ [key]: key === 'blur' ? Math.max(0, round(apply(now[key]))) : round(apply(now[key])) }))),
  });
  const fadeOn = (side: FadeSide) => look.common((read) => fadeRead(read)?.sides[side] ?? false);
  const fadeSize = look.common((read) => fadeRead(read)?.size ?? null);
  const fadeToggle = (side: FadeSide) => {
    const on = fadeOn(side) === true;
    look.commit((read) => {
      const now: Fade = fadeRead(read) ?? { ...FADE_DEFAULT, sides: { top: false, right: false, bottom: false, left: false } };
      const sides = { ...now.sides, [side]: !on };
      return fadeWrite(read, Object.values(sides).some(Boolean) ? { ...now, sides } : null);
    });
  };
  const fadeSizeEdit = (apply: FieldApply): LookEdit => (read): LookSet => {
    const now = fadeRead(read);
    return now ? fadeWrite(read, { ...now, size: Math.max(0.5, Math.min(50, round(apply(now.size)))) }) : {};
  };
  const color = (value: string | typeof MIXED, edit: (c: string) => LookEdit) => (
    <FieldRow label={t('plugin.cut.inspector.color')}>
      <ColorField label={t('plugin.cut.inspector.shadowColor')} value={value} onPreview={(c) => look.preview(edit(c))} onCommit={(c) => look.commit(edit(c))} />
    </FieldRow>
  );
  const blurEdit = (apply: FieldApply): LookEdit => (read) => ({ filter: withAdjust(read('filter'), 'blur', Math.max(0, round(apply(adjustOf(read('filter')).blur ?? 0)))) });
  const backdropEdit = (apply: FieldApply): LookEdit => (read) => ({ 'backdrop-filter': backdropBlurCss(Math.max(0, round(apply(backdropBlurOf(read('backdrop-filter')) ?? 0)))) });

  const outlined = look.common((read) => placedStrokeOf(read));
  const seeThrough = look.common((read) => { const v = Number(read('opacity') ?? 1); return Number.isFinite(v) && v < 1; }) !== false;
  /* `value` null: written by hand in a way the controls cannot say; `free`: another filter written by hand is in its way */
  const effect = (id: keyof typeof EFFECT_ICONS, label: string, value: unknown, change: (on: boolean) => LookEdit, settings: React.ReactNode, free = true) => {
    const custom = value === null || (!has(value) && !free);
    return { id, label, on: value === null || has(value), custom, change, settings };
  };
  const effects = [
    ...(stroke ? [effect('stroke', t('plugin.cut.inspector.stroke'), outlined, (on) => (on ? strokeEdit({}) : (read) => placedStrokeCss(null, placedStrokeOf(read))), <StrokeSettings look={look} t={t} />)] : []),
    ...(casts || has(shadow) || boxed ? [effect('shadow', t('plugin.cut.inspector.shadow'), boxed ? outerShadow : shadow,
      (on) => (read) => castWith(read, on ? castOf(read) ?? SHADOW_DEFAULT : null), (
        <>
          {color(look.common((read) => castOf(read)?.color ?? ''), shadowColor)}
          <SliderField label={t('plugin.cut.inspector.shadowBlur')} value={look.common((read) => castOf(read)?.blur)} min={0} max={100} fieldMax={1000} unit="px" {...bind(shadowEdit('blur'))} />
          <FieldRow label={t('plugin.cut.inspector.shadowOffset')}>{shadowField('x')}{shadowField('y')}</FieldRow>
        </>
      ), boxed || filterReadable)] : []),
    ...(inner || has(innerShadow) ? [effect('inner-shadow', t('plugin.cut.inspector.innerShadow'), innerShadow,
      (on) => (read) => boxShadow(read, 'inner', on ? INNER_SHADOW_DEFAULT : null), (
        <>
          {color(look.common((read) => innerShadowOf(read('box-shadow'))?.color ?? ''), (c) => innerEdit(() => ({ color: c })))}
          <SliderField label={t('plugin.cut.inspector.shadowBlur')} min={0} max={100} fieldMax={1000} {...innerPart('blur')} />
          <SliderField label={t('plugin.cut.inspector.shadowSpread')} min={-50} max={50} neutral={0} fieldMin={-1000} fieldMax={1000} {...innerPart('spread')} />
          <FieldRow label={t('plugin.cut.inspector.shadowOffset')}>
            <NumField label={t('plugin.cut.inspector.shadowX')} prefix="X" {...innerPart('x')} />
            <NumField label={t('plugin.cut.inspector.shadowY')} prefix="Y" {...innerPart('y')} />
          </FieldRow>
        </>
      ))] : []),
    effect('blur', t('plugin.cut.inspector.layerBlur'), blur, (on) => (read) => ({ filter: withAdjust(read('filter'), 'blur', on ? 4 : 0) }), (
      <SliderField label={t('plugin.cut.inspector.effectAmount')} value={blur === MIXED ? MIXED : blur ?? 0} min={0} max={40} unit="px" fieldMax={1000} {...bind(blurEdit)} />
    ), filterReadable),
    effect('backdrop', t('plugin.cut.inspector.backgroundBlur'), backdrop, (on) => () => ({ 'backdrop-filter': on ? backdropBlurCss(8) : null }), (
      <>
        <SliderField label={t('plugin.cut.inspector.effectAmount')} value={backdrop === MIXED ? MIXED : backdrop ?? 0} min={0} max={40} unit="px" fieldMax={1000} {...bind(backdropEdit)} />
        {seeThrough ? null : <Note>{t('plugin.cut.inspector.backgroundBlurNote')}</Note>}
      </>
    )),
    effect('fade', t('plugin.cut.inspector.fade'), fade, (on) => (read) => fadeWrite(read, on ? fadeRead(read) ?? FADE_DEFAULT : null), (
      <>
        <FieldRow label={t('plugin.cut.inspector.fadeSidesName')} title={t('plugin.cut.inspector.fadeSides')}>
          <IconGroup label={t('plugin.cut.inspector.fadeSides')} items={(['left', 'right', 'top', 'bottom'] as const).map((side) => ({
            id: side, label: t(`plugin.cut.inspector.fadeSide.${side}`), icon: <EdgeGlyph side={side} />, on: fadeOn(side) === true, onClick: () => fadeToggle(side),
          }))} />
        </FieldRow>
        <SliderField label={t('plugin.cut.inspector.fadeSize')} value={fadeSize === MIXED ? MIXED : fadeSize ?? undefined} unit="%" min={0.5} max={50} step={0.5} {...bind(fadeSizeEdit)} />
      </>
    )),
  ];
  const byHand = t('plugin.cut.inspector.effectCustom');
  return (
    <Section id="effects" title={t('plugin.cut.inspector.effects')}>
      <Switches
        label={t('plugin.cut.inspector.effects')}
        items={effects.map((e) => ({
          id: e.id, label: e.label, icon: <EffectIcon of={e.id} />, on: e.on, onChange: (on) => look.commit(e.change(on)),
          ...(e.custom ? { disabled: true, title: byHand } : {}),
        }))}
      />
      {effects.filter((e) => e.on).map((e) => (
        <Settings key={e.id} label={e.label}>{e.custom ? <Note>{byHand}</Note> : e.settings}</Settings>
      ))}
    </Section>
  );
}

/* ───────────────────────────── typography ───────────────────────────── */

/** What a type property is when nothing sets it (what giving up a preview paints back when the layer had none). */
const TYPE_NEUTRAL: Record<string, string> = { 'font-weight': '400', 'font-style': 'normal', 'line-height': 'normal', 'letter-spacing': 'normal' };

/** A family's weight menu: its own weights and italics by name ("Semi Bold", "Bold Italic"). */
function weightOptions(styles: FontStyles | null, t: T): { value: string; label: string }[] {
  const list = styleOptions(styles ?? { weights: NAMED_WEIGHTS });
  return list.map((s) => {
    const key = weightKey(s.weight);
    /* a weight between the named ones (Hiragino's W2 is 250) says its number, or two would read the same */
    const name = `${t(`plugin.cut.inspector.weights.w${key}`)}${key === s.weight ? '' : ` ${s.weight}`}`;
    return { value: styleValue(s), label: s.italic ? t('plugin.cut.inspector.weightItalic').replace('{name}', name) : name };
  });
}

/**
 * Type: font (its menu shows each family on the picture as it is pointed at), weight
 * (the family's own), size (with a menu of common sizes), line height, letter spacing, alignment, case
 * (`text-transform`) and color. Text in an SVG has no line layout and is colored by its fill.
 */
export function TypographySection({ look, t, svg, sample, color }: {
  look: Look;
  t: T;
  svg?: boolean;
  sample: string;
  /** The property its words are colored by: `color`, or an SVG text's `fill`. */
  color?: 'color' | 'fill';
}) {
  const installed = useInstalledFonts();
  const { fonts: project, page, ready } = useProjectFonts();
  const family = look.common((read) => splitFontFamily(read('font-family') ?? '')[0]);
  const style = look.common((read) => ({ weight: weightNumber(read('font-weight')) ?? 400, italic: isItalic(read('font-style')) }));
  const size = look.common((read) => pxOf(read('font-size')));
  const lineHeight = look.common((read) => metricOf('line-height', read('line-height')));
  const spacing = look.common((read) => metricOf('letter-spacing', read('letter-spacing')));
  const align = look.common((read) => read('text-align') ?? '');
  const textCase = look.common((read) => read('text-transform') ?? 'none');
  const decoration = look.common((read) => {
    const v = read('text-decoration-line') ?? 'none';
    return /underline/.test(v) ? 'underline' : /line-through/.test(v) ? 'line-through' : 'none';
  });
  const styles = family === MIXED || !family ? null : stylesOf(family, installed ?? [], project);
  /* not drawn as named: not installed, not declared for the page — once the lists came, and the browser agrees */
  const missing = React.useMemo(() => {
    if (family === MIXED || !family || installed == null || !ready) return false;
    const known = knownAvailable(family, installed, project, page);
    return known == null ? !familyRenders(family) : !known;
  }, [family, installed, project, page, ready]);
  /* families tried are worked out from what the type was before (usePreviewed) */
  const { before, remember, restore, preview, commit } = usePreviewed(look);
  /* a weight (and its slant) from the menu's value; italic taken off a style that had it */
  const weightEdit = (v: string): LookEdit | null => {
    const next = parseStyleValue(v);
    return next ? (read) => ({ 'font-weight': String(next.weight), 'font-style': next.italic ? 'italic' : isItalic(read('font-style')) ? 'normal' : null }) : null;
  };
  /**
   * A new family, the fallbacks kept; a weight or an italic it does not have snapped to what it has. Shown only
   * (`preview`): the weight and slant of before are shown again too, after a family that snapped them.
   */
  const familyEdit = (next: string, preview: boolean, was = before.current): LookEdit => (current) => {
    const read: LookRead = was ? (p) => was[p] ?? current(p) : current;
    const set: LookSet = { 'font-family': joinFontFamily(next, splitFontFamily(read('font-family') ?? '')[1]) };
    const has = stylesOf(next, installed ?? [], project);
    const now = { weight: weightNumber(read('font-weight')) ?? 400, italic: isItalic(read('font-style')) };
    const snapped = has ? snapStyle(has, now) : now;
    if (snapped.weight !== now.weight) set['font-weight'] = String(snapped.weight);
    else if (was && preview) set['font-weight'] = read('font-weight') ?? '400';
    if (now.italic && !snapped.italic) set['font-style'] = 'normal';
    else if (was && preview) set['font-style'] = read('font-style') ?? 'normal';
    return set;
  };
  const num = (prop: string, now: (read: LookRead) => number | undefined, out: (n: number) => string, lo: number, hi: number) => (apply: FieldApply): LookEdit => (read) => {
    const n = Math.max(lo, Math.min(hi, round(apply(now(read) ?? 0), 2)));
    return { [prop]: out(n) };
  };
  const sizeEdit = num('font-size', (r) => pxOf(r('font-size')), (n) => `${n}px`, 1, 5000);
  const bind = (edit: (apply: FieldApply) => LookEdit) => ({
    onPreview: (_: number, apply: FieldApply) => look.preview(edit(apply)),
    onCommit: (_: number, apply: FieldApply) => look.commit(edit(apply)),
    onRevert: () => look.revert(),
  });
  const metric = (prop: string) => ({
    onPreview: (css: string) => { remember([prop]); look.preview(() => ({ [prop]: css })); },
    onCommit: (css: string) => { before.current = null; look.commit(() => ({ [prop]: css })); },
    onRevert: restore,
  });
  /* the color they are drawn in, which a fill of their page's own paints over `color` */
  const inkOf = (read: LookRead) => (color === 'fill' ? read('fill') : textColorOf(read));
  const inkTo = (c: string): LookEdit => (read) => (color === 'fill' ? { fill: c } : textColorCss(read, c));
  const CASES = [
    { value: 'none', label: '—', title: t('plugin.cut.inspector.caseNone') },
    { value: 'uppercase', label: 'AG', title: t('plugin.cut.inspector.caseUpper') },
    { value: 'lowercase', label: 'ag', title: t('plugin.cut.inspector.caseLower') },
    { value: 'capitalize', label: 'Ag', title: t('plugin.cut.inspector.caseTitle') },
  ];
  return (
    <Section id="typography" title={t('plugin.cut.inspector.typography')}>
      <FieldRow label={t('plugin.cut.inspector.fontFamily')}>
        <FontFamilyPicker
          label={t('plugin.cut.inspector.fontFamily')}
          value={family === MIXED ? '' : family}
          sample={sample}
          missing={missing}
          onPreview={(next) => {
            remember(['font-family', 'font-weight', 'font-style']);
            look.preview(familyEdit(next, true));
          }}
          onRevert={restore}
          onCommit={(next) => {
            const edit = familyEdit(next, false);
            before.current = null;
            look.commit(edit);
          }}
          className={FIELD}
        />
      </FieldRow>
      <FieldRow label={t('plugin.cut.inspector.fontWeight')}>
        <SelectField
          label={t('plugin.cut.inspector.fontWeight')}
          value={style === MIXED ? MIXED : styleValue(style)}
          options={weightOptions(styles, t)}
          onPreview={(v) => { const edit = weightEdit(v); if (edit) preview(edit); }}
          onRevert={restore}
          onCommit={(v) => { const edit = weightEdit(v); if (edit) commit(edit); }}
        />
      </FieldRow>
      <FieldRow label={t('plugin.cut.inspector.fontSize')}>
        <NumField
          label={t('plugin.cut.inspector.fontSize')}
          prefix={<FontSizeGlyph />}
          value={size}
          unit="px"
          min={1}
          max={5000}
          {...bind(sizeEdit)}
          trailing={(
            <FontSizeMenu
              t={t}
              onPreview={(n) => preview(() => ({ 'font-size': `${n}px` }))}
              onRevert={restore}
              onPick={(n) => commit(() => ({ 'font-size': `${n}px` }))}
            />
          )}
        />
      </FieldRow>
      {color ? (
        <FieldRow label={t('plugin.cut.inspector.color')}>
          <ColorField
            label={t('plugin.cut.inspector.color')}
            value={look.common((read) => inkOf(read) ?? '')}
            onPreview={(c) => look.preview(inkTo(c))}
            onCommit={(c) => look.commit(inkTo(c))}
          />
        </FieldRow>
      ) : null}
      <FieldRow label={t('plugin.cut.inspector.textSpacing')}>
        <MetricField label={t('plugin.cut.inspector.letterSpacing')} prefix={<LetterSpacingGlyph />} kind="letter-spacing" value={spacing} placeholder="0" {...metric('letter-spacing')} />
        {svg ? <span /> : (
          <MetricField label={t('plugin.cut.inspector.lineHeight')} prefix={<LineHeightGlyph />} kind="line-height" value={lineHeight} placeholder={t('plugin.cut.inspector.auto')} {...metric('line-height')} />
        )}
      </FieldRow>
      {svg ? null : (
        <>
          <FieldRow label={t('plugin.cut.inspector.align')}>
            <Segmented
              label={t('plugin.cut.inspector.textAlign')}
              value={align}
              options={[
                { value: 'left', title: t('plugin.cut.inspector.alignTextLeft'), label: <AlignLeft size={ICON} /> },
                { value: 'center', title: t('plugin.cut.inspector.alignTextCenter'), label: <AlignCenter size={ICON} /> },
                { value: 'right', title: t('plugin.cut.inspector.alignTextRight'), label: <AlignRight size={ICON} /> },
                { value: 'justify', title: t('plugin.cut.inspector.alignTextJustify'), label: <AlignJustify size={ICON} /> },
              ]}
              onChange={(v) => look.commit(() => ({ 'text-align': v }))}
            />
          </FieldRow>
          <FieldRow label={t('plugin.cut.inspector.textCase')}>
            <Segmented
              label={t('plugin.cut.inspector.textCase')}
              value={textCase}
              options={CASES}
              onChange={(v) => look.commit(() => ({ 'text-transform': v === 'none' ? null : v }))}
            />
          </FieldRow>
          <FieldRow label={t('plugin.cut.inspector.textDecoration')}>
            <Segmented
              label={t('plugin.cut.inspector.textDecoration')}
              value={decoration}
              options={[
                { value: 'none', label: '—', title: t('plugin.cut.inspector.decorations.none') },
                { value: 'underline', label: <Underline size={ICON} />, title: t('plugin.cut.inspector.decorations.underline') },
                { value: 'line-through', label: <Strikethrough size={ICON} />, title: t('plugin.cut.inspector.decorations.lineThrough') },
              ]}
              onChange={(v) => look.commit(() => ({ 'text-decoration-line': v === 'none' ? null : v }))}
            />
          </FieldRow>
        </>
      )}
    </Section>
  );
}

/** The font size field's menu: the common sizes; the one under the pointer shown before it is picked. */
function FontSizeMenu({ t, onPick, onPreview, onRevert }: { t: T; onPick: (n: number) => void; onPreview: (n: number) => void; onRevert: () => void }) {
  const [open, setOpen] = React.useState(false);
  const previewing = React.useRef(false);
  const show = (n: number | null) => {
    if (n != null) { previewing.current = true; onPreview(n); }
    else if (previewing.current) { previewing.current = false; onRevert(); }
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => { if (!next) show(null); setOpen(next); }}
      placement="auto"
      align="end"
      trigger={(
        <button
          type="button"
          aria-label={t('plugin.cut.inspector.fontSizes')}
          aria-haspopup="listbox"
          aria-expanded={open}
          className={fieldStyles.act}
        >
          <ChevronDown size={13} aria-hidden />
        </button>
      )}
    >
      <div
        data-film-inspector=""
        role="listbox"
        aria-label={t('plugin.cut.inspector.fontSizes')}
        onMouseLeave={() => show(null)}
        /* the popup menu (globals.css .of-menu): a short column of numbers swept through with the pointer */
        className="of-menu w-[72px] overflow-y-auto"
        style={{ maxHeight: 'min(320px, var(--popover-max-h, 320px))' }}
      >
        {FONT_SIZES.map((n) => (
          <button
            key={n}
            type="button"
            role="option"
            aria-selected={false}
            onMouseEnter={() => show(n)}
            onClick={() => { previewing.current = false; setOpen(false); onPick(n); }}
            className="of-menu-item tabular-nums"
          >
            {n}
          </button>
        ))}
      </div>
    </Popover>
  );
}

/* ───────────────────────────── advanced ───────────────────────────── */

/** The declarations of `css` none of the controls says (as `prop: value` lines). */
export function rawDeclarations(css: string): string {
  const all = declarations(css);
  const get = (p: string) => all.find(([k]) => k === p)?.[1];
  return all.filter(([k, v]) => !ownedDeclaration(k, v, get) && !maskOwned(k, v, get)).map(([k, v]) => `${k}: ${v}`).join(';\n');
}

/** What was typed into the raw CSS, as properties to write: those shown before and not typed again go. */
export function rawEdit(before: string, typed: string): LookSet {
  const set: LookSet = {};
  for (const [k] of declarations(before)) set[k] = null;
  for (const [k, v] of declarations(typed.replace(/\n/g, ';'))) if (k) set[k] = v;
  return set;
}

/**
 * Advanced, one line until it is opened: `children` first (what was changed inside a page), a clip's `class`, then the
 * raw CSS: what the controls do not say, as written, one property a line (⌘↵ or leaving keeps it, Esc gives up).
 */
export function AdvancedSection({
  t, css, onCommit, cls, onClear, children,
}: {
  t: T;
  /** The declarations to show (rawDeclarations). */
  css: string;
  onCommit: (set: LookSet) => void;
  /** The element's `class` (a clip's), and how to write it. */
  cls?: { value: string; onCommit: (next: string | null) => void };
  /** Takes every change of the person's away (a layer's overrides). */
  onClear?: () => void;
  children?: React.ReactNode;
}) {
  const [draft, setDraft] = React.useState<string | null>(null);
  const [clsDraft, setClsDraft] = React.useState<string | null>(null);
  const dropDraft = React.useRef(false);
  return (
    <Section id="advanced" title={t('plugin.cut.inspector.advanced')} bare>
      <Fold label={t('plugin.cut.inspector.advanced')}>
      {children}
      {cls ? (
        <FieldRow label={t('plugin.cut.inspector.classes')}>
          <div className={FIELD}>
            <input
              type="text"
              aria-label={t('plugin.cut.inspector.classes')}
              spellCheck={false}
              value={clsDraft ?? cls.value}
              placeholder={t('plugin.cut.inspector.classesEmpty')}
              onChange={(e) => setClsDraft(e.target.value)}
              onBlur={() => {
                const next = clsDraft?.trim().split(/\s+/).filter(Boolean).join(' ');
                if (!dropDraft.current && next != null && next !== cls.value) cls.onCommit(next || null);
                dropDraft.current = false;
                setClsDraft(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); }
                if (e.key === 'Escape') { e.preventDefault(); dropDraft.current = true; e.currentTarget.blur(); }
              }}
              className={`${fieldStyles.input} ${fieldStyles.wide}`}
            />
          </div>
        </FieldRow>
      ) : null}
      <textarea
        aria-label={t('plugin.cut.inspector.clipCss')}
        spellCheck={false}
        placeholder={t('plugin.cut.inspector.clipCssEmpty')}
        value={draft ?? css}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (!dropDraft.current && draft != null && draft.trim() !== css.trim()) onCommit(rawEdit(css, draft));
          dropDraft.current = false;
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.currentTarget.blur(); }
          if (e.key === 'Escape') { e.preventDefault(); dropDraft.current = true; e.currentTarget.blur(); }
        }}
        rows={Math.min(8, Math.max(3, (draft ?? css).split('\n').length))}
        className={`${fieldStyles.words} ${fieldStyles.code}`}
      />
      {onClear ? <button type="button" className={fieldStyles.button} onClick={onClear}><RotateCcw size={13} aria-hidden />{t('plugin.cut.inspector.clearOverride')}</button> : null}
      </Fold>
    </Section>
  );
}

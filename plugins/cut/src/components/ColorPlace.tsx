/**
 * What of the picture the layer of color in hand works on (ColorLayers): all of it, a shape on it or the people in it
 * (`--of-place`, lib/place-keys), and of that every color or only those near one picked on the picture (the key in the
 * layer's file, openfilm's color/key.mjs). One line until it is opened; it says in a word what it is set to.
 *
 * Opened, a shape has its outline and handles on the picture (`onEditMask`, as a clip's mask has them), of one clip in
 * hand; and what the layer works on can be shown in place of the picture, white on black. A shape's numbers, and how soft
 * the edge of people is, move by keyframes.
 */
import * as React from 'react';
import { Pipette, X } from 'lucide-react';
import type { useT } from 'openfilm/studio/react';
import { KEY_PLAIN, KEY_RANGES, keyOf, newCtf, withKey, type ColorKey } from 'openfilm/color';
import { MASK_SHAPES, placeCss, placeProp, withDeclarations, type Flip, type Mask, type MaskBox, type MaskShape, type Motion, type Place } from '@openfilm/film/page';
import { beforeLayer, type ColorClip, type ColorWrite } from '../lib/clip-color';
import type { ClipKeys } from '../lib/clip-keys';
import { layerId, together } from '../lib/color-moment';
import { STANDARD, type ColorHost, type PeopleState } from '../lib/color-files';
import { layerColor, screenColor } from '../lib/key-color';
import { keptKeys, keyedHere, keysOf, maskAll, maskMark, maskMoves, maskSet, type MaskChange, type MaskPart } from '../lib/mask-keys';
import { MIXED } from '../lib/mixed';
import { flipOf, placeDefault, placeIn, placeMotion, placeSeen, withPlaceMotion } from '../lib/place-keys';
import { seenMask } from '../lib/flip-look';
import { fittedPen, type MaskSession } from '../lib/stage-mask';
import { useSectionShown } from './InspectorWorkspace';
import { KeyMark, KeyNav } from './KeyframesSection';
import { MaskGlyph, MaskNumbers } from './inspector-look';
import { FieldRow, Fold, IconGroup, Note, Progress, SectionAction, Segmented, SliderField, ToggleRow, fieldStyles, type FieldApply } from './inspector-fields';

type T = ReturnType<typeof useT>;

/** What the color controls are given to have a shape edited on the picture: whose it is, and how large each clip's own picture is. */
export interface PlaceStage {
  target?: MaskSession['target'] | null;
  /** The clip there (of a shot's pieces, the one the playhead is on). */
  onStage?: string;
  onEditMask?: (session: MaskSession | null) => void;
  pictures?: readonly (MaskBox | null | undefined)[];
}

type Props = PlaceStage & {
  clips: readonly ColorClip[];
  /** Which of their layers, and whether it is put out. */
  number: number;
  out: boolean;
  ready: boolean;
  motions: readonly Motion[];
  /** One clip's keyframes (or a shot's in pieces). */
  keys: ClipKeys | null;
  /** The layer of each clip as its file has it (null: nothing in it yet). */
  own: (clip: ColorClip) => string | null;
  /** Each clip's layer changed by `edit`. */
  onOwn: (edit: (old: string | null, clip: ColorClip) => string) => ColorWrite | null;
  host: ColorHost;
  show: (w: ColorWrite | null) => void;
  write: (w: ColorWrite | null) => Promise<boolean>;
  revert: () => void;
  t: T;
};

/** A change of a place as it is seen; null for none. */
type PlaceEdit = (place: Place | null, its: Motion, flip: Flip | null, i: number) => { place: Place | null; motion: Motion } | null;
type Dropper = new () => { open: () => Promise<{ sRGBHex: string }> };
const KEY_FIELDS = [...KEY_RANGES, 'soft'] as const;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** How often it is asked how far finding people is (ms). */
const ASK_EVERY = 500;

export function ColorPlace(props: Props) {
  const { clips, number, own, t } = props;
  const place = shared(clips, (c) => placeIn(c.style, number)?.shape ?? null), keyed = shared(clips, (c) => Boolean(keyOf(own(c))));
  const word = place === MIXED ? t('plugin.cut.inspector.mixed') : place === null ? null : place === 'person' ? t('plugin.cut.inspector.colorPlace.person') : t(`plugin.cut.inspector.maskShapes.${place}`);
  const note = [word, keyed ? t('plugin.cut.inspector.colorPlace.oneColor') : null].filter(Boolean).join(' · ') || t('plugin.cut.inspector.colorPlace.all');
  return (
    <Fold id="color-place" label={t('plugin.cut.inspector.colorPlace.title')} note={note}>
      <PlaceFields key={`${clips.map((c) => c.id).join('\n')}\n${number}`} {...props} />
    </Fold>
  );
}

/** What all of `clips` have alike; MIXED where they differ. */
function shared<V>(clips: readonly ColorClip[], of: (clip: ColorClip, i: number) => V): V | typeof MIXED {
  const first = of(clips[0]!, 0);
  return clips.every((c, i) => !i || same(of(c, i), first)) ? first : MIXED;
}

function PlaceFields({ clips, number, out, ready, motions, keys, own, onOwn, host, show, write, revert, target, onStage, onEditMask, pictures, t }: Props) {
  const shown = useSectionShown('color-layers'), off = out || !ready;
  const at = keys?.at ?? null, moment = at ?? 0;
  const itsOf = (i: number) => placeMotion(motions[i] ?? {}, number);
  const places = clips.map((c, i) => { const p = placeIn(c.style, number); return p && placeSeen(p, itsOf(i), moment, flipOf(c.style)); });
  const shape = shared(clips, (_, i) => places[i]?.shape ?? null);
  const one = shape === MIXED || shape === null ? null : shape;
  const kind = shape === MIXED ? MIXED : shape === null ? 'all' : shape === 'person' ? 'person' : 'shape';

  /* ── where it works ── */
  const onPlace = (edit: PlaceEdit): ColorWrite | null => together(clips.map((clip, i): ColorWrite | null => {
    const motion = motions[i] ?? {}, its = placeMotion(motion, number), next = edit(placeIn(clip.style, number), its, flipOf(clip.style), i);
    if (!next) return null;
    return {
      files: [], styles: [{ id: clip.id, style: withDeclarations(clip.style ?? '', { [placeProp(number)]: placeCss(next.place) }) || null }],
      ...(same(next.motion, its) ? {} : { motions: [{ id: clip.id, motion: withPlaceMotion(motion, number, next.motion) }] }),
    };
  }));
  const ofChange = (next: MaskChange<Place> | null) => next && { place: next.mask, motion: next.motion };
  /** Each clip's place changed as it is seen: what moves of it by a keyframe where the playhead is; of several clips, all along. */
  const changed = (fn: (m: Place) => Place, near = false) => onPlace((place, its, flip) => {
    if (!place) return { place, motion: its };
    if (keys) { const now = placeSeen(place, its, moment, flip); return ofChange(maskSet(place, its, at, now, fn(now), keys.frame, { flip, near })); }
    return { place: seenMask(fn(seenMask(place, flip)), flip), motion: maskAll(place, its, fn, flip) };
  });
  const press = (part: MaskPart | null) => { if (keys && at != null && !off) void write(onPlace((place, its) => (place ? ofChange(maskMark(place, its, part, at, keys.frame)) : { place, motion: its }))); };
  const [drawing, setDrawing] = React.useState(false);
  const pick = (to: Place['shape'] | null, drawn?: Mask) => {
    setDrawing(false);
    void write(onPlace((place, its, flip, i) => {
      const next = drawn ?? placeDefault(to, pictures?.[i] ?? null, place && seenMask(place, flip));
      return { place: next && seenMask<Place>(next, flip), motion: place ? keptKeys(its, place.shape, next?.shape ?? null) : {} };
    }));
  };
  const its = itsOf(0);
  /* one that moves cannot be changed while the playhead is off the clip */
  const held = off || Boolean(keys && at == null && one && maskMoves(one, its));
  const mark = (part: MaskPart) => (keys && one ? {
    nav: <KeyMark t={t} keys={keysOf(one, its, part)} on={at != null} at={moment} frame={keys.frame} here={keyedHere(one, its, part, at, keys.frame)} onDiamond={() => press(part)} />,
    'data-key-row': `color-place-${part}${number > 1 ? `-${number}` : ''}`,
  } : {});

  /* ── its outline and handles on the picture: of one clip (a shot's pieces are one) ── */
  const canEdit = Boolean(onEditMask && target && shown && !held);
  const picture = pictures?.[0] ?? null, clip = clips[0]!, pictureOf = onStage ?? clip.id;
  const hands = {
    show: (m: Mask) => show(changed(() => m, true)),
    save: (m: Mask) => { void write(changed(() => (picture && m.shape === 'pen' && !maskMoves('pen', its) ? fittedPen(m, picture) : m), true)); },
    drawn: (m: Mask) => pick('pen', m), revert, stop: () => setDrawing(false),
  };
  const latest = React.useRef(hands);
  latest.current = hands;
  const now = places[0], targetKey = target ? JSON.stringify(target) : null;
  const session = !canEdit ? null : drawing ? 'draw' : one && one !== 'person' && now ? JSON.stringify(now) : null;
  const drawnFrom = now && now.shape !== 'person' ? now as Mask : placeDefault('ellipse', picture, null) as Mask;
  const from = React.useRef(drawnFrom);
  from.current = drawnFrom;
  React.useEffect(() => {
    if (!onEditMask || !session || !targetKey) return undefined;
    onEditMask({
      target: JSON.parse(targetKey) as MaskSession['target'], picture: pictureOf,
      mask: session === 'draw' ? from.current : JSON.parse(session) as Mask,
      preview: (m) => latest.current.show(m), commit: (m) => latest.current.save(m), cancel: () => latest.current.revert(),
      ...(session === 'draw' ? { draw: { done: (m: Mask) => latest.current.drawn(m), cancel: () => latest.current.stop() } } : {}),
    });
    return () => onEditMask(null);
  }, [session, targetKey, pictureOf, onEditMask]);

  /* ── what it works on, in place of the picture ── */
  const [viewing, setViewing] = React.useState(false);
  const cut = one !== null || shape === MIXED, keyNow = shared(clips, (c) => keyOf(own(c)));
  const some = cut || keyNow !== null;
  const ids = clips.map((c) => c.id).join('\n'), written = clips.map((c) => c.style).join('\n'), seen = viewing && some && shown && !out;
  const viewed = React.useRef(host);
  viewed.current = host;
  /* said again after each change: the clip may have been made anew */
  React.useEffect(() => { if (seen) viewed.current.view?.(ids.split('\n'), number); }, [seen, ids, number, written]);
  React.useEffect(() => { if (!seen) return undefined; return () => viewed.current.view?.(ids.split('\n'), null); }, [seen, ids]);

  /* ── the colors it works on ── */
  const still = (c: ColorClip) => host.still?.(c.id) ?? false;
  const keyWrite = (edit: (now: ColorKey | null, clip: ColorClip) => ColorKey | null) => onOwn((old, c) => withKey(old ?? newCtf(layerId(c, number)), edit(keyOf(old), c), layerId(c, number)));
  const [picking, setPicking] = React.useState(false);
  const Eye = (window as unknown as { EyeDropper?: Dropper }).EyeDropper;
  const pickColor = async () => {
    if (!Eye || picking) return;
    setPicking(true);
    /* picked in the picture as it comes to this layer: without what this one and those after it make of it */
    if (seen) host.view?.(ids.split('\n'), null);
    show(beforeLayer(clips, number));
    try {
      const { sRGBHex } = await new Eye().open();
      await write(keyWrite((had, c) => { const color = layerColor(sRGBHex, still(c), STANDARD); return color ? { ...KEY_PLAIN, ...had, color } : had; }));
    } catch { revert(); /* given up */ } finally {
      setPicking(false);
      if (seen) host.view?.(ids.split('\n'), number);
    }
  };
  const swatch = keyNow && keyNow !== MIXED ? screenColor(keyNow.color, still(clip), STANDARD) : null;
  const keyField = (name: (typeof KEY_FIELDS)[number]) => {
    const change = (apply: FieldApply) => keyWrite((had) => had && { ...had, [name]: Math.max(0, Math.min(100, Math.round(apply(had[name])))) });
    return (
      <SliderField key={name} label={t(`plugin.cut.inspector.colorPlace.key.${name}`)} row={`color-key-${name}`} value={shared(clips, (c) => keyOf(own(c))?.[name])} min={0} max={100} neutral={0} reset={KEY_PLAIN[name]} disabled={off}
        onPreview={(_, apply) => show(change(apply))} onCommit={(_, apply) => { void write(change(apply)); }} onRevert={revert} />
    );
  };

  return (
    <>
      <Segmented label={t('plugin.cut.inspector.colorPlace.title')} value={drawing ? 'shape' : kind} onChange={(to) => { if (!off) pick(to === 'all' ? null : to === 'person' ? 'person' : 'ellipse'); }}
        options={(['all', 'shape', 'person'] as const).map((id) => ({ value: id, label: t(`plugin.cut.inspector.colorPlace.${id}`) }))} />
      {kind === 'shape' || drawing ? (
        <FieldRow label={t('plugin.cut.inspector.maskLine')} {...(keys && one && !drawing ? {
          aux: <KeyNav t={t} keys={keysOf(one, its, null)} on={at != null} at={moment} frame={keys.frame} here={keyedHere(one, its, null, at, keys.frame)} label={t('plugin.cut.inspector.colorKeyAll')} onDiamond={() => press(null)} onSeek={keys.onSeek} />,
        } : {})}>
          <IconGroup label={t('plugin.cut.inspector.maskShape')} items={MASK_SHAPES.filter((s) => s !== 'pen' || canEdit || shape === 'pen').map((s) => ({
            id: s, label: t(`plugin.cut.inspector.maskShapes.${s}`), icon: <MaskGlyph shape={s as MaskShape} />, on: drawing ? s === 'pen' : shape === s, disabled: held,
            onClick: () => { if (s === 'pen') { if (canEdit) setDrawing(true); } else if (s !== shape || drawing) pick(s); },
          }))} />
        </FieldRow>
      ) : null}
      {drawing ? (
        <Note>
          {t('plugin.cut.inspector.maskDrawing')}
          <button type="button" className="ml-1.5 font-medium text-[var(--accent)]" onClick={() => setDrawing(false)}>{t('plugin.cut.inspector.maskDrawCancel')}</button>
        </Note>
      ) : null}
      {one === 'person' ? <People host={host} ids={ids} shown={shown && !out} t={t} /> : null}
      {one && !drawing ? (
        <MaskNumbers<Place> shape={one} row="color-place" disabled={held} valueOf={(key) => shared(clips, (_, i) => Math.round(places[i]![key] * 100) / 100)} mark={mark}
          onPreview={(fn) => show(changed(fn))} onCommit={(fn) => { void write(changed(fn)); }} onRevert={revert} t={t} />
      ) : null}
      {cut && !drawing ? (
        <ToggleRow label={t('plugin.cut.inspector.colorPlace.invert')} disabled={off} on={shared(clips, (_, i) => places[i]?.invert ?? false) === true}
          onChange={(invert) => { void write(onPlace((place, motion) => ({ place: place && { ...place, invert }, motion }))); }} />
      ) : null}

      {Eye || keyNow ? (
        <FieldRow label={t('plugin.cut.inspector.colorPlace.key.title')} {...(keyNow ? {
          aux: <SectionAction label={t('plugin.cut.inspector.colorPlace.key.drop')} disabled={off} onClick={() => { void write(keyWrite(() => null)); }}><X size={13} /></SectionAction>,
        } : {})}>
          <button type="button" data-color-key={swatch ?? ''} disabled={off || !Eye} aria-pressed={picking} onClick={() => { void pickColor(); }} className={fieldStyles.swap}>
            {swatch ? <i aria-hidden className={fieldStyles.keyed} style={{ background: swatch }} /> : null}
            <span className={keyNow ? '' : fieldStyles.none}>{keyNow === MIXED ? t('plugin.cut.inspector.mixed') : swatch ? swatch.slice(1).toUpperCase() : t('plugin.cut.inspector.colorPlace.key.any')}</span>
            {Eye ? <em><Pipette size={13} aria-hidden />{t('plugin.cut.inspector.colorPlace.key.pick')}</em> : null}
          </button>
        </FieldRow>
      ) : null}
      {keyNow ? (
        <>
          {KEY_FIELDS.map(keyField)}
          <ToggleRow label={t('plugin.cut.inspector.colorPlace.key.invert')} disabled={off} on={shared(clips, (c) => keyOf(own(c))?.invert ?? false) === true} onChange={(invert) => { void write(keyWrite((had) => had && { ...had, invert })); }} />
        </>
      ) : null}

      {some && host.view ? <ToggleRow label={t('plugin.cut.inspector.colorPlace.view')} title={t('plugin.cut.inspector.colorPlace.viewTip')} disabled={off} on={viewing} onChange={setViewing} /> : null}
    </>
  );
}

/** How far finding the people is, while it is not done: what finds them is fetched the first time. */
function People({ host, ids, shown, t }: { host: ColorHost; ids: string; shown: boolean; t: T }) {
  const [state, setState] = React.useState<PeopleState | null>(null);
  const latest = React.useRef(host);
  latest.current = host;
  React.useEffect(() => {
    if (!shown) return undefined;
    let gone = false;
    const ask = () => { void latest.current.people?.(ids.split('\n')).then((next) => { if (!gone) setState((was) => (same(was, next) ? was : next)); }).catch(() => {}); };
    ask();
    const timer = window.setInterval(ask, ASK_EVERY);
    return () => { gone = true; window.clearInterval(timer); };
  }, [ids, shown]);
  if (!state || state.phase === 'idle') return null;
  if (state.phase === 'error') {
    return (
      <>
        <Note bad data-people="error">{t('plugin.cut.videoEffects.error')}</Note>
        <button type="button" onClick={() => { void latest.current.people?.(ids.split('\n'), true); }} className={fieldStyles.button}>{t('plugin.cut.videoEffects.retry')}</button>
      </>
    );
  }
  if (state.phase === 'ready') return state.none ? <Note role="status" data-people="none">{t('plugin.cut.inspector.colorPlace.noPeople')}</Note> : null;
  const { download } = state;
  return (
    <>
      <Note role="status" data-people={state.phase}>
        {t(download ? 'plugin.cut.videoEffects.downloading' : 'plugin.cut.inspector.colorPlace.finding')}
        {download ? ` ${Math.round(download.received / 1e6)} / ${Math.ceil(download.bytes / 1e6)} MB` : ''}
      </Note>
      <Progress label={t(download ? 'plugin.cut.videoEffects.downloading' : 'plugin.cut.inspector.colorPlace.finding')} {...(download ? { value: download.received / (download.bytes || 1) } : {})} />
    </>
  );
}

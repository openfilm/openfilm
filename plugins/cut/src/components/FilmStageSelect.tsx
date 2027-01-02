/**
 * Pointing at things in the picture: hover outlines, click and marquee selection, the transform handles, nudging,
 * typing a line in place, and the context menus.
 *
 * Two kinds of selection, each with its own way in:
 *
 * A **whole clip** (a frame with handles: move, scale, turn) is selected on the **timeline**: one block selected there
 * is in hand here. Clicking the picture does not pick a clip up, so pressing and dragging on the picture is never
 * "drag a clip away" and the marquee has somewhere to happen.
 *
 * A **layer inside a clip** is selected on the **picture**: with no clip in hand, the layer under the pointer (a line
 * of text, a picture, an SVG shape, a box that paints) is outlined; a click selects it and the inspector shows its
 * sections. Where several are stacked the smallest wins (the word, not the card); Alt-click again goes one down.
 * Empty shells that only place things are passed over.
 *
 * With nothing in hand, pressing and dragging draws a marquee; a click and a marquee part only when the pointer is let
 * go (further than the threshold: a marquee). Esc drops the selection.
 *
 * When the app around Studio has a chat (`onRegion`), a box drawn on the picture can point at that part of it in the
 * chat instead: nothing is selected, the box flashes and is handed on with what is in it. So does every box while the
 * viewer's Mark is on (`marking`), one after another, and one drawn with ⌘ held (Ctrl on Windows) while it is off.
 *
 * A whole clip's frame, its handles and its snapping go by the part of it that shows (what its crop leaves). A video or
 * still in hand is cropped in place (C, a double-click on it, or the inspector's Crop): the whole picture shows with
 * what is cut away darkened, the crop's handles move its edges, a drag inside pans; Enter keeps it (written once, as
 * the clip's own `clip-path: inset(…)` and `object-position`), Esc gives it up.
 *
 * With something in hand, holding Alt over another clip or layer measures the distances to it (over nothing, or over
 * itself, to the stage's edges).
 *
 * The film runs on its own origin: everything about its DOM (what is under a point, where a layer is drawn, showing
 * a change before it is kept, the in-place text box) is asked of the film's stage through the picture's handle
 * (Preview `stage`, plugins/film/server/stage.js). Hover asks at most once a frame, one question at a time, the latest
 * point winning. What is written is always film.html: a clip's `box`, a page's `overrides`, through the callbacks.
 */
import * as React from 'react';
import { flushSync } from 'react-dom';
import { doubleClickAim, keepPress, type Press } from '../lib/double-press';

import { ContextMenu, inHostPanel, type ContextMenuEntry } from 'openfilm/studio/ui';
import { MgOutline } from './MgOutline';
import { FRAME_COLOR, GestureHint, StageTransformFrame, type FrameGeometry } from './StageTransformFrame';
import { StageAreaOverlay } from './StageAreaOverlay';
import { StageMaskDraw } from './StageMaskDraw';
import { StageMaskOverlay } from './StageMaskOverlay';
import { linkedOutlines } from './film-stage-hit';
import type { StageArrange, StageArrangeResult, StageMenuContext } from './stage-menu';
import { useT } from 'openfilm/studio/react';
import { compactScale, cropOf, declared, filmClipKind, filmDocLoc, filmSrcKind, flippedCrop, flippedFraming, flipWays, parseFilmDocLoc, pxOf, spanShows, withWords, type ClipLook, type ClipSpan, type Crop, type FilmBox, type FilmDoc, type FittedBox, type Flip, type NodeOverride, type PreviewHandle, type StageElement, type StageElementStyle, type StageEvent, type StageGeometry, type StageNodeKind, type StageNodeParent, type StagePicture } from '@openfilm/film/page';
import { isLibraryClip, isTextClip, regionBox, regionClipIds, regionTexts, withVars } from '@openfilm/film/page';
import { type KeyPress } from 'openfilm/studio';
import type { OverrideGeometry } from '../lib/film-overrides';
import {
  mgSize, moveTransform, rotateTransform, sameMgTransform, snapMove, type MgBox, type MgGuide, type MgTransform,
} from '../lib/mg-transform';
import { compactBox, liveLookStands, transformOf } from '../lib/stage-clip';
import { posed, unposed, type ClipPose } from '../lib/motion-keys';
import {
  aspectRatio, CROP_ASPECTS, cropOfRect, cropPreviewCss, croppedCss, cropRect, draggedCrop, fitAspect, frameAabb, pannedCrop,
  positionOf, roundOf, transformOfVisible, visibleFrame, type CropAspect, type Rect,
} from '../lib/stage-crop';
import {
  alignShift, distributeShifts, groupDragged, type GroupDrag, type GroupPull, HANDLE_AT, insideBox, layerInGroup, pullGroup, insideFrame, movedOffset, pivotCenter, resizedFrame, sameClientRect, sameGuides,
  sameLayerGeometry, scaledLayer, turnedLayer, unionRect, type AlignEdge, type ClientBox, type FramePivot,
  type LayerGeometry, type StageFrame,
} from '../lib/stage-gesture';
import { measureGaps, type MeasureLine } from '../lib/stage-measure';
import { pictureFrame, type AreaSession, type PictureIn } from '../lib/effect-area';
import type { MaskSession } from '../lib/stage-mask';
import { MASK_SHAPES, maskOf, type MaskShape } from '@openfilm/film/page';
import { MaskGlyph } from './inspector-look';
import { layerTarget } from '../lib/stage-layers';
import { samePictureMarks, type PictureMarks } from '../lib/chat-marks';
import { trackLockedAt } from '../lib/track-lock';
import { keyAction, peekResourceDrag, readResourceDragData, RESOURCE_DRAG_TYPE, type StageBox } from 'openfilm/studio';

export type { LayerGeometry } from '../lib/stage-gesture';

/** Pulled open this far (stage px, both ways) it is a marquee; less is a click (a shaky hand keeps its click). */
const MARQUEE_MIN_PX = 8;
const PICK_COLOR = FRAME_COLOR;
/** Snap this close (screen px: the feel must not change with the picture's scale). */
const SNAP_PX = 6;
const NO_GUIDES: readonly MgGuide[] = [];
/**
 * A key pressed in the inspector (a menu gone through with the arrows, a field): its own, not a nudge. Heard first by
 * the nudges (they listen in the capture phase), the arrows moved the layer while a menu was gone through, and the
 * write took back what the menu showed.
 */
const inspectorKey = (target: EventTarget | null): boolean => Boolean((target as Element | null)?.closest?.('[data-film-inspector], [role="listbox"], [role="menu"]'));
/** A selected layer lost in a redraw is let go after this long without finding it again. */
const LOST_PICK_GRACE_MS = 1200;
/** The selection is measured again each time the playhead enters another half second. */
const STALE_BUCKET_MS = 500;
const staleBucket = (timeMs: number): number => Math.round(timeMs / STALE_BUCKET_MS);
/* the key a region is drawn with: ⌘ on a Mac (its Ctrl-click is a right click), Ctrl elsewhere */
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const REGION_KEY = MAC ? 'Meta' : 'Control';
/** What a press is read for: the overlay's own, or one on the dark around the picture. */
type PressEvent = Pick<PointerEvent, 'button' | 'timeStamp' | 'pointerId' | 'target' | 'clientX' | 'clientY' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey' | 'stopPropagation'>;
/** Controls in the viewer's picture area: a press on one is theirs. */
const CONTROLS = 'button, a, input, textarea, select, [role="button"], [role="slider"], [role="menu"], [contenteditable="true"]';
const regionKeyHeld = (e: { metaKey: boolean; ctrlKey: boolean }) => (MAC ? e.metaKey : e.ctrlKey);
/**
 * ⌘ (Ctrl elsewhere) and an arrow: what is in hand on the picture goes a pixel, ten with ⇧. The arrows alone are the
 * playhead's wherever the last press was: after a press on the picture they moved the clip a pixel, seen by nobody, and
 * the film did not step (people, 2026-12-28).
 */
const nudgeKey = (e: KeyboardEvent) => e.key.startsWith('Arrow') && regionKeyHeld(e) && !e.altKey && !(MAC ? e.ctrlKey : e.metaKey);
/** ⌘A (Ctrl+A elsewhere; lib/keymap): every layer on the picture selected. */
const isSelectAll = (e: KeyPress) => keyAction(e) === 'select-all';
/** Arrow keys write what they moved this long after the last one (held down they come thirty a second). */
const NUDGE_WRITE_MS = 350;
const NO_CROP: Crop = [0, 0, 0, 0];
/** The measuring red: distances held apart from the selection's blue. */
const MEASURE_RED = '#f24822';

/** A layer as the film's stage describes it (plugins/film/server/stage.js `describe`); boxes in stage px. */
export interface StageLayer {
  handle: number;
  clip: string;
  at: string;
  n?: number;
  loc: string;
  instance?: number;
  instances?: number;
  kind: StageNodeKind;
  tag: string;
  /** layers like it in any page: its tag and classes (none: it has no class) */
  similar?: string;
  label: string;
  text?: { value: string; shape: 'children' | 'prop' | 'value' };
  /** the picture it draws, when a file can be put in its place (plugins/film/server/stage.js pictureOf) */
  picture?: StagePicture;
  style: StageElementStyle;
  parents: StageNodeParent[];
  override: NodeOverride | null;
  group: boolean;
  locked: boolean;
  svg: boolean;
  rect: ClientBox;
  frame: StageFrame;
  geo: {
    /** The override geometry painted now. */
    g: LayerGeometry;
    /** Stage px per override px. */
    k: number;
    /** How far the layers around it are turned (the clip included), degrees. */
    parentR: number;
    /** Its turn besides its own override's (its own transform, its parents', the clip's), degrees. */
    around: number;
    /** z-index that restacks it to the front / back; null when it is not positioned. */
  };
}

/** A whole clip dragged with others: where it was, and its picture's own size. */
interface ClipsDragItem { loc: string; id: string; t0: MgTransform; box: MgBox }


/** A clip as the film's stage tells it: where its picture is drawn (stage px), and whether it shows now. */
interface StageClipBox { id: string; visible: boolean; x: number; y: number; w: number; h: number }

/** Just where a hovered layer is; a whole clip hovered (a page's empty part, a video, a still) has its id. */
interface StageOutline {
  handle: number;
  rect: ClientBox;
  frame?: StageFrame;
  /** a whole clip's outline: the clip */
  clip?: string;
  /** a layer's: the clip it is in */
  of?: string;
}

/** A clip's edit from the stage: its film.html `box`, its own CSS (`style`: a crop), the `size` a page is laid out at,
    or its `overrides` (a line of words' size, kept as it was while its box grows). */
export interface StageClipEdit {
  loc: string;
  prop: 'box' | 'style' | 'size' | 'overrides';
  value: FilmBox | { w: number; h: number } | string | readonly unknown[] | null;
}

/** What the inspector needs of the stage while the editor wires it (see FilmStageSelect's `controlRef`). */
export interface FilmStageControl {
  /** Show style keys on a layer before they are kept (`null` takes a key back to the page's own). */
  previewStyle(element: StageElement, patch: StageElementStyle | Record<string, string | number | null>): void;
  /**
   * What a layer needs besides `style` so that no other layer moves when it is kept (its place in the page held, as
   * a restyled layer never moves the others): style to write with it, {} when nothing else moves.
   */
  holdStyle(element: StageElement, style: Record<string, string | number | null>, text?: string): Promise<Record<string, string | null>>;
  /** Show a layer's words before they are kept. */
  previewText(element: StageElement, value: string): void;
  /**
   * Show a layer's move / scale / turn before it is kept. With `pivot` the offset is worked out so that point of its
   * box stays put (CSS scales and turns about its unmoved box), and returned with the patch, to be written so.
   */
  previewOverride(element: StageElement, patch: OverrideGeometry, pivot?: FramePivot): Promise<OverrideGeometry>;
  /**
   * What is written with an edit of a layer (`patch` null: its override taken away), besides it: for a line with blocks
   * written inside it (a subtitle inside its title), the overrides that keep those where they were and as they looked.
   */
  riders(element: StageElement, patch: OverrideGeometry | null): Promise<{ at: string; n?: number; patch: OverrideGeometry }[]>;
  /** Stop showing what was not kept on the element's clip (an edit was refused). */
  release(element: StageElement): void;
  /** The layer read again (its style after an override was taken away). */
  describe(element: StageElement): Promise<StageElement | null>;
  /** Measure the selection again (something else changed the picture). */
  refresh(): void;
  /**
   * A line of words (the library's text component) given `overrides` (new words, a new look): what is written with
   * them so its box stays its words (its size, its box, `--size` made up for its height); null for anything else. It is
   * shown with them until they are written; `null` lets go of that (the edit refused).
   */
  fitText(clipLoc: string, overrides: readonly unknown[] | null): Promise<StageClipEdit[] | null>;
  /** Crop the video or still in hand in place (the inspector's Crop); false when nothing there can be. */
  startCrop(): boolean;
  /** The inspector's Mask › Edit on picture: the mask's handles over the thing it is for, while that is in hand. */
  editMask(session: MaskSession | null): void;
  /** The inspector's Body: the part of the picture a control works on, over the clip it is for while that is in hand. */
  editArea(session: AreaSession | null): void;
  /** What is in hand on the picture (each of several layers, a layer, a whole clip), where it is drawn (stage px). */
  picked(): StagePick[];
  /**
   * The menu of a layer of the clip at `clipLoc` (a whole clip without `loc`) at `at` (client px), as a right-click on
   * it here opens it: it is taken in hand first. The Layers panel's rows open theirs so, the very same menu.
   */
  openMenu(target: { clipLoc: string; loc?: string }, at: { x: number; y: number }): void;
  /** Write now what the arrow keys moved and is not written yet: before an undo, or any other edit. */
  flushPending(): void;
  /** A selection outside the picture has superseded any pending hit test. */
  cancelPendingPick(): void;
  /** These layers deleted: let go of them if they are in hand, so no frame stays on what is gone. */
  letGo(elements: readonly StageElement[]): void;
  /**
   * Several layers in hand: their bounds put at `x` / `y` (all moved alike), or made `w` / `h` wide (all scaled alike,
   * in proportion, about the bounds' top left), as the inspector's fields move and scale a selection. Stage px.
   */
  placeLayers(to: { x?: number; y?: number; w?: number; h?: number }): void;
}

/** Layers to select on the picture, asked from elsewhere (see FilmStageSelectProps.selectRequest). */
export interface FilmStageSelectRequest { layers: readonly { loc: string; clipLoc?: string }[]; clipLocs?: readonly string[]; toggle?: boolean; seq: number }

/** One thing in hand on the picture, for a reference: what it is, and its box (stage px) when it is a layer. */
export interface StagePick { element: StageElement; box: StageBox | null }

interface Hit {
  /** Stage px. */
  rect: ClientBox;
  label?: string;
  /** None for a marquee that boxed no layer. */
  element?: StageElement;
  /** The film's description of a selected layer (none for a clip). */
  layer?: StageLayer;
}

/** `lost`: since when it could not be found (see syncPick); not drawn or moved meanwhile. */
interface MultiItem { layer: StageLayer; element: StageElement; lost?: number }
/** The ones of several in hand that the picture has now (see MultiItem.lost). */
const drawnItems = <T extends MultiItem>(items: readonly T[]): T[] => items.filter((it) => it.lost == null);

interface LinkedMark { loc: string; t: MgTransform; box: MgBox }
const NO_MARKS: readonly LinkedMark[] = [];
/** What the app's chat points at, on the picture: the timeline's accent, apart from the selection's blue. */
const CHAT_TONE = 'var(--accent)';

function sameLinkedMarks(a: readonly LinkedMark[], b: readonly LinkedMark[]): boolean {
  return a.length === b.length && a.every((m, i) => {
    const other = b[i]!;
    return m.loc === other.loc && m.box.w === other.box.w && m.box.h === other.box.h
      && (m.box.x ?? 0) === (other.box.x ?? 0) && (m.box.y ?? 0) === (other.box.y ?? 0) && sameMgTransform(m.t, other.t);
  });
}

const scaleBox = (b: ClientBox, k: number): ClientBox => ({ left: b.left * k, top: b.top * k, width: b.width * k, height: b.height * k });
const scaleFrame = (f: StageFrame, k: number): StageFrame => ({ cx: f.cx * k, cy: f.cy * k, w: f.w * k, h: f.h * k, r: f.r });

/** Whether `r` is wholly inside `area` (a px to spare for rounding). */
const rectInside = (r: Rect, area: Rect) => r.x >= area.x - 1 && r.y >= area.y - 1 && r.x + r.w <= area.x + area.w + 1 && r.y + r.h <= area.y + area.h + 1;
const clientOf = (r: Rect): ClientBox => ({ left: r.x, top: r.y, width: r.w, height: r.h });

/**
 * A picture clip as film.html and the preview's spans have it: `box` is its picture's own size, once known; `crop`
 * what its clip-path leaves showing.
 */
interface ClipInfo { loc: string; id: string; kind: 'mg' | 'video'; t: MgTransform; box: MgBox | null; crop: Crop }

/** Where a clip is before its picture's size is known: nowhere to hold it by. */
const UNMEASURED: MgTransform = { x: 0, y: 0, scaleX: 1, scaleY: 1, rotate: 0 };

/**
 * `live`: CSS the inspector shows on it, not kept yet, while film.html's style is still the one it was shown over.
 * `poseOf`: where its keyframes have its picture now; its numbers are where it shows (boxOut takes them back).
 */
function clipInfo(
  doc: FilmDoc, spans: readonly ClipSpan[], stage: { w: number; h: number }, loc: string, live?: { css: string; written: string } | null,
  poseOf?: ((clipId: string) => ClipPose | null) | null,
): ClipInfo | null {
  const at = parseFilmDocLoc(loc);
  const clip = at ? doc.tracks[at.track]?.clips[at.clip] : undefined;
  if (!clip || clip.disabled) return null;
  const kind = filmClipKind(clip);
  if (kind === 'audio') return null;
  const span = spans.find((s) => s.id === clip.id);
  const own = span?.w && span.h ? { w: span.w, h: span.h } : null;
  const style = live && live.written === (clip.style ?? '') ? live.css : clip.style ?? '';
  return {
    loc, id: clip.id, kind, t: own ? posed(transformOf(filmSrcKind(clip.src), own, stage, clip.box), own, poseOf?.(clip.id) ?? null) : UNMEASURED,
    box: own, crop: cropOfStyle(style, span?.look),
  };
}

/**
 * What a clip's crop leaves (clip-look): its own `clip-path`, else the film's CSS's; another shape is no crop here. As
 * it is seen: on a picture turned over, its edges have changed sides.
 */
function cropOfStyle(style: string, look: ClipLook | undefined): Crop {
  return flippedCrop(cropOf(declared(style, 'clip-path') ?? look?.clip) ?? NO_CROP, flipWays(declared(style, '--of-flip')));
}

/** A clip's written box as JSON ('null' without one), to tell when film.html's place for it changed. */
function writtenBoxOf(doc: FilmDoc, loc: string): string {
  const at = parseFilmDocLoc(loc);
  return JSON.stringify((at ? doc.tracks[at.track]?.clips[at.clip]?.box : undefined) ?? null);
}

function clipLocOf(doc: FilmDoc, id: string): string | undefined {
  for (const [ti, track] of doc.tracks.entries()) {
    const ci = track.clips.findIndex((c) => c.id === id);
    if (ci >= 0) return filmDocLoc(ti, ci);
  }
  return undefined;
}

/** A whole clip in hand: its box is the part that shows. */
/** The largest a page is laid out at (film.html refuses more: lib/film-doc.mjs PAGE_SIZE_MAX). */
const MAX_PAGE = 16384;

/** A line of words' `--size` in `overrides`, in vh of its height (the page's own 62vh when it has none); null in another unit. */
function vhSizeOf(overrides: readonly unknown[] | undefined): number | null {
  const root = overrides?.find((o) => (o as { at?: string; n?: number }).at === ':root' && (o as { n?: number }).n === undefined) as { style?: Record<string, string> } | undefined;
  const m = /^\s*([\d.]+)vh\s*$/.exec(root?.style?.['--size'] ?? '62vh');
  return m ? Number(m[1]) : null;
}

/**
 * What a line of words is fitted from (FilmStageSelect textFitBase): its box and place as kept, its font size now,
 * whether its box hugs its words or keeps a width a side was pulled to, how its words are aligned and how they stand.
 */
interface TextFitBase { clipLoc: string; clipId: string; box: MgBox; t: MgTransform; font: number; hugs: boolean; align: string; stands: Stands }
/** On lines, in columns, or on an arc (stage.js unwrapped). */
type Stands = 'line' | 'columns' | 'arc';
/** A line of words' box as its page lays it out (stage.js measure): its size, its font's, with nothing wrapped (`nw` × `nh`), the room its page keeps along its lines, how tall a box is made for it. */
interface WordsMeasure { w: number; h: number; font: number; nw: number; nh: number; across: number; along: number; tall: number; stands: Stands }

function describeClip(info: ClipInfo, stage: { w: number; h: number }): Hit {
  const aabb = info.box ? frameAabb(visibleFrame(info.t, info.box, info.crop)) : { x: 0, y: 0, w: stage.w, h: stage.h };
  const element: StageElement = {
    kind: 'clip',
    loc: null,
    label: info.id,
    clipLoc: info.loc,
    clipId: info.id,
    clipKind: info.kind,
    isMgOuter: true,
    transform: info.t,
    ...(info.box ? { mgBox: info.box } : {}),
  };
  return { rect: { left: aabb.x, top: aabb.y, width: aabb.w, height: aabb.h }, label: element.label, element };
}

/**
 * One question at a time, the latest waiting one next (the ones it replaced are dropped): hover, drag painting and
 * re-measuring ask the film often, and must never queue up behind each other.
 */
class Latest<A> {
  private busy = false;
  private next: { a: A } | null = null;
  private waiting: (() => void)[] = [];
  constructor(private readonly run: (a: A) => Promise<void>) {}
  push(a: A): void { this.next = { a }; void this.pump(); }
  /** Resolves once nothing is running or waiting. */
  idle(): Promise<void> { return !this.busy && !this.next ? Promise.resolve() : new Promise((done) => { this.waiting.push(done); }); }
  private async pump(): Promise<void> {
    if (this.busy) return;
    while (this.next) {
      const { a } = this.next;
      this.next = null;
      this.busy = true;
      try { await this.run(a); } catch { /* a question that failed is not asked again */ }
      this.busy = false;
    }
    const waiting = this.waiting;
    this.waiting = [];
    for (const done of waiting) done();
  }
}

interface FilmStageSelectProps {
  /** The picture: the stage's questions go through its handle. */
  previewRef: React.RefObject<PreviewHandle | null>;
  /** The film's own size: everything asked of the film is in its px. */
  stage: { w: number; h: number };
  /** film.html now: clips' boxes and places. */
  doc: FilmDoc;
  /** Where each clip sits and its source's size, as the preview reports (a clip's box needs it). */
  spans: readonly ClipSpan[];
  /** Now (ms). Only its half-second bucket is looked at (see the memo below): a change re-measures the selection. */
  timeMs: number;
  /** Where a clip's keyframes have its picture now (none: where its box is): its frame and handles are drawn there. */
  poseOf?: (clipId: string) => ClipPose | null;
  /** The clip in hand's pose now, as text: a change re-measures it (its keyframes move it within a half second). */
  poseKey?: string;
  playing?: boolean;
  /** Pressing the picture pauses: selecting something that moves is a contradiction. */
  onPause?: () => void;
  /** The selection changed: a layer clicked, the clip from the timeline in hand, or nothing (null). */
  onSelectElement?: (element: StageElement | null, rowClipLocs?: readonly string[]) => void;
  /** A whole clip moved / scaled / turned on the stage: its box written. Refused: an error message. */
  onEditClip?: (edits: StageClipEdit[]) => Promise<string | null>;
  /** The clips selected elsewhere (`film.html#<track>.<clip>`): one is in hand here, several are outlined. */
  linkedLocs?: readonly string[];
  /** Taking a single clip in hand would drop the cues selected with it on the timeline. */
  linkedCaptions?: boolean;
  /** Select these clips whole (a marquee around several): the timeline selects them, and they are outlined here. */
  onSelectClips?: (locs: readonly string[]) => void;
  /**
   * Select the layers at `loc` in the clips at `clipLoc` (the inspector's breadcrumb, the menu's Select parent, a row
   * of the Layers panel, the copies a paste made): one is that one, several are selected together. `toggle`: each is
   * added to what is selected, or taken from it when it is there already (a ⌘-click on a Layers row). `seq` goes
   * up each time, so the same layers can be asked for twice.
   */
  selectRequest?: FilmStageSelectRequest | null;
  /**
   * Set here: shows the clip in hand with a transform patch while the inspector drags its X / Y / scale / turn (null:
   * its own again). Only the clip in hand can be shown.
   */
  clipPreviewRef?: React.MutableRefObject<((clipLoc: string, patch: Partial<MgTransform> | null) => void) | null>;
  /** Filled here: shows a clip in CSS of its own not kept yet (null: its own again), as the inspector drags a value. */
  lookPreviewRef?: React.MutableRefObject<((clipLoc: string, css: string | null) => void) | null>;
  /** Set here: what the inspector needs of the stage (see FilmStageControl). */
  controlRef?: React.MutableRefObject<FilmStageControl | null>;
  /** The layer in hand was dragged / nudged / scaled / turned: its override `{ t, s, r }` written. Refused: a message. */
  onTransformLayer?: (element: StageElement, next: LayerGeometry) => Promise<string | null>;
  /** Several layers moved or aligned together: written in one go (one undo step). */
  onTransformLayers?: (list: ReadonlyArray<{ element: StageElement; g: LayerGeometry }>) => void;
  /** A line typed in place: its words written. Refused: a message (the words go back). */
  /** `hold`: what kept the other layers in place as the words were typed, written with them. */
  onEditTextInline?: (element: StageElement, value: string, hold?: Record<string, string | null>) => Promise<string | null>;
  /** Where the thing in hand is now (stage px), for the inspector's X / Y / W / H / turn; reported when it changes. */
  onGeometry?: (geometry: StageGeometry | null) => void;
  /** The context menu's entries for what was right-clicked (see components/stage-menu). */
  menuFor?: (element: StageElement, ctx: StageMenuContext) => readonly ContextMenuEntry[];
  /** Show… / Unlock… for layers that cannot be clicked, after every menu. */
  recoveryMenu?: () => readonly ContextMenuEntry[];
  /**
   * A box drawn with ⌘ held (stage px): the picture clips showing there and the words of the layers wholly inside it.
   * Without it ⌘ does nothing of its own here.
   */
  onRegion?: (region: { box: StageBox; clipIds: string[]; texts: string[] }) => void;
  /** Said beside the pointer while ⌘ is held over the picture, or Mark is on and no box was drawn yet (with `onRegion`). */
  regionHint?: string;
  /** Mark is on: a press on the picture draws a box for the chat (`onRegion`), no key held; nothing is selected or moved. */
  marking?: boolean;
  /** A box to flash on the picture (the app showing a region it was pointed at); `seq` goes up each time. */
  flashBox?: { box: StageBox; seq: number } | null;
  /**
   * What the app's chat points at on the picture shown (lib/chat-marks): the clip or the box of the pill hovered
   * there, outlined, and the boxes of the message being written, each with its number in a corner.
   */
  chat?: PictureMarks | null;
  /** The pointer came onto a layer of a page (where it is drawn, stage px), or left it (null). */
  onHoverLayer?: (hit: { element: StageElement; box: StageBox } | null) => void;
  /** A clip's menu's Mask, its shapes: the one picked is put on the clip in hand, its handles on the picture. */
  onStartMask?: (shape: MaskShape | 'none', clipLoc: string) => void;
  /** A layer pointed at from elsewhere (a row of the Layers panel), outlined as the one under the pointer is; `loc`
      empty: the whole clip. */
  pointLayer?: { clipId: string; loc: string } | null;
  /** A picture of the project dropped on a picture inside a page (an <img>, a box painted with one): put in its place. */
  onDropPicture?: (element: StageElement, path: string) => void;
  /**
   * The picture has the keyboard: ⌘ and the arrow keys move what is in hand (1 px, ⇧ 10; nudgeKey). Without it they do
   * not; the arrows alone are always the playhead's.
   */
  arrowsMove?: boolean;
}

function FilmStageSelectImpl({
  previewRef, stage, doc, spans, timeMs, poseOf, poseKey, playing, onPause, onSelectElement, onEditClip, linkedLocs, linkedCaptions, onSelectClips, selectRequest,
  clipPreviewRef, lookPreviewRef, controlRef, onTransformLayer, onTransformLayers, onEditTextInline, onGeometry, menuFor, recoveryMenu,
  onRegion, regionHint, marking = false, flashBox, chat, onHoverLayer, onStartMask, pointLayer, arrowsMove = true, onDropPicture,
}: FilmStageSelectProps) {
  const arrowsMoveRef = React.useRef(arrowsMove);
  arrowsMoveRef.current = arrowsMove;
  const flushPendingRef = React.useRef<() => void>(() => {});
  const host = React.useRef<HTMLDivElement | null>(null);
  const [picked, setPickedState] = React.useState<Hit | null>(null);
  const pickedRef = React.useRef<Hit | null>(null);
  /** Kept in step at once (a handler running right after a set must see it), drawn on the next render. */
  const setPicked = React.useCallback((next: Hit | null | ((cur: Hit | null) => Hit | null)) => {
    const value = typeof next === 'function' ? next(pickedRef.current) : next;
    pickedRef.current = value;
    setPickedState(value);
  }, []);
  /** The layer under the pointer (only with no clip in hand). Stage px. */
  const [hover, setHover] = React.useState<StageOutline | null>(null);
  /* what the pointer rests on now, for a press (a thing of the library under it is moved at once) */
  const hoverRef = React.useRef(hover);
  hoverRef.current = hover;
  const [draft, setDraft] = React.useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  /** The marquee's own copy: a press and a release can land in one batch of updates, so decisions never read state. */
  const draftRef = React.useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  /** Layers (by loc) whose override was just written and is not in film.html yet. */
  const committing = React.useRef(new Set<string>());
  /** Since when the selected layer could not be found (see syncPick). */
  const lostSince = React.useRef<number | null>(null);
  /** The layer in hand is not found in the picture now (gone, or its page opening again): its frame is not drawn. */
  const [pickLost, setPickLost] = React.useState(false);
  const gestureRef = React.useRef<{
    kind: 'move' | 'scale' | 'rotate';
    /** A scale's handle: its place in the frame (see HANDLE_AT); an edge's has one axis. */
    handle?: FramePivot;
    /** A video or still: its box takes any proportions (its CSS fits the picture in it); a page's never does. */
    stretchable: boolean;
    pendingClick?: boolean;
    start: { x: number; y: number };
    origin: MgTransform;
    /* the picture's own size: the numbers in hand are its multiples */
    box: MgBox;
    /** What its crop leaves: the frame it is held by. */
    crop: Crop;
    clipLoc: string;
    clipId: string;
    hit?: { x: number; y: number };
    /** What a move or a scale can snap to (stage px), counted once at the press. */
    snapTargets: readonly { x: number; y: number; w: number; h: number }[];
  } | null>(null);
  const [filmOffset, setFilmOffset] = React.useState({ left: 0, top: 0, width: 0, height: 0 });
  const liveTRef = React.useRef<MgTransform | null>(null);
  /** For an inspector preview in `liveT`: film.html's box of the clip when it began, as JSON. */
  const liveBoxRef = React.useRef<string | null>(null);
  const [liveT, setLiveT] = React.useState<MgTransform | null>(null);
  const [liveGuides, setLiveGuides] = React.useState<readonly MgGuide[]>(NO_GUIDES);
  /**
   * Something is being dragged: the hover outline and linked outlines are put away. Set once the drag passes its
   * threshold, not at the press (a click must not flash anything).
   */
  const [dragging, setDragging] = React.useState(false);
  /** Several layers selected together (marquee, Shift-click): `picked` is their union box. */
  const [multi, setMultiState] = React.useState<readonly MultiItem[] | null>(null);
  const multiRef = React.useRef<readonly MultiItem[] | null>(null);
  const setMulti = React.useCallback((next: readonly MultiItem[] | null) => {
    multiRef.current = next;
    setMultiState(next);
  }, []);
  /** Each press's number: an answer that comes after a later press is not acted on. */
  const pressSeq = React.useRef(0);
  /** The box being drawn with ⌘ held (screen px from the film's top left), and its own copy for the release. */
  const [regionDraft, setRegionDraft] = React.useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const regionDraftRef = React.useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  /** ⌘ held with the pointer over the picture: where the pointer is, for the hint (the cursor is a crosshair then). */
  const [modAt, setModAt] = React.useState<{ x: number; y: number } | null>(null);
  const pointerAt = React.useRef<{ x: number; y: number } | null>(null);
  /** A box was drawn since Mark was put on: how to is not said again. */
  const [marked, setMarked] = React.useState(false);
  React.useEffect(() => {
    if (!marking) return undefined;
    setHover(null);
    return () => { regionDraftRef.current = null; setRegionDraft(null); setModAt(null); setMarked(false); };
  }, [marking]);
  /* ⌘ pressed or let go with the pointer resting on the picture sends no pointer move */
  React.useEffect(() => {
    if (!onRegion) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (previewRef.current?.frame?.()?.closest('[inert]')) return;
      if (e.key === REGION_KEY) setModAt(e.type === 'keydown' ? pointerAt.current : null);
      /* held to move what is in hand, not to draw a region */
      else if (e.type === 'keydown' && nudgeKey(e)) setModAt(null);
    };
    const off = () => setModAt(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', off);
    };
  }, [onRegion]);
  /** A region shown for a moment (stage px), then faded out. */
  const [flash, setFlash] = React.useState<{ box: StageBox; fading: boolean } | null>(null);
  const flashTimers = React.useRef<number[]>([]);
  const showFlash = React.useCallback((box: StageBox) => {
    for (const id of flashTimers.current) window.clearTimeout(id);
    setFlash({ box, fading: false });
    flashTimers.current = [
      window.setTimeout(() => setFlash((f) => (f ? { ...f, fading: true } : f)), 500),
      window.setTimeout(() => setFlash(null), 850),
    ];
  }, []);
  React.useEffect(() => () => { for (const id of flashTimers.current) window.clearTimeout(id); }, []);
  React.useEffect(() => {
    if (flashBox) showFlash(flashBox.box);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flashBox?.seq, showFlash]);

  /* bring forward / send back, worked out in the page when asked (stage.js arrange) */
  const arrangeOf = (handle: number): StageArrange => (to) => ask<StageArrangeResult>('arrange', { handle, to });
  const ask = React.useCallback(<T,>(op: string, args: object = {}): Promise<T | null> => (
    previewRef.current?.stage?.<T>(op, args) ?? Promise.resolve(null)
  ), [previewRef]);

  const filmRect = (): DOMRect | null => previewRef.current?.frame?.()?.getBoundingClientRect() ?? host.current?.getBoundingClientRect() ?? null;
  const viewScaleNow = (): number => {
    const width = filmRect()?.width ?? stage.w;
    return width > 0 ? width / stage.w : 1;
  };
  /** Pointer → the film's top left in overlay px (the overlay may cover the letterbox; the origin is the film's). */
  const local = (e: { clientX: number; clientY: number }) => {
    const r = filmRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };

  const docRef = React.useRef(doc);
  docRef.current = doc;
  /** A clip on a locked track: nothing of it is moved, scaled, turned, nudged, cropped or typed into here. */
  const lockedClip = (loc: string | null | undefined): boolean => trackLockedAt(docRef.current, loc);
  const spansRef = React.useRef(spans);
  spansRef.current = spans;
  const poseOfRef = React.useRef(poseOf);
  poseOfRef.current = poseOf;
  /**
   * A clip's numbers as written to film.html's box (`clip`: its id or loc): the frame is drawn where its keyframes have
   * it, its box is under them.
   */
  const boxOut = (clip: string, t: MgTransform, own: MgBox) => {
    const at = parseFilmDocLoc(clip);
    const id = at ? docRef.current.tracks[at.track]?.clips[at.clip]?.id : clip;
    return compactBox(unposed(t, own, id ? poseOfRef.current?.(id) ?? null : null), own);
  };
  /**
   * The inspector's look preview (a clip's CSS not kept yet) and film.html's style it was shown over: the frame follows
   * a crop being dragged there, and stops once film.html's style is another (kept, undone).
   */
  const [lookLive, setLookLive] = React.useState<{ clipLoc: string; css: string; written: string } | null>(null);
  const lookLiveRef = React.useRef(lookLive);
  lookLiveRef.current = lookLive;
  /* film.html's style changed under it (kept, undone): over for good, so another load of the film does not show it */
  React.useEffect(() => {
    if (lookLiveRef.current && !liveLookStands(doc, lookLiveRef.current)) setLookLive(null);
  }, [doc]);
  const infoOf = (loc: string) => {
    const live = lookLiveRef.current;
    return clipInfo(docRef.current, spansRef.current, stage, loc, live?.clipLoc === loc ? live : null, poseOfRef.current);
  };
  /**
   * The clip in hand where its keyframes have it now. Its frame is measured again a moment after the playhead moved
   * (syncPick), and what is changed on it is written under the pose of now (boxOut): begun from the frame of a moment
   * ago, a clip only moved would be given the size it had there. `live`: as it is being shown, if it is.
   */
  const heldNow = (live = true): { t: MgTransform; box: MgBox } | null => {
    const el = pickedRef.current?.element;
    if (!el?.isMgOuter || !el.clipLoc || !el.clipId || !el.mgBox || !el.transform) return null;
    if (live && liveTRef.current) return { t: liveTRef.current, box: el.mgBox };
    const ahead = heldAhead.current;
    if (ahead?.clipLoc === el.clipLoc && ahead.doc === docRef.current) {
      return { t: posed(unposed(el.transform, el.mgBox, ahead.pose), el.mgBox, poseOfRef.current?.(el.clipId) ?? null), box: el.mgBox };
    }
    const info = infoOf(el.clipLoc);
    return info?.box ? { t: info.t, box: info.box } : { t: el.transform, box: el.mgBox };
  };
  const heldNowRef = React.useRef(heldNow);
  heldNowRef.current = heldNow;
  /**
   * The clips a marquee `area` goes around (stage px), by the part of each on the canvas (a part past its edge cannot
   * be boxed): a clip is taken when the box goes around it.
   */
  const clipsInside = (list: readonly StageClipBox[], area: Rect): { id: string; loc: string }[] => {
    const onCanvas = (r: Rect): Rect => {
      const x = Math.max(0, r.x), y = Math.max(0, r.y);
      return { x, y, w: Math.min(stage.w, r.x + r.w) - x, h: Math.min(stage.h, r.y + r.h) - y };
    };
    return list.flatMap((c) => {
      const shown = onCanvas(shownBoxOf(c));
      const loc = c.visible && shown.w > 0 && shown.h > 0 && rectInside(shown, area) ? clipLocOf(docRef.current, c.id) : undefined;
      return loc ? [{ id: c.id, loc }] : [];
    });
  };
  const clipsInsideRef = React.useRef(clipsInside);
  clipsInsideRef.current = clipsInside;
  /** A whole clip's outline for the hover: the part of it that shows, turned with it. */
  const clipOutline = (id: string): StageOutline | null => {
    const loc = clipLocOf(docRef.current, id);
    const info = loc ? infoOf(loc) : null;
    if (!info?.box) return null;
    const frame = visibleFrame(info.t, info.box, info.crop);
    const r = frameAabb(frame);
    return { handle: -1, clip: id, rect: clientOf(r), ...(frame.r ? { frame } : {}) };
  };
  const clipOutlineRef = React.useRef(clipOutline);
  clipOutlineRef.current = clipOutline;
  /** Another clip as a snap or measuring target: the part its crop leaves (the film's stage tells whole boxes). */
  const shownBoxOf = (c: { id: string; x: number; y: number; w: number; h: number }): Rect => {
    const loc = clipLocOf(docRef.current, c.id);
    const info = loc ? infoOf(loc) : null;
    return info?.box && info.crop.some((n) => n > 0) ? frameAabb(visibleFrame(info.t, info.box, info.crop)) : { x: c.x, y: c.y, w: c.w, h: c.h };
  };

  const elementOf = React.useCallback((layer: StageLayer): StageElement => ({
    kind: layer.kind,
    loc: layer.loc,
    label: layer.label,
    clipId: layer.clip,
    ...(clipLocOf(docRef.current, layer.clip) ? { clipLoc: clipLocOf(docRef.current, layer.clip) } : {}),
    clipKind: 'mg',
    ...(layer.text ? { text: { loc: layer.loc, value: layer.text.value, shape: layer.text.shape } } : {}),
    ...(layer.picture ? { picture: layer.picture } : {}),
    tag: layer.tag,
    ...(layer.similar ? { similar: layer.similar } : {}),
    style: layer.style,
    declaredStyle: [],
    parents: layer.parents,
    override: layer.override,
    ...(layer.instance != null ? { instance: layer.instance, instances: layer.instances } : {}),
  }), []);
  /** Whether clip `id` is a line of the library's words (its text component). */
  const isTextClipId = (id: string) => {
    const at = parseFilmDocLoc(clipLocOf(docRef.current, id) ?? '');
    return Boolean(at && isTextClip(docRef.current.tracks[at.track]?.clips[at.clip]?.src ?? ''));
  };
  /** Whether clip `id` is a thing of the library (lib/library isLibraryClip): a sticker, an effect, a title, words. */
  const isWholeClipId = (id: string) => {
    const at = parseFilmDocLoc(clipLocOf(docRef.current, id) ?? '');
    return Boolean(at && isLibraryClip(docRef.current.tracks[at.track]?.clips[at.clip]?.src ?? ''));
  };
  /* gone into a thing of the library (a double-click took a layer of it): until a click lands outside it, its layers
     are hovered and clicked one by one, as the children of a frame one has gone into */
  /* the thing gone into when a press began: the press lets go of what is in hand at once, and its release, a click on
     another layer of the same thing, stays in it */
  const pressedInside = React.useRef<string | null>(null);
  const insideOf = (id: string) => (pickedRef.current?.layer?.clip ?? pressedInside.current) === id;
  /** A layer as the picture holds it. */
  const layerHit = React.useCallback((layer: StageLayer): Hit => ({ rect: layer.rect, label: layer.label, element: elementOf(layer), layer }), [elementOf]);
  /* a thing of the library (a sticker, an effect, a title, a line of words: lib/library isLibraryClip) is one thing on
     the picture: pointed at, hovered or pressed, it is its whole clip (one frame, never a part of its page moved out of
     its box and cut by it); a double-click on its words goes in to type (layerHit) */
  const hitOf = React.useCallback((layer: StageLayer): Hit => {
    const loc = isWholeClipId(layer.clip) && !insideOf(layer.clip) ? clipLocOf(docRef.current, layer.clip) : undefined;
    const info = loc ? infoOf(loc) : null;
    return info ? describeClip(info, stage) : layerHit(layer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layerHit, stage]);

  /* ── in-place text editing state (the film runs the text box; it says when it ends) ── */
  const [editingText, setEditingTextState] = React.useState<string | null>(null);
  const textEdit = React.useRef<{ element: StageElement; layer: StageLayer } | null>(null);
  /* a line of words (the library's text component) being typed in: its one frame, its `box` following the words as they
     come (stage.js fitTyped; `shownT`: the transform its frame is drawn at) */
  const [textTyping, setTextTyping] = React.useState<{ base: TextFitBase; box: FittedBox; shownT: MgTransform } | null>(null);
  const textTypingRef = React.useRef(textTyping);
  const setTyping = (next: typeof textTyping) => { textTypingRef.current = next; setTextTyping(next); };
  /** The last presses on the picture, in stage px: a double-click is aimed by its first click (see onStageDoubleClick). */
  const pressesRef = React.useRef<Press[]>([]);
  /* while a line is typed in place the picture takes the pointer (move the caret, select words, click away to blur) */
  const setEditingText = React.useCallback((loc: string | null) => {
    const frame = previewRef.current?.frame?.();
    if (frame) frame.style.pointerEvents = loc == null ? '' : 'auto';
    setEditingTextState(loc);
  }, [previewRef]);

  const rowClipLocs = React.useRef<readonly string[] | undefined>(undefined);
  const dropPick = React.useCallback(() => {
    rowClipLocs.current = undefined;
    setMulti(null);
    setPickLost(false);
    gestureRef.current = null;
    liveTRef.current = null;
    liveBoxRef.current = null;
    setLiveT(null);
    setLiveGuides(NO_GUIDES);
    setDragging(false);
    setPicked(null);
  }, [setMulti, setPicked]);

  /** The clip in hand has numbers film.html has not yet (a drag just written): what film.html was then, and their pose. */
  const heldAhead = React.useRef<{ clipLoc: string; doc: FilmDoc; pose: ClipPose | null } | null>(null);
  const holdAhead = (clipLoc: string, clipId: string) => {
    heldAhead.current = { clipLoc, doc: docRef.current, pose: poseOfRef.current?.(clipId) ?? null };
  };
  const commitHit = React.useCallback((hit: Hit | null, clips?: readonly string[]) => {
    heldAhead.current = null;
    pressedInside.current = null;
    rowClipLocs.current = hit ? clips : undefined;
    setMulti(null);
    setPickLost(false);
    setPicked(hit);
    onSelectElement?.(hit?.element ?? null, clips);
  }, [onSelectElement, setMulti, setPicked]);

  /** Select these layers: one is one; several are their union box and each of them (see multi). */
  const selectMany = React.useCallback((layers: readonly StageLayer[], clips?: readonly string[]) => {
    if (!layers.length) { commitHit(null, clips); return; }
    if (layers.length === 1) { commitHit(hitOf(layers[0]!), clips); return; }
    commitHit({ rect: unionRect(layers.map((l) => l.rect)) }, clips);
    setMulti(layers.map((layer) => ({ layer, element: elementOf(layer) })));
  }, [commitHit, elementOf, hitOf, setMulti]);
  /** The layers in hand now (one counts too): Shift-click adds to / takes from them. */
  const selectedLayers = (): StageLayer[] => {
    if (multiRef.current) return drawnItems(multiRef.current).map((i) => i.layer);
    const held = pickedRef.current;
    return held?.layer && held.element && held.element.kind !== 'clip' ? [held.layer] : [];
  };

  /* ── several layers moved together ── */
  type MultiDragItem = MultiItem & { base: LayerGeometry; scale: number; now: LayerGeometry };
  const multiDrag = React.useRef<{ x: number; y: number; moved: boolean; rect0: ClientBox; items: MultiDragItem[] } | null>(null);
  /* several layers scaled or turned by their box's handles: each one's center at the press (stage px) */
  const layersPull = React.useRef<(GroupPull & { x: number; y: number; moved: boolean; box0: ClientBox; items: MultiDragItem[]; centers: { x: number; y: number }[] }) | null>(null);
  /** The box around several layers while they are turned: the box they had, turned as far. */
  const [layersTurn, setLayersTurn] = React.useState<{ box: ClientBox; turn: number } | null>(null);
  /* several whole clips selected (on the timeline, or by a marquee): a press on one of them drags them all */
  const clipsDrag = React.useRef<(GroupDrag & {
    x: number; y: number; moved: boolean; items: ClipsDragItem[];
    /* scaling: the corner or edge pulled ('n', 'se'…) and where it was (stage px); turning: the pointer's first angle */
    handle: string | null; from: { x: number; y: number }; a0: number; box0: ClientBox;
  }) | null>(null);
  /** The frame around several clips while they are turned: the frame they had, turned as far. */
  const [groupTurn, setGroupTurn] = React.useState<{ box: ClientBox; turn: number } | null>(null);
  /** Where the clips being dragged are drawn now (their outlines follow the hand; film.html is written at the release). */
  const [clipsMoved, setClipsMoved] = React.useState<readonly LinkedMark[] | null>(null);
  const multiItemsNow = (): MultiDragItem[] => {
    const vs = viewScaleNow();
    return drawnItems(multiRef.current ?? []).map((it) => ({ ...it, base: it.layer.geo.g, now: it.layer.geo.g, scale: it.layer.geo.k * vs }));
  };
  const multiPaint = React.useMemo(() => new Latest<MultiDragItem[]>(async (items) => {
    const placed = await ask<({ rect: ClientBox; frame: StageFrame } | null)[]>('paintMany', {
      items: items.map((it) => ({ handle: it.layer.handle, g: it.now })),
    });
    if (!placed) return;
    const many = multiRef.current;
    if (!many) return;
    const next = many.map((it) => {
      const i = items.findIndex((x) => x.layer.handle === it.layer.handle);
      const p = i >= 0 ? placed[i] : null;
      return p ? { ...it, layer: { ...it.layer, rect: p.rect, frame: p.frame, geo: { ...it.layer.geo, g: items[i]!.now } } } : it;
    });
    setMulti(next);
    if (!multiDrag.current && !layersPull.current?.moved) setPicked((cur) => (cur ? { ...cur, rect: unionRect(next.map((i) => i.layer.rect)) } : cur));
  }), [ask, setMulti, setPicked]);
  /** Each layer moved by a screen offset (turned back by each one's parents' turn, at each one's scale), shown. */
  const shiftLayers = (items: MultiDragItem[], dxOf: (i: number) => number, dyOf: (i: number) => number) => {
    items.forEach((it, i) => { it.now = { ...it.base, t: movedOffset(it.base, dxOf(i), dyOf(i), it.layer.geo.parentR, it.scale) }; });
    multiPaint.push(items.map((it) => ({ ...it })));
  };
  /** Several layers' bounds moved or scaled as the inspector's typed numbers say (FilmStageControl.placeLayers). */
  const placeLayers = async (to: { x?: number; y?: number; w?: number; h?: number }) => {
    const items = multiItemsNow();
    const held = pickedRef.current;
    if (items.length < 2 || !held || !onTransformLayers) return;
    const b = held.rect;
    if (to.x != null || to.y != null) {
      const vs = viewScaleNow();
      const dx = ((to.x ?? b.left) - b.left) * vs, dy = ((to.y ?? b.top) - b.top) * vs;
      shiftLayers(items, () => dx, () => dy);
      onTransformLayers(items.map((it) => ({ element: it.element, g: it.now })));
      return;
    }
    const k = to.w != null ? to.w / b.width : to.h != null ? to.h / b.height : 1;
    if (!(k > 0) || !Number.isFinite(k) || k === 1) return;
    /* each one scaled by k about its own center, that center then moved as the bounds scale about their top left */
    const scaled = await Promise.all(items.map(async (it) => {
      const r = it.layer.rect;
      const center = { x: b.left + (r.left + r.width / 2 - b.left) * k, y: b.top + (r.top + r.height / 2 - b.top) * k };
      const g: LayerGeometry = { ...it.base, s: [it.base.s[0] * k, it.base.s[1] * k] };
      const out = await ask<{ g: LayerGeometry }>('paint', { handle: it.layer.handle, g, center });
      return { element: it.element, g: out?.g ?? g };
    }));
    onTransformLayers(scaled);
  };
  const placeLayersRef = React.useRef<(to: { x?: number; y?: number; w?: number; h?: number }) => void>(() => {});
  placeLayersRef.current = (to) => { void placeLayers(to); };
  /** Line several layers up with an edge / middle of their union box. */
  const alignMany = (edge: AlignEdge) => {
    const items = multiItemsNow();
    if (items.length < 2 || !onTransformLayers) return;
    const vs = viewScaleNow();
    const rects = items.map((it) => scaleBox(it.layer.rect, vs));
    const u = unionRect(rects);
    const shifts = rects.map((r) => alignShift(edge, r, u));
    shiftLayers(items, (i) => shifts[i]!.dx, (i) => shifts[i]!.dy);
    onTransformLayers(items.map((it) => ({ element: it.element, g: it.now })));
  };
  /** Space three or more layers evenly (as the inspector does several clips): one save. */
  const distributeMany = (axis: 'x' | 'y') => {
    const items = multiItemsNow();
    if (items.length < 3 || !onTransformLayers) return;
    const vs = viewScaleNow();
    const shifts = distributeShifts(items.map((it) => scaleBox(it.layer.rect, vs)), axis);
    shiftLayers(items, (i) => shifts[i]!.dx, (i) => shifts[i]!.dy);
    onTransformLayers(items.map((it) => ({ element: it.element, g: it.now })));
  };

  /* ── measuring the selection again ── */
  const syncPick = React.useCallback(async () => {
    const many = multiRef.current;
    if (many) {
      const fresh = await ask<(StageLayer | null)[]>('layers', {
        refs: many.map((it) => ({ handle: it.layer.handle, clip: it.layer.clip, at: it.layer.at, n: it.layer.n })),
      });
      if (!fresh || multiRef.current !== many || multiDrag.current || layersPull.current) return;
      const now = performance.now();
      const next: MultiItem[] = many.flatMap((it, i) => {
        const layer = fresh[i];
        /* not found: gone (an undo took it out of its page), or its page is still opening again. Not drawn from now
           on, and let go once it stays lost; the others stay selected */
        if (!layer) {
          const lost = it.lost ?? now;
          return now - lost > LOST_PICK_GRACE_MS ? [] : [{ ...it, lost }];
        }
        const element = elementOf(layer);
        return [{ layer, element: JSON.stringify(element) === JSON.stringify(it.element) ? it.element : element }];
      });
      const drawn = drawnItems(next);
      if (drawn.length < next.length) {
        window.setTimeout(() => { if (multiRef.current?.some((it) => it.lost != null)) syncQueue.push(0); }, LOST_PICK_GRACE_MS);
      } else if (drawn.length < 2) {
        /* one left is selected alone; none, nothing is */
        commitHit(drawn[0] ? hitOf(drawn[0].layer) : null, rowClipLocs.current);
        return;
      }
      setMulti(next);
      if (!drawn.length) return;
      const rect = unionRect(drawn.map((i) => i.layer.rect));
      setPicked((cur) => (cur && !sameClientRect(cur.rect, rect) ? { ...cur, rect } : cur));
      return;
    }
    const held = pickedRef.current;
    const layer = held?.layer;
    if (held?.element && held.element.kind !== 'clip' && layer) {
      const el = held.element;
      /* a box asked for again as one, as Layers picked it: a layout box that paints nothing is no layer otherwise */
      const fresh = await ask<StageLayer>('layer', { handle: layer.handle, clip: layer.clip, at: layer.at, n: layer.n, any: el.kind === 'box' });
      if (pickedRef.current?.layer?.handle !== layer.handle || layerDrag.current || nudge.current) return;
      /* found again only if it is the same kind of thing: an insert above shifts what a selector finds, and the next
         edit would land on another layer */
      const same = fresh && fresh.kind === el.kind && fresh.tag === el.tag;
      if (!fresh || !same) {
        if (fresh && !same) {
          lostSince.current = null;
          commitHit(null, rowClipLocs.current);
          return;
        }
        /* the page may still be redrawing: let go only when it stays lost, its frame not drawn meanwhile */
        const now = performance.now();
        if (lostSince.current == null) lostSince.current = now;
        if (now - lostSince.current > LOST_PICK_GRACE_MS) {
          lostSince.current = null;
          commitHit(null, rowClipLocs.current);
        } else {
          setPickLost(true);
          window.setTimeout(() => { if (pickedRef.current?.layer?.handle === layer.handle) syncQueue.push(0); }, LOST_PICK_GRACE_MS);
        }
        return;
      }
      lostSince.current = null;
      setPickLost(false);
      const next = elementOf(fresh);
      /* a change just written: the film shows it, film.html has it a moment later; until then the numbers in hand stand */
      if (el.loc && committing.current.has(el.loc)) next.override = el.override ?? null;
      const changed = next.loc !== el.loc || next.clipLoc !== el.clipLoc || next.clipId !== el.clipId
        || next.text?.value !== el.text?.value || next.text?.loc !== el.text?.loc
        || JSON.stringify(next.style) !== JSON.stringify(el.style)
        || JSON.stringify(next.override) !== JSON.stringify(el.override);
      setPicked({ ...held, rect: fresh.rect, layer: fresh, element: changed ? next : el });
      if (changed) onSelectElement?.(next, rowClipLocs.current);
      return;
    }
    if (held?.element?.isMgOuter && held.element.clipLoc && !gestureRef.current && !clipNudge.current) {
      const info = infoOf(held.element.clipLoc);
      if (!info?.box) return;
      heldAhead.current = null;
      const rect = clientOf(frameAabb(visibleFrame(info.t, info.box, info.crop)));
      /* the inspector's preview has been written: the clip is drawn by film.html again. Told by film.html's box
         having changed since the preview began, not only by the numbers matching: a typed width moves the place by
         float noise (y 60.00000000000003) and the written box is rounded, so they may never match, and the frame and
         the inspector would keep the preview's place through every later write (a Reset among them) */
      if (liveTRef.current && (sameMgTransform(liveTRef.current, info.t)
        || (liveBoxRef.current != null && liveBoxRef.current !== writtenBoxOf(docRef.current, held.element.clipLoc)))) {
        liveTRef.current = null;
        liveBoxRef.current = null;
        setLiveT(null);
      }
      if (sameClientRect(held.rect, rect) && sameMgTransform(held.element.transform, info.t)) return;
      setPicked({ ...held, rect, element: { ...held.element, transform: info.t, mgBox: info.box } });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask, commitHit, dropPick, elementOf, hitOf, onSelectElement, setMulti, setPicked, stage]);
  const syncPickRef = React.useRef(syncPick);
  syncPickRef.current = syncPick;
  const syncQueue = React.useMemo(() => new Latest<number>(() => syncPickRef.current()), []);

  /** Re-measure once a frame at most (and once more the frame after: a page just drawn may still be laying out). */
  const geomRaf = React.useRef(0);
  const syncGeomSoon = React.useCallback(() => {
    if (gestureRef.current || layerDrag.current) return;
    if (geomRaf.current) return;
    geomRaf.current = requestAnimationFrame(() => {
      geomRaf.current = 0;
      if (gestureRef.current || layerDrag.current) return;
      if (pickedRef.current) syncQueue.push(0);
      requestAnimationFrame(() => { if (!gestureRef.current && pickedRef.current) syncQueue.push(0); });
    });
  }, [syncQueue]);
  React.useEffect(() => () => { if (geomRaf.current) cancelAnimationFrame(geomRaf.current); geomRaf.current = 0; }, []);

  /* the playhead moved a bucket on: what is selected stays selected, only where it is changed. A layer whose clip is
     not on screen any more lets go: its box would stand over a picture it is not in */
  const stale = staleBucket(timeMs);
  /** Whether the clip `id` is on screen at the playhead (unknown yet: taken as on). */
  const shownNow = (id: string) => {
    const span = spans.find((s) => s.id === id);
    return !span || spanShows(span, timeMs);
  };
  React.useEffect(() => {
    const held = pickedRef.current;
    if (!held) return;
    /* several layers: one whose clip went lets them all go, as one does */
    const clips = multiRef.current ? multiRef.current.map((i) => i.layer.clip) : [held.element?.kind !== 'clip' ? held.layer?.clip : undefined];
    const gone = clips.some((clip) => {
      const span = clip ? spans.find((s) => s.id === clip) : undefined;
      return span && !spanShows(span, timeMs);
    });
    if (gone) {
      dropPick();
      onSelectElement?.(null);
      return;
    }
    syncGeomSoon();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stale, poseKey, syncGeomSoon]);
  /* film.html changed (an edit, an undo, the agent): the picture follows it a moment later. A layer whose clip is not
     in the film any more (pasted layers undone) lets go */
  React.useEffect(() => {
    const held = pickedRef.current;
    const ids = new Set(doc.tracks.flatMap((t) => t.clips.map((c) => c.id)));
    const clips = multiRef.current ? multiRef.current.map((i) => i.layer.clip) : [held?.element?.kind !== 'clip' ? held?.layer?.clip : undefined];
    if (held && clips.some((clip) => clip && !ids.has(clip))) {
      dropPick();
      onSelectElement?.(null);
      return undefined;
    }
    syncGeomSoon();
    const later = window.setTimeout(() => { syncGeomSoon(); rehoverRef.current(); }, 150);
    return () => window.clearTimeout(later);
  }, [doc, spans, syncGeomSoon]);

  /* ── the layer in hand: moved, scaled, turned by its own handles ── */
  const layerRaf = React.useRef(0);
  const layerMoveAt = React.useRef<{ p: { x: number; y: number }; mods: { shift: boolean; alt: boolean } } | null>(null);
  type LayerDrag = {
    kind: 'move' | 'scale' | 'stretch' | 'rotate';
    /** Which handle: its place in the frame (see HANDLE_AT); not used to move or turn. */
    hx: -1 | 0 | 1;
    hy: -1 | 0 | 1;
    /** Where the press was (overlay px). */
    x: number;
    y: number;
    base: LayerGeometry;
    /** The frame at the press (overlay px): scaling and turning go about it. */
    frame0: FrameGeometry;
    /** The box at the press (overlay px): a move snaps by it. */
    aabb0: ClientBox;
    /** Overlay px per override px. */
    scale: number;
    layer: StageLayer;
    element: StageElement;
    moved: boolean;
    now: LayerGeometry;
    /** What a move or a scale can snap to (overlay px), measured at the press. */
    targets: readonly { x: number; y: number; w: number; h: number }[];
  };
  const layerDrag = React.useRef<LayerDrag | null>(null);
  const [hint, setHint] = React.useState<{ x: number; y: number; text: string } | null>(null);

  /** The film's answer to a paint: the layer in hand is where it is drawn now. */
  const placeHeld = React.useCallback((handle: number, g: LayerGeometry, placed: { rect: ClientBox; frame: StageFrame }) => {
    setPicked((cur) => (cur?.layer?.handle === handle
      ? { ...cur, rect: placed.rect, layer: { ...cur.layer, rect: placed.rect, frame: placed.frame, geo: { ...cur.layer.geo, g } } }
      : cur));
  }, [setPicked]);
  const layerPaint = React.useMemo(() => new Latest<{ d: { now: LayerGeometry }; handle: number; g: LayerGeometry; center?: { x: number; y: number } }>(async ({ d, handle, g, center }) => {
    const r = await ask<{ g: LayerGeometry; rect: ClientBox; frame: StageFrame }>('paint', { handle, g, ...(center ? { center } : {}) });
    if (!r) return;
    d.now = r.g;
    placeHeld(handle, r.g, r);
  }), [ask, placeHeld]);

  /** A layer that can be taken in hand and moved: a layer (not a whole clip), not locked. */
  const layerMovable = (layer: StageLayer | undefined, element: StageElement | undefined): layer is StageLayer => (
    Boolean(layer && element && element.kind !== 'clip' && onTransformLayer && !layer.locked && !lockedClip(element.clipLoc))
  );

  /** One step of a layer gesture: the new geometry by kind, shown, and the value tag. */
  const stepLayerGesture = (p: { x: number; y: number }, mods: { shift: boolean; alt: boolean }) => {
    const d = layerDrag.current;
    if (!d) return;
    let dx = p.x - d.x;
    let dy = p.y - d.y;
    if (!d.moved) {
      if (d.kind === 'move' && Math.hypot(dx, dy) < 4) return;
      d.moved = true;
      setDragging(true);
      setHover(null);
    }
    const vs = viewScaleNow();
    let next = d.base;
    let text = '';
    let guides: MgGuide[] = [];
    let center: { x: number; y: number } | undefined;
    if (d.kind === 'move') {
      /* Shift keeps one axis */
      if (mods.shift) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      /* snaps to the stage's edges and middles and to other layers'; Alt turns it off for a moment */
      if (!mods.alt) {
        const hit = snapMove({ x: d.aabb0.left + dx, y: d.aabb0.top + dy, w: d.aabb0.width, h: d.aabb0.height }, d.targets, SNAP_PX);
        dx += hit.dx;
        dy += hit.dy;
        guides = hit.guides.map((g) => ({ ...g, at: g.at / vs }));
      }
      next = { ...d.base, t: movedOffset(d.base, dx, dy, d.layer.geo.parentR, d.scale) };
      d.now = next;
      /* the inspector's X / Y: the unturned frame's top left, not the turned box's */
      text = `X ${Math.round((d.frame0.cx + dx - d.frame0.w / 2) / vs)}   Y ${Math.round((d.frame0.cy + dy - d.frame0.h / 2) / vs)}`;
    } else if (d.kind === 'scale' || d.kind === 'stretch') {
      /* the edges it moves snap as a move does (Alt scales about the center, unsnapped) */
      const r = scaledLayer(d.frame0, d.base, { hx: d.hx, hy: d.hy }, { x: p.x - d.x, y: p.y - d.y }, { ...mods, proportional: d.kind === 'scale' },
        mods.alt ? undefined : { targets: d.targets, tolerance: SNAP_PX });
      next = r.g;
      guides = r.guides.map((g) => ({ ...g, at: g.at / vs }));
      center = { x: r.center.x / vs, y: r.center.y / vs };
      text = `${Math.round(r.size.w / vs)} × ${Math.round(r.size.h / vs)}`;
    } else {
      next = turnedLayer(d.frame0, d.base, { x: d.x, y: d.y }, p, mods.shift);
      /* about its own center, held where it was at the press */
      center = { x: d.frame0.cx / vs, y: d.frame0.cy / vs };
      text = `${Math.round(next.r)}°`;
    }
    layerPaint.push({ d, handle: d.layer.handle, g: next, ...(center ? { center } : {}) });
    setLiveGuides((cur) => (sameGuides(cur, guides) ? cur : guides));
    setHint({ x: p.x, y: p.y, text });
  };

  /* ── what the geometry callbacks hand out ── */
  const commitLayer = (element: StageElement, layer: StageLayer, base: LayerGeometry, next: LayerGeometry) => {
    if (!onTransformLayer || sameLayerGeometry(base, next)) return;
    const override: NodeOverride = { ...(element.override ?? {}), t: next.t, s: compactScale(next.s[0], next.s[1]), r: next.r };
    /* the numbers in hand are the new ones at once: the inspector and the next drag start from them */
    setPicked((cur) => (cur?.element?.loc === element.loc && cur.element ? { ...cur, element: { ...cur.element, override } } : cur));
    const loc = element.loc;
    if (loc) committing.current.add(loc);
    void onTransformLayer(element, next).then((failed) => {
      if (loc) window.setTimeout(() => { committing.current.delete(loc); syncGeomSoon(); }, failed ? 0 : 400);
      if (!failed) return;
      void ask('release', { clip: layer.clip });
      setPicked((cur) => (cur?.element?.loc === element.loc && cur.element ? { ...cur, element: { ...cur.element, override: element.override ?? null } } : cur));
      syncGeomSoon();
    });
  };

  /**
   * ⌘ and the arrow keys (nudgeKey) nudge the layer in hand 1 stage px (Shift 10), shown at once and written 350ms after the last key: held
   * down they come thirty a second, and a write per key would leave the picture behind the hand. Not while typing.
   */
  const nudge = React.useRef<{ element: StageElement; layer: StageLayer; base: LayerGeometry; now: LayerGeometry; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const flushNudge = () => {
    const n = nudge.current;
    nudge.current = null;
    if (!n) return;
    if (n.timer) clearTimeout(n.timer);
    commitLayer(n.element, n.layer, n.base, n.now);
  };
  const nudgeLayer = (e: KeyboardEvent) => {
    const held = pickedRef.current;
    const layer = held?.layer;
    if (!layerMovable(layer, held?.element)) return;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    if (nudge.current && nudge.current.layer.handle !== layer.handle) flushNudge();
    const unit = 1 / (layer.geo.k || 1);
    const cur = nudge.current ?? { element: held!.element!, layer, base: layer.geo.g, now: layer.geo.g, timer: null };
    cur.now = { ...cur.now, t: [Math.round((cur.now.t[0] + dx * unit) * 10) / 10, Math.round((cur.now.t[1] + dy * unit) * 10) / 10] };
    layerPaint.push({ d: { now: cur.now }, handle: layer.handle, g: cur.now });
    if (cur.timer) clearTimeout(cur.timer);
    cur.timer = setTimeout(flushNudge, NUDGE_WRITE_MS);
    nudge.current = cur;
  };
  /* what was nudged and not written yet is written before the selection changes (only on that: every key renders) */
  const heldLoc = picked?.element?.loc ?? null;
  React.useEffect(() => () => { if (nudge.current) flushNudge(); }, [heldLoc]);

  /* ── typing a line in place ── */
  /**
   * Double-click a line (or select it and press Enter): the line itself becomes typeable in the picture, all of it
   * selected (an SVG text, or a line with inline parts, gets a box of its own type over it). Esc cancels; a click
   * elsewhere (blur) or Enter commits (⌘Enter where Enter breaks a line).
   */
  const finishTextEdit = (commit: boolean) => {
    if (!textEdit.current) return;
    void ask('textFinish', { commit });
  };
  const finishTextEditRef = React.useRef(finishTextEdit);
  finishTextEditRef.current = finishTextEdit;
  /* the words as they are typed in the picture: the inspector shows them (its box and the layer's name) as they come */
  const onTyping = (e: Extract<StageEvent, { event: 'typing' }>) => {
    const edit = textEdit.current;
    const element = edit?.element;
    if (!edit || edit.layer.handle !== e.handle || !element?.text) return;
    /* a line of words: its whole clip stays in hand while it is typed in (the Text inspector stays); its box follows */
    if (isTextClipId(edit.layer.clip)) { textTypedRef.current(e); return; }
    /* a layer named by its words is named by the new ones */
    const label = element.label === element.text.value && e.value ? e.value : element.label;
    const next = { ...element, label, text: { ...element.text, value: e.value } };
    setPicked((cur) => (cur?.element?.loc === element.loc ? { ...cur, element: next } : cur));
    onSelectElement?.(next);
  };
  /* a line of words typed in: the picture fitted its box as the words were typed (stage.js fitTyped), its frame
     follows; an older picture without that: fitted from here */
  const textTypedRef = React.useRef((e: Extract<StageEvent, { event: 'typing' }>) => { void e; });
  textTypedRef.current = (e) => {
    const typing = textTypingRef.current;
    if (!typing) return;
    if (e.size) setTyping({ base: typing.base, box: e.size, shownT: textAt(typing.base, e.size).shownT });
  };
  /** The whole clip of a line of words in hand again (its one frame), drawn at `shownT` until film.html has it. */
  const pickWholeText = (clipLoc: string, shownT?: MgTransform) => {
    const info = infoOf(clipLoc);
    if (!info) return;
    const hit = describeClip(info, stage);
    commitHit(shownT && hit.element ? { ...hit, element: { ...hit.element, transform: shownT } } : hit);
    if (shownT) holdAhead(clipLoc, info.id);
  };
  /**
   * Typing in a line of words ended: the words, its size, its box and its words' size written as one edit (one undo),
   * the whole clip in hand again; given up, it goes back as it was. `size`: its box as its words are drawn now.
   */
  const textTypingDone = async (typing: NonNullable<typeof textTyping>, value: string | null, size?: FittedBox) => {
    const { base } = typing;
    if (value == null || !onEditClip) { unfitText(base); pickWholeText(base.clipLoc); return; }
    /* the size the picture showed as the words were typed (stage.js fitTyped) is what is written: measured again now,
       after typing ended, the page is between its typed size and its kept one */
    const box = size ?? typing.box;
    const fit = textAt(base, box);
    pickWholeText(base.clipLoc, fit.shownT);
    const overrides = withVars(withWords(textSizeOf(base.clipLoc)?.overrides, value), { '--size': `${fit.vh}vh` });
    const failed = await onEditClip([
      { loc: base.clipLoc, prop: 'size', value: { w: box.w, h: box.h } },
      { loc: base.clipLoc, prop: 'overrides', value: overrides },
      { loc: base.clipLoc, prop: 'box', value: fit.box },
    ]);
    if (!failed) return;
    void ask('release', { clip: base.clipId });
    unfitText(base);
    pickWholeText(base.clipLoc);
  };
  const onTextDone = (e: Extract<StageEvent, { event: 'text' }>) => {
    const edit = textEdit.current;
    if (!edit || edit.layer.handle !== e.handle) return;
    textEdit.current = null;
    setEditingText(null);
    syncGeomSoon();
    const typing = textTypingRef.current;
    if (typing) {
      setTyping(null);
      void textTypingDone(typing, e.commit && e.value ? e.value : null, e.size);
      return;
    }
    const { element, layer } = edit;
    /* a line of words not fitted (its page did not answer how large it is): its words still written as the one entry
       the Text inspector reads too (lib/text-look withWords), the whole clip in hand again */
    if (element.clipLoc && isTextClipId(layer.clip) && onEditClip) {
      const clipLoc = element.clipLoc;
      pickWholeText(clipLoc);
      if (!e.commit || !e.value) return;
      const at = parseFilmDocLoc(clipLoc);
      const own = at ? (docRef.current.tracks[at.track]?.clips[at.clip] as { overrides?: unknown[] } | undefined)?.overrides : undefined;
      void onEditClip([{ loc: clipLoc, prop: 'overrides', value: withWords(own, e.value) }]).then((failed) => {
        if (failed) void ask('release', { clip: layer.clip });
      });
      return;
    }
    /* a thing of the library (a sticker with words: "look here"): the whole of it in hand again once typed in, never its
       label alone, which could be dragged out of it */
    const whole = element.clipLoc && isWholeClipId(layer.clip) ? element.clipLoc : null;
    if (!e.commit || !e.value || !onEditTextInline) {
      if (whole) { pickWholeText(whole); return; }
      /* given up (or nothing new): the inspector goes back to the words it had */
      setPicked((cur) => (cur?.element?.loc === element.loc ? { ...cur, element } : cur));
      if (pickedRef.current?.element?.loc === element.loc) onSelectElement?.(element);
      return;
    }
    const value = e.value;
    const nextElement = { ...element, ...(element.text ? { text: { ...element.text, value } } : {}) };
    if (whole) pickWholeText(whole);
    else setPicked((cur) => (cur?.element?.loc === element.loc ? { ...cur, element: nextElement } : cur));
    void onEditTextInline(element, value, e.hold).then((failed) => {
      if (!failed) return;
      void ask('release', { clip: layer.clip });
      setPicked((cur) => (cur?.element?.loc === element.loc ? { ...cur, element } : cur));
      syncGeomSoon();
    });
  };
  /** `target`: the line to type in, when it is not the one in hand (a line of words is typed in with its whole clip
      in hand, never its line picked first: the inspector and the frame would go to the line and back) */
  const startTextEdit = (target?: { element: StageElement; layer: StageLayer }): boolean => {
    const held = target ?? pickedRef.current;
    const element = held?.element;
    const layer = held?.layer;
    if (!onEditTextInline || !layer || !element?.text || textEdit.current || layer.locked || lockedClip(element.clipLoc)) return false;
    if (nudge.current) flushNudge();
    textEdit.current = { element, layer };
    setEditingText(element.loc);
    setHover(null);
    previewRef.current?.focus?.();
    /* a line of words: one frame, its box following the words as each is typed, in the same step (no frame drawn with
       the old box), the whole clip in hand */
    const words = element.clipLoc && isTextClipId(layer.clip) ? element.clipLoc : null;
    void (words ? textFitBase(words) : Promise.resolve(null)).then(async (base) => {
      const started = textEdit.current?.layer.handle === layer.handle && await ask<boolean>('textStart', { handle: layer.handle, ...(base ? { fit: fitOf(base) } : {}) });
      if (textEdit.current?.layer.handle !== layer.handle) return;
      if (!started) {
        textEdit.current = null;
        setEditingText(null);
        return;
      }
      if (!words) return;
      const now = pickedRef.current?.element;
      if (!(now?.isMgOuter && now.clipLoc === words)) pickWholeText(words);
      /* what was typed since it started is told already */
      if (base && !textTypingRef.current) setTyping({ base, box: { w: Math.round(base.box.w), h: Math.round(base.box.h), x: base.t.x, y: base.t.y }, shownT: base.t });
    });
    return true;
  };
  const startTextEditRef = React.useRef(startTextEdit);
  startTextEditRef.current = startTextEdit;
  /* the selection changed, or the layer went: what was typed is committed (like a click elsewhere); not a box just
     opened on the new selection (a double-click selects and types at once) */
  React.useEffect(() => () => {
    const now = pickedRef.current?.element;
    const edit = textEdit.current;
    /* a line of words typed in is held as its whole clip meanwhile: that is not another selection */
    const own = edit && now && (now.loc === edit.element.loc || (now.isMgOuter && now.clipLoc === edit.element.clipLoc));
    if (edit && !own) finishTextEditRef.current(true);
  }, [heldLoc]);

  /* ── the keyboard (the window's, and the picture's when it has focus: the film passes those on) ── */
  const keyHandler = React.useRef<((e: KeyboardEvent) => void) | null>(null);
  /* a mask or a body control's area being dragged on the picture: gives that drag up (StageMaskOverlay, StageAreaOverlay) */
  const giveUpRef = React.useRef<(() => boolean) | null>(null);
  /* and ⌘ and the arrow keys move that mask while its handles are on the picture, not the thing it is on */
  const nudgeMaskRef = React.useRef<((dx: number, dy: number) => void) | null>(null);
  /* and a key of its own (a shape being drawn, a point of it in hand) is the mask's before anything else's */
  const maskKeysRef = React.useRef<((e: KeyboardEvent) => boolean) | null>(null);
  React.useEffect(() => {
    if (!picked) { keyHandler.current = null; return undefined; }
    const onKey = (e: KeyboardEvent) => {
      /* A popover may already have consumed Escape and unmounted during capture; keep its selection. */
      if (e.defaultPrevented) return;
      if (previewRef.current?.frame?.()?.closest('[inert]')) return;
      /* keys pressed in an app's own panel are the app's (typing-target.ts) */
      if (inHostPanel(e.target)) return;
      // The focused curve handles its point keys after this capture listener, including Escape and Delete.
      if ((e.target as Element | null)?.closest?.('[data-curve-precision]')) return;
      /* that Esc is the drag's alone: what is in hand stays */
      if (e.key === 'Escape' && giveUpRef.current?.()) {
        e.preventDefault?.();
        e.stopImmediatePropagation?.();
        return;
      }
      const typingNow = () => {
        const focus = document.activeElement as HTMLElement | null;
        return Boolean(focus && (/^(INPUT|TEXTAREA|SELECT)$/.test(focus.tagName) || focus.isContentEditable));
      };
      if (maskKeysRef.current && !typingNow() && maskKeysRef.current(e)) {
        e.preventDefault?.();
        e.stopImmediatePropagation?.();
        return;
      }
      /* cropping: Enter keeps the crop, Esc gives it up (before anything else hears them: Esc would let the clip go);
         the arrows do nothing (they would move the clip, or the playhead, under the crop). A button of the crop's bar
         reached with Tab presses itself. */
      if (cropRef.current) {
        if (typingNow() || (document.activeElement as HTMLElement | null)?.closest?.('[data-crop-bar]')) return;
        /* a panel open over the inspector closes on its own Esc */
        if (e.key === 'Escape' && document.querySelector('[data-popover-panel], [role="menu"], [role="listbox"], [role="dialog"]')) return;
        if (e.key === 'Enter' || e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finishCrop(e.key === 'Enter');
        } else if (e.key.startsWith('Arrow')) e.preventDefault();
        return;
      }
      /* Arrows step the playhead (0.6.1); while multi-point metering is on, never nudge layers. */
      if (e.key.startsWith('Arrow') && document.querySelector('[data-meter-toggle][aria-pressed="true"]')) return;
      if (e.key.startsWith('Arrow') && !nudgeKey(e)) { flushPendingRef.current(); return; }
      if (e.key.startsWith('Arrow') && (!arrowsMoveRef.current || inspectorKey(e.target))) return;
      if (e.key.startsWith('Arrow') && multiRef.current && onTransformLayers && !multiRef.current.some((it) => lockedClip(it.element.clipLoc))) {
        if (!typingNow()) {
          e.preventDefault();
          const step = (e.shiftKey ? 10 : 1) * viewScaleNow();
          const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
          const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
          const items = multiItemsNow();
          shiftLayers(items, () => dx, () => dy);
          onTransformLayers(items.map((it) => ({ element: it.element, g: it.now })));
          const vs = viewScaleNow();
          setPicked((cur) => (cur ? { ...cur, rect: { ...cur.rect, left: cur.rect.left + dx / vs, top: cur.rect.top + dy / vs } } : cur));
          return;
        }
      }
      if (e.key.startsWith('Arrow')) {
        /* from the timeline: not a nudge */
        if ((e.target as Element | null)?.closest?.('[data-timeline]')) return;
        if (typingNow()) return;
        if (nudgeMaskRef.current) {
          e.preventDefault();
          const by = e.shiftKey ? 10 : 1;
          nudgeMaskRef.current(e.key === 'ArrowLeft' ? -by : e.key === 'ArrowRight' ? by : 0, e.key === 'ArrowUp' ? -by : e.key === 'ArrowDown' ? by : 0);
          return;
        }
        if (!nudgeClip(e)) nudgeLayer(e);
        return;
      }
      /* the shortcuts are the menu's items: ⇧⌘H hide, ⇧⌘L lock, ] / [ to the front / back, Delete (the timeline's
         keys for it) deletes, Copy (⌘C, the keymap's) copies the layers, not their clip, unless words are selected
         somewhere; grayed ones do nothing. A whole clip's delete / copy / paste are the timeline's keys, and so is
         Paste: it pastes what was copied last, layers or clips. */
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      const action = keyAction(e);
      const wordsSelected = () => Boolean(window.getSelection()?.toString());
      /* [ and ] are the timeline's too (select left / right of the playhead): from there, they are its */
      const fromTimeline = Boolean((e.target as Element | null)?.closest?.('[data-timeline]'));
      const menuId = mod && e.shiftKey && k === 'h' ? 'hide'
        : mod && e.shiftKey && k === 'l' ? 'lock'
          : !mod && !e.altKey && !fromTimeline && e.key === ']' ? 'front'
            : !mod && !e.altKey && !fromTimeline && e.key === '[' ? 'back'
              : action === 'remove' || action === 'ripple-delete' ? 'delete'
                : action === 'copy' && !wordsSelected() ? 'copy-layers'
                  : null;
      /* C crops the video or still in hand */
      if (!mod && !e.altKey && !e.shiftKey && k === 'c' && !textEdit.current && !typingNow()) {
        if (startCrop()) e.preventDefault();
        return;
      }
      if (menuId && menuFor && !textEdit.current && !typingNow()) {
        const many = multiRef.current;
        const held = pickedRef.current;
        const el = many ? many[0]!.element : held?.element;
        if (el && (many || el.kind !== 'clip')) {
          const item = menuFor(el, {
            arrange: many || !held?.layer ? null : arrangeOf(held.layer.handle),
            at: { x: 0, y: 0 },
            ...(many ? { multi: many.map((i) => i.element), align: alignMany } : {}),
            locked: Boolean(!many && held?.layer?.locked),
          }).find((entry) => 'label' in entry && entry.id === menuId);
          if (item && 'label' in item && !item.disabled && item.onSelect) {
            e.preventDefault();
            e.stopPropagation();
            item.onSelect();
            /* a delete leaves no frame behind (the layer is gone) */
            if (menuId === 'delete') dropPick();
            return;
          }
          /* a locked layer's Delete deletes nothing, not its clip on the timeline either */
          if (item && menuId === 'delete') { e.preventDefault(); e.stopPropagation(); return; }
        }
      }
      if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        const focus = document.activeElement as HTMLElement | null;
        if (focus && (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(focus.tagName) || focus.isContentEditable)) return;
        if (startTextEdit()) e.preventDefault();
        return;
      }
      if (e.key !== 'Escape') return;
      /* a number being typed in the inspector: the field gives it up itself (its own Esc runs after this one, which
         listens first), then it is blurred; the selection stays. Blurred here at once, the field
         would take the blur for a commit and keep what was typed. */
      const focus = document.activeElement as HTMLElement | null;
      if (focus?.closest('[data-film-inspector]') && /^(INPUT|TEXTAREA|SELECT)$/.test(focus.tagName)) {
        requestAnimationFrame(() => { if (document.activeElement === focus) focus.blur(); });
        return;
      }
      /* the timeline's speed mode on (the clip menu's Speed): that Esc ends it, and the selection stays */
      if (document.querySelector('[data-timeline][data-speed-mode]')) return;
      /* a panel open over the inspector (the color picker, the font list, a menu) closes on its own Esc: the
         selection stays */
      if (document.querySelector('[data-popover-panel], [role="menu"], [role="listbox"], [role="dialog"]')) return;
      // The active color tool handles this Escape in capture, independently of listener order.
      if (document.querySelector('[data-wb-overlay], [data-exposure-overlay], [data-meter-toggle][aria-pressed="true"]')) return;
      /* a layer gone into in a thing of the library: Esc goes back out, its whole clip in hand */
      const inLayer = pickedRef.current?.layer;
      const outer = inLayer && isWholeClipId(inLayer.clip) ? clipLocOf(docRef.current, inLayer.clip) : undefined;
      const outerInfo = outer ? infoOf(outer) : null;
      if (outerInfo) {
        /* that Esc is spent here: the timeline's own would clear the clip just taken in hand */
        e.preventDefault?.();
        e.stopPropagation?.();
        setHover(null);
        commitHit(describeClip(outerInfo, stage));
        return;
      }
      dropPick();
      onSelectElement?.(null);
    };
    keyHandler.current = onKey;
    /* a press elsewhere lets go: selecting is "I mean this one", and the hand moving away ends it. Not the stage, its
       menus, the inspector (and its floating panels), the dividers or list boxes, nor an app's own panel (its chat
       points at what is selected). On the timeline only layers let go: a whole clip in hand is the timeline's own
       selection, which it keeps or clears itself. */
    const onDown = (e: PointerEvent) => {
      if (previewRef.current?.frame?.()?.closest('[inert]')) return;
      const el = e.target as HTMLElement | null;
      if (
        inHostPanel(el)
        || el?.closest('[data-film-select], [data-work-mode], [data-color-compare-control], [data-wb-overlay], [data-meter-overlay], [data-selective-paste-backdrop]')
        || (el?.closest('[data-project-player]') && document.querySelector('[data-wb-overlay], [data-exposure-overlay], [data-meter-toggle][aria-pressed="true"]'))
        || el?.closest('[role="menu"]')
        || el?.closest('[data-film-inspector]')
        || el?.closest('[role="separator"]')
        || el?.closest('[role="listbox"]')
        || el?.closest('[data-popover-panel]')
      ) return;
      if (el?.closest('[data-timeline]') && !multiRef.current && (!pickedRef.current?.element || pickedRef.current.element.kind === 'clip')) return;
      /* Layers owns its click selection, including the combination of clips and their layers. */
      if (el?.closest('[data-layers-panel] [role="treeitem"]')) return;
      dropPick();
      onSelectElement?.(null);
    };
    /* capture: the arrow keys are the layer's first (it nudges and prevents default; the frame-step listener steps
       aside on defaultPrevented) */
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dropPick, onSelectElement, picked]);

  /* ⌘A: the outermost layers on the picture, as a marquee around the whole canvas; from the window when the keyboard
     is not in a field, the timeline or another panel (the picture's own keys come from the film, below) */
  const selectAll = async () => {
    const all = await ask<StageLayer[]>('box', { x: 0, y: 0, w: stage.w, h: stage.h }) ?? [];
    if (all.length) selectMany(all);
  };
  const selectAllRef = React.useRef(selectAll);
  selectAllRef.current = selectAll;
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (previewRef.current?.frame?.()?.closest('[inert]')) return;
      if (!isSelectAll(e) || textEdit.current || cropRef.current) return;
      const el = e.target as HTMLElement | null;
      if (el && el !== document.body && !el.closest('[data-viewer-pane]') && !el.closest('[data-film-select]')) return;
      if (el?.closest('input, textarea, select, [contenteditable="true"]')) return;
      e.preventDefault();
      void selectAllRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /* the film's own events: an in-place edit ended, a key pressed in the picture, another load of the film shown */
  React.useEffect(() => {
    const preview = previewRef.current;
    if (!preview?.onStage) return undefined;
    return preview.onStage((e) => {
      if (e.event === 'text') onTextDoneRef.current(e);
      else if (e.event === 'typing') onTypingRef.current(e);
      else if (e.event === 'key') {
        const k = e.key;
        if (isSelectAll(k)) { if (!textEdit.current && !cropRef.current) void selectAllRef.current(); }
        /* several clips selected: ⌘ and the picture's arrow keys move them all */
        else if (nudgeKey(k) && arrowsMoveRef.current && nudgeGroupRef.current(k)) return;
        else keyHandler.current?.(k);
      }
      else {
        if (textEdit.current) { textEdit.current = null; setEditingText(null); }
        syncFilmOffsetRef.current();
        syncGeomSoon();
        rehoverRef.current();
        reshowRef.current();
      }
    });
  }, [previewRef, syncGeomSoon]);
  const reshowRef = React.useRef<() => void>(() => {});
  const rehoverRef = React.useRef<() => void>(() => {});
  const onTextDoneRef = React.useRef(onTextDone);
  onTextDoneRef.current = onTextDone;
  const onTypingRef = React.useRef(onTyping);
  onTypingRef.current = onTyping;

  /* ── the clips selected on the timeline ── */
  const [linkedMarks, setLinkedMarks] = React.useState<readonly LinkedMark[]>(NO_MARKS);
  React.useEffect(() => {
    const next: LinkedMark[] = [];
    for (const loc of linkedLocs ?? []) {
      const info = clipInfo(doc, spans, stage, loc, null, poseOfRef.current);
      /* only a clip on screen now: one selected elsewhere in time has nothing here to outline */
      if (info?.box && shownNow(info.id)) next.push({ loc, t: info.t, box: info.box });
    }
    setLinkedMarks((cur) => (sameLinkedMarks(cur, next) ? cur : next));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc, spans, stage, linkedLocs, stale, poseKey]);

  /**
   * One block selected on the timeline is in hand here at once (a frame with handles, not an outline): selecting it
   * there means "I want to move this one". Several stay outlines (taking one of them in hand would decide for the
   * person); when there is no longer exactly one, the handles go.
   */
  React.useEffect(() => {
    const locs = linkedLocs ?? [];
    const mixedClips = rowClipLocs.current;
    if (mixedClips?.length) {
      if (locs.length === mixedClips.length && mixedClips.every((loc) => locs.includes(loc))) return;
      dropPick();
    }
    if (locs.length !== 1 || linkedCaptions) {
      /* only a clip in hand: a layer clicked on the picture was not selected on the timeline */
      if (pickedRef.current?.element?.isMgOuter) dropPick();
      return;
    }
    const only = locs[0]!;
    const held = pickedRef.current?.element;
    const info = clipInfo(doc, spans, stage, only, null, poseOfRef.current);
    /* not on screen now (the playhead elsewhere): no frame over a picture it is not in; it comes back with it */
    if (info && !shownNow(info.id)) { if (held?.isMgOuter) dropPick(); return; }
    /* in hand already; or a line of it being typed in (a double-click went in: the clip stays selected there) */
    if (held?.clipLoc === only && (held.isMgOuter || textEdit.current)) return;
    /* a sound has no picture: the handles of the clip held before go */
    if (!info) { if (pickedRef.current?.element?.isMgOuter) dropPick(); return; }
    /* the inspector's preview was of the clip held before */
    liveTRef.current = null;
    liveBoxRef.current = null;
    setLiveT(null);
    commitHit(describeClip(info, stage));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedLocs, linkedCaptions, stale, commitHit, dropPick, spans]);

  /* the inspector's live clip preview: only the clip in hand */
  React.useEffect(() => {
    if (!clipPreviewRef) return undefined;
    clipPreviewRef.current = (clipLoc, patch) => {
      const outer = pickedRef.current?.element, held = heldNowRef.current(false);
      if (!held || !outer?.clipId || outer.clipLoc !== clipLoc) return;
      /* the inspector's numbers are the clip's own (under its keyframes): put in there, shown where they have it */
      const pose = poseOfRef.current?.(outer.clipId) ?? null;
      const next = patch ? posed({ ...unposed(held.t, held.box, pose), ...patch }, held.box, pose) : held.t;
      void ask('place', { clip: outer.clipId, box: patch ? boxOut(outer.clipId, next, held.box) : null });
      /* film.html's box as the preview began (kept through the preview's every step): once it changes, the preview
         is over (see syncPick) */
      if (patch && !liveBoxRef.current) liveBoxRef.current = writtenBoxOf(docRef.current, clipLoc);
      if (!patch) liveBoxRef.current = null;
      liveTRef.current = patch ? next : null;
      setLiveT(patch ? next : null);
    };
    return () => { clipPreviewRef.current = null; };
  }, [ask, clipPreviewRef]);

  /* the inspector's live look preview: a clip in CSS not kept yet */
  React.useEffect(() => {
    if (!lookPreviewRef) return undefined;
    lookPreviewRef.current = (clipLoc, css) => {
      const at = parseFilmDocLoc(clipLoc);
      const clip = at ? docRef.current?.tracks[at.track]?.clips[at.clip] : undefined;
      if (!clip?.id) return;
      void ask('look', { clip: clip.id, css });
      setLookLive(css == null ? null : { clipLoc, css, written: clip.style ?? '' });
    };
    return () => { lookPreviewRef.current = null; };
  }, [ask, lookPreviewRef]);

  const letGoRef = React.useRef<(elements: readonly StageElement[]) => void>(() => {});
  letGoRef.current = (elements) => {
    const held = [...(multiRef.current ?? []).map((item) => item.element), pickedRef.current?.element];
    if (held.some((h) => h && elements.some((e) => e.loc === h.loc && e.clipId === h.clipId))) dropPick();
  };
  /* the inspector's live layer previews */
  React.useEffect(() => {
    if (!controlRef) return undefined;
    const clean = <V,>(o: Record<string, V | undefined>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
    const named = (element: StageElement) => {
      const target = layerTarget(element);
      return target && element.clipId ? { clip: element.clipId, ...target } : null;
    };
    controlRef.current = {
      letGo: (elements) => letGoRef.current(elements),
      previewStyle(element, patch) {
        const at = named(element);
        if (at) void ask('tweak', { ...at, patch: { style: clean(patch as Record<string, string | number | null | undefined>) } }).then(syncGeomSoon);
      },
      async holdStyle(element, style, text) {
        const at = named(element);
        return (at ? await ask<Record<string, string | null>>('hold', { ...at, style: clean(style), ...(text != null ? { text } : {}) }) : null) ?? {};
      },
      previewText(element, value) {
        const at = named(element);
        if (at) void ask('tweak', { ...at, patch: { text: value } }).then(syncGeomSoon);
      },
      async previewOverride(element, patch, pivot) {
        const at = named(element);
        if (!at) return patch;
        const geometry = clean({ t: patch.t, s: patch.s, r: patch.r });
        if (pivot && (patch.s != null || patch.r != null)) {
          const base = element.override ?? {};
          const t = await ask<[number, number]>('pivot', { ...at, base: clean({ t: base.t, s: base.s, r: base.r }), patch: geometry, pivot });
          syncGeomSoon();
          return t ? { ...patch, t } : patch;
        }
        await ask('tweak', { ...at, patch: geometry });
        syncGeomSoon();
        return patch;
      },
      async riders(element, patch) {
        const at = named(element);
        return (at ? await ask<{ at: string; n?: number; patch: OverrideGeometry }[]>('riders', { ...at, patch }) : null) ?? [];
      },
      release(element) {
        if (element.clipId) void ask('release', { clip: element.clipId }).then(syncGeomSoon);
      },
      async describe(element) {
        const at = named(element);
        const layer = at ? await ask<StageLayer>('layer', at) : null;
        return layer ? elementOf(layer) : null;
      },
      refresh: syncGeomSoon,
      fitText: (clipLoc, overrides) => fitWordsRef.current(clipLoc, overrides),
      startCrop: () => startCropRef.current(),
      editMask: setMaskSession,
      editArea: setAreaSession,
      picked: () => pickedItemsRef.current(),
      openMenu: (target, at) => openMenuForRef.current(target, at),
      flushPending: () => flushPendingRef.current(),
      cancelPendingPick: () => { ++pressSeq.current; },
      placeLayers: (to) => placeLayersRef.current(to),
    };
    return () => { controlRef.current = null; };
  }, [ask, controlRef, elementOf, syncGeomSoon]);

  /* the inspector's breadcrumb (and Select parent), the Layers panel, a paste: select the layers at those places (the
     ones not found are passed over; none found, nothing changes) */
  const requestSeq = selectRequest?.seq;
  React.useEffect(() => {
    if (!selectRequest) return;
    const asked = selectRequest.layers.map(({ loc, clipLoc: own }) => {
      const clipLoc = own ?? pickedRef.current?.element?.clipLoc;
      const at = clipLoc ? parseFilmDocLoc(clipLoc) : null;
      const clipId = at ? doc.tracks[at.track]?.clips[at.clip]?.id : pickedRef.current?.layer?.clip;
      return clipId ? ask<StageLayer>('layer', { clip: clipId, loc, any: true }) : Promise.resolve(null);
    });
    const token = ++pressSeq.current;
    void Promise.all(asked).then((found) => {
      const layers = found.filter((layer): layer is StageLayer => layer != null);
      if (token !== pressSeq.current || (!layers.length && !selectRequest.clipLocs)) return;
      setHover(null);
      if (selectRequest.clipLocs) { selectMany(layers, selectRequest.clipLocs); return; }
      if (!selectRequest.toggle) { selectMany(layers); return; }
      /* as a Shift-click on the picture: each one added, or taken away when it is selected already */
      let next = selectedLayers();
      for (const layer of layers) next = next.some((b) => b.handle === layer.handle) ? next.filter((b) => b.handle !== layer.handle) : [...next, layer];
      selectMany(next);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestSeq]);

  /* ── the hover outline: asked once a frame, one question at a time ── */
  const moveRaf = React.useRef(0);
  const moveAt = React.useRef<{ cx: number; cy: number; shift?: boolean; alt?: boolean } | null>(null);
  React.useEffect(() => () => { if (moveRaf.current) cancelAnimationFrame(moveRaf.current); }, []);
  /* every thing a click can take is outlined under the pointer: a page's layer, else the clip there (a page by its
     empty part, as its layers are: several pages on the picture are each found) */
  const hoverQueue = React.useMemo(() => new Latest<{ x: number; y: number; from: number | null }>(async (p) => {
    let found = await ask<StageOutline>('hit', p);
    /* a thing of the library: its whole clip's outline (hitOf) */
    if (found?.of && isWholeClipId(found.of) && !insideOf(found.of)) found = clipOutlineRef.current(found.of);
    if (!found) {
      const id = await ask<string>('clipAt', { x: p.x, y: p.y });
      found = id ? clipOutlineRef.current(id) : null;
    }
    if (!moveAt.current) return;
    /* the same thing in the same place: keep the object (sixty questions a second must not redraw the outline) */
    setHover((cur) => (found
      ? (cur && cur.handle === found.handle && cur.clip === found.clip && sameClientRect(cur.rect, found.rect) ? cur : found)
      : (cur ? null : cur)));
  }), [ask]);
  /* while a marquee is drawn: what letting go would select, outlined as it goes — the clips it goes around,
     else the layers wholly inside it. The clips are asked once, at the press */
  const marqueeClips = React.useRef<Promise<StageClipBox[] | null> | null>(null);
  const [marqueeHits, setMarqueeHits] = React.useState<readonly StageOutline[]>([]);
  const marqueeQueue = React.useMemo(() => new Latest<Rect | null>(async (area) => {
    if (!area) { setMarqueeHits([]); return; }
    const clips = clipsInsideRef.current((await marqueeClips.current) ?? [], area);
    if (!draftRef.current) return;
    if (clips.length) {
      setMarqueeHits(clips.flatMap((c) => clipOutlineRef.current(c.id) ?? []));
      return;
    }
    const layers = await ask<StageLayer[]>('box', area) ?? [];
    if (!draftRef.current) return;
    setMarqueeHits(layers.map((l) => ({ handle: l.handle, rect: l.rect, ...(l.frame.r ? { frame: l.frame } : {}) })));
  }), [ask]);
  React.useEffect(() => { if (!draft) { marqueeQueue.push(null); marqueeClips.current = null; } }, [draft, marqueeQueue]);
  /* a layer pointed at from the Layers panel: outlined where it is drawn, until the pointer leaves the row */
  const pointClip = pointLayer?.clipId;
  const pointLoc = pointLayer?.loc;
  const pointed = React.useRef(false);
  /* goes up when the picture is drawn anew: the layer pointed at is looked up again (it may be gone) */
  const [pointAgain, setPointAgain] = React.useState(0);
  React.useEffect(() => {
    if (!pointClip) {
      if (pointed.current) { pointed.current = false; setHover(null); }
      return undefined;
    }
    /* a clip's own row: the whole clip, outlined as it is under the pointer */
    if (!pointLoc) {
      const outline = clipOutlineRef.current(pointClip);
      pointed.current = Boolean(outline);
      setHover(outline);
      return undefined;
    }
    let live = true;
    void ask<StageLayer>('layer', { clip: pointClip, loc: pointLoc, any: true }).then((layer) => {
      if (!live) return;
      pointed.current = Boolean(layer);
      setHover(layer ? { handle: layer.handle, rect: layer.rect, ...(layer.frame.r ? { frame: layer.frame } : {}) } : null);
    });
    return () => { live = false; };
  }, [pointClip, pointLoc, pointAgain, ask]);
  /* the picture drawn anew under the pointer (an undo, the agent's write, another load of the film): what it rests on
     is asked again, so no outline stays where a layer went. Only an outline shown: none comes up with the pointer
     still (a drag's own write would outline what the pointer rests on as the drag lets go) */
  rehoverRef.current = () => {
    if (pointed.current) setPointAgain((n) => n + 1);
    const at = moveAt.current;
    const r = filmRect();
    const busy = gestureRef.current || layerDrag.current || multiDrag.current || layersPull.current || clipsDrag.current || draftRef.current || cropRef.current || textEdit.current;
    if (!hover || !at || !r || busy || !r.width) return;
    const vs = r.width / stage.w;
    hoverQueue.push({ x: (at.cx - r.left) / vs, y: (at.cy - r.top) / vs, from: pickedRef.current?.layer?.handle ?? null });
  };
  /* ── a picture of the media pane dragged over the picture: the picture inside a page under it takes its place ── */
  const [dropOn, setDropOn] = React.useState<StageLayer | null>(null);
  const dropOnRef = React.useRef(dropOn);
  dropOnRef.current = dropOn;
  const dropQueue = React.useMemo(() => new Latest<{ x: number; y: number } | null>(async (p) => {
    if (!p) { setDropOn(null); return; }
    const layer = await ask<StageLayer>('hit', { ...p, detail: true });
    const fits = layer?.picture && !layer.locked && !lockedClip(clipLocOf(docRef.current, layer.clip)) ? layer : null;
    setDropOn((cur) => (fits && cur && cur.handle === fits.handle ? cur : fits));
  }), [ask]); // eslint-disable-line react-hooks/exhaustive-deps
  /** A picture of the project is being dragged (not a thing of Saved: it is brought in only where it lands as a clip). */
  const draggingPicture = (e: React.DragEvent) => {
    if (!onDropPicture || !e.dataTransfer.types.includes(RESOURCE_DRAG_TYPE)) return false;
    const item = peekResourceDrag();
    return !item || (item.kind === 'image' && !item.saved);
  };
  const pictureDrag = {
    onDragOver: (e: React.DragEvent) => {
      if (!draggingPicture(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = dropOnRef.current ? 'copy' : 'none';
      const p = local(e);
      const vs = viewScaleNow();
      dropQueue.push({ x: p.x / vs, y: p.y / vs });
    },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) dropQueue.push(null); },
    onDrop: (e: React.DragEvent) => {
      const target = dropOnRef.current;
      dropQueue.push(null);
      if (!draggingPicture(e)) return;
      e.preventDefault();
      const file = readResourceDragData(e.dataTransfer);
      if (!target || !file || file.saved || file.fromProject || file.kind !== 'image') return;
      onDropPicture?.(elementOf(target), file.path);
    },
  };
  /* the layer under the pointer, told to the app: asked of the stage once each time it is another one */
  const hoverHandle = hover && !hover.clip ? hover.handle : null;
  React.useEffect(() => {
    if (!onHoverLayer) return undefined;
    if (hoverHandle == null) { onHoverLayer(null); return undefined; }
    let live = true;
    void ask<StageLayer>('layer', { handle: hoverHandle }).then((layer) => {
      if (!live) return;
      onHoverLayer(layer ? { element: elementOf(layer), box: { x: layer.rect.left, y: layer.rect.top, w: layer.rect.width, h: layer.rect.height } } : null);
    });
    return () => { live = false; };
  }, [hoverHandle, onHoverLayer, ask, elementOf]);

  /* ── a whole clip in hand: moved, scaled, turned ── */
  const clipPlace = React.useMemo(() => new Latest<{ clip: string; box: FilmBox | null; size?: { w: number; h: number } | null; vars?: Record<string, string>; root?: Record<string, string> }>(async (a) => { await ask('place', a); }), [ask]);
  const clipsPlace = React.useMemo(() => new Latest<{ clip: string; box: FilmBox | null }[]>(async (list) => {
    await Promise.all(list.map((a) => ask('place', a)));
  }), [ask]);
  const applyMgGesture = (stagePt: { x: number; y: number }, shift: boolean, alt: boolean) => {
    const g = gestureRef.current;
    if (!g) return;
    if (g.pendingClick) {
      if (Math.hypot(stagePt.x - g.start.x, stagePt.y - g.start.y) < MARQUEE_MIN_PX) return;
      g.pendingClick = false;
      setDragging(true);
    }
    const tolerance = SNAP_PX / Math.max(viewScaleNow(), 0.01);
    let next = g.origin;
    let guides: MgGuide[] = [];
    let shown = visibleFrame(g.origin, g.box, g.crop);
    if (g.kind === 'move') {
      const dx = stagePt.x - g.start.x;
      const dy = stagePt.y - g.start.y;
      next = shift
        ? (Math.abs(dx) > Math.abs(dy) ? moveTransform(g.origin, dx, 0) : moveTransform(g.origin, 0, dy))
        : moveTransform(g.origin, dx, dy);
      /* snaps to the stage and the other clips; Alt turns it off; a turned clip never snaps (its box is not its shape) */
      if (!alt && !g.origin.rotate) {
        const hit = snapMove(frameAabb(visibleFrame(next, g.box, g.crop)), g.snapTargets, tolerance);
        if (hit.dx || hit.dy) next = moveTransform(next, hit.dx, hit.dy);
        guides = hit.guides;
      }
    } else if (g.kind === 'rotate') {
      next = rotateTransform(g.origin, g.box, g.start, stagePt, shift ? 15 : 0);
    } else if (g.kind === 'scale' && g.handle) {
      const f0 = shown;
      /* a corner keeps the proportions and an edge stretches its side, Shift the other way round; a page's
         box is never stretched. Alt: about the center, unsnapped (it moves both sides) */
      const proportional = !g.stretchable || (g.handle.hx && g.handle.hy ? !shift : shift);
      const r = resizedFrame(f0, g.handle, { x: stagePt.x - g.start.x, y: stagePt.y - g.start.y }, { proportional, fromCenter: alt },
        alt ? undefined : { targets: g.snapTargets, tolerance });
      /* the picture 0.01–8 times its own size; in proportion, both bounded alike */
      const bound = (k: number, scale: number) => Math.min(8, Math.max(0.01, scale * k)) / scale;
      let kx = bound(r.w / f0.w, g.origin.scaleX);
      let ky = bound(r.h / f0.h, g.origin.scaleY);
      if (proportional) kx = ky = r.w >= f0.w ? Math.min(kx, ky) : Math.max(kx, ky);
      const size = { w: f0.w * kx, h: f0.h * ky };
      const c = pivotCenter(f0, size, r.pivot);
      next = transformOfVisible(g.origin, g.box, g.crop, { cx: c.x, cy: c.y, w: size.w, h: size.h, r: f0.r });
      guides = r.guides;
    }
    shown = visibleFrame(next, g.box, g.crop);
    liveTRef.current = next;
    /* a line of words pulled by a side: as tall as its lines are as it goes */
    const live = g.kind === 'scale' ? textLiveOf(g) : null;
    if (live) {
      shown = visibleFrame(placeText(g, next, live), g.box, g.crop);
      void growText(g);
    } else {
      const side = g.kind === 'scale' ? textSideways(g, next) : null;
      clipPlace.push(side ? { clip: g.clipId, box: side.box, size: side.size } : { clip: g.clipId, box: boxOut(g.clipId, next, g.box) });
      setLiveT(next);
    }
    setLiveGuides((cur) => (sameGuides(cur, guides) ? cur : guides));
    const vs = viewScaleNow();
    setHint({
      x: stagePt.x * vs,
      y: stagePt.y * vs,
      text: g.kind === 'rotate' ? `${Math.round(next.rotate)}°`
        : g.kind === 'move' ? `X ${Math.round((g.box.x ?? 0) + next.x)}   Y ${Math.round((g.box.y ?? 0) + next.y)}`
          : `${Math.round(shown.w)} × ${Math.round(shown.h)}`,
    });
  };

  /** A whole clip's new numbers: in hand at once (the inspector and the next drag start from them), its outline too. */
  const holdClipAt = (g: { clipLoc: string; box: MgBox; crop: Crop }, at: MgTransform) => {
    const rect = clientOf(frameAabb(visibleFrame(at, g.box, g.crop)));
    const cur = pickedRef.current;
    if (cur?.element && cur.element.clipLoc === g.clipLoc) {
      const element = { ...cur.element, transform: at, mgBox: g.box };
      setPicked((now) => (now?.element?.clipLoc === g.clipLoc ? { ...now, rect, element } : now));
      if (element.clipId) holdAhead(g.clipLoc, element.clipId);
      onSelectElement?.(element);
    }
    /* the linked outline moves with it at once (film.html follows a moment later) */
    setLinkedMarks((marks) => (marks.some((m) => m.loc === g.clipLoc) ? marks.map((m) => (m.loc === g.clipLoc ? { ...m, t: at } : m)) : marks));
  };
  /**
   * A line of words pulled by a side, as it goes: laid out at its new width and as tall as its lines are (`h`, measured
   * after each width: growText), its size in the page's unit (`--size` in vh of its height, `vh` as kept) made smaller
   * as it grows so its words stay as large. Null for anything else, or words sized another way.
   */
  const textLive = React.useRef<{ g: object; vh: number; h0: number; h: number; busy: boolean; again: boolean } | null>(null);
  const textLiveOf = (g: { clipLoc: string; clipId: string; box: MgBox; handle?: { hx: number; hy: number } }) => {
    if (!g.handle || g.handle.hy !== 0 || !isTextClipId(g.clipId)) return null;
    if (textLive.current?.g === g) return textLive.current;
    const vh = textSizeOf(g.clipLoc)?.vh;
    textLive.current = vh ? { g, vh, h0: Math.round(g.box.h), h: Math.round(g.box.h), busy: false, again: false } : null;
    return textLive.current;
  };
  /** Its `--size` as kept, in vh of its height, and its overrides; null when it is sized another way. */
  const textSizeOf = (clipLoc: string) => {
    const at = parseFilmDocLoc(clipLoc);
    const clip = at ? docRef.current.tracks[at.track]?.clips[at.clip] : undefined;
    const overrides = (clip as { overrides?: unknown[] } | undefined)?.overrides;
    const vh = vhSizeOf(overrides);
    return vh != null ? { vh, overrides } : null;
  };
  /** Shown at transform `t` (its width from the pull) and the height in `live`: placed, and the transform its frame shows. */
  const placeText = (g: { clipId: string; box: MgBox }, t: MgTransform, live: { vh: number; h0: number; h: number }) => {
    const w = Math.round((g.box.w * t.scaleX) / t.scaleY);
    const y = t.y - ((live.h - live.h0) * t.scaleY) / 2;
    clipPlace.push({
      clip: g.clipId,
      box: compactBox({ ...t, scaleX: t.scaleY, y }, { ...g.box, w, h: live.h }),
      size: { w, h: live.h },
      vars: { '--size': `${Math.round(((live.vh * live.h0) / live.h) * 100) / 100}vh` },
    });
    const shownT = { ...t, y, scaleY: (t.scaleY * live.h) / live.h0 };
    setLiveT(shownT);
    return shownT;
  };
  /** Its lines measured at the width it is shown at now; taller or shorter, shown so (one at a time, the last width). */
  const growText = async (g: { clipId: string; box: MgBox; crop: Crop }) => {
    const live = textLive.current;
    if (!live) return;
    if (live.busy) { live.again = true; return; }
    live.busy = true;
    try {
      do {
        live.again = false;
        await clipPlace.idle();
        const h = await textTall(g.clipId);
        if (textLive.current !== live || gestureRef.current !== live.g || h == null || Math.abs(h - live.h) < 2) continue;
        live.h = h;
        const t = liveTRef.current;
        if (!t) continue;
        /* its size by the pointer says so too */
        const f = visibleFrame(placeText(g, t, live), g.box, g.crop);
        setHint((cur) => (cur ? { ...cur, text: `${Math.round(f.w)} × ${Math.round(f.h)}` } : cur));
      } while (live.again && textLive.current === live);
    } finally { live.busy = false; }
  };
  /**
   * A line of words, its box its words (one frame, as it is on the picture): what it is fitted from (its box and place
   * as kept, its font size now, whether it hugs its words, as one put in does, or keeps a width a side was pulled to: a
   * box no wider than its words and their room, or as wide as the picture, hugs them). Read from the words it shows now
   * (before they change). Null for anything else, or words sized another way.
   */
  const textFitBase = async (clipLoc: string): Promise<TextFitBase | null> => {
    const info = infoOf(clipLoc);
    const el = info ? describeClip(info, stage).element : null;
    const size = textSizeOf(clipLoc);
    if (!el?.clipId || !el.mgBox || !el.transform || !size || !isTextClipId(el.clipId)) return null;
    /* worked out once for the clip as film.html has it, and kept until that changes: read again while a preview is on
       the picture (another size, another font), it would start from the preview, and each preview from the last */
    const at = parseFilmDocLoc(clipLoc);
    const clip = at ? docRef.current.tracks[at.track]?.clips[at.clip] : undefined;
    const key = JSON.stringify([clip?.box, clip?.size, clip?.overrides, stage.w, stage.h]);
    const kept = fitBases.current.get(clipLoc);
    if (kept?.key === key) return kept.base;
    /* its words' size from what is written (`--size` in vh of its height), never read off the page */
    const font = (size.vh / 100) * el.mgBox.h;
    const n = await ask<WordsMeasure>('measure', { clip: el.clipId, at: '.box', natural: true });
    if (!n?.font || !(n.nw > 0)) return null;
    /* its words as wide as at their written size (the page may show them at another for a moment) */
    const w0 = el.mgBox.w;
    const hug = (n.nw + n.along) * (font / n.font);
    const hugs = n.stands !== 'line' || w0 >= stage.w / el.transform.scaleY - 2 || (n.h <= n.nh + 2 && w0 <= hug + Math.max(4, 0.02 * w0));
    const root = (size.overrides ?? []).find((o) => (o as { at?: string; n?: number }).at === ':root' && (o as { n?: number }).n === undefined) as { style?: Record<string, string> } | undefined;
    const base: TextFitBase = { clipLoc, clipId: el.clipId, box: el.mgBox, t: el.transform, font, hugs, align: root?.style?.['--align'] ?? 'center', stands: n.stands };
    fitBases.current.set(clipLoc, { key, base });
    return base;
  };
  const fitBases = React.useRef(new Map<string, { key: string; base: TextFitBase }>());
  /** What the picture needs to fit it by itself (stage.js fitTyped). */
  const fitOf = (b: TextFitBase) => ({
    w0: Math.round(b.box.w), h0: Math.round(b.box.h), x0: b.t.x, y0: b.t.y, s: b.t.scaleY, r: b.t.rotate,
    font: b.font, hug: b.hugs, align: b.align, stands: b.stands,
    maxW: Math.round(stage.w / b.t.scaleY), maxH: Math.round(stage.h / b.t.scaleY),
  });
  /** With its box as the picture fitted it: its box as film.html has it, the transform its frame shows, its size in vh. */
  const textAt = (b: TextFitBase, { w, h, x, y }: FittedBox) => {
    const s = b.t.scaleY;
    return {
      box: compactBox({ ...b.t, scaleX: s, x, y }, { ...b.box, w, h }),
      shownT: { ...b.t, x, y, scaleX: (s * w) / b.box.w, scaleY: (s * h) / b.box.h },
      vh: Math.round((100 * 100 * b.font) / h) / 100,
    };
  };
  /** Back as it is kept: its own box and size, its own `--size`. */
  const unfitText = (b: TextFitBase) => {
    clipPlace.push({ clip: b.clipId, box: null, size: null, root: { '--size': `${textSizeOf(b.clipLoc)?.vh ?? 62}vh` } });
  };
  /** The edits that keep a line of words its words' box with `overrides` (FilmStageControl fitText). */
  const fitWords = async (clipLoc: string, overrides: readonly unknown[] | null): Promise<StageClipEdit[] | null> => {
    const at = parseFilmDocLoc(clipLoc);
    const id = at ? docRef.current.tracks[at.track]?.clips[at.clip]?.id : undefined;
    if (!id || !isTextClipId(id)) return null;
    /* its frame drawn where it is shown (a preview's box; back to its own when let go) */
    const frameAt = (b: TextFitBase, t: MgTransform) => {
      const held = pickedRef.current?.element;
      if (held?.isMgOuter && held.clipLoc === clipLoc) holdClipAt({ clipLoc, box: b.box, crop: NO_CROP }, t);
    };
    const letGo = async () => {
      await ask('show', { clip: id, overrides: null });
      clipPlace.push({ clip: id, box: null, size: null, root: { '--size': `${textSizeOf(clipLoc)?.vh ?? 62}vh` } });
      const kept = fitBases.current.get(clipLoc)?.base;
      if (kept) frameAt(kept, kept.t);
      return null;
    };
    if (!overrides) return letGo();
    /* from the clip as written (whether it hugs its words, its box); its new words' size from the new `--size` (in vh
       of its written height), shown in px while it is fitted, so the page's height for the moment does not change it */
    const was = await textFitBase(clipLoc);
    const vh = vhSizeOf(overrides);
    if (!was || vh == null) return letGo();
    const font = (vh / 100) * was.box.h;
    const b = { ...was, font };
    const box = await ask<FittedBox>('fitWords', { clip: id, overrides: withVars(overrides, { '--size': `${Math.round(font * 100) / 100}px` }), fit: fitOf(b) });
    if (!box) return letGo();
    const fit = textAt(b, box);
    frameAt(b, fit.shownT);
    return [
      { loc: clipLoc, prop: 'size', value: { w: box.w, h: box.h } },
      { loc: clipLoc, prop: 'overrides', value: withVars(overrides, { '--size': `${fit.vh}vh` }) },
      { loc: clipLoc, prop: 'box', value: fit.box },
    ];
  };
  const fitWordsRef = React.useRef(fitWords);
  fitWordsRef.current = fitWords;
  /** How tall a box is made for a line of words at the width it is shown at now: its lines and their room (stage.js tallAt). */
  const textTall = async (clip: string) => {
    const n = await ask<WordsMeasure | null>('measure', { clip, at: '.box', natural: true });
    return n && n.tall > 0 ? Math.min(MAX_PAGE, Math.round(n.tall)) : null;
  };
  /** A line of words pulled wider or narrower by a side: laid out again at its new width (its `size`), never stretched;
      null for anything else. */
  const textSideways = (g: { clipId: string; box: MgBox; handle?: { hx: number; hy: number } }, t: MgTransform) => {
    if (!g.handle || g.handle.hy !== 0 || !isTextClipId(g.clipId)) return null;
    /* as large as it was made (its scale, both ways alike), its own width what the side pulled */
    const w = Math.round((g.box.w * t.scaleX) / t.scaleY);
    if (w === Math.round(g.box.w)) return null;
    return { size: { w, h: Math.round(g.box.h) }, box: compactBox({ ...t, scaleX: t.scaleY }, { ...g.box, w }) };
  };
  /** Written as film.html's `box`; refused, it goes back where it started (the caller says why). */
  const commitClipBox = (g: { clipLoc: string; clipId: string; box: MgBox; crop: Crop; origin: MgTransform }, t: MgTransform) => {
    const live = textLive.current?.g === g ? textLive.current : null;
    textLive.current = null;
    /* a line of words grown as it was pulled: held as tall as it was shown until film.html has it */
    holdClipAt(g, live ? { ...t, y: t.y - ((live.h - live.h0) * t.scaleY) / 2, scaleY: (t.scaleY * live.h) / live.h0 } : t);
    if (!onEditClip) return;
    const side = textSideways(g, t);
    const write = (edits: StageClipEdit[]) => void onEditClip(edits).then((failed) => {
      /* its words' size shown as it was pulled: film.html's own now (a changed size lets it go by itself) */
      if (live && (failed || !edits.some((e) => e.prop === 'overrides'))) void ask('release', { clip: g.clipId });
      if (!failed) return;
      clipPlace.push({ clip: g.clipId, box: null });
      holdClipAt(g, g.origin);
      heldAhead.current = null;
    });
    if (!side) { write([{ loc: g.clipLoc, prop: 'box', value: boxOut(g.clipId, t, g.box) }]); return; }
    /* a line of words at its new width: as tall as its lines now are, its words as large as they were */
    void clipPlace.idle().then(() => textHeight(g)).then((tall) => write(tall ? [
      { loc: g.clipLoc, prop: 'size', value: { w: side.size.w, h: tall.h } },
      { loc: g.clipLoc, prop: 'overrides', value: tall.overrides },
      { loc: g.clipLoc, prop: 'box', value: compactBox({ ...t, scaleX: t.scaleY, y: t.y - ((tall.h - g.box.h) * t.scaleY) / 2 }, { ...g.box, w: side.size.w, h: tall.h }) },
    ] : [
      { loc: g.clipLoc, prop: 'size', value: side.size },
      { loc: g.clipLoc, prop: 'box', value: side.box },
    ]));
  };
  /**
   * How tall a line of words is at the width it is shown at now (textTall), its size in the page's own unit made smaller
   * as the box grows taller, so its words stay as large (the page sizes them by its height: `--size` in vh).
   * Null when it cannot be told (its size given another way, or the page not shown).
   */
  const textHeight = async (g: { clipLoc: string; clipId: string; box: MgBox }) => {
    const size = textSizeOf(g.clipLoc);
    const h = size ? await textTall(g.clipId) : null;
    if (!size || h == null || Math.abs(h - g.box.h) < 2) return null;
    const vh = Math.round(size.vh * (g.box.h / h) * 100) / 100;
    return { h, overrides: withVars(size.overrides, { '--size': `${vh}vh` }) };
  };

  const endMgGesture = () => {
    const g = gestureRef.current;
    const t = liveTRef.current;
    gestureRef.current = null;
    liveTRef.current = null;
    liveBoxRef.current = null;
    setLiveT(null);
    setLiveGuides(NO_GUIDES);
    setDragging(false);
    setHint(null);
    if (g && t) commitClipBox(g, t);
  };

  /** ⌘ and the arrow keys move the clip in hand as they do a layer (see nudge): shown at once, written after the last key. */
  const clipNudge = React.useRef<{
    clipLoc: string; clipId: string; box: MgBox; crop: Crop; origin: MgTransform; now: MgTransform; timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const flushClipNudge = () => {
    const n = clipNudge.current;
    clipNudge.current = null;
    if (!n) return;
    if (n.timer) clearTimeout(n.timer);
    liveTRef.current = null;
    setLiveT(null);
    if (!sameMgTransform(n.origin, n.now)) commitClipBox(n, n.now);
  };
  const nudgeClip = (e: KeyboardEvent): boolean => {
    const outer = pickedRef.current?.element, held = heldNow();
    if (!onEditClip || !held || !outer?.clipLoc || !outer.clipId || gestureRef.current || cropRef.current || lockedClip(outer.clipLoc)) return false;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    if (clipNudge.current && clipNudge.current.clipLoc !== outer.clipLoc) flushClipNudge();
    const cur = clipNudge.current ?? {
      clipLoc: outer.clipLoc, clipId: outer.clipId, box: held.box, crop: infoOf(outer.clipLoc)?.crop ?? NO_CROP, origin: held.t, now: held.t, timer: null,
    };
    cur.now = moveTransform(cur.now, dx, dy);
    clipPlace.push({ clip: cur.clipId, box: boxOut(cur.clipId, cur.now, cur.box) });
    liveTRef.current = cur.now;
    setLiveT(cur.now);
    if (cur.timer) clearTimeout(cur.timer);
    cur.timer = setTimeout(flushClipNudge, NUDGE_WRITE_MS);
    clipNudge.current = cur;
    return true;
  };

  /* several clips selected: ⌘ and the arrow keys move them all (Shift: 10 px), shown at once and written once they stop */
  const groupNudge = React.useRef<{ items: ClipsDragItem[]; dx: number; dy: number; timer: ReturnType<typeof setTimeout> | null } | null>(null);
  const flushGroupNudge = () => {
    const n = groupNudge.current;
    groupNudge.current = null;
    if (!n) return;
    if (n.timer) clearTimeout(n.timer);
    const moved = n.items.map((it) => ({ loc: it.loc, box: it.box, t: { ...it.t0, x: it.t0.x + n.dx, y: it.t0.y + n.dy } }));
    setLinkedMarks((marks) => marks.map((m) => moved.find((it) => it.loc === m.loc) ? { ...m, t: moved.find((it) => it.loc === m.loc)!.t } : m));
    setClipsMoved(null);
    void clipsPlace.idle().then(() => onEditClip?.(moved.map((it) => ({ loc: it.loc, prop: 'box' as const, value: boxOut(it.loc, it.t, it.box) }))));
  };
  const nudgeGroup = (e: KeyboardEvent): boolean => {
    const locs = linkedLocs ?? [];
    if (!onEditClip || locs.length < 2 || clipsDrag.current || cropRef.current || locs.some((loc) => lockedClip(loc))) return false;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const n = groupNudge.current ?? {
      items: locs.flatMap((loc) => { const info = infoOf(loc); return info?.box ? [{ loc, id: info.id, t0: info.t, box: info.box }] : []; }),
      dx: 0, dy: 0, timer: null,
    };
    n.dx += e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    n.dy += e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    const moved = n.items.map((it) => ({ loc: it.loc, box: it.box, t: { ...it.t0, x: it.t0.x + n.dx, y: it.t0.y + n.dy } }));
    setClipsMoved(moved);
    clipsPlace.push(n.items.map((it, i) => ({ clip: it.id, box: boxOut(it.id, moved[i]!.t, it.box) })));
    if (n.timer) clearTimeout(n.timer);
    n.timer = setTimeout(flushGroupNudge, NUDGE_WRITE_MS);
    groupNudge.current = n;
    return true;
  };
  const nudgeGroupRef = React.useRef(nudgeGroup);
  nudgeGroupRef.current = nudgeGroup;
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (previewRef.current?.frame?.()?.closest('[inert]')) return;
      if (!nudgeKey(e) || !arrowsMoveRef.current || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (inHostPanel(el) || inspectorKey(el) || el?.closest('input, textarea, select, [contenteditable="true"], [data-timeline]')) return;
      nudgeGroupRef.current(e);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  /* what the arrow keys moved and is not written yet, written now (the editor asks before an undo or another edit) */
  flushPendingRef.current = () => {
    if (nudge.current) flushNudge();
    if (clipNudge.current) flushClipNudge();
    if (groupNudge.current) flushGroupNudge();
  };

  /* ── crop mode: a video or still in hand, cropped in place ── */
  /** The crop being drawn: in the clip's box, its own px from its top left (unturned); the CSS it started from. */
  type CropSession = {
    clipLoc: string;
    clipId: string;
    t: MgTransform;
    box: MgBox;
    /** The box's size on the stage. */
    size: { w: number; h: number };
    css0: string;
    fit: string;
    radius: number;
    /** How the picture is turned over: the crop and the place here are as they are seen. */
    flip: Flip | null;
    crop0: Crop;
    pos0: [number, number];
    rect: Rect;
    pos: [number, number];
    aspect: CropAspect;
  };
  const [cropping, setCroppingState] = React.useState<CropSession | null>(null);
  /* ── the inspector's mask, edited on the picture (StageMaskOverlay): drawn over the thing in hand it is for ── */
  const [maskSession, setMaskSession] = React.useState<MaskSession | null>(null);
  /* ── the part of the picture a body control works on (StageAreaOverlay), and where the clip's picture is in its box (a mask of the picture is drawn there) ── */
  const [areaSession, setAreaSession] = React.useState<AreaSession | null>(null);
  const [areaPicture, setAreaPicture] = React.useState<{ id: string; at: PictureIn } | null>(null);
  const areaClip = areaSession?.clipId ?? maskSession?.picture;
  React.useEffect(() => {
    if (!areaClip) return;
    let gone = false;
    void ask<PictureIn>('pictureIn', { id: areaClip }).then((at) => { if (!gone && at) setAreaPicture({ id: areaClip, at }); });
    return () => { gone = true; };
  }, [areaClip, doc, ask]);
  const cropRef = React.useRef<CropSession | null>(null);
  const cropPaint = React.useMemo(() => new Latest<{ clip: string; css: string | null }>(async (a) => { await ask('look', a); }), [ask]);
  /* another load of the film shown: the looks shown on the old one, not kept yet (the inspector's, a crop's), shown on it */
  reshowRef.current = () => {
    const live = lookLiveRef.current;
    const at = live ? parseFilmDocLoc(live.clipLoc) : null;
    const id = at ? docRef.current?.tracks[at.track]?.clips[at.clip]?.id : undefined;
    if (live && id && liveLookStands(docRef.current, live)) void ask('look', { clip: id, css: live.css });
    const crop = cropRef.current;
    if (crop) cropPaint.push({ clip: crop.clipId, css: cropPreviewCss(crop.css0, crop.pos0, crop.pos, crop.flip) });
  };
  const setCrop = (next: CropSession | null) => {
    cropRef.current = next;
    setCroppingState(next);
    if (next) cropPaint.push({ clip: next.clipId, css: cropPreviewCss(next.css0, next.pos0, next.pos, next.flip) });
  };
  const cropDrag = React.useRef<{ kind: 'move' | 'scale' | 'stretch'; handle: FramePivot; start: { x: number; y: number }; rect0: Rect; pos0: [number, number] } | null>(null);

  const startCrop = (): boolean => {
    const held = pickedRef.current?.element;
    const t = heldNow()?.t;
    if (!onEditClip || cropRef.current || gestureRef.current || !held?.isMgOuter || held.clipKind !== 'video' || !held.clipLoc || !held.clipId || !held.mgBox || !t || lockedClip(held.clipLoc)) return false;
    const at = parseFilmDocLoc(held.clipLoc);
    const clip = at ? docRef.current.tracks[at.track]?.clips[at.clip] : undefined;
    if (!clip) return false;
    const look = spansRef.current.find((sp) => sp.id === clip.id)?.look;
    const css0 = clip.style ?? '';
    const clipPath = declared(css0, 'clip-path') ?? look?.clip;
    const own = cropOf(clipPath);
    /* a clip-path of another shape is the clip's own CSS (the inspector's Custom CSS): an inset is not put over it */
    if (!own) return false;
    /* the crop and the picture's place in its box as they are seen; kept, they are written as the clip's own */
    const flip = flipWays(declared(css0, '--of-flip'));
    const crop0 = flippedCrop(own, flip);
    if (clipNudge.current) flushClipNudge();
    const size = mgSize(t, held.mgBox);
    const pos0 = flippedFraming(positionOf(declared(css0, 'object-position') ?? look?.position) ?? [50, 50], flip);
    setHover(null);
    setMeasure(null);
    setCrop({
      clipLoc: held.clipLoc,
      clipId: held.clipId,
      t,
      box: held.mgBox,
      size,
      css0,
      fit: declared(css0, 'object-fit') ?? look?.fit ?? 'contain',
      /* the crop's corners: the clip's own radius, else its inset's, else the film's CSS's */
      radius: pxOf(declared(css0, 'border-radius')) ?? roundOf(clipPath) ?? pxOf(look?.radius) ?? 0,
      flip,
      crop0,
      pos0,
      rect: cropRect(crop0, size.w, size.h),
      pos: pos0,
      aspect: 'free',
    });
    return true;
  };
  /** Kept (Enter, Done, a press elsewhere): written once, one undo step; or given up (Esc, Cancel). */
  const finishCrop = (keep: boolean) => {
    const s = cropRef.current;
    if (!s) return;
    cropRef.current = null;
    setCroppingState(null);
    cropDrag.current = null;
    setDragging(false);
    setHint(null);
    const css = keep && onEditClip
      ? croppedCss(s.css0, { crop: s.crop0, position: s.pos0 }, { crop: cropOfRect(s.rect, s.size.w, s.size.h), position: s.pos }, s.radius, s.flip)
      : null;
    if (css == null || !onEditClip) { cropPaint.push({ clip: s.clipId, css: null }); return; }
    /* the preview stays until film.html has the crop (the film then wears it): put back first, the old one would flash */
    void cropPaint.idle()
      .then(() => onEditClip([{ loc: s.clipLoc, prop: 'style', value: css || null }]))
      .then((failed) => { if (failed) cropPaint.push({ clip: s.clipId, css: null }); });
  };
  const setCropAspect = (aspect: CropAspect) => {
    const s = cropRef.current;
    if (!s) return;
    const ratio = aspectRatio(aspect, s.box);
    setCrop({ ...s, aspect, rect: ratio ? fitAspect(s.rect, ratio, s.size.w, s.size.h) : s.rect });
  };
  /** One step of a crop drag (`p` overlay px): the hand's way turned back into the box's own axes. */
  const stepCrop = (p: { x: number; y: number }, shift: boolean) => {
    const s = cropRef.current;
    const d = cropDrag.current;
    if (!s || !d) return;
    const vs = viewScaleNow();
    const dx = p.x / vs - d.start.x;
    const dy = p.y / vs - d.start.y;
    const rad = (-(s.t.rotate || 0) * Math.PI) / 180;
    const way = { x: dx * Math.cos(rad) - dy * Math.sin(rad), y: dx * Math.sin(rad) + dy * Math.cos(rad) };
    if (d.kind === 'move') {
      const panned = pannedCrop(d.rect0, d.pos0, way, s.size, s.box, s.fit);
      setCrop({ ...s, rect: panned.rect, pos: panned.position });
      return;
    }
    /* a ratio picked holds; with Free, Shift keeps the crop's proportions at the press */
    const ratio = aspectRatio(s.aspect, s.box) ?? (shift ? d.rect0.w / d.rect0.h : null);
    const rect = draggedCrop(d.rect0, d.handle, way, s.size, ratio);
    setCrop({ ...s, rect });
    setHint({ x: p.x, y: p.y, text: `${Math.round(rect.w)} × ${Math.round(rect.h)}` });
  };
  /* the clip let go (another selected, or none): a crop being drawn is kept, as a click elsewhere keeps it; and a nudge
     not written yet is written */
  const heldClipLoc = picked?.element?.isMgOuter ? picked.element.clipLoc ?? null : null;
  React.useEffect(() => () => {
    if (clipNudge.current) flushClipNudge();
    if (cropRef.current) finishCrop(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heldClipLoc]);

  const startCropRef = React.useRef(startCrop);
  startCropRef.current = startCrop;

  /* ── Alt held: distances from the thing in hand to what the pointer is over ── */
  const [measure, setMeasure] = React.useState<{ lines: MeasureLine[]; other: Rect | null } | null>(null);
  const altHeld = React.useRef(false);
  /** The thing in hand's box (stage px): a whole clip's shown part, a layer's drawn box, several layers' union. */
  const selectionBox = (): Rect | null => {
    const held = pickedRef.current;
    if (!held) return null;
    const el = held.element;
    const t = liveTRef.current ?? el?.transform;
    if (el?.isMgOuter && el.mgBox && el.clipLoc && t) return frameAabb(visibleFrame(t, el.mgBox, infoOf(el.clipLoc)?.crop ?? NO_CROP));
    const r = held.layer?.rect ?? held.rect;
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  };
  const selectionBoxRef = React.useRef(selectionBox);
  selectionBoxRef.current = selectionBox;
  const shownBoxOfRef = React.useRef(shownBoxOf);
  shownBoxOfRef.current = shownBoxOf;
  const measureQueue = React.useMemo(() => new Latest<{ x: number; y: number }>(async (p) => {
    const held = pickedRef.current;
    const mine = selectionBoxRef.current();
    if (!held || !mine) { setMeasure(null); return; }
    /* the layer under the pointer, else the clip; the thing in hand itself (or its own clip) measures to the stage */
    const own = new Set([held.element?.clipId, ...(multiRef.current ?? []).map((i) => i.element.clipId)]);
    const ownLayers = new Set([held.layer?.handle, ...(multiRef.current ?? []).map((i) => i.layer.handle)]);
    const layer = await ask<StageOutline>('hit', { ...p, from: null });
    let other: Rect | null = null;
    if (layer) {
      if (!ownLayers.has(layer.handle)) other = { x: layer.rect.left, y: layer.rect.top, w: layer.rect.width, h: layer.rect.height };
    } else {
      const id = await ask<string>('clipAt', p);
      const list = id && !own.has(id) ? await ask<{ id: string; x: number; y: number; w: number; h: number }[]>('clips') : null;
      const clip = list?.find((c) => c.id === id);
      if (clip) other = shownBoxOfRef.current(clip);
    }
    if (!altHeld.current || pickedRef.current !== held) return;
    setMeasure({ lines: measureGaps(mine, other ?? { x: 0, y: 0, w: stage.w, h: stage.h }), other });
  }), [ask, stage]);
  /** Measured only with nothing being dragged, drawn or cropped. */
  const measureAt = (p: { x: number; y: number } | null) => {
    const busy = gestureRef.current || layerDrag.current || multiDrag.current || layersPull.current || draftRef.current || cropRef.current || textEdit.current;
    if (!p || !pickedRef.current || busy) {
      altHeld.current = false;
      setMeasure(null);
      return;
    }
    altHeld.current = true;
    const vs = viewScaleNow();
    measureQueue.push({ x: p.x / vs, y: p.y / vs });
  };
  const measureAtRef = React.useRef(measureAt);
  measureAtRef.current = measureAt;
  /* Alt pressed or let go with the pointer resting on the picture sends no pointer move */
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (previewRef.current?.frame?.()?.closest('[inert]')) return;
      if (e.key === 'Alt') measureAtRef.current(e.type === 'keydown' ? pointerAt.current : null);
    };
    const off = () => measureAtRef.current(null);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', off);
    };
  }, []);

  /* ── geometry for the inspector ── */
  const lastGeometry = React.useRef('');
  const reportGeometry = (g: StageGeometry | null) => {
    const key = g ? JSON.stringify(g) : '';
    if (key === lastGeometry.current) return;
    lastGeometry.current = key;
    onGeometry?.(g);
  };
  /* unmounted (full screen, read only): the inspector must not keep showing the last numbers */
  const onGeometryRef = React.useRef(onGeometry);
  onGeometryRef.current = onGeometry;
  React.useEffect(() => () => { onGeometryRef.current?.(null); }, []);

  /* ── the film's box inside this overlay, and re-measuring when it changes size ── */
  const syncFilmOffset = React.useCallback(() => {
    const hostR = host.current?.getBoundingClientRect();
    const frameR = previewRef.current?.frame?.()?.getBoundingClientRect();
    if (!hostR || !frameR || !(frameR.width > 0)) return;
    const next = { left: frameR.left - hostR.left, top: frameR.top - hostR.top, width: frameR.width, height: frameR.height };
    setFilmOffset((cur) => (cur.left === next.left && cur.top === next.top && cur.width === next.width && cur.height === next.height ? cur : next));
  }, [previewRef]);
  const syncFilmOffsetRef = React.useRef(syncFilmOffset);
  syncFilmOffsetRef.current = syncFilmOffset;
  React.useLayoutEffect(() => {
    syncFilmOffset();
    let settle: ReturnType<typeof setTimeout> | null = null;
    const onResize = () => {
      setHover(null);
      syncFilmOffset();
      syncGeomSoon();
      if (settle) clearTimeout(settle);
      settle = setTimeout(() => { settle = null; syncFilmOffset(); syncGeomSoon(); }, 180);
    };
    const ro = new ResizeObserver(onResize);
    if (host.current) ro.observe(host.current);
    const frame = previewRef.current?.frame?.();
    if (frame) ro.observe(frame);
    window.addEventListener('resize', onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', onResize);
      if (settle) clearTimeout(settle);
    };
  }, [previewRef, syncFilmOffset, syncGeomSoon]);

  /* ── context menu, double click ── */
  const [menu, setMenu] = React.useState<{ x: number; y: number; items: readonly ContextMenuEntry[] } | null>(null);
  /** The menu's entries, then Show… / Unlock…, opened at a point on screen. */
  const openMenuAt = (at: { x: number; y: number }, items: readonly ContextMenuEntry[]) => {
    const recovery = recoveryMenu?.() ?? [];
    const combined: readonly ContextMenuEntry[] = recovery.length
      ? [...items, ...(items.length ? [{ id: 'recovery-separator', separator: true as const }] : []), ...recovery]
      : items;
    if (combined.length) setMenu({ x: at.x, y: at.y, items: combined });
  };
  /**
   * The menu of what is in hand (several layers, a layer, a whole clip), opened at `p` (overlay px): the right-click's,
   * here or on a row of the Layers panel. A delete leaves no frame behind (the thing is gone).
   */
  const heldMenu = (p: { x: number; y: number }): readonly ContextMenuEntry[] => {
    if (!menuFor) return [];
    const dropOnDelete = (items: readonly ContextMenuEntry[]) => items.map((entry) => ('label' in entry && entry.id === 'delete' && entry.onSelect
      ? { ...entry, onSelect: () => { entry.onSelect!(); dropPick(); } }
      : entry));
    const many = multiRef.current;
    if (many) {
      return dropOnDelete(menuFor(many[0]!.element, {
        arrange: null,
        at: p,
        multi: many.map((i) => i.element),
        align: (edge) => alignMany(edge),
        ...(many.length >= 3 && onTransformLayers ? { distribute: distributeMany } : {}),
      }));
    }
    const held = pickedRef.current;
    const element = held?.element;
    if (!element) return [];
    const layer = held.layer;
    const whole = element.kind === 'clip' || element.isMgOuter;
    return dropOnDelete(menuFor(element, {
      locked: Boolean(layer?.locked),
      ...(element.text && onEditTextInline && layer ? { editText: () => { startTextEditRef.current(); } } : {}),
      ...(whole && element.clipKind === 'video' && onEditClip ? { crop: () => { startCrop(); } } : {}),
      ...(whole && onStartMask && element.clipLoc ? { mask: maskEntries(element, onStartMask) } : {}),
      arrange: layer ? arrangeOf(layer.handle) : null,
      at: p,
    }));
  };
  /** A whole clip's Mask shapes, the one it has now checked. */
  const maskEntries = (element: StageElement, start: NonNullable<FilmStageSelectProps['onStartMask']>): ContextMenuEntry[] => {
    const clipLoc = element.clipLoc!;
    const at = parseFilmDocLoc(clipLoc);
    const style = at ? docRef.current.tracks[at.track]?.clips[at.clip]?.style ?? '' : '';
    const now = maskOf(declared(style, 'mask-image'), declared(style, 'mask-composite'), element.mgBox ?? null);
    const shapeNow = now === undefined ? 'none' : now?.shape ?? null;
    return (['none', ...MASK_SHAPES] as const).map((shape) => ({
      id: `mask-${shape}`,
      label: t(`plugin.cut.inspector.maskShapes.${shape}`),
      icon: <MaskGlyph shape={shape} />,
      checked: shape === shapeNow,
      onSelect: () => start(shape, clipLoc),
    }));
  };
  /* the Layers panel's right-click (FilmStageControl.openMenu): taken in hand, then this menu, as on the picture */
  const openMenuFor = (target: { clipLoc: string; loc?: string }, at: { x: number; y: number }) => {
    if (!menuFor) return;
    const p = local({ clientX: at.x, clientY: at.y });
    const token = ++pressSeq.current;
    if (target.loc == null) {
      const info = infoOf(target.clipLoc);
      if (!info || !shownNow(info.id)) return;
      commitHit(describeClip(info, stage));
      openMenuAt(at, heldMenu(p));
      return;
    }
    const placed = parseFilmDocLoc(target.clipLoc);
    const clipId = placed ? docRef.current.tracks[placed.track]?.clips[placed.clip]?.id : undefined;
    if (!clipId) return;
    void ask<StageLayer>('layer', { clip: clipId, loc: target.loc, any: true }).then((layer) => {
      if (!layer || token !== pressSeq.current) return;
      setHover(null);
      commitHit(hitOf(layer));
      openMenuAt(at, heldMenu(p));
    });
  };
  const openMenuForRef = React.useRef(openMenuFor);
  openMenuForRef.current = openMenuFor;
  const onStageContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!menuFor) return;
    const at = { x: e.clientX, y: e.clientY };
    const openMenu = (items: readonly ContextMenuEntry[]) => openMenuAt(at, items);
    const p = local(e);
    const vs = viewScaleNow();
    /* several selected, right-click inside their box: the menu is about them */
    const many = multiRef.current;
    const box0 = pickedRef.current?.rect;
    if (many && box0 && insideBox(scaleBox(box0, vs), p.x, p.y)) {
      openMenu(heldMenu(p));
      return;
    }
    const token = ++pressSeq.current;
    const forHeld = () => openMenu(heldMenu(p));
    /* inside what is in hand: that; elsewhere select what is under the pointer first (locked ones too: to unlock) */
    const held = pickedRef.current;
    if (held?.element && insideBox(scaleBox(held.rect, vs), p.x, p.y)) { forHeld(); return; }
    void ask<StageLayer>('hit', { x: p.x / vs, y: p.y / vs, includeLocked: true, from: held?.layer?.handle ?? null, detail: true }).then((layer) => {
      if (token !== pressSeq.current) return;
      if (!layer) { openMenu([]); return; }
      commitHit(hitOf(layer));
      forHeld();
    });
  };

  const onStageDoubleClick = (e: React.MouseEvent) => {
    const p = local(e);
    const vs = viewScaleNow();
    const held = pickedRef.current;
    e.stopPropagation();
    /* marking, two presses in a row are no more than that: nothing is typed into or cropped */
    if (marking && !cropRef.current) return;
    /* two Shift-clicks in a row: each one added or took away (the second is not cut short), and nothing is typed into */
    if (e.shiftKey && !cropRef.current) return;
    const token = ++pressSeq.current;
    /* where the double-click began, in the film's own pixels: its first click can open the inspector, and the picture
       shrinks under the hand before the second — taken where the second landed on screen, it typed in another line */
    const first = doubleClickAim(pressesRef.current, e.timeStamp);
    const at = first ? { x: first.x, y: first.y } : { x: p.x / vs, y: p.y / vs };
    const inside = held && insideBox(held.rect, at.x, at.y);
    /* cropping, a double-click keeps the crop; on the video or still in hand, it starts one */
    if (cropRef.current) { finishCrop(true); return; }
    const outer = held?.element;
    const t = liveTRef.current ?? outer?.transform;
    if (outer?.isMgOuter && outer.mgBox && outer.clipLoc && t
      && insideFrame(visibleFrame(t, outer.mgBox, infoOf(outer.clipLoc)?.crop ?? NO_CROP), at.x, at.y) && startCrop()) return;
    void (async () => {
      /* double-click a group: go in, selecting the layer under the pointer (a group in it: one level). Double-click
         that to type. */
      if (inside && held?.layer?.group) {
        const layer = await ask<StageLayer>('hit', { ...at, from: held.layer.handle, enter: true, detail: true });
        if (token !== pressSeq.current) return;
        if (layer && layer.handle !== held.layer.handle) { commitHit(hitOf(layer)); return; }
      }
      if (!inside || !held?.element?.text) {
        const layer = await ask<StageLayer>('hit', { ...at, from: held?.layer?.handle ?? null, detail: true });
        if (token !== pressSeq.current || !layer) return;
        /* not words (a shape, a picture, a group): gone into, that layer taken in hand */
        if (!layer.text) { if (layer.handle !== held?.layer?.handle) commitHit(layerHit(layer)); return; }
        /* a line of words: typed in at once, its whole clip staying in hand */
        if (isTextClipId(layer.clip)) { startTextEditRef.current({ element: elementOf(layer), layer }); return; }
        commitHit(layerHit(layer));
      }
      startTextEditRef.current();
    })();
  };

  /* ── during playback: the pointer stands still and the picture moves under it ── */
  const flushMove = (): void => {
    moveRaf.current = 0;
    const at = moveAt.current;
    const r = filmRect();
    if (!at || !r) return;
    const x = at.cx - r.left;
    const y = at.cy - r.top;
    const vs = r.width / stage.w;
    if (gestureRef.current) {
      applyMgGesture({ x: x / vs, y: y / vs }, Boolean(at.shift), Boolean(at.alt));
      return;
    }
    if (draftRef.current) {
      const d = draftRef.current = { ...draftRef.current, x2: x, y2: y };
      setDraft(d);
      const area = { x: Math.min(d.x1, d.x2) / vs, y: Math.min(d.y1, d.y2) / vs, w: Math.abs(d.x2 - d.x1) / vs, h: Math.abs(d.y2 - d.y1) / vs };
      const open = area.w >= MARQUEE_MIN_PX && area.h >= MARQUEE_MIN_PX;
      /* a box pulled open from the dark around the picture: the film stops now (see pressDown) */
      if (open && pauseWhenOpen.current) { pauseWhenOpen.current = false; onPause?.(); }
      marqueeQueue.push(open ? area : null);
      return;
    }
    /* with a clip in hand too: what is in it and around it is still found (its own outline is its frame) */
    if (textEdit.current) return;
    hoverQueue.push({ x: x / vs, y: y / vs, from: pickedRef.current?.layer?.handle ?? null });
  };
  const flushMoveRef = React.useRef(flushMove);
  flushMoveRef.current = flushMove;
  React.useEffect(() => {
    if (!playing) return undefined;
    const timer = window.setInterval(() => {
      if (moveAt.current && !gestureRef.current && !draftRef.current) flushMoveRef.current();
      if (pickedRef.current) syncQueue.push(0);
    }, 80);
    return () => window.clearInterval(timer);
  }, [playing, syncQueue]);

  /* ── what is drawn ── */
  /* Draw at the same scale as the offset measured by the resize observer. Reading
     the frame rect during every render forces layout while the timeline is changing. */
  const vsNow = filmOffset.width > 0 ? filmOffset.width / stage.w : viewScaleNow();
  const heldT = liveT ?? picked?.element?.transform ?? null;
  /* a whole clip is held by the part of it that shows */
  const heldCrop = picked?.element?.isMgOuter && picked.element.clipLoc ? infoOf(picked.element.clipLoc)?.crop ?? NO_CROP : NO_CROP;
  const mgFrame: FrameGeometry | null = onEditClip && picked?.element?.isMgOuter && heldT && picked.element.mgBox && !lockedClip(picked.element.clipLoc)
    ? scaleFrame(visibleFrame(heldT, picked.element.mgBox, heldCrop), vsNow)
    : null;
  /* a group only moves: it fills the stage, so scaling or turning it would go about the stage's middle */
  const heldLayer = picked?.layer;
  const layerFrame: FrameGeometry | null = !mgFrame && picked?.element && layerMovable(heldLayer, picked.element)
    && editingText == null && !heldLayer.group
    ? scaleFrame(heldLayer.frame, vsNow)
    : null;
  /* the mask is drawn in the whole box (a crop does not move it); its handles stand in for the frame's meanwhile */
  const maskTarget = maskSession?.target;
  const maskWhole: FrameGeometry | null = !maskTarget || cropping || editingText != null || !picked?.element ? null
    : maskTarget.kind === 'clip'
      ? (mgFrame && heldT && picked.element.mgBox && picked.element.clipLoc === maskTarget.clipLoc
        ? scaleFrame(visibleFrame(heldT, picked.element.mgBox, NO_CROP), vsNow) : null)
      : (heldLayer && !heldLayer.group && !multi && picked.element.loc === maskTarget.loc ? scaleFrame(heldLayer.frame, vsNow) : null);
  /* a mask of the clip's own picture: where that is in the box, once the preview has said */
  const maskPicture = maskSession?.picture;
  const maskBox = !maskPicture || !maskWhole ? maskWhole : areaPicture?.id === maskPicture ? pictureFrame(maskWhole, areaPicture.at) : null;
  const areaBox: FrameGeometry | null = !maskBox && areaSession && !cropping && editingText == null && mgFrame && heldT && picked?.element?.mgBox && picked.element.clipLoc === areaSession.clipLoc
    ? scaleFrame(visibleFrame(heldT, picked.element.mgBox, NO_CROP), vsNow) : null;
  const outline = (f: FrameGeometry) => (
    <Box rect={{ left: f.cx - f.w / 2, top: f.cy - f.h / 2, width: f.w, height: f.h }} frame={f} tone="hover" />
  );
  const sizeLabel = (f: FrameGeometry) => `${Math.round(f.w / vsNow)} × ${Math.round(f.h / vsNow)}`;
  const stageBounds = { w: stage.w * vsNow, h: stage.h * vsNow };
  React.useEffect(() => {
    if (!picked) { reportGeometry(null); return; }
    /* 1920 measured through a 418px-wide preview comes back as 1919.9: within 0.15 of a whole number is that number */
    const round = (v: number) => {
      const whole = Math.round(v);
      return Math.abs(v - whole) < 0.15 ? whole : Math.round(v * 10) / 10;
    };
    if (picked && multi) {
      /* none of them in the picture now (see syncPick): nothing to show numbers of */
      if (!drawnItems(multi).length) { reportGeometry(null); return; }
      reportGeometry({
        kind: 'group',
        loc: null,
        x: round(picked.rect.left),
        y: round(picked.rect.top),
        w: round(picked.rect.width),
        h: round(picked.rect.height),
        r: 0,
        unit: 1,
        group: { n: drawnItems(multi).length, kinds: [...new Set(drawnItems(multi).map((i) => i.layer.kind))], elements: drawnItems(multi).map((i) => i.element) },
        stage,
      });
      return;
    }
    if (!picked.element) { reportGeometry(null); return; }
    if (mgFrame && heldT && picked.element.mgBox) {
      /* its own box, under what its keyframes do to it (the inspector's Transform shows those) */
      const own = picked.element.clipId ? unposed(heldT, picked.element.mgBox, poseOfRef.current?.(picked.element.clipId) ?? null) : heldT;
      const size = mgSize(own, picked.element.mgBox);
      reportGeometry({
        kind: 'clip',
        loc: picked.element.clipLoc ?? null,
        x: round((picked.element.mgBox.x ?? 0) + own.x),
        y: round((picked.element.mgBox.y ?? 0) + own.y),
        w: round(size.w),
        h: round(size.h),
        r: round(own.rotate || 0),
        unit: 1,
        box: picked.element.mgBox,
        stage,
      });
      return;
    }
    const layer = picked.layer;
    if (!layer) { reportGeometry(null); return; }
    const f = layer.frame;
    reportGeometry({
      kind: 'layer',
      loc: picked.element.loc,
      x: round(f.cx - f.w / 2),
      y: round(f.cy - f.h / 2),
      w: round(f.w),
      h: round(f.h),
      /* its own angle: what the inspector types is what the override says, without its parents' (see parentR) */
      r: round(f.r - layer.geo.around),
      parentR: round(layer.geo.parentR),
      unit: 1 / (layer.geo.k || 1),
      stage,
    });
  });

  /** A region drawn: flashed at once, then handed on with the clips and words the film finds in it. */
  const pointAt = async (box: StageBox) => {
    showFlash(box);
    const [clips, layers] = await Promise.all([
      ask<{ id: string; visible: boolean; x: number; y: number; w: number; h: number }[]>('clips'),
      ask<StageLayer[]>('box', { ...box, all: true }),
    ]);
    onRegion?.({ box, clipIds: regionClipIds(clips ?? [], box), texts: regionTexts(layers ?? []) });
  };

  const endPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    if (moveRaf.current) {
      cancelAnimationFrame(moveRaf.current);
      moveRaf.current = 0;
    }
    if (cropDrag.current) {
      e.stopPropagation();
      if (e.type === 'pointerup') stepCrop(local(e), e.shiftKey);
      cropDrag.current = null;
      setDragging(false);
      setHint(null);
      return;
    }
    const vs = viewScaleNow();
    const region = regionDraftRef.current;
    if (region) {
      regionDraftRef.current = null;
      setRegionDraft(null);
      e.stopPropagation();
      /* only a release draws it: a cancelled gesture (the system took the pointer) points at nothing */
      const p = local(e);
      const box = e.type === 'pointerup' ? regionBox({ ...region, x2: p.x, y2: p.y }, vs, stage) : null;
      if (box) { setMarked(true); void pointAt(box); }
      return;
    }
    const cd = clipsDrag.current;
    if (cd) {
      clipsDrag.current = null;
      e.stopPropagation();
      setDragging(false);
      if (!cd.moved) {
        setGroupTurn(null);
        /* not pulled: a click on one of them takes that one alone */
        const p = local(e);
        const token = ++pressSeq.current;
        void ask<string>('clipAt', { x: p.x / vs, y: p.y / vs }).then((id) => {
          if (token !== pressSeq.current) return;
          const loc = id ? clipLocOf(docRef.current, id) : undefined;
          const info = loc ? infoOf(loc) : null;
          if (info) commitHit(describeClip(info, stage));
        });
        return;
      }
      const moved = cd.items.map((it) => ({ ...it, t: groupDragged(cd, it.t0, it.box) }));
      setGroupTurn(null);
      /* the outlines stay where they were let go (film.html follows a moment later) */
      setLinkedMarks((marks) => marks.map((m) => moved.find((it) => it.loc === m.loc) ? { ...m, t: moved.find((it) => it.loc === m.loc)!.t } : m));
      setClipsMoved(null);
      void clipsPlace.idle().then(() => onEditClip?.(moved.map((it) => ({ loc: it.loc, prop: 'box' as const, value: boxOut(it.loc, it.t, it.box) })))).then((failed) => {
        if (!failed) return;
        clipsPlace.push(cd.items.map((it) => ({ clip: it.id, box: null })));
        setLinkedMarks((marks) => marks.map((m) => cd.items.find((it) => it.loc === m.loc) ? { ...m, t: cd.items.find((it) => it.loc === m.loc)!.t0 } : m));
      });
      return;
    }
    const lp = layersPull.current;
    if (lp) {
      layersPull.current = null;
      e.stopPropagation();
      setDragging(false);
      setLayersTurn(null);
      if (!lp.moved) return;
      void multiPaint.idle().then(() => onTransformLayers?.(lp.items.map((it) => ({ element: it.element, g: it.now }))));
      return;
    }
    const md = multiDrag.current;
    if (md) {
      multiDrag.current = null;
      e.stopPropagation();
      setDragging(false);
      if (md.moved) {
        void multiPaint.idle().then(() => onTransformLayers?.(md.items.map((it) => ({ element: it.element, g: it.now }))));
        return;
      }
      /* not pulled open: a click on one of them selects that one */
      const p = local(e);
      const token = ++pressSeq.current;
      void ask<StageLayer>('hit', { x: p.x / vs, y: p.y / vs, detail: true }).then((layer) => {
        if (layer && token === pressSeq.current) commitHit(hitOf(layer));
      });
      return;
    }
    const drag = layerDrag.current;
    if (drag) {
      if (layerRaf.current) {
        cancelAnimationFrame(layerRaf.current);
        layerRaf.current = 0;
        const at = layerMoveAt.current;
        layerMoveAt.current = null;
        if (at) stepLayerGesture(at.p, at.mods);
      }
      layerDrag.current = null;
      e.stopPropagation();
      if (drag.moved) {
        setDragging(false);
        setHint(null);
        setLiveGuides(NO_GUIDES);
        /* written as drawn: after the last step's answer (a scale's offset is the film's to work out) */
        void layerPaint.idle().then(() => commitLayer(drag.element, drag.layer, drag.base, drag.now));
        return;
      }
      /* not pulled open: a click; select what was clicked (most often itself) */
      const p = local(e);
      const token = ++pressSeq.current;
      void ask<StageLayer>('hit', { x: p.x / vs, y: p.y / vs, from: drag.layer.handle, detail: true }).then((layer) => {
        if (token !== pressSeq.current) return;
        commitHit(layer ? hitOf(layer) : null);
      });
      return;
    }
    if (gestureRef.current) {
      e.stopPropagation();
      const p = local(e);
      if (gestureRef.current.pendingClick) {
        /* a click on the clip in hand (a drag moves it): the layer of a page under the pointer is taken in hand, as
           a click in a selected frame selects what is in it; else the top clip there */
        const g = gestureRef.current;
        gestureRef.current = null;
        liveTRef.current = null;
        liveBoxRef.current = null;
        setLiveT(null);
        const at = g.hit ?? p;
        const token = ++pressSeq.current;
        void (async () => {
          const layer = await ask<StageLayer>('hit', { x: at.x / vs, y: at.y / vs, detail: true });
          if (token !== pressSeq.current) return;
          if (layer) { setHover(null); commitHit(hitOf(layer)); return; }
          const id = await ask<string>('clipAt', { x: at.x / vs, y: at.y / vs });
          if (token !== pressSeq.current) return;
          const loc = id ? clipLocOf(docRef.current, id) : undefined;
          const info = loc ? infoOf(loc) : null;
          commitHit(info ? describeClip(info, stage) : null);
        })();
        return;
      }
      applyMgGesture({ x: p.x / vs, y: p.y / vs }, e.shiftKey, e.altKey);
      endMgGesture();
      return;
    }
    const start = draftRef.current;
    if (!start) return;
    pauseWhenOpen.current = false;
    e.stopPropagation();
    const p = local(e);
    const box = { left: Math.min(start.x1, p.x), top: Math.min(start.y1, p.y), width: Math.abs(p.x - start.x1), height: Math.abs(p.y - start.y1) };
    draftRef.current = null;
    setDraft(null);
    const shift = e.shiftKey;
    const alt = e.altKey;
    const base = shiftBase.current;
    shiftBase.current = null;
    const cycle = alt ? cycleFrom.current : null;
    const from = pressedFrom.current;
    cycleFrom.current = null;
    pressedFrom.current = null;
    const token = pressSeq.current;
    void (async () => {
      /* the press was on a clip selected on the timeline: not a click elsewhere, nothing happens */
      if (!(await pressGo.current)) return;
      if (token !== pressSeq.current) return;
      /* the threshold is in stage px: the same gesture is a click in a small window and in full screen alike */
      if (box.width / vs >= MARQUEE_MIN_PX && box.height / vs >= MARQUEE_MIN_PX) {
        const area = { x: box.left / vs, y: box.top / vs, w: box.width / vs, h: box.height / vs };
        /* clips wholly inside (a page, a video, a still, by the part on the canvas) are selected whole, each one the
           box goes around; Shift adds them to the clips selected */
        const clips = onSelectClips ? await (marqueeClips.current ?? ask<StageClipBox[]>('clips')) ?? [] : [];
        if (token !== pressSeq.current) return;
        const around = clipsInside(clips, area).map((c) => c.loc);
        if (around.length) {
          const locs = [...new Set([...(shift ? linkedLocs ?? [] : []), ...around])];
          setHover(null);
          if (locs.length === 1) {
            const info = infoOf(locs[0]!);
            commitHit(info ? describeClip(info, stage) : null);
          } else {
            dropPick();
            onSelectClips!(locs);
          }
          return;
        }
        /* else the outermost layers wholly inside (a box within a page: its layers); Shift adds them */
        const inside = await ask<StageLayer[]>('box', area) ?? [];
        if (token !== pressSeq.current) return;
        const prior = shift ? (base ?? []) : [];
        const all = [...prior, ...inside.filter((l) => !prior.some((b) => b.handle === l.handle))];
        if (all.length) selectMany(all);
        else commitHit(null);
        return;
      }
      /* not pulled open far enough: a click. A layer of a page is selected, else the clip; on nothing, nothing is */
      const layer = await ask<StageLayer>('hit', { x: p.x / vs, y: p.y / vs, cycleFrom: cycle, from, detail: true });
      if (token !== pressSeq.current) return;
      /* Shift-click adds to / takes from the selection */
      if (base && layer) {
        const has = base.some((b) => b.handle === layer.handle);
        setHover(null);
        selectMany(has ? base.filter((b) => b.handle !== layer.handle) : [...base, layer]);
        return;
      }
      if (layer) {
        setHover(null);
        commitHit(hitOf(layer));
        return;
      }
      /* no layer there: the clip under the pointer is taken in hand, as on the timeline (a page by its empty part: a
         page smaller than the canvas is moved and sized as a video is) */
      const id = !base && onEditClip ? await ask<string>('clipAt', { x: p.x / vs, y: p.y / vs }) : null;
      if (token !== pressSeq.current) return;
      const loc = id ? clipLocOf(docRef.current, id) : undefined;
      const info = loc ? infoOf(loc) : null;
      commitHit(info ? describeClip(info, stage) : null);
    })();
  };

  /** At the press: the layer in hand (Alt-click cycles from it; a click in a group picks inside it once entered). */
  const cycleFrom = React.useRef<number | null>(null);
  const pressedFrom = React.useRef<number | null>(null);
  const shiftBase = React.useRef<StageLayer[] | null>(null);
  /** Whether the press goes on (false: it was on a clip selected on the timeline, see the press). */
  const pressGo = React.useRef<Promise<boolean>>(Promise.resolve(true));

  const draftRect = draft
    ? { left: Math.min(draft.x1, draft.x2), top: Math.min(draft.y1, draft.y2), width: Math.abs(draft.x2 - draft.x1), height: Math.abs(draft.y2 - draft.y1) }
    : null;
  const linkedShown = linkedOutlines(linkedMarks, picked?.element?.kind === 'clip' ? picked.element.clipLoc : undefined, dragging);
  /* several clips selected: one frame around them all (it moves with them) */
  const groupMarks = clipsMoved ?? (linkedShown.length > 1 ? linkedShown : null);
  const groupStretch = Boolean(groupMarks?.every((m) => infoOf(m.loc)?.kind === 'video'));
  const groupBox = groupMarks ? unionRect(groupMarks.map((m) => clientOf(frameAabb(visibleFrame(m.t, m.box, infoOf(m.loc)?.crop ?? NO_CROP))))) : null;
  /* the clip of a pill hovered in the app's chat, where it is drawn now */
  const chatClip = chat?.clipLoc ? clipInfo(doc, spans, stage, chat.clipLoc, null, poseOfRef.current) : null;

  /* ── what is in hand, for the references made of it (FilmStageControl.picked) ── */
  const t = useT();
  const stageBoxOf = (r: ClientBox): StageBox => ({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) });
  const pickedItems = (): StagePick[] => {
    const many = multiRef.current;
    if (many) return drawnItems(many).map((it) => ({ element: it.element, box: stageBoxOf(it.layer.rect) }));
    const held = pickedRef.current;
    if (!held?.element) return [];
    const whole = held.element.kind === 'clip' || held.element.isMgOuter;
    return [{ element: held.element, box: whole ? null : stageBoxOf(held.layer?.rect ?? held.rect) }];
  };
  const pickedItemsRef = React.useRef(pickedItems);
  pickedItemsRef.current = pickedItems;

  /**
   * A press: on the picture, or on the dark around it (a marquee starts there too, so what sits
   * at an edge can be boxed whole). The moves and the release then come to the overlay, which holds the pointer.
   * `outside`: in the dark, where nothing can be clicked, only a box drawn: the film plays on until the box is pulled
   * open (a click there only lets the selection go).
   */
  const pauseWhenOpen = React.useRef(false);
  const pressDown = (e: PressEvent, outside = false) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      /* pause at the press, not the release: a clock still running would move the selection off under the hand */
      pauseWhenOpen.current = outside;
      /* paused, the playhead is told at once: a drag begun here starts from the frame it stopped on */
      if (!outside && onPause) { if (playing) flushSync(onPause); else onPause(); }
      const p = local(e);
      /* the first press of a double-click is kept: the second one lands where the picture has moved to */
      pressesRef.current = keepPress(pressesRef.current, { x: p.x / viewScaleNow(), y: p.y / viewScaleNow(), at: e.timeStamp });
      /* Mark on (a crop open is still cropped), or ⌘ held: a box to point at in the chat, whatever is under the press
         (nothing is selected or moved) */
      if (onRegion && (regionKeyHeld(e) || (marking && !cropRef.current))) {
        /* a box for the chat is meant at once, wherever it starts */
        if (outside) { pauseWhenOpen.current = false; onPause?.(); }
        host.current?.setPointerCapture(e.pointerId);
        regionDraftRef.current = { x1: p.x, y1: p.y, x2: p.x, y2: p.y };
        setRegionDraft(regionDraftRef.current);
        setHover(null);
        return;
      }
      measureAt(null);
      const vs = viewScaleNow();
      const stagePt = { x: p.x / vs, y: p.y / vs };
      const target = e.target as HTMLElement | null;
      /* cropping: the crop's handles move its edges, a press inside it pans; a press elsewhere keeps the crop */
      const crop = cropRef.current;
      if (crop) {
        const part = target?.closest('[data-crop-kind]');
        const kind = part?.getAttribute('data-crop-kind');
        if (kind === 'move' || kind === 'scale' || kind === 'stretch') {
          cropDrag.current = {
            kind,
            handle: HANDLE_AT[part?.getAttribute('data-crop-handle') ?? ''] ?? { hx: 0, hy: 0 },
            start: stagePt,
            rect0: crop.rect,
            pos0: crop.pos,
          };
          setDragging(true);
          host.current?.setPointerCapture(e.pointerId);
        } else {
          finishCrop(true);
        }
        return;
      }
      const handle = target?.closest('[data-mg-handle]:not([data-mg-kind="move"])') as HTMLElement | null;
      const moveClip = target?.closest('[data-mg-kind="move"]');
      const outer = pickedRef.current?.element, inHand = heldNow();
      const currentTarget = host.current!;
      const pointerId = e.pointerId;
      ++pressSeq.current;
      pressGo.current = Promise.resolve(true);
      const startGesture = (g: Omit<NonNullable<typeof gestureRef.current>, 'snapTargets'>) => {
        if (clipNudge.current) flushClipNudge();
        const gesture = { ...g, snapTargets: [{ x: 0, y: 0, w: stage.w, h: stage.h }] };
        gestureRef.current = gesture;
        /* counted once at the press, and only a move or a scale uses them: the stage first (it wins ties), then the
           part of each clip on screen now that shows */
        if (g.kind !== 'rotate') {
          void ask<{ id: string; visible: boolean; x: number; y: number; w: number; h: number }[]>('clips').then((list) => {
            if (gestureRef.current !== gesture || !list) return;
            gesture.snapTargets = [gesture.snapTargets[0]!, ...list.filter((c) => c.visible && c.id !== g.clipId).map(shownBoxOf)];
          });
        }
        liveTRef.current = g.origin;
        setLiveT(g.origin);
        /* a handle has no "maybe a click": pressed is dragging */
        if (!g.pendingClick) setDragging(true);
        currentTarget.setPointerCapture(pointerId);
      };
      const outerCrop = outer?.isMgOuter && outer.clipLoc ? infoOf(outer.clipLoc)?.crop ?? NO_CROP : NO_CROP;
      /* a video or still takes any proportions; a line of words is made wider or narrower (textSideways) */
      const stretchable = outer?.clipKind === 'video' || Boolean(outer?.clipId && isTextClipId(outer.clipId));
      if (onEditClip && handle && inHand && outer?.clipLoc && outer.clipId && !lockedClip(outer.clipLoc)) {
        const kind = handle.getAttribute('data-mg-kind');
        const at = HANDLE_AT[handle.getAttribute('data-mg-handle') ?? ''];
        startGesture({
          kind: kind === 'rotate' ? 'rotate' : 'scale',
          ...(kind !== 'rotate' && at ? { handle: at } : {}),
          stretchable,
          start: stagePt,
          origin: inHand.t,
          box: inHand.box,
          crop: outerCrop,
          clipLoc: outer.clipLoc,
          clipId: outer.clipId,
        });
        return;
      }
      /*
       * A press inside the clip in hand moves it. Only the clip in hand: if a press on any clip started a drag,
       * every drag would move something and the marquee would never happen (and a move is a real edit).
       */
      if (onEditClip && inHand && outer?.clipLoc && outer.clipId && !lockedClip(outer.clipLoc)
        && (moveClip || insideFrame(visibleFrame(inHand.t, inHand.box, outerCrop), stagePt.x, stagePt.y))) {
        startGesture({
          kind: 'move',
          stretchable,
          pendingClick: true,
          start: stagePt,
          origin: inHand.t,
          box: inHand.box,
          crop: outerCrop,
          clipLoc: outer.clipLoc,
          clipId: outer.clipId,
          hit: { x: p.x, y: p.y },
        });
        return;
      }
      /* a sticker or a line of words of the library (one thing: hitOf) under the press, not in hand yet: taken in hand
         and moved at once, as on the timeline (no first click to pick it); a click on it is still a click. Anything
         else under a press draws a marquee, so a press on a picture that fills the frame does not move it */
      const under = hoverRef.current?.clip;
      const underLoc = under && !e.shiftKey && onEditClip && isWholeClipId(under) ? clipLocOf(docRef.current, under) : undefined;
      const underInfo = underLoc && !lockedClip(underLoc) && (!outer?.isMgOuter || outer.clipLoc !== underLoc) ? infoOf(underLoc) : null;
      if (underLoc && underInfo?.box && insideFrame(visibleFrame(underInfo.t, underInfo.box, underInfo.crop), stagePt.x, stagePt.y)) {
        const hit = describeClip(underInfo, stage);
        const el = hit.element;
        if (el?.mgBox && el.transform && el.clipId) {
          setHover(null);
          commitHit(hit);
          startGesture({
            kind: 'move',
            stretchable: isTextClipId(el.clipId),
            pendingClick: true,
            start: stagePt,
            origin: el.transform,
            box: el.mgBox,
            crop: underInfo.crop,
            clipLoc: underLoc,
            clipId: el.clipId,
            hit: { x: p.x, y: p.y },
          });
          return;
        }
      }
      /* several clips selected: a press on one of them drags them all (Shift: a marquee
         that adds to them instead) */
      const linkedNow = linkedLocs ?? [];
      const groupHit = target?.closest('[data-group-kind]') as HTMLElement | null;
      if (linkedNow.length > 1 && groupBox && onEditClip && !e.shiftKey && !linkedNow.some((loc) => lockedClip(loc))
        && (groupHit || insideBox(groupBox, stagePt.x, stagePt.y))) {
        const items = linkedNow.flatMap((loc) => {
          const info = infoOf(loc);
          return info?.box ? [{ loc, id: info.id, t0: info.t, box: info.box }] : [];
        });
        const kind = groupHit?.getAttribute('data-group-kind');
        const handle = kind === 'scale' || kind === 'stretch' || kind === 'rotate' ? groupHit!.getAttribute('data-group-handle') : null;
        const g = groupBox;
        const mid = { x: g.left + g.width / 2, y: g.top + g.height / 2 };
        /* a corner or an edge's middle, on the side pulled (`far`: the opposite one, which stays) */
        const at = (h: string, far: boolean) => ({
          x: h.includes('e') || h.includes('w') ? g.left + (h.includes('e') !== far ? g.width : 0) : mid.x,
          y: h.includes('n') || h.includes('s') ? g.top + (h.includes('s') !== far ? g.height : 0) : mid.y,
        });
        const turning = kind === 'rotate';
        clipsDrag.current = {
          kind: turning ? 'rotate' : handle ? 'scale' : 'move', handle: turning ? null : handle,
          x: p.x, y: p.y, moved: false, items, dx: 0, dy: 0, kx: 1, ky: 1, turn: 0, box0: g,
          anchor: turning ? mid : handle ? at(handle, true) : { x: 0, y: 0 },
          from: handle && !turning ? at(handle, false) : { x: 0, y: 0 },
          a0: Math.atan2(stagePt.y - mid.y, stagePt.x - mid.x),
        };
        currentTarget.setPointerCapture(pointerId);
        return;
      }
      /* several selected: a press inside their box drags them all (Shift adds / takes away instead); its handles scale
         them or turn them together */
      /* (none of them in the picture now: nothing to take hold of) */
      const many = multiRef.current && drawnItems(multiRef.current).length ? multiRef.current : null;
      const held0 = pickedRef.current;
      const pullKind = groupHit?.getAttribute('data-group-kind');
      if (many && held0 && onTransformLayers && !many.some((it) => lockedClip(it.element.clipLoc)) && (pullKind === 'scale' || pullKind === 'stretch' || pullKind === 'rotate')) {
        const handle = pullKind === 'rotate' ? null : groupHit!.getAttribute('data-group-handle');
        const g = held0.rect;
        const mid = { x: g.left + g.width / 2, y: g.top + g.height / 2 };
        const at = (h: string, far: boolean) => ({
          x: h.includes('e') || h.includes('w') ? g.left + (h.includes('e') !== far ? g.width : 0) : mid.x,
          y: h.includes('n') || h.includes('s') ? g.top + (h.includes('s') !== far ? g.height : 0) : mid.y,
        });
        const items = multiItemsNow();
        layersPull.current = {
          kind: pullKind === 'rotate' ? 'rotate' : 'scale', handle,
          x: p.x, y: p.y, moved: false, items, centers: items.map((it) => ({ x: it.layer.frame.cx, y: it.layer.frame.cy })),
          dx: 0, dy: 0, kx: 1, ky: 1, turn: 0, box0: g,
          anchor: pullKind === 'rotate' ? mid : handle ? at(handle, true) : mid,
          from: handle ? at(handle, false) : { x: 0, y: 0 },
          a0: Math.atan2(stagePt.y - mid.y, stagePt.x - mid.x),
        };
        currentTarget.setPointerCapture(pointerId);
        return;
      }
      if (many && held0 && !e.shiftKey && onTransformLayers && !many.some((it) => lockedClip(it.element.clipLoc)) && insideBox(scaleBox(held0.rect, vs), p.x, p.y)) {
        multiDrag.current = { x: p.x, y: p.y, moved: false, rect0: held0.rect, items: multiItemsNow() };
        currentTarget.setPointerCapture(pointerId);
        return;
      }
      shiftBase.current = e.shiftKey ? selectedLayers() : null;
      /* the layer in hand: its handles scale / turn it, a press in its box moves it (Alt in its box is kept for
         cycling down) */
      const held = pickedRef.current;
      const heldLayer0 = held?.layer;
      const layerHandle = target?.closest('[data-layer-kind]') as HTMLElement | null;
      const layerKind = layerHandle?.getAttribute('data-layer-kind');
      if (held?.element && !pickLost && layerMovable(heldLayer0, held.element)) {
        const base = heldLayer0.geo.g;
        const frame0 = scaleFrame(heldLayer0.frame, vs);
        const aabb0 = scaleBox(heldLayer0.rect, vs);
        const inside = insideBox(scaleBox(held.rect, vs), p.x, p.y);
        /* Shift in its box: a click that takes it away, or a box that adds to it, as anywhere else (its handles still
           scale and turn it) */
        const kind = layerKind === 'scale' ? 'scale'
          : layerKind === 'stretch' ? 'stretch'
            : layerKind === 'rotate' ? 'rotate'
              : (layerKind === 'move' || inside) && !e.altKey && !e.shiftKey ? 'move' : null;
        const at = HANDLE_AT[layerHandle?.getAttribute('data-layer-handle') ?? ''] ?? { hx: 0, hy: 0 };
        if (kind) {
          if (nudge.current) flushNudge();
          const d: LayerDrag = {
            kind,
            hx: at.hx,
            hy: at.hy,
            x: p.x,
            y: p.y,
            base,
            frame0,
            aabb0,
            scale: heldLayer0.geo.k * vs,
            layer: heldLayer0,
            element: held.element,
            /* a handle drags at once; a press in the box may be a click until it goes 4px */
            moved: kind !== 'move',
            now: base,
            targets: [{ x: 0, y: 0, w: stage.w * vs, h: stage.h * vs }],
          };
          layerDrag.current = d;
          if (kind !== 'rotate') {
            void ask<{ x: number; y: number; w: number; h: number }[]>('snaps', { handle: heldLayer0.handle }).then((list) => {
              if (list && layerDrag.current === d) d.targets = list.map((r) => ({ x: r.x * vs, y: r.y * vs, w: r.w * vs, h: r.h * vs }));
            });
          }
          if (kind !== 'move') {
            setDragging(true);
            setHover(null);
          }
          currentTarget.setPointerCapture(pointerId);
          return;
        }
      }
      /* about to draw: the previous selection's box goes first (two boxes on screen would read as two selected); the
         inspector and the timeline keep it until the release says what is selected instead (or nothing), so the
         inspector goes from one layer to the next, not through the film's settings. A press on a clip selected on
         the timeline (several: no handles) is not a press elsewhere */
      cycleFrom.current = e.altKey ? pickedRef.current?.layer?.handle ?? null : null;
      pressedFrom.current = pickedRef.current?.layer?.handle ?? null;
      pressedInside.current = pickedRef.current?.layer?.clip ?? null;
      /* with Shift, what is selected stays drawn: the click or the box adds to it */
      const clearPrevious = () => {
        if (!shiftBase.current?.length) dropPick();
        setHover(null);
      };
      const linked = linkedLocs ?? [];
      if (linked.length) {
        pressGo.current = ask<string>('clipAt', stagePt).then((id) => {
          const loc = id ? clipLocOf(docRef.current, id) : undefined;
          if (loc && linked.includes(loc)) {
            draftRef.current = null;
            setDraft(null);
            return false;
          }
          clearPrevious();
          return true;
        });
      } else {
        clearPrevious();
      }
      /* a click or a marquee is decided at the release */
      currentTarget.setPointerCapture(pointerId);
      marqueeClips.current = onSelectClips ? ask<StageClipBox[]>('clips') : null;
      draftRef.current = { x1: p.x, y1: p.y, x2: p.x, y2: p.y };
      setDraft(draftRef.current);
  };
  const pressDownRef = React.useRef(pressDown);
  pressDownRef.current = pressDown;
  React.useEffect(() => {
    const area = host.current?.closest<HTMLElement>('[data-viewer-picture]');
    if (!area) return;
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (e.button !== 0 || !el || host.current?.contains(el) || el.closest(CONTROLS)) return;
      /* only the dark around the picture: what lies over the picture (the subtitles) has its own presses */
      const r = filmRect();
      if (r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return;
      pressDownRef.current(e, true);
    };
    area.addEventListener('pointerdown', onDown);
    return () => area.removeEventListener('pointerdown', onDown);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div
      ref={host}
      data-film-select
      /* it steps aside while the app takes a picture of the film for the chat (its frames and handles are not the film's) */
      data-capture-hide=""
      /* words typed in place or a crop open: a film loaded again behind the picture waits (ViewerZoom's busy); a mask
         is only while its knobs are held, as any drag */
      data-stage-busy={editingText != null || cropping ? '' : undefined}
      /* below the subtitles (z-5): they must get the pointer in their own box to be dragged */
      /* the cursor stays an arrow: text cursors over the size label would read as "this can be typed in" */
      className={`absolute inset-0 z-[4] cursor-default overflow-visible ${marking && !cropping ? '[&_*]:!cursor-crosshair' : ''}`}
      /* while typing in place the overlay steps aside: the pointer goes to the line (move the caret, select words) */
      style={{ touchAction: 'none', pointerEvents: editingText != null ? 'none' : undefined, ...(modAt || regionDraft || (marking && !cropping) ? { cursor: 'crosshair' } : {}) }}
      onDoubleClick={onStageDoubleClick}
      onContextMenu={onStageContextMenu}
      {...pictureDrag}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={pressDown}
      onPointerMove={(e) => {
        pointerAt.current = local(e);
        /* where the pointer is, through a drag too: once the drag is written, what is under it is asked again
           (rehoverRef), and the place it was pressed at would outline what the layer was dragged off */
        moveAt.current = { cx: e.clientX, cy: e.clientY, shift: e.shiftKey, alt: e.altKey };
        if (cropDrag.current) { stepCrop(local(e), e.shiftKey); return; }
        if (onRegion) {
          const p = local(e);
          const region = regionDraftRef.current;
          if (region) {
            regionDraftRef.current = { ...region, x2: p.x, y2: p.y };
            setRegionDraft(regionDraftRef.current);
            return;
          }
          const held = (regionKeyHeld(e) || (marking && !cropRef.current)) && !gestureRef.current && !layerDrag.current && !multiDrag.current && !layersPull.current && !draftRef.current;
          setModAt(held ? p : null);
          /* nothing is hovered while a box is to be drawn: what it takes in is not one layer */
          if (held) { setHover(null); return; }
        }
        /* Alt held with something in hand: measuring, not hovering */
        if (e.altKey && pickedRef.current && !gestureRef.current && !layerDrag.current && !multiDrag.current && !layersPull.current && !draftRef.current && !cropRef.current) {
          measureAt(local(e));
          setHover(null);
          return;
        }
        if (altHeld.current) measureAt(null);
        if (clipsDrag.current) {
          const d = clipsDrag.current;
          const p = local(e);
          const vs = viewScaleNow();
          if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) < 4) return;
          if (!d.moved) { d.moved = true; setDragging(true); setHover(null); }
          const at = { x: p.x / vs, y: p.y / vs };
          if (d.kind === 'move') {
            d.dx = (p.x - d.x) / vs;
            d.dy = (p.y - d.y) / vs;
          } else {
            /* a corner scales both ways alike (a page is never stretched); Shift turns in steps of 15° */
            pullGroup(d, at, e.shiftKey);
            if (d.kind === 'rotate') setGroupTurn({ box: d.box0, turn: d.turn });
          }
          const moved = d.items.map((it) => ({ loc: it.loc, box: it.box, t: groupDragged(d, it.t0, it.box) }));
          setClipsMoved(moved);
          clipsPlace.push(d.items.map((it, i) => ({ clip: it.id, box: boxOut(it.id, moved[i]!.t, it.box) })));
          return;
        }
        if (layersPull.current) {
          const d = layersPull.current;
          const p = local(e);
          const vs = viewScaleNow();
          if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) < 4) return;
          if (!d.moved) { d.moved = true; setDragging(true); setHover(null); }
          pullGroup(d, { x: p.x / vs, y: p.y / vs }, e.shiftKey);
          if (d.kind === 'rotate') setLayersTurn({ box: d.box0, turn: d.turn });
          /* each one's center goes with the box, each one scaled or turned as much */
          d.items.forEach((it, i) => {
            const m = layerInGroup(d, d.centers[i]!, it.base);
            it.now = { ...it.base, t: movedOffset(it.base, m.dx * vs, m.dy * vs, it.layer.geo.parentR, it.scale), s: m.s, r: m.r };
          });
          multiPaint.push(d.items.map((it) => ({ ...it })));
          /* scaled: the box goes with the hand (turned, it is drawn turned, layersTurn) */
          if (d.kind === 'scale') {
            const b = d.box0;
            const left = d.anchor.x + (b.left - d.anchor.x) * d.kx, top = d.anchor.y + (b.top - d.anchor.y) * d.ky;
            setPicked((cur) => (cur ? { ...cur, rect: { left, top, width: b.width * d.kx, height: b.height * d.ky } } : cur));
          }
          return;
        }
        if (multiDrag.current) {
          const d = multiDrag.current;
          const p = local(e);
          const dx = p.x - d.x;
          const dy = p.y - d.y;
          if (!d.moved && Math.hypot(dx, dy) < 4) return;
          if (!d.moved) { d.moved = true; setDragging(true); setHover(null); }
          shiftLayers(d.items, () => dx, () => dy);
          const vs = viewScaleNow();
          setPicked((cur) => (cur ? { ...cur, rect: { ...d.rect0, left: d.rect0.left + dx / vs, top: d.rect0.top + dy / vs } } : cur));
          return;
        }
        if (layerDrag.current) {
          /* one step a frame: a fast mouse sends several moves a frame, and only the last one shows */
          layerMoveAt.current = { p: local(e), mods: { shift: e.shiftKey, alt: e.altKey } };
          if (!layerRaf.current) {
            layerRaf.current = requestAnimationFrame(() => {
              layerRaf.current = 0;
              const at = layerMoveAt.current;
              layerMoveAt.current = null;
              if (at && layerDrag.current) stepLayerGesture(at.p, at.mods);
            });
          }
          return;
        }
        if (!moveRaf.current) moveRaf.current = requestAnimationFrame(flushMove);
      }}
      onPointerLeave={() => {
        pointerAt.current = null;
        setModAt(null);
        measureAt(null);
        if (moveRaf.current) {
          cancelAnimationFrame(moveRaf.current);
          moveRaf.current = 0;
        }
        moveAt.current = null;
        setHover(null);
      }}
      onPointerUp={endPointer}
      /* the system took the gesture (a pen cancelled, a dialog): released where it last was; the capture lost after a
         release finds nothing in hand and does nothing */
      onPointerCancel={endPointer}
      onLostPointerCapture={endPointer}
    >
      <div
        className="absolute overflow-visible"
        style={{
          left: filmOffset.width ? filmOffset.left : 0,
          top: filmOffset.width ? filmOffset.top : 0,
          width: filmOffset.width || '100%',
          height: filmOffset.height || '100%',
        }}
      >
        {/* the clips selected elsewhere, under the selection: what is being moved is always on top */}
        {linkedShown.map((mark) => <MgOutline key={mark.loc} t={mark.t} box={mark.box} viewScale={vsNow} />)}
        {clipsMoved?.map((mark) => <MgOutline key={mark.loc} t={mark.t} box={mark.box} viewScale={vsNow} />)}
        {groupBox ? (() => {
          const g = groupTurn?.box ?? groupBox;
          return (
            <StageTransformFrame
              frame={{ cx: (g.left + g.width / 2) * vsNow, cy: (g.top + g.height / 2) * vsNow, w: g.width * vsNow, h: g.height * vsNow, r: groupTurn?.turn ?? 0 }}
              scope="group"
              /* sides stretch videos only: a page is never stretched, a still keeps its shape (as one in hand) */
              edges={groupStretch}
              moving={dragging}
              label={groupTurn ? `${Math.round(groupTurn.turn)}°` : `${Math.round(g.width)} × ${Math.round(g.height)}`}
              bounds={stageBounds}
            />
          );
        })() : null}
        {/* the menu is drawn on body, but React events bubble through the component tree: a press on an item must not
            reach the stage as a press on the picture */}
        {menu ? (
          <div
            className="contents"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerMove={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => { e.stopPropagation(); e.preventDefault(); }}
          >
            <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />
          </div>
        ) : null}
        {/* not on the layer in hand (it has its frame), not while drawing a marquee or dragging */}
        {hover && !draftRect && !dragging && editingText == null
          && !(picked && (hover.clip ? picked.element?.isMgOuter && hover.clip === picked.element.clipId : hover.handle === picked.layer?.handle)) ? (
          <Box rect={scaleBox(hover.rect, vsNow)} frame={hover.frame && scaleFrame(hover.frame, vsNow)} tone="hover" />
        ) : null}
        {draftRect ? marqueeHits.map((h, i) => (
          <Box key={h.clip ?? `${h.handle}:${i}`} rect={scaleBox(h.rect, vsNow)} frame={h.frame && scaleFrame(h.frame, vsNow)} tone="hover" />
        )) : null}
        {draftRect ? <Box rect={draftRect} tone="draft" /> : null}
        {/* the picture a dragged file would take the place of */}
        {dropOn ? <Box rect={scaleBox(dropOn.rect, vsNow)} frame={dropOn.frame && scaleFrame(dropOn.frame, vsNow)} tone="region" /> : null}
        {regionDraft ? <Box rect={boxOfDrag(regionDraft)} tone="region" /> : null}
        {flash ? <Box rect={scaleBox({ left: flash.box.x, top: flash.box.y, width: flash.box.w, height: flash.box.h }, vsNow)} tone="region" fading={flash.fading} /> : null}
        {chatClip?.box ? <MgOutline t={chatClip.t} box={chatClip.box} viewScale={vsNow} color={CHAT_TONE} /> : null}
        {chat?.box ? <Box rect={scaleBox(clientOf(chat.box), vsNow)} tone="chat" /> : null}
        {chat?.numbered.map(({ n, box }) => (
          <React.Fragment key={n}>
            <Box rect={scaleBox(clientOf(box), vsNow)} tone="chat" />
            <span data-chat-number={n} className="pointer-events-none absolute flex h-[16px] min-w-[16px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full px-[4px] text-[10px] font-semibold leading-none tabular-nums text-white shadow-[0_1px_3px_rgba(0,0,0,.4)]"
              style={{ left: box.x * vsNow, top: box.y * vsNow, background: CHAT_TONE }}>{n}</span>
          </React.Fragment>
        ))}
        {modAt && !regionDraft && regionHint && !(marking && marked) ? <GestureHint x={modAt.x} y={modAt.y} text={regionHint} /> : null}
        {liveGuides.map((g) => <Guide key={`${g.axis}:${g.at}`} guide={g} viewScale={vsNow} />)}
        {cropping ? (
          <CropOverlay
            session={cropping}
            viewScale={vsNow}
            moving={dragging}
            bounds={stageBounds}
            onAspect={setCropAspect}
            onDone={() => finishCrop(true)}
            onCancel={() => finishCrop(false)}
          />
        ) : null}
        {measure && picked ? <Measures lines={measure.lines} other={measure.other} viewScale={vsNow} /> : null}
        {hint ? <GestureHint x={hint.x} y={hint.y} text={hint.text} /> : null}
        {/* what is in hand and not in the picture now (see syncPick) has no frame */}
        {textTyping ? (() => {
          /* a line of words being typed in: its one frame, following its words; only drawn (inert), so a click in the
             words places the caret there, not on the frame's own handles */
          const frame = scaleFrame(visibleFrame(textTyping.shownT, textTyping.base.box, NO_CROP), vsNow);
          return (
            <div inert className="contents">
              <StageTransformFrame frame={frame} scope="mg" edges="sides" moving={false} label={sizeLabel(frame)} bounds={stageBounds} />
            </div>
          );
        })() : picked && !pickLost && !(multi && !drawnItems(multi).length) ? (
          <>
            {mgFrame ? (
              /* cropping, the crop's own frame is the one in hand */
              cropping ? null : maskBox || areaBox ? outline(mgFrame) : (
                <StageTransformFrame
                  frame={mgFrame}
                  scope="mg"
                  edges={picked.element?.clipKind === 'video' ? true : picked.element?.clipId && isTextClipId(picked.element.clipId) ? 'sides' : false}
                  moving={liveT != null && dragging}
                  label={sizeLabel(mgFrame)}
                  bounds={stageBounds}
                />
              )
            ) : layerFrame ? (
              maskBox ? outline(layerFrame) : (
                <StageTransformFrame frame={layerFrame} scope="layer" edges moving={dragging} label={sizeLabel(layerFrame)} bounds={stageBounds} />
              )
            ) : multi && onTransformLayers && !multi.some((it) => lockedClip(it.element.clipLoc)) ? (() => {
              /* several layers: their box's handles scale and turn them together (layersPull) */
              const g = layersTurn?.box ?? picked.rect;
              return (
                <StageTransformFrame
                  frame={{ cx: (g.left + g.width / 2) * vsNow, cy: (g.top + g.height / 2) * vsNow, w: g.width * vsNow, h: g.height * vsNow, r: layersTurn?.turn ?? 0 }}
                  scope="group"
                  edges
                  moving={dragging}
                  label={layersTurn ? `${Math.round(layersTurn.turn)}°` : `${Math.round(g.width)} × ${Math.round(g.height)}`}
                  bounds={stageBounds}
                />
              );
            })() : (
              /* what cannot be moved (a locked layer, a group, a clip without its size yet): its drawn shape */
              <Box
                rect={scaleBox(picked.layer?.rect ?? picked.rect, vsNow)}
                frame={picked.layer && !picked.layer.group ? scaleFrame(picked.layer.frame, vsNow) : undefined}
                tone="picked"
              />
            )}
            {maskBox && maskSession?.draw ? <StageMaskDraw key="draw" frame={maskBox} session={maskSession} keys={maskKeysRef} />
              : maskBox && maskSession ? <div key="edit" className="contents" inert={marking}><StageMaskOverlay frame={maskBox} session={maskSession} giveUp={giveUpRef} nudge={nudgeMaskRef} keys={maskKeysRef} px={vsNow} /></div> : null}
            {areaBox && areaSession ? <div className="contents" inert={marking}><StageAreaOverlay frame={areaBox} picture={areaPicture?.id === areaSession.clipId ? areaPicture.at : null} session={areaSession} giveUp={giveUpRef} /></div> : null}
            {/* several together: each one outlined (turned as drawn); the outer box is their union */}
            {multi ? drawnItems(multi).map((it) => (
              <Box key={it.layer.handle} rect={scaleBox(it.layer.rect, vsNow)} frame={scaleFrame(it.layer.frame, vsNow)} tone="hover" />
            )) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Memoized, and the time compared by its half-second bucket: the stage sits among a tree that renders for many other
 * reasons, and while playing the time changes every 50ms although only its bucket matters here.
 */
export const FilmStageSelect = React.memo(FilmStageSelectImpl, (a, b) => (
  a.previewRef === b.previewRef
  && a.stage.w === b.stage.w
  && a.stage.h === b.stage.h
  && a.doc === b.doc
  && a.spans === b.spans
  && a.onPause === b.onPause
  && a.onSelectElement === b.onSelectElement
  && a.onEditClip === b.onEditClip
  && Boolean(a.playing) === Boolean(b.playing)
  && staleBucket(a.timeMs) === staleBucket(b.timeMs)
  && a.poseKey === b.poseKey
  /* by content: the list is rebuilt with every film.html change while the selection is the same clips */
  && sameLocs(a.linkedLocs, b.linkedLocs)
  && a.linkedCaptions === b.linkedCaptions
  && a.selectRequest?.seq === b.selectRequest?.seq
  && a.clipPreviewRef === b.clipPreviewRef
  && a.lookPreviewRef === b.lookPreviewRef
  && a.controlRef === b.controlRef
  && a.onTransformLayer === b.onTransformLayer
  && a.onTransformLayers === b.onTransformLayers
  && a.onEditTextInline === b.onEditTextInline
  && a.onGeometry === b.onGeometry
  && a.menuFor === b.menuFor
  && a.recoveryMenu === b.recoveryMenu
  && a.onRegion === b.onRegion
  && a.regionHint === b.regionHint
  && a.marking === b.marking
  && a.flashBox?.seq === b.flashBox?.seq
  && samePictureMarks(a.chat, b.chat)
  && a.onHoverLayer === b.onHoverLayer
  && a.onStartMask === b.onStartMask
  && a.pointLayer?.clipId === b.pointLayer?.clipId
  && a.pointLayer?.loc === b.pointLayer?.loc
  && a.onDropPicture === b.onDropPicture
));

function sameLocs(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return (a?.length ?? 0) === (b?.length ?? 0);
  return a.length === b.length && a.every((loc, i) => loc === b[i]);
}

const boxOfDrag = (d: { x1: number; y1: number; x2: number; y2: number }): ClientBox => (
  { left: Math.min(d.x1, d.x2), top: Math.min(d.y1, d.y2), width: Math.abs(d.x2 - d.x1), height: Math.abs(d.y2 - d.y1) }
);

function Box({ rect, frame, tone, fading }: {
  rect: ClientBox;
  /** A turned layer: its turned frame, the same shape hit and selected (see the stage's frameOf). */
  frame?: StageFrame | undefined;
  /** `region`: a box pointed at in the chat (drawn with ⌘, or flashed when the app shows one); `chat`: what the chat
      points at now (a pill hovered there, the message being written). */
  tone: 'hover' | 'draft' | 'picked' | 'region' | 'chat';
  /** Fading out (a flashed region). */
  fading?: boolean;
}) {
  const turned = frame && frame.r ? frame : null;
  return (
    <div
      className="pointer-events-none absolute"
      style={{
        ...(turned
          ? { left: turned.cx - turned.w / 2, top: turned.cy - turned.h / 2, width: turned.w, height: turned.h, transform: `rotate(${turned.r}deg)` }
          : { left: rect.left, top: rect.top, width: rect.width, height: rect.height }),
        border: tone === 'picked' || tone === 'region' ? `2px solid ${PICK_COLOR}` : `1px solid ${PICK_COLOR}`,
        /* a marquee: a thin line round a very light fill, what it goes over still plain under it */
        ...(tone === 'draft' ? { background: 'rgba(15,165,150,.07)' } : {}),
        ...(tone === 'region' ? { background: 'rgba(12,140,232,.2)', borderRadius: 3, transition: 'opacity 300ms ease-out', opacity: fading ? 0 : 1 } : {}),
        ...(tone === 'picked' ? { background: 'rgba(12,140,232,.06)', boxShadow: '0 0 0 1px rgba(255,255,255,.45)' } : {}),
        ...(tone === 'chat' ? { border: `2px solid ${CHAT_TONE}`, borderRadius: 3, background: `color-mix(in srgb, ${CHAT_TONE} 10%, transparent)`, boxShadow: '0 0 0 1px rgba(255,255,255,.45)' } : {}),
      }}
    />
  );
}

/**
 * A snap guide, drawn only while snapped (a set of candidate lines always on screen would stop meaning "lined up"),
 * across the whole picture so it is plain what it lines up with.
 */
function Guide({ guide, viewScale }: { guide: MgGuide; viewScale: number }) {
  const at = guide.at * viewScale;
  return (
    <div
      className="pointer-events-none absolute z-[6]"
      style={guide.axis === 'x'
        ? { left: at, top: 0, bottom: 0, width: 1, background: PICK_COLOR }
        : { top: at, left: 0, right: 0, height: 1, background: PICK_COLOR }}
    />
  );
}

/**
 * Crop mode on the picture: the clip's whole box with what the crop cuts away darkened (a shadow thrown out of the
 * crop's rect, clipped by the box), its thirds, the crop's own frame and handles, and a bar of ratios with Done and
 * Cancel under it. Everything turns with the clip.
 */
function CropOverlay({ session: s, viewScale: vs, moving, bounds, onAspect, onDone, onCancel }: {
  session: { t: MgTransform; box: MgBox; size: { w: number; h: number }; rect: Rect; aspect: CropAspect };
  viewScale: number;
  moving: boolean;
  bounds: { w: number; h: number };
  onAspect: (aspect: CropAspect) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const whole = scaleFrame(visibleFrame(s.t, s.box, NO_CROP), vs);
  const frame = scaleFrame(visibleFrame(s.t, s.box, cropOfRect(s.rect, s.size.w, s.size.h)), vs);
  /* the bar under the crop, or over it when the stage's bottom is near (below is the viewer's own bar) */
  const around = frameAabb(frame);
  const BAR_H = 30;
  const below = around.y + around.h + 10;
  const barTop = below + BAR_H <= bounds.h ? below : Math.max(0, around.y - BAR_H - 10);
  const ratioLabel = (a: CropAspect) => (a === 'free' ? t('plugin.cut.stageCrop.free') : a === 'original' ? t('plugin.cut.stageCrop.original') : a);
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute overflow-hidden"
        style={{
          left: whole.cx - whole.w / 2,
          top: whole.cy - whole.h / 2,
          width: whole.w,
          height: whole.h,
          transform: whole.r ? `rotate(${whole.r}deg)` : undefined,
        }}
      >
        <div
          className="absolute"
          style={{ left: s.rect.x * vs, top: s.rect.y * vs, width: s.rect.w * vs, height: s.rect.h * vs, boxShadow: '0 0 0 100000px rgba(0,0,0,.55)' }}
        >
          {[1, 2].map((i) => (
            <React.Fragment key={i}>
              <div className="absolute inset-y-0 w-px bg-white/45" style={{ left: `${(i * 100) / 3}%` }} />
              <div className="absolute inset-x-0 h-px bg-white/45" style={{ top: `${(i * 100) / 3}%` }} />
            </React.Fragment>
          ))}
        </div>
      </div>
      <StageTransformFrame frame={frame} scope="crop" edges rotate={false} moving={moving} label={null} />
      {/* its own presses: none reaches the stage as a press on the picture, and its buttons take no focus (Enter
          stays Done) */}
      <div
        data-crop-bar
        role="toolbar"
        aria-label={t('plugin.cut.stageCrop.bar')}
        className="absolute z-[9] flex -translate-x-1/2 items-center gap-0.5 whitespace-nowrap rounded-[6px] p-[3px] text-[11px] font-medium leading-[16px] text-white shadow-[0_2px_10px_rgba(0,0,0,.35)]"
        style={{ left: Math.min(Math.max(frame.cx, 0), bounds.w), top: barTop, height: BAR_H, background: 'rgba(30,30,30,.94)' }}
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.preventDefault()}
        onDoubleClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => { e.stopPropagation(); e.preventDefault(); }}
      >
        <span className="px-1.5 tabular-nums text-white/60">{Math.round(s.rect.w)} × {Math.round(s.rect.h)}</span>
        {CROP_ASPECTS.map((a) => (
          <button
            key={a}
            type="button"
            aria-pressed={s.aspect === a}
            className={`rounded-[4px] px-1.5 py-0.5 ${s.aspect === a ? 'bg-white/20' : 'hover:bg-white/10'}`}
            onClick={() => onAspect(a)}
          >
            {ratioLabel(a)}
          </button>
        ))}
        <span aria-hidden className="mx-1 h-4 w-px bg-white/20" />
        <button type="button" title={t('plugin.cut.stageCrop.cancelHint')} className="rounded-[4px] px-2 py-0.5 hover:bg-white/10" onClick={onCancel}>
          {t('plugin.cut.stageCrop.cancel')}
        </button>
        <button type="button" title={t('plugin.cut.stageCrop.doneHint')} className="rounded-[4px] px-2 py-0.5" style={{ background: FRAME_COLOR }} onClick={onDone}>
          {t('plugin.cut.stageCrop.done')}
        </button>
      </div>
    </>
  );
}

/**
 * Distances while Alt is held: a red line across each gap with its length in stage px, dashed helpers from
 * the other box's edge, and the other box outlined.
 */
function Measures({ lines, other, viewScale: vs }: { lines: readonly MeasureLine[]; other: Rect | null; viewScale: number }) {
  return (
    <>
      {other ? (
        <div
          aria-hidden
          className="pointer-events-none absolute z-[6]"
          style={{ left: other.x * vs, top: other.y * vs, width: other.w * vs, height: other.h * vs, border: `1px solid ${MEASURE_RED}` }}
        />
      ) : null}
      {lines.map((l) => {
        const across = l.y1 === l.y2;
        const x = Math.min(l.x1, l.x2) * vs;
        const y = Math.min(l.y1, l.y2) * vs;
        const span = (across ? Math.abs(l.x2 - l.x1) : Math.abs(l.y2 - l.y1)) * vs;
        const stroke = `1px ${l.length == null ? 'dashed' : 'solid'} ${MEASURE_RED}`;
        return (
          <React.Fragment key={`${l.x1},${l.y1},${l.x2},${l.y2}`}>
            <div
              aria-hidden
              className="pointer-events-none absolute z-[6]"
              style={across ? { left: x, top: y, width: span, height: 0, borderTop: stroke } : { left: x, top: y, width: 0, height: span, borderLeft: stroke }}
            />
            {l.length != null ? (
              <div
                className="pointer-events-none absolute z-[7] -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-[3px] px-1 text-[10px] font-medium leading-[14px] text-white tabular-nums"
                style={{ left: ((l.x1 + l.x2) / 2) * vs, top: ((l.y1 + l.y2) / 2) * vs, background: MEASURE_RED }}
              >
                {Math.round(l.length)}
              </div>
            ) : null}
          </React.Fragment>
        );
      })}
    </>
  );
}

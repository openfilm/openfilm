/**
 * The inspector: what is selected right now, read as a properties panel and adjusted as in an editor.
 *
 * One property model wherever a thing is: a whole clip on the timeline (a video, a still, a page), a layer inside a
 * page on the picture, several of either, and the film itself when nothing is selected. The same sections in the
 * task categories — position and size, crop and fill, appearance, adjustments, effects,
 * timing, sound, and the raw CSS under Advanced — each with the same controls (inspector-fields) over
 * the same standard CSS (inspector-look, lib/clip-look). What is written is a clip's `style` (film.html), a layer's
 * override (`overrides`), or a clip's own attributes (`at`, `src`'s fragment, `speed`, `reverse`, `volume`, `class`): nothing
 * film.html does not already say.
 *
 * A write takes a round trip and a repaint of the film, so every field **paints first, then writes**: while a value
 * is dragged or typed only the picture changes; letting go, Enter or leaving the field commits. A refused write
 * paints the old value back — the picture must never keep a look the film does not have — and the reason shows in a
 * banner.
 */
import * as React from 'react';
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignHorizontalDistributeCenter, AlignStartHorizontal, AlignStartVertical, AlignVerticalDistributeCenter, ArrowRightToLine, Ban, ChevronRight, CopyCheck, CircleAlert, Diamond, FolderOpen, GalleryHorizontal, Link2, MoveHorizontal, Plus, RotateCcw, Scissors, Speech, Unlink2, Waypoints, X } from 'lucide-react';

import { clipSlowed, compactScale, cropOf, curveSlid, declared, editsForMoves, FILM_DEFAULT_STAGE, FILM_SPEED_MAX, FILM_SPEED_MIN, filmClipKind, filmGainDbToVolume, filmSrcIsStill, filmVolumeToGainDb, flipCss, formatTimecode, isSvgTextTag, localMsOf, parseFilmDocLoc, partEndMs, scalePair, shadowOf, sourceLocBare, sourceMsAt, speedText, timecodeFps, useTimecodeFps, withDeclarations, withShadow, type ClipLook, type Flip, type FilmFrameId, type FilmOverride, type FoundKind, type MgBox, type MgTransform, type Motion, type NodeOverride, type OverridePivot, type StageElement, type StageElementStyle, type StageGeometry, type TimelineBlock } from '@openfilm/film/page';
import { isFilterLayer, isLibraryClip, isTextClip, packToAdd, TransitionOnPicture } from '@openfilm/film/page';
import { useLanguage, useLibraryAdded, useLibraryIndex, useT } from 'openfilm/studio/react';
import { inLibrary, nameOf, setAdded, type LibraryItem } from 'openfilm/studio';
import { canChangeVoice } from '../lib/voice-change';
import { reselectable } from '../lib/clip-reselect';
import { groupDragged, wrapDeg, type GroupDrag } from '../lib/stage-gesture';
import type { OverrideGeometry } from '../lib/film-overrides';
import { plainClipRefusal, type ClipEdit } from '../lib/film-clip-edits';
import { clipFieldPart, clipFields, compactBox, transformOf } from '../lib/stage-clip';
import { DraftPanel, type DraftProject, type FilmSpeed, type MotionBlurControls } from './DraftPanel';
import { dbToVolume, VOLUME_DB_MAX, VOLUME_DB_MIN, volumeToDb } from '../lib/loudness';
import { useTimelinePrefs } from '../lib/timeline-prefs';
import { ContextMenu, type ContextMenuEntry } from 'openfilm/studio/ui';
import {
  Chips, FieldRow, Fold, ICON, IconGroup, MIXED, Note, NumField, ResetAction, RotateGlyph, Section, SectionAction, Segmented, SliderField, Tile, Tiles, ToggleRow,
  fieldStyles, useTimeUnit, type FieldApply, type Mixed,
} from './inspector-fields';
import { SpeedCurve, type SpeedCurveProps } from './SpeedCurve';
import { shownPoints, writtenCurve, type SpeedPoint } from '../lib/speed-curve';
import { SPEED_STOPS, canChangeSpeed, exactSpeed, lengthAtSpeed, roundSpeed, sliderKeyPosition, speedAtPosition, speedForLength, speedLasting, speedPosition } from '../lib/clip-speed';
import { GroupKeyNav, PropKeyMark, transformModel, withoutProps, type StaticTransform, type TransformCommit, type TransformKeys } from './KeyframesSection';
import { VolumeKeysSection, type PlayheadHost } from './VolumeKeysField';
import { ClipSoundSections, PitchWithSpeed, type ClipSoundHost } from './ClipSoundSections';
import type { VolumeKeys } from '../lib/clip-volume';
import { staticTransform, transformEdits } from '../lib/clip-transform';
import {
  AdjustSection, AdvancedSection, AppearanceSection, CropSection, EffectsSection, FillSection, FilterSection, MaskSection, NEUTRAL, cssColorTouched,
  TypographySection, camelOf,
  isNeutral, kebabOf, rawDeclarations,
} from './inspector-look';
import { footageOf, type FollowReader } from './inspector-follow';
import type { ClipKeys, ClipsKeys } from '../lib/clip-keys';
import { makeLook, type Look, type LookRead, type LookSet } from '../lib/look';
import type { MaskSession } from '../lib/stage-mask';
import { pieceMotion, saidInPage, shotInHand, stretchOf, wholeMotion, wholeVolumeKeys, type WholeShot } from '../lib/whole-shot';
import { volumeKeysWithin, type MaskShape, type VolumePoint } from '@openfilm/film/page';
import type { FadeMs } from '../lib/clip-fade';
import { AddProperty, offersProperties, PictureInput, PropertiesSection, type PropsHost } from './PropertiesSection';
import { TextInspector } from './TextInspector';
import type { ColorHost } from '../lib/color-files';
import type { planSpeeds } from '../lib/clip-retime';
import { ClipColorSection } from './inspector-color';
import { FilterLayerSection } from './FilterLayerSection';
import { BackdropSection, TurnButtons } from './PictureSections';
import { flipIn, seenShadow } from '../lib/flip-look';
import { flippedInPlace } from '../lib/stage-crop';
import { propOf, withProp, withoutProp, type ComponentProp } from '../lib/component-props';
import { layerTarget } from '../lib/stage-layers';
import type { StagePictureActions } from './stage-menu';
import { InspectorEditable, InspectorReadOnly, InspectorWorkspace } from './InspectorWorkspace';
import type { PreviewRenderControl } from '../editor/use-preview-renders';
import { VideoEffectsSection, type BeautyPortraitCapturer, type VisionStatusReader } from './VideoEffectsSection';
import type { EffectsHost } from './inspector-effects';
import { PictureQualitySection, SmoothSlowRow, useProcessed, type ProcessedReader } from './PictureQualitySection';

/** A change of a layer's words (kept as its `text` override). `expect` is what it said before: painted back on refusal. */
export type StageTextEdit = {
  loc: string;
  value: string;
  expect: string;
};

/** Why a text change was refused. */
export type StageEditFailure = {
  error: string;
};

/** A text edit made in place on the picture was refused. `seq` goes up by one each time. */
export type InlineTextFailure = { loc: string; value: string; failure: StageEditFailure; seq: number };

/** A page clip's in-page changes (film.html `overrides`), and the selectors among them its page no longer has. */
export type PageChanges = { list: readonly FilmOverride[]; lost: readonly string[]; own?: readonly FilmOverride[] };

/**
 * Several clips' speed (ProjectView manySpeedOf, lib/clip-retime planSpeeds): what the inspector's Speed shows for
 * them, and how it writes one speed to all of them at once.
 */
export interface ManySpeed {
  /** A key of the clips, for the slider's keyboard (SpeedField `id`). */
  id: string;
  /** How many of the clips selected take a speed (videos and sounds), and how many do not (pictures, pages, captions). */
  count: number;
  skipped: number;
  /** Their speed, or MIXED where they differ. */
  speed: number | Mixed;
  /** How slow they can go without the magnet (0: nothing stops them), and whether the magnet moves what follows. */
  floor: number;
  ripple: boolean;
  /** How long they last together now, first start to last end (ms), and at a speed. */
  spanMs: number;
  spanAt: (speed: number) => number;
  /** Writes it; what comes back says why not (null: written). */
  onCommit: (speed: number) => Promise<string | null>;
  /** What writing it does, along points when given, to go with other edits in one step. */
  plan: (speed: number, points?: readonly SpeedPoint[]) => ReturnType<typeof planSpeeds>;
  /**
   * The videos and sounds among them, their speed along points: those they share (null: each its own), and writing them
   * to each along its own time, or (`whole`) along the one shot they are pieces of. None where all are pages.
   */
  curve?: { points: SpeedPoint[] | null; on: boolean; onCommit: (points: SpeedPoint[] | null, whole?: boolean) => Promise<string | null> };
}

/** Several layers' overrides written at once (one write, one undo step). */
export type LayerEdit = { element: StageElement; patch: OverrideGeometry | null };

type T = ReturnType<typeof useT>;
/** Opens the dialog that follows a subject through a clip: the clip, the one followed in it so far, what is done with the new one. */
type TrackOpener = (block: TimelineBlock, id: string | undefined, apply: (id: string) => void, erase?: boolean) => void;
/** It for one clip, where there is something to follow: in a video, and not in a still of one. */
const trackIn = (block: TimelineBlock, open: TrackOpener | undefined) => (
  open && block.src && !filmSrcIsStill(block.src) ? (id: string | undefined, apply: (id: string) => void) => open(block, id, apply) : undefined
);

/* ───────────────────────────── skin ───────────────────────────── */

const PANE = 'relative flex min-h-0 min-w-0 flex-col overflow-hidden';

type AlignEdge = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

const PIVOT_CENTER: OverridePivot = { hx: 0, hy: 0 };
const PIVOT_TOP_LEFT: OverridePivot = { hx: -1, hy: -1 };

const round3 = (n: number) => Math.round(n * 1000) / 1000;
const round1 = (n: number) => Math.round(n * 10) / 10;
/** How far off the stage a place or a size may be typed (px): far past any stage, short of where CSS loses digits. */
const COORD_LIMIT = 100_000;

/* ───────────────────────────── the panel ───────────────────────────── */

/**
 * A field is half edited (typed, not yet left) and the hand goes to pick something else on the picture: that field
 * has to commit first, then the selection may change. Otherwise the stage changes the selection on pointerdown, the
 * panel re-renders for the new layer, and the field is either unmounted (no blur, the edit is lost) or blurs and
 * writes to the new layer's place.
 *
 * Listening on window in the capture phase runs before anything on the stage, while the selection is still the old one.
 */
function useCommitBeforeLeaving(): void {
  React.useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const focus = document.activeElement as HTMLElement | null;
      if (!focus?.closest('[data-film-inspector]') || !/^(INPUT|TEXTAREA)$/.test(focus.tagName)) return;
      if ((e.target as Element | null)?.closest?.('[data-film-inspector]')) return;
      focus.blur();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);
}

const NO_STORE = { get: () => ({ ms: 0, playing: false }), subscribe: () => () => {} };

/** A clip's keyframes by its id (the playhead, and going to a moment, are the inspector's `playhead`'s). */
export interface ClipMotionHost { of: (clipId: string) => Motion }

export const FilmInspector = React.memo(function FilmInspector({
  element,
  clips,
  mainTrack,
  speedFloorOf,
  manySpeedOf,
  filmSpeed,
  onEditClips,
  width,
  onEditStyle,
  onEditSimilar,
  countSimilar,
  onPreviewStyle,
  onEditText,
  onPreviewText,
  geometry,
  inlineTextFailure,
  onEditOverride,
  onPreviewOverride,
  onSelectParent,
  onSelectClip,
  onPreviewClip,
  onAnimate,
  pageChangesOf,
  replaceEntries,
  onChangeVoice,
  onReselect,
  onPlayClip,
  templateSection,
  motionSection,
  clipLookOf,
  onPreviewLook,
  colorHost,
  stage,
  onStartCrop,
  onEditMask,
  maskAsk,
  onMaskAsked,
  trackBadges,
  project,
  onCanvas,
  onCanvasPreview,
  canvasDraft,
  canvasOriginal,
  layers,
  onEditLayers,
  onPlaceLayers,
  locked = false,
  rate,
  exportMotionBlur,
  fades,
  volumeKeys,
  sound,
  playhead,
  motion,
  transition,
  propsHostOf,
  pictures,
  layerProps,
  onTrack,
  onFollow,
  visionStatus,
  visionPortrait,
  effectsHost,
  visionPreview,
  processedStatus,
}: {
  onTrack?: TrackOpener;
  /** Follows something through a file's pictures (filmApi.follow). */
  onFollow?: FollowReader;
  visionStatus?: VisionStatusReader;
  visionPortrait?: BeautyPortraitCapturer;
  /** A body control's area on the picture, and the film's other pictures (inspector-effects). */
  effectsHost?: EffectsHost;
  visionPreview?: PreviewRenderControl;
  /** Where a video clip's processed copy stands (PictureQualitySection). */
  processedStatus?: ProcessedReader;
  element: StageElement | null;
  /** The clips selected on the timeline. A layer picked on the picture wins: one selection at a time. */
  clips?: readonly TimelineBlock[];
  /** The main track's film.html index (timeline-edit mainTrackOf): the magnet acts there alone. */
  mainTrack?: number | null;
  /**
   * How slow a clip's speed can go without the magnet (timeline-edit slowestSpeed): it and the clips linked to it each
   * stop at the clip after them. 0 when nothing stops it.
   */
  speedFloorOf?: (block: TimelineBlock) => number;
  /** Several clips' speed, set on all of them at once; null when none of them takes one. */
  manySpeedOf?: (blocks: readonly TimelineBlock[]) => ManySpeed | null;
  /** The whole film's speed, and changing it (nothing selected). */
  filmSpeed?: FilmSpeed | null;
  /** Writes clip properties, through the same queue as dragging on the timeline. Resolves to an error when refused. */
  onEditClips?: (edits: ClipEdit[]) => Promise<string | null>;
  /** The pane's width (dragged at the divider beside the viewer). */
  width: number;
  exportMotionBlur?: MotionBlurControls | null;
  /** Writes a style. Resolves to an error when refused (the panel then paints the old value back). */
  onEditStyle: (loc: string, patch: StageElementStyle) => Promise<string | null>;
  /** A style for every layer like this one (its tag and classes) in the film's pages: "All like it". */
  onEditSimilar?: (element: StageElement, patch: StageElementStyle) => Promise<string | null>;
  /** How many page clips "All like it" reaches. */
  countSimilar?: (element: StageElement) => Promise<number>;
  /** Paints a style on the picture without writing it. */
  onPreviewStyle: (loc: string, patch: StageElementStyle) => void;
  onEditText: (edit: StageTextEdit) => Promise<StageEditFailure | null>;
  /** Paints the words as they are typed (written on blur, see TextSection). */
  onPreviewText?: (loc: string, value: string) => void;
  /** Where the thing in hand is on the stage now (stage px, reported by the stage). */
  geometry?: StageGeometry | null;
  inlineTextFailure?: InlineTextFailure | null;
  /** Writes a layer's offset / scale / rotation / style override. `null` resets it. */
  onEditOverride?: (
    element: StageElement,
    patch: OverrideGeometry | null,
    allCopies: boolean,
    pivot?: OverridePivot,
  ) => Promise<string | null>;
  /** Paints an override without writing it. `pivot`: the point that stays put while scaling or turning. */
  onPreviewOverride?: (loc: string, g: NodeOverride, pivot?: OverridePivot) => void;
  /** Breadcrumb: select an outer layer (in the same clip), or the whole clip. */
  onSelectParent?: (loc: string, clipLoc?: string) => void;
  onSelectClip?: (clipLoc: string) => void;
  /** Moves the clip on the picture while its transform numbers are dragged (nothing written); null puts it back. */
  onPreviewClip?: (clipLoc: string, patch: Partial<MgTransform> | null) => void;
  /** The clip's moves made with keyframes: the timeline shown animating, the clip twirled open (its id). */
  onAnimate?: (clipId: string) => void;
  /** A page clip's in-page changes (film.html `overrides`) and which of them its page no longer has. */
  pageChangesOf?: (clipLoc: string) => PageChanges | null;
  /** What can take a clip's place (the project's files, one from this computer): the clip's Replace button. */
  replaceEntries?: (pieces: readonly TimelineBlock[]) => ContextMenuEntry[];
  /** Its sound spoken in another voice (lib/voice-change): the Sound section's Change voice opens ChangeVoiceDialog. */
  onChangeVoice?: (block: TimelineBlock) => void;
  /** Another part of its file for the clip, in place (lib/clip-reselect): the Timing section's Reselect part opens ReselectDialog. */
  onReselect?: (block: TimelineBlock) => void;
  /** Plays a clip from its start (its new speed curve, looked at). */
  onPlayClip?: (clipId: string) => void;
  /** The template of the library the picked clips all belong to, shown first (TemplateSection); null when they are not one template's. */
  templateSection?: (blocks: readonly TimelineBlock[]) => React.ReactNode;
  /** A clip's animation: how it comes in, goes out, moves while shown (ClipMotionSection); null when it takes none. */
  motionSection?: (pieces: readonly TimelineBlock[], each?: boolean) => React.ReactNode;
  /** A clip's own CSS and `class` in film.html and how it looks now (see clip-look): its look sections read them. */
  clipLookOf?: (clipLoc: string) => { css: string; look: ClipLook | null; cls?: string } | null;
  /** Shows a clip in CSS not kept yet while a look value is dragged (null: its own again). */
  onPreviewLook?: (clipLoc: string, css: string | null) => void;
  /** A video clip's color, its files read, shown and written (lib/color-files): its color sections are given it. */
  colorHost?: ColorHost;
  /** The film's stage (for a clip's place when it is not on screen). */
  stage?: { w: number; h: number } | null;
  /** Crop & fill's Crop button: the picture's crop on the picture itself. */
  onStartCrop?: () => void;
  /** The Mask section's "Edit on picture": the mask's handles over the thing in hand (null: none). */
  onEditMask?: (session: MaskSession | null) => void;
  /** A mask shape picked on the picture for clip `clipLoc`: its Mask section puts it on, then says so. */
  maskAsk?: { shape: MaskShape | 'none'; clipLoc: string; n: number } | null;
  onMaskAsked?: () => void;
  /** Each track's name (V2, V1, A1; see filmTrackBadges), by its place in film.html. */
  trackBadges?: readonly string[];
  /** The project the film is kept in, shown when nothing is selected. */
  project?: DraftProject | null;
  /** The canvas: a shape (the editor grows it around the film), or a size typed. */
  onCanvas?: (next: FilmFrameId, size?: { w: number; h: number }) => void;
  /** Show the canvas at a size not kept yet, as its width or height is dragged (null: as it is again). */
  onCanvasPreview?: (size: { w: number; h: number } | null) => void;
  /** That size, while it is shown. */
  canvasDraft?: { w: number; h: number } | null;
  /** The first picture's own size: the canvas's "Original" shape. None: nothing to fit to yet. */
  canvasOriginal?: { w: number; h: number } | null;
  /** Several layers selected on the picture, and how to write them at once. */
  layers?: readonly StageElement[];
  onEditLayers?: (list: LayerEdit[]) => Promise<string | null>;
  /** Several layers' bounds typed: moved or scaled together on the picture (FilmStageControl.placeLayers). */
  onPlaceLayers?: (to: { x?: number; y?: number; w?: number; h?: number }) => void;
  /** What is selected is on a locked track: shown, not changed (its fields are off, and say why). */
  locked?: boolean;
  /** The project's frame rate (the film's panel): its value, whether it was taken from the footage, and a new one. */
  rate?: { fps: number; fromFootage: boolean; onChange: (fps: number) => void } | null;
  /** Each clip's fades, ms (clip id → [in, out]): the Fades section's values. */
  fades?: ReadonlyMap<string, FadeMs>;
  /** Each clip's volume over its time (clip id → its points, film.html's): the Volume's keyframes. */
  volumeKeys?: ReadonlyMap<string, VolumeKeys>;
  /** The clips' sound (ClipSoundSections): how each one's is changed, a change heard before it is kept, how loud each is. */
  sound?: ClipSoundHost | null;
  /** Where the playhead is, and going to a moment: the Volume's keyframes follow it. */
  playhead?: PlayheadHost | null;
  /** A clip's keyframes (plugins/film/lib/clip-motion.mjs) by its id: the diamonds beside its Position & size and its Opacity. */
  motion?: ClipMotionHost | null;
  /** The transition picked on the timeline (no clip selected): its kind and length, made longer or taken away here. */
  transition?: TransitionPick | null;
  /** A page clip's properties (PropertiesSection): read from its page, written as its overrides and its data-props. */
  propsHostOf?: (block: TimelineBlock) => PropsHost | null;
  /** Another file in the place of a picture inside a page (a layer's Picture section). */
  pictures?: StagePictureActions;
  /** A layer made a property of its clip (◇ beside its words, its picture, its showing). */
  layerProps?: LayerPropsActions;
}) {
  const t = useT();
  useCommitBeforeLeaving();
  /* frames are counted at the project's rate: the panel shows them anew when it changes */
  useTimecodeFps();
  const layer = element && element.kind !== 'clip' ? element : null;
  const clip = !layer && clips?.length === 1 ? clips[0]! : null;
  const many = !layer && clips && clips.length > 1 ? clips : null;
  /* a shot its transition cut in two is one clip here */
  const shot = React.useMemo(() => (many ? shotInHand(many, (b) => saidInPage(b.kind === 'mg' ? propsHostOf?.(b)?.overrides() : null)) : null), [many, propsHostOf]);
  const stageSize = stage ?? FILM_DEFAULT_STAGE;

  return (
    <InspectorReadOnly.Provider value={locked && Boolean(layer || clip || many)}>
      <div
        data-film-inspector
        className={`${PANE} flex-1 bg-[var(--bg-panel)]`}
        style={{ width }}
      >
        {layer ? (
          <LayerPanel
            key={`${layer.loc}|${layer.clipLoc ?? ''}`}
            element={layer}
            geometry={geometry}
            inlineTextFailure={inlineTextFailure}
            onEditStyle={onEditStyle}
            {...(onEditSimilar ? { onEditSimilar } : {})}
            {...(countSimilar ? { countSimilar } : {})}
            onPreviewStyle={onPreviewStyle}
            onEditText={onEditText}
            onPreviewText={onPreviewText}
            onEditOverride={onEditOverride}
            onPreviewOverride={onPreviewOverride}
            onSelectParent={onSelectParent}
            onSelectClip={onSelectClip}
            {...(onEditMask ? { onEditMask } : {})}
            {...(pictures ? { pictures } : {})}
            {...(layerProps ? { layerProps } : {})}
          />
        ) : clip ? (
          <ClipPanel
            key={clip.id}
            block={clip}
            onMain={mainTrack != null && parseFilmDocLoc(clip.loc ?? '')?.track === mainTrack}
            {...(speedFloorOf ? { speedFloor: speedFloorOf(clip) } : {})}
            geometry={geometry && geometry.kind === 'clip' && geometry.loc === clip.loc ? geometry : null}
            onEdit={onEditClips}
            onPreviewClip={onPreviewClip}
            {...(onAnimate ? { onAnimate } : {})}
            {...(pageChangesOf ? { pageChangesOf } : {})}
            {...(replaceEntries ? { replaceEntries } : {})}
            {...(onChangeVoice ? { onChangeVoice } : {})}
            {...(onReselect ? { onReselect } : {})}
            {...(onPlayClip ? { onPlayClip } : {})}
            {...(templateSection ? { templateSection } : {})}
            {...(motionSection ? { motionSection } : {})}
            {...(clipLookOf ? { clipLookOf } : {})}
            {...(onPreviewLook ? { onPreviewLook } : {})}
            {...(colorHost ? { colorHost } : {})}
            {...(onStartCrop ? { onStartCrop } : {})}
            {...(onEditMask ? { onEditMask } : {})}
            {...(maskAsk && maskAsk.clipLoc === clip.loc ? { maskAsk } : {})}
            {...(onMaskAsked ? { onMaskAsked } : {})}
            badges={trackBadges}
            stage={stageSize}
            {...(fades ? { fades } : {})}
            {...(volumeKeys ? { volumeKeys } : {})}
            {...(sound ? { sound } : {})}
            {...(playhead ? { playhead } : {})}
            {...(propsHostOf ? { propsHostOf } : {})}
            {...(motion ? { motion } : {})}
            {...(rate ? { fps: rate.fps } : {})}
            onTrack={onTrack} {...(onFollow ? { onFollow } : {})} visionStatus={visionStatus} visionPortrait={visionPortrait} visionPreview={visionPreview} {...(processedStatus ? { processedStatus } : {})} {...(effectsHost ? { effectsHost } : {})}
          />
        ) : many && shot ? (
          <ShotPanel
            key={shot.main.id}
            shot={shot}
            blocks={many}
            geometry={geometry && geometry.kind === 'clip' && many.some((b) => b.loc === geometry.loc) ? geometry : null}
            stage={stageSize}
            onEdit={onEditClips}
            onPreviewClip={onPreviewClip}
            {...(manySpeedOf ? { manySpeedOf } : {})}
            {...(pageChangesOf ? { pageChangesOf } : {})}
            {...(replaceEntries ? { replaceEntries } : {})}
            {...(templateSection ? { templateSection } : {})}
            {...(motionSection ? { motionSection } : {})}
            {...(clipLookOf ? { clipLookOf } : {})}
            {...(onPreviewLook ? { onPreviewLook } : {})}
            {...(colorHost ? { colorHost } : {})}
            {...(onStartCrop ? { onStartCrop } : {})}
            {...(onEditMask ? { onEditMask } : {})}
            {...(maskAsk && many.some((b) => b.loc === maskAsk.clipLoc) ? { maskAsk } : {})}
            {...(onMaskAsked ? { onMaskAsked } : {})}
            {...(fades ? { fades } : {})}
            {...(volumeKeys ? { volumeKeys } : {})}
            {...(motion ? { motion } : {})}
            {...(rate ? { fps: rate.fps } : {})}
            {...(sound ? { sound } : {})}
            {...(playhead ? { playhead } : {})}
            {...(propsHostOf ? { propsHostOf } : {})}
            onTrack={onTrack} {...(onFollow ? { onFollow } : {})} visionStatus={visionStatus} visionPortrait={visionPortrait} visionPreview={visionPreview} {...(processedStatus ? { processedStatus } : {})} {...(effectsHost ? { effectsHost } : {})}
          />
        ) : many ? (
          <MultiClipPanel
            blocks={many}
            {...(manySpeedOf ? { manySpeedOf } : {})}
            {...(propsHostOf ? { propsHostOf } : {})}
            onEdit={onEditClips}
            stage={stageSize}
            {...(fades ? { fades } : {})}
            {...(sound ? { sound } : {})}
            {...(clipLookOf ? { clipLookOf } : {})}
            {...(onPreviewLook ? { onPreviewLook } : {})}
            {...(colorHost ? { colorHost } : {})}
            {...(templateSection ? { templateSection } : {})}
            {...(motionSection ? { motionSection } : {})}
            {...(motion ? { motion } : {})}
            {...(processedStatus ? { processedStatus } : {})}
            {...(visionStatus ? { visionStatus } : {})}
          />
        ) : transition ? (
          <TransitionPanel t={t} pick={transition} />
        ) : geometry?.kind === 'group' && geometry.group ? (
          <GroupPanel geometry={geometry} group={geometry.group} layers={layers} onEditLayers={onEditLayers} {...(onPlaceLayers ? { onPlace: onPlaceLayers } : {})} t={t} />
        ) : (
          <DraftPanel t={t} stage={stageSize} draft={canvasDraft ?? null} {...(onCanvas ? { onCanvas } : {})} {...(onCanvasPreview ? { onCanvasPreview } : {})}
            original={canvasOriginal ?? null} rate={rate ?? null} speed={filmSpeed ?? null} exportMotionBlur={exportMotionBlur ?? null} project={project ?? null} />
        )}
      </div>
    </InspectorReadOnly.Provider>
  );
});

/* ───────────────────────────── header ───────────────────────────── */

function layerKindLabel(t: T, kind: StageElement['kind']): string {
  return t(kind === 'text' ? 'plugin.cut.inspector.kindText' : kind === 'image' ? 'plugin.cut.inspector.kindImage'
    : kind === 'shape' ? 'plugin.cut.inspector.kindShape' : 'plugin.cut.inspector.kindBox');
}

/** What a clip is, by its file (as the media panel names them): the timeline's voice / music / sfx are all a sound. */
type ClipWhat = 'page' | 'video' | 'image' | 'audio' | 'caption';

function clipWhat(block: TimelineBlock): ClipWhat {
  if (block.kind === 'caption') return 'caption';
  /* a sound's block is a sound, of a video file too: its sound taken apart, or a song kept as an .mp4 */
  if (block.kind === 'voice' || block.kind === 'sfx' || block.kind === 'music') return 'audio';
  if (block.src) {
    const kind = filmClipKind(block.src);
    return kind === 'mg' ? 'page' : kind === 'audio' ? 'audio' : filmSrcIsStill(block.src) ? 'image' : 'video';
  }
  return block.kind === 'mg' ? 'page' : block.kind === 'video' ? 'video' : 'audio';
}

/**
 * Align: left / center / right, top / middle / bottom — to the stage for one thing, to each other for several (with
 * the two ways of spacing them evenly). Grayed when the thing cannot be measured (not on screen now).
 */
function AlignBar({ t, onAlign, onDistribute }: { t: T; onAlign?: (edge: AlignEdge) => void; onDistribute?: (axis: 'x' | 'y') => void }) {
  const items: { edge: AlignEdge; label: string; icon: React.ReactNode }[] = [
    { edge: 'left', label: t('plugin.cut.inspector.alignLeft'), icon: <AlignStartVertical size={ICON} /> },
    { edge: 'hcenter', label: t('plugin.cut.inspector.alignHCenter'), icon: <AlignCenterVertical size={ICON} /> },
    { edge: 'right', label: t('plugin.cut.inspector.alignRight'), icon: <AlignEndVertical size={ICON} /> },
    { edge: 'top', label: t('plugin.cut.inspector.alignTop'), icon: <AlignStartHorizontal size={ICON} /> },
    { edge: 'vcenter', label: t('plugin.cut.inspector.alignVCenter'), icon: <AlignCenterHorizontal size={ICON} /> },
    { edge: 'bottom', label: t('plugin.cut.inspector.alignBottom'), icon: <AlignEndHorizontal size={ICON} /> },
  ];
  const group = (list: typeof items) => (
    <IconGroup label={t('plugin.cut.inspector.align')} items={list.map((item) => ({ id: item.edge, label: item.label, icon: item.icon, disabled: !onAlign, onClick: () => onAlign?.(item.edge) }))} />
  );
  return (
    <>
      <FieldRow label={t('plugin.cut.inspector.align')}>{group(items.slice(0, 3))}{group(items.slice(3))}</FieldRow>
      {onDistribute ? (
        <FieldRow label={t('plugin.cut.inspector.distribute')}>
          <IconGroup label={t('plugin.cut.inspector.distribute')} items={[
            { id: 'x', label: t('plugin.cut.inspector.distributeH'), icon: <AlignHorizontalDistributeCenter size={ICON} />, onClick: () => onDistribute('x') },
            { id: 'y', label: t('plugin.cut.inspector.distributeV'), icon: <AlignVerticalDistributeCenter size={ICON} />, onClick: () => onDistribute('y') },
          ]} />
          <span />
        </FieldRow>
      ) : null}
    </>
  );
}

/** The proportion lock, at the end of Size's name. */
function LockToggle({ t, locked, onChange }: { t: T; locked: boolean; onChange?: (next: boolean) => void }) {
  return (
    <SectionAction label={t(locked ? 'plugin.cut.inspector.aspectLocked' : 'plugin.cut.inspector.aspectFree')} disabled={!onChange} pressed={locked} onClick={() => onChange?.(!locked)}>
      {locked ? <Link2 size={13} /> : <Unlink2 size={13} />}
    </SectionAction>
  );
}

/** A refused change: why. */
function RefusalBanner({
  message, onDismiss, t,
}: {
  message: string;
  onDismiss: () => void;
  t: T;
}) {
  return (
    <div role="alert" className="mx-4 mt-3 flex items-start gap-2 rounded-[8px] bg-[color-mix(in_srgb,var(--err)_10%,transparent)] py-2 pl-2.5 pr-1.5">
      <CircleAlert size={14} className="mt-[2px] shrink-0 text-[var(--err)]" />
      <p className="min-w-0 flex-1 text-[12px] leading-[18px] text-[var(--text)]">{message}</p>
      <button type="button" onClick={onDismiss} aria-label={t('plugin.cut.inspector.dismiss')} className={fieldStyles.act}><X size={13} /></button>
    </div>
  );
}

/* ───────────────────────────── a layer's CSS ───────────────────────────── */

/** A layer's CSS property: its override's, else what the page draws it with now. */
function layerRead(element: StageElement): LookRead {
  return (prop) => {
    const key = camelOf(prop);
    const v = element.override?.style?.[key] ?? element.style?.[key];
    return v == null || v === '' ? undefined : String(v);
  };
}

/**
 * Properties for a layer's override. "None of mine" takes the person's change away, back to the page's own; when the
 * person had none and the page's own is not neutral (its CSS fades it), the neutral value is written over it.
 */
function layerStyle(element: StageElement, set: LookSet): Record<string, string | null> {
  const read = layerRead(element);
  const out: Record<string, string | null> = {};
  for (const [prop, v] of Object.entries(set)) {
    const key = camelOf(prop);
    if (v != null) { out[key] = v; continue; }
    const mine = element.override?.style?.[key] != null;
    out[key] = !mine && !isNeutral(prop, read(prop)) && NEUTRAL[prop] ? NEUTRAL[prop]! : null;
  }
  return out;
}

/* ───────────────────────────── a layer on the picture ───────────────────────────── */

/**
 * Which copies a style change goes to when a list renders several. Words are not scoped: copies showing the same
 * words come from one template, so changing them changes all (see TextSection).
 */
type Scope = 'one' | 'all' | 'similar';

function LayerPanel({
  element, geometry, inlineTextFailure, onEditStyle, onEditSimilar, countSimilar, onPreviewStyle, onEditText, onPreviewText,
  onEditOverride, onPreviewOverride, onEditMask, pictures, layerProps,
}: {
  element: StageElement;
  geometry?: StageGeometry | null;
  inlineTextFailure?: InlineTextFailure | null;
  onEditStyle: (loc: string, patch: StageElementStyle) => Promise<string | null>;
  /** A style for every layer like this one (its tag and classes) in the film's pages: "All like it". */
  onEditSimilar?: (element: StageElement, patch: StageElementStyle) => Promise<string | null>;
  /** How many page clips "All like it" reaches. */
  countSimilar?: (element: StageElement) => Promise<number>;
  onPreviewStyle: (loc: string, patch: StageElementStyle) => void;
  onEditText: (edit: StageTextEdit) => Promise<StageEditFailure | null>;
  onPreviewText?: (loc: string, value: string) => void;
  onEditOverride?: (
    element: StageElement,
    patch: OverrideGeometry | null,
    allCopies: boolean,
    pivot?: OverridePivot,
  ) => Promise<string | null>;
  onPreviewOverride?: (loc: string, g: NodeOverride, pivot?: OverridePivot) => void;
  onSelectParent?: (loc: string, clipLoc?: string) => void;
  onSelectClip?: (clipLoc: string) => void;
  onEditMask?: (session: MaskSession | null) => void;
  pictures?: StagePictureActions;
  layerProps?: LayerPropsActions;
}) {
  const t = useT();
  const [refusal, setRefusalState] = React.useState<string | null>(null);
  /* after a refusal the fields below remount: a field still holding the value just typed would look as if it took */
  const [rev, setRev] = React.useState(0);
  const setRefusal = (next: string | null) => {
    setRefusalState(next);
    if (next) setRev((n) => n + 1);
  };
  const copies = element.instances != null && element.instances > 1 ? element.instances : 0;
  const src = element.picture?.src;
  const revealPicture = React.useMemo(() => src ? pictures?.source?.(src)?.inFiles : undefined, [pictures, src]);
  const [scope, setScope] = React.useState<Scope>('one');
  /* "All like it": text with a class to go by; how many page clips it reaches, once counted */
  const likeIt = element.kind === 'text' && Boolean(element.similar) && Boolean(onEditSimilar);
  const [likeCount, setLikeCount] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (!likeIt || !countSimilar) return undefined;
    let live = true;
    void countSimilar(element).then((n) => { if (live) setLikeCount(n); });
    return () => { live = false; };
  }, [likeIt, countSimilar, element.similar, element.clipLoc]); // eslint-disable-line react-hooks/exhaustive-deps
  const loc = element.loc;
  const bare = sourceLocBare(loc) ?? loc;

  /* a text edit made in place on the picture was refused: the reason shows here */
  const failureSeq = inlineTextFailure?.seq;
  React.useEffect(() => {
    const f = inlineTextFailure;
    const text = element.text;
    if (!f || !text || f.loc !== text.loc) return;
    setRefusal(f.failure.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failureSeq]);

  /* the anchor below is a hook: it has to run before the early return */
  const geoAnchor = React.useRef<StageGeometry | null>(null);
  React.useEffect(() => { geoAnchor.current = null; }, [element.loc, element.override]);
  /* aspect lock: on by default for text (squashed letters are never wanted), off otherwise */
  const [ratioLocked, setRatioLocked] = React.useState(element.kind === 'text');
  /* the properties a preview has painted: what a revert paints back */
  const previewedKeys = React.useRef(new Set<string>());

  if (!loc || !bare) return null;
  const styleLoc = copies && scope === 'all' ? bare : loc;
  const style = element.style ?? {};
  const kind = element.kind;

  /** A style patch for the stage: "none of mine" is unset (the stage takes the property away). */
  const stagePatch = (set: Record<string, string | null>): StageElementStyle => {
    const out: StageElementStyle = {};
    for (const [k, v] of Object.entries(set)) out[k] = v ?? undefined;
    return out;
  };
  const commitStyle = async (patch: StageElementStyle) => {
    previewedKeys.current.clear();
    onPreviewStyle(styleLoc, patch);
    setRefusal(null);
    const failed = scope === 'similar' && onEditSimilar ? await onEditSimilar(element, patch) : await onEditStyle(styleLoc, patch);
    if (!failed) return;
    /* refused: take the change back off the picture, or it keeps a look the film does not have */
    const back: StageElementStyle = {};
    for (const key of Object.keys(patch)) back[key] = style[key];
    onPreviewStyle(styleLoc, back);
    setRefusal(failed);
  };
  const look: Look = makeLook([element], layerRead, {
    commit: ([[, set]]) => { void commitStyle(stagePatch(layerStyle(element, set))); },
    preview: (sets) => {
      if (!sets.length) return;
      const patch = stagePatch(layerStyle(element, sets[0]![1]));
      for (const k of Object.keys(patch)) previewedKeys.current.add(k);
      onPreviewStyle(styleLoc, patch);
    },
    revert: () => {
      const back: StageElementStyle = {};
      for (const k of previewedKeys.current) back[k] = element.override?.style?.[k] ?? style[k];
      previewedKeys.current.clear();
      if (Object.keys(back).length) onPreviewStyle(styleLoc, back);
    },
  });

  /*
   * Position and size are an override. The panel shows X / Y, W / H on the stage and the angle as
   * the stage measures them (geometry); what is written is the override's offset / factors, converted back by
   * `unit` (the offset is in the parent's coordinates). Not measurable (not on screen) → the written offset.
   * With "All N copies" one override covers every copy, otherwise only the picked one.
   */
  const override = element.override ?? {};
  const ot = override.t ?? [0, 0];
  const [osx, osy] = scalePair(override.s);
  const liveGeo = geometry && geometry.kind === 'layer' && geometry.loc === element.loc ? geometry : null;
  /*
   * While previewing, work from the geometry measured when the preview **began**: the preview moves the layer, the
   * measurement follows, and adding it to the written offset again would count the same move twice — a dragged
   * number jitters back and a typed one misses. Released on commit or revert.
   */
  const geo = geoAnchor.current ?? liveGeo;
  const canMove = Boolean(onEditOverride && element.clipLoc);
  const commitOverride = async (patch: OverrideGeometry | null, pivot?: OverridePivot) => {
    geoAnchor.current = null;
    if (!onEditOverride) return;
    setRefusal(null);
    const failed = await onEditOverride(element, patch, Boolean(copies) && scope === 'all', pivot);
    if (!failed) return;
    onPreviewOverride?.(styleLoc, override);
    setRefusal(failed);
  };
  const previewGeom = (part: NodeOverride, pivot?: OverridePivot) => {
    geoAnchor.current ??= liveGeo;
    onPreviewOverride?.(styleLoc, { ...override, ...part }, pivot);
  };
  const revertGeom = () => {
    geoAnchor.current = null;
    onPreviewOverride?.(styleLoc, override);
  };
  /** The override offset that puts the layer at stage (x, y). */
  const offsetFor = (x: number | null, y: number | null): [number, number] => {
    if (!geo) return [x ?? ot[0], y ?? ot[1]];
    /* moved (dx, dy) on the stage; the offset is in the parent's coordinates, so turn it back by the parent's angle */
    const dx = (x == null ? 0 : x - geo.x) * geo.unit;
    const dy = (y == null ? 0 : y - geo.y) * geo.unit;
    const pr = ((geo.parentR ?? 0) * Math.PI) / 180;
    return [
      round1(ot[0] + dx * Math.cos(pr) + dy * Math.sin(pr)),
      round1(ot[1] - dx * Math.sin(pr) + dy * Math.cos(pr)),
    ];
  };
  /**
   * W / H write the override's x / y factors (both together when the aspect is locked). The top left stays put;
   * the offset that keeps it there is added by the caller from what the stage measures.
   */
  const sizeFor = (w: number | null, h: number | null): { s: number | [number, number] } | null => {
    if (!geo || !(geo.w > 0) || !(geo.h > 0)) return null;
    const kx = w != null ? w / geo.w : ratioLocked && h != null ? h / geo.h : 1;
    const ky = h != null ? h / geo.h : ratioLocked && w != null ? w / geo.w : 1;
    if (!(kx > 0) || !(ky > 0)) return null;
    const clampS = (v: number) => Math.round(Math.min(50, Math.max(0.02, v)) * 10000) / 10000;
    return { s: compactScale(clampS(osx * kx), clampS(osy * ky)) };
  };
  const alignTo = (edge: AlignEdge) => {
    if (!geo) return;
    const { w: sw, h: sh } = geo.stage;
    const x = edge === 'left' ? 0 : edge === 'hcenter' ? (sw - geo.w) / 2 : edge === 'right' ? sw - geo.w : null;
    const y = edge === 'top' ? 0 : edge === 'vcenter' ? (sh - geo.h) / 2 : edge === 'bottom' ? sh - geo.h : null;
    const next = offsetFor(x, y);
    if (next[0] === ot[0] && next[1] === ot[1]) return;
    previewGeom({ t: next });
    void commitOverride({ t: next });
  };
  const moved = Boolean(override.t?.[0] || override.t?.[1] || osx !== 1 || osy !== 1 || override.r);
  /* style keys applied as an override */
  const overrideStyle = override.style ?? {};
  const overrideStyleKeys = Object.keys(overrideStyle);
  const stageW = geo?.stage.w ?? FILM_DEFAULT_STAGE.w;
  const stageH = geo?.stage.h ?? FILM_DEFAULT_STAGE.h;

  const declaredKeys = new Set(element.declaredStyle ?? []);
  const bgProp = declaredKeys.has('background') ? 'background' : 'background-color';
  /* text in an SVG (`<text>` / `<tspan>`): no line layout, its color is fill — those sections look different */
  const svgText = kind === 'text' && isSvgTextTag(element.tag ?? '');
  /* a line with its own fill (a badge, a tag): it has a background and corners, as a box */
  const textFilled = kind === 'text' && !svgText && style.backgroundColor != null;
  /* the override's own CSS, as declarations: what Advanced shows of it */
  const overrideCss = Object.entries(overrideStyle)
    .map(([k, v]) => `${kebabOf(k)}: ${typeof v === 'number' && !/opacity|z-index|font-weight|line-height|flex/.test(kebabOf(k)) ? `${v}px` : v}`)
    .join('; ');

  return (
    <InspectorWorkspace kind="layer">
      {copies || likeIt ? (
        <InspectorEditable><div className="px-4 pt-3">
          <Segmented
            label={t('plugin.cut.inspector.scope')}
            value={scope}
            onChange={(v) => setScope(v as Scope)}
            options={[
              copies
                ? { value: 'one', label: t('plugin.cut.inspector.scopeOne').replace('{i}', String(element.instance ?? 1)) }
                : { value: 'one', label: t('plugin.cut.inspector.scopeThis') },
              ...(copies ? [{ value: 'all', label: t('plugin.cut.inspector.scopeAll').replace('{n}', String(copies)) }] : []),
              /* the look of every title like it, in every page that has one (lib/similar-layers); words and places stay each one's */
              ...(likeIt ? [{
                value: 'similar', title: t('plugin.cut.inspector.scopeSimilarHint'),
                label: likeCount && likeCount > 1 ? t('plugin.cut.inspector.scopeSimilarIn').replace('{n}', String(likeCount)) : t('plugin.cut.inspector.scopeSimilar'),
              }] : []),
            ]}
          />
        </div></InspectorEditable>
      ) : null}
      {refusal ? (
        <RefusalBanner message={refusal} onDismiss={() => setRefusal(null)} t={t} />
      ) : null}

      <React.Fragment key={rev}>
      {element.text ? (
        <TextSection
          text={element.text}
          {...(layerProps ? { aside: <PropButton element={element} type="text" actions={layerProps} t={t} /> } : {})}
          shared={copies}
          onEditText={onEditText}
          onPreviewText={onPreviewText}
          onRefused={setRefusal}
        />
      ) : null}

      {/* a picture: another file in its place, from the project or this computer, or dropped from the media pane */}
      {element.picture && pictures ? (
        <Section
          id="picture"
          title={t('plugin.cut.inspector.picture')}
          aside={(
            <span className="flex items-center">
              {revealPicture ? (
                <SectionAction label={t('projects.revealFolder')} onClick={revealPicture}>
                  <FolderOpen size={13} />
                </SectionAction>
              ) : null}
              {element.picture.changed ? (
                <SectionAction label={t('plugin.cut.stageMenu.pictureOwn')} onClick={() => pictures.put(element, null)}>
                  <RotateCcw size={13} />
                </SectionAction>
              ) : null}
              {layerProps ? <PropButton element={element} type="image" actions={layerProps} t={t} /> : null}
            </span>
          )}
        >
          <PictureInput
            src={element.picture.src}
            host={{ pictures: pictures.pictures, ...(pictures.pickFromComputer ? { pickPicture: pictures.pickFromComputer } : {}) }}
            label={t('plugin.cut.inspector.picture')}
            onPick={(path) => pictures.put(element, path)}
            t={t}
          />
        </Section>
      ) : null}

      {canMove ? (
        <Section
          id="position"
          title={t('plugin.cut.inspector.position')}
          aside={moved ? (
            <SectionAction
              label={t('plugin.cut.inspector.resetPosition')}
              onClick={() => {
                onPreviewOverride?.(styleLoc, overrideStyleKeys.length ? { style: override.style } : {});
                /* reset the geometry only: style overrides stay (Advanced has its own Clear) */
                void commitOverride(overrideStyleKeys.length ? { t: [0, 0], s: 1, r: 0 } : null);
              }}
            >
              <RotateCcw size={13} />
            </SectionAction>
          ) : null}
        >
          {geo ? (
            <FieldRow label={t('plugin.cut.inspector.size')} aux={<LockToggle t={t} locked={ratioLocked} onChange={setRatioLocked} />}>
              <NumField
                label={t('plugin.cut.inspector.width')}
                prefix="W"
                value={geo.w}
                min={1}
                max={COORD_LIMIT}
                ctx={{ percent: stageW }}
                onPreview={(w) => { const g = sizeFor(w, null); if (g) previewGeom(g, PIVOT_TOP_LEFT); }}
                onRevert={revertGeom}
                onCommit={(w) => { const g = sizeFor(w, null); if (g) void commitOverride(g, PIVOT_TOP_LEFT); }}
              />
              <NumField
                label={t('plugin.cut.inspector.height')}
                prefix="H"
                value={geo.h}
                min={1}
                max={COORD_LIMIT}
                ctx={{ percent: stageH }}
                onPreview={(h) => { const g = sizeFor(null, h); if (g) previewGeom(g, PIVOT_TOP_LEFT); }}
                onRevert={revertGeom}
                onCommit={(h) => { const g = sizeFor(null, h); if (g) void commitOverride(g, PIVOT_TOP_LEFT); }}
              />
            </FieldRow>
          ) : (
            <SliderField
              label={t('plugin.cut.inspector.scale')}
              value={Math.round(osx * 1000) / 10}
              unit="%"
              min={2}
              max={300}
              neutral={100}
              fieldMax={5000}
              onPreview={(n) => previewGeom({ s: n / 100 }, PIVOT_CENTER)}
              onRevert={revertGeom}
              onCommit={(n) => { void commitOverride({ s: round3(n / 100) }, PIVOT_CENTER); }}
            />
          )}
          <FieldRow label={t('plugin.cut.inspector.place')}>
            <NumField
              label={geo ? t('plugin.cut.inspector.x') : t('plugin.cut.inspector.offsetX')}
              prefix="X"
              value={geo ? geo.x : ot[0]}
              min={-COORD_LIMIT}
              max={COORD_LIMIT}
              ctx={{ percent: stageW }}
              onPreview={(x) => previewGeom({ t: offsetFor(x, null) })}
              onRevert={revertGeom}
              onCommit={(x) => { void commitOverride({ t: offsetFor(x, null) }); }}
            />
            <NumField
              label={geo ? t('plugin.cut.inspector.y') : t('plugin.cut.inspector.offsetY')}
              prefix="Y"
              value={geo ? geo.y : ot[1]}
              min={-COORD_LIMIT}
              max={COORD_LIMIT}
              ctx={{ percent: stageH }}
              onPreview={(y) => previewGeom({ t: offsetFor(null, y) })}
              onRevert={revertGeom}
              onCommit={(y) => { void commitOverride({ t: offsetFor(null, y) }); }}
            />
          </FieldRow>
          <FieldRow label={t('plugin.cut.inspector.rotate')}>
            <NumField
              label={t('plugin.cut.inspector.rotate')}
              prefix={<RotateGlyph />}
              value={geo ? geo.r : override.r ?? 0}
              unit="°"
              onPreview={(r) => previewGeom({ r: wrapDeg(r) }, PIVOT_CENTER)}
              onRevert={revertGeom}
              onCommit={(r) => { void commitOverride({ r: wrapDeg(r) }, PIVOT_CENTER); }}
            />
            <TurnButtons t={t} onTurn={() => { void commitOverride({ r: wrapDeg((geo ? geo.r : override.r ?? 0) + 90) }, PIVOT_CENTER); }} />
          </FieldRow>
          <AlignBar t={t} onAlign={geo ? alignTo : undefined} />
        </Section>
      ) : null}

      {kind === 'text' ? <TypographySection look={look} t={t} svg={svgText} color={svgText ? 'fill' : 'color'} sample={element.text?.value ?? ''} /> : null}

      {kind === 'image' || kind === 'box' ? (
        <CropSection
          look={look}
          t={t}
          fit={kind === 'image'}
          framing={kind === 'image'}
          box={geo ? { w: geo.w, h: geo.h } : null}
        />
      ) : null}

      <MaskSection
        look={look}
        t={t}
        box={geo ? { w: geo.w, h: geo.h } : null}
        target={{ kind: 'layer', loc, ...(element.clipLoc ? { clipLoc: element.clipLoc } : {}) }}
        {...(onEditMask ? { onEditMask } : {})}
      />

      {/* in this order: appearance, fill, stroke, effects; then the picture's color adjustments */}
      <AppearanceSection
        look={look}
        t={t}
        radius={kind === 'box' || kind === 'image' || textFilled}
        {...(layerProps ? { aside: <PropButton element={element} type="boolean" actions={layerProps} t={t} /> } : {})}
      />
      <FillSection
        look={look}
        t={t}
        fills={[
          ...(textFilled ? [{ prop: bgProp, label: t('plugin.cut.inspector.background'), removable: true }] : []),
          ...(kind === 'box' && style.backgroundColor != null ? [{ prop: bgProp, label: t('plugin.cut.inspector.color'), removable: true }] : []),
          /* a shape's fill, as its CSS or its own fill="" attribute paints it */
          ...(kind === 'shape' && (style.fill != null || declaredKeys.has('fill')) ? [{ prop: 'fill', label: t('plugin.cut.inspector.color') }] : []),
        ]}
        add={kind === 'box' && style.backgroundColor == null ? { prop: bgProp, label: t('plugin.cut.inspector.color'), value: '#ffffff' } : null}
      />
      <EffectsSection look={look} t={t} stroke={kind !== 'shape' && !svgText} inner={kind === 'box' || textFilled} />
      <AdjustSection look={look} t={t} />
      {onEditOverride ? (
        <AdvancedSection
          t={t}
          css={rawDeclarations(overrideCss)}
          onCommit={(set) => {
            const patch: Record<string, string | null> = {};
            for (const [k, v] of Object.entries(set)) patch[camelOf(k)] = v;
            void commitOverride({ style: patch });
          }}
          {...(overrideStyleKeys.length ? {
            onClear: () => {
              const cleared: Record<string, null> = {};
              for (const key of overrideStyleKeys) cleared[key] = null;
              void commitOverride({ style: cleared });
            },
          } : {})}
        />
      ) : null}
      </React.Fragment>
    </InspectorWorkspace>
  );
}

/**
 * The words themselves, saved on blur — painted as they are typed, written once.
 */
/** Making a layer a property of its clip, and no longer: the inspector's ◇ (lib/component-props). */
export interface LayerPropsActions {
  /** The properties of the layer's clip now. */
  list: (element: StageElement) => ComponentProp[];
  /** Write them. */
  save: (element: StageElement, next: readonly ComponentProp[]) => void;
}

/**
 * ◇ beside the layer's words, its picture or its showing: makes it a property of the clip (named from what it is, renamed
 * in the clip's Properties), or, filled when it is one, takes the property away.
 */
function PropButton({ element, type, actions, t }: {
  element: StageElement; type: 'text' | 'image' | 'boolean'; actions: LayerPropsActions; t: T;
}) {
  const list = actions.list(element);
  const picture = element.picture;
  /* a frame holding one picture: the property is its <img>'s */
  const own = layerTarget(element);
  const target = type === 'image' && picture?.at ? { at: picture.at, ...(picture.n ? { n: picture.n } : {}) } : own;
  if (!target || (type === 'image' && !picture)) return null;
  const bound = propOf(list, type, target);
  const words = element.text?.value.replace(/\s+/g, ' ').trim() ?? '';
  const file = picture ? decodeURIComponent(picture.src.split(/[?#]/)[0]!.split('/').pop() ?? '').replace(/\.[^.]+$/, '') : '';
  const name = type === 'text' ? (words.length > 24 ? `${words.slice(0, 24)}…` : words) || t('plugin.cut.inspector.propText')
    : type === 'image' ? file || t('plugin.cut.inspector.picture')
      /* a layer named by its tag alone (div) is named by its picture, else its kind */
      : t('plugin.cut.inspector.propShowName').replace('{name}', element.label && element.label !== element.tag ? element.label
        : file || (element.kind === 'clip' ? element.label : layerKindLabel(t, element.kind)));
  const label = bound
    ? t('plugin.cut.inspector.propBound').replace('{name}', bound.name)
    : t(type === 'text' ? 'plugin.cut.inspector.propMakeText' : type === 'image' ? 'plugin.cut.inspector.propMakePicture' : 'plugin.cut.inspector.propMakeShow');
  const make = (): ComponentProp => (type === 'image'
    ? { name, type, kind: picture!.kind, ...target }
    : { name, type, ...target });
  return (
    <SectionAction label={label} onClick={() => actions.save(element, bound ? withoutProp(list, bound.name) : withProp(list, make()))}>
      <Diamond size={13} className={bound ? 'fill-[var(--accent)] text-[var(--accent)]' : ''} />
    </SectionAction>
  );
}

function TextSection({
  text, shared, onEditText, onPreviewText, onRefused, aside,
}: {
  text: NonNullable<StageElement['text']>;
  /** Beside the title: making the words a property of the clip. */
  aside?: React.ReactNode;
  /** How many copies share these words: changing them changes all, and the panel says so. */
  shared: number;
  onEditText: (edit: StageTextEdit) => Promise<StageEditFailure | null>;
  /** Paints the words as they are typed; on refusal paints the old words back (see send). */
  onPreviewText?: (loc: string, value: string) => void;
  onRefused: (message: string | null) => void;
}) {
  const t = useT();
  const [raw, setRaw] = React.useState(text.value);
  const [saving, setSaving] = React.useState(false);
  /* the picture paints the words as they are typed, and the layer is measured again from the picture: while typing,
     `text.value` is the typed words, not the written ones. What was written is kept from before the first key. */
  const written = React.useRef(text.value);
  const typing = React.useRef(false);
  React.useEffect(() => {
    if (typing.current) return;
    written.current = text.value;
    setRaw(text.value);
  }, [text.value]);
  React.useEffect(() => {
    typing.current = false;
    written.current = text.value;
    setRaw(text.value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text.loc]);
  const send = async (value: string) => {
    onRefused(null);
    setSaving(true);
    const loc = text.loc;
    const failed = await onEditText({ loc, value, expect: written.current });
    setSaving(false);
    typing.current = false;
    if (!failed) { written.current = value; return; }
    /* not written: the box and the picture go back to the written words, or it looks as if it took */
    setRaw(written.current);
    onPreviewText?.(loc, written.current);
    onRefused(failed.error);
  };
  /* Esc is "never mind": it blurs right after, and that blur still reads the half-typed words */
  const cancelled = React.useRef(false);
  const save = () => {
    if (cancelled.current) { cancelled.current = false; return; }
    if (raw === written.current) { typing.current = false; return; }
    void send(raw);
  };
  return (
    <Section
      id="text"
      title={t('plugin.cut.inspector.content')}
      aside={shared || aside ? (
        <span className="flex items-center gap-1.5">
          {shared ? <span className="text-[var(--text-faint)]">{t('plugin.cut.inspector.mapTextShared').replace('{n}', String(shared))}</span> : null}
          {aside}
        </span>
      ) : null}
    >
      <textarea
        value={raw}
        aria-label={t('plugin.cut.inspector.content')}
        onChange={(e) => {
          cancelled.current = false;
          typing.current = true;
          setRaw(e.target.value);
          /* the picture follows the words as they are typed; the write still waits for blur / Enter */
          onPreviewText?.(text.loc, e.target.value);
        }}
        onBlur={save}
        onKeyDown={(e) => {
          /* Enter saves, as every editor does; Shift+Enter is a new line */
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            (e.target as HTMLTextAreaElement).blur();
          }
          if (e.key === 'Escape') {
            cancelled.current = true;
            typing.current = false;
            setRaw(written.current);
            onPreviewText?.(text.loc, written.current);
            (e.target as HTMLTextAreaElement).blur();
          }
        }}
        rows={Math.min(6, Math.max(2, raw.split('\n').length))}
        className={`${fieldStyles.words} ${saving ? 'opacity-60' : ''}`}
      />
    </Section>
  );
}

/**
 * Several layers selected on the picture: how many, of what, and where their box is. They are moved together on
 * the picture (dragged, nudged, aligned from the menu); here what they share: their look, and their type when all
 * are text.
 */
function GroupPanel({ geometry, group, layers, onEditLayers, onPlace, t }: {
  geometry: StageGeometry;
  group: NonNullable<StageGeometry['group']>;
  layers?: readonly StageElement[];
  onEditLayers?: (list: LayerEdit[]) => Promise<string | null>;
  /** Their bounds typed: moved (x, y) or scaled in proportion (w, h). */
  onPlace?: (to: { x?: number; y?: number; w?: number; h?: number }) => void;
  t: T;
}) {
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const cell = (label: string, value: number, key: 'x' | 'y' | 'w' | 'h') => (
    <NumField
      label={label}
      prefix={key.toUpperCase()}
      value={Math.round(value * 10) / 10}
      {...(key === 'w' || key === 'h' ? { min: 1 } : {})}
      disabled={!onPlace}
      onCommit={(n) => onPlace?.({ [key]: n })}
    />
  );
  /* the layers selected: the app's list, else the picture's own (a marquee's, a Shift-click's) */
  const targets = (layers ?? group.elements ?? []).filter((l) => l.clipLoc);
  const look = targets.length && onEditLayers ? makeLook(targets, layerRead, {
    commit: (sets) => {
      setRefusal(null);
      void onEditLayers(sets.map(([element, set]) => ({ element, patch: { style: layerStyle(element, set) } })))
        .then((failed) => setRefusal(failed));
    },
  }) : null;
  const allText = targets.length > 0 && targets.every((l) => l.kind === 'text' && !isSvgTextTag(l.tag ?? ''));
  return (
    <InspectorWorkspace kind="multiple" label={t('plugin.cut.inspector.multiLayers').replace('{n}', String(group.n))}>
      {refusal ? <RefusalBanner message={refusal} onDismiss={() => setRefusal(null)} t={t} /> : null}
      <Section id="position" title={t('plugin.cut.inspector.position')}>
        <FieldRow label={t('plugin.cut.inspector.size')} aux={<LockToggle t={t} locked />}>{cell(t('plugin.cut.inspector.width'), geometry.w, 'w')}{cell(t('plugin.cut.inspector.height'), geometry.h, 'h')}</FieldRow>
        <FieldRow label={t('plugin.cut.inspector.place')}>{cell(t('plugin.cut.inspector.x'), geometry.x, 'x')}{cell(t('plugin.cut.inspector.y'), geometry.y, 'y')}</FieldRow>
      </Section>
      {look ? (
        <>
          {allText ? <TypographySection look={look} t={t} color="color" sample={targets[0]?.text?.value ?? ''} /> : null}
          <AppearanceSection look={look} t={t} radius={targets.every((l) => l.kind === 'box' || l.kind === 'image')} />
          <EffectsSection look={look} t={t} stroke={!targets.some((l) => l.kind === 'shape')} inner={targets.every((l) => l.kind === 'box')} />
          <AdjustSection look={look} t={t} />
        </>
      ) : null}
    </InspectorWorkspace>
  );
}

/* ───────────────────────────── a clip on the timeline ───────────────────────────── */

/** Whether a clip has a volume: sounds always, a video when it carries its own sound (a page has none). */
function blockHasVolume(b: TimelineBlock): boolean {
  return b.kind === 'voice' || b.kind === 'sfx' || b.kind === 'music' || Boolean(b.ownAudio);
}

/** The panel shows linear volume only: film.html writes `volume`, a code-shaped film `gainDb`; `1` is as is. */
function linearVolumeOf(b: TimelineBlock): number {
  return b.volume ?? filmGainDbToVolume(b.gainDb ?? 0);
}

/** One volume for a batch of clips: `volume` in film.html, `gainDb` otherwise (back to as-is removes the key). */
function volumeEdits(blocks: readonly TimelineBlock[], apply: FieldApply): ClipEdit[] {
  return blocks.flatMap((b) => {
    if (!b.loc || !blockHasVolume(b)) return [];
    const v = dbToVolume(apply(volumeToDb(linearVolumeOf(b))));
    if (v === round3(linearVolumeOf(b))) return [];
    if (parseFilmDocLoc(b.loc) != null) return [{ loc: b.loc, prop: 'volume', value: v }];
    return [{ loc: b.loc, prop: 'gainDb', value: filmVolumeToGainDb(v) ?? null }];
  });
}

/**
 * How long a clip can run on the film: until its source runs out (none for a still, or a page, which holds its last
 * frame past its end), and not into the next clip on its track, as a trim on the timeline stops there — unless the
 * timeline's magnet is on (`ripple`): then the next clip is pushed along.
 */
function longestSec(block: TimelineBlock, durSec: number, ripple: boolean): number | undefined {
  const bySource = block.room?.tailMs != null ? durSec + block.room.tailMs / 1000 : Infinity;
  const byNext = block.nextMs != null && !ripple ? (block.nextMs - block.startMs) / 1000 : Infinity;
  const sec = Math.min(bySource, byNext);
  /* down to the ms: rounded up, the length would reach a millisecond into the next clip or past the file */
  return Number.isFinite(sec) ? Math.floor(sec * 1000 + 1e-6) / 1000 : undefined;
}

/** A clip whose picture can be placed and dressed in film.html: a page, a video or a still, written there. */
function isPicture(b: TimelineBlock): boolean {
  return (b.kind === 'mg' || b.kind === 'video') && b.loc != null && parseFilmDocLoc(b.loc) != null;
}

/** A video of film.html: a picture of many frames, which a still is not. */
function isFootage(b: TimelineBlock): boolean {
  return b.kind === 'video' && isPicture(b) && Boolean(b.clipId && b.src && !filmSrcIsStill(b.src));
}

/** Whether a clip can play backwards: a video of the film with its own seconds. */
function canPlayBackwards(b: TimelineBlock): boolean {
  return b.kind === 'video' && canChangeSpeed(b) && !b.anchor?.still && b.loc != null && parseFilmDocLoc(b.loc) != null;
}

/** Whether any part of it plays slower than it was shot: where frames in between have a place. */
function playsSlowed(b: TimelineBlock): boolean {
  return clipSlowed({ time: [(b.inMs ?? 0) / 1000, partEndMs(b) / 1000], ...(b.speed != null ? { speed: b.speed } : {}), ...(b.curve ? { speedCurve: b.curve } : {}) });
}

type ClipTarget = { loc: string; css: string; look: ClipLook | null };

/** A clip's CSS property: its own `style`'s, else what the film's CSS gives it (its classes), as the player measured. */
function clipRead(tg: ClipTarget): LookRead {
  const measured: Record<string, string | undefined> = {
    'object-fit': tg.look?.fit, 'object-position': tg.look?.position, 'border-radius': tg.look?.radius, opacity: tg.look?.opacity,
    'mix-blend-mode': tg.look?.blend, 'clip-path': tg.look?.clip, filter: tg.look?.filter,
  };
  return (prop) => declared(tg.css, prop) ?? measured[prop];
}

/**
 * A clip's style with `set` written. "None of mine" takes the declaration out — unless the clip has none and its
 * classes give it a look (a `.card` with round corners): then the neutral value is written over them.
 */
function clipCss(tg: ClipTarget, set: LookSet): string {
  const read = clipRead(tg);
  const resolved: LookSet = {};
  for (const [prop, v] of Object.entries(set)) {
    resolved[prop] = v == null && declared(tg.css, prop) === undefined && !isNeutral(prop, read(prop)) ? NEUTRAL[prop] ?? null : v;
  }
  return withDeclarations(tg.css, resolved);
}

/** A Look over clips' own CSS: written as their `style`, shown while dragged with onPreviewLook. */
function clipsLook(
  targets: readonly ClipTarget[],
  commit: (edits: ClipEdit[]) => void,
  onPreviewLook?: (clipLoc: string, css: string | null) => void,
): Look {
  return makeLook(targets, clipRead, {
    commit: (sets) => commit(sets.map(([tg, set]) => ({ loc: tg.loc, prop: 'style', value: clipCss(tg, set) || null }))),
    preview: (sets) => { for (const [tg, set] of sets) onPreviewLook?.(tg.loc, clipCss(tg, set)); },
    revert: () => { for (const tg of targets) onPreviewLook?.(tg.loc, null); },
  });
}

/** The opacity's row and head with their keyframe marks, as AppearanceSection takes them. */
const opacityKeys = (keys: { k: TransformKeys; base: StaticTransform } | null, t: T): Partial<React.ComponentProps<typeof AppearanceSection>> => (keys ? {
  aside: <GroupKeyNav t={t} keys={keys.k} base={keys.base} props={OPACITY_PROPS} label={t('plugin.cut.inspector.keyAdd')} />,
  opacityKey: {
    value: keys.k.model.now('opacity') as number,
    moving: Boolean(keys.k.motion.opacity?.length),
    set: (n) => keys.k.commit(keys.k.model.set('opacity', n)),
    nav: <PropKeyMark t={t} keys={keys.k} prop="opacity" />,
  },
} : {});

/** The points of a shot's volume over its time that a piece of it has: those of the part of the file it plays. */
const pointsWithin = (keys: VolumeKeys, piece: TimelineBlock) => {
  const start = piece.inMs ?? 0;
  return volumeKeysWithin(keys.map(([s, level, ease]): VolumePoint => (ease ? [s, level, ease] : [s, level])), [start / 1000, partEndMs({ ...piece, inMs: start }) / 1000]);
};

/** A clip's look and its keyframes (null: as they are), written as one step. */
const lookAndMotion = (tg: ClipTarget, set: LookSet, motion: Motion | null): ClipEdit[] => [
  ...(Object.keys(set).length ? [{ loc: tg.loc, prop: 'style' as const, value: clipCss(tg, set) || null }] : []),
  ...(motion ? [{ loc: tg.loc, prop: 'motion' as const, value: Object.keys(motion).length ? (motion as unknown as Record<string, unknown>) : null }] : []),
];

/**
 * Pictures turned over along `axis`, or back (`to`), each where it is: what its crop leaves of it stays in its place,
 * and its shadow falls the way it did.
 */
function flipEdits(targets: readonly ClipTarget[], placed: readonly (Placed | null)[], axis: 'x' | 'y', to: boolean): ClipEdit[] {
  return targets.flatMap((tg, i): ClipEdit[] => {
    const read = clipRead(tg);
    const was = flipIn(read);
    if (Boolean(was?.[axis]) === to) return [];
    const next: Flip = { x: Boolean(was?.x), y: Boolean(was?.y), [axis]: to };
    const cast = shadowOf(read('filter'));
    const css = clipCss(tg, {
      '--of-flip': flipCss(next),
      ...(cast ? { filter: withShadow(read('filter'), seenShadow(cast, { x: axis === 'x', y: axis === 'y' })) } : {}),
    });
    const at = placed[i];
    const crop = cropOf(read('clip-path'));
    return [
      { loc: tg.loc, prop: 'style', value: css || null },
      ...(at && crop?.some((n) => n > 0) ? [{ loc: tg.loc, prop: 'box', value: compactBox(flippedInPlace(at.value, at.own, crop, was, next), at.own) } as ClipEdit] : []),
    ];
  });
}

/** Whether a clip's box reaches every edge of the stage. */
const coversStage = (g: StageGeometry) => g.x <= 0.5 && g.y <= 0.5 && g.x + g.w >= g.stage.w - 0.5 && g.y + g.h >= g.stage.h - 0.5;

/** Whether a clip's picture covers every part of the stage, so that nothing behind it is seen: a still that may be see-through does not count. */
function hidesStage(look: Look, { src = '', size: own }: TimelineBlock, geo: StageGeometry | null): boolean {
  if (!own || !geo || geo.r || !coversStage(geo) || (filmSrcIsStill(src) && !/\.jpe?g(?:[?#]|$)/i.test(src))) return false;
  const k = Math.min(geo.w / own.w, geo.h / own.h);
  const whole = own.w * k >= geo.w - 1 && own.h * k >= geo.h - 1;
  const none = (v: string | undefined) => !v || v === 'none' || v === '0';
  return look.common((read) => (whole || /^(cover|fill)$/.test(read('object-fit') ?? ''))
    && none(read('clip-path')) && none(read('mask-image')) && none(read('--of-cutout')) && !parseFloat(read('border-radius') ?? '0')) === true;
}

/** What is behind a clip put behind every other video and still of the film. */
function backdropOnAll(host: ColorHost | undefined, ids: readonly (string | undefined)[]): { others: number; onAll?: (fill: string | null) => Promise<string | null> } {
  const others = (host?.clips?.() ?? []).filter((c) => !ids.includes(c.id));
  return host && others.length ? {
    others: others.length,
    onAll: (fill) => host.commit({ files: [], styles: others.map((c) => ({ id: c.id, style: withDeclarations(c.style ?? '', { '--of-fill': fill }) || null })) }, 'plugin.cut.history.stepStyle'),
  } : { others: 0 };
}

/**
 * Properties written on every footage and still of the film but the clips in hand (at `own`), as one change: how many
 * there were, null when it was refused. Undefined where there is no other.
 */
function effectsToAll(host: EffectsHost, own: readonly string[], commit: (edits: ClipEdit[]) => Promise<string | null>): ((set: LookSet) => Promise<number | null>) | undefined {
  const others = host.clips().filter((c) => !own.includes(c.loc));
  return others.length ? async (set) => {
    const edits = others.flatMap((c): ClipEdit[] => {
      const css = clipCss({ ...c, look: null }, set);
      return css === c.css ? [] : [{ loc: c.loc, prop: 'style', value: css || null }];
    });
    return await commit(edits) == null ? others.length : null;
  } : undefined;
}

/**
 * One whole clip selected on the timeline. Every field writes back to the clip at `block.loc`; a clip without one
 * can only be looked at.
 */
function ClipPanel({
  block, onMain, speedFloor, geometry, stage, onEdit, onPreviewClip, onAnimate, pageChangesOf, replaceEntries, onChangeVoice, onReselect, onPlayClip, templateSection, motionSection, clipLookOf, onPreviewLook, onStartCrop, onEditMask, maskAsk,
  onMaskAsked, fades, volumeKeys, sound, playhead, propsHostOf, motion, fps = 30, onTrack, onFollow, visionStatus, visionPortrait, visionPreview, processedStatus, colorHost, effectsHost,
}: {
  colorHost?: ColorHost;
  effectsHost?: EffectsHost;
  volumeKeys?: ReadonlyMap<string, VolumeKeys>;
  sound?: ClipSoundHost;
  playhead?: PlayheadHost;
  onTrack?: TrackOpener;
  /** Follows something through a file's pictures (filmApi.follow). */
  onFollow?: FollowReader;
  visionStatus?: VisionStatusReader;
  visionPortrait?: BeautyPortraitCapturer;
  processedStatus?: ProcessedReader;
  visionPreview?: PreviewRenderControl;
  fades?: ReadonlyMap<string, FadeMs>;
  motion?: ClipMotionHost;
  fps?: number;
  propsHostOf?: (block: TimelineBlock) => PropsHost | null;
  replaceEntries?: (pieces: readonly TimelineBlock[]) => ContextMenuEntry[];
  onChangeVoice?: (block: TimelineBlock) => void;
  onReselect?: (block: TimelineBlock) => void;
  onPlayClip?: (clipId: string) => void;
  /** The template of the library the picked clips all belong to, shown first (TemplateSection); null when they are not one template's. */
  templateSection?: (blocks: readonly TimelineBlock[]) => React.ReactNode;
  /** A clip's animation: how it comes in, goes out, moves while shown (ClipMotionSection); null when it takes none. */
  motionSection?: (pieces: readonly TimelineBlock[], each?: boolean) => React.ReactNode;
  block: TimelineBlock;
  /** On the main track, where the magnet acts. */
  onMain: boolean;
  /** How slow its speed can go without the magnet (FilmInspector speedFloorOf). */
  speedFloor?: number;
  geometry?: StageGeometry | null;
  /** The film's stage: with the clip's own size, where it lands when it is not on screen to measure. */
  stage: { w: number; h: number };
  badges?: readonly string[] | undefined;
  onEdit?: (edits: ClipEdit[]) => Promise<string | null>;
  onPreviewClip?: (clipLoc: string, patch: Partial<MgTransform> | null) => void;
  onAnimate?: (clipId: string) => void;
  pageChangesOf?: (clipLoc: string) => PageChanges | null;
  clipLookOf?: (clipLoc: string) => { css: string; look: ClipLook | null; cls?: string } | null;
  onPreviewLook?: (clipLoc: string, css: string | null) => void;
  onStartCrop?: () => void;
  onEditMask?: (session: MaskSession | null) => void;
  maskAsk?: { shape: MaskShape | 'none'; n: number } | null;
  onMaskAsked?: () => void;
}) {
  const t = useT();
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const loc = block.loc;
  const editable = Boolean(loc && onEdit);
  const docLoc = loc != null && parseFilmDocLoc(loc) != null;
  const readPageChanges = React.useCallback(() => (pageChangesOf && loc ? pageChangesOf(loc) : null), [pageChangesOf, loc]);
  /** Written; what comes back says why not (null: it was). */
  const commit = (edits: ClipEdit[]): Promise<string | null> => {
    if (!onEdit || !edits.length) return Promise.resolve(null);
    setRefusal(null);
    return onEdit(edits).then((failed) => {
      if (!failed) return null;
      /* the picture must not keep a place or a look the film does not have */
      if (loc && edits.some((e) => e.prop === 'box')) onPreviewClip?.(loc, null);
      if (loc && edits.some((e) => e.prop === 'style')) onPreviewLook?.(loc, null);
      if (edits.some(ofSound)) sound?.preview(null);
      setRefusal(plainClipRefusal(failed));
      return failed;
    });
  };
  const what = clipWhat(block);
  const words = isTextClip(block.src);
  /* what was changed inside its page; a line of words' are its own fields */
  const inPage = useChangesInPage(block.kind === 'mg' && docLoc && pageChangesOf && !words ? readPageChanges : null);
  const picture = isPicture(block);
  const own = block.size ?? null;
  const geo = geometry ?? (own ? computedGeometry(block, own, stage) : null);
  const lookOf = picture && clipLookOf && loc ? clipLookOf(loc) : null;
  /* a filter on a track of its own grades what is under it (FilterLayerSection): no look of its own */
  const target: ClipTarget | null = lookOf && loc && !isFilterLayer(block.src) ? { loc, css: lookOf.css, look: lookOf.look } : null;
  const look = target ? clipsLook([target], commit, onPreviewLook) : null;
  const footage = isFootage(block);
  const processed = useProcessed(footage ? look : null, block.clipId ? [block.clipId] : [], processedStatus);
  /* its sound can be changed: film.html's video or sound */
  const heard = sound && editable && docLoc && block.clipId && blockHasVolume(block) ? sound : null;
  /* the same host while the same clip is in hand: the section reads the page again when its overrides change */
  const propsHost = React.useMemo(
    () => (block.kind === 'mg' && docLoc && propsHostOf ? propsHostOf(block) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [propsHostOf, block.clipId, block.kind, docLoc],
  );
  /* the playhead while paused (it is not followed frame by frame as the film plays): where its keyframes' values are read */
  const headMs = React.useSyncExternalStore(playhead?.store.subscribe ?? NO_STORE.subscribe, () => (playhead?.store.get() ?? NO_STORE.get()).ms, () => 0);
  /* its keyframes (position, size, rotation, opacity), each a diamond beside its own field: they move it on top of
     its own box, its own opacity */
  const keys = ((): { k: TransformKeys; base: StaticTransform } | null => {
    if (!picture || !motion || !playhead || !block.clipId || !docLoc || !own || !geo || !loc) return null;
    /* its own transform under its keyframes: the box's top left, its scale of its own size, its turn, its opacity */
    const placed = { kind: block.kind, own, box: block.box, stage, css: lookOf?.css ?? '' };
    const { base } = staticTransform(placed, geo.box);
    const m = motion.of(block.clipId);
    const local = headMs >= block.startMs - 1 && headMs <= block.endMs + 1 ? (headMs - block.startMs) / 1000 : null;
    const frame = 1 / fps;
    const model = transformModel(m, base, local, (block.endMs - block.startMs) / 1000, frame);
    return {
      base,
      k: {
        model, motion: m, frame,
        commit: (c) => { if (c) void commit(transformEdits(loc, placed, c.motion, c.base, geo.box)); },
        edits: (c) => transformEdits(loc, placed, c.motion, c.base, geo.box),
        onSeek: (s) => playhead?.onSeek(block.startMs + s * 1000),
      },
    };
  })();

  /* the same, for its mask and its color to move by */
  const moves: ClipKeys | null = keys && target ? {
    motion: keys.k.motion,
    at: keys.k.model.on ? keys.k.model.at : null,
    frame: keys.k.frame,
    commit: (next, set) => void commit(lookAndMotion(target, set, next)),
    onSeek: keys.k.onSeek,
  } : null;

  /* with the picture's looks; a sound's, with its volume */
  const fading = docLoc && block.clipId ? <FadeRow t={t} blocks={[block]} fades={fades} commit={commit} /> : null;

  return (
    /* a line of words of the library's text component remembers its own category, Text the first time */
    <InspectorWorkspace kind={words ? 'text' : what}>
      {refusal ? (
        <RefusalBanner message={refusal} onDismiss={() => setRefusal(null)} t={t} />
      ) : null}
      {!editable ? (
        <div className="px-4 pt-4"><Note>{t('plugin.cut.inspector.noEdit')}</Note></div>
      ) : (
        <>
          {/* a page's properties first: what it offers to change */}
          {/* a line of words of the library's text component: its own text, word art and motion; any other page its properties */}
          {/* a template of the library first: its places, its words, picked whole */}
          {templateSection?.([block])}
          {isFilterLayer(block.src) && lookOf && loc ? (
            <FilterLayerSection css={lookOf.css} onPreview={(css) => onPreviewLook?.(loc, css)}
              onCommit={(css) => commit([{ loc, prop: 'style', value: css }])} />
          ) : null}
          {propsHost && isTextClip(block.src) ? (
            /* vh is interpreted against the saved box; a live text preview refits its box on each keystroke. */
            <TextInspector texts={[{ host: propsHost, boxH: own ? computedGeometry(block, own, stage).h : undefined }]} commit={([next]) => commit([saidEdit(loc!, next!)])} />
          ) : propsHost && offersProperties(propsHost) ? (
            <PropertiesSection host={propsHost} commit={(next) => commit([{ loc: loc!, prop: 'overrides', value: next as unknown as Record<string, unknown> | null }])} />
          ) : null}
          {picture && own && geo ? (
            <ClipPositionSection
              t={t}
              loc={loc!}
              page={block.kind === 'mg'}
              words={words}
              own={own}
              placed={block.box != null}
              geometry={geo}
              value={clipTransform(block, own, stage)}
              onCommit={commit}
              keys={keys}
              {...(look && target && block.kind === 'video' ? {
                flip: look.common(flipIn),
                onFlip: (axis: 'x' | 'y', to: boolean) => { void commit(flipEdits([target], [placedOf(block, stage)], axis, to)); },
              } : {})}
              {...(onPreviewClip ? { onPreview: (patch: Partial<MgTransform> | null) => onPreviewClip(loc!, patch) } : {})}
              {...(onAnimate && block.clipId ? { onAnimate: () => onAnimate(block.clipId!) } : {})}
            />
          ) : null}
          {/* how it comes in, goes out and moves while shown */}
          {motionSection?.([block])}
          {look ? (
            <>
              {words ? null : (
                <CropSection
                  look={look}
                  t={t}
                  fit={block.kind === 'video'}
                  framing={block.kind === 'video'}
                  box={geo ? { w: geo.w, h: geo.h } : null}
                  own={own}
                  /* cropping on the picture is a video's or a still's (a page, a sticker, crops by its numbers here) */
                  {...(onStartCrop && block.kind === 'video' ? { onStartCrop } : {})}
                />
              )}
              {block.kind === 'video' ? <BackdropSection look={look} t={t} whole={!geo || coversStage(geo)} hidden={hidesStage(look, block, geo)} {...backdropOnAll(colorHost, [block.clipId])} /> : null}
              <AppearanceSection look={look} t={t} radius={!words} {...opacityKeys(keys, t)}>
                {fading}
              </AppearanceSection>
              <EffectsSection look={look} t={t} stroke={!words} shadow={!words} />
              {/* what is done from frame to frame: a still has one */}
              {footage ? <PictureQualitySection look={look} status={processed} /> : null}
              {block.kind === 'video' && block.clipId ? (
                <VideoEffectsSection look={look} clipIds={[block.clipId]} still={Boolean(block.src && filmSrcIsStill(block.src))} clip={{ loc: target!.loc, id: block.clipId, ...(own ? { ratio: own.w / own.h } : {}) }}
                  openTrack={trackIn(block, onTrack)} readStatus={visionStatus} capturePortrait={visionPortrait} previewControl={visionPreview}
                  {...(onTrack && footage && !block.anchor?.still ? { openErase: () => onTrack(block, undefined, () => {}, true) } : {})}
                  {...(effectsHost ? { host: effectsHost, toAll: effectsToAll(effectsHost, [target!.loc], commit) } : {})} />
              ) : null}
              <MaskSection
                look={look}
                t={t}
                box={geo ? { w: geo.w, h: geo.h } : null}
                target={{ kind: 'clip', clipLoc: target!.loc }}
                {...(onEditMask ? { onEditMask } : {})}
                {...(maskAsk ? { ask: maskAsk } : {})}
                {...(onMaskAsked ? { onAsked: onMaskAsked } : {})}
                keys={moves}
                footage={footage ? footageOf(block, [block], look, own, geo, onFollow) : null}
              />
              {/* a video's color is files of the project, graded at its own depth (inspector-color); what it had in
                  CSS before is still shown, to be taken off */}
              {colorHost && block.kind === 'video' && block.clipId ? (
                <>
                  <FilterSection look={look} t={t} />
                  <ClipColorSection clips={[{ id: block.clipId, style: lookOf?.css }]} look={look} host={colorHost} t={t} keys={moves}
                    place={{ target: { kind: 'clip', clipLoc: target!.loc }, pictures: [own ?? geo], ...(onEditMask ? { onEditMask } : {}) }} />
                  {cssColorTouched(look) ? <AdjustSection look={look} t={t} /> : null}
                </>
              ) : (
                <>
                  <FilterSection look={look} t={t} {...(words ? { id: 'tone-filter' as const } : {})} />
                  <AdjustSection look={look} t={t} {...(words ? { id: 'tone' as const } : { finish: true })} />
                </>
              )}
            </>
          ) : null}
          {block.anchor?.move || block.anchor?.resize === 'end' ? <TimingSection t={t} block={block} onMain={onMain} {...(footage && look ? { smooth: <SmoothSlowRow look={look} slowed={playsSlowed(block)} status={processed} /> } : {})} {...(speedFloor != null ? { speedFloor } : {})} {...(onReselect ? { onReselect } : {})}
            {...(playhead ? { playhead } : {})} {...(onPlayClip ? { onPlayClip } : {})} {...(heard ? { sound: heard } : {})} commit={commit} /> : null}
          {blockHasVolume(block) ? (() => {
            const voice = onChangeVoice && canChangeVoice(block) ? (
              <Section id="voice" title={t('plugin.cut.voiceChange.inspector')} bare>
                <button type="button" data-change-voice-open="" onClick={() => onChangeVoice(block)} className={fieldStyles.go}>
                  <Speech size={15} />
                  <span>{t('plugin.cut.voiceChange.inspector')}</span>
                  <ChevronRight size={14} />
                </button>
              </Section>
            ) : null;
            const live = heard ? volumeHeard([block], heard) : {};
            /* its keyframes where its volume can change over its time: film.html's video or sound, the playhead known */
            return (
              <>
                {playhead && docLoc && block.clipId ? (
                  <VolumeKeysSection t={t} title={t('plugin.cut.inspector.gainDb')} block={block} keys={volumeKeys?.get(block.clipId) ?? null} playhead={playhead} fps={fps}
                    field={(value, onCommit, nav, keyed) => <VolumeField value={value} t={t} onCommit={onCommit} nav={nav} {...(keyed ? {} : live)} />}
                    plain={(apply) => volumeEdits([block], apply)} commit={(edits) => { void commit(edits); }}>
                    {look ? null : fading}
                  </VolumeKeysSection>
                ) : (
                  <Section id="sound" title={t('plugin.cut.inspector.gainDb')}>
                    <VolumeField value={linearVolumeOf(block)} t={t} onCommit={(apply) => commit(volumeEdits([block], apply))} {...live} />
                    {look ? null : fading}
                  </Section>
                )}
                {heard ? <ClipSoundSections t={t} blocks={[block]} host={heard} commit={commit} change={voice} /> : voice}
              </>
            );
          })() : fading && !look ? <Section id="fades" title={t('plugin.cut.inspector.fades')} bare>{fading}</Section> : null}
          {block.src && replaceEntries && block.clipId && !words ? <SourceSection src={block.src} pieces={[block]} entries={replaceEntries} t={t} /> : null}
          {target && lookOf ? (
            <AdvancedSection
              t={t}
              css={rawDeclarations(target.css)}
              onCommit={(set) => commit([{ loc: target.loc, prop: 'style', value: withDeclarations(target.css, set) || null }])}
              {...(lookOf.cls != null ? {
                cls: { value: lookOf.cls, onCommit: (next: string | null) => commit([{ loc: target.loc, prop: 'class', value: next }]) },
              } : {})}
            >
              {propsHost && !words && !isLibraryClip(block.src ?? '') && !offersProperties(propsHost) ? <AddProperty host={propsHost} /> : null}
              {inPage ? (
                <PageChangesList
                  changes={inPage}
                  /* the clip's own entry (its fades) is not a change inside the page: it stays */
                  onRemove={(list) => {
                    const own = readPageChanges()?.own ?? [];
                    const next = [...own, ...list];
                    void commit([{ loc: loc!, prop: 'overrides', value: next.length ? next as unknown as Record<string, unknown> : null }]);
                  }}
                  t={t}
                />
              ) : null}
            </AdvancedSection>
          ) : null}
        </>
      )}
    </InspectorWorkspace>
  );
}

/** The file a clip plays, its name a menu: another file of the project in its place, or one from this computer (use-editor-tools). */
function SourceSection({ src, pieces, entries, t }: { src: string; pieces: readonly TimelineBlock[]; entries: (pieces: readonly TimelineBlock[]) => ContextMenuEntry[]; t: T }) {
  const ref = React.useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; top: number; items: ContextMenuEntry[] } | null>(null);
  const name = src.split(/[?#]/)[0]!.split('/').pop() || src;
  return (
    <Section id="source" title={t('plugin.cut.inspector.workspace.source')} bare>
      <FieldRow label={t('plugin.cut.inspector.workspace.source')}>
        <button
          ref={ref}
          type="button"
          title={src}
          aria-haspopup="menu"
          aria-expanded={Boolean(menu)}
          onClick={() => {
            if (menu) { setMenu(null); return; }
            const r = ref.current!.getBoundingClientRect();
            setMenu({ x: r.right, y: r.bottom + 4, top: r.top - 4, items: entries(pieces) });
          }}
          className={fieldStyles.swap}
        >
          <span>{name}</span>
          <em>{t('plugin.cut.editorTools.replaceButton')}</em>
        </button>
      </FieldRow>
      {menu ? <ContextMenu x={menu.x} y={menu.y} flipTo={menu.top} align="end" dense items={menu.items} trigger={ref} onClose={() => setMenu(null)} /> : null}
    </Section>
  );
}

/**
 * Start, length, in point and speed, as timecodes (frames at the project's rate, as the player counts them) or seconds;
 * and the source bar: the whole file, the part the clip plays drawn on it — dragged, the clip plays another part of
 * its file in the same place (a slip); its ends dragged, it is trimmed.
 *
 * `at` is written the way dragging writes it, from the parent window; `end` is `in point + length` in source time
 * when there is an in point, else (a still) the right edge in the parent window.
 */
function TimingSection({ t, block, onMain, speedFloor, onReselect, playhead, onPlayClip, sound, smooth, commit }: {
  t: T;
  block: TimelineBlock;
  onMain: boolean;
  /** How slow its speed can go without the magnet, the clips linked to it counted (FilmInspector speedFloorOf). */
  speedFloor?: number;
  /** Another part of its file, picked on the whole file (ReselectDialog): the button under the source bar. */
  onReselect?: (block: TimelineBlock) => void;
  playhead?: PlayheadHost | null;
  /** Plays the clip from its start, once a curve is put on it. */
  onPlayClip?: (clipId: string) => void;
  /** For footage: its frames in between, under its speed (SmoothSlowRow). */
  smooth?: React.ReactNode;
  /** The clip has a sound: whether its pitch goes with its speed. */
  sound?: ClipSoundHost;
  commit: (edits: ClipEdit[]) => Promise<string | null> | void;
}) {
  const [unit, setUnit] = useTimeUnit();
  const [writingReverse, setWritingReverse] = React.useState(false);
  const loc = block.loc!;
  const parentSec = (block.anchor?.parentStartMs ?? 0) / 1000;
  const durSec = (block.endMs - block.startMs) / 1000;
  /* the timeline's magnet, on the main track: a longer clip pushes the next one along (a ripple), so the next one is
     no limit */
  const magnet = useTimelinePrefs().magnet && onMain;
  const maxDurSec = longestSec(block, durSec, magnet);
  const k = block.speed ?? 1;
  /* slowed down, the clip gets longer on the film: without the magnet, no slower than fits before the next clip, and
     the clips linked to it before theirs (they take the speed too) */
  const fitSpeed = speedFloor ?? (block.nextMs != null && block.nextMs > block.startMs
    ? Math.ceil(((durSec * k) / ((block.nextMs - block.startMs) / 1000)) * 100) / 100
    : FILM_SPEED_MIN);
  const minSpeed = magnet ? FILM_SPEED_MIN : Math.max(FILM_SPEED_MIN, fitSpeed);
  const trimFrom = block.anchor?.trimFrom;
  const reverse = block.reverse === true;
  const timecode = unit === 'timecode';
  /* a frame of the project's rate: the step of the arrows on a time field, and what a typed `12f` counts in */
  const fps = useTimecodeFps();
  const time = {
    ctx: { time: true, fps },
    step: 1 / fps,
    ...(timecode ? { format: (s: number) => formatTimecode(s * 1000) } : { unit: 's' }),
  };
  const span = Math.max(0, Math.min(durSec * k, (block.sourceDurMs ?? Infinity) / 1000 - (trimFrom ?? 0)));
  const trimTo = (trimFrom ?? 0) + span;
  const sourceTailMs = reverse ? block.room?.headMs : block.room?.tailMs;
  /* The in point is the first source moment played. Drawing the source left to right still uses chronological endpoints. */
  const slipMax = trimFrom == null ? 0 : block.curve && block.sourceDurMs != null ? round3(block.sourceDurMs / 1000 - span) : sourceTailMs != null
    ? round3(trimFrom + (sourceTailMs / 1000) * k)
    : round3(Math.max(0, trimTo - 0.01));
  const wholeFile = trimFrom != null && trimFrom <= 0 && slipMax <= 0;
  const slipTo = (n: number) => {
    /* the in point slips the source, it does not change the length: the clip stays where and as long as it is */
    commit([
      { loc, prop: 'start', value: round3(n), from: round3(trimFrom!) },
      { loc, prop: 'end', value: round3(n + span), from: round3(trimTo) },
      /* its speed bends at the same moments of the clip, on whatever part of the file is there now */
      ...(block.curve ? [{ loc, prop: 'speedCurve', value: curveSlid(block.curve, (round3(n) - round3(trimFrom!)) * 1000) }] : []),
    ].filter((e) => !('from' in e) || e.value !== e.from));
  };
  const lengthTo = (n: number) => {
    /* `time=[start,end]` is a window in source time. Keep the endpoint played first fixed and move the other one.
       A still has no window; its `end` is the right edge on the film. */
    const edge = block.curve ? sourceMsAt(block, n * 1000) / 1000 : reverse ? trimTo - n * k : (trimFrom ?? 0) + n * k;
    commit(trimFrom != null
      ? [{
        loc,
        prop: reverse ? 'start' : 'end',
        value: reverse
          ? Math.max(0, round3(edge))
          : Math.min(round3(edge), block.sourceDurMs != null ? block.sourceDurMs / 1000 : Infinity),
        from: round3(reverse ? trimFrom : trimTo),
      }]
      : [{ loc, prop: 'end', value: round3(block.startMs / 1000 - parentSec + n), from: round3(block.endMs / 1000 - parentSec) }]);
  };
  /* a video, a sound or a page (an MG, a title, a compound clip) */
  const canSpeed = canChangeSpeed(block);
  const canReverse = canPlayBackwards(block);
  const changeReverse = async (next: boolean) => {
    setWritingReverse(true);
    try { await commit([{ loc, prop: 'reverse', value: next ? true : null }]); }
    finally { setWritingReverse(false); }
  };
  /* a speed that changes over the clip: its points, and their average (how long it lasts), in one edit */
  const bendTo = async (points: SpeedPoint[] | null, fresh: boolean) => {
    const next = points ? writtenCurve(points, block) : { curve: null, speed: 1 };
    const failed = await commit([{ loc, prop: 'speedCurve', value: next.curve }, { loc, prop: 'speed', value: next.speed, from: k }]);
    if (!failed && points && fresh && block.clipId) onPlayClip?.(block.clipId);
    return failed ?? null;
  };
  /* its speed first, then when it is on and which part of it plays; a still has only when */
  const paced = trimFrom != null && canSpeed && !isFilterLayer(block.src ?? '');
  /* what plays the same from any moment of it (a picture, a filter, a line of words) has no part to start from */
  const startsAnywhere = Boolean(block.src) && (filmSrcIsStill(block.src!) || isFilterLayer(block.src!) || isTextClip(block.src!));
  return (
    <>
    {paced ? (
      <SpeedSection
        key={block.clipId ?? block.id}
        t={t}
        id={block.clipId ?? block.id}
        speed={k}
        min={minSpeed}
        lengthMs={block.endMs - block.startMs}
        /* the source range stays; the clip gets shorter or longer on the film (its sound keeps its pitch) */
        onCommit={(next) => commit([{ loc, prop: 'speed', value: next, from: k }])}
        {...(block.kind !== 'mg' && parseFilmDocLoc(loc) != null ? { curve: {
          points: shownPoints(block), on: Boolean(block.curve), sourceMs: span * 1000, block, ...(playhead ? { playhead } : {}), onCommit: bendTo,
        } } : {})}
      >
        {/* why it cannot get slower: the next clip; the magnet would push it along instead */}
        {!magnet && minSpeed > FILM_SPEED_MIN ? <Note data-speed-limit="">{t('plugin.cut.inspector.speedLimit').replace('{n}', String(minSpeed))}</Note> : null}
        {canReverse ? <ToggleRow label={t('plugin.cut.inspector.reverse')} on={reverse} disabled={writingReverse} onChange={(next) => { void changeReverse(next); }} /> : null}
        {sound ? <PitchWithSpeed t={t} blocks={[block]} host={sound} commit={commit} /> : null}
        {smooth}
      </SpeedSection>
    ) : null}
    <Section
      id={paced ? 'timing' : 'time'}
      title={t('plugin.cut.inspector.timing')}
      aside={(
        <div role="radiogroup" aria-label={t('plugin.cut.inspector.timeUnit')} className={fieldStyles.units}>
          {(['timecode', 'seconds'] as const).map((u) => (
            <button
              key={u}
              type="button"
              role="radio"
              aria-checked={unit === u}
              title={t(u === 'timecode' ? 'plugin.cut.inspector.timeTimecode' : 'plugin.cut.inspector.timeSeconds')}
              onClick={() => setUnit(u)}
            >
              {t(u === 'timecode' ? 'plugin.cut.inspector.unitTimecode' : 'plugin.cut.inspector.timeSeconds')}
            </button>
          ))}
        </div>
      )}
    >
      {block.anchor?.move ? (
        <FieldRow label={t('plugin.cut.inspector.at')}>
          <NumField
            label={t('plugin.cut.inspector.at')}
            prefix={<ArrowRightToLine size={13} />}
            value={round3(block.startMs / 1000 - parentSec)}
            min={0}
            {...time}
            onCommit={(n) => commit([{ loc, prop: 'at', value: round3(n), from: round3(block.startMs / 1000 - parentSec) }])}
          />
        </FieldRow>
      ) : null}
      {block.anchor?.resize === 'end' ? (
        <FieldRow label={t('plugin.cut.inspector.duration')}>
          <NumField
            label={t('plugin.cut.inspector.duration')}
            prefix={<MoveHorizontal size={13} />}
            value={round3(durSec)}
            min={1 / fps}
            {...(maxDurSec != null ? { max: maxDurSec } : {})}
            {...time}
            onCommit={lengthTo}
          />
        </FieldRow>
      ) : null}
      {/* where in its file it starts: not with all of the file played */}
      {trimFrom != null && !wholeFile && !startsAnywhere ? (
        <FieldRow label={t('plugin.cut.inspector.inPoint')}>
          <NumField
            label={t('plugin.cut.inspector.inPoint')}
            prefix={<Scissors size={13} />}
            value={round3(reverse ? trimTo : trimFrom)}
            min={reverse ? round3(span) : 0}
            max={round3(slipMax + (reverse ? span : 0))}
            {...time}
            onCommit={(n) => slipTo(reverse ? n - span : n)}
          />
        </FieldRow>
      ) : null}
      {trimFrom != null && block.sourceDurMs != null && block.sourceDurMs > 0 && block.anchor?.resize === 'end' && !block.anchor.still ? (
        <SourceBar t={t} block={block} timecode={timecode} onSlip={slipTo} onCommit={commit} maxDurSec={maxDurSec} trimTo={trimTo} />
      ) : null}
      {/* the same, large (重选时段): the file's pictures and the part played, dragged and played before it is kept */}
      {onReselect && reselectable(block) ? (
        <button type="button" data-reselect-open="" disabled={reselectable(block) === 'whole'} onClick={() => onReselect(block)}
          title={reselectable(block) === 'whole' ? t('plugin.cut.reselect.wholeUsed') : t('plugin.cut.reselect.hint')}
          className={fieldStyles.button}>
          <GalleryHorizontal size={14} />
          {t('plugin.cut.reselect.button')}
        </button>
      ) : null}
    </Section>
    </>
  );
}

/** The slider's resolution: places along it, from the slowest speed to the fastest. */
const SPEED_PLACES = 1000;
/**
 * The clip whose speed slider was last moved by a key, and when: the section is drawn again as the write lands (the
 * clip is read again), and the slider, new, takes the keyboard back so the next key goes on from there.
 */
let speedKeyed: { id: string; at: number } | null = null;

/** The clips whose speed is looked at the other way than they have it (one speed, a curve): it stays as each edit draws the panel again. */
const bentShown = new Map<string, boolean>();
function useBent(id: string, on: boolean): [boolean, (next: boolean) => void] {
  const [, draw] = React.useReducer((n: number) => n + 1, 0);
  return [bentShown.get(id) ?? on, (next) => {
    bentShown.set(id, next);
    if (bentShown.size > 100) bentShown.delete(bentShown.keys().next().value!);
    draw();
  }];
}

/** The speeds a click away. */
const SPEED_CHIPS = [0.5, 1, 1.5, 2, 4, 8] as const;

/**
 * A clip's speed, as editors give it: the usual ones a click away, a slider on a log scale (0.1× to 1× takes as much
 * room as 10× to 100×) with its stops marked, and the number beside it for an exact one; or how long it should last, typed under
 * them, which works the speed out. Clicked, it takes the speed there. Dragged, it says the
 * speed and how long the clip lasts then, and writes nothing; let go, it is written once (one undo step), and shown
 * until the clip has it. Its knob pressed and let go moves nothing; a double-click puts it back to 1×, as the reset
 * does. Its keys (arrows, Page Up / Down, Home, End) write 400 ms after the last. Never slower than `min` (the clip
 * after it, or after a clip linked to it, without the magnet). For several clips, their speed is MIXED where they
 * differ, and what it says is how long they last together (`lengthAt`).
 */
function SpeedSection({ t, id, speed, min, lengthMs, lengthAt, note, curve, onCommit, children }: {
  t: T;
  /**
   * The clip's id in film.html (it stays when the timeline numbers its tracks again): the keyboard comes back to the
   * slider of the same clip (speedKeyed).
   */
  id: string;
  speed: number | Mixed;
  min: number;
  /** How long the clip lasts on the film now (ms). */
  lengthMs: number;
  /** How long it lasts at a speed (ms); by default its source over that speed. */
  lengthAt?: (speed: number) => number;
  /** Beside its title: how many clips it is for. */
  note?: string;
  /** For footage: its speed over its time (SpeedCurve). A speed set beside it is one for all of the clip again. */
  curve?: Omit<SpeedCurveProps, 't' | 'id'>;
  /** Writes it; what comes back says why not (null: it was written). */
  onCommit: (speed: number) => Promise<string | null> | void;
  children?: React.ReactNode;
}) {
  const [bent, setBent] = useBent(id, curve?.on ?? false);
  const [slide, setSlide] = React.useState<number | null>(null);
  /* the keys' write, waiting for the last of them */
  const keyTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  /* the press on the slider: where it began, whether the pointer moved since, whether the knob went to it at once (the
     press was on the slider beside its knob: the browser moves the knob there before the pointer moves) */
  const press = React.useRef<{ x: number; moved: boolean; jumped: boolean } | null>(null);
  /* the speed being written: shown until the clip has it, or the write is refused */
  const writing = React.useRef<number | null>(null);
  const rangeRef = React.useRef<HTMLInputElement | null>(null);
  React.useEffect(() => {
    if (speedKeyed?.id === id && performance.now() - speedKeyed.at < 2000 && document.activeElement === document.body) rangeRef.current?.focus();
    return () => { if (keyTimer.current) clearTimeout(keyTimer.current); };
  }, [id]);
  /* the clip's speed changed (written, undone, another edit): it is what is shown */
  React.useEffect(() => { writing.current = null; setSlide(null); }, [speed]);
  const fit = (n: number) => Math.min(FILM_SPEED_MAX, Math.max(min, roundSpeed(n)));
  const fitTyped = (n: number) => Math.min(FILM_SPEED_MAX, Math.max(min, exactSpeed(n)));
  /* the speed the clips have, all of them; null where they differ */
  const known = speed === MIXED ? null : speed;
  const settle = (n: number | null) => {
    if (keyTimer.current) { clearTimeout(keyTimer.current); keyTimer.current = null; }
    if (n == null || (known != null && Math.abs(n - known) < 1e-9)) { setSlide(null); return; }
    setSlide(n);
    writing.current = n;
    void Promise.resolve(onCommit(n)).then(() => {
      if (writing.current !== n) return;
      writing.current = null;
      setSlide(null);
    });
  };
  const shown = slide ?? known ?? 1;
  const clip = { startMs: 0, endMs: lengthMs, speed: known ?? 1 };
  const lengthFor = lengthAt ?? ((n: number) => lengthAtSpeed(clip, n));
  /* the speed it lasts `ms` at, a hair faster rather than slower: never past what it was asked to fit */
  const speedFor = (ms: number) => fitTyped(lengthAt ? speedLasting(lengthAt, ms, min) : speedForLength(clip, ms, true));
  const [unit] = useTimeUnit();
  const fps = useTimecodeFps();
  const at = (n: number) => `${speedPosition(n) * 100}%`;
  const one = speedPosition(1);
  const pos = speedPosition(shown);
  const floor = speedPosition(min);
  /* the bar from 1× to the speed: none while the clips' speeds differ and none is in hand */
  const filled = slide != null || known != null;
  return (
    <Section id="speed" title={t('plugin.cut.inspector.speed')} aside={(
      <>
        {note ? <span data-speed-count="" className="text-[var(--text-faint)]">{note}</span> : null}
        <ResetAction label={t('plugin.cut.inspector.speedReset')} show={(known !== 1 || Boolean(curve?.on)) && slide == null}
          onClick={() => { if (curve?.on) void curve.onCommit(null, true); else settle(fit(1)); }} />
      </>
    )}>
      {curve ? (
        <Segmented label={t('plugin.cut.inspector.speedMode')} value={bent ? 'curve' : 'even'} onChange={(next) => setBent(next === 'curve')}
          options={[{ value: 'even', label: t('plugin.cut.inspector.speedEven') }, { value: 'curve', label: t('plugin.cut.inspector.speedCurve') }]} />
      ) : null}
      {curve && bent ? <SpeedCurve t={t} id={id} {...curve} /> : (<>
      <div data-speed-field="" className={fieldStyles.slide} style={{ '--in-number': '64px' } as React.CSSProperties}>
        <div className={`${fieldStyles.track} ${filled ? '' : fieldStyles.mixed}`}>
          <i className={fieldStyles.rail} />
          {/* slower than the clip after it lets it be: out of reach */}
          {floor > 0 ? <i className={fieldStyles.barred} style={{ width: `${floor * 100}%` }} /> : null}
          {filled ? <i className={fieldStyles.bar} style={{ left: `${Math.min(one, pos) * 100}%`, width: `${Math.abs(pos - one) * 100}%` }} /> : null}
          {SPEED_STOPS.slice(1, -1).map((s) => <i key={s} className={fieldStyles.tick} style={{ left: at(s) }} />)}
            <input
              ref={rangeRef}
              type="range"
              min={0}
              max={SPEED_PLACES}
              step={1}
              value={Math.round(pos * SPEED_PLACES)}
              aria-label={t('plugin.cut.inspector.speed')}
              aria-valuetext={filled ? speedText(shown) : t('plugin.cut.inspector.mixed')}
              onChange={(e) => {
                if (press.current && !press.current.moved) press.current.jumped = true;
                setSlide(fit(speedAtPosition(Number(e.target.value) / SPEED_PLACES)));
              }}
              onPointerDown={(e) => { press.current = { x: e.clientX, moved: false, jumped: false }; }}
              onPointerMove={() => { if (press.current) press.current.moved = true; }}
              /* clicked beside its knob, or dragged: written. The knob pressed with a hand that shakes a little is
                 neither: a double-click on it (back to 1×) writes no speed of its own first, which would be a second
                 undo step */
              onPointerUp={(e) => {
                const from = press.current;
                press.current = null;
                if (from && (from.jumped || Math.abs(e.clientX - from.x) >= 3)) settle(slide);
                else setSlide(null);
              }}
              onPointerCancel={() => { press.current = null; setSlide(null); }}
              onKeyDown={(e) => {
                const to = sliderKeyPosition(e.key, speedPosition(shown), e.shiftKey);
                if (to == null) return;
                e.preventDefault();
                speedKeyed = { id, at: performance.now() };
                const next = fit(speedAtPosition(to, 0));
                setSlide(next);
                if (keyTimer.current) clearTimeout(keyTimer.current);
                keyTimer.current = setTimeout(() => settle(next), 400);
              }}
              /* the keys' write not made yet: made now */
              onBlur={() => { if (keyTimer.current) settle(slide); }}
              onDoubleClick={() => settle(fit(1))}
              className={fieldStyles.range}
            />
        </div>
        <NumField
          bare
          label={t('plugin.cut.inspector.speed')}
          value={slide ?? speed}
          unit="×"
          step={0.1}
          min={min}
          max={FILM_SPEED_MAX}
          onPreview={(n) => setSlide(fitTyped(n))}
          onRevert={() => setSlide(null)}
          onCommit={(n) => settle(fitTyped(n))}
        />
      </div>
      <Chips label={t('plugin.cut.inspector.speed')} value={filled ? shown : null} min={min}
        items={SPEED_CHIPS.map((n) => ({ value: n, label: speedText(n) }))} onPick={(n) => settle(fit(n))} />
      {/* how long the clip lasts: now, and at the speed in hand; typed, the speed that takes */}
      <FieldRow label={t('plugin.cut.inspector.speedLength')} title={t('plugin.cut.inspector.speedLengthTip')}>
        <NumField
          label={t('plugin.cut.inspector.speedLength')}
          prefix={<MoveHorizontal size={13} />}
          value={round3((slide != null ? lengthFor(slide) : lengthMs) / 1000)}
          min={round3(lengthFor(FILM_SPEED_MAX) / 1000)}
          max={round3(lengthFor(min) / 1000)}
          step={1 / fps}
          ctx={{ time: true, fps }}
          {...(unit === 'timecode' ? { format: (s: number) => formatTimecode(s * 1000) } : { unit: 's' })}
          onPreview={(s) => setSlide(speedFor(s * 1000))}
          onRevert={() => setSlide(null)}
          onCommit={(s) => settle(speedFor(s * 1000))}
        />
      </FieldRow>
      </>)}
      {children}
    </Section>
  );
}

/**
 * The whole source file as a bar, and the part the clip plays as a window on it. The window dragged is a slip: the
 * in point moves, the clip keeps its length and its place. Each handle trims the corresponding edge in playback
 * order, with the opposite timeline edge fixed. Kept inside the file and short of the next clip.
 */
function SourceBar({ t, block, timecode, onSlip, onCommit, maxDurSec, trimTo }: {
  t: T;
  block: TimelineBlock;
  timecode: boolean;
  onSlip: (inSec: number) => void;
  onCommit: (edits: ClipEdit[]) => void;
  maxDurSec: number | undefined;
  trimTo: number;
}) {
  const bar = React.useRef<HTMLDivElement | null>(null);
  const k = block.speed ?? 1;
  const total = block.sourceDurMs! / 1000;
  const inS = block.anchor!.trimFrom!;
  const span = trimTo - inS;
  const reverse = block.reverse === true;
  const minSpan = k / timecodeFps();
  const [drag, setDrag] = React.useState<{ mode: 'slip' | 'head' | 'tail'; x: number; a: number; b: number } | null>(null);
  const a = drag?.a ?? inS;
  const b = drag?.b ?? inS + span;
  const label = (s: number) => (timecode ? formatTimecode(s * 1000) : `${round1(s)}s`);
  /* the head pulled out goes no further back than the film's start (the start moves with it) */
  const atSec = (block.startMs - (block.anchor?.parentStartMs ?? 0)) / 1000;
  const headRoom = block.anchor?.move ? atSec * k : 0;
  const maxSpan = maxDurSec != null ? maxDurSec * k : Infinity;
  /* with a speed that changes, the moment of the file it shows so far out, at the speed it has there */
  const bent = block.curve ? { head: sourceMsAt(block, block.anchor?.move ? -atSec * 1000 : 0) / 1000, tail: maxDurSec != null ? sourceMsAt(block, maxDurSec * 1000) / 1000 : reverse ? 0 : total } : null;
  const low = Math.max(0, bent ? (reverse ? bent.tail : bent.head) : reverse ? trimTo - maxSpan : inS - headRoom);
  const high = Math.min(total, bent ? (reverse ? bent.head : bent.tail) : reverse ? trimTo + headRoom : inS + maxSpan);
  const place = (mode: 'slip' | 'head' | 'tail', rawDx: number) => {
    /* by whole frames of the film, as the timeline moves an edge */
    const dxSec = Math.round(rawDx / minSpan) * minSpan;
    if (mode === 'slip') {
      const na = Math.max(0, Math.min(total - span, inS + dxSec));
      return { a: na, b: na + span };
    }
    if (mode === 'head') return { a: Math.max(low, Math.min(trimTo - minSpan, inS + dxSec)), b: trimTo };
    return { a: inS, b: Math.max(inS + minSpan, Math.min(high, trimTo + dxSec)) };
  };
  const start = (mode: 'slip' | 'head' | 'tail') => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ mode, x: e.clientX, a: inS, b: inS + span });
  };
  const secPerPx = () => total / Math.max(1, bar.current?.clientWidth ?? 1);
  /* the ends sit inside the window: their events must not reach it as well (a trim written twice) */
  const move = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (!drag) return;
    setDrag({ ...drag, ...place(drag.mode, (e.clientX - drag.x) * secPerPx()) });
  };
  const end = (e: React.PointerEvent) => {
    e.stopPropagation();
    if (!drag) return;
    const next = place(drag.mode, (e.clientX - drag.x) * secPerPx());
    setDrag(null);
    if (Math.abs(next.a - inS) < 0.0005 && Math.abs(next.b - inS - span) < 0.0005) return;
    if (drag.mode === 'slip') { onSlip(round3(next.a)); return; }
    /* The lower source bound is the film's head going forward and its tail going backward. */
    const trimHead = (drag.mode === 'head') !== reverse;
    const sourceDelta = drag.mode === 'head' ? next.a - inS : next.b - trimTo;
    /* the tail moved: the file's second it ends on, so that what follows closes up as with a length typed in */
    if (block.curve && !trimHead) {
      onCommit([{ loc: block.loc!, prop: reverse ? 'start' : 'end', value: round3(reverse ? next.a : next.b), from: round3(reverse ? inS : trimTo) }]);
      return;
    }
    const edge = block.startMs + (block.curve ? localMsOf(block, (drag.mode === 'head' ? next.a : next.b) * 1000)
      : (sourceDelta / k) * (reverse ? -1000 : 1000) + (trimHead ? 0 : block.endMs - block.startMs));
    onCommit(editsForMoves([{
      loc: block.loc!,
      anchor: block.anchor!,
      before: { startMs: block.startMs, endMs: block.endMs },
      after: trimHead ? { startMs: edge, endMs: block.endMs } : { startMs: block.startMs, endMs: edge },
      speed: k,
      ...(block.curve ? { curve: block.curve } : {}),
      reverse,
      sourceDurMs: block.sourceDurMs!,
    }]));
  };
  const pct = (s: number) => `${(s / total) * 100}%`;
  return (
    <div className="flex flex-col gap-1.5">
      <div
        ref={bar}
        role="group"
        aria-label={t('plugin.cut.inspector.sourceBar')}
        className={fieldStyles.film}
      >
        <div
          onPointerDown={start('slip')}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={() => setDrag(null)}
          title={t('plugin.cut.inspector.slipHint')}
          className={`absolute inset-y-0 touch-none rounded-[6px] bg-[var(--in-fill-hover)] ${drag?.mode === 'slip' ? 'cursor-grabbing' : 'cursor-grab'}`}
          style={{ left: pct(a), width: pct(b - a), boxShadow: 'inset 0 0 0 1.5px var(--text)' }}
        >
          <span onPointerDown={start('head')} onPointerMove={move} onPointerUp={end} title={t(reverse ? 'plugin.cut.inspector.trimTail' : 'plugin.cut.inspector.trimHead')}
            className="absolute inset-y-0 -left-1 w-2.5 cursor-ew-resize touch-none" />
          <span onPointerDown={start('tail')} onPointerMove={move} onPointerUp={end} title={t(reverse ? 'plugin.cut.inspector.trimHead' : 'plugin.cut.inspector.trimTail')}
            className="absolute inset-y-0 -right-1 w-2.5 cursor-ew-resize touch-none" />
        </div>
      </div>
      <div className="flex justify-between text-[11px] tabular-nums text-[var(--text-faint)]">
        <span>{label(a)} – {label(b)}</span>
        <span>{label(total)}</span>
      </div>
    </div>
  );
}

/** An edit of how a clip is heard: refused, the preview goes back to what it has. */
const ofSound = (edit: ClipEdit) => edit.prop === 'audio' || edit.prop === 'volume';

/** The clips' volume heard as it is dragged, nothing written. */
const volumeHeard = (blocks: readonly TimelineBlock[], sound: ClipSoundHost) => ({
  onPreview: (apply: FieldApply) => sound.preview(blocks.map((b) => ({ clip: b.clipId!, volume: dbToVolume(apply(volumeToDb(linearVolumeOf(b)))) }))),
  onRevert: () => sound.preview(null),
});

/** Volume: dB (0 = as is) on a slider, as the ear hears it; adjusted by ear, so dragging beats typing. */
function VolumeField({ value, onCommit, onPreview, onRevert, nav, t }: {
  value: number | Mixed;
  onCommit: (apply: FieldApply) => void;
  onPreview?: (apply: FieldApply) => void;
  onRevert?: () => void;
  nav?: React.ReactNode;
  t: T;
}) {
  return (
    <>
      <SliderField
        label={t('plugin.cut.inspector.gainDb')}
        nameless
        row="volume"
        {...(nav ? { nav } : {})}
        value={value === MIXED ? MIXED : volumeToDb(value)}
        min={VOLUME_DB_MIN}
        max={VOLUME_DB_MAX}
        neutral={0}
        centerNeutral
        step={0.1}
        unit="dB"
        fieldWidth={72}
        onCommit={(_, apply) => onCommit(apply)}
        {...(onPreview ? { onPreview: (_: number, apply: FieldApply) => onPreview(apply) } : {})}
        {...(onRevert ? { onRevert } : {})}
      />
      {value !== MIXED && value <= 0 ? (
        <button type="button" data-volume-restore="" onClick={() => onCommit(() => 0)} className={fieldStyles.button}>
          <RotateCcw size={13} />{t('plugin.cut.timeline.menuUnmute')}
        </button>
      ) : null}
    </>
  );
}

/** A clip's box as the stage's numbers, from its picture's own size `own` (see stage-clip). */
function clipTransform(block: TimelineBlock, own: MgBox, stage: { w: number; h: number }): MgTransform {
  return transformOf(block.kind === 'mg' ? 'page' : 'video', own, stage, block.box);
}

/**
 * Where a clip's box is when the clip is not on screen to be measured (the playhead elsewhere): from its own size and
 * its box, the same arithmetic the stage draws by, so the panel always speaks in stage pixels.
 */
function computedGeometry(block: TimelineBlock, own: MgBox, stage: { w: number; h: number }): StageGeometry {
  const t = clipTransform(block, own, stage);
  const b = clipFields(t, own);
  return { kind: 'clip', loc: block.loc ?? null, x: b.x, y: b.y, w: b.w, h: b.h, r: t.rotate, unit: 1, box: own, stage };
}

/**
 * What the person changed inside this page (text, styles, moves of its elements), one line each, with a way to undo
 * one. A change whose element the page no longer has (the agent rewrote the page) says so: it does nothing until the
 * element comes back, and undoing it is the way to clear it.
 */
function PageChangesList({ changes, onRemove, t }: {
  changes: PageChanges;
  onRemove: (rest: FilmOverride[]) => void;
  t: T;
}) {
  const what = (o: FilmOverride) => [
    o.text != null && t('plugin.cut.inspector.pageChangeText'),
    o.t && t('plugin.cut.inspector.pageChangeMoved'),
    o.s != null && t('plugin.cut.inspector.pageChangeScaled'),
    o.r != null && t('plugin.cut.inspector.pageChangeRotated'),
    o.style && Object.keys(o.style).length && t('plugin.cut.inspector.pageChangeStyled'),
  ].filter(Boolean).join(', ');
  return (
    <FieldRow top label={t('plugin.cut.inspector.pageChanges')}>
      <ul className="flex min-w-0 flex-col">
        {changes.list.map((o, i) => {
          const lost = changes.lost.includes(o.at ?? '');
          return (
            <li key={`${o.at}#${o.n ?? 0}`} className="flex min-h-7 min-w-0 items-center gap-1.5">
              {lost ? <CircleAlert size={12} className="shrink-0 text-[var(--warn)]" aria-label={t('plugin.cut.inspector.pageChangeLost')} /> : null}
              <span className="min-w-0 flex-1 truncate" title={lost ? `${o.at} · ${t('plugin.cut.inspector.pageChangeLost')}` : o.at}>
                <span className="font-mono text-[var(--text)]">{o.at}{o.n ? ` (${o.n})` : ''}</span>
                <span className="text-[var(--text-muted)]"> · {lost ? t('plugin.cut.inspector.pageChangeLost') : what(o)}</span>
              </span>
              <SectionAction label={t('plugin.cut.inspector.pageChangeRemove')} onClick={() => onRemove(changes.list.filter((_, j) => j !== i))}>
                <X size={13} />
              </SectionAction>
            </li>
          );
        })}
      </ul>
    </FieldRow>
  );
}

/**
 * What was changed inside a clip's page (`read`; null: it is no page), none of it null. The page says which changes lost
 * their element when it reports its elements after a still frame, which comes after the panel opens: looked at again
 * while it is open (a DOM attribute read, nothing more).
 */
function useChangesInPage(read: (() => PageChanges | null) | null): PageChanges | null {
  const [changes, setChanges] = React.useState<PageChanges | null>(() => read?.() ?? null);
  React.useEffect(() => {
    const look = () => setChanges((prev) => {
      const next = read?.() ?? null;
      return JSON.stringify(next) === JSON.stringify(prev) ? prev : next;
    });
    look();
    if (!read) return undefined;
    const id = window.setInterval(look, 1000);
    return () => window.clearInterval(id);
  }, [read]);
  return changes?.list.length ? changes : null;
}

/** Each picture clip's place, for moving several together. */
type Placed = { block: TimelineBlock; loc: string; own: MgBox; value: MgTransform; x: number; y: number; w: number; h: number };

function placedOf(block: TimelineBlock, stage: { w: number; h: number }): Placed | null {
  if (!isPicture(block) || !block.size) return null;
  const value = clipTransform(block, block.size, stage);
  return { block, loc: block.loc!, own: block.size, value, ...clipFields(value, block.size) };
}

/**
 * A shot in pieces, as the one clip it is (lib/whole-shot: a transition on one track cuts the shot it brings in into a
 * head over the cut and its rest, picked together): what a clip's panel has, each change written to every piece in one
 * step. It comes in on its first piece (which the transition fades in) and goes out on its last.
 */
function ShotPanel({
  shot, blocks, geometry, stage, onEdit, onPreviewClip, onStartCrop, manySpeedOf, pageChangesOf, replaceEntries, templateSection, motionSection, clipLookOf, onPreviewLook,
  colorHost, onEditMask, maskAsk, onMaskAsked, fades, volumeKeys, sound, playhead, propsHostOf, onTrack, onFollow, visionStatus, visionPortrait, visionPreview, processedStatus, effectsHost,
  motion, fps = 30,
}: {
  shot: WholeShot<TimelineBlock>;
  blocks: readonly TimelineBlock[];
  stage: { w: number; h: number };
  onEdit?: (edits: ClipEdit[]) => Promise<string | null>;
} & Pick<React.ComponentProps<typeof ClipPanel>, 'geometry' | 'onStartCrop' | 'onPreviewClip' | 'pageChangesOf' | 'replaceEntries' | 'templateSection' | 'motionSection' | 'clipLookOf' | 'onPreviewLook'
  | 'colorHost' | 'onEditMask' | 'maskAsk' | 'onMaskAsked' | 'fades' | 'volumeKeys' | 'sound' | 'playhead' | 'propsHostOf' | 'onTrack' | 'onFollow' | 'visionStatus' | 'visionPortrait' | 'visionPreview' | 'processedStatus' | 'effectsHost'
  | 'motion' | 'fps'>
  & Pick<React.ComponentProps<typeof MultiClipPanel>, 'manySpeedOf'>) {
  const t = useT();
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const { main } = shot;
  const pieces = React.useMemo(() => [...blocks].sort((a, b) => a.startMs - b.startMs), [blocks]);
  const docs = Boolean(onEdit) && pieces.every((b) => b.clipId && b.loc && parseFilmDocLoc(b.loc) != null);
  const commit = (edits: ClipEdit[]): Promise<string | null> => {
    if (!onEdit || !edits.length) return Promise.resolve(null);
    setRefusal(null);
    return onEdit(edits).then((failed) => {
      if (!failed) return null;
      for (const e of edits) {
        if (e.prop === 'box') onPreviewClip?.(e.loc, null);
        if (e.prop === 'style') onPreviewLook?.(e.loc, null);
      }
      if (edits.some(ofSound)) sound?.preview(null);
      setRefusal(plainClipRefusal(failed));
      return failed;
    });
  };
  /* one piece's change, each piece's (its keyframes are each piece's own already) */
  const everywhere = (edits: ClipEdit[]) => commit(edits.flatMap((e) => (e.prop === 'motion' ? [e] : pieces.map((b) => ({ ...e, loc: b.loc! })))));
  const headMs = React.useSyncExternalStore(playhead?.store.subscribe ?? NO_STORE.subscribe, () => (playhead?.store.get() ?? NO_STORE.get()).ms, () => 0);
  /* the piece on the picture now: a mask's handles are drawn on it */
  const seen = pieces.find((b) => headMs >= b.startMs && headMs < b.endMs) ?? main;
  const words = isTextClip(main.src);
  const picture = docs && pieces.every(isPicture);
  const video = main.kind === 'video';
  const own = main.size ?? null;
  const geo = picture && own ? geometry ?? computedGeometry(main, own, stage) : null;
  const box = geo ? { w: geo.w, h: geo.h } : null;
  const targets = picture && clipLookOf ? pieces.flatMap((b): ClipTarget[] => {
    const found = clipLookOf(b.loc!);
    return found ? [{ loc: b.loc!, css: found.css, look: found.look }] : [];
  }) : [];
  const look = targets.length === pieces.length ? clipsLook(targets, (edits) => { void commit(edits); }, onPreviewLook) : null;
  /* its keyframes are the one clip's it is: read where the playhead is in the shot, written to each piece for its part */
  const from = pieces.map((b) => (b.startMs - shot.first.startMs) / 1000);
  const keys = ((): { k: TransformKeys; base: StaticTransform } | null => {
    if (!motion || !playhead || !own || !geo || !look) return null;
    const placed = (i: number) => ({ kind: main.kind, own, box: main.box, stage, css: targets[i]!.css });
    const { base } = staticTransform(placed(pieces.indexOf(main)), geo.box);
    const m = wholeMotion(pieces.map((b) => motion.of(b.clipId!)), from);
    const local = headMs >= shot.first.startMs - 1 && headMs <= shot.last.endMs + 1 ? (headMs - shot.first.startMs) / 1000 : null;
    const frame = 1 / fps;
    const edits = (c: TransformCommit) => pieces.flatMap((b, i) => transformEdits(b.loc!, placed(i), pieceMotion(c.motion, from[i]!), c.base, geo.box));
    return {
      base,
      k: {
        model: transformModel(m, base, local, (shot.last.endMs - shot.first.startMs) / 1000, frame), motion: m, frame, edits,
        commit: (c) => { if (c) void commit(edits(c)); },
        onSeek: (s) => playhead.onSeek(shot.first.startMs + s * 1000),
      },
    };
  })();
  const moves: ClipKeys | null = keys ? {
    motion: keys.k.motion,
    at: keys.k.model.on ? keys.k.model.at : null,
    frame: keys.k.frame,
    commit: (next, set) => void commit(targets.flatMap((tg, i) => lookAndMotion(tg, set, pieceMotion(next, from[i]!)))),
    onSeek: keys.k.onSeek,
  } : null;
  /* a color that moves is said of the shot too */
  const color: ColorHost | undefined = colorHost && {
    ...colorHost,
    commit: (write, label, along) => colorHost.commit(write.motions ? { ...write, motions: write.motions.map((w) => {
      const i = pieces.findIndex((b) => b.clipId === w.id);
      return i < 0 ? w : { ...w, motion: pieceMotion(w.motion, from[i]!) };
    }) } : write, label, along),
  };
  const footage = pieces.every(isFootage);
  const processed = useProcessed(footage ? look : null, pieces.map((b) => b.clipId!), processedStatus);
  const propsHost = React.useMemo(
    () => (main.kind === 'mg' && docs && propsHostOf ? propsHostOf(main) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the same host while the same shot is in hand
    [propsHostOf, main.clipId, main.kind, docs],
  );
  /* what is said of the page is every piece's; a piece's own entry (its fades) stays its own */
  const saidOfPage = (next: readonly unknown[] | null | undefined) => commit(pieces.map((b): ClipEdit => {
    const all = [...(propsHostOf?.(b)?.overrides() ?? []).filter((o) => o.at === undefined), ...((next ?? []) as { at?: string }[]).filter((o) => o.at !== undefined)];
    return { loc: b.loc!, prop: 'overrides', value: all.length ? all as unknown as Record<string, unknown> : null };
  }));
  const readPageChanges = React.useCallback(() => pageChangesOf?.(main.loc!) ?? null, [pageChangesOf, main.loc]);
  const inPage = useChangesInPage(main.kind === 'mg' && docs && pageChangesOf && !words ? readPageChanges : null);
  /* the magnet and linkage decide what follows it: worked out again when they are switched */
  const { magnet, linkage } = useTimelinePrefs();
  const speeds = React.useMemo(
    () => (onEdit && manySpeedOf ? manySpeedOf(blocks) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read through readTimelinePrefs by manySpeedOf
    [onEdit, manySpeedOf, blocks, magnet, linkage],
  );
  const one = React.useMemo(() => stretchOf(shot), [shot]);
  const refused = (writing: Promise<string | null>) => writing.then((failed) => { if (failed) setRefusal(plainClipRefusal(failed)); return failed; });
  const heard = Boolean(onEdit) && pieces.every((b) => b.loc && blockHasVolume(b));
  const volume = heard && pieces.every((b) => linearVolumeOf(b) === linearVolumeOf(main)) ? linearVolumeOf(main) : MIXED;
  const changing = heard && docs && sound ? sound : null;
  const fading = docs ? <FadeRow t={t} blocks={pieces} ends={{ first: shot.headApart ? null : shot.first, last: shot.last }} fades={fades} commit={(edits) => { void commit(edits); }} /> : null;
  return (
    <InspectorWorkspace kind={words ? 'text' : clipWhat(main)}>
      {refusal ? <RefusalBanner message={refusal} onDismiss={() => setRefusal(null)} t={t} /> : null}
      {templateSection?.(blocks)}
      {propsHost && words ? (
        <TextInspector texts={[{ host: propsHost, boxH: geo?.h }]} commit={([next]) => saidOfPage(next)} />
      ) : propsHost && offersProperties(propsHost) ? (
        <PropertiesSection host={propsHost} commit={saidOfPage} />
      ) : null}
      {picture && own && geo ? (
        <ClipPositionSection
          t={t}
          loc={main.loc!}
          page={main.kind === 'mg'}
          words={words}
          own={own}
          placed={pieces.some((b) => b.box != null)}
          geometry={geo}
          value={clipTransform(main, own, stage)}
          onCommit={(edits) => { void everywhere(edits); }}
          keys={keys}
          {...(look && video ? {
            flip: look.common(flipIn),
            onFlip: (axis: 'x' | 'y', to: boolean) => { void commit(flipEdits(targets, pieces.map((b) => placedOf(b, stage)), axis, to)); },
          } : {})}
          {...(onPreviewClip ? { onPreview: (patch: Partial<MgTransform> | null) => { for (const b of pieces) onPreviewClip(b.loc!, patch); } } : {})}
        />
      ) : null}
      {motionSection?.(pieces)}
      {look ? (
        <>
          {words ? null : <CropSection look={look} t={t} fit={video} framing={video} box={box} own={own} {...(onStartCrop && video ? { onStartCrop } : {})} />}
          {video ? <BackdropSection look={look} t={t} whole={!geo || coversStage(geo)} hidden={hidesStage(look, main, geo)} {...backdropOnAll(colorHost, pieces.map((b) => b.clipId))} /> : null}
          <AppearanceSection look={look} t={t} radius={!words} {...opacityKeys(keys, t)}>{fading}</AppearanceSection>
          <EffectsSection look={look} t={t} stroke={!words} shadow={!words} />
          {footage ? <PictureQualitySection look={look} status={processed} /> : null}
          {video ? (
            <VideoEffectsSection look={look} clipIds={[main.clipId!]} still={filmSrcIsStill(main.src!)} clip={{ loc: seen.loc!, id: seen.clipId!, ...(own ? { ratio: own.w / own.h } : {}) }}
              openTrack={trackIn(one, onTrack)} readStatus={visionStatus} capturePortrait={visionPortrait} previewControl={visionPreview}
              {...(effectsHost ? { host: effectsHost, toAll: effectsToAll(effectsHost, pieces.map((b) => b.loc!), commit) } : {})} />
          ) : null}
          <MaskSection look={look} t={t} box={box} target={{ kind: 'clip', clipLoc: seen.loc! }}
            {...(onEditMask ? { onEditMask } : {})}
            {...(maskAsk ? { ask: maskAsk } : {})}
            {...(onMaskAsked ? { onAsked: onMaskAsked } : {})}
            keys={moves} footage={footage ? footageOf(one, pieces, look, own, box, onFollow) : null} />
          <FilterSection look={look} t={t} {...(words ? { id: 'tone-filter' as const } : {})} />
          {color && video ? <ClipColorSection clips={pieces.map((b, i) => ({ id: b.clipId!, style: targets[i]!.css }))} look={look} host={color} t={t} keys={moves}
            place={{ target: { kind: 'clip', clipLoc: seen.loc! }, onStage: seen.clipId!, pictures: pieces.map(() => own ?? box), ...(onEditMask ? { onEditMask } : {}) }} /> : null}
          {!(colorHost && video) || cssColorTouched(look) ? <AdjustSection look={look} t={t} {...(words ? { id: 'tone' as const } : { finish: !(colorHost && video) })} /> : null}
        </>
      ) : null}
      {speeds ? (
        <SpeedSection
          key={speeds.id}
          t={t}
          id={speeds.id}
          speed={main.curve ? one.speed ?? 1 : speeds.speed}
          min={speeds.ripple ? FILM_SPEED_MIN : Math.max(FILM_SPEED_MIN, speeds.floor)}
          lengthMs={speeds.spanMs}
          lengthAt={speeds.spanAt}
          onCommit={(next) => refused(speeds.onCommit(next))}
          {...(speeds.curve ? { curve: {
            points: shownPoints(one), on: Boolean(main.curve), sourceMs: partEndMs(one) - (one.inMs ?? 0), block: one, ...(playhead ? { playhead } : {}),
            onCommit: (points: SpeedPoint[] | null) => refused(speeds.curve!.onCommit(points, true)),
          } } : {})}
        >
          {!speeds.ripple && speeds.floor > FILM_SPEED_MIN ? <Note data-speed-limit="">{t('plugin.cut.inspector.speedLimit').replace('{n}', String(speeds.floor))}</Note> : null}
          {changing ? <PitchWithSpeed t={t} blocks={pieces} host={changing} commit={commit} /> : null}
          {footage && look ? <SmoothSlowRow look={look} slowed={pieces.some(playsSlowed)} status={processed} /> : null}
        </SpeedSection>
      ) : null}
      {heard ? ((live) => (playhead && docs && volume !== MIXED ? (
        /* its points are the shot's: each piece has those of the part of the file it plays */
        <VolumeKeysSection t={t} title={t('plugin.cut.inspector.gainDb')} block={one} keys={wholeVolumeKeys(pieces, pieces.map((b) => volumeKeys?.get(b.clipId!) ?? null))} playhead={playhead} fps={fps}
          field={(value, onCommit, nav, keyed) => <VolumeField value={value} t={t} onCommit={onCommit} nav={nav} {...(keyed ? {} : live)} />}
          plain={(apply) => volumeEdits([one], apply)}
          commit={(edits) => { void commit(edits.flatMap((e) => pieces.map((b) => ({ ...e, loc: b.loc!, ...(e.prop === 'volumeKeys' && e.value ? { value: pointsWithin(e.value as VolumeKeys, b) } : {}) })))); }}>
          {look ? null : fading}
        </VolumeKeysSection>
      ) : (
        <Section id="sound" title={t('plugin.cut.inspector.gainDb')}>
          <VolumeField value={volume} t={t} onCommit={(apply) => { void commit(volumeEdits(pieces, apply)); }} {...live} />
          {look ? null : fading}
        </Section>
      )))(changing ? volumeHeard(pieces, changing) : {}) : null}
      {changing ? <ClipSoundSections t={t} blocks={pieces} host={changing} commit={commit} /> : null}
      {!heard && fading && !look ? <Section id="fades" title={t('plugin.cut.inspector.fades')} bare>{fading}</Section> : null}
      {docs && main.src && replaceEntries && !words ? <SourceSection src={main.src} pieces={pieces} entries={replaceEntries} t={t} /> : null}
      {inPage ? (
        <Section id="advanced" title={t('plugin.cut.inspector.advanced')} bare>
          <Fold label={t('plugin.cut.inspector.advanced')}>
            <PageChangesList changes={inPage} onRemove={(list) => { void saidOfPage(list); }} t={t} />
          </Fold>
        </Section>
      ) : null}
    </InspectorWorkspace>
  );
}

/** What a clip's page is given (its overrides), as one edit of it; none: it as it is. */
const saidEdit = (loc: string, next: readonly unknown[]): ClipEdit => ({ loc, prop: 'overrides', value: next.length ? next as unknown as Record<string, unknown> : null });

/**
 * Several clips: what they share. Their places move together (`+20` moves each by 20, a value typed puts each
 * there), they align to each other and space out evenly; their look and their volume change on all at once; lines of
 * words, their letters too. "Mixed" where they differ.
 */
function MultiClipPanel({
  blocks, manySpeedOf, onEdit, stage, clipLookOf, onPreviewLook, fades, sound, templateSection, motionSection, motion, colorHost, processedStatus, visionStatus, propsHostOf,
}: {
  /** Their keyframes: a mask changed on all of them is changed along all of its move. */
  motion?: ClipMotionHost;
  /** How they come in, go out and move while shown: one motion for all of them (ClipMotionSection); null when one takes none. */
  motionSection?: (blocks: readonly TimelineBlock[], each: boolean) => React.ReactNode;
  /** Where the video clips' processed copies stand (PictureQualitySection). */
  processedStatus?: ProcessedReader;
  sound?: ClipSoundHost;
  visionStatus?: VisionStatusReader;
  propsHostOf?: (block: TimelineBlock) => PropsHost | null;
  /** Their speed, set on all of them at once (FilmInspector manySpeedOf). */
  manySpeedOf?: (blocks: readonly TimelineBlock[]) => ManySpeed | null;
  colorHost?: ColorHost;
  fades?: ReadonlyMap<string, FadeMs>;
  templateSection?: (blocks: readonly TimelineBlock[]) => React.ReactNode;
  blocks: readonly TimelineBlock[];
  onEdit?: (edits: ClipEdit[]) => Promise<string | null>;
  stage: { w: number; h: number };
  clipLookOf?: (clipLoc: string) => { css: string; look: ClipLook | null } | null;
  onPreviewLook?: (clipLoc: string, css: string | null) => void;
}) {
  const t = useT();
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const [turning, setTurning] = React.useState(false);
  const commit = async (edits: ClipEdit[]): Promise<string | null> => {
    if (!onEdit || !edits.length) return null;
    setRefusal(null);
    const failed = await onEdit(edits);
    if (!failed) return null;
    for (const loc of new Set(edits.filter((e) => e.prop === 'style').map((e) => e.loc))) onPreviewLook?.(loc, null);
    if (edits.some(ofSound)) sound?.preview(null);
    setRefusal(plainClipRefusal(failed));
    return failed;
  };
  const placed = blocks.map((b) => placedOf(b, stage));
  /* all of them lines of words: what they say stays each one's, how they look and move is set on all of them */
  const words = Boolean(onEdit && propsHostOf) && blocks.every((b) => isTextClip(b.src) && b.clipId && b.loc && parseFilmDocLoc(b.loc) != null);
  const hosts = React.useMemo(
    () => (words ? blocks.map((b) => propsHostOf!(b)!) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the same hosts while the same clips are in hand
    [words, propsHostOf, blocks.map((b) => b.clipId).join(' ')],
  );
  const allPlaced = onEdit && placed.every(Boolean) ? placed as Placed[] : null;
  const targets: ClipTarget[] = [];
  if (onEdit && clipLookOf && blocks.every(isPicture)) {
    for (const b of blocks) {
      const found = clipLookOf(b.loc!);
      if (found) targets.push({ loc: b.loc!, css: found.css, look: found.look });
    }
  }
  const look = targets.length === blocks.length ? clipsLook(targets, commit, onPreviewLook) : null;
  const footage = blocks.every(isFootage);
  const processed = useProcessed(footage ? look : null, blocks.map((b) => b.clipId ?? ''), processedStatus);
  const volumeAll = Boolean(onEdit) && blocks.every((b) => b.loc && blockHasVolume(b));
  const changing = volumeAll && sound && blocks.every((b) => b.clipId && parseFilmDocLoc(b.loc!) != null) ? sound : null;
  const volume = volumeAll && blocks.every((b) => linearVolumeOf(b) === linearVolumeOf(blocks[0]!)) ? linearVolumeOf(blocks[0]!) : MIXED;
  /* the magnet and linkage decide what follows the clips: worked out again when they are switched */
  const { magnet, linkage } = useTimelinePrefs();
  const speeds = React.useMemo(
    () => (onEdit && manySpeedOf ? manySpeedOf(blocks) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read through readTimelinePrefs by manySpeedOf
    [onEdit, manySpeedOf, blocks, magnet, linkage],
  );

  const refused = (writing: Promise<string | null>) => writing.then((failed) => { if (failed) setRefusal(plainClipRefusal(failed)); return failed; });

  const boxEdits = (each: (p: Placed) => Partial<MgTransform>): ClipEdit[] => (allPlaced ?? []).flatMap((p) => {
    const next = compactBox({ ...p.value, ...each(p) }, p.own);
    const before = compactBox(p.value, p.own);
    return JSON.stringify(next) === JSON.stringify(before) ? [] : [{ loc: p.loc, prop: 'box', value: next }];
  });
  /* their bounds: typed, the X / Y move them all and the W / H scale them all, in
     proportion, about the bounds' top left */
  const bounds = allPlaced?.length ? (() => {
    const x0 = Math.min(...allPlaced.map((p) => p.x)), y0 = Math.min(...allPlaced.map((p) => p.y));
    return { x: x0, y: y0, w: Math.max(...allPlaced.map((p) => p.x + p.w)) - x0, h: Math.max(...allPlaced.map((p) => p.y + p.h)) - y0 };
  })() : null;
  const groupEdit = (d: Partial<GroupDrag>) => {
    const drag: GroupDrag = { kind: 'move', dx: 0, dy: 0, kx: 1, ky: 1, turn: 0, anchor: { x: 0, y: 0 }, ...d };
    commit(boxEdits((p) => {
      /* the transform counts from the box's own offset: the anchor too */
      const next = groupDragged({ ...drag, anchor: { x: drag.anchor.x - (p.own.x ?? 0), y: drag.anchor.y - (p.own.y ?? 0) } }, p.value, p.own);
      return { x: next.x, y: next.y, scaleX: next.scaleX, scaleY: next.scaleY };
    }));
  };
  const scaleBounds = (k: number) => {
    if (bounds && k > 0 && Number.isFinite(k) && k !== 1) groupEdit({ kind: 'scale', kx: k, ky: k, anchor: { x: bounds.x, y: bounds.y } });
  };
  const common = (fn: (p: Placed) => number) => {
    if (!allPlaced) return MIXED;
    const v = round1(fn(allPlaced[0]!));
    return allPlaced.every((p) => round1(fn(p)) === v) ? v : MIXED;
  };
  const alignTo = (edge: AlignEdge) => {
    if (!allPlaced) return;
    const left = Math.min(...allPlaced.map((p) => p.x));
    const top = Math.min(...allPlaced.map((p) => p.y));
    const right = Math.max(...allPlaced.map((p) => p.x + p.w));
    const bottom = Math.max(...allPlaced.map((p) => p.y + p.h));
    commit(boxEdits((p) => {
      if (edge === 'left') return clipFieldPart('x', left, p.own);
      if (edge === 'hcenter') return clipFieldPart('x', (left + right) / 2 - p.w / 2, p.own);
      if (edge === 'right') return clipFieldPart('x', right - p.w, p.own);
      if (edge === 'top') return clipFieldPart('y', top, p.own);
      if (edge === 'vcenter') return clipFieldPart('y', (top + bottom) / 2 - p.h / 2, p.own);
      return clipFieldPart('y', bottom - p.h, p.own);
    }));
  };
  /* the same gap between each and the next, the first and the last staying */
  const distribute = (axis: 'x' | 'y') => {
    if (!allPlaced || allPlaced.length < 3) return;
    const size = (p: Placed) => (axis === 'x' ? p.w : p.h);
    const sorted = [...allPlaced].sort((p, q) => p[axis] - q[axis]);
    const first = sorted[0]!;
    const last = sorted[sorted.length - 1]!;
    const gap = (last[axis] + size(last) - first[axis] - sorted.reduce((s, p) => s + size(p), 0)) / (sorted.length - 1);
    const to = new Map<Placed, number>();
    let cursor = first[axis];
    for (const p of sorted) { to.set(p, cursor); cursor += size(p) + gap; }
    commit(boxEdits((p) => clipFieldPart(axis, to.get(p)!, p.own)));
  };

  const fading = onEdit && blocks.every((b) => b.clipId && b.loc && parseFilmDocLoc(b.loc) != null) ? <FadeRow t={t} blocks={blocks} fades={fades} commit={commit} /> : null;

  /* their keyframes: what is changed of their masks, or of their colors, together is for all of each one's move */
  const each: ClipsKeys | null = motion && targets.every((_, i) => blocks[i]!.clipId) ? {
    motions: blocks.map((b) => motion.of(b.clipId!)),
    commit: (changes) => void commit(changes.flatMap(({ motion: next, set }, i) => lookAndMotion(targets[i]!, set, JSON.stringify(next) === JSON.stringify(motion.of(blocks[i]!.clipId!)) ? null : next))),
  } : null;

  return (
    <InspectorWorkspace kind={words ? 'text' : 'multiple'}>
      {refusal ? (
        <RefusalBanner message={refusal} onDismiss={() => setRefusal(null)} t={t} />
      ) : null}
      {/* the whole of a template of the library picked: the template first */}
      {templateSection?.(blocks)}
      {words ? (
        <TextInspector texts={hosts.map((host, i) => ({ host, boxH: placed[i]?.h }))} commit={(next) => commit(blocks.map((b, i) => saidEdit(b.loc!, next[i]!)))} />
      ) : null}
      {allPlaced ? (
        <Section id="position" title={t('plugin.cut.inspector.position')}>
          <FieldRow label={t('plugin.cut.inspector.size')} aux={<LockToggle t={t} locked />}>
            <NumField label={t('plugin.cut.inspector.width')} prefix="W" value={bounds ? round1(bounds.w) : MIXED} min={1} max={COORD_LIMIT} ctx={{ percent: stage.w }}
              onCommit={(w) => { if (bounds) scaleBounds(w / bounds.w); }} />
            <NumField label={t('plugin.cut.inspector.height')} prefix="H" value={bounds ? round1(bounds.h) : MIXED} min={1} max={COORD_LIMIT} ctx={{ percent: stage.h }}
              onCommit={(h) => { if (bounds) scaleBounds(h / bounds.h); }} />
          </FieldRow>
          <FieldRow label={t('plugin.cut.inspector.place')}>
            <NumField label={t('plugin.cut.inspector.x')} prefix="X" value={bounds ? round1(bounds.x) : MIXED} min={-COORD_LIMIT} max={COORD_LIMIT} ctx={{ percent: stage.w }}
              onCommit={(x) => { if (bounds) groupEdit({ dx: x - bounds.x }); }} />
            <NumField label={t('plugin.cut.inspector.y')} prefix="Y" value={bounds ? round1(bounds.y) : MIXED} min={-COORD_LIMIT} max={COORD_LIMIT} ctx={{ percent: stage.h }}
              onCommit={(y) => { if (bounds) groupEdit({ dy: y - bounds.y }); }} />
          </FieldRow>
          <FieldRow label={t('plugin.cut.inspector.rotate')}>
            <NumField label={t('plugin.cut.inspector.rotate')} prefix={<RotateGlyph />} value={common((p) => p.value.rotate)} unit="°"
              onCommit={(_, apply) => commit(boxEdits((p) => ({ rotate: wrapDeg(apply(p.value.rotate)) })))} />
            <TurnButtons t={t} onTurn={() => commit(boxEdits((p) => ({ rotate: wrapDeg(p.value.rotate + 90) })))}
              {...(look && blocks.every((b) => b.kind === 'video') ? {
                flip: look.common(flipIn),
                onFlip: (axis: 'x' | 'y', to: boolean) => commit(flipEdits(targets, allPlaced, axis, to)),
              } : {})} />
          </FieldRow>
          <AlignBar t={t} onAlign={alignTo} {...(allPlaced.length >= 3 ? { onDistribute: distribute } : {})} />
        </Section>
      ) : null}
      {speeds ? (
        <SpeedSection
          key={speeds.id}
          t={t}
          id={speeds.id}
          note={t('plugin.cut.inspector.speedMany').replace('{n}', String(speeds.count))}
          speed={speeds.speed}
          min={speeds.ripple ? FILM_SPEED_MIN : Math.max(FILM_SPEED_MIN, speeds.floor)}
          lengthMs={speeds.spanMs}
          lengthAt={speeds.spanAt}
          onCommit={(next) => refused(speeds.onCommit(next))}
          {...(speeds.curve ? { curve: {
            points: speeds.curve.points, on: speeds.curve.on, sourceMs: speeds.spanAt(1), lengthAt: speeds.spanAt,
            onCommit: (points: SpeedPoint[] | null) => refused(speeds.curve!.onCommit(points)),
          } } : {})}
        >
          {speeds.skipped ? <Note data-speed-many="">{t('plugin.cut.inspector.speedManySkipped').replace('{n}', String(speeds.skipped))}</Note> : null}
          {!speeds.ripple && speeds.floor > FILM_SPEED_MIN ? <Note data-speed-limit="">{t('plugin.cut.inspector.speedLimit').replace('{n}', String(speeds.floor))}</Note> : null}
          {onEdit && blocks.every(canPlayBackwards) ? (
            <ToggleRow label={t('plugin.cut.inspector.reverse')} on={blocks.every((b) => b.reverse === true)} disabled={turning}
              onChange={(next) => { setTurning(true); void commit(blocks.filter((b) => (b.reverse === true) !== next).map((b) => ({ loc: b.loc!, prop: 'reverse', value: next ? true : null }))).finally(() => setTurning(false)); }} />
          ) : null}
          {changing ? <PitchWithSpeed t={t} blocks={blocks} host={changing} commit={commit} /> : null}
          {footage && look ? <SmoothSlowRow look={look} slowed={blocks.some(playsSlowed)} status={processed} /> : null}
        </SpeedSection>
      ) : null}
      {onEdit ? motionSection?.(blocks, true) : null}
      {look ? (
        <>
          {blocks.every((b) => b.kind === 'video') ? (
            <>
              <CropSection look={look} t={t} fit framing />
              <BackdropSection look={look} t={t} whole {...backdropOnAll(colorHost, blocks.map((b) => b.clipId))} />
            </>
          ) : null}
          <AppearanceSection look={look} t={t} radius={!words}>{fading}</AppearanceSection>
          <EffectsSection look={look} t={t} stroke={!words} shadow={!words} />
          {footage ? <PictureQualitySection look={look} status={processed} /> : null}
          {blocks.every((b) => b.kind === 'video' && b.clipId) ? <VideoEffectsSection look={look} clipIds={blocks.map((b) => b.clipId!)} readStatus={visionStatus} /> : null}
          <MaskSection look={look} t={t} boxes={placed.map((p) => (p ? { w: p.w, h: p.h } : null))} each={each} />
          {colorHost && blocks.every((b) => b.kind === 'video' && b.clipId) ? (
            <>
              <FilterSection look={look} t={t} />
              <ClipColorSection clips={blocks.map((b, i) => ({ id: b.clipId!, style: targets[i]!.css }))} look={look} host={colorHost} t={t} each={each} place={{ pictures: blocks.map((b, i) => b.size ?? placed[i]) }} />
              {cssColorTouched(look) ? <AdjustSection look={look} t={t} /> : null}
            </>
          ) : (
            <>
              <FilterSection look={look} t={t} {...(words ? { id: 'tone-filter' as const } : {})} />
              <AdjustSection look={look} t={t} finish={!blocks.some((b) => isTextClip(b.src))} {...(words ? { id: 'tone' as const } : {})} />
            </>
          )}
        </>
      ) : null}
      {volumeAll ? (
        <Section id="sound" title={t('plugin.cut.inspector.gainDb')}>
          <VolumeField value={volume} t={t} onCommit={(apply) => { void commit(volumeEdits(blocks, apply)); }} {...(changing ? volumeHeard(blocks, changing) : {})} />
          {look ? null : fading}
        </Section>
      ) : null}
      {changing ? <ClipSoundSections t={t} blocks={blocks} host={changing} commit={commit} /> : null}
      {!volumeAll && fading && !look ? <Section id="fades" title={t('plugin.cut.inspector.fades')} bare>{fading}</Section> : null}
    </InspectorWorkspace>
  );
}

/**
 * Fade in and out, in seconds: how long the clips' picture and sound take to come up from nothing at their start and
 * to go down to nothing at their end (film.html keeps them in each clip's `overrides`, see lib/clip-fade). Each fits in
 * its clip: the other fade gives way only as far as it must.
 */
function FadeRow({ t, blocks, ends, fades, commit }: {
  t: T;
  blocks: readonly TimelineBlock[];
  /** They are the pieces of one shot: the first of them comes in (null: its transition brings it in), the last goes out. */
  ends?: { first: TimelineBlock | null; last: TimelineBlock };
  fades: ReadonlyMap<string, FadeMs> | undefined;
  commit: (edits: ClipEdit[]) => void;
}) {
  const fps = useTimecodeFps();
  const of = (b: TimelineBlock): FadeMs => (b.clipId ? fades?.get(b.clipId) : undefined) ?? [0, 0];
  const at = ends ? [ends.first ? [ends.first] : [], [ends.last]] : [blocks, blocks];
  const common = (i: 0 | 1): number | Mixed => {
    const v = round3(of(at[i]![0]!)[i] / 1000);
    return at[i]!.every((b) => round3(of(b)[i] / 1000) === v) ? v : MIXED;
  };
  const set = (i: 0 | 1, apply: FieldApply) => commit(at[i]!.flatMap((b) => {
    const was = of(b);
    const len = (b.endMs - b.startMs) / 1000;
    const own = Math.max(0, Math.min(len, round3(apply(was[i] / 1000))));
    const other = Math.min(round3(was[1 - i]! / 1000), round3(len - own));
    const next = i === 0 ? [own, other] : [other, own];
    return next[0] === round3(was[0] / 1000) && next[1] === round3(was[1] / 1000) ? [] : [{ loc: b.loc!, prop: 'fade', value: next }];
  }));
  const longest = (i: 0 | 1) => round3(Math.min(...at[i]!.map((b) => (b.endMs - b.startMs) / 1000)));
  return (
    <FieldRow label={t('plugin.cut.inspector.fades')}>
      {at[0]!.length ? (
        <NumField label={t('plugin.cut.inspector.fadeIn')} prefix={t('plugin.cut.inspector.fadeInMark')} value={common(0)} min={0} max={longest(0)} step={1 / fps} unit="s"
          ctx={{ time: true, fps }} onCommit={(_, apply) => set(0, apply)} />
      ) : null}
      <NumField label={t('plugin.cut.inspector.fadeOut')} prefix={t('plugin.cut.inspector.fadeOutMark')} value={common(1)} min={0} max={longest(1)} step={1 / fps} unit="s"
        ctx={{ time: true, fps }} onCommit={(_, apply) => set(1, apply)} />
    </FieldRow>
  );
}

/** The transition picked on the timeline, for the inspector: what it is and how long; another one, a new length, or none. */
export type TransitionPick = {
  kind: FoundKind;
  /** A move's name (`push-left`), as the library names it (`transition/move-push-left`). */
  move?: string | undefined;
  durationMs: number;
  /** The shot going out and the one coming in, for the cards to play it on. */
  pictures: readonly [string | null, string | null];
  /** Another of the library's in its place, as long as it is; not there for one that cannot be changed so. */
  onPick?: (item: LibraryItem) => Promise<string | null>;
  /** The same one on every cut of its track; there when it has others. */
  onAll?: () => Promise<string | null>;
  onDuration: (ms: number) => Promise<string | null>;
  onRemove: () => void;
};

/** What of the library a cut's transition is known by once it is in the film: a dissolve or a dip, or two shots moving at once. */
const isCutTransition = (i: LibraryItem) => (i.kind === 'fade' ? i.fade === 'dissolve' || i.fade === 'dip-black' || i.fade === 'dip-white'
  : i.kind === 'motion' && i.place === 'cut' && Boolean(i.lap && i.motion?.in));

/**
 * A transition picked on the timeline: its length, and the library's to choose from, each played on the two shots it
 * joins as it is pointed at, the one there lit; None takes it away.
 */
function TransitionPanel({ t, pick }: { t: T; pick: TransitionPick }) {
  const fps = useTimecodeFps();
  const lang = useLanguage();
  const index = useLibraryIndex();
  const added = useLibraryAdded();
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const [playing, setPlaying] = React.useState<string | null>(null);
  const every = (index?.items ?? []).filter(isCutTransition);
  const now = every.find((i) => (pick.kind === 'move' ? (i.cid ?? i.id) === `transition/move-${pick.move}` : i.fade === pick.kind)) ?? null;
  const offered = pick.onPick ? every.filter((i) => inLibrary(i, added) || i === now) : [];
  const morePack = pick.onPick && !offered.some((i) => i !== now) ? packToAdd(every, (i) => inLibrary(i, added)) : null;
  return (
    <InspectorWorkspace kind="transition">
      {refusal ? <RefusalBanner message={refusal} onDismiss={() => setRefusal(null)} t={t} /> : null}
      <Section id="transition" title={t('plugin.cut.inspector.transition')} bare>
        <FieldRow label={t('plugin.cut.inspector.transitionLength')}>
          <NumField label={t('plugin.cut.inspector.transitionLength')} prefix={<MoveHorizontal size={13} />} value={round3(pick.durationMs / 1000)} min={1 / fps} step={1 / fps} unit="s"
            ctx={{ time: true, fps }}
            onCommit={(n) => { void pick.onDuration(Math.round(n * 1000)).then((failed) => setRefusal(failed)); }} />
        </FieldRow>
        {offered.length ? (
          <div className={fieldStyles.gallery}>
            <Tiles cols={3} ratio={1.5} label={t('plugin.cut.inspector.transition')}>
              <Tile label={t('plugin.cut.inspector.transitionNone')} title={t('plugin.cut.inspector.transitionRemove')} on={false} onPick={pick.onRemove} data-transition-remove=""><Ban size={18} strokeWidth={1.4} /></Tile>
              {offered.map((item) => (
                <Tile key={item.id} label={nameOf(item.name, lang)} on={item === now} data-transition-card={item.id}
                  onPick={() => { if (item !== now) void pick.onPick?.(item).then((failed) => setRefusal(failed)); }}
                  onHover={(over) => setPlaying(over ? item.id : null)}>
                  <TransitionOnPicture item={item} picture={pick.pictures[0]} next={pick.pictures[1]} playing={playing === item.id} posed />
                </Tile>
              ))}
            </Tiles>
          </div>
        ) : (
          <button type="button" data-transition-remove="" onClick={pick.onRemove} className={fieldStyles.button}>
            <X size={14} aria-hidden />
            {t('plugin.cut.inspector.transitionRemove')}
          </button>
        )}
        {pick.onAll ? (
          <button type="button" data-transition-all="" title={t('plugin.cut.inspector.transitionAllTip')} onClick={() => { void pick.onAll!().then((failed) => setRefusal(failed)); }} className={fieldStyles.button}>
            <CopyCheck size={14} aria-hidden />{t('plugin.cut.inspector.applyAll')}
          </button>
        ) : null}
        {morePack ? (
          <button type="button" data-add-transitions="" onClick={() => setAdded(morePack, true)} className={fieldStyles.button}>
            <Plus size={14} aria-hidden />{t('plugin.cut.inspector.transitionAdd')}
          </button>
        ) : null}
      </Section>
    </InspectorWorkspace>
  );
}

/**
 * A clip's `box` (film.html only — a code-shaped clip has no such section), its picture's own size `own` known.
 *
 * The fields: its scale (100% is where it lands by default: the picture whole on the stage, a page at its own size; it
 * grows about its middle), W / H and X / Y in stage px, the angle, and the align row. W and H keep the picture's
 * proportions while locked (typing one sets the other, and the box is written with its width alone); unlocked, a
 * video or still gets a box of its own proportions (its CSS fits or crops the picture in it). A page always shows
 * whole, so its box keeps its proportions.
 */
/** What Position & size's head keys at once: its place, size and turn (an editor's Position & size head). */
const TRANSFORM_PROPS = ['translate', 'scale', 'rotate'] as const;
const OPACITY_PROPS = ['opacity'] as const;

function ClipPositionSection({
  t, loc, page, words = false, own, placed, value, geometry, onCommit, onPreview, onAnimate, keys, flip, onFlip,
}: {
  /** Which ways it is turned over, and turning it (a video, a still). */
  flip?: Flip | null | Mixed;
  onFlip?: (axis: 'x' | 'y', to: boolean) => void;
  /** A line of words: its box is as large as they are, so it has a scale and no size of its own. */
  words?: boolean;
  /** Its keyframes: a diamond beside each row (position, size, rotation), the numbers where the picture is at the playhead. */
  keys?: { k: TransformKeys; base: StaticTransform } | null;
  /** Its place moved with keyframes: the timeline animating, the clip twirled open. */
  onAnimate?: () => void;
  t: T;
  loc: string;
  page: boolean;
  own: MgBox;
  /** A box is written (else the clip is where it lands by default, and there is nothing to reset). */
  placed: boolean;
  value: MgTransform;
  geometry: StageGeometry;
  onCommit: (edits: ClipEdit[]) => void;
  /** The picture follows a dragged number; letting go / Enter writes (the same feel as a layer's fields). */
  onPreview?: (patch: Partial<MgTransform> | null) => void;
}) {
  const [locked, setLocked] = React.useState(true);
  const lockedNow = page || locked;
  const patch = (part: Partial<MgTransform>) => {
    onCommit([{ loc, prop: 'box', value: compactBox({ ...value, ...part }, own) }]);
  };
  /* the fields show where the clip is now (it follows a drag on the stage); a typed number is worked out from the
     picture's own size and the written box, never from the drawn place, which already shows this very edit */
  const box = geometry.box ?? own;
  const bind = (part: (n: number) => Partial<MgTransform>) => ({
    onCommit: (n: number) => patch(part(n)),
    ...(onPreview ? { onPreview: (n: number) => onPreview(part(n)), onRevert: () => onPreview(null) } : {}),
  });
  const xPart = (x: number) => clipFieldPart('x', x, box);
  const yPart = (y: number) => clipFieldPart('y', y, box);
  /* reset: a page with a size of its own (a sticker, a line of words) back in the middle at that size, unturned (no
     box at all would lay it over the whole picture); anything else where it lands by default */
  const home = page && (own.w !== geometry.stage.w || own.h !== geometry.stage.h)
    ? { x: Math.round((geometry.stage.w - own.w) / 2), y: Math.round((geometry.stage.h - own.h) / 2) } : null;
  const sizePart = (field: 'w' | 'h', n: number): Partial<MgTransform> => {
    if (lockedNow) return clipFieldPart(field, n, box);
    return field === 'w' ? { scaleX: n / (box.w || 1) } : { scaleY: n / (box.h || 1) };
  };
  const { w: stageW, h: stageH } = geometry.stage;
  const alignTo = (edge: AlignEdge) => {
    const { w, h } = clipFields(value, box);
    const part: Partial<MgTransform> = {};
    if (edge === 'left') Object.assign(part, xPart(0));
    if (edge === 'hcenter') Object.assign(part, xPart((stageW - w) / 2));
    if (edge === 'right') Object.assign(part, xPart(stageW - w));
    if (edge === 'top') Object.assign(part, yPart(0));
    if (edge === 'vcenter') Object.assign(part, yPart((stageH - h) / 2));
    if (edge === 'bottom') Object.assign(part, yPart(stageH - h));
    if ((part.x ?? value.x) === value.x && (part.y ?? value.y) === value.y) return;
    patch(part);
  };
  /* a property that moves shows where it is at the playhead, and a value typed there is a keyframe there */
  const k = keys?.k ?? null;
  const moving = (p: 'translate' | 'scale' | 'rotate') => Boolean(k?.motion[p]?.length);
  const pos = k && moving('translate') ? k.model.now('translate') as [number, number] : null;
  /* its size at the playhead: its own size times what its scale keyframes make of it there */
  const per = keys ? (keys.base.scale || 1) * 100 : 100;
  const sized = k && moving('scale') ? (k.model.now('scale') as number) / per : null;
  const turned = k && moving('rotate') ? k.model.now('rotate') as number : null;
  const mark = (prop: 'translate' | 'scale' | 'rotate') => (k ? { nav: <PropKeyMark t={t} keys={k} prop={prop} />, 'data-key-row': prop } : {});
  /* its scale, of the size it lands at by default */
  const whole = transformOf(page ? 'page' : 'video', own, geometry.stage, null).scaleX || 1;
  const scaled = sized != null ? (k!.model.now('scale') as number) / whole : (value.scaleX / whole) * 100;
  const scalePart = (n: number): Partial<MgTransform> => {
    const by = (n / 100) * whole / (value.scaleX || 1);
    const scaleX = value.scaleX * by, scaleY = value.scaleY * by;
    return { scaleX, scaleY, x: value.x + (own.w * (value.scaleX - scaleX)) / 2, y: value.y + (own.h * (value.scaleY - scaleY)) / 2 };
  };
  const angle = turned != null ? Math.round(turned * 10) / 10 : value.rotate;
  const turnTo = (n: number) => (turned != null && k ? k.commit(k.model.set('rotate', n)) : patch({ rotate: wrapDeg(n) }));
  const anyMoving = moving('translate') || moving('scale') || moving('rotate');
  const outside = Boolean(k && !k.model.on && anyMoving);
  /* reset: where it lands by default, and its place's, size's and turn's keyframes taken away, in one step */
  const reset = () => onCommit([
    ...(k && anyMoving ? k.edits({ motion: withoutProps(k.motion, TRANSFORM_PROPS) }) : []),
    ...(placed ? [{ loc, prop: 'box', value: home } as ClipEdit] : []),
  ]);
  return (
    <Section
      id="position"
      title={t('plugin.cut.inspector.position')}
      aside={(
        <>
          <ResetAction label={t('plugin.cut.inspector.resetTransform')} show={placed || anyMoving} onClick={reset} />
          {onAnimate ? (
            <SectionAction label={t('plugin.cut.inspector.animate')} onClick={onAnimate}>
              <Waypoints size={13} />
            </SectionAction>
          ) : null}
          {k && keys ? <GroupKeyNav t={t} keys={k} base={keys.base} props={TRANSFORM_PROPS} label={t('plugin.cut.inspector.keyAll')} /> : null}
        </>
      )}
    >
      <SliderField label={t('plugin.cut.inspector.scale')} row="scale" {...(k ? { nav: <PropKeyMark t={t} keys={k} prop="scale" /> } : {})}
        value={Math.round(scaled * 10) / 10} min={1} max={300} neutral={100} fieldMin={0.1} fieldMax={100_000} unit="%"
        {...(sized != null && k ? { onCommit: (n: number) => k.commit(k.model.set('scale', n * whole)) } : bind(scalePart))} />
      {words ? null : (
        <FieldRow label={t('plugin.cut.inspector.size')} aux={sized != null ? <LockToggle t={t} locked /> : <LockToggle t={t} locked={lockedNow} {...(page ? {} : { onChange: setLocked })} />}>
          <NumField label={t('plugin.cut.inspector.width')} prefix="W" value={sized != null ? Math.round(geometry.w * sized) : geometry.w} min={1} max={COORD_LIMIT} ctx={{ percent: stageW }}
            {...(sized != null && k ? { onCommit: (n: number) => k.commit(k.model.set('scale', (n / (geometry.w || 1)) * per)) } : bind((w) => sizePart('w', w)))} />
          <NumField label={t('plugin.cut.inspector.height')} prefix="H" value={sized != null ? Math.round(geometry.h * sized) : geometry.h} min={1} max={COORD_LIMIT} ctx={{ percent: stageH }}
            {...(sized != null && k ? { onCommit: (n: number) => k.commit(k.model.set('scale', (n / (geometry.h || 1)) * per)) } : bind((h) => sizePart('h', h)))} />
        </FieldRow>
      )}
      <FieldRow label={t('plugin.cut.inspector.place')} {...mark('translate')}>
        <NumField label={t('plugin.cut.inspector.x')} prefix="X" value={pos ? Math.round(pos[0]) : geometry.x} min={-COORD_LIMIT} max={COORD_LIMIT} ctx={{ percent: stageW }}
          {...(pos && k ? { onCommit: (n: number) => k.commit(k.model.set('translate', [n, pos[1]])) } : bind(xPart))} />
        <NumField label={t('plugin.cut.inspector.y')} prefix="Y" value={pos ? Math.round(pos[1]) : geometry.y} min={-COORD_LIMIT} max={COORD_LIMIT} ctx={{ percent: stageH }}
          {...(pos && k ? { onCommit: (n: number) => k.commit(k.model.set('translate', [pos[0], n])) } : bind(yPart))} />
      </FieldRow>
      <FieldRow label={t('plugin.cut.inspector.rotate')} {...mark('rotate')}>
        <NumField label={t('plugin.cut.inspector.rotate')} prefix={<RotateGlyph />} value={angle} unit="°"
          {...(turned != null && k ? { onCommit: turnTo } : bind((rotate) => ({ rotate: wrapDeg(rotate) })))} />
        <TurnButtons t={t} onTurn={() => turnTo(angle + 90)} flip={flip} {...(onFlip ? { onFlip } : {})} />
      </FieldRow>
      <AlignBar t={t} onAlign={alignTo} />
      {outside ? <Note>{t('plugin.cut.inspector.keyOutside')}</Note> : null}
    </Section>
  );
}

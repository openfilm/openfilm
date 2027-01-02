/**
 * The timeline under the picture, with as many tracks as the film has.
 *
 * film.html has tracks of clips; each film.html track is a row here (overlapping clips spread into extra rows, see
 * layoutTracks), pictures above, sounds below.
 *
 * There is no play button or timecode here: the transport is under the picture (one place for one thing). The
 * timeline shows what the film looks like over time and is the one place to drag the playhead. Everything it changes
 * (move, trim, roll, slip, slide, split, delete, paste, a gap closed) is written back to film.html through the
 * callbacks; what an edit does to the other clips is planned in lib/timeline-edit: a delete or a move leaves a gap and
 * a clip put down covers what is there, unless the edit is a ripple or an insert, which moves what follows on every
 * unlocked track.
 */
import React from 'react';
import { flushSync } from 'react-dom';
import {
  Check,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Download,
  Eye,
  EyeOff,
  Ellipsis,
  Film,
  ListRestart,
  Lock,
  LockOpen,
  Magnet,
  Paperclip,
  MessageSquarePlus,
  ChevronDown,
  MousePointer2,
  Play,
  Redo2,
  SplitSquareHorizontal,
  SquareDashed,
  Trash2,
  Undo2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
  Volume2,
  VolumeX,
  Waves,
  Layers,
  ChevronLeft,
  Link2,
  Link2Off,
  SeparatorVertical,
  BetweenHorizontalStart,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowLeftFromLine,
  ArrowRightFromLine,
  TriangleAlert,
  Blend,
  Plus,
  Gauge,
  Tag,
} from 'lucide-react';
import { useKeyHint, useLanguage, useLibraryIndex, useT } from 'openfilm/studio/react';
import { assetClipKindOf, assetDropPreview, assetDropSpot, assetDropTargetOf, assetRunMs, blockTitleOf, canvasTimeMs, compoundFolder, cutNear, DRAG_THRESHOLD_PX, dragReachMs, editModelOf, filmSrcIsStill, filmZoomThumb, formatRulerLabel, formatTimecode, frameAt, frameMs, gapAt, gapsOf, insertPointOn, laneOfBlock, libraryOverlay, linkedIds, liveCanvasMs, magnetOn, mainTrackOf, marqueeHits, MIN_BLOCK_MS, MOVE_SNAP_PX, newTrackSpot, parseFilmDocLoc, planCloseGap, planCloseMainGaps, planCloseTrackGaps, planFillGaps, planTrimSubframeOverlaps, planLink, planMove, planRemove, planRippleTrimTo, planRoom, planUnlink, rulerCoverMs, rulerMarks, rulerSteps, secondFrames, sliderToZoom, snapMs, snapTargetsFor, snapToFrame, sourceMsAt, speedText, stepFrames, timeAtPx, TOUCH_MS, transitionSpan, useTimecodeFps, VIEW_SPAN_EMPTY_MS, VIEW_SPAN_MIN_MS, ZOOM_DEFAULT, ZOOM_STEP, zoomedPxPerMs, zoomForPxPerMs, zoomMaxOf, zoomMinOf, zoomToSlider, type AssetDropPreview, type AssetDropSpot, type AssetDropTarget, type AssetLaneHit, type CutRef, type DropBand, type EditMode, type EditPlan, type FilmTransition, type PasteTarget, type SnapTarget, type TimelineBlock, type TimelineBlockKind, type TimelineTrack, type TrackDrop, type TransitionAsk, type TransitionKind } from '@openfilm/film/page';
import { CLIP_LABELS, filmReference, isFilterLayer, isLibraryEffect, isLibrarySticker, orderedRange, rangeLabel, type ClipLabel, type FilmRange, type FilmRef, type Op } from '@openfilm/film/page';
import { MAIN_TRACK_MIN_H, ownTrackHeight } from '../lib/track-heights';
import { rulerTimeMs, scrubFrames } from '../lib/timeline-scrub';
import type { ClipEdit } from '../lib/film-clip-edits';
import { canReplace } from '../lib/clip-replace';
import {
  computerFileDragItem, hideDragPicture, inNameOrder, isComputerFileDrag, keyAction, nameOf,
  peekResourceDrag, peekResourceDragItems, readResourceDragData, readResourceDragItems, RESOURCE_DRAG_TYPE, STUDIO_REF_TYPE, type ActionId,
  type ResourceDragItem,
} from 'openfilm/studio';
import { libraryItemOfClip } from '@openfilm/film/page';
import { clipThumbId, CoverTile, indexClipThumbs, thumbIntoOrigin, type FilmCoverTile } from '@openfilm/film/page';
import { sameClipThumbs, THUMB_CELL_PX } from '../lib/thumb-cache';
import { switchesOf, useTimelinePrefs, writeTimelinePref } from '../lib/timeline-prefs';
import { draftNumbersOf, sameClip, type ChatPoint, type DraftMarks } from '../lib/chat-marks';
import { bladeAllAt, bladeAt, planNudge, planOverwriteTrack, sideTargets, speedTarget, splitAllTargets, splitsAt, splitTargets, type BladeTarget } from '../lib/timeline-nav';
import {
  rebaseZoomPreview,
  rowBand,
  rowsNear,
  zoomLayerTransform,
  zoomPreviewAt,
  zoomPreviewIsRest,
  zoomPreviewStep,
  type ZoomPreview,
} from '../lib/timeline-view';
import { OperationHistory, trackFlagStep, type SessionTimeline } from './OperationHistory';
import { BlockThumbs, createThumbZoom } from './BlockThumbs';
import { BlockWaveform } from './BlockWaveform';
import {
  CategoryIcon, CcMark, ConfirmDialog, ContextMenu, inHostPanel, isTypingTarget, Popover, Tooltip,
  type ContextMenuEntry, type ContextMenuItem,
} from 'openfilm/studio/ui';
import { labelClipEdits, toggleClipEdits } from '../lib/film-clip-edits';
import type { PlaybackClock } from './LiveTime';
import { MarkerGlyph } from './TimelineMarkers';
import { SoloButton, TrackHeadDividerToggle, TrackResizeHandle } from './timeline-head-extras';
import { clipAtPoint, clipDropZone, markReplaceTarget, trackDropBand, trackDropEdgePx, type ClipDropTarget } from './replace-drop';
import { useBlockDrag, type GestureTip } from './useBlockDrag';
import { fadeEdits, fadeFromPointer, fadeHandleX, type FadeEdge, type FadeMs } from '../lib/clip-fade';
import { canChangeSpeed, roundSpeed } from '../lib/clip-speed';
import { mediaExportClip } from '../lib/export-media';
import { canDetachAudio, clipKeys, copiedVolumeKey, curveAfter, hasSoundToDetach, hasVolume, keyLevelAt, keySec, movedKey, pastedVolumeKey, segmentKeys, volumeAtLineY, volumeEdit, volumeKeysEdits, volumeLineY, volumeOf, volumeText, withCurve, withKeyAt, withLevels, withoutKey, type CopiedVolumeKey, type VolumeCurve, type VolumeKeys } from '../lib/clip-volume';
import { shotInHand } from '../lib/whole-shot';
import { TriedOnTimeline } from './TriedOnTimeline';
import { VolumeKeysLine } from './VolumeKeysLine';
import { shotMarkers, rowColorFilterItems, shouldBlockColorFilterKey, type ColorFilterTrackView } from '../lib/color-filter-pills';
import { ColorFilterOverlayHost, ShotMarker, ShotRowToggle, overlayAtElement, overlayMenuAt, type ColorFilterOverlay } from './ColorFilterPills';
import { ColorLayerHead, ColorLayerStrip } from './TimedColorLayers';

/** Track head column: kind badge + lock + hide + original sound. */
const HEAD_W = 108;
const COLLAPSED_HEAD_W = 28;
const EMPTY_HEAD_W = 12;
/** Side length of the square cover tile, in pixels. */
const COVER_TILE = 38;
const COVER_LEFT_GAP = 5;
const COVER_RIGHT_GAP = 8;
const COVER_COL_W = COVER_LEFT_GAP + COVER_TILE + COVER_RIGHT_GAP;
/** A row at least this tall shows its track's name under the badge (a lower one says it on hover). */
/** The room solo's S takes in a head. */
const HEAD_SOLO_W = 24;
/* the head toggles' icons: at 10 px lock and eye are indistinguishable dots on Retina */
const HEAD_ICON_H = 12;
/** Toolbar height. The playhead layer starts below it, so it is a constant. */
const TOOLBAR_H = 34;
/**
 * How far the playhead layer reaches left of the track area. At 0 half the knob is left of the track area, and the
 * layer must clip horizontally; reaching further left and shifting the content back keeps the knob whole.
 */
const PLAYHEAD_BLEED = 8;
/** How long a ripple delete waits for clips an undo just put back to be drawn (see rippleRemove). */
const RIPPLE_WAIT_MS = 1000;
/** Within this many pixels either side of the playhead line, a press in the track area grabs the playhead. */
const PLAYHEAD_GRAB_PX = 4;
/* the key the ruler refers time with, the one a box is drawn with on the picture (FilmStageSelect): ⌘ on a Mac (its
   Ctrl-click is a right click), Ctrl elsewhere */
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const REFER_KEY = MAC ? 'Meta' : 'Control';
const referKeyHeld = (e: { metaKey: boolean; ctrlKey: boolean }) => (MAC ? e.metaKey : e.ctrlKey);
/* the range bar's hit height (the visible bar is thinner, see .tl-range-thumb; 5 px could hardly be hit) */
const H_SCROLL_H = 10;
const RULER_H = 20;
/** Space reserved above the tracks for markers, even when the strip is empty. */
const MARKER_ROW_H = 16;
const MARKER_ROW_PADDING = MARKER_ROW_H + 2;

/** A marker's line through the timeline: where, in its color; `held` while it is dragged (else hovered, fainter). */
export interface MarkerGuide { ms: number; color: string; held: boolean }

/** What the markers' row is drawn with (Timeline's `markerLane`). */
export interface MarkerLaneView {
  pxPerMs: number;
  /** the row's length, px */
  widthPx: number;
  /** Freeze the snap targets before the playhead begins following the marker. */
  snapForDrag: () => (ms: number) => number;
  preview: (ms: number) => void;
  seek: (ms: number) => void;
  /** the line through the timeline where a marker is hovered or dragged (null: none) */
  guide: (g: MarkerGuide | null) => void;
}
/** The info strip at the top of a clip (name + length). */
const INFO_H = 15;
/**
 * The minimum audio band at the bottom of a video clip: its own sound draws its waveform here; a video without
 * sound keeps the band empty but still takes its height, so neighboring videos' preview bands line up. A page or
 * a still has no sound at all: its picture takes the whole clip.
 */
const AUDIO_BAND_H = INFO_H;
/**
 * A clip this narrow (px) is drawn as one element: its color, a video's audio band as a shade of it, its edges to
 * trim it by. Nothing else of a clip shows at that width (its name has no room inside its padding, its pictures and
 * waveform start past it), yet each one was still half a dozen elements, most of them a layer of their own: a film of
 * a thousand clips zoomed to fit was ten thousand elements, and every move of the pointer, anywhere in the editor,
 * looked through them all to find what is under it. A clip in hand, selected or marked is drawn whole, whatever its
 * width.
 */
const COMPACT_W = 8;
/** A clip no wider than this (px) has no room for its name: the info strip's padding alone is as wide. */
const NAMELESS_W = 12;
/** The gap between rows: two rows read as two, not as one area. */
const GAP = 2;
/** Space above and below a clip within its track. */
const CLIP_INSET_Y = 0.5;
/** Scrollable space before the first edit track and after the last. */
const EDIT_TRACK_PADDING = 36;
const LAYER_BOTTOM_PADDING = 10;
const TIMELINE_CHROME_H = TOOLBAR_H + RULER_H + H_SCROLL_H;
/** While playing, the timeline pages when the playhead gets this close to the edge. */
const FOLLOW_EDGE = 24;
/** A wheel or pinch zoom is laid out once no step has come for this long (ms); until then it is drawn scaled. */
const ZOOM_SETTLE_MS = 120;
/**
 * How far a zoom gesture is drawn scaled before it is laid out on the way: beyond it the stretched text and waveforms
 * blur, and zooming out runs past the clips drawn either side of the view.
 */
const ZOOM_RELAYOUT = 1.5;

/** Color by kind of clip (globals.css `--clip-*`): one quiet color each, under white words; sounds of all kinds one. */
const KIND_COLOR: Record<TimelineBlockKind, string> = {
  mg: 'var(--clip-page)',
  video: 'var(--clip-video)',
  voice: 'var(--clip-audio)',
  sfx: 'var(--clip-audio)',
  music: 'var(--clip-audio)',
  caption: 'var(--clip-text)',
};

/** The colors a person marks clips with (film.html's `data-label`, #574): globals.css `--clip-label-*`, under white words. */
const labelColor = (label: ClipLabel) => `var(--clip-label-${label})`;

/** A label's color in the Label menu: a small square of it. */
function LabelSwatch({ label }: { label: ClipLabel }) {
  return <span aria-hidden className="inline-block h-3 w-3 rounded-[3px]" style={{ background: labelColor(label) }} />;
}

/** The timeline's surfaces: the app's (globals.css), and the lanes' own `--tl-*`. */
const TL = {
  head: 'var(--bg-panel)',
  ruler: 'var(--bg-panel)',
  trackHead: 'var(--tl-head)',
  line: 'var(--border)',
  toolbarDivider: 'var(--tl-toolbar-divider)',
  tick: 'var(--border-strong)',
  faint: 'var(--text-faint)',
} as const;

/**
 * A row's name, V1, V2… for picture (footage, stills, pages, text, captions: what is drawn) or A1, A2… for sound
 * (voices, sound effects, music), as editors number tracks (timeline-layout badgeRows).
 */
function LaneMark({ track }: { track: TimelineTrack }) {
  return (
    /* a label, dimmer than the switches beside it, so the two read apart */
    <span
      className="flex items-center justify-center text-[10.5px] font-medium leading-none tabular-nums"
      style={{ width: 21, height: 14, color: 'var(--text-faint)', opacity: track.hidden ? 0.5 : 1 }}
    >
      {track.badge}
    </span>
  );
}

/** The entries of a clip's menu a caption's cues keep. */
const CUE_MENU = new Set(['refer', 'split', 'fill-gaps', 'duplicate', 'remove', 'ripple', 'ripple-start', 'ripple-end', 'preset']);

/** A caption track's row, and a row of the library's text: narrow, each cue or clip a line of words. */
const CAPTION_ROW_H = 24;

/** A sticker's picture on its block: a frame from its middle (it has come in by then), else its poster. */
function stickerShot(strip: ReadonlyMap<number, string> | undefined, poster: string | undefined): string | undefined {
  if (!strip?.size) return poster;
  const at = [...strip.keys()].sort((a, b) => a - b);
  return strip.get(at[Math.floor(at.length / 2)]!) ?? poster;
}

/** A row's height: the person's for its track (lib/track-heights), else the timeline's own (the main track taller). */
function rowH(track: Pick<TimelineTrack, 'kind' | 'height' | 'main' | 'extra' | 'colorStripH'> & { captions?: unknown; text?: boolean; folded?: boolean }): number {
  if (track.folded) return 0;
  return baseRowH(track) + (track.extra ?? 0) + (track.colorStripH ?? 0);
}
/** The row's own height, without the moving properties under it. */
function baseRowH(track: Pick<TimelineTrack, 'kind' | 'height' | 'main'> & { captions?: unknown; text?: boolean }): number {
  const h = track.height ?? (track.captions || track.text ? CAPTION_ROW_H : ownTrackHeight(track));
  /* the main track keeps room for its cover, however low the person dragged it */
  return track.main ? Math.max(MAIN_TRACK_MIN_H, h) : h;
}

/**
 * The height that shows every row (toolbar + ruler + rows + padding + range bar). The editor uses it for the
 * timeline's default height.
 */
export function timelineFitHeight(tracks: readonly (Pick<TimelineTrack, 'kind' | 'height' | 'main'> & { captions?: unknown; text?: boolean })[]): number {
  const lanes = tracks.reduce((h, tr) => h + rowH(tr) + GAP, 0);
  return TIMELINE_CHROME_H + MARKER_ROW_PADDING + lanes + 2 * EDIT_TRACK_PADDING - GAP;
}

function compactTrack(tracks: readonly TimelineTrack[]): TimelineTrack | undefined {
  return tracks.find((track) => track.main && !track.folded) ?? tracks.find((track) => !track.folded);
}

/** At the minimum dock height, the scrollport fits exactly the main track. */
export function timelineMinimumHeight(tracks: readonly TimelineTrack[], heights: ReadonlyMap<number, number>): number {
  const track = compactTrack(tracks);
  if (!track) return 0;
  const savedHeight = track.docIndex == null ? undefined : heights.get(track.docIndex);
  const height = savedHeight == null ? baseRowH(track) : baseRowH({ ...track, height: savedHeight });
  return TIMELINE_CHROME_H + MARKER_ROW_PADDING + height;
}

/** The top of row `laneIndex` (or of a new row opened at that index) within the content. */
function trackSlotTop(
  tracks: readonly TimelineTrack[],
  laneIndex: number,
  padTop: number,
): number {
  let top = padTop;
  const last = Math.min(Math.max(0, laneIndex), tracks.length);
  for (let i = 0; i < last; i += 1) top += GAP + rowH(tracks[i]!);
  return top + GAP;
}

/** The clip body starts below any color pills. New-track boundaries still use the entire row. */
function clipBandTop(tracks: readonly TimelineTrack[], laneIndex: number, padTop: number): number {
  return trackSlotTop(tracks, laneIndex, padTop) + (tracks[laneIndex]?.colorStripH ?? 0);
}

/** The middle of the gap above row `laneIndex`, where a new track's insert line is drawn (tracks.length = bottom). */
function laneBoundaryY(
  tracks: readonly TimelineTrack[],
  laneIndex: number,
  padTop: number,
): number {
  return trackSlotTop(tracks, laneIndex, padTop) - GAP / 2;
}

function moveLandingLane(
  drop: TrackDrop,
  tracks: readonly TimelineTrack[],
  homeIndex: number,
): { laneIndex: number; newTrack: boolean } {
  if (drop.action === 'stay' || drop.action === 'refuse') {
    return { laneIndex: Math.max(0, homeIndex), newTrack: false };
  }
  if (drop.action === 'move') {
    const i = tracks.findIndex((tr) => tr.docIndex === drop.trackIndex);
    return { laneIndex: i >= 0 ? i : Math.max(0, homeIndex), newTrack: false };
  }
  const i = tracks.findIndex((tr) => tr.docIndex != null && tr.docIndex >= drop.at);
  return { laneIndex: i >= 0 ? i : tracks.length, newTrack: true };
}

type DropLanding =
  | { type: 'slot'; startMs: number; endMs: number; title: string; color: string; top: number; height: number; refused: boolean }
  | { type: 'line'; startMs: number; endMs: number; top: number }
  /** An insert: the point on a row it goes in at, what follows pushed on. */
  | { type: 'insert'; startMs: number; endMs: number; top: number; height: number }
  | { type: 'replace'; startMs: number; endMs: number; top: number; height: number };

/** Where a clip lies after release — the floating clip follows the hand, this is its slot. */
function landingForClip(
  block: { title: string; kind: TimelineBlockKind },
  startMs: number,
  endMs: number,
  at: { laneIndex: number; newTrack: boolean },
  tracks: readonly TimelineTrack[],
  padTop: number,
  refused = false,
): DropLanding {
  const { laneIndex, newTrack } = at;
  if (newTrack) {
    return {
      type: 'line',
      startMs,
      endMs,
      top: laneBoundaryY(tracks, laneIndex, padTop),
    };
  }
  return {
    type: 'slot',
    startMs,
    endMs,
    title: block.title,
    color: KIND_COLOR[block.kind],
    top: clipBandTop(tracks, laneIndex, padTop),
    /* Match the clip band of the row it lands on. */
    height: (() => { const row = tracks[Math.min(laneIndex, Math.max(0, tracks.length - 1))]; return row ? baseRowH(row) : ownTrackHeight({ kind: laneKindForHint(block.kind) }); })(),
    refused,
  };
}

/** Whether two landing slots cover the same row at the same time. */
function landingSlotsOverlap(a: DropLanding, b: DropLanding): boolean {
  if (a.type !== 'slot' || b.type !== 'slot') return false;
  if (a.top !== b.top) return false;
  return a.startMs < b.endMs && a.endMs > b.startMs;
}

function LandingMark({ landing, pxPerMs, assetDrop }: { landing: DropLanding; pxPerMs: number; assetDrop: boolean }) {
  if (landing.type === 'replace') {
    const left = Math.round(landing.startMs * pxPerMs);
    return (
      <div
        data-drop-replace=""
        className="absolute z-[60] rounded-[4px]"
        style={{
          left,
          top: landing.top + CLIP_INSET_Y,
          width: Math.max(2, Math.round(landing.endMs * pxPerMs) - left - 1),
          height: landing.height - 2 * CLIP_INSET_Y,
        }}
      />
    );
  }
  if (landing.type === 'insert') {
    /* a bar at the insert point, a little taller than the row: "it goes in here, between these" */
    return (
      <div
        data-insert-point={Math.round(landing.startMs)}
        className="absolute z-[60] rounded-full"
        style={{
          left: Math.round(landing.startMs * pxPerMs) - 1,
          width: 3,
          top: landing.top - 3,
          height: landing.height + 6,
          background: 'var(--accent)',
          boxShadow: '0 0 6px color-mix(in srgb, var(--accent) 70%, transparent)',
        }}
      />
    );
  }
  if (landing.type === 'line') {
    return (
      <>
        {/* a thin full-width line says "a new track opens in this gap", the thick part "the clip takes this time";
            no slot, which could only be drawn on a neighboring row and would look stacked */}
        <div
          data-drop-guide=""
          className="absolute z-[60] h-[2px]"
          style={{
            left: 0,
            width: '100%',
            top: landing.top - 1,
            background: 'color-mix(in srgb, var(--accent) 45%, transparent)',
          }}
        />
        <div
          data-drop-slot=""
          data-drop-start={Math.round(landing.startMs)}
          className="absolute z-[60] rounded-full"
          style={{
            left: Math.round(landing.startMs * pxPerMs),
            width: Math.max(8, Math.round((landing.endMs - landing.startMs) * pxPerMs)),
            top: landing.top - 2,
            height: 4,
            background: 'var(--accent)',
            boxShadow: '0 0 6px color-mix(in srgb, var(--accent) 70%, transparent)',
          }}
        />
      </>
    );
  }
  return (
    <div
      data-drop-slot=""
      data-drop-start={Math.round(landing.startMs)}
      className={`absolute overflow-hidden rounded-[4px] ${assetDrop ? 'z-[60]' : 'z-40'}`}
      style={{
        /* The slot for a clip already in the timeline sits behind the floating clip (z-50). */
        background: assetDrop ? landing.color : 'var(--bg-pressed)',
        left: Math.round(landing.startMs * pxPerMs),
        width: Math.max(8, Math.round(landing.endMs * pxPerMs) - Math.round(landing.startMs * pxPerMs) - 1),
        top: landing.top + CLIP_INSET_Y,
        height: landing.height - 2 * CLIP_INSET_Y,
        opacity: landing.refused ? 0.28 : 1,
        boxShadow: landing.refused
          ? 'inset 0 0 0 1px color-mix(in srgb, var(--err) 70%, transparent)'
          : assetDrop ? undefined : 'inset 0 0 0 1px var(--bg-hover)',
      }}
    >
      {assetDrop ? (
        <div
          className="truncate px-1.5 text-[10px] font-medium leading-none text-white/90"
          style={{ height: INFO_H, display: 'flex', alignItems: 'center' }}
        >
          {landing.title}
        </div>
      ) : null}
    </div>
  );
}

type AssetHint = AssetDropPreview & {
  /** Set only when snapped to another clip's edge: draws the snap guide. */
  snapGuideMs: number | null;
  /** Onto a track: insert (pushing what follows on) or overwrite (cutting what is there); none: onto free time, or a
      new track when it is taken. */
  editMode: EditMode | undefined;
  /** Where the clips the drop pushes or cuts are drawn meanwhile, by block id; null: it goes. */
  ghosts: ReadonlyMap<string, { startMs: number; endMs: number } | null>;
  /** Explicit clip edges stay in place so the insertion marker remains under the pointer. */
  anchored?: boolean;
};

type AssetLanding = { hint: AssetHint; target: AssetDropTarget } | { replace: TimelineBlock; refused: boolean };

type ReplaceRequest =
  | { kind: 'clip'; target: TimelineBlock; source: TimelineBlock }
  | { kind: 'asset'; target: TimelineBlock; source: ResourceDragItem; atMs: number }
  | { kind: 'file'; target: TimelineBlock; source: File; atMs: number };

function SplitGlyph({ size }: { size: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="square">
      <path d="M5 4h4v16H5m14-16h-4v16h4" />
    </svg>
  );
}

function sameAssetHint(a: AssetHint | null, b: AssetHint | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.startMs === b.startMs
    && a.endMs === b.endMs
    && a.laneIndex === b.laneIndex
    && a.newTrack === b.newTrack
    && a.docAt === b.docAt
    && a.lane === b.lane
    && a.error === b.error
    && a.title === b.title
    && a.blockKind === b.blockKind
    && a.snapGuideMs === b.snapGuideMs
    && a.editMode === b.editMode
    && a.anchored === b.anchored;
}

/** A trim handle's grab width on a clip this wide: SELECT_HIT at most, and never more than a quarter of the clip. */
function trimHit(width: number): number {
  return Math.min(SELECT_HIT, Math.max(2, Math.floor(width / 4)));
}

/** Whether a timeline item takes the pointer before the playhead can. */
function overTimelineItem(e: React.PointerEvent): boolean {
  return Boolean((e.target as Element | null)?.closest?.(
    '[data-block-id], [data-color-layer], [data-marker], [data-marker-card], [data-clip-marker], [data-keyframe], [data-graph-key], [data-curve-handle], [data-cover-tile]',
  ));
}

function laneKindForHint(kind: string): 'visual' | 'audio' {
  return kind === 'voice' || kind === 'sfx' || kind === 'music' || kind === 'audio' ? 'audio' : 'visual';
}

/** Word cues too close together keep only the first: zoomed out, five words a second is a smear. */
function cueTicks(
  cues: readonly { word: string; tMs: number }[],
  pxPerMs: number,
): { word: string; tMs: number }[] {
  const out: { word: string; tMs: number }[] = [];
  let lastPx = -Infinity;
  for (const c of cues) {
    const px = c.tMs * pxPerMs;
    if (px - lastPx < 4) continue;
    lastPx = px;
    out.push(c);
  }
  return out;
}

/** What the undo / redo buttons need. */
/** Rows under the picked clip's track that others draw (extend/lanes): how tall they are, their heads, their bodies along the clip. */
export interface ClipLanes {
  clipId: string;
  /** Their height in all, px. */
  height: number;
  /** Under the track's head. */
  heads: React.ReactNode;
  /** Along the timeline, under the clip's track; `pxPerMs` the timeline's scale now (its time 0 at x 0). */
  body: (pxPerMs: number) => React.ReactNode;
}

export interface TimelineHistory {
  canUndo: boolean;
  canRedo: boolean;
  step: (kind: 'undo' | 'redo') => void;
  /** This session's edits. Without it there is no "Edit history" button. */
  ops?: SessionTimeline;
  /** Go back to just after step n. */
  rollbackTo?: (cursor: number) => void;
}

export interface TimelineProps {
  /** The pane height is owned by the workspace layout after it has been sized by the user. */
  keepMainOnResize?: boolean;
  /** The rows, top to bottom. Empty before the film has anything — the timeline is still there. */
  tracks: readonly TimelineTrack[];
  /** Entries put first on the menu of the clips right-clicked (an app Studio is embedded in adds its own). */
  blockMenuExtra?: (blocks: readonly TimelineBlock[], clicked?: TimelineBlock) => ContextMenuEntry[];
  /** The menu of a track's head (right-clicked); without entries the head has no menu. */
  trackMenuExtra?: (track: TimelineTrack) => ContextMenuEntry[];
  /** Optional workspace action in the menu of empty track space. */
  emptyMenuItem?: ContextMenuItem;
  /** The film's own entry (Change film speed), last on the menu of empty track space. */
  filmMenuItem?: ContextMenuItem;
  onOrganizeTracks?: () => void;
  /** The media files whose words the film's captions come from (a voice with its transcript): their clips say so by their name. */
  transcribed?: ReadonlySet<string>;
  /**
   * While the library's New captions is open: the clips the captions are made of (`lit`, drawn framed in the accent),
   * and those with no transcript to tick in or out of them (`choosable`, a tick at their top right; `picked` ticked).
   */
  captionPick?: { lit: ReadonlySet<string>; choosable: ReadonlySet<string>; picked: ReadonlySet<string>; toggle: (clipId: string) => void } | null;
  /** Clips dragged out of the timeline onto the panel of the app around Studio (its chat): handed to it, not moved. */
  onReferBlocks?: (blocks: TimelineBlock[]) => void;
  /** The range marked on the ruler (the editor keeps it): drawn as a band across the tracks. */
  range?: FilmRange | null;
  /** A range recalled from the chat: a quiet, temporary highlight, separate from the editing selection. */
  flashRange?: FilmRange | null;
  /**
   * What the app's chat points at (lib/chat-marks): the clip, track or span of the pill hovered there, lit; and the
   * clips of the message being written, each with its number.
   */
  chat?: { clip: ChatPoint['clip']; track: number | null; span: FilmRange | null; draft: DraftMarks };
  /** The pointer came onto a clip's block, or left it (null). */
  onHoverBlock?: (block: TimelineBlock | null) => void;
  /** With it, ⇧-dragging along the ruler marks a range. */
  onRangeChange?: (range: FilmRange | null) => void;
  onMarkRange?: (point: 'in' | 'out', atMs?: number) => void;
  onRangeFromClips?: () => void;
  onExportRange?: () => void;
  /** With it, the range's label can be dragged into the app's chat (STUDIO_REF_TYPE), and says the key that refers it. */
  rangeRef?: (range: FilmRange) => FilmRef;
  /**
   * With the app's chat: the ruler points at time for it with ⌘ (Ctrl on Windows) held, as a box is drawn on the
   * picture. A ⌘-click there is that moment, a ⌘-drag that span, each one a pill in the chat. A plain click or drag
   * moves the playhead, as without it.
   */
  onReferRuler?: (what: { atMs: number } | { range: FilmRange }) => void;
  /** The clip menu's Duplicate: copies of the clips right after them. */
  onDuplicate?: (blocks: readonly TimelineBlock[]) => Promise<string | null>;
  /** The ruler menu's Play range: from the range's start, stopping at its end. */
  onPlayRange?: (range: FilmRange) => void;
  totalMs: number;
  /**
   * The playhead while stopped, seeking or scrubbing. With `clock`, it does not follow playback (it stays at the time
   * playback started); the playhead reads the clock itself (see PlayheadTrack).
   */
  timeMs: number;
  /** A ruler target beyond the film, separate from the playback and edit clock. */
  parkedMs: number | null;
  /** The playback clock. With it, playing does not re-render the timeline: the playhead and follow-scroll read it. */
  clock?: PlaybackClock | null;
  playing: boolean;
  /** While dragging the playhead: move the picture, do not settle. */
  onScrubPreview: (ms: number) => void;
  /** Bracket a ruler gesture, including cancellation or removing the timeline mid-drag. */
  onScrubbingChange?: (active: boolean) => void;
  /** On release, settle within the film and optionally keep a later paste target. */
  onScrubCommit: (ms: number, parkedMs?: number) => void;
  /** Silently preview a hovered frame without moving the playhead; null restores its picture. */
  onSkimPreview?: (ms: number | null) => void;
  /** A single seek: the keyboard. */
  onSeek: (ms: number) => void;
  /** So many frames on (or back) from the frame the playhead is on; without it, a seek there. */
  onStep?: (frames: number) => void;
  /** Delete a clip from film.html. Null = done. */
  onRemove?: (block: TimelineBlock) => Promise<string | null>;
  /** Delete several at once (a selection), as one edit; without it they go one by one through onRemove. */
  onRemoveMany?: (blocks: readonly TimelineBlock[]) => Promise<string | null>;
  /** Write a track toggle or reorder back to film.html. Null = done; a sentence = shown to the user. */
  onEditBlocks?: (edits: ClipEdit[]) => Promise<string | null>;
  /**
   * Write an edit planned here (lib/timeline-edit: a drag, a trim, a ripple, a link) as film.html's operations by
   * clip id, in one write and one undo step; `label` names it in the edit history. Without it clips can be selected
   * but not dragged — a read-only film, rather than a drag that does nothing. Null = done; a sentence = shown.
   */
  onEditOps?: (ops: Op[], label: string) => Promise<string | null>;
  /** A caption put in on a caption track (its file) at a time (ms); why not, when it is not. */
  onAddCaption?: (src: string, atMs: number) => Promise<string | null>;
  /** Clip id → its `data-link`: clips sharing one are selected and edited together (see the Linked switch). */
  links?: ReadonlyMap<string, string>;
  /**
   * Filled with the timeline's commands, for keys bound outside it (Q / W, N…): each acts as its menu entry or switch
   * does, on the selection or the clips under the playhead.
   */
  commandsRef?: React.MutableRefObject<TimelineCommands | null>;
  /**
   * Split clips in two at a time, in one edit (the clips linked to them are already among them). Null = done.
   * Without it there is no split tool.
   */
  onSplit?: (blocks: readonly TimelineBlock[], atMs: number) => Promise<string | null>;
  /** Take the videos' sounds apart from their pictures, each onto a sound track with room for it (an editor's unlink). */
  onDetachAudio?: (blocks: readonly TimelineBlock[]) => Promise<string | null>;
  /** Put in the videos' other sounds (their files' after the first, `streamsMissing`), linked to them (lib/clip-streams). */
  onAddStreams?: (blocks: readonly TimelineBlock[]) => Promise<string | null>;
  /** The picked clips made one compound clip; a compound clip taken apart (plugins/film/server/compound.mjs). */
  onCompound?: (blocks: readonly TimelineBlock[]) => void;
  onUncompound?: (block: TimelineBlock) => void;
  /**
   * A film in the film that is no compound clip (another timeline of the project, held as a clip): the word its mark
   * says ("Timeline"); drawn, opened and heard as a compound clip is. Null for any other clip.
   */
  nestedWord?: (block: TimelineBlock) => string | null;
  /** A compound clip double-clicked: its film opened to edit. */
  onEnterCompound?: (block: TimelineBlock) => void;
  /** Editing a compound clip's film: the way back to the film it is in, said on the toolbar. */
  crumb?: { outer: string; name: string; onBack: () => void } | null;
  /** What comes first on the toolbar, at its left (the project's timelines' `+`, TimelineTabs). */
  toolbarLead?: React.ReactNode;
  /** The film's cover, at the head of the main track: its picture (null: none yet), what a click and the menu do (components/cover). */
  cover?: FilmCoverTile;
  /**
   * Thumbnails: key (`mtime:clipId@intoMs#v`, see thumb-frame) → image address. Shot outside; keyed by the
   * clip's own millisecond, not film time, so moving a clip does not change its pictures.
   */
  thumbs?: ReadonlyMap<string, string>;
  /** A poster per clip src, covering a picture clip until its thumbnails exist. */
  posters?: Readonly<Record<string, string>>;
  /** Clips whose media shows no picture, by source path, and why — marked on their own block. `waiting`: gone while an
      agent changes the film, so on its way rather than missing. `failed`: a page that could not be drawn (its
      `film.ready` failed), the reason in `failedPages`. */
  mediaTrouble?: ReadonlyMap<string, 'decode' | 'unreachable' | 'missing' | 'waiting' | 'failed'>;
  /** Why each page that could not be drawn failed, by source path (lib/page-failures), said on its clips. */
  failedPages?: ReadonlyMap<string, string>;
  /** Files in the project a missing clip's media may have moved to (same file name), best first. */
  relinkCandidates?: (src: string) => readonly string[];
  /** Point a clip whose media is missing at another file: one of the candidates, or null to pick a file to import. */
  onRelink?: (block: TimelineBlock, path: string | null) => void;
  /** What is in view and at what density: thumbnail shooting only shoots what can be seen (the zoom is ours). */
  onViewChange?: (view: { fromMs: number; toMs: number; pxPerMs: number }) => void;
  /** A clip's waveform address, from its src (and which of the file's sounds, film.html's #track=). Without it no waveforms are drawn. */
  waveUrl?: (src: string, stream?: number) => string;
  /** Copy clips (the clipboard lives outside, so it survives across tracks and projects). */
  onCopy?: (blocks: readonly TimelineBlock[]) => void;
  /** Export this clip alone (MG only), by film.html clip id. */
  onExportBlock?: (clipId: string) => void;
  onExportMedia?: (ids: string[]) => void;
  /** Menus specify the destination. For ⌘V the clipboard decides whether to use the hovered or selected row. */
  onPaste?: (target: PasteTarget, atMs: number) => Promise<string | null>;
  /**
   * A file from the media pane dropped at this time and place. `target` is the timeline's landing answer (see
   * assetDropSpot) — the preview drew exactly it — with its edit mode onto a track (room made by planRoom). Null = done.
   */
  onDropAsset?: (file: ResourceDragItem, target: AssetDropTarget, atMs: number) => Promise<string | null>;
  /** Several dragged together (from the media pane, of the Library): placed one after another from the landing, like files from the computer. */
  onDropAssets?: (files: ResourceDragItem[], target: AssetDropTarget, atMs: number, held: ResourceDragItem) => Promise<string | null>;
  /**
   * What goes on a clip or a cut rather than on a track (a drag's `apply`, lib/library): a look dropped on a clip (its
   * block id), a fade on the cut nearest where it was let go. Null = done.
   */
  onApplyDrop?: (file: ResourceDragItem, at: { blockId: string } | { cut: CutRef }) => Promise<string | null>;
  /**
   * Files from the computer dropped at this time and place: imported into the media pane, then placed where they were
   * dropped (`hit` is the row under the pointer, as assetDropSpot reads it). Null = done.
   */
  onDropFiles?: (files: File[], hit: AssetLaneHit | null, atMs: number, edit?: EditMode, target?: AssetDropTarget | { replace: TimelineBlock }) => Promise<string | null>;
  /** Whether anything is copied — only decides whether Paste is disabled. */
  hasClipboard?: boolean;
  /** Without it there are no undo / redo buttons (read-only). */
  history?: TimelineHistory;
  /** Selection, when owned outside (the Inspector). Kept internally without it. */
  selected?: readonly string[];
  onSelectedChange?: (ids: readonly string[]) => void;
  onTargetChange?: (track: number | null) => void;
  /** Solo (Studio's playback only): the tracks soloed (film.html indexes), and a click on a head's S (⌥: alone). */
  solo?: { tracks: ReadonlySet<number>; onToggle: (docIndex: number, only: boolean) => void };
  /** The markers' row under the ruler, while there are any. */
  markerLane?: { shown: boolean; render: (lane: MarkerLaneView) => React.ReactNode };
  /** The toolbar's Add marker (left of split); M does the same. */
  onAddMarker?: () => void;
  /** 字幕 in the toolbar (the captions are made from the edit, not the chat's Assets): the panel opened under it, or
      put away; `captionsOpen` while it is shown */
  onCaptions?: (anchor: HTMLElement) => void;
  captionsOpen?: boolean;
  /** The ruler's own right-click menu, at a moment (film ms): adding a marker there. */
  rulerMenu?: (atMs: number) => ContextMenuEntry[];
  /** Drawn on each row, over its clips (the clips' markers). */
  trackOverlay?: (track: TimelineTrack, pxPerMs: number, seekMarker: (ms: number) => void) => React.ReactNode;
  /** More times a drag snaps to (the markers), ms. */
  snapPointsMs?: readonly number[];
  /** A track's head edge dragged (a height, `done` at the end) or double-clicked (null: its own height). */
  onResizeTrack?: (track: TimelineTrack, height: number | null, done: boolean) => void;
  /** A file from the media pane dropped at the center of a clip takes its place (lib/clip-replace). */
  onReplaceDrop?: (block: TimelineBlock, file: ResourceDragItem, atMs: number) => Promise<string | null>;
  /**
   * Each clip's fades, ms (clip id → [in, out]; lib/clip-fade): a handle at each end of the clip under the pointer, at
   * the bottom of its picture (a sound's: the top of its waveform), that is dragged inward to set them (written through
   * onEditOps). Nothing else is drawn for them: where the handle sits says how long they are.
   */
  fades?: ReadonlyMap<string, FadeMs>;
  /**
   * Each clip's volume over its time (clip id → its points, film.html's: [second of its file, level]; lib/clip-volume):
   * drawn on its volume line, and moved, added and taken away there (written through onEditBlocks).
   */
  volumeKeys?: ReadonlyMap<string, VolumeKeys>;
  /**
   * A clip's keyframes on its bar (Cut's own: position, size, rotation, opacity; each mark a moment with any of them),
   * at `block.keysMs`. On the one clip in hand a mark pressed takes the playhead there and is picked (⌫ takes it away);
   * dragged, every keyframe at that moment moves with it; its menu sets how the clip moves through it.
   */
  motionKeys?: MotionKeysHost;
  /**
   * Rows under the picked clip's track that others draw (the cut's plug-in point for them, extend/lanes): their heads
   * under the track's head, their bodies along the clip; the track is that much taller.
   */
  clipLanes?: ClipLanes | null;
  /**
   * Motion's layers (components/MotionLayers): each row a layer, its head Motion's own (wider, a layer's switches), and,
   * twirled open, its properties in the row's `extra` under it: their names and values under its head, their keyframes
   * under its clip. The toolbar, ruler, clips, drags and trims are the edit's own.
   */
  layers?: {
    headWidth: number;
    head: (track: TimelineTrack) => React.ReactNode;
    extraHead: (track: TimelineTrack) => React.ReactNode;
    extraBody: (track: TimelineTrack, pxPerMs: number) => React.ReactNode;
    /** Motion's tools on the toolbar, in the place of the edit's cutting ones (modes, split, magnet, linkage). */
    tools?: readonly { id: string; label: string; hint?: string; icon: React.ReactNode; active?: boolean; disabled?: boolean; onClick: () => void }[];
    /** A layer's clip double-clicked: what it is made of opened (a page's elements, as layers); false: none to open. */
    open?: (block: TimelineBlock) => boolean;
  } | null;
  /**
   * How the film's timeline is shown, first on its toolbar: cutting it (its tracks of clips) or animating it (the same
   * tracks, twirled open to layers, their properties and keyframes). None: one way only.
   */
  /** The transitions the fades make (lib/transitions findTransitions): a mark over each, picked, resized, deleted. */
  transitions?: readonly FilmTransition[];
  /** A transition put on a cut (the cut's menu, a clip's menu), resized or deleted. Null = done. */
  onTransition?: (ask: TransitionAsk) => Promise<string | null>;
  /** The transition picked (its key), shared with the inspector. */
  pickedTransition?: string | null;
  onPickTransition?: (key: string | null) => void;
  /** The shot markers use the ledger entries and each clip’s current grade chain. */
  colorFilterTrack?: ColorFilterTrackView | null;
}

/** How a clip moves from a moment of its keyframes to the next (lib/motion-keys KeyCurve). */
export type MotionKeyEase = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';
/** What the marks of a clip's keyframes on its bar do (TimelineProps.motionKeys), by ms into the clip. */
export interface MotionKeysHost {
  move: (block: TimelineBlock, fromMs: number, toMs: number) => void;
  remove: (block: TimelineBlock, ms: number) => void;
  ease: (block: TimelineBlock, ms: number, ease: MotionKeyEase) => void;
  /** How it moves from that moment to the next now (null: mixed, or held). */
  easeAt: (block: TimelineBlock, ms: number) => MotionKeyEase | null;
  /** Every keyframe at that moment copied (⌘C), to be pasted at the playhead (⌘V). */
  copy: (block: TimelineBlock, ms: number) => void;
  /** Keyframes copied pasted on a clip, the earliest at `ms` into it; whether there were any. */
  paste: (block: TimelineBlock, ms: number) => boolean;
}

/** What keys bound outside the timeline can ask it to do (see TimelineProps.commandsRef). */
export interface TimelineCommands {
  /** Q: take off the head of the selected clip (or the one under the playhead) up to the playhead, and close up. */
  rippleTrimStart: () => void;
  /** W: take off its tail from the playhead, and close up. */
  rippleTrimEnd: () => void;
  /** Close the gap picked on a track. */
  closeGap: () => void;
  /** Link the selected clips, or unlink them. */
  link: () => void;
  unlink: () => void;
  /** [ / ]: every clip before / after the playhead selected (lib/timeline-nav sideTargets). */
  selectSide: (dir: -1 | 1) => void;
  /** The switches (see lib/timeline-prefs): the main-track magnet, snapping and linkage. */
  toggleMagnet: () => void;
  toggleSnap: () => void;
  toggleLinkage: () => void;
  toggleSkimming: () => void;
  /** Consume the mouse preview position when starting playback. */
  takeSkim: () => number | null;
  /**
   * ⌘B: split at the mouse preview when visible, else at the playhead; with nothing selected, the clip under it on the main track, else on
   * the targeted track (the one last pressed), else on the topmost track seen. The clips linked to them go too.
   */
  split: () => void;
  /** ⇧⌘B: split every clip under the preview or playhead, on every unlocked track. */
  splitAll: () => void;
  /** ⌘X: copy the selected clips, then delete them (as ⌫ does: with the magnet the main track closes up). */
  cut: () => void;
  /** ⌥← / ⌥→: move the selected clips `frames` frames, stopping against a clip in the way. */
  nudge: (frames: number) => void;
  overwriteTrack: (dir: -1 | 1) => void;
  /** ⇧Z: the whole film in view. */
  zoomFit: () => void;
  /** + / − / ⌘0 pressed in the picture (the film's frame passes its keys on): the timeline zoomed, as from the window. */
  zoom: (action: 'zoom-in' | 'zoom-out' | 'zoom-reset') => void;
  /** The targeted track (film.html index): the one last pressed; null when none is. */
  target: () => number | null;
  /** A clip's name typed in on its bar (a clip's menu's Rename): its own name, or its file's again when emptied. */
  rename: (blockId: string) => void;
  /**
   * R: speed by dragging edges on or off, as in the clip's right-click menu: on the selected clips; with nothing
   * selected, on the clip under the playhead (selected with its linked clips), as ⌘B and Q / W find it.
   */
  speedHandles: () => void;
}

/** The selection frame: thin top and bottom, wide sides inside the clip. The hit area is wider still. */
const SELECT_Y = 1;
const SELECT_X = 3;
const SELECT_HIT = 8;
/** A fade handle's dot: this wide, its centre this far in from the clip's end, so it sits inside the selection frame. */
const FADE_DOT = 8;
const FADE_DOT_INSET = FADE_DOT / 2;
/** What the app's chat points at (a pill hovered there): an accent ring and its glow, around a clip or a track's head. */
const CHAT_RING = '0 0 0 2px var(--accent), 0 0 10px 1px color-mix(in srgb, var(--accent) 60%, transparent)';
/* the sides (trim handles) are solid, top and bottom lighter; theme color (--tl-select) so it shows on light lanes */
const SELECT_EDGE_X = 'var(--tl-select)';
const SELECT_EDGE_Y = 'color-mix(in srgb, var(--tl-select) 70%, transparent)';

/* Speed on: the same frame in the accent, its edges changing the speed instead of trimming */
const SPEED_EDGE_X = 'var(--accent)';
const SPEED_EDGE_Y = 'color-mix(in srgb, var(--accent) 70%, transparent)';
/** A selection as the speed handles remember it: its clips in any order (the editor keeps them in the film's). */
const selectionKey = (ids: readonly string[]): string => [...ids].sort().join('|');

function SelectFrame({ width, speed = false }: { width: number; speed?: boolean }) {
  const side = Math.min(SELECT_X, Math.floor(width / 2));
  return (
    <span
      aria-hidden
      data-block-frame={speed ? 'speed' : ''}
      className="pointer-events-none absolute inset-0 rounded-[3px]"
      style={{
        boxSizing: 'border-box',
        borderStyle: 'solid',
        borderColor: speed ? `${SPEED_EDGE_Y} ${SPEED_EDGE_X}` : `${SELECT_EDGE_Y} ${SELECT_EDGE_X}`,
        borderWidth: `${SELECT_Y}px ${side}px`,
      }}
    />
  );
}

/** A clip's numbers in the message being written in the app's chat ([1], [2], … as the agent reads them). */
function ChatNumbers({ numbers }: { numbers: readonly number[] }) {
  return (
    <span aria-hidden data-chat-numbers={numbers.join(',')} className="pointer-events-none absolute -top-[5px] left-[3px] z-[3] flex gap-[2px]">
      {numbers.map((n) => (
        <span key={n} className="flex h-[14px] min-w-[14px] items-center justify-center rounded-full px-[3px] text-[9.5px] font-semibold leading-none tabular-nums text-[var(--on-accent)] shadow-[0_1px_3px_rgba(0,0,0,.35)]"
          style={{ background: 'var(--accent)' }}>{n}</span>
      ))}
    </span>
  );
}

function TrimHandle({
  edge,
  picked,
  hit = SELECT_HIT,
  speed = false,
  title,
  onDown,
}: {
  edge: 'start' | 'end';
  /** Picked: the grab reaches outside the clip too, including at a shared cut. */
  picked: boolean;
  /** Grab width; narrower on narrow clips so the handles do not cover the whole clip. */
  hit?: number;
  /** It changes the clip's speed instead (Speed on): only the frame's color says so. */
  speed?: boolean;
  title?: string;
  onDown: (e: React.PointerEvent) => void;
}) {
  /* nothing drawn: the clip's own edge, lit by the selection frame, is what is pulled; the cursor says it can be */
  return (
    <span
      role="presentation"
      data-trim={edge}
      data-speed-handle={speed ? edge : undefined}
      title={title}
      className="absolute inset-y-0 z-[2] cursor-ew-resize"
      /* The selected clip owns the grab around its edge, even where its neighbor touches it. This lets a person
         reach for the selection frame without accidentally trimming the neighbor. */
      style={{
        width: picked ? hit * 2 : hit,
        ...(edge === 'start'
          ? { left: picked ? -hit : 0 }
          : { right: picked ? -hit : 0 }),
      }}
      onPointerDown={onDown}
    />
  );
}

/**
 * The range bar under the tracks — the only horizontal scrollbar (the track area's own is hidden). Its thumb goes
 * against the zoom: at 100% or less it fills the bar and cannot move; above that it can be dragged.
 */
function TimelineRangeBar({
  zoom,
  totalMs,
  fromMs,
  viewMs,
  height,
  onPan,
}: {
  zoom: number;
  totalMs: number;
  fromMs: number;
  viewMs: number;
  height: number;
  onPan: (fromMs: number) => void;
}) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [barW, setBarW] = React.useState(0);
  const drag = React.useRef<{ grab: number; viewMs: number } | null>(null);

  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setBarW(el.clientWidth));
    ro.observe(el);
    setBarW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const thumb = filmZoomThumb({ zoom, width: barW, fromMs, totalMs, viewMs });

  const panAt = (clientX: number, grab: number, span: number) => {
    const el = ref.current;
    if (!el || barW <= 0) return;
    const thumbW = filmZoomThumb({ zoom, width: barW, fromMs: 0, totalMs, viewMs: span }).width;
    const travel = barW - thumbW;
    if (travel <= 0 || !(totalMs > 0) || span >= totalMs) {
      onPan(0);
      return;
    }
    const left = Math.min(travel, Math.max(0, clientX - el.getBoundingClientRect().left - grab));
    onPan((left / travel) * (totalMs - span));
  };

  return (
    <div
      ref={ref}
      role="scrollbar"
      aria-orientation="horizontal"
      aria-valuemin={0}
      aria-valuemax={Math.round(totalMs)}
      aria-valuenow={Math.round(fromMs)}
      onPointerDown={(e) => {
        if (e.button !== 0 || !thumb.canDrag) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        const local = e.clientX - e.currentTarget.getBoundingClientRect().left;
        const onThumb = local >= thumb.left && local <= thumb.left + thumb.width;
        const grab = onThumb ? local - thumb.left : thumb.width / 2;
        drag.current = { grab, viewMs };
        panAt(e.clientX, grab, viewMs);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        panAt(e.clientX, d.grab, d.viewMs);
      }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      className="tl-range relative min-w-0 shrink-0 touch-none"
      style={{ height, cursor: thumb.canDrag ? 'pointer' : 'default' }}
    >
      <div
        className="tl-range-thumb absolute inset-y-0"
        style={{ left: thumb.left, width: thumb.width }}
      />
    </div>
  );
}

/**
 * Memoized: the editor holds a lot of state, and none of it should redraw hundreds of clips. While playing,
 * `timeMs` changes every tick and gets through; the rows inside are memoized too so only the playhead moves.
 */
export const Timeline = React.memo(function Timeline({
  tracks: tracksIn,
  keepMainOnResize = false,
  blockMenuExtra,
  trackMenuExtra,
  emptyMenuItem,
  filmMenuItem,
  onOrganizeTracks,
  transcribed,
  captionPick,
  onReferBlocks,
  range,
  flashRange,
  chat,
  onHoverBlock,
  onRangeChange,
  onMarkRange,
  onRangeFromClips,
  onExportRange,
  rangeRef,
  onReferRuler,
  onDuplicate,
  onPlayRange,
  totalMs,
  timeMs,
  parkedMs,
  clock,
  playing,
  onScrubPreview,
  onScrubbingChange,
  onScrubCommit,
  onSkimPreview,
  onSeek,
  onStep,
  onRemove,
  onRemoveMany,
  onEditBlocks,
  onEditOps,
  onAddCaption,
  links,
  commandsRef,
  onSplit,
  onDetachAudio,
  onAddStreams,
  onCompound,
  onUncompound,
  onEnterCompound,
  nestedWord,
  crumb,
  toolbarLead,
  cover,
  onCopy,
  onPaste,
  onExportBlock,
  onExportMedia,
  onDropAsset,
  onDropAssets,
  onApplyDrop,
  onDropFiles,
  hasClipboard,
  thumbs,
  posters,
  mediaTrouble,
  failedPages,
  relinkCandidates,
  onRelink,
  onViewChange,
  waveUrl,
  history,
  selected: selectedProp,
  onSelectedChange,
  onTargetChange,
  solo,
  markerLane,
  onAddMarker,
  onCaptions,
  captionsOpen,
  rulerMenu,
  trackOverlay,
  snapPointsMs,
  onResizeTrack,
  onReplaceDrop,
  fades,
  volumeKeys,
  motionKeys,
  clipLanes,
  layers = null,
  colorFilterTrack = null,
  transitions,
  onTransition,
  pickedTransition = null,
  onPickTransition,
}: TimelineProps) {
  /* rows under the picked clip's track that others draw (clipLanes), the track that much taller */
  const tracks = React.useMemo(() => {
    if (!clipLanes || clipLanes.height <= 0) return tracksIn;
    let done = false;
    return tracksIn.map((tr) => {
      if (done || !tr.blocks.some((b) => b.clipId === clipLanes.clipId)) return tr;
      done = true;
      return { ...tr, extra: clipLanes.height };
    });
  }, [tracksIn, clipLanes]);
  /* the project's frame rate: the ruler's labels, the frame grid and the arrow keys' steps */
  const fps = useTimecodeFps();
  /* "now" for event handlers is read from a ref: as a dependency it would rebuild callbacks twenty times a second
     while playing and defeat the memoized children */
  const timeMsRef = React.useRef(timeMs);
  const seekRef = React.useRef<HTMLDivElement | null>(null);
  const scrubCleanup = React.useRef<(() => void) | null>(null);
  /* with a clock, "now" comes from the clock: while playing, timeMs stays at the time playback started */
  if (!scrubCleanup.current) timeMsRef.current = clock ? clock.get() : timeMs;
  React.useEffect(() => {
    if (!clock) return undefined;
    const sync = () => { timeMsRef.current = clock.get(); };
    sync();
    return clock.subscribe(sync);
  }, [clock]);
  const t = useT();
  /* a thing of the library is called by its name there, in the app's language (every emoji's page is emoji.html) */
  const language = useLanguage();
  const libraryIndex = useLibraryIndex();
  const libraryTitle = React.useCallback((block: { src?: string | undefined }) => {
    const item = libraryIndex ? libraryItemOfClip(block.src) : null;
    return item ? nameOf(item.name, language) : null;
  }, [libraryIndex, language]);
  const keyHint = useKeyHint();
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const toolbarRef = React.useRef<HTMLDivElement | null>(null);
  /* the head column and the ruler do not scroll themselves; the track area drives them (ruler horizontally, heads
     vertically), so clips and ticks never drift apart by a few pixels */
  const headShiftRef = React.useRef<HTMLDivElement | null>(null);
  const rulerRef = React.useRef<HTMLDivElement | null>(null);
  const markerViewportRef = React.useRef<HTMLDivElement | null>(null);
  const skinsShiftRef = React.useRef<HTMLDivElement | null>(null);
  const padTopRef = React.useRef(0);
  const dragExtentRef = React.useRef(0);
  /** The view: horizontal scroll and size. Ticks drawn and rows centered by it. */
  const [view, setView] = React.useState({ left: 0, width: 0, height: 0 });
  /*
   * The vertical scroll is not in the view: a render per step of a scroll cost more than the scroll. The heads and the
   * rows' backgrounds follow it on the compositor (onScroll); the rows whose clips are drawn follow it in steps
   * (lib/timeline-view rowBand).
   */
  const scrollTopRef = React.useRef(0);
  const [band, setBand] = React.useState(0);
  const bandRef = React.useRef(band);
  /** The rows drawn follow a scroll to `top` in a view `height` tall (a render only when the step changes). */
  const followRows = (top: number, height: number) => {
    const next = rowBand(top, height);
    if (next !== bandRef.current) { bandRef.current = next; setBand(next); }
  };

  const [zoom, setZoom] = React.useState(ZOOM_DEFAULT);
  /* the switches (the main-track magnet, snapping and linkage); kept on this machine */
  const prefs = useTimelinePrefs();
  const snap = prefs.snap;
  const prefsRef = React.useRef(prefs);
  prefsRef.current = prefs;
  /** What turning the magnet on does to the film: the main track closes up (set once runPlan exists, below). */
  const onMagnetOn = React.useRef<() => void>(() => {});
  const togglePref = React.useCallback((pref: keyof typeof prefs) => {
    const on = !prefsRef.current[pref];
    writeTimelinePref(pref, on);
    if (pref === 'magnet' && on) onMagnetOn.current();
  }, []);
  const [assetHint, setAssetHint] = React.useState<AssetHint | null>(null);
  const [replaceRequest, setReplaceRequest] = React.useState<ReplaceRequest | null>(null);
  /* over the lanes the dragged thing is the clip it will be, drawn where it lands: its picture is not shown meanwhile */
  React.useEffect(() => { hideDragPicture(Boolean(assetHint)); }, [assetHint]);
  /* a fade dragged over the timeline: the cut it would go on, shown by the snap guide */
  const [applyCutMs, setApplyCutMs] = React.useState<number | null>(null);
  const [dropBusy, setDropBusy] = React.useState(false);
  /* what went wrong (a drop, an edit), or what an edit could not do: said in the toolbar until dismissed */
  const [dropError, setDropError] = React.useState<string | null>(null);
  /* what an edit that was made could not do all of (a ripple that left a gap): said beside it, as a warning */
  const [notice, setNotice] = React.useState<string | null>(null);
  /* the clip whose name is typed in on its bar (TimelineCommands rename) */
  const [renaming, setRenaming] = React.useState<string | null>(null);
  /* the color filter card / dot list / right-click menu open (one at a time) */
  const [cfOverlay, setCfOverlay] = React.useState<ColorFilterOverlay | null>(null);
  const cfCloseOverlay = React.useCallback(() => setCfOverlay(null), []);

  const cfOpenList = React.useCallback((el: Element, clipId: string) => {
    setCfOverlay(overlayAtElement(el, 'list', '', clipId));
  }, []);
  const cfOpenMenu = React.useCallback((e: React.MouseEvent, filterId: string, clipId: string) => {
    setCfOverlay(overlayMenuAt(e, filterId, clipId));
  }, []);
  const { cfMarkers, cfPillKeys } = React.useMemo(() => {
    const blocks = tracks.flatMap(track => track.blocks);
    const markers = shotMarkers(blocks, colorFilterTrack?.clipChains ?? new Map(), colorFilterTrack?.entries ?? {});
    const keys = new Set<string>();
    for (const block of blocks) {
      for (const filter of markers.get(block.id) ?? []) keys.add(`${filter.filterId}@${block.clipId}`);
    }
    return { cfMarkers: markers, cfPillKeys: keys };
  }, [tracks, colorFilterTrack]);
  /* the tracks as an edit sees them (lib/timeline-edit): every gesture plans on it */
  const model = React.useMemo(() => editModelOf(tracks, links), [tracks, links]);
  const modelRef = React.useRef(model);
  modelRef.current = model;
  /** The main track's film.html index: the magnet and linkage act there. */
  const mainDoc = React.useMemo(() => mainTrackOf(model), [model]);
  const lockedIds = React.useMemo(() => new Set(tracks.filter((track) => track.locked).flatMap((track) => track.blocks.map((b) => b.id))), [tracks]);
  /** Block ids → the same clips with every clip linked to them, unless `alone` (⌥). */
  const withLinked = React.useCallback((ids: readonly string[], alone = false): string[] => {
    const allowed = ids.filter((id) => !lockedIds.has(id));
    if (alone) return allowed;
    const blocks = tracks.filter((tr) => !tr.locked).flatMap((tr) => tr.blocks);
    const picked = new Set(allowed);
    const clipIds = blocks.filter((b) => picked.has(b.id) && b.clipId).map((b) => b.clipId!);
    if (!clipIds.length) return allowed;
    const linked = new Set(linkedIds(modelRef.current, clipIds));
    return [...new Set([...allowed, ...blocks.filter((b) => b.clipId && linked.has(b.clipId)).map((b) => b.id)])];
  }, [lockedIds, tracks]);
  const [internalSelected, setInternalSelected] = React.useState<readonly string[]>([]);
  const rawSelected = selectedProp ?? internalSelected;
  const unlockedSelection = React.useCallback((ids: readonly string[]) => (
    ids.some((id) => lockedIds.has(id)) ? ids.filter((id) => !lockedIds.has(id)) : ids
  ), [lockedIds]);
  const selected = React.useMemo(() => unlockedSelection(rawSelected), [rawSelected, unlockedSelection]);
  const selectedIds = React.useMemo(() => new Set(selected), [selected]);
  const controlledSelection = selectedProp !== undefined;
  const setSelected = React.useCallback((ids: readonly string[]) => {
    const allowed = unlockedSelection(ids);
    if (!controlledSelection) setInternalSelected(allowed);
    onSelectedChange?.(allowed);
  }, [controlledSelection, onSelectedChange, unlockedSelection]);
  React.useLayoutEffect(() => {
    if (selected !== rawSelected) setSelected(selected);
  }, [rawSelected, selected, setSelected]);
  /** Select a clip, with the clips linked to it (⌥: it alone). */
  const selectOne = React.useCallback((id: string | null, alone = false) => {
    setSelected(id ? withLinked([id], alone) : []);
  }, [setSelected, withLinked]);
  /**
   * Clicking a clip that is part of a multi-selection: on release without movement, the selection becomes that clip
   * (and its linked clips; ⌥ it alone). Not on press — then it is not yet known whether this is "select it" or "drag
   * the group", and collapsing would leave the group undraggable. Same threshold as dragging.
   */
  const collapseIfClick = React.useCallback((e: React.PointerEvent, id: string, alone = false) => {
    const fromX = e.clientX;
    const fromY = e.clientY;
    let moved = false;
    const move = (ev: PointerEvent): void => {
      if (Math.abs(ev.clientX - fromX) >= DRAG_THRESHOLD_PX
        || Math.abs(ev.clientY - fromY) >= DRAG_THRESHOLD_PX) moved = true;
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (!moved) selectOne(id, alone);
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
  }, [selectOne]);
  React.useEffect(() => () => scrubCleanup.current?.(), []);
  /** While dragging, only entering or leaving the paste area changes the playhead's contents. */
  const [scrubMs, setScrubMs] = React.useState<number | null>(null);
  const scrubbing = scrubMs != null;
  const tailLabel = React.useRef<HTMLSpanElement>(null);
  /* a scrub moves the playhead itself each frame (see PlayheadTrack `moveRef`) */
  const playheadMove = React.useRef<((x: number) => void) | null>(null);
  /* select or split: a mode, because a rough cut is a dozen cuts in a row */
  const [selectedMode, setMode] = React.useState<TimelineMode>('select');
  const mode = onSplit ? selectedMode : 'select';

  /* measured before the first paint: until the view has a size every clip is drawn (lib/timeline-view rowsNear) */
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      setView((cur) => (cur.width === el.clientWidth && cur.height === el.clientHeight
        ? cur
        : { ...cur, width: el.clientWidth, height: el.clientHeight }));
      followRows(el.scrollTop, el.clientHeight);
    });
    ro.observe(el);
    scrollTopRef.current = el.scrollTop;
    setView({ left: el.scrollLeft, width: el.clientWidth, height: el.clientHeight });
    followRows(el.scrollTop, el.clientHeight);
    return () => ro.disconnect();
  }, []);

  /* with length 0 there may still be empty tracks (`clips: []`): they are drawn so assets can be dropped on them;
     playback and scrubbing still need a length */
  const hasLanes = tracks.length > 0;
  const emptyEdit = !hasLanes && !layers;
  const playable = totalMs > 0 && hasLanes;
  const trackBackground = 'var(--tl-gap)';
  const markerRowH = markerLane?.shown ? MARKER_ROW_H : 0;
  const trackInset = hasLanes && (!layers || markerRowH) ? MARKER_ROW_PADDING : 0;
  /* The cover is a fixed-width prefix inside the scrolling canvas. Time coordinates exclude that prefix. */
  const coverInset = cover && !layers ? COVER_COL_W : 0;
  const coverLane = coverInset ? tracks.findIndex((tr) => tr.main && tr.index === 1) : -1;
  const coverTrack = tracks[coverLane];
  const laneW = Math.max(0, view.width - coverInset);
  const canvasXAt = React.useCallback((clientX: number) => {
    const el = scrollRef.current;
    return el ? clientX - el.getBoundingClientRect().left + el.scrollLeft - coverInset : 0;
  }, [coverInset]);
  /*
   * When the film's length changes (dragged past the end, undo, a new evaluation) the time in view stays; only the
   * zoom factor is adjusted. Otherwise 100% = the whole film, and a longer film would squeeze every clip mid-drag.
   * The first clip arriving on an empty timeline keeps its scale too, so it stays where it was let go, when it fits
   * the empty view; a longer one is shown at the zoom as it was (as a share of the film). Worked out during render
   * and written back (the slider follows); not before the width is known.
   */
  const clipEndMs = tracks.reduce((ms, tr) => {
    for (const b of tr.blocks) if (b.endMs > ms) ms = b.endMs;
    return ms;
  }, 0);
  /* what the timeline lays out: every clip, those of a hidden track too (the film's own length leaves them out, and
     hiding a track would rescale the timeline) */
  const spanMs = Math.max(totalMs, clipEndMs);
  const prevTotalMs = React.useRef(spanMs);
  let viewZoom = zoom;
  if (prevTotalMs.current !== spanMs) {
    if (laneW > 0) {
      const prev = prevTotalMs.current;
      prevTotalMs.current = spanMs;
      if (spanMs > 0 && (prev >= VIEW_SPAN_MIN_MS || (prev <= 0 && spanMs <= VIEW_SPAN_EMPTY_MS))) {
        const keep = zoomedPxPerMs(prev, laneW, zoom);
        viewZoom = zoomForPxPerMs(spanMs, laneW, keep);
        if (Math.abs(viewZoom - zoom) > 1e-9) setZoom(viewZoom);
      }
    }
  }
  const pxPerMs = zoomedPxPerMs(spanMs, laneW, viewZoom);
  const canvasMs = canvasTimeMs(spanMs, laneW, pxPerMs);

  /* tell what is in view (thumbnails only shoot what can be seen), at most every 150 ms so scrolling does not keep
     cancelling the shooting */
  React.useEffect(() => {
    if (!onViewChange || !(pxPerMs > 0)) return;
    const timer = setTimeout(() => {
      onViewChange({
        fromMs: Math.max(0, view.left - coverInset) / pxPerMs,
        toMs: (view.left + laneW) / pxPerMs,
        pxPerMs,
      });
    }, 150);
    return () => clearTimeout(timer);
  }, [onViewChange, view.left, laneW, coverInset, pxPerMs]);
  /*
   * Rows are centered vertically: a few rows pinned to the top of a tall pane leave a meaningless empty half. Heights
   * are computed from constants, not measured (measuring costs a render, right when the rows appear).
   */
  const tracksH = hasLanes
    ? tracks.reduce((h, tr) => h + rowH(tr) + GAP, 0)
    : 0;
  /* Motion layers stack from the top; edit rows stay clear of the marker row. */
  /* The first row already has a gap above it. Count that gap in the space before the first track. */
  const edgeSpace = Math.max(EDIT_TRACK_PADDING, (view.height - tracksH + GAP) / 2);
  const padTop = layers ? (trackInset ? 0 : MARKER_ROW_PADDING) : edgeSpace - GAP;
  const padBottom = layers ? LAYER_BOTTOM_PADDING : edgeSpace;
  padTopRef.current = padTop;
  const viewHeightRef = React.useRef(view.height);
  viewHeightRef.current = view.height;
  /* the heads and the rows' backgrounds, moved with the vertical scroll (see onScroll) */
  const rowsShift = `translate3d(0,${padTop - scrollTopRef.current}px,0)`;
  /*
   * The rows whose clips (and heads) are drawn: those near the view. Every clip drawn is laid out, layerized and
   * hit-tested again on each zoom step and scroll; a film's dozens of sound rows mostly lie below the view.
   */
  const rowHeights = React.useMemo(() => tracks.map(rowH), [tracks]);
  const { first: nearFirst, last: nearLast } = rowsNear(rowHeights, { gap: GAP, padTop, band, viewH: view.height });

  /* in the project's frames: at 25 fps a tick every 5 frames, not every 6 as at 30 */
  const steps = React.useMemo(() => rulerSteps(pxPerMs, fps, !hasLanes), [pxPerMs, fps, hasLanes]);

  /* ── Zoom around a point ──
     Without a fixed point, zooming jumps elsewhere: the scroll stays, the time under it changes. The point: the
     pointer (wheel zoom), else the playhead if in view, else the middle of the view.
     A wheel or pinch gesture keeps the track layout in place while it goes on: what is drawn in time (the clips, the ruler, the
     subtitle and marker rows, the playhead, the range; each marked data-zoom-layer) is scaled by transforms the
     compositor applies (lib/timeline-view), and laid out at the new density once it stops or has gone ZOOM_RELAYOUT
     far. Laid out on each step, a film of hundreds of clips spent most of every frame on it. */
  /** The gesture under way, against what is laid out at `px` (null: none). */
  const previewRef = React.useRef<(ZoomPreview & { px: number }) | null>(null);
  const [thumbZoom] = React.useState(createThumbZoom);
  /** A gesture is drawn by transforms: the ruler draws on past the canvas. */
  const [zooming, setZooming] = React.useState(false);
  const zoomingRef = React.useRef(false);
  /** The scroll a zoom just laid out goes to, before paint (see the layout effect below). */
  const zoomScrollRef = React.useRef<number | null>(null);
  /** Waits for the gesture to stop (0: none). */
  const settleTimer = React.useRef(0);
  /** The density laid out (what the page has drawn), and the scroll taken in (read here instead of the page's, which
      would lay the page out again when a render has just changed it). */
  const laidPxRef = React.useRef(pxPerMs);
  const scrollLeftRef = React.useRef(0);
  /**
   * Clip labels kept at the view's left edge, so a clip wider than the view still says what it is. Only the labels of
   * clips that edge runs through are moved, each by its own transform: a scroll restyles a handful of labels, where a
   * CSS variable on the scroller had every clip's style worked out again on each step.
   */
  const pinnedRef = React.useRef(new Set<HTMLElement>());
  const pinLabels = React.useCallback((scrollLeft: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const next = new Set<HTMLElement>();
    for (const label of el.querySelectorAll<HTMLElement>('[data-pin]')) {
      const shift = Math.max(0, Math.min(scrollLeft - coverInset - Number(label.dataset.pin), Number(label.dataset.pinMax)));
      if (!(shift > 0)) continue;
      label.style.translate = `${shift}px`;
      next.add(label);
    }
    for (const label of pinnedRef.current) if (!next.has(label)) label.style.translate = '';
    pinnedRef.current = next;
  }, [coverInset]);
  /** The canvas's width at a density (set once the canvas is worked out, below): the view never goes past its end. */
  const canvasPxAtRef = React.useRef<(px: number) => number>(() => 0);
  /** Something is in hand (a clip, the playhead, a marquee…): it is placed from the layout (set below). */
  const inHandRef = React.useRef(false);
  /** What each zoom layer was last drawn with, so an unchanged one is not written again. */
  const drawnLayers = React.useRef(new WeakMap<HTMLElement, string>());

  /** Draws each zoom layer as the gesture has it, or as laid out once there is none. */
  const drawZoom = React.useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const scroll = scrollLeftRef.current;
    const p = previewRef.current ?? zoomPreviewAt(scroll);
    const skins = root.querySelector<HTMLElement>('[data-lane-skins]');
    if (skins) skins.style.left = `${Math.max(0, coverInset + p.offset)}px`;
    for (const layer of root.querySelectorAll<HTMLElement>('[data-zoom-layer]')) {
      const kind = layer.dataset.zoomLayer === 'view' ? 'view' : 'content';
      const bleed = kind === 'view' ? (Number(layer.dataset.zoomBleed) || 0) + coverInset : 0;
      const t = layer.dataset.zoomLayer === 'cover'
        ? (p.offset + scroll ? `translate3d(${p.offset + scroll}px,0,0)` : '')
        : zoomLayerTransform(p, scroll, kind, bleed);
      if ((drawnLayers.current.get(layer) ?? '') === t) continue;
      drawnLayers.current.set(layer, t);
      layer.style.transform = t;
      layer.style.transformOrigin = t ? '0 0' : '';
    }
    /* text and controls keep their width while the positions along the timeline scale */
    for (const keep of root.querySelectorAll<HTMLElement>('[data-zoom-keep]')) {
      keep.style.scale = previewRef.current && p.scale !== 1 ? `${1 / p.scale} 1` : '';
    }
    thumbZoom.set(p.scale);
  }, [coverInset, thumbZoom]);

  const endZoom = React.useCallback(() => {
    previewRef.current = null;
    window.clearTimeout(settleTimer.current);
    settleTimer.current = 0;
    drawZoom();
    if (zoomingRef.current) { zoomingRef.current = false; setZooming(false); }
  }, [drawZoom]);

  /** Lays out at a density with the view's left edge at `scroll`, before the next paint. */
  const layOut = (px: number, scroll: number) => {
    const next = zoomForPxPerMs(spanMs, laneW, px);
    zoomScrollRef.current = scroll;
    setZoom(next);
    setView((cur) => (cur.left === scroll ? cur : { ...cur, left: scroll }));
  };

  /** The furthest the view can scroll at a density. */
  const maxScrollAt = (px: number) => Math.max(0, canvasPxAtRef.current(px) - laneW);

  /** One step of a wheel or pinch gesture: `factor` around the pointer, drawn by transforms. */
  const zoomStep = (factor: number, clientX: number) => {
    const el = scrollRef.current;
    const px = laidPxRef.current;
    if (!el || !(px > 0) || !(spanMs > 0)) return;
    const at = Math.min(laneW, Math.max(0, clientX - el.getBoundingClientRect().left - coverInset));
    const now = previewRef.current ?? { ...zoomPreviewAt(scrollLeftRef.current), px };
    /* with something in hand each step is laid out, as what is in hand is placed from the layout */
    if (inHandRef.current) {
      zoomTo(zoomForPxPerMs(spanMs, laneW, now.px * now.scale * factor), { at });
      return;
    }
    const next = zoomPreviewStep(now, factor, at, {
      minScale: zoomedPxPerMs(spanMs, laneW, zoomMinOf(spanMs)) / px,
      maxScale: zoomedPxPerMs(spanMs, laneW, zoomMaxOf(spanMs)) / px,
      maxScrollAt: (scale) => maxScrollAt(px * scale),
    });
    previewRef.current = { ...next, px };
    if (!zoomingRef.current) { zoomingRef.current = true; setZooming(true); }
    drawZoom();
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => zoomFns.current.settleZoom(), ZOOM_SETTLE_MS);
    /* scaled much further, the stretched clips blur and the far side runs out of what is drawn: lay out now */
    if (next.scale > ZOOM_RELAYOUT || next.scale < 1 / ZOOM_RELAYOUT) layOut(px * next.scale, -next.offset);
  };

  /** The gesture stopped: laid out where it is. */
  const settleZoom = () => {
    settleTimer.current = 0;
    const p = previewRef.current;
    if (!p) return;
    if (zoomPreviewIsRest(p, scrollLeftRef.current)) { endZoom(); return; }
    layOut(p.px * p.scale, -p.offset);
  };

  /** Zoom to `next`, keeping view x `at` in place (by default the playhead if in view, else the middle); `scroll`:
      where the view's left edge goes instead. From what is drawn: a gesture under way counts. */
  const zoomTo = (next: number, place: { at?: number; scroll?: number } = {}) => {
    const el = scrollRef.current;
    const px0 = laidPxRef.current;
    if (!el || !(px0 > 0)) return;
    const p = previewRef.current ?? { ...zoomPreviewAt(scrollLeftRef.current), px: px0 };
    const drawnPx = p.px * p.scale;
    const drawnLeft = -p.offset;
    const px = zoomedPxPerMs(spanMs, laneW, Math.min(zoomMaxOf(spanMs), Math.max(zoomMinOf(spanMs), next)));
    const playX = timeMsRef.current * drawnPx - drawnLeft;
    const at = place.at ?? (playX >= -coverInset && playX <= laneW ? playX : (laneW - coverInset) / 2);
    const scroll = Math.min(maxScrollAt(px), Math.max(0, place.scroll ?? ((drawnLeft + at) / drawnPx) * px - at));
    window.clearTimeout(settleTimer.current);
    settleTimer.current = 0;
    /* nothing to lay out: what is laid out is it (a gesture drawn on top of it ends) */
    if (Math.abs(px - p.px) < 1e-12 && Math.abs(scroll - scrollLeftRef.current) < 0.5) { endZoom(); return; }
    /* the gesture (if any) ends where this zoom lays out: at rest once it is, see the layout effect */
    previewRef.current = { offset: -scroll, scale: px / p.px, px: p.px };
    layOut(px, scroll);
  };
  /** Zoom by a factor of what is drawn now. */
  const zoomBy = (factor: number) => {
    const p = previewRef.current;
    const drawnPx = p ? p.px * p.scale : laidPxRef.current;
    zoomTo(zoomForPxPerMs(spanMs, laneW, drawnPx * factor));
  };
  const zoomFns = React.useRef({ zoomStep, settleZoom, zoomTo, zoomBy });
  zoomFns.current = { zoomStep, settleZoom, zoomTo, zoomBy };
  /* stable for the key handlers and buttons; they act on what is current */
  const zoomToStable = React.useCallback((next: number, place?: { at?: number; scroll?: number }) => zoomFns.current.zoomTo(next, place), []);
  const zoomByStable = React.useCallback((factor: number) => zoomFns.current.zoomBy(factor), []);
  /** + / − / ⌘0: the timeline zoomed, while it is shown with a film in it; whether it was. */
  const zoomKey = (action: 'zoom-in' | 'zoom-out' | 'zoom-reset'): boolean => {
    const el = scrollRef.current;
    if (!hasLanes || !(spanMs > 0) || !el?.clientWidth || !el.clientHeight || el.closest('[inert]')
      || el.checkVisibility?.({ visibilityProperty: true }) === false) return false;
    /* A listbox can be part of the workspace. Only an open overlay takes zoom keys away from the timeline. */
    if (Array.from(document.querySelectorAll('[role="menu"], [data-popover-panel], [data-cover-design]')).some((panel) =>
      !panel.closest('[inert], [aria-hidden="true"]') && (panel.checkVisibility?.({ visibilityProperty: true }) ?? panel.getClientRects().length > 0))) return false;
    if (action === 'zoom-reset') zoomToStable(ZOOM_DEFAULT);
    else zoomByStable(action === 'zoom-out' ? 1 / ZOOM_STEP : ZOOM_STEP);
    return true;
  };
  const zoomKeyRef = React.useRef(zoomKey);
  zoomKeyRef.current = zoomKey;

  const syncRulerScroll = React.useCallback((left: number) => {
    if (rulerRef.current) rulerRef.current.scrollLeft = left;
    if (markerViewportRef.current) markerViewportRef.current.scrollLeft = left;
  }, []);

  /* after every render: a zoom laid out goes to its scroll before paint, and a gesture is redrawn against what is laid
     out now (or ends, once it has stopped and the layout shows it) */
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const want = zoomScrollRef.current;
    if (want != null) {
      zoomScrollRef.current = null;
      el.scrollLeft = want;
      const left = el.scrollLeft;
      /* taken in here: its scroll event moves nothing (see onScroll); where the browser rounded it, the view moved by
         that much, as with any scroll */
      scrollLeftRef.current = left;
      const before = previewRef.current;
      if (before && left !== want) previewRef.current = { ...before, offset: before.offset - (left - want) };
      syncRulerScroll(left);
      if (left !== view.left) setView((cur) => ({ ...cur, left }));
    }
    /* clips moved, or were drawn again: their labels pinned where the view is now */
    pinLabels(scrollLeftRef.current);
    const p = previewRef.current;
    if (p && p.px !== pxPerMs && pxPerMs > 0) previewRef.current = { ...rebaseZoomPreview(p, p.px, pxPerMs), px: pxPerMs };
    laidPxRef.current = pxPerMs;
    const now = previewRef.current;
    if (!now) return;
    if (!settleTimer.current && zoomPreviewIsRest(now, scrollLeftRef.current)) endZoom();
    else drawZoom();
  });

  /* a press lays a gesture out first: what the press does is worked out from the layout (times, rows, edges) */
  React.useEffect(() => {
    const onDown = () => {
      if (previewRef.current) flushSync(() => zoomFns.current.settleZoom());
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);

  /* ruler and heads follow at once, and the view is written back at once (a frame late shows a gap at the top); React
     hears of a scroll only when what it draws changes: the rows drawn (vertical) or the view's left edge */
  const onScroll = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const left = el.scrollLeft;
    const top = el.scrollTop;
    if (top !== scrollTopRef.current) {
      scrollTopRef.current = top;
      /* a transform, not a scroll of their own (that one repainted the heads on each step); from here only where the
         scroll's own timeline does not move them (see below) */
      if (!rowsOnTimelineRef.current) {
        const shift = `translate3d(0,${padTopRef.current - top}px,0)`;
        if (skinsShiftRef.current) skinsShiftRef.current.style.transform = shift;
        if (headShiftRef.current) headShiftRef.current.style.transform = shift;
      }
      followRows(top, viewHeightRef.current);
    }
    if (left === scrollLeftRef.current) return;
    /* during a zoom gesture the view moves on with the scroll, its layers redrawn for it */
    const p = previewRef.current;
    if (p) previewRef.current = { ...p, offset: p.offset - (left - scrollLeftRef.current) };
    scrollLeftRef.current = left;
    syncRulerScroll(left);
    pinLabels(left);
    if (p) drawZoom();
    setView((cur) => (cur.left === left ? cur : { ...cur, left }));
  }, [drawZoom, pinLabels, syncRulerScroll]);

  /* Resize around the main track. At the minimum, the padding and the other tracks are outside the viewport. */
  const previousTrackView = React.useRef<{ height: number; mainTop: number; mainHeight: number; anchor: number | null } | null>(null);
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    const track = layers ? undefined : compactTrack(tracks);
    if (!el || !track || !view.height) { previousTrackView.current = null; return; }
    const height = view.height;
    const mainTop = clipBandTop(tracks, tracks.indexOf(track), padTop);
    const mainHeight = baseRowH(track);
    const previous = previousTrackView.current;
    if (previous?.height === height && previous.mainTop === mainTop && previous.mainHeight === mainHeight) return;

    const before = el.scrollTop;
    const next = { height, mainTop, mainHeight, anchor: previous?.anchor ?? null };
    previousTrackView.current = next;
    const compact = height <= mainHeight;
    const shrinking = keepMainOnResize && previous != null && height < previous.height;
    const expandingFromAnchor = previous != null && height > previous.height && previous.anchor === before;
    if (!compact && !shrinking && !expandingFromAnchor) return;
    const first = Math.max(0, mainTop + mainHeight - height);
    const top = compact ? mainTop : expandingFromAnchor ? first : Math.max(first, Math.min(mainTop, before));
    if (top === before && !compact) return;
    el.scrollTop = top;
    next.anchor = el.scrollTop;
    onScroll();
  }, [view.height, layers, tracks, padTop, keepMainOnResize, onScroll]);

  /*
   * Where the browser has scroll timelines, the heads and the rows' backgrounds follow the vertical scroll on the
   * compositor: an animation on the track area's scroll, so they keep step with the rows however busy the page is.
   * Moved from onScroll instead, each step of a scroll layerized the page again.
   */
  const rowsOnTimelineRef = React.useRef(false);
  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    const ScrollTimeline = (globalThis as { ScrollTimeline?: new (o: { source: Element; axis: 'block' }) => AnimationTimeline }).ScrollTimeline;
    if (!el || !ScrollTimeline) return undefined;
    const max = el.scrollHeight - el.clientHeight;
    if (!(max > 0)) return undefined;
    const timeline = new ScrollTimeline({ source: el, axis: 'block' });
    const frames = [{ transform: `translate3d(0,${padTop}px,0)` }, { transform: `translate3d(0,${padTop - max}px,0)` }];
    const moving = [skinsShiftRef.current, headShiftRef.current].flatMap((layer) => (layer ? [layer.animate(frames, { timeline, fill: 'both' })] : []));
    rowsOnTimelineRef.current = true;
    return () => {
      rowsOnTimelineRef.current = false;
      for (const a of moving) a.cancel();
    };
  }, [padTop, padBottom, tracksH, view.height, hasLanes]);

  const panViewTo = React.useCallback((fromMs: number) => {
    const el = scrollRef.current;
    if (!el || !(pxPerMs > 0)) return;
    el.scrollLeft = Math.max(0, fromMs * pxPerMs);
  }, [pxPerMs]);

  /* A recalled span outside the view is brought into sight at the current zoom, without seeking. */
  React.useEffect(() => {
    const el = scrollRef.current;
    if (!flashRange || !el || !(pxPerMs > 0)) return;
    const from = coverInset + flashRange.startMs * pxPerMs;
    const to = coverInset + flashRange.endMs * pxPerMs;
    if (to < el.scrollLeft || from > el.scrollLeft + el.clientWidth) {
      panViewTo((from - el.clientWidth * 0.1) / pxPerMs);
    }
  }, [flashRange, pxPerMs, coverInset, panViewTo]);

  /* The whole timeline shares one horizontal scroll position. A native non-passive listener also handles zoom and
     lets the track viewport keep its native vertical scrolling. */
  React.useEffect(() => {
    const el = scrollRef.current;
    const trackArea = el?.parentElement;
    const timelineView = trackArea?.parentElement;
    const timeline = rootRef.current;
    if (!el || !trackArea || !timelineView || !timeline) return;
    /* one step per frame: a pinch sends a hundred wheel events a second */
    let factor = 1;
    let anchorX = 0;
    let raf = 0;
    const flush = () => {
      raf = 0;
      const f = factor;
      factor = 1;
      if (f !== 1) zoomFns.current.zoomStep(f, anchorX);
    };
    /* Firefox reports lines (deltaMode 1) or pages (2) */
    const pixels = (e: WheelEvent, d: number) => (e.deltaMode === 1 ? d * 16 : e.deltaMode === 2 ? d * 400 : d);
    const onWheel = (e: WheelEvent) => {
      const target = e.target as Node;
      const overTrackArea = trackArea.contains(target);
      if (e.altKey || e.ctrlKey || e.metaKey) {
        if (!(e.altKey ? timelineView.contains(target) : overTrackArea)) return;
        const delta = pixels(e, e.deltaY || e.deltaX);
        if (!delta) return;
        e.preventDefault();
        /* Keep fine pinch deltas intact; count only a third of a coarse wheel step beyond 24 px. */
        const amount = Math.abs(delta);
        const step = amount <= 24 ? delta : Math.sign(delta) * (24 + (amount - 24) / 3);
        factor *= Math.exp(-step / 180);
        anchorX = e.clientX;
        if (!raf) raf = requestAnimationFrame(flush);
        return;
      }
      const horizontal = e.shiftKey;
      const dx = pixels(e, e.deltaX || (horizontal ? e.deltaY : 0));
      if (dx) el.scrollLeft += dx;
      if (el.contains(target)) {
        if (horizontal && dx) e.preventDefault();
        return;
      }
      /* Forward vertical scrolling from the marker strip. Other areas forward horizontal input only. */
      if (overTrackArea && !horizontal) el.scrollTop += pixels(e, e.deltaY);
      if (dx || overTrackArea) e.preventDefault();
    };
    timeline.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      timeline.removeEventListener('wheel', onWheel);
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);
  React.useEffect(() => () => window.clearTimeout(settleTimer.current), []);

  /**
   * The row under the pointer. Outside the rows it says so (-1 above, tracks.length below) instead of clamping to the
   * nearest row: a marquee in the empty space around centered rows must not select the edge row. marqueeHits takes
   * these safely, and dragging a clip above / below all rows opens a new track there.
   */
  const laneHitAtY = React.useCallback((clientY: number): { lane: number; band: DropBand } => {
    const el = scrollRef.current;
    if (!el) return { lane: -1, band: 'above' };
    const viewY = clientY - el.getBoundingClientRect().top;
    if (trackInset && viewY < 0) return { lane: -1, band: 'above' };
    let y = viewY + el.scrollTop - padTop;
    if (y < 0) return { lane: -1, band: 'above' };
    for (let i = 0; i < tracks.length; i += 1) {
      const h = rowH(tracks[i]!);
      y -= GAP;
      if (y < 0) return { lane: i, band: 'above' };
      if (y < h) {
        const edge = trackDropEdgePx(baseRowH(tracks[i]!));
        if (y < (tracks[i]?.colorStripH ?? 0) + edge) return { lane: i, band: 'above' };
        if (y >= h - edge) return { lane: i, band: 'below' };
        return { lane: i, band: 'body' };
      }
      y -= h;
    }
    return { lane: tracks.length, band: 'below' };
  }, [tracks, padTop, trackInset]);
  const laneAtY = React.useCallback((clientY: number): number => laneHitAtY(clientY).lane, [laneHitAtY]);

  /** Hit the laid-out clips underneath the drag preview, even when that preview moves or covers them. */
  const clipDropAt = React.useCallback((clientX: number, clientY: number, skip: ReadonlySet<string> | null, laneIndex: number): ClipDropTarget | null => {
    const el = scrollRef.current;
    const row = tracks[laneIndex];
    if (!el || !row || row.docIndex == null || layers) return null;
    const rect = el.getBoundingClientRect();
    if (clientX < rect.left || clientX >= rect.right || clientY < rect.top || clientY >= rect.bottom) return null;
    const x = canvasXAt(clientX);
    const y = clientY - rect.top + el.scrollTop - clipBandTop(tracks, laneIndex, padTop) - CLIP_INSET_Y;
    const height = baseRowH(row) - 2 * CLIP_INSET_Y;
    if (x < 0 || y < 0 || y >= height) return null;
    for (const block of row.blocks) {
      if (!block.clipId || !block.loc || skip?.has(block.id)) continue;
      const left = Math.round(block.startMs * pxPerMs);
      const width = Math.max(2, Math.round(block.endMs * pxPerMs) - left - 1);
      if (x >= left && x < left + width) {
        return { block, laneIndex, zone: clipDropZone(x - left, y, width, height) };
      }
    }
    return null;
  }, [canvasXAt, layers, padTop, pxPerMs, tracks]);

  /* dragging clips; every clip flat for snapping, across rows (putting a sound on a picture cut is the common case) */
  const allBlocks = React.useMemo(() => tracks.flatMap((tr) => tr.blocks), [tracks]);
  /* a marker hovered or dragged: its line through the whole timeline */
  const [markerGuide, setMarkerGuide] = React.useState<MarkerGuide | null>(null);
  const markerDragMs = markerGuide?.held ? markerGuide.ms : null;
  React.useEffect(() => { if (!markerRowH) setMarkerGuide(null); }, [markerRowH]);
  const snapMarkerDrag = React.useCallback(() => {
    const targets = snap ? snapTargetsFor(allBlocks, null, timeMsRef.current) : [];
    return (ms: number) => Math.min(totalMs, Math.round(snapToFrame(snapMs(ms, targets, pxPerMs).ms, fps)));
  }, [snap, allBlocks, pxPerMs, totalMs, fps]);
  const drag = useBlockDrag({
    allBlocks,
    lanes: tracks,
    model,
    playheadMs: timeMs,
    ...(snapPointsMs ? { snapPointsMs } : {}),
    pxPerMs,
    prefs,
    scrollEl: scrollRef,
    laneHitAtY,
    clipDropAt,
    selectedIds: selected,
    onCommit: onEditOps,
    onReplaceDrop: (source, target) => setReplaceRequest({ kind: 'clip', source, target }),
    onDropOut: onReferBlocks,
  });

  /* a dragged right edge grows the canvas at once, and within one drag it only grows (no ruler pumping) */
  /* clips an edit pushes on count too, or a pushed clip would run off the end of the canvas */
  const ghostReach = (ghosts: ReadonlyMap<string, { endMs: number } | null> | undefined) => {
    let ms = 0;
    for (const g of ghosts?.values() ?? []) if (g && g.endMs > ms) ms = g.endMs;
    return ms;
  };
  const reach = Math.max(dragReachMs(drag.preview), assetHint?.endMs ?? 0, ghostReach(drag.preview?.ghosts), ghostReach(assetHint?.ghosts));
  if (drag.preview || assetHint) dragExtentRef.current = Math.max(dragExtentRef.current, reach);
  else dragExtentRef.current = 0;
  const viewMs = pxPerMs > 0 && view.width > 0 ? view.width / pxPerMs : 0;
  const tailMs = (drag.preview || assetHint) ? Math.max(viewMs * 0.5, VIEW_SPAN_MIN_MS) : 0;
  const extentMs = liveCanvasMs({
    canvasMs,
    clipEndMs,
    dragReachMs: dragExtentRef.current,
    tailMs,
  });
  /* whole pixels: a fractional width blurs every clip edge on it */
  const trackPx = pxPerMs > 0 ? Math.max(laneW, Math.ceil(extentMs * pxPerMs)) : laneW;
  React.useLayoutEffect(() => {
    if (markerViewportRef.current) markerViewportRef.current.scrollLeft = scrollLeftRef.current;
  }, [markerRowH, trackPx, view.width]);
  /* the same at another density: how far a zoom gesture can take the view (see zoomStep) */
  canvasPxAtRef.current = (px: number) => {
    const ms = liveCanvasMs({
      canvasMs: canvasTimeMs(spanMs, laneW, px),
      clipEndMs,
      dragReachMs: dragExtentRef.current,
      tailMs: (drag.preview || assetHint) ? Math.max(laneW / px * 0.5, VIEW_SPAN_MIN_MS) : 0,
    });
    return Math.max(laneW, Math.ceil(ms * px));
  };

  const ticks = React.useMemo(() => {
    if (emptyEdit || !(pxPerMs > 0)) return [];
    const { fromMs, toMs } = rulerCoverMs({
      leftPx: view.left - coverInset,
      widthPx: view.width,
      pxPerMs,
      /* a zoom gesture scales the ruler: zooming out, it shows time past the canvas's end before that is laid out */
      maxMs: zooming && pxPerMs > 0 ? Math.max(extentMs, (view.left + view.width * ZOOM_RELAYOUT) / pxPerMs) : extentMs,
      tickMs: steps.tickMs,
    });
    return rulerMarks(fromMs, toMs, steps);
  }, [emptyEdit, view.left, view.width, coverInset, pxPerMs, extentMs, steps, zooming]);

  /* The scrollable tail grows and shrinks during a drag. Only the pointer handlers need its latest limit;
     changing their identity on every move invalidates all the visible clips. */
  const extentRef = React.useRef(extentMs);
  extentRef.current = extentMs;
  const msAtClientX = React.useCallback((clientX: number): number => {
    const extentMs = extentRef.current;
    /* scroll read now (not view.left): while scrubbing during playback the timeline follows the playhead by itself */
    const ms = timeAtPx(canvasXAt(clientX), pxPerMs, extentMs);
    /* on a frame: a click and a split land where the arrow keys would, not 11 ms past it */
    return Math.min(extentMs, frameMs(frameAt(ms, fps), fps));
  }, [canvasXAt, pxPerMs, fps]);

  const [skimming, setSkimming] = React.useState(() => {
    try { return localStorage.getItem('openfilm.timeline.skimming') === '1'; } catch { return false; }
  });
  const skimMs = React.useRef<number | null>(null);
  const skimRaf = React.useRef(0);
  const skimLine = React.useRef<HTMLDivElement>(null);
  const skimLabel = React.useRef<HTMLSpanElement>(null);
  const clearSkim = React.useCallback(() => {
    if (skimRaf.current) cancelAnimationFrame(skimRaf.current);
    skimRaf.current = 0;
    const was = skimMs.current;
    skimMs.current = null;
    if (skimLine.current) skimLine.current.style.display = 'none';
    if (was != null) onSkimPreview?.(null);
  }, [onSkimPreview]);
  const toggleSkimming = React.useCallback(() => {
    clearSkim();
    setSkimming((was) => {
      try { localStorage.setItem('openfilm.timeline.skimming', was ? '0' : '1'); } catch { /* this page only */ }
      return !was;
    });
  }, [clearSkim]);
  const activeSkim = React.useCallback(() => skimming && !playing && !rootRef.current?.closest('[inert]')
    && scrollRef.current?.checkVisibility?.({ visibilityProperty: true }) ? skimMs.current : null, [skimming, playing]);
  const takeSkim = React.useCallback(() => {
    const at = activeSkim();
    clearSkim();
    return at;
  }, [activeSkim, clearSkim]);
  const skimPointer = React.useCallback((e: React.PointerEvent) => {
    /* A modifier held does not let the preview go: the keys that act on it (⌘B, ⇧⌘B) are pressed with one, often with
       the mouse still on its way, and the cut must be where the preview shows. A zoom on its way does (⌘-scroll). */
    if (!onSkimPreview || !skimming || !playable || playing || mode !== 'select' || e.pointerType !== 'mouse'
      || e.buttons || inHandRef.current || zoomingRef.current
      || (e.target as Element).closest('[data-trim], [data-fade-handle], [data-volume-line], [data-marker], [data-clip-marker], [data-keyframe]')
      || document.querySelector('[role="dialog"], [role="menu"], [data-popover-panel]')) {
      clearSkim();
      return;
    }
    const at = Math.min(totalMs, msAtClientX(e.clientX));
    if (at === skimMs.current) return;
    skimMs.current = at;
    /* The pointer can send hundreds of moves a second. Draw just one frame, without re-rendering the clip rows. */
    if (skimRaf.current) return;
    skimRaf.current = requestAnimationFrame(() => {
      skimRaf.current = 0;
      const ms = skimMs.current;
      if (ms == null) return;
      /* a zoom began in this same frame: the line would be drawn at the scale before it */
      if (zoomingRef.current) { clearSkim(); return; }
      if (skimLine.current) {
        skimLine.current.style.display = '';
        skimLine.current.style.transform = `translate3d(${coverInset + ms * pxPerMs - (scrollRef.current?.scrollLeft ?? 0)}px,0,0)`;
        skimLine.current.dataset.ms = String(ms);
      }
      if (skimLabel.current) skimLabel.current.textContent = formatTimecode(ms);
      onSkimPreview(ms);
    });
  }, [onSkimPreview, skimming, playable, playing, mode, totalMs, msAtClientX, pxPerMs, coverInset, clearSkim]);
  React.useEffect(() => { clearSkim(); }, [clearSkim, playing, timeMs, skimming, mode, pxPerMs, view.left, totalMs]);
  React.useEffect(() => {
    window.addEventListener('blur', clearSkim);
    return () => { window.removeEventListener('blur', clearSkim); clearSkim(); };
  }, [clearSkim]);
  const withSkimming = React.useCallback((entries: ContextMenuEntry[]): ContextMenuEntry[] => onSkimPreview ? [
    ...entries,
    ...(entries.length ? [{ id: 'skim-sep', separator: true } as const] : []),
    { id: 'skimming', label: t('plugin.cut.settings.shortcuts.actions.toggle-skimming'), checked: skimming,
      shortcut: keyHint('toggle-skimming'), onSelect: toggleSkimming },
  ] : entries, [onSkimPreview, t, skimming, keyHint, toggleSkimming]);

  /**
   * How many pixels the pointer is from the line at `ms`. In pixels, not time: time is clamped twice (to the canvas
   * and to the film), and past the end of the film every point would clamp to "on the playhead".
   */
  const playheadGapPx = React.useCallback((clientX: number, ms: number): number => {
    if (!scrollRef.current) return Infinity;
    return Math.abs(canvasXAt(clientX) - ms * pxPerMs);
  }, [canvasXAt, pxPerMs]);

  /* Mark the hit element alone. Styling every descendant while the pointer crosses the
     playhead forces the browser to recompute styles for thousands of unrelated clips. */
  const hotTarget = React.useRef<Element | null>(null);
  const showScrubCursor = React.useCallback((next: Element | null) => {
    if (hotTarget.current === next) return;
    hotTarget.current?.removeAttribute('data-tl-playhead-hot');
    hotTarget.current = next;
    next?.setAttribute('data-tl-playhead-hot', '');
  }, []);
  /** Right after a seek the playhead is under the pointer: show the scrub cursor without waiting for a move. */
  const warmPlayheadAt = React.useCallback((clientX: number, clientY: number, atMs: number) => {
    const el = scrollRef.current?.parentElement;
    const target = document.elementFromPoint(clientX, clientY);
    showScrubCursor(el?.contains(target) && playable && hasLanes && playheadGapPx(clientX, atMs) <= PLAYHEAD_GRAB_PX ? target : null);
  }, [playable, hasLanes, playheadGapPx, showScrubCursor]);

  const movePlayheadAt = React.useCallback((ms: number) => {
    playheadMove.current?.(coverInset + ms * pxPerMs - (scrollRef.current?.scrollLeft ?? 0) + PLAYHEAD_BLEED);
  }, [coverInset, pxPerMs]);
  const previewMarker = React.useCallback((ms: number) => {
    clearSkim();
    movePlayheadAt(ms);
    onScrubPreview(ms);
  }, [clearSkim, movePlayheadAt, onScrubPreview]);
  const commitPlayhead = React.useCallback((ms: number) => {
    const at = Math.max(0, Math.min(ms, totalMs));
    clearSkim();
    movePlayheadAt(at);
    onScrubCommit(at);
    return at;
  }, [clearSkim, movePlayheadAt, onScrubCommit, totalMs]);

  /* A scrub follows the pointer from pointerdown to pointerup even outside the timeline (listeners on window). Each
     frame previews, release commits: hundreds of seeks would make the sound tear. With snapping on, the line snaps to
     clip edges and markers during a drag. A click pauses at the frame under the pointer. */
  const startScrub = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !playable) return;
    e.preventDefault();
    scrubCleanup.current?.();
    const pointer = e.pointerId;
    const startX = e.clientX;
    let dragged = false;
    /* A click never snaps. Build the edge list only once the pointer actually starts dragging. */
    let targets: SnapTarget[] | undefined;
    const timeAt = (clientX: number): number => {
      const raw = msAtClientX(clientX);
      if (dragged && snap) targets ??= snapTargetsFor(allBlocks, '', 0, undefined, snapPointsMs).filter((t) => t.kind !== 'playhead');
      const at = targets ? snapMs(raw, targets, pxPerMs).ms : raw;
      return rulerTimeMs(at, totalMs, prefsRef.current.magnet);
    };
    let atX = startX;
    const duration = formatTimecode(totalMs);
    const tell = (at: number) => {
      timeMsRef.current = Math.min(at, totalMs);
      // Keep the focused slider current without rendering the whole timeline on each frame.
      const text = formatTimecode(at);
      seekRef.current?.setAttribute('aria-valuenow', String(Math.round(at)));
      seekRef.current?.setAttribute('aria-valuetext', `${text} / ${duration}`);
      if (at > totalMs && tailLabel.current) tailLabel.current.textContent = text;
    };
    const tailSide = (at: number) => at <= totalMs ? 0 : at * pxPerMs - (scrollRef.current?.scrollLeft ?? 0) + coverInset > laneW / 2 ? -1 : 1;
    let tail = 0;
    const frames = scrubFrames(() => timeAt(atX), movePlayheadAt, (at) => {
      tell(at);
      const side = tailSide(at);
      if (tail !== side) { tail = side; setScrubMs(at); }
      onScrubPreview(Math.min(at, totalMs));
    });
    tail = tailSide(frames.initial);
    onScrubbingChange?.(true);
    tell(frames.initial);
    setScrubMs(frames.initial);
    onScrubPreview(Math.min(frames.initial, totalMs));
    movePlayheadAt(frames.initial);
    /* Keep the scrub cursor over the entire window until pointerup. */
    document.body.setAttribute('data-tl-scrubbing', '');
    /* auto-scroll at the edges, then recompute the time under the pointer */
    const edge = edgeAutoScroll(scrollRef, frames.queue);
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      /* let go where the page could not hear it (another desktop, a system window): the scrub is over */
      if (!ev.buttons) { finish(); return; }
      atX = ev.clientX;
      dragged ||= Math.abs(atX - startX) >= DRAG_THRESHOLD_PX;
      frames.queue();
      edge.at(ev.clientX);
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', finish);
      edge.stop();
      frames.stop();
      document.body.removeAttribute('data-tl-scrubbing');
      scrubCleanup.current = null;
      onScrubbingChange?.(false);
    };
    const finish = () => {
      const at = frames.finish();
      cleanup();
      tell(at);
      setScrubMs(null);
      onScrubCommit(Math.min(at, totalMs), at > totalMs ? at : undefined);
      return at;
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointer) return;
      atX = ev.clientX;
      dragged ||= Math.abs(atX - startX) >= DRAG_THRESHOLD_PX;
      const at = finish();
      warmPlayheadAt(atX, ev.clientY, at);
    };
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === pointer) finish(); };
    scrubCleanup.current = cleanup;
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', finish);
  }, [msAtClientX, onScrubCommit, onScrubPreview, onScrubbingChange, playable, warmPlayheadAt, snap, allBlocks, snapPointsMs, pxPerMs, totalMs, movePlayheadAt, coverInset, laneW]);

  /** The range being pulled on the ruler, before it is the editor's (drawn from here, not re-rendering the editor). */
  const [rangeDraft, setRangeDraft] = React.useState<FilmRange | null>(null);
  /*
   * The ruler marks a range with Shift held: a plain press there still scrubs (the one place the playhead is dragged
   * keeps its meaning), a ⇧-drag pulls a range from where it was pressed, on frames, inside the film. A ⇧-click that
   * does not drag leaves the range as it was.
   */
  const startRange = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !playable || !onRangeChange) return;
    e.preventDefault();
    const startX = e.clientX;
    const at = (clientX: number) => Math.min(totalMs, msAtClientX(clientX));
    const fromMs = at(e.clientX);
    let dragged = false;
    let atX = e.clientX;
    let raf = 0;
    const flush = (): void => { raf = 0; setRangeDraft(orderedRange(fromMs, at(atX))); };
    const edge = edgeAutoScroll(scrollRef, () => { if (!raf) raf = requestAnimationFrame(flush); });
    const move = (ev: PointerEvent) => {
      atX = ev.clientX;
      if (!dragged && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD_PX) return;
      dragged = true;
      if (!raf) raf = requestAnimationFrame(flush);
      edge.at(ev.clientX);
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      edge.stop();
      if (raf) cancelAnimationFrame(raf);
      setRangeDraft(null);
      if (dragged) onRangeChange(orderedRange(fromMs, at(ev.clientX)));
    };
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
  }, [msAtClientX, onRangeChange, playable, totalMs]);

  /**
   * The marquee being drawn. `y` follows the pointer (content coordinates), not row edges: starting in a gap, a box
   * snapped to a row edge would jump. Hits are worked out by row (marqueeHits).
   */
  const [marquee, setMarquee] = React.useState<
  { fromMs: number; toMs: number; fromLane: number; toLane: number; fromY: number; toY: number }
  | null>(null);

  /**
   * Send a plan (lib/timeline-edit) as one edit. A ripple that could not close all of its time (a clip on a track it
   * reaches is in the way) says so: the clips stay in sync, and the person learns why a gap is left. `note`: what
   * else the edit has to say once it is made.
   */
  const runPlan = React.useCallback(async (plan: EditPlan | null, label: string, note?: string): Promise<boolean> => {
    if (!onEditOps || !plan?.ops.length) return false;
    const err = await onEditOps(plan.ops, label);
    if (err) setDropError(err);
    /* not an error: the edit was made, and this says why a gap was left (a warning's look, not an error's) */
    else if (plan.shortMs > 0) setNotice(t('plugin.cut.timeline.rippleShort').replace('{s}', (plan.shortMs / 1000).toFixed(2)));
    else if (note) setNotice(note);
    return !err;
  }, [onEditOps, t]);

  /** A gap picked on a track (a click between two clips, or before the first): drawn, and ⌫ closes it. */
  const [gap, setGap] = React.useState<{ track: number; startMs: number; endMs: number } | null>(null);
  /**
   * The targeted track (its row's lane): the one last pressed, its head or its empty space or a clip on it. ⌘B with
   * nothing selected cuts there, and the media pane's "+" puts a file there. Marked on its head.
   */
  const [targetLane, setTargetLane] = React.useState<string | null>(null);
  const targetLaneRef = React.useRef(targetLane);
  targetLaneRef.current = targetLane;
  const targetTrack = tracks.find((tr) => tr.lane === targetLane)?.docIndex ?? null;
  React.useEffect(() => { onTargetChange?.(targetTrack); }, [onTargetChange, targetTrack]);
  React.useEffect(() => {
    if (targetLane && !tracks.some((tr) => tr.lane === targetLane)) setTargetLane(null);
  }, [tracks, targetLane]);
  const [headsCollapsed, setHeadsCollapsed] = React.useState(false);
  const editHeadW = emptyEdit ? EMPTY_HEAD_W : headsCollapsed ? COLLAPSED_HEAD_W : HEAD_W + (solo ? HEAD_SOLO_W : 0);
  const headW = layers?.headWidth ?? editHeadW;
  /* picking clips lets the gap go; so does an edit that fills or moves it */
  React.useEffect(() => { if (selected.length) setGap(null); }, [selected.length]);
  React.useEffect(() => {
    setGap((g) => {
      if (!g) return g;
      const now = gapAt(model, g.track, (g.startMs + g.endMs) / 2);
      return now && Math.abs(now.startMs - g.startMs) < TOUCH_MS && Math.abs(now.endMs - g.endMs) < TOUCH_MS ? g : null;
    });
  }, [model]);
  /* the magnet turned on closes up the main track: its gaps go, in one step */
  onMagnetOn.current = () => {
    void runPlan(planCloseMainGaps(modelRef.current, switchesOf(prefsRef.current)), 'plugin.cut.history.stepMainClosed');
  };
  /** Close a gap: what is after it on its track moves back (with linkage, what rides on the main track along). */
  const closeGapOn = React.useCallback((g: { track: number; startMs: number; endMs: number }) => {
    void runPlan(planCloseGap(modelRef.current, g.track, g, switchesOf(prefsRef.current)), 'plugin.cut.history.stepGapClosed');
  }, [runPlan]);
  /** Close the gap picked. */
  const closeGap = React.useCallback(() => {
    const g = gap;
    if (!g) return;
    setGap(null);
    closeGapOn(g);
  }, [gap, closeGapOn]);

  /** Clips inside the marquee are framed while it is drawn — "what does this box catch" is the whole question. */
  const framed = React.useMemo(
    () => (marquee ? marqueeHits(tracks, marquee) : null),
    [marquee, tracks],
  );
  /** The clips to frame: the marquee's while drawing, else the selection. */
  const ringed = React.useMemo(() => framed ? new Set(framed) : selectedIds, [framed, selectedIds]);
  /* handlers read the selection from a ref: as a dependency every click would rebuild callbacks and clips */
  const selectedRef = React.useRef(selected);
  selectedRef.current = selected;
  /* whether the last press was on the timeline: ⌘A selects all clips only then */
  const activeRef = React.useRef(false);
  /* the row the pointer is over, or left the timeline from (`inside` false) */
  const pointerRowRef = React.useRef<{ lane: string | null; inside: boolean }>({ lane: null, inside: false });

  /** The pointer's y in the track content (with scroll, without the centering pad). */
  const contentY = React.useCallback((clientY: number): number => {
    const el = scrollRef.current;
    if (!el) return 0;
    return clientY - el.getBoundingClientRect().top + el.scrollTop;
  }, []);
  /**
   * A drag on empty track space draws a marquee. Above the first track a sideways drag pans instead.
   * A click seeks on release.
   */
  const startMarquee = React.useCallback((e: React.PointerEvent, inHeader = false) => {
    if (e.button !== 0 || !e.isPrimary || !playable) return;
    e.preventDefault();
    const pointer = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const fromMs = msAtClientX(e.clientX);
    const fromLane = laneAtY(e.clientY);
    const fromY = contentY(e.clientY);
    /* ⇧ / ⌘ adds to the selection instead of replacing it */
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const scroller = scrollRef.current;
    const pan = inHeader && !additive && scroller && scroller.scrollWidth - scroller.clientWidth > 1 ? scroller : null;
    const panFrom = pan?.scrollLeft ?? 0;
    if (pan) e.currentTarget.setPointerCapture(pointer);
    /* Decide once at the drag threshold. Drifting onto a clip during a long pan must not start a selection. */
    let gesture: 'pan' | 'marquee' | null = null;
    const dragAt = (ev: PointerEvent) => {
      if (!gesture) {
        const dx = Math.abs(ev.clientX - startX);
        const dy = Math.abs(ev.clientY - startY);
        if (Math.max(dx, dy) < DRAG_THRESHOLD_PX) return null;
        gesture = pan && dx >= dy ? 'pan' : 'marquee';
      }
      if (gesture === 'pan' && pan) pan.scrollLeft = panFrom + startX - ev.clientX;
      return gesture;
    };
    const base = additive ? selectedRef.current : [];
    /* measured and set once per frame */
    let pending: PointerEvent | null = null;
    let raf = 0;
    const flush = (): void => {
      raf = 0;
      const ev = pending;
      if (!ev) return;
      pending = null;
      setMarquee({
        fromMs,
        toMs: msAtClientX(ev.clientX),
        fromLane,
        toLane: laneAtY(ev.clientY),
        fromY,
        toY: contentY(ev.clientY),
      });
    };

    let lastEv: PointerEvent | null = null;
    const edge = edgeAutoScroll(scrollRef, () => {
      if (lastEv) pending = lastEv;
      if (!raf) raf = requestAnimationFrame(flush);
    });
    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointer || dragAt(ev) !== 'marquee') return;
      pending = ev;
      lastEv = ev;
      if (!raf) raf = requestAnimationFrame(flush);
      edge.at(ev.clientX);
    };
    const stop = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      edge.stop();
      if (raf) cancelAnimationFrame(raf);
      setMarquee(null);
    };
    const cancel = (ev: PointerEvent): void => { if (ev.pointerId === pointer) stop(); };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointer) return;
      stop();
      const action = dragAt(ev);
      if (action === 'pan') return;
      if (action === 'marquee') {
        const hits = withLinked(marqueeHits(tracks, {
          fromMs, toMs: msAtClientX(ev.clientX), fromLane, toLane: laneAtY(ev.clientY),
        }));
        setSelected(additive ? [...new Set([...base, ...hits])] : hits);
        return;
      }
      /* ⇧ / ⌘ click on empty space: keep the selection, do nothing */
      if (additive) return;
      /* the track clicked is the targeted one (⌘B with nothing selected, the media pane's "+") */
      const pressed = tracks[fromLane];
      setTargetLane(pressed?.docIndex != null ? pressed.lane : null);
      /* a click: clear the selection and move the playhead there; in a gap between clips, the gap is picked (⌫ closes
         it). Its own time, not the frame the playhead lands on: a gap a frame wide is still a gap */
      selectOne(null);
      const docIndex = tracks[fromLane]?.docIndex;
      const exactMs = Math.max(0, canvasXAt(ev.clientX) / pxPerMs);
      /* Motion's rows are layers: the space between them is no gap to close */
      const found = !layers && docIndex != null && onEditOps && !tracks[fromLane]?.locked ? gapAt(modelRef.current, docIndex, exactMs) : null;
      setGap(found ? { track: docIndex!, ...found } : null);
      /* A short pointer movement still counts as a click. Seek to where the pointer is on release. */
      const at = commitPlayhead(msAtClientX(ev.clientX));
      warmPlayheadAt(ev.clientX, ev.clientY, at);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
  }, [playable, msAtClientX, laneAtY, contentY, tracks, selectOne, commitPlayhead, warmPlayheadAt, setSelected, withLinked, onEditOps, pxPerMs, canvasXAt]);

  /*
   * With the app's chat, the ruler points at time for it (onReferRuler) while ⌘ (Ctrl) is held: a ⌘-click there is
   * that moment, a ⌘-drag that span, drawn as it is pulled. Without ⌘ it scrubs.
   */
  const [referDraft, setReferDraft] = React.useState<FilmRange | null>(null);
  const stopRefer = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => { stopRefer.current?.(); }, []);
  /* where the pointer is on the ruler (film ms) while ⌘ is held, shown as the moment a click would refer */
  const [rulerHoverMs, setRulerHoverMs] = React.useState<number | null>(null);
  /* the pointer's x over the ruler, so ⌘ pressed or let go there shows or hides that moment without a move */
  const rulerPointerX = React.useRef<number | null>(null);
  const [rulerMenuAt, setRulerMenuAt] = React.useState<{ x: number; y: number; items: ContextMenuEntry[] } | null>(null);
  const hoverRuler = React.useCallback((e: React.PointerEvent) => {
    if (!onReferRuler || !playable) return;
    rulerPointerX.current = e.clientX;
    if (scrubCleanup.current) return;
    setRulerHoverMs(referKeyHeld(e) ? Math.max(0, Math.min(totalMs, msAtClientX(e.clientX))) : null);
  }, [onReferRuler, playable, totalMs, msAtClientX]);
  React.useEffect(() => {
    if (!onReferRuler || !playable) return;
    const key = (e: KeyboardEvent) => {
      const x = rulerPointerX.current;
      if (e.key !== REFER_KEY || x == null) return;
      setRulerHoverMs(e.type === 'keydown' ? Math.max(0, Math.min(totalMs, msAtClientX(x))) : null);
    };
    /* ⌘ let go in another window (⌘-Tab) sends no keyup here */
    const off = () => setRulerHoverMs(null);
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    window.addEventListener('blur', off);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
      window.removeEventListener('blur', off);
    };
  }, [onReferRuler, playable, totalMs, msAtClientX]);
  const startRefer = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !playable || !onReferRuler) return;
    e.preventDefault();
    stopRefer.current?.();
    document.body.classList.add('tl-pinning');
    const startX = e.clientX;
    const at = (clientX: number) => Math.max(0, Math.min(totalMs, msAtClientX(clientX)));
    const fromMs = at(e.clientX);
    let dragged = false;
    let atX = e.clientX;
    let raf = 0;
    const flush = (): void => { raf = 0; setReferDraft(orderedRange(fromMs, at(atX))); };
    const edge = edgeAutoScroll(scrollRef, () => { if (!raf) raf = requestAnimationFrame(flush); });
    const move = (ev: PointerEvent) => {
      atX = ev.clientX;
      if (!dragged && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD_PX) return;
      dragged = true;
      if (!raf) raf = requestAnimationFrame(flush);
      edge.at(ev.clientX);
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('blur', stop);
      edge.stop();
      if (raf) cancelAnimationFrame(raf);
      setReferDraft(null);
      document.body.classList.remove('tl-pinning');
      stopRefer.current = null;
    };
    const up = (ev: PointerEvent) => {
      const range = orderedRange(fromMs, at(ev.clientX));
      stop();
      if (!dragged) onReferRuler({ atMs: fromMs });
      else if (range) onReferRuler({ range });
    };
    stopRefer.current = stop;
    window.addEventListener('pointermove', move, { passive: true });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('blur', stop);
  }, [msAtClientX, onReferRuler, playable, totalMs]);

  /** Grab the playhead line throughout the track area, including above the first row. */
  const isPlayheadHit = React.useCallback((e: React.PointerEvent) => {
    if (!playable || !hasLanes || e.shiftKey || e.metaKey || e.ctrlKey || overTimelineItem(e)) return false;
    return playheadGapPx(e.clientX, parkedMs ?? timeMsRef.current) <= PLAYHEAD_GRAB_PX;
  }, [playable, hasLanes, playheadGapPx, parkedMs]);

  const grabPlayhead = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || !isPlayheadHit(e)) return;
    e.stopPropagation();
    startScrub(e);
  }, [isPlayheadHit, startScrub]);

  const hotPlayhead = React.useCallback((e: React.PointerEvent) => {
    if (!e.buttons) showScrubCursor(e.target instanceof Element && isPlayheadHit(e) ? e.target : null);
  }, [isPlayheadHit, showScrubCursor]);
  const coldPlayhead = React.useCallback(() => showScrubCursor(null), [showScrubCursor]);

  /**
   * In split mode, the blade line under the pointer — what a cut is aimed by. Drawn only where a cut is possible
   * (MIN_BLOCK_MS from either end, unlocked; the same rule as the click): seeing the line means the cut will happen.
   */
  const splitSpots = React.useMemo(() => {
    if (mode !== 'split') return null;
    const out = new Map<string, Pick<TimelineBlock, 'startMs' | 'endMs'>>();
    for (const tr of tracks) {
      if (tr.locked) continue;
      for (const b of tr.blocks) {
        /* too short to split anywhere: no line */
        if (b.endMs - MIN_BLOCK_MS > b.startMs + MIN_BLOCK_MS) out.set(b.id, { startMs: b.startMs, endMs: b.endMs });
      }
    }
    return out;
  }, [mode, tracks]);

  const bladeRef = React.useRef<HTMLDivElement | null>(null);
  const bladeGuideRef = React.useRef<HTMLDivElement | null>(null);
  const contentRef = React.useRef<HTMLDivElement | null>(null);
  const bladeAimRef = React.useRef<{ blockId: string; clientX: number; playheadMs: number; result: BladeTarget } | null>(null);
  const bladeTargetsRef = React.useRef<{ blockId: string; targets: readonly SnapTarget[] } | null>(null);
  const hideBlade = React.useCallback(() => {
    const line = bladeRef.current;
    if (line) {
      line.style.display = 'none';
      delete line.dataset.ms;
    }
    const guide = bladeGuideRef.current;
    if (guide) {
      guide.style.display = 'none';
      delete guide.dataset.ms;
      delete guide.dataset.snapKind;
    }
    bladeAimRef.current = null;
  }, []);
  const bladeAtClientX = React.useCallback((blockId: string, clientX: number, playheadMs = timeMsRef.current): BladeTarget | null => {
    const spot = splitSpots?.get(blockId);
    if (!spot || !(pxPerMs > 0)) return null;
    const extentMs = extentRef.current;
    const rawMs = timeAtPx(canvasXAt(clientX), pxPerMs, extentMs);
    let targets: readonly SnapTarget[] = [];
    if (snap) {
      let cached = bladeTargetsRef.current;
      if (!cached || cached.blockId !== blockId) {
        /* Cache static legal snap targets for the hovered clip; the playhead is read live so playback stays accurate. */
        const staticTargets = snapTargetsFor(allBlocks, blockId, 0, undefined, snapPointsMs)
          .filter((t) => t.kind !== 'playhead' && splitsAt(spot, t.ms));
        cached = { blockId, targets: staticTargets };
        bladeTargetsRef.current = cached;
      }
      targets = splitsAt(spot, playheadMs)
        ? [{ ms: playheadMs, kind: 'playhead' }, ...cached.targets]
        : cached.targets;
    }
    return bladeAt(spot, rawMs, targets, pxPerMs, fps, extentMs);
  }, [splitSpots, pxPerMs, canvasXAt, snap, allBlocks, snapPointsMs, fps]);
  const bladeAllAtClientX = React.useCallback((clientX: number, playheadMs = timeMsRef.current): BladeTarget | null => {
    if (mode !== 'split' || !(pxPerMs > 0)) return null;
    const extentMs = extentRef.current;
    const rawMs = timeAtPx(canvasXAt(clientX), pxPerMs, extentMs);
    const targets = snap ? snapTargetsFor(allBlocks, null, playheadMs, undefined, snapPointsMs) : [];
    return bladeAllAt(tracks, rawMs, targets, pxPerMs, fps, extentMs);
  }, [mode, pxPerMs, canvasXAt, snap, allBlocks, snapPointsMs, tracks, fps]);
  React.useLayoutEffect(() => {
    bladeTargetsRef.current = null;
    hideBlade();
  }, [hideBlade, mode, snap, splitSpots, allBlocks, snapPointsMs, pxPerMs, fps, extentMs, zooming]);
  React.useEffect(() => {
    window.addEventListener('blur', hideBlade);
    return () => { window.removeEventListener('blur', hideBlade); hideBlade(); };
  }, [hideBlade]);
  /* written to the DOM directly, not state: a re-render per pointer move would make split mode stutter */
  const aimBlade = React.useCallback((e: React.PointerEvent) => {
    const line = bladeRef.current;
    const box = contentRef.current;
    if (!line || !box || !splitSpots) return;
    if (zoomingRef.current) {
      hideBlade();
      return;
    }
    const hit = (e.target as Element | null)?.closest('[data-block-id]');
    const el = hit instanceof HTMLElement ? hit : null;
    const blockId = el?.dataset.blockId ?? '';
    const playheadMs = timeMsRef.current;
    const result = el && blockId ? bladeAtClientX(blockId, e.clientX, playheadMs) : null;
    if (!el || !result) {
      hideBlade();
      return;
    }
    /* only as tall as the clip under the pointer: a full-height line would suggest cutting every track. Rects are
       subtracted (not offsetTop: the clip's offsetParent is its row), which is immune to scrolling. */
    const top = el.getBoundingClientRect().top - box.getBoundingClientRect().top;
    const height = el.offsetHeight;
    const viewScrollLeft = scrollRef.current?.scrollLeft ?? 0;
    bladeAimRef.current = { blockId, clientX: e.clientX, playheadMs, result };
    line.style.display = 'block';
    line.style.transform = `translateX(${result.ms * pxPerMs}px)`;
    line.style.top = `${top}px`;
    line.style.height = `${height}px`;
    line.dataset.ms = String(result.ms);
    const guide = bladeGuideRef.current;
    if (guide) {
      if (result.target) {
        guide.style.display = 'block';
        guide.style.transform = `translate3d(${result.ms * pxPerMs - viewScrollLeft + coverInset + PLAYHEAD_BLEED}px,0,0)`;
        guide.dataset.ms = String(result.ms);
        guide.dataset.snapKind = result.target.kind;
      } else {
        guide.style.display = 'none';
        delete guide.dataset.ms;
        delete guide.dataset.snapKind;
      }
    }
  }, [bladeAtClientX, coverInset, hideBlade, pxPerMs, splitSpots]);

  /**
   * Delete clips: locked rows untouched. Planned (lib/timeline-edit) as one edit; without `ripple` they leave a gap,
   * with it the time they took closes on every unlocked track. Without onEditOps, one by one through onRemove(Many).
   */
  const removeMany = React.useCallback(async (blocks: readonly TimelineBlock[], ripple = false) => {
    const locked = new Set(
      tracks.filter((tr) => tr.locked).flatMap((tr) => tr.blocks.map((b) => b.id)),
    );
    const targets = blocks.filter((b) => b.loc && !locked.has(b.id));
    /* clear the selection first: the delete is immediate, a lingering frame feels slow */
    setSelected([]);
    if (!targets.length) return;
    if (onEditOps) {
      const ids = targets.flatMap((b) => (b.clipId ? [b.clipId] : []));
      const label = ids.length <= 2 ? `history.stepRemoved|${ids.join(', ')}` : 'plugin.cut.history.stepRemove';
      await runPlan(planRemove(modelRef.current, ids, { ripple, ...switchesOf(prefsRef.current) }), label);
      return;
    }
    if (onRemoveMany) {
      await onRemoveMany(targets);
      return;
    }
    if (!onRemove) return;
    const ordered = [...targets].sort((a, b) => (a.loc! < b.loc! ? 1 : -1));
    for (const one of ordered) {
      // One at a time: each delete changes film.html, locations sent together would be stale.
      // eslint-disable-next-line no-await-in-loop
      await onRemove(one);
    }
  }, [onEditOps, onRemove, onRemoveMany, tracks, setSelected, runPlan]);

  /**
   * Ripple delete (⇧Delete, the menu): what comes after closes the gap on each of their tracks. With `ripple` false a
   * delete (⌫) that closes up only the main track, with the magnet. One edit, one ⌘Z.
   */
  const rippleRemove = React.useCallback(async (blocks: readonly TimelineBlock[], waited = false, ripple = true) => {
    /* a track with clips not drawn yet (an undo just put them back): wait for them, or the gap closes onto them */
    const ids = new Set(blocks.map((b) => b.id));
    if (!waited && tracks.some((tr) => tr.incomplete && tr.blocks.some((b) => ids.has(b.id)))) {
      const wait = { keys: blocks.map((b) => b.clipId ?? b.id), ripple };
      rippleWait.current = wait;
      /* past the wait it goes with what is drawn: a page that never loads must not block it for good */
      window.setTimeout(() => { if (rippleWait.current === wait) rippleRetry.current(true); }, RIPPLE_WAIT_MS);
      return;
    }
    rippleWait.current = null;
    await removeMany(blocks, ripple);
  }, [removeMany, tracks]);
  /* a waiting ripple delete goes once its tracks are whole, its clips found again by id (their places may have
     changed meanwhile) */
  const rippleWait = React.useRef<{ keys: readonly string[]; ripple: boolean } | null>(null);
  const rippleRetry = React.useRef((_late: boolean) => {});
  rippleRetry.current = (late: boolean) => {
    const wait = rippleWait.current;
    if (!wait) return;
    const mine = (b: TimelineBlock) => wait.keys.includes(b.clipId ?? b.id);
    if (!late && tracks.some((tr) => tr.incomplete && tr.blocks.some(mine))) return;
    void rippleRemove(tracks.flatMap((tr) => tr.blocks).filter(mine), true, wait.ripple);
  };
  React.useEffect(() => { rippleRetry.current(false); }, [tracks]);
  /** Delete (⌫, ⌘X, the menu): with the magnet the main track closes up; it waits as a ripple does. */
  const magnetRemove = React.useCallback(
    (blocks: readonly TimelineBlock[]) => (prefsRef.current.magnet ? rippleRemove(blocks, false, false) : removeMany(blocks)),
    [rippleRemove, removeMany],
  );

  /* selected clips: Delete / Backspace deletes, ⌘C copies, ⌘V pastes at the playhead (lib/keymap); not while typing */
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      /* Delete / Backspace inside a color filter pill, card, menu or dot deletes the filter, never the clip */
      if (shouldBlockColorFilterKey((e.target as EventTarget | null) || document.activeElement, e.key, keyAction(e))) return;
      if (scrollRef.current?.closest('[inert]')) return;
      /* A popover can unmount during capture. Its consumed Escape still belongs to it after its DOM is gone. */
      if (e.defaultPrevented || isTypingTarget(e.target)) return;
      if ((e.target as Element | null)?.closest?.('[role="dialog"]')) return;
      const picked = allBlocks.filter((b) => selectedIds.has(b.id) && b.loc);
      /* a volume point picked: Esc lets it go first, the clip stays selected */
      if (e.key === 'Escape' && pickedKeyRef.current && !e.metaKey && !e.ctrlKey && !e.altKey
        && !document.querySelector('[role="menu"], [role="listbox"], [data-popover-panel]')) {
        e.preventDefault();
        setPickedKey(null);
        return;
      }
      if (e.key === 'Escape' && (selected.length || gap || pickedTransition || range) && !e.metaKey && !e.ctrlKey && !e.altKey
        && !document.querySelector('[role="menu"], [role="listbox"], [data-popover-panel]')) {
        e.preventDefault();
        setSelected([]);
        setGap(null);
        onPickTransition?.(null);
        onRangeChange?.(null);
        return;
      }
      const action = keyAction(e);
      if (action === 'select-all' && activeRef.current) {
        const all = tracks.filter((tr) => !tr.locked).flatMap((tr) => tr.blocks).filter((b) => b.loc).map((b) => b.id);
        if (!all.length) return;
        e.preventDefault();
        setSelected(all);
        return;
      }
      if (action === 'remove' || action === 'ripple-delete') {
        /* a moment of a clip's keyframes picked: taken away, not its clip */
        const mk = pickedMotionKeyRef.current;
        const mkBlock = mk ? tracks.flatMap((tr) => tr.blocks).find((b) => b.id === mk.block) : null;
        if (mk && mkBlock && motionKeysRef.current) {
          e.preventDefault();
          motionKeysRef.current.remove(mkBlock, mk.ms);
          setPickedMotionKey(null);
          return;
        }
        /* a volume point picked: taken away, not its clip (as an editor's selected keyframe) */
        const key = pickedKeyRef.current;
        const keyed = key ? tracks.flatMap((tr) => tr.blocks).find((b) => b.id === key.block) : null;
        if (key && keyed) {
          e.preventDefault();
          removeKeyRef.current?.(keyed, key.i);
          return;
        }
        /* a transition picked: taken away (its fades, and the overlap it made) */
        if (pickedTransition && !picked.length && onTransition) {
          e.preventDefault();
          void onTransition({ kind: 'remove', key: pickedTransition }).then((err) => { if (err) setDropError(err); });
          onPickTransition?.(null);
          return;
        }
        /* a gap picked on a track: closed */
        if (gap && !picked.length) {
          e.preventDefault();
          closeGap();
          return;
        }
        if ((!onRemove && !onRemoveMany && !onEditOps) || !picked.length) return;
        e.preventDefault();
        /* ⌫ leaves a gap (with the magnet the main track closes up); ⇧⌫ closes it (a ripple delete) */
        void (action === 'ripple-delete' ? rippleRemove(picked) : magnetRemove(picked));
        return;
      }
      /* The visible timeline owns these keys anywhere in the editor. Keys from the picture's iframe come through
         ProjectView instead. */
      if (action === 'zoom-in' || action === 'zoom-out' || action === 'zoom-reset') {
        if (e.isComposing) return;
        if (!zoomKeyRef.current(action)) return;
        e.preventDefault();
        return;
      }
      if (action === 'copy') {
        /* a moment of a clip's keyframes picked: its keyframes, not its clip */
        const mk = pickedMotionKeyRef.current;
        const mkBlock = mk ? tracks.flatMap((tr) => tr.blocks).find((b) => b.id === mk.block) : null;
        if (mk && mkBlock && motionKeysRef.current) {
          e.preventDefault();
          motionKeysRef.current.copy(mkBlock, mk.ms);
          keysCopiedRef.current = 'motion';
          return;
        }
        /* a volume point picked: the point, not its clip */
        const key = pickedKeyRef.current;
        const keyed = key ? tracks.flatMap((tr) => tr.blocks).find((b) => b.id === key.block) : null;
        if (key && keyed) {
          e.preventDefault();
          copyKeyRef.current(keyed, key.i);
          return;
        }
        if (!onCopy || !picked.length) return;
        e.preventDefault();
        keysCopiedRef.current = null;
        onCopy(picked);
        return;
      }
      if (action === 'paste') {
        /* keyframes copied last: on the one clip in hand, the earliest at the playhead (it on the clip) */
        const one = picked.length === 1 ? picked[0]! : oneInHandRef.current ? picked.find((b) => timeMsRef.current >= b.startMs && timeMsRef.current < b.endMs) ?? null : null;
        const into = one ? timeMsRef.current - one.startMs : -1;
        if (keysCopiedRef.current === 'motion' && one && motionKeysRef.current && into >= 0 && into <= one.endMs - one.startMs) {
          e.preventDefault();
          if (motionKeysRef.current.paste(one, into)) return;
        }
        if (keysCopiedRef.current === 'volume' && one && into >= 0 && into <= one.endMs - one.startMs && !tracks.find((tr) => tr.blocks.includes(one))?.locked) {
          e.preventDefault();
          if (pasteKeyRef.current(one, into)) return;
        }
        if (!onPaste || !hasClipboard) return;
        /* the row under the pointer; just left, still that row while the timeline is where the last press was */
        const pointer = pointerRowRef.current;
        const hovered = pointer.inside || activeRef.current ? pointer.lane : null;
        e.preventDefault();
        void onPaste({ hovered, selected: picked[0]?.id ?? null }, timeMsRef.current).then((err) => { if (err) setDropError(err); });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    /* the playhead is read from a ref: as a dependency the listener would be swapped twenty times a second */
  }, [onRemove, onRemoveMany, onEditOps, onCopy, onPaste, hasClipboard, removeMany, rippleRemove, magnetRemove, selected, selectedIds, allBlocks, tracks, setSelected, playable, zoomByStable, zoomToStable, gap, closeGap, pickedTransition, onTransition, onPickTransition, range, onRangeChange, t]);

  /* whether the last press was on the timeline (for ⌘A); capture phase, since presses here are often stopped */
  React.useEffect(() => {
    const onDown = (e: PointerEvent): void => {
      const root = scrollRef.current?.closest('[data-timeline]');
      activeRef.current = Boolean(root && e.target instanceof Node && root.contains(e.target));
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);
  /* the row under the pointer, for ⌘V. Above the rows (the ruler, the bar) none; between or below the rows, and once
     the pointer has left the timeline, the row it was last over */
  React.useEffect(() => {
    const onMove = (e: PointerEvent): void => {
      const el = scrollRef.current;
      const root = el?.closest('[data-timeline]');
      const inside = Boolean(root && e.target instanceof Node && root.contains(e.target));
      if (!el || !inside) {
        pointerRowRef.current = { ...pointerRowRef.current, inside: false };
        return;
      }
      if (e.clientY < el.getBoundingClientRect().top) {
        pointerRowRef.current = { lane: null, inside: true };
        return;
      }
      const row = tracks[laneHitAtY(e.clientY).lane];
      pointerRowRef.current = { lane: row?.lane ?? pointerRowRef.current.lane, inside: true };
    };
    window.addEventListener('pointermove', onMove, { capture: true, passive: true });
    return () => window.removeEventListener('pointermove', onMove, { capture: true });
  }, [tracks, laneHitAtY]);

  const [splitting, setSplitting] = React.useState(false);

  const acceptAssetDrag = React.useCallback((e: React.DragEvent): boolean => (
    (Boolean(onDropAsset || onApplyDrop) && e.dataTransfer.types.includes(RESOURCE_DRAG_TYPE))
    || (Boolean(onDropFiles) && isComputerFileDrag(e.dataTransfer))
  ), [onDropAsset, onApplyDrop, onDropFiles]);

  /**
   * The time under the pointer for a drop — unlike msAtClientX, not clamped to the film: a drop is what makes the film
   * longer. Clamped, an empty timeline would always drop at 0 (the canvas grows from the preview, the preview starts
   * at the clamped time, which is 0 on an empty timeline…).
   */
  const dropMsAtClientX = React.useCallback((clientX: number): number => {
    return pxPerMs > 0 ? Math.max(0, canvasXAt(clientX) / pxPerMs) : 0;
  }, [canvasXAt, pxPerMs]);

  /* where a drop lands, and what it snapped to: on an edge it snapped to, else on a frame. Decided here, before the
     free space is checked: rounded after, a drop on a clip's end (not on a frame) landed a few ms inside it. With the
     main track's magnet on, the first clip of a film starts at 0 (black before it is never what was meant); with it
     off, it goes where it is let go, as any */
  const dropAt = React.useCallback((atMs: number): { ms: number; target: SnapTarget | null } => {
    if (prefsRef.current.magnet && !allBlocks.some((b) => b.clipId)) return { ms: 0, target: { ms: 0, kind: 'zero' } };
    const raw = Math.max(0, atMs);
    const snapped = snap && pxPerMs > 0
      ? snapMs(raw, snapTargetsFor(allBlocks, '', timeMsRef.current, undefined, snapPointsMs), pxPerMs, MOVE_SNAP_PX)
      : { ms: raw, target: null };
    return snapped.target ? snapped : { ms: snapToFrame(raw), target: null };
  }, [allBlocks, pxPerMs, snap, snapPointsMs]);

  /**
   * Where a thing that is no clip would go (a drag's `apply`): a look on the clip under the pointer, a fade on the cut
   * nearest it on the row under the pointer (within a few pixels' reach). Null: nowhere there.
   */
  const applyTarget = React.useCallback((file: ResourceDragItem, clientX: number, clientY: number): { blockId: string } | { cut: CutRef & { atMs: number } } | null => {
    if (file.apply === 'look') {
      const blockId = clipAtPoint(clientX, clientY);
      const block = blockId ? allBlocks.find((b) => b.id === blockId) : undefined;
      /* a picture's: a page, a video or a still */
      return blockId && block?.clipId && (block.kind === 'mg' || block.kind === 'video') ? { blockId } : null;
    }
    const row = tracks[laneHitAtY(clientY).lane];
    if (row?.docIndex == null || pxPerMs <= 0) return null;
    const cut = cutNear(modelRef.current, row.docIndex, dropMsAtClientX(clientX), 24 / pxPerMs);
    return cut ? { cut } : null;
  }, [allBlocks, tracks, laneHitAtY, dropMsAtClientX, pxPerMs]);

  /**
   * How a drop from the media pane goes in. Onto the main track with the magnet: in between two clips at the insert
   * point there, what follows on that track moving on (nothing is cut). Anywhere else it is put down where it is let
   * go, or on a new track when that spot is taken. ⌥: an overwrite.
   */
  const dropModeAt = React.useCallback((hit: { lane: number; band: DropBand }, alt: boolean, file?: ResourceDragItem | null): EditMode | undefined => {
    /* a sticker, text or effect of the library goes over the film, never into the main track (assetDropSpot) */
    if (file && libraryOverlay(file)) return alt && !tracks[hit.lane]?.main ? 'overwrite' : undefined;
    if (alt) return 'overwrite';
    /* onto the main track with the magnet: in between, what follows moving on */
    const doc = hit.band === 'body' ? tracks[hit.lane]?.docIndex : undefined;
    return magnetOn(modelRef.current, doc, prefsRef.current.magnet) ? 'insert' : undefined;
  }, [tracks]);

  /** Resolve the same placement for the hover preview and the drop. */
  const assetLanding = React.useCallback((
    file: ResourceDragItem, clientX: number, clientY: number, altKey: boolean, replace: boolean, items?: readonly ResourceDragItem[],
  ): AssetLanding | null => {
    const laneHit = laneHitAtY(clientY);
    const hovered = clipDropAt(clientX, clientY, null, laneHit.lane);
    const row = tracks[laneHit.lane];
    const kind = assetClipKindOf(file);
    if (!kind) return null;
    const pointerMs = dropMsAtClientX(clientX);
    const snapped = dropAt(pointerMs);
    let startMs = snapped.ms;
    let editMode = onEditOps ? dropModeAt(laneHit, altKey, file) : undefined;
    let fixedSpot: AssetDropSpot | undefined;
    const band = trackDropBand(hovered, laneHit.band);
    if (band !== 'body' && row?.docIndex != null) {
      fixedSpot = newTrackSpot(tracks, row.docIndex + (band === 'below' ? 1 : 0));
      editMode = undefined;
    } else if (hovered && row?.docIndex != null) {
      const { zone, block } = hovered;
      if (zone === 'replace' && replace && block.src && !row.captions) {
        const source = { src: block.src, ...(row.role === 'audio' ? { sound: true as const } : {}) };
        const replacement = kind === 'mg' ? { ...file, kind: 'page' } : file;
        if (canReplace(source, replacement) || block.src === file.path) {
          return { replace: block, refused: Boolean(row.locked) || block.src === file.path };
        }
      } else if ((zone === 'before' || zone === 'after') && onEditOps && !row.captions
        && (row.role === 'audio') === (kind === 'audio')) {
        fixedSpot = { action: 'into', laneIndex: laneHit.lane, lane: row.lane, docIndex: row.docIndex, locked: Boolean(row.locked) };
        startMs = zone === 'before' ? block.startMs : block.endMs;
        editMode = 'insert';
      }
    }
    // A media-pane selection must fit as a whole, including the frames between its clips.
    const run = items && items.length > 1 ? items : null;
    const landing = run ? { path: file.path, kind: file.kind, name: `${file.name} +${run.length - 1}`, durationMs: assetRunMs(run, startMs) } : file;
    const spot = fixedSpot ?? assetDropSpot(landing, tracks, laneHit, startMs, editMode);
    const preview = assetDropPreview(landing, tracks, laneHit, startMs, editMode, spot);
    if (!preview || !spot) return null;
    const docIndex = spot.action === 'into' ? spot.docIndex : null;
    const ghosts = new Map<string, { startMs: number; endMs: number } | null>();
    if (!fixedSpot && docIndex != null && !preview.error && editMode === 'insert') {
      startMs = insertPointOn(modelRef.current, docIndex, pointerMs, startMs);
    }
    const endMs = startMs + (run && startMs !== preview.startMs ? assetRunMs(run, startMs) : preview.endMs - preview.startMs);
    if (!fixedSpot && docIndex != null && !preview.error && editMode) {
      const plan = planRoom(modelRef.current, [{ track: docIndex, startMs, endMs }], { mode: editMode, ...switchesOf(prefsRef.current) });
      for (const [clipId, at] of plan.placed) {
        const b = allBlocks.find((x) => x.clipId === clipId);
        if (b) ghosts.set(b.id, at ? { startMs: at.startMs, endMs: at.endMs } : null);
      }
    }
    return {
      target: assetDropTargetOf(spot, editMode),
      hint: {
        ...preview,
        startMs,
        endMs,
        editMode,
        ghosts,
        anchored: Boolean(fixedSpot),
        snapGuideMs: !fixedSpot && snapped.target && !preview.newTrack && !preview.error && startMs === preview.startMs
          ? snapped.target.ms : null,
      },
    };
  }, [allBlocks, clipDropAt, dropAt, dropModeAt, dropMsAtClientX, laneHitAtY, onEditOps, tracks]);

  const onAssetDragOver = React.useCallback((e: React.DragEvent) => {
    if (!acceptAssetDrag(e)) return;
    e.preventDefault();
    const external = isComputerFileDrag(e.dataTransfer);
    /* Drag data is protected until release. Use the asset kept at dragstart or a stand-in for a computer file. */
    const file = external ? computerFileDragItem(e.dataTransfer, t('plugin.cut.timeline.dropFromComputer')) : peekResourceDrag();
    if (file?.apply) {
      const at = onApplyDrop ? applyTarget(file, e.clientX, e.clientY) : null;
      markReplaceTarget(at && 'blockId' in at ? at.blockId : null, 'look');
      setApplyCutMs(at && 'cut' in at ? at.cut.atMs : null);
      setAssetHint(null);
      e.dataTransfer.dropEffect = at ? 'copy' : 'none';
      return;
    }
    const items = !external && onDropAssets ? peekResourceDragItems() : [];
    const single = external ? [...e.dataTransfer.items].filter((item) => item.kind === 'file').length === 1 : items.length <= 1;
    const canReplaceHere = single && Boolean(external ? onDropFiles : onReplaceDrop);
    const at = file ? assetLanding(file, e.clientX, e.clientY, e.altKey, canReplaceHere, items) : null;
    const next = at && 'hint' in at ? at.hint : null;
    markReplaceTarget(at && 'replace' in at && !at.refused ? at.replace.id : null);
    setApplyCutMs(null);
    e.dataTransfer.dropEffect = at && ('replace' in at ? !at.refused : !at.hint.error) ? 'copy' : 'none';
    setAssetHint((cur) => (sameAssetHint(cur, next) ? cur : next));
  }, [acceptAssetDrag, assetLanding, t, onDropAssets, onDropFiles, onReplaceDrop, onApplyDrop, applyTarget]);

  const clearAssetHover = React.useCallback(() => {
    setAssetHint(null);
    setApplyCutMs(null);
    markReplaceTarget(null);
  }, []);
  React.useEffect(() => {
    window.addEventListener('dragend', clearAssetHover);
    return () => window.removeEventListener('dragend', clearAssetHover);
  }, [clearAssetHover]);

  const onAssetDragLeave = React.useCallback((e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) clearAssetHover();
  }, [clearAssetHover]);

  const saveAssetDrop = React.useCallback((pending: Promise<string | null>) => {
    setDropBusy(true);
    setDropError(null);
    void pending.then(
      (err) => { if (err) setDropError(err); },
      (err: unknown) => { setDropError(err instanceof Error ? err.message : String(err)); },
    ).finally(() => setDropBusy(false));
  }, []);

  const onAssetDrop = React.useCallback((e: React.DragEvent) => {
    if (!acceptAssetDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    clearAssetHover();
    const external = isComputerFileDrag(e.dataTransfer);
    const files = external ? inNameOrder(e.dataTransfer.files) : [];
    const file = external ? computerFileDragItem(e.dataTransfer, t('plugin.cut.timeline.dropFromComputer'))
      : readResourceDragData(e.dataTransfer) ?? peekResourceDrag();
    if (file?.apply) {
      const at = onApplyDrop ? applyTarget(file, e.clientX, e.clientY) : null;
      if (at && onApplyDrop) void onApplyDrop(file, 'cut' in at ? { cut: { a: at.cut.a, b: at.cut.b } } : at)
        .then((err) => { if (err) setDropError(err); });
      return;
    }
    const items = !external && onDropAssets ? readResourceDragItems(e.dataTransfer) : [];
    const multi = items.length > 1;
    const pointerMs = dropMsAtClientX(e.clientX);
    const canReplaceHere = external ? files.length === 1 && Boolean(onDropFiles) : !multi && Boolean(onReplaceDrop);
    const at = file ? assetLanding(file, e.clientX, e.clientY, e.altKey, canReplaceHere, items) : null;
    if (at && ('replace' in at ? at.refused : at.hint.error)) return;
    if (external && onDropFiles && files.length) {
      const hit = laneHitAtY(e.clientY);
      if (at && 'replace' in at) {
        setReplaceRequest({ kind: 'file', source: files[0]!, target: at.replace, atMs: pointerMs });
      } else if (at?.hint.anchored) {
        saveAssetDrop(onDropFiles(files, hit, at.hint.startMs, at.target.edit, at.target));
      } else {
        const mode = onEditOps ? dropModeAt(hit, e.altKey, file) : undefined;
        saveAssetDrop(onDropFiles(files, hit, dropAt(pointerMs).ms, mode));
      }
    } else if (file && at && 'replace' in at && onReplaceDrop && !multi) {
      setReplaceRequest({ kind: 'asset', source: file, target: at.replace, atMs: pointerMs });
    } else if (multi && file && at && 'hint' in at && onDropAssets) {
      saveAssetDrop(onDropAssets(items, at.target, at.hint.startMs, file));
    } else if (file && at && 'hint' in at && onDropAsset) {
      saveAssetDrop(onDropAsset(file, at.target, at.hint.startMs));
    }
  }, [acceptAssetDrag, assetLanding, clearAssetHover, dropAt, dropModeAt, dropMsAtClientX, laneHitAtY, onDropAsset, onDropAssets, onDropFiles, onEditOps, onReplaceDrop, onApplyDrop, applyTarget, saveAssetDrop, t]);

  const confirmReplace = React.useCallback(() => {
    if (!replaceRequest) return;
    setReplaceRequest(null);
    const targetId = replaceRequest.target.clipId;
    const row = tracks.find((tr) => tr.blocks.some((b) => b.clipId === targetId));
    const target = row?.blocks.find((b) => b.clipId === targetId);
    if (!target?.clipId || row?.docIndex == null || target.src !== replaceRequest.target.src) {
      setDropError(t('plugin.cut.timeline.editFail'));
      return;
    }
    if (row.locked) {
      setDropError(t('plugin.cut.timeline.trackLocked'));
      return;
    }
    if (replaceRequest.kind === 'asset' && onReplaceDrop) {
      saveAssetDrop(onReplaceDrop(target, replaceRequest.source, replaceRequest.atMs));
    } else if (replaceRequest.kind === 'file' && onDropFiles) {
      saveAssetDrop(onDropFiles([replaceRequest.source], null, replaceRequest.atMs, undefined, { replace: target }));
    } else if (replaceRequest.kind === 'clip' && onEditOps) {
      const source = allBlocks.find((b) => b.clipId === replaceRequest.source.clipId);
      if (!source?.clipId || source.src !== replaceRequest.source.src) {
        setDropError(t('plugin.cut.timeline.editFail'));
        return;
      }
      if (lockedIds.has(source.id)) {
        setDropError(t('plugin.cut.timeline.trackLocked'));
        return;
      }
      const plan = planMove(modelRef.current, {
        ids: [source.clipId],
        deltaMs: target.startMs - source.startMs,
        pointerMs: target.startMs,
        to: new Map([[source.clipId, row.docIndex]]),
        mode: 'place',
        replaceId: target.clipId,
        ...switchesOf(prefsRef.current),
      });
      if (!plan?.ops.length) setDropError(t('plugin.cut.timeline.editFail'));
      else saveAssetDrop(onEditOps(plan.ops, `history.stepReplaced|${target.clipId}`));
    }
  }, [allBlocks, lockedIds, onDropFiles, onEditOps, onReplaceDrop, replaceRequest, saveAssetDrop, t, tracks]);

  /**
   * Split clips at a time (the playhead by default), in one edit: those it is not inside, or on a locked track, are
   * left alone (the user can see where it is).
   */
  const runSplit = React.useCallback(async (blocks: readonly TimelineBlock[], atMs = timeMsRef.current) => {
    if (!onSplit || splitting) return;
    const cut = [...new Map(blocks.map((b) => [b.id, b])).values()].filter((block) => (
      !tracks.some((tr) => tr.locked && tr.blocks.some((b) => b.id === block.id))
      && atMs > block.startMs + MIN_BLOCK_MS && atMs < block.endMs - MIN_BLOCK_MS
    ));
    if (!cut.length) return;
    setSplitting(true);
    try {
      await onSplit(cut, atMs);
    } finally {
      setSplitting(false);
    }
  }, [onSplit, splitting, tracks]);

  /**
   * The tool keys: A / V select, B splits (by default; lib/keymap): B = "the pointer becomes a blade". ⌘B, "cut here",
   * is the editor's (see TimelineCommands.split).
   */
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (scrollRef.current?.closest('[inert]')) return;
      if (isTypingTarget(e.target)) return;
      if ((e.target as Element | null)?.closest?.('[role="dialog"]')) return;
      if (!onSplit || e.defaultPrevented) return;
      const action = keyAction(e);
      if (action !== 'select-mode' && action !== 'split-mode') return;
      e.preventDefault();
      setMode(action === 'split-mode' ? 'split' : 'select');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSplit]);

  /**
   * The context menu: on a clip, on a selection, or on empty track space. On a clip outside the selection the clip
   * is selected first — a menu acting on something other than what was right-clicked deletes the wrong thing.
   */
  const [menu, setMenu] = React.useState<
  {
    x: number; y: number; blocks: readonly TimelineBlock[]; lane: string | null; atMs: number; head?: TimelineTrack;
    headControls?: boolean;
    /** The clip right-clicked (the selection may also hold the clips linked to it). */
    clicked?: TimelineBlock;
    /** Right-clicked in a gap on a track: it can be closed. */
    gap?: { track: number; startMs: number; endMs: number };
    /** A transition's mark right-clicked. */
    transition?: FilmTransition;
    /** A point of a clip's volume over its time right-clicked (film.html's index). */
    volumeKey?: { block: TimelineBlock; i: number };
  }
  | null>(null);
  const closeMenu = React.useCallback(() => setMenu(null), []);

  const openBlockMenu = React.useCallback((e: React.MouseEvent, block: TimelineBlock) => {
    e.preventDefault();
    e.stopPropagation();
    if (lockedIds.has(block.id)) return;
    /* A cached clip's menu must see the current selection without rebuilding every clip on each click. */
    const current = selectedRef.current;
    const inside = current.includes(block.id);
    const ids = inside ? current : withLinked([block.id]);
    const chosen = new Set(ids);
    const picked = allBlocks.filter((b) => chosen.has(b.id));
    if (!inside) setSelected(ids);
    setMenu({ x: e.clientX, y: e.clientY, blocks: picked, lane: null, atMs: msAtClientX(e.clientX), clicked: block });
  }, [lockedIds, allBlocks, setSelected, withLinked, msAtClientX]);

  const openLaneMenu = React.useCallback((e: React.MouseEvent, lane: string | null) => {
    e.preventDefault();
    e.stopPropagation();
    const row = tracks.find((tr) => tr.lane === lane);
    const exactMs = pxPerMs > 0 ? Math.max(0, canvasXAt(e.clientX) / pxPerMs) : 0;
    const found = row?.docIndex != null && !row.locked ? gapAt(modelRef.current, row.docIndex, exactMs) : null;
    setMenu({
      x: e.clientX, y: e.clientY, blocks: [], lane, atMs: msAtClientX(e.clientX),
      ...(found ? { gap: { track: row!.docIndex!, ...found } } : {}),
    });
  }, [msAtClientX, tracks, pxPerMs, canvasXAt]);

  const withTrackOrganizer = React.useCallback((entries: ContextMenuEntry[]): ContextMenuEntry[] => {
    if (!onOrganizeTracks) return entries;
    return [
      ...entries,
      ...(entries.length ? [{ id: 'organize-sep', separator: true } as const] : []),
      { id: 'organize-tracks', label: t('plugin.cut.timeline.organizeTracks'), icon: <Layers size={14} />, onSelect: onOrganizeTracks },
    ];
  }, [onOrganizeTracks, t]);
  const headEntries = React.useCallback((track: TimelineTrack): ContextMenuEntry[] => {
    const entries = trackMenuExtra?.(track) ?? [];
    return track.docIndex == null ? entries : withTrackOrganizer(entries);
  }, [trackMenuExtra, withTrackOrganizer]);
  /* the menu of the whole track, when there is anything on it (else the browser's own) */
  const openHeadMenu = React.useCallback((e: React.MouseEvent, track: TimelineTrack) => {
    if (!headEntries(track).length) return;
    e.preventDefault();
    setMenu({ x: e.clientX, y: e.clientY, blocks: [], lane: track.lane, atMs: 0, head: track });
  }, [headEntries]);

  /**
   * A press on the ruler or the tracks focuses the timeline, so its keys (←/→ a frame, ⇧ a second) work after a click, not only
   * after Tab. After the press: the browser's own mousedown would move focus back to the page. Not from a text field.
   */
  const focusTimeline = React.useCallback((e: React.PointerEvent) => {
    if (e.button !== 0 || isTypingTarget(e.target)) return;
    /* a press in something portaled out of the timeline (a marker's card) is not on it; a marker's pin opens its card,
       which takes the keys */
    if (!e.currentTarget.contains(e.target as Node) || (e.target as Element).closest?.('[data-marker], [data-clip-marker], [data-cover-tile]')) return;
    window.setTimeout(() => {
      if (!isTypingTarget(document.activeElement)) seekRef.current?.focus({ preventScroll: true });
    }, 0);
  }, []);

  /* the keyboard can move the playhead too (this is the only progress bar): ←/→ a frame (⇧ a second), Home / End —
     the same steps as anywhere else in Studio, so a click on the ruler does not change what the arrows do */
  const onKeyDown = React.useCallback((e: React.KeyboardEvent) => {
    if (!playable) return;
    /* in whole frames, so the playhead lands on a frame (see stepFrames) */
    const step = e.shiftKey ? secondFrames(fps) : 1;
    const frames = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : null;
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? totalMs : null;
    if ((frames == null && next == null) || e.altKey || e.metaKey || e.ctrlKey) return;
    e.preventDefault();
    if (next != null) onSeek(next);
    else if (onStep) onStep(frames!);
    else onSeek(Math.max(0, Math.min(totalMs, stepFrames(timeMsRef.current, frames!))));
  }, [onSeek, onStep, playable, totalMs, fps]);

  /* zoomed in, the playhead walks out of view: follow it while playing (only then — not while the user looks
     elsewhere). With a clock, PlayheadTrack does this every frame. */
  React.useEffect(() => {
    const el = scrollRef.current;
    if (clock || !playing || !el || pxPerMs <= 0) return;
    const x = coverInset + timeMs * pxPerMs;
    if (x < el.scrollLeft + FOLLOW_EDGE || x > el.scrollLeft + el.clientWidth - FOLLOW_EDGE) {
      el.scrollLeft = Math.max(0, x - el.clientWidth / 2);
    }
  }, [clock, playing, timeMs, pxPerMs, coverInset]);

  /*
   * A seek (Home / End, ↑ / ↓, the arrows, a jump to the range's ends, a click on the ruler) keeps the playhead in view
   * too: out of it, the timeline pages so the view lies ahead of it, the way it went (as playback pages). Not while
   * scrubbing (the edges scroll by themselves then), and only when the time changed, so the person can scroll away.
   */
  React.useEffect(() => {
    const el = scrollRef.current;
    if (playing || scrubMs != null || markerDragMs != null || !el || !(pxPerMs > 0)) return;
    const x = coverInset + (parkedMs ?? timeMs) * pxPerMs;
    /* past the edge only: a click near it is in view, and the view must not jump under the pointer */
    if (x > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.max(0, x - el.clientWidth * 0.1);
    else if (x < el.scrollLeft) el.scrollLeft = Math.max(0, x - el.clientWidth * 0.9);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timeMs, parkedMs]);

  /** Reorder tracks by dragging their heads: changes film.html's order; spread rows go along. */
  const [laneOrder, setLaneOrder] = React.useState<{
    fromLane: number;
    hoverLane: number;
    fromDoc: number;
  } | null>(null);
  const startLaneReorder = React.useCallback((e: React.PointerEvent, laneIndex: number) => {
    if (e.button !== 0) return;
    /* a head pressed is the targeted track */
    if (tracks[laneIndex]?.docIndex != null) setTargetLane(tracks[laneIndex]!.lane);
    if (!onEditOps && !onEditBlocks) return;
    const fromDoc = tracks[laneIndex]?.docIndex;
    if (fromDoc == null) return;
    e.preventDefault();
    e.stopPropagation();
    const startY = e.clientY;
    let dragging = false;
    let hoverLane = laneIndex;

    const move = (ev: PointerEvent): void => {
      if (!dragging) {
        if (Math.abs(ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
        dragging = true;
        document.body.style.cursor = 'grabbing';
        document.body.style.userSelect = 'none';
      }
      hoverLane = laneAtY(ev.clientY);
      setLaneOrder({ fromLane: laneIndex, hoverLane, fromDoc });
    };
    const up = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setLaneOrder(null);
      if (!dragging) return;
      let toDoc: number | undefined;
      if (hoverLane < 0) {
        toDoc = tracks.find((row) => row.docIndex != null)?.docIndex;
      } else if (hoverLane >= tracks.length) {
        toDoc = [...tracks].reverse().find((row) => row.docIndex != null)?.docIndex;
      } else {
        toDoc = tracks[hoverLane]?.docIndex;
      }
      if (toDoc == null || toDoc === fromDoc) return;
      /* the track itself moved: a caption track has no clip of film.html to say it through */
      if (onEditOps) { void onEditOps([{ op: 'reorder', from: fromDoc, to: toDoc }], 'plugin.cut.history.stepTrackOrder'); return; }
      void onEditBlocks?.([{
        loc: `film.html#${fromDoc}.0`,
        prop: 'trackOrder',
        value: { from: fromDoc, to: toDoc },
      }]);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }, [onEditOps, onEditBlocks, tracks, laneAtY]);

  const clipThumbs = React.useMemo(
    () => indexClipThumbs(thumbs ?? new Map()) as ReadonlyMap<string, ReadonlyMap<number, string>>,
    [thumbs],
  );

  const toggleTrack = React.useCallback((track: TimelineTrack, prop: 'locked' | 'hidden' | 'muted') => {
    /* the track's own switch; a caption track has no clip of film.html to say it through */
    if (onEditOps && track.docIndex != null) {
      void onEditOps([{ op: 'track', track: track.docIndex, field: prop, value: !track[prop] }], trackFlagStep(prop, !track[prop], track.badge ?? ''));
      return;
    }
    if (!onEditBlocks) return;
    const loc = track.blocks.find((b) => b.loc && !b.cue)?.loc ?? (
      track.docIndex != null ? `film.html#${track.docIndex}.0` : null
    );
    if (!loc) return;
    void onEditBlocks([{ loc, prop, value: track[prop] ? null : true }]);
  }, [onEditOps, onEditBlocks]);
  const canToggleTrack = React.useCallback((track: TimelineTrack) => Boolean(
    ((onEditOps || onEditBlocks) && track.docIndex != null) || (onEditBlocks && track.blocks.some((b) => b.loc))
  ), [onEditOps, onEditBlocks]);
  const trackControls = React.useCallback((track: TimelineTrack): ContextMenuEntry[] => {
    const entries: ContextMenuEntry[] = [];
    if (canToggleTrack(track)) {
      entries.push(
        { id: 'lock', label: t(track.locked ? 'plugin.cut.timeline.unlockTrack' : 'plugin.cut.timeline.lockTrack'), onSelect: () => toggleTrack(track, 'locked') },
        { id: 'visibility', label: t(track.hidden ? 'plugin.cut.timeline.showTrackShort' : 'plugin.cut.timeline.hideTrackShort'), onSelect: () => toggleTrack(track, 'hidden') },
      );
      if (track.role !== 'mg') {
        const label = track.role === 'video'
          ? t(track.muted ? 'plugin.cut.timeline.unmuteTrack' : 'plugin.cut.timeline.muteTrack')
          : t(track.muted ? 'plugin.cut.timeline.unmuteSoundTrack' : 'plugin.cut.timeline.muteSoundTrack');
        entries.push({ id: 'mute', label, onSelect: () => toggleTrack(track, 'muted') });
      }
    }
    if (solo && track.role !== 'mg' && track.docIndex != null) {
      const doc = track.docIndex;
      entries.push({ id: 'solo', label: t(solo.tracks.has(doc) ? 'plugin.cut.timeline.stopSoloTrack' : 'plugin.cut.timeline.soloTrack'), onSelect: () => solo.onToggle(doc, false) });
    }
    return entries;
  }, [canToggleTrack, solo, t, toggleTrack]);

  /* what the app's chat points at: read in the memoized rows and heads (they rebuild only when it changes) */
  const chatTrack = chat?.track ?? null;
  const chatClip = chat?.clip ?? null;
  const chatDraft = chat?.draft ?? null;
  /* read through a ref: the clips' nodes are kept between renders (clipElements) */
  const hoverBlockRef = React.useRef(onHoverBlock);
  hoverBlockRef.current = onHoverBlock;

  /* rows and clips are memoized: they change with the film, the zoom or the selection, not with every playback tick */
  const selectedLanes = React.useMemo(() => {
    const lanes = new Set<string>();
    for (const track of tracks) {
      if (track.blocks.some((b) => selectedIds.has(b.id))) lanes.add(track.lane);
    }
    return lanes;
  }, [tracks, selectedIds]);

  /* each head's element is kept while nothing it shows changes (as the clips' are, see clipElements): the heads drawn
     follow the scroll, and rebuilding every one of them each time rendered all their buttons and tooltips again */
  const headElements = React.useMemo(() => new Map<string, { pose: string; node: React.ReactElement }>(), [
    tracks, t, onEditBlocks, onEditOps, startLaneReorder, toggleTrack, openHeadMenu, solo, onResizeTrack, colorFilterTrack,
  ]);
  /** The head column (outside the scroller, so drawn apart from the rows). */
  /**
   * A row's head: the optional 28 px color strip above it, the head itself (marginTop reset so the wrapper owns the gap),
   * then any extra head rows (clipLanes / layers). Total height = stripH + baseRowH + extra = rowH.
   */
  const wrapHead = (track: TimelineTrack, node: React.ReactElement, extra?: React.ReactNode) => {
    const stripH = track.colorStripH ?? 0;
    const strip = stripH > 0 && colorFilterTrack ? (
      <ColorLayerHead colors={colorFilterTrack.timed} height={stripH} disabled={totalMs <= 0} />
    ) : null;
    const styled = node as React.ReactElement<{ style?: React.CSSProperties }>;
    return (
      <div key={track.lane} style={{ marginTop: GAP }}>
        {strip}
        {React.cloneElement(styled, { style: { ...(styled.props.style ?? {}), marginTop: 0 } })}
        {extra}
      </div>
    );
  };
  const withLaneHeads = (track: TimelineTrack, node: React.ReactElement) => wrapHead(track, node,
    track.extra && clipLanes
      ? <div style={{ height: track.extra, background: TL.trackHead, overflow: 'hidden' }} className="rounded-l-[3px]" data-clip-lane-heads="">{!headsCollapsed ? clipLanes.heads : null}</div>
      : null);
  const heads = React.useMemo(() => tracks.map((track, laneIndex) => {
    const h = baseRowH(track);
    const liftingHead = laneOrder?.fromLane === laneIndex;
    const canReorder = Boolean(onEditBlocks && track.docIndex != null);
    const canToggle = canToggleTrack(track);
    const lit = selectedLanes.has(track.lane);
    const targeted = targetLane === track.lane;
    /* far from the view, only its place (the one being dragged keeps all of it) */
    if (((laneIndex < nearFirst || laneIndex > nearLast) && !liftingHead) || track.folded
      /* a row for what is tried from the Library: no track of the film yet, nothing to turn on or off */
      || (track.docIndex == null && track.blocks.some((b) => b.tried === 'new'))) {
      return <div key={track.lane} style={{ marginTop: GAP, height: rowH(track), background: TL.trackHead }} />;
    }
    /* the hover title identifies the main track */
    const mainHead = Boolean(track.main) && track.index === 1;
    /* the track a pill hovered in the app's chat points at */
    const chatLit = chatTrack != null && track.docIndex === chatTrack;
    /* a layer's head is Motion's (its values change with the playhead: never kept) */
    if (layers) {
      const head = (
        <div key={track.lane} className="relative flex w-full min-w-0 items-center rounded-l-[3px]" data-layer-head={track.lane}
          style={{ marginTop: GAP, height: h, background: TL.trackHead, boxShadow: chatLit ? CHAT_RING : undefined }}>
          {layers.head(track)}
        </div>
      );
      const extra = track.extra
        ? <div style={{ height: track.extra, background: TL.trackHead }} className="rounded-l-[3px]">{layers.extraHead(track)}</div>
        : null;
      return wrapHead(track, head, extra);
    }
    const pose = `${liftingHead}:${lit}:${targeted}:${chatLit}:${headsCollapsed}`;
    const cached = headElements.get(track.lane);
    if (cached?.pose === pose) return withLaneHeads(track, cached.node);
    const node = (
      /* each head is its own block with gaps between, matching its row one to one */
      <div
        key={track.lane}
        className="relative grid w-full items-center justify-items-center px-0.5"
        data-lane-reorder={canReorder ? '1' : '0'}
        data-lane-target={targeted ? '1' : '0'}
        data-lane-type={track.kind}
        data-lane-on={lit ? '1' : '0'}
        data-chat-lit={chatLit ? '' : undefined}
        data-lane-hidden={track.hidden ? '1' : '0'}
        data-lane-locked={track.locked ? '1' : '0'}
        data-lane-muted={track.muted ? '1' : '0'}
        onPointerDown={(e) => startLaneReorder(e, laneIndex)}
        onContextMenu={(e) => openHeadMenu(e, track)}
        title={mainHead && !headsCollapsed ? t('plugin.cut.timeline.mainTrack') : undefined}
        data-main-track={mainHead ? '' : undefined}
        style={{
          marginTop: GAP,
          height: h,
          /* what the row holds on the left, a label; its switches after it, each in its own column */
          gridTemplateColumns: headsCollapsed ? 'minmax(0, 1fr)' : `24px 4px repeat(${solo ? 4 : 3}, minmax(0, 1fr))`,
          background: TL.trackHead,
          boxShadow: chatLit ? CHAT_RING : undefined,
          opacity: liftingHead ? 0.45 : 1,
          cursor: canReorder ? (liftingHead ? 'grabbing' : 'grab') : undefined,
        }}
      >
        {headsCollapsed ? (
          <button type="button"
            aria-label={t('plugin.cut.timeline.trackControls')}
            aria-haspopup="menu"
            disabled={!canToggle && !(solo && track.role !== 'mg' && track.docIndex != null)}
            className="grid size-6 place-items-center rounded-[4px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              const anchor = e.currentTarget.getBoundingClientRect();
              setMenu({ x: anchor.right + 4, y: anchor.top, blocks: [], lane: track.lane, atMs: 0, head: track, headControls: true });
            }}>
            <Ellipsis size={15} />
          </button>
        ) : <>
        <span className="flex min-w-0 flex-col items-center">
          <LaneMark track={track} />
          {colorFilterTrack && track.role !== 'audio' && <ShotRowToggle lane={track.lane} locked={track.locked}
            items={rowColorFilterItems(track.blocks, colorFilterTrack.clipChains, colorFilterTrack.entries)} actions={colorFilterTrack.actions} />}
        </span>
        <span aria-hidden />
        {onEditBlocks || onEditOps ? <>
        <TrackHeadButton
          label={track.locked ? t('plugin.cut.timeline.unlockTrack') : t('plugin.cut.timeline.lockTrack')}
          active={Boolean(track.locked)}
          disabled={!canToggle}
          onToggle={() => toggleTrack(track, 'locked')}
        >
          {track.locked ? <Lock size={HEAD_ICON_H} /> : <LockOpen size={HEAD_ICON_H} />}
        </TrackHeadButton>
        <TrackHeadButton
          label={track.hidden ? t('plugin.cut.timeline.showTrack') : t('plugin.cut.timeline.hideTrack')}
          active={Boolean(track.hidden)}
          disabled={!canToggle}
          onToggle={() => toggleTrack(track, 'hidden')}
        >
          {track.hidden ? <EyeOff size={HEAD_ICON_H} /> : <Eye size={HEAD_ICON_H} />}
        </TrackHeadButton>
        {/* a track of pages has no sound to mute (its place is kept, so the heads line up) */}
        {track.role === 'mg' ? <span aria-hidden /> : <TrackHeadButton
          /* "original sound" is footage's own; a sound track is just muted */
          label={track.role === 'video'
            ? t(track.muted ? 'plugin.cut.timeline.unmuteTrack' : 'plugin.cut.timeline.muteTrack')
            : t(track.muted ? 'plugin.cut.timeline.unmuteSoundTrack' : 'plugin.cut.timeline.muteSoundTrack')}
          active={Boolean(track.muted)}
          disabled={!canToggle}
          onToggle={() => toggleTrack(track, 'muted')}
        >
          {/* heard or not: a speaker, or one crossed out */}
          {track.muted ? <VolumeX size={HEAD_ICON_H} /> : <Volume2 size={HEAD_ICON_H} />}
        </TrackHeadButton>}
        </> : null}
        {/* solo: Studio's playback only; a track of pages has no sound (its place is kept) */}
        {solo ? (track.role === 'mg' || track.docIndex == null ? <span aria-hidden /> : (
          <SoloButton on={solo.tracks.has(track.docIndex)} onToggle={(only) => solo.onToggle(track.docIndex!, only)} />
        )) : null}
        </>}
        {onResizeTrack && track.docIndex != null ? <TrackResizeHandle height={h} onResize={(height, done) => onResizeTrack(track, height, done)} /> : null}
      </div>
    );
    headElements.set(track.lane, { pose, node });
    return withLaneHeads(track, node);
  }), [tracks, t, laneOrder, onEditBlocks, onEditOps, startLaneReorder, toggleTrack, canToggleTrack, selectedLanes, openHeadMenu, chatTrack, targetLane, solo, onResizeTrack, nearFirst, nearLast, headElements, clipLanes, layers, headsCollapsed, colorFilterTrack, totalMs]);

  /* row backgrounds are fixed to the view and only follow vertical scroll; the clips move horizontally above them */
  const laneSkins = React.useMemo(() => tracks.map((track) => (
    <div
      key={track.lane}
      style={{
        marginTop: GAP,
        height: rowH(track),
        background: selectedLanes.has(track.lane) ? 'var(--tl-row-on)' : 'var(--tl-row)',
      }}
    />
  )), [tracks, selectedLanes]);

  /* thumbnails only within a screen either side of the view (BlockThumbs visiblePx), rounded to whole screens so the
     window changes, and clips rebuild, only every screen of scrolling */
  const screenPx = Math.max(1, view.width);
  /* The visual layers outside the scroller use its view's position relative to time zero. */
  const scrollLeft = view.left - coverInset;
  const screenIndex = Math.floor(Math.max(0, scrollLeft) / screenPx);
  const thumbWindow = React.useMemo(
    () => ({ from: (screenIndex - 1) * screenPx, to: (screenIndex + 2) * screenPx }),
    [screenIndex, screenPx],
  );
  // Reuse untouched clip elements while dragging. A pointer frame should update
  // the moved clips and landing guides, not every thumbnail and waveform.
  /* selection, marquee and the thumbnail window are not dependencies: they change how a few clips look, and those
     clips' pose changes with them (see `pose`); handlers read the selection from a ref */
  /** A press on a clip's edge or on a cut selects the clip (with its linked clips; ⌥ alone) unless it is selected. */
  const pickForTrim = React.useCallback((e: React.PointerEvent, block: TimelineBlock) => {
    if (e.button !== 0 || selectedRef.current.includes(block.id)) return;
    setSelected(withLinked([block.id], e.altKey));
  }, [setSelected, withLinked]);
  /* ── speed: Speed in the clip's right-click menu (or its key, R) turns the selected clips' edges into speed handles
     (lib/clip-speed), until Esc, a click anywhere else, Speed again or another selection ── */
  const selectedKey = selectionKey(selected);
  /** The selection the speed handles are on. */
  const [speedFor, setSpeedFor] = React.useState<string | null>(null);
  const speedOn = speedFor != null && speedFor === selectedKey;
  const speedOnRef = React.useRef(speedOn);
  speedOnRef.current = speedOn;
  React.useEffect(() => { if (speedFor != null && speedFor !== selectedKey) setSpeedFor(null); }, [speedFor, selectedKey]);
  const cancelDrag = drag.cancel;
  React.useEffect(() => {
    if (!speedOn) return undefined;
    /* before the timeline's own Esc (which clears the selection): this one ends the speed alone, and a handle pressed
       but not yet dragged with it. Not while a menu, a popover or a dialog is open: that Esc is theirs */
    const onKey = (e: KeyboardEvent) => {
      if (scrollRef.current?.closest('[inert]')) return;
      if (e.key !== 'Escape' || inHandRef.current || isTypingTarget(e.target) || inHostPanel(e.target)) return;
      if (document.querySelector('[data-popover-panel], [role="menu"], [role="listbox"], [role="dialog"]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      cancelDrag();
      setSpeedFor(null);
    };
    /* not a press in a menu (Speed there turns it off), nor the right-click that opens the clip's menu (which shows it
       on) */
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (scrollRef.current?.closest('[inert]') || el?.closest?.('[data-speed-handle], [data-work-mode], [role="menu"]')) return;
      if (e.button === 2 && el?.closest?.('[data-block-id]')) return;
      setSpeedFor(null);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [speedOn, cancelDrag]);

  /* ── the clip under the pointer: its fade handles and volume line show on it alone, selected or not ── */
  const [pointedBlock, setPointedBlock] = React.useState<string | null>(null);

  /* ── fades: the handles at each clip's ends that set them (lib/clip-fade) ── */
  const fadesRef = React.useRef(fades);
  fadesRef.current = fades;
  /** A fade handle in hand: the clips it sets (with those linked at the same edge), which edge, how long, whose. */
  const [fadeDrag, setFadeDrag] = React.useState<{ ids: readonly string[]; block: string; edge: FadeEdge; ms: number } | null>(null);
  /** A clip's fades as drawn: its own, or the one in hand. */
  const fadeOfBlock = React.useCallback((b: TimelineBlock): FadeMs => {
    const own = (b.clipId ? fades?.get(b.clipId) : undefined) ?? [0, 0];
    if (!fadeDrag || !fadeDrag.ids.includes(b.id)) return own;
    const len = b.endMs - b.startMs;
    return fadeDrag.edge === 'in' ? [Math.min(fadeDrag.ms, len - own[1]), own[1]] : [own[0], Math.min(fadeDrag.ms, len - own[0])];
  }, [fades, fadeDrag]);
  /**
   * A fade handle pressed: dragged inward the fade gets longer, on the frame grid, never past the other fade; on release
   * it is written for the clip and the clips linked to it whose same edge is there (⌥: it alone), in one step.
   */
  const startFade = React.useCallback((e: React.PointerEvent, block: TimelineBlock, edge: FadeEdge) => {
    e.stopPropagation();
    if (e.button !== 0 || !onEditOps || !block.clipId) return;
    e.preventDefault();
    pickForTrim(e, block);
    const blocks = tracks.flatMap((tr) => tr.blocks);
    const locked = new Set(tracks.filter((tr) => tr.locked).flatMap((tr) => tr.blocks.map((b) => b.id)));
    const at = (b: TimelineBlock) => (edge === 'in' ? b.startMs : b.endMs);
    const going = withLinked([block.id], e.altKey)
      .map((id) => blocks.find((b) => b.id === id))
      .filter((b): b is TimelineBlock => Boolean(b?.clipId && !locked.has(b.id) && Math.abs(at(b) - at(block)) <= 1));
    const fadeOf = (b: TimelineBlock): FadeMs => fadesRef.current?.get(b.clipId!) ?? [0, 0];
    const own = fadeOf(block);
    const other = edge === 'in' ? own[1] : own[0];
    const frame = frameMs(1, fps);
    let ms = edge === 'in' ? own[0] : own[1];
    const ids = going.map((b) => b.id);
    setFadeDrag({ ids, block: block.id, edge, ms });
    /* the dot sits a few px inside the clip's end: a hand that shakes on it must not set a fade that long */
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - e.clientX) < 3) return;
      moved = true;
      ms = fadeFromPointer(edge, dropMsAtClientX(ev.clientX), block, other, frame);
      setFadeDrag({ ids, block: block.id, edge, ms });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setFadeDrag(null);
      const asClip = (b: TimelineBlock) => ({ id: b.clipId!, startMs: b.startMs, endMs: b.endMs, fade: fadeOf(b) });
      const edits = fadeEdits(edge, ms, asClip(block), going.filter((b) => b.id !== block.id).map(asClip));
      if (edits.length) void onEditOps([{ op: 'props', edits }], 'plugin.cut.history.stepFade').then((err) => { if (err) setDropError(err); });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [onEditOps, pickForTrim, tracks, withLinked, fps, dropMsAtClientX]);

  /* ── volume: the line across the sound of the clip under the pointer, dragged up or down (lib/clip-volume) ── */
  /** The volume line in hand: whose, at what volume, and where along the clip the hand is (px), for its label. */
  const [volumeDrag, setVolumeDrag] = React.useState<{ block: string; volume: number; x: number } | null>(null);
  /**
   * The volume line pressed (`areaPx` the height of the sound it is across): it follows the hand up and down, and on
   * release the clip's volume is written as the inspector's would be, in one step.
   */
  const startVolume = React.useCallback((e: React.PointerEvent, block: TimelineBlock, areaPx: number) => {
    e.stopPropagation();
    if (e.button !== 0 || !onEditBlocks || !block.loc) return;
    e.preventDefault();
    pickForTrim(e, block);
    /* ⌘/⌥-click: a point of its volume over its time there, at the line's level (⌘ or ⌥, as editors
       use either) */
    if (e.metaKey || e.altKey || e.ctrlKey) { addKeyRef.current?.(e, block); return; }
    const left = (e.currentTarget.closest('[data-block-id]') ?? e.currentTarget).getBoundingClientRect().left;
    const from = volumeOf(block);
    const fromY = volumeLineY(from, areaPx);
    const startY = e.clientY;
    let volume = from;
    setVolumeDrag({ block: block.id, volume, x: e.clientX - left });
    const move = (ev: PointerEvent) => {
      volume = volumeAtLineY(fromY + ev.clientY - startY, areaPx);
      setVolumeDrag({ block: block.id, volume, x: ev.clientX - left });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setVolumeDrag(null);
      const edit = volumeEdit(block, volume);
      if (edit) void onEditBlocks([edit]).then((err) => { if (err) setDropError(err); });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [onEditBlocks, pickForTrim]);

  /* ── volume over time: the points on a clip's volume line (lib/clip-volume), each clip's from film.html ── */
  const volumeKeysRef = React.useRef(volumeKeys);
  volumeKeysRef.current = volumeKeys;
  /** A point picked (whose clip, which of film.html's points): ⌫ takes it away, Esc lets it go. */
  const [pickedKey, setPickedKey] = React.useState<{ block: string; i: number } | null>(null);
  const pickedKeyRef = React.useRef(pickedKey);
  pickedKeyRef.current = pickedKey;
  /** Points in hand: whose, as the hand has them now, and the label beside it (x: px along the clip). */
  const [keysDrag, setKeysDrag] = React.useState<{ block: string; keys: VolumeKeys; x: number; text: string } | null>(null);
  /** A clip's points as drawn: film.html's, or the ones in hand. */
  const keysOfBlock = React.useCallback((b: TimelineBlock): VolumeKeys | null => (
    keysDrag?.block === b.id ? keysDrag.keys : (b.clipId ? volumeKeys?.get(b.clipId) ?? null : null)
  ), [volumeKeys, keysDrag]);
  /** A clip's points written (null: none), in one step; `heard` its volume when the last goes. Whether it had any to write. */
  const writeKeys = React.useCallback((block: TimelineBlock, had: VolumeKeys | null, keys: VolumeKeys | null, heard?: number) => {
    const edits = volumeKeysEdits(block, had, keys, heard);
    if (!edits.length || !onEditBlocks) return false;
    void onEditBlocks(edits).then((err) => { if (err) setDropError(err); });
    return true;
  }, [onEditBlocks]);
  /** Where along a clip a pointer is: ms into it on the film, on the film's frames. */
  const keyMsAt = React.useCallback((clientX: number, el: Element, block: TimelineBlock) => {
    const left = el.getBoundingClientRect().left;
    const frame = frameMs(1, fps);
    const at = block.startMs + (clientX - left) / pxPerMs;
    const snapped = frame > 0 ? Math.round(at / frame) * frame : at;
    return Math.max(0, Math.min(block.endMs - block.startMs, snapped - block.startMs));
  }, [fps, pxPerMs]);
  /** A point added where the line was ⌘/⌥-clicked, at its level there; picked. */
  const addKey = React.useCallback((e: React.PointerEvent | React.MouseEvent, block: TimelineBlock) => {
    if (!block.clipId) return;
    const el = (e.currentTarget as Element).closest('[data-block-id]') ?? (e.currentTarget as Element);
    const had = volumeKeysRef.current?.get(block.clipId) ?? null;
    const ms = keyMsAt(e.clientX, el, block);
    const keys = withKeyAt(had, block, ms, keyLevelAt(clipKeys(had, block), ms), frameMs(1, fps));
    const s = keySec(block, ms);
    setPickedKey({ block: block.id, i: keys.findIndex(([x]) => x === s) });
    writeKeys(block, had, keys);
  }, [keyMsAt, writeKeys, fps]);
  const addKeyRef = React.useRef(addKey);
  addKeyRef.current = addKey;
  /**
   * A point pressed: picked; dragged, it follows the hand (its level up and down, its time along the clip between the
   * points beside it, on the film's frames), written on release in one step.
   */
  const startKey = React.useCallback((e: React.PointerEvent, block: TimelineBlock, i: number, areaPx: number) => {
    e.stopPropagation();
    if (e.button !== 0 || !onEditBlocks || !block.loc || !block.clipId) return;
    e.preventDefault();
    pickForTrim(e, block);
    setPickedKey({ block: block.id, i });
    const had = volumeKeysRef.current?.get(block.clipId);
    const from = had ? clipKeys(had, block).find((k) => k.i === i) : null;
    if (!had || !from) return;
    const el = (e.currentTarget as Element).closest('[data-block-id]') ?? (e.currentTarget as Element);
    const left = el.getBoundingClientRect().left;
    const volume = volumeOf(block);
    const per = volume > 0 ? volume : 1;
    const fromY = volumeLineY(volume * from.level, areaPx);
    const startX = e.clientX, startY = e.clientY;
    let keys: VolumeKeys = had;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 3) return;
      moved = true;
      const heard = volumeAtLineY(fromY + ev.clientY - startY, areaPx);
      keys = movedKey(had, block, i, keyMsAt(ev.clientX, el, block), heard / per);
      const now = clipKeys(keys, block).find((k) => k.i === i);
      setKeysDrag({ block: block.id, keys, x: ev.clientX - left,
        text: `${t('plugin.cut.inspector.gainDb')} ${volumeText(heard)}${now ? ` · ${formatTimecode(block.startMs + now.ms)}` : ''}` });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setKeysDrag(null);
      if (moved) writeKeys(block, had, keys);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [onEditBlocks, pickForTrim, keyMsAt, writeKeys, t]);
  /**
   * The line between two points pressed: ⌘/⌥, a point added there; else dragged up or down, both points (the first or
   * the last alone, before or after them) follow the hand, written on release in one step.
   */
  const startKeyLine = React.useCallback((e: React.PointerEvent, block: TimelineBlock, areaPx: number) => {
    e.stopPropagation();
    if (e.button !== 0 || !onEditBlocks || !block.loc || !block.clipId) return;
    e.preventDefault();
    pickForTrim(e, block);
    if (e.metaKey || e.altKey || e.ctrlKey) { addKey(e, block); return; }
    setPickedKey(null);
    const had = volumeKeysRef.current?.get(block.clipId);
    if (!had) return;
    const el = (e.currentTarget as Element).closest('[data-block-id]') ?? (e.currentTarget as Element);
    const left = el.getBoundingClientRect().left;
    const volume = volumeOf(block);
    const per = volume > 0 ? volume : 1;
    const ids = segmentKeys(clipKeys(had, block), (e.clientX - left) / pxPerMs);
    const fromY = new Map(ids.map((i) => [i, volumeLineY(volume * had[i]![1], areaPx)]));
    const startY = e.clientY;
    let keys: VolumeKeys = had;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientY - startY) < 2) return;
      moved = true;
      const heard = new Map(ids.map((i) => [i, volumeAtLineY(fromY.get(i)! + ev.clientY - startY, areaPx)]));
      keys = withLevels(had, new Map([...heard].map(([i, v]) => [i, v / per])));
      setKeysDrag({ block: block.id, keys, x: ev.clientX - left,
        text: `${t('plugin.cut.inspector.gainDb')} ${ids.map((i) => volumeText(heard.get(i)!)).join(' → ')}` });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setKeysDrag(null);
      if (moved) writeKeys(block, had, keys);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [onEditBlocks, pickForTrim, pxPerMs, addKey, writeKeys, t]);
  /** A clip's point taken away (its last: the clip keeps the level it had, as its volume). */
  const removeKey = React.useCallback((block: TimelineBlock, i: number) => {
    const had = block.clipId ? volumeKeysRef.current?.get(block.clipId) : null;
    if (!had?.[i]) return;
    const keys = withoutKey(had, i);
    writeKeys(block, had, keys, keys ? undefined : volumeOf(block) * had[i]![1]);
    setPickedKey(null);
  }, [writeKeys]);
  /** All of a clip's points taken away: it keeps the level heard at the playhead (its nearer end off it), as its volume. */
  const clearKeys = React.useCallback((block: TimelineBlock) => {
    const had = block.clipId ? volumeKeysRef.current?.get(block.clipId) : null;
    if (!had?.length) return;
    const ms = Math.max(0, Math.min(block.endMs - block.startMs, timeMsRef.current - block.startMs));
    writeKeys(block, had, null, volumeOf(block) * keyLevelAt(clipKeys(had, block), ms));
    setPickedKey(null);
  }, [writeKeys]);
  const removeKeyRef = React.useRef(removeKey);
  removeKeyRef.current = removeKey;
  /** The stretch after a point along its clip given a curve (its menu: Ease In, Ease Out, Ease, Linear), as a keyframe's is. */
  const curveKey = React.useCallback((block: TimelineBlock, i: number, curve: VolumeCurve) => {
    const had = block.clipId ? volumeKeysRef.current?.get(block.clipId) : null;
    if (!had?.[i]) return;
    writeKeys(block, had, withCurve(had, block, i, curve));
  }, [writeKeys]);
  /** A point copied (⌘C, or its menu): its level as heard and its curve, to be pasted at the playhead (⌘V). */
  const copiedVolumeRef = React.useRef<CopiedVolumeKey | null>(null);
  const copyKey = React.useCallback((block: TimelineBlock, i: number) => {
    const had = block.clipId ? volumeKeysRef.current?.get(block.clipId) : null;
    const copied = had ? copiedVolumeKey(had, block, i) : null;
    if (!copied) return;
    copiedVolumeRef.current = copied;
    keysCopiedRef.current = 'volume';
  }, []);
  /** The point copied pasted on a clip `ms` into it, picked; whether it could take it. */
  const pasteKey = React.useCallback((block: TimelineBlock, ms: number) => {
    const copied = copiedVolumeRef.current;
    if (!copied || !block.clipId) return false;
    const had = volumeKeysRef.current?.get(block.clipId) ?? null;
    const { keys, i } = pastedVolumeKey(had, block, ms, copied, frameMs(1, fps));
    if (!writeKeys(block, had, keys)) return false;
    setPickedKey({ block: block.id, i });
    return true;
  }, [writeKeys, fps]);
  const copyKeyRef = React.useRef(copyKey);
  copyKeyRef.current = copyKey;
  const pasteKeyRef = React.useRef(pasteKey);
  pasteKeyRef.current = pasteKey;
  /* a point picked lets go when its clip is no longer selected */
  React.useEffect(() => {
    if (pickedKey && !selected.includes(pickedKey.block)) setPickedKey(null);
  }, [selected, pickedKey]);

  /* ── a clip's keyframes on its bar (motionKeys): the moment picked, the one in hand, its menu ── */
  const motionKeysRef = React.useRef(motionKeys);
  motionKeysRef.current = motionKeys;
  const [pickedMotionKey, setPickedMotionKey] = React.useState<{ block: string; ms: number } | null>(null);
  const pickedMotionKeyRef = React.useRef(pickedMotionKey);
  /* the last ⌘C copied keyframes (a moment of a clip's, or a point of its volume), not clips: ⌘V pastes them at the
     playhead on the clip in hand */
  const keysCopiedRef = React.useRef<'motion' | 'volume' | null>(null);
  pickedMotionKeyRef.current = pickedMotionKey;
  /* one clip in hand: one block, or the two a transition cut a clip in, picked together (lib/whole-shot) */
  const oneInHand = React.useMemo(() => selected.length === 1 || (selected.length > 1 && Boolean(shotInHand(allBlocks.filter((b) => selectedIds.has(b.id))))), [selected, selectedIds, allBlocks]);
  const oneInHandRef = React.useRef(oneInHand);
  oneInHandRef.current = oneInHand;
  const [motionKeyDrag, setMotionKeyDrag] = React.useState<{ block: string; fromMs: number; toMs: number } | null>(null);
  const [motionKeyMenu, setMotionKeyMenu] = React.useState<{ x: number; y: number; block: TimelineBlock; ms: number } | null>(null);
  /* the moment picked lets go when its clip is no longer the one in hand, or anything else is pressed */
  React.useEffect(() => {
    if (pickedMotionKey && (!oneInHand || !selected.includes(pickedMotionKey.block))) setPickedMotionKey(null);
  }, [selected, oneInHand, pickedMotionKey]);
  React.useEffect(() => {
    if (!pickedMotionKey) return undefined;
    const press = (e: PointerEvent) => {
      const at = e.target as Element | null;
      if (at?.closest?.('[data-keyframe^="motion@"], [role="menu"]')) return;
      setPickedMotionKey(null);
    };
    window.addEventListener('pointerdown', press, true);
    return () => window.removeEventListener('pointerdown', press, true);
  }, [pickedMotionKey]);
  /**
   * A mark pressed: picked; let go where it was, the playhead goes there; dragged, every keyframe at that moment
   * follows the hand along the clip, on the film's frames, written on release in one step.
   */
  const startMotionKey = React.useCallback((e: React.PointerEvent, block: TimelineBlock, ms: number) => {
    e.stopPropagation();
    if (e.button !== 0 || !motionKeysRef.current) return;
    e.preventDefault();
    setPickedKey(null);
    setPickedMotionKey({ block: block.id, ms });
    const startX = e.clientX;
    const frame = frameMs(1, fps);
    const lenMs = block.endMs - block.startMs;
    let to = ms;
    let moved = false;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - startX) < 3) return;
      moved = true;
      const at = block.startMs + ms + (ev.clientX - startX) / pxPerMs;
      const snapped = frame > 0 ? Math.round(at / frame) * frame : at;
      to = Math.max(0, Math.min(lenMs, snapped - block.startMs));
      setMotionKeyDrag({ block: block.id, fromMs: ms, toMs: to });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setMotionKeyDrag(null);
      if (!moved) { onSeek(block.startMs + ms); return; }
      if (Math.abs(to - ms) < frame / 2) return;
      motionKeysRef.current?.move(block, ms, to);
      setPickedMotionKey({ block: block.id, ms: Math.round(to) });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [fps, pxPerMs, onSeek]);
  const motionKeyMenuItems = React.useMemo((): ContextMenuEntry[] => {
    const at = motionKeyMenu;
    const host = motionKeys;
    if (!at || !host) return [];
    const now = host.easeAt(at.block, at.ms);
    /* the curve from this moment to the next, by name (Ease In, Ease Out, Ease, Linear), the one it has ticked */
    const ease = (id: MotionKeyEase, label: string): ContextMenuItem => ({ id: `ease-${id}`, label: t(label), checked: now === id, onSelect: () => host.ease(at.block, at.ms, id) });
    return [
      ease('ease-in', 'plugin.cut.timeline.keyEaseIn'),
      ease('ease-out', 'plugin.cut.timeline.keyEaseOut'),
      ease('ease-in-out', 'plugin.cut.timeline.keyEaseEasy'),
      ease('linear', 'plugin.cut.timeline.keyEaseLinear'),
      { id: 'sep', separator: true },
      { id: 'copy', label: t('plugin.cut.timeline.keyCopy'), shortcut: keyHint('copy'), onSelect: () => { host.copy(at.block, at.ms); keysCopiedRef.current = 'motion'; } },
      { id: 'remove', label: t('plugin.cut.timeline.keyRemove'), shortcut: keyHint('remove'), onSelect: () => { host.remove(at.block, at.ms); setPickedMotionKey(null); } },
    ];
  }, [motionKeyMenu, motionKeys, t, keyHint]);

  /* the clip whose fade handles and volume line show: none while a box is drawn, clips are moved or trimmed, or a
     handle or line is in hand (its clip keeps its own until let go) */
  const hoveredBlock = marquee || drag.preview || fadeDrag || volumeDrag || keysDrag ? null : pointedBlock;

  /* ── transitions: a mark over each, picked, resized by its edges, deleted (lib/transitions) ── */
  /** A transition's edge in hand: how long it is now. */
  const [transitionDrag, setTransitionDrag] = React.useState<{ key: string; durationMs: number } | null>(null);
  const startTransitionResize = React.useCallback((e: React.PointerEvent, tr: FilmTransition, side: 'start' | 'end') => {
    e.stopPropagation();
    if (e.button !== 0 || !onTransition) return;
    e.preventDefault();
    onPickTransition?.(tr.key);
    const frame = frameMs(1, fps);
    const was = tr.endMs - tr.startMs;
    let durationMs = was;
    const dip = tr.kind === 'dip-black' || tr.kind === 'dip-white';
    const move = (ev: PointerEvent) => {
      const p = dropMsAtClientX(ev.clientX);
      const raw = dip ? 2 * Math.abs(p - tr.cutMs) : side === 'start' ? tr.endMs - p : p - tr.startMs;
      durationMs = Math.max(frame, Math.round(raw / frame) * frame);
      setTransitionDrag({ key: tr.key, durationMs });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      setTransitionDrag(null);
      if (Math.abs(durationMs - was) >= 1) void onTransition({ kind: 'resize', key: tr.key, durationMs }).then((err) => { if (err) setDropError(err); });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }, [onTransition, onPickTransition, fps, dropMsAtClientX]);

  /** Where a clip is drawn while a gesture or a drop changes it (null: where it is). */
  const placedOf = React.useCallback((id: string): { startMs: number; endMs: number; gone?: boolean } | null => {
    const live = drag.placedOf(id);
    if (live) return live;
    if (!assetHint?.ghosts.has(id)) return null;
    return assetHint.ghosts.get(id) ?? { startMs: 0, endMs: 0, gone: true };
  }, [drag.placedOf, assetHint]);
  /* A single arriving poster or thumbnail changes the pictures of its own clip. Keep the other
     visible clips, their handlers and waveforms even when the parent hands down a new index. */
  const clipElements = React.useMemo(() => new Map<string, {
    pose: string; strip: ReadonlyMap<number, string> | undefined; poster: string | undefined;
    node: React.ReactElement<React.HTMLAttributes<HTMLDivElement>>;
  }>(), [
    tracks, pxPerMs, waveUrl, mode, msAtClientX, bladeAtClientX, bladeAllAtClientX, hideBlade, onSplit, cfMarkers,
    t, openBlockMenu, onEditBlocks, collapseIfClick, selectOne, setSelected,
    drag.start, drag.can, withLinked, runSplit, pickForTrim, startFade, startVolume, startKey, startKeyLine, onEditOps,
  ]);
  const movingClips = drag.preview?.mode === 'move' && !drag.preview.landed;
  const floatingScrollLeft = movingClips ? scrollLeft : 0;
  const floatingScrollTop = movingClips ? scrollTopRef.current : 0;
  /* the keyframe of the clip in hand that the playhead is on, lit on its bar as an editor lights it: a string that
     changes only as the playhead lands on one or leaves it, so the bars are not drawn again as it plays */
  const headKey = React.useMemo(() => {
    if (selected.length !== 1) return null;
    const b = allBlocks.find((x) => x.id === selected[0]);
    if (!b?.keysMs?.length) return null;
    const half = frameMs(1, fps) / 2;
    const ms = b.keysMs.find((k) => Math.abs(timeMs - (b.startMs + k)) < half);
    return ms == null ? null : `${b.id}@${ms}`;
  }, [selected, allBlocks, timeMs, fps]);
  const { rows, floatingClips } = React.useMemo(() => {
    const floatingClips: React.ReactNode[] = [];
    /* Keep the original clip element mounted for pointer capture. Draw its contents above the track heads when it
       crosses the scroller's left edge. The landing stays in the scrollable timeline. */
    const floatOverHeads = (node: React.ReactElement<React.HTMLAttributes<HTMLDivElement>>, left: number, laneIndex: number) => {
      floatingClips.push(
        <div
          key={node.key}
          className={node.props.className}
          style={{
            ...node.props.style,
            left: headW + left - floatingScrollLeft,
            top: clipBandTop(tracks, laneIndex, padTop) + CLIP_INSET_Y - floatingScrollTop,
            filter: tracks[laneIndex]?.hidden ? 'grayscale(1)' : undefined,
          }}
        >
          {node.props.children}
        </div>,
      );
      return React.cloneElement(node, { style: { ...node.props.style, opacity: 0 } }, null);
    };
    /* the clips in hand — the dragged one and the selection moving with it — all float */
    const liftingIds = drag.preview
      ? new Set([drag.preview.id, ...drag.preview.moves.map((m) => m.id)])
      : null;
    const rows = tracks.map((track, laneIndex) => {
    const h = baseRowH(track);
    const stripH = track.colorStripH ?? 0;
    if (track.folded) return <div key={track.lane} aria-hidden style={{ marginTop: GAP, height: 0 }} />;
    const liftingHere = Boolean(liftingIds && track.blocks.some((b) => liftingIds.has(b.id)));
    /* a row far from the view keeps its place and its clips in hand, moving or selected (see rowsNear) */
    const near = laneIndex >= nearFirst && laneIndex <= nearLast;
    return (
      <div
        key={track.lane}
        className="relative"
        style={{
          marginTop: GAP,
          width: '100%',
          height: rowH(track),
          /* no background here: it would scroll with the content (see laneSkins) */
          filter: track.hidden ? 'grayscale(1)' : undefined,
          /* the row with a lifted clip goes on top, or the rows below would cover the floating clip */
          zIndex: liftingHere ? 50 : undefined,
        }}
        /* right-click on empty space: the track menu at this time (clips stop their own right-clicks) */
        onContextMenu={(e) => openLaneMenu(e, track.lane)}
      >
        {stripH > 0 && colorFilterTrack ? (
          <div data-color-filter-strip={track.lane} className="absolute inset-x-0" style={{ top: 0, height: stripH }}>
            <ColorLayerStrip colors={colorFilterTrack.timed} pxPerMs={pxPerMs} duration={totalMs} fps={fps} />
          </div>
        ) : null}
        <div className="absolute inset-x-0" style={{ top: stripH, height: h }}>
          {track.extra && layers ? <div className="absolute inset-x-0" style={{ top: h, height: track.extra }}>{layers.extraBody(track, pxPerMs)}</div>
            : track.extra && clipLanes ? <div className="absolute inset-x-0" style={{ top: h, height: track.extra }} data-clip-lanes="">{clipLanes.body(pxPerMs)}</div> : null}
          {track.blocks.map((block) => {
            /* while dragging, drawn where the preview says (film.html only updates after the write); a clip the edit
               takes out is drawn faint where it is */
            const clipHeight = h - 2 * CLIP_INSET_Y;
            if (block.tried === 'new') return null;
            if (block.generation) {
              const state = t(block.generation === 'running' ? 'plugin.cut.assetGeneration.running' : 'plugin.cut.assetGeneration.failed');
              return (
                <div key={block.id} data-generation-slot={block.generation}
                  className="pointer-events-none absolute z-[14] flex min-w-0 items-center gap-1.5 overflow-hidden rounded-[4px] border border-dashed bg-[var(--bg-field)] px-1.5 text-[10px] text-[var(--text-muted)]"
                  style={{ left: Math.round(block.startMs * pxPerMs), top: CLIP_INSET_Y, width: Math.max(16, Math.round((block.endMs - block.startMs) * pxPerMs)), height: clipHeight,
                    borderColor: block.generation === 'running' ? 'var(--accent)' : 'var(--border-strong)' }}
                  aria-label={`${state} · ${block.title}`}>
                  <span className="shrink-0 text-[var(--accent)]" aria-hidden>✦</span>
                  <span className="truncate">{state}</span>
                </div>
              );
            }
            const placed = placedOf(block.id);
            const gone = Boolean(placed?.gone);
            const live = placed && !gone ? placed : null;
            const startMs = live?.startMs ?? block.startMs;
            const endMs = live?.endMs ?? block.endMs;
            const lifting = Boolean(liftingIds?.has(block.id));
            const floating = lifting && drag.preview?.mode === 'move';
            const picked = ringed.has(block.id);
            /* the thumbnail window, cut to this clip: clips outside it get the same numbers and do not rebuild */
            const blockLeft = startMs * pxPerMs;
            const blockW = (endMs - startMs) * pxPerMs;
            /* Keep the cache key false for stationary clips, even when a move has no following map. */
            const overHeads = movingClips && blockLeft < floatingScrollLeft && (floating || Boolean(drag.preview?.following?.has(block.id)));
            const winFrom = overHeads ? 0 : Math.max(0, Math.min(blockW, thumbWindow.from - blockLeft));
            const winTo = Math.max(0, Math.min(blockW, thumbWindow.to - blockLeft));
            /* clips more than a screen out of view, or on a row far from it, are not drawn, except those in hand,
               moving or selected */
            const far = !near || (view.width > 0 && (blockLeft + blockW < thumbWindow.from || blockLeft > thumbWindow.to));
            if (far && !lifting && !live && !picked) {
              // Do not retain old strips after their clips leave the overscan window.
              clipElements.delete(block.id);
              return null;
            }
            /* `length`: the clip has no length (see TimelineBlock.noLength), and the film cannot be drawn until it has */
            const trouble = block.noLength ? 'length' : block.src ? mediaTrouble?.get(block.src) : undefined;
            /* a page that could not be drawn: why, in its title and on it */
            const failedWhy = trouble === 'failed' && block.src ? failedPages?.get(block.src) ?? '' : '';
            /* the app's chat: the clip of the pill hovered there, and this clip's numbers in the message being written */
            const key = { clipId: block.clipId, loc: block.loc };
            const chatLit = Boolean(chatClip && sameClip(chatClip, key));
            const chatNumbers = chatDraft ? draftNumbersOf(chatDraft, key) : [];
            /* its fades: as written, or as the handle in hand has them */
            const fade = fadeOfBlock(block);
            const fadeTip = fadeDrag?.block === block.id ? fadeDrag.edge : '';
            /* its volume: as written, or as the line in hand has it */
            const volumeTip = volumeDrag?.block === block.id ? volumeDrag : null;
            const volume = volumeTip ? volumeTip.volume : volumeOf(block);
            /* its volume over its time: its points, as written or as in hand, and the one picked */
            const keysTip = keysDrag?.block === block.id ? keysDrag : null;
            const keys = hasVolume(block) ? keysOfBlock(block) : null;
            const keyPicked = pickedKey?.block === block.id ? pickedKey.i : null;
            /* its keyframes' marks: on the clip under the pointer and the one in hand; pressed, dragged and given a menu
               on the one clip in hand */
            const motionTip = motionKeyDrag?.block === block.id ? motionKeyDrag : null;
            const motionPicked = pickedMotionKey?.block === block.id ? pickedMotionKey.ms : null;
            const marksLive = picked && oneInHand && Boolean(motionKeys && block.loc) && !track.locked && mode === 'select';
            /* Speed on: its edges change its speed instead of trimming it */
            const speeding = speedOn && picked && !track.locked && canChangeSpeed(block);
            /* its fade handles and volume line: on the clip under the pointer, and on the one whose handle or line is
               in hand until it is let go */
            const pointed = hoveredBlock === block.id || Boolean(fadeTip) || Boolean(volumeTip) || Boolean(keysTip);
            /* New captions open: whether the captions are made of it, and whether it is ticked */
            const captionMark = captionPick && block.clipId
              ? `${captionPick.lit.has(block.clipId) ? 'l' : ''}${captionPick.choosable.has(block.clipId) ? 'c' : ''}${captionPick.picked.has(block.clipId) ? 'p' : ''}` : '';
            const pickedAlone = picked && selected.length === 1;
            const pose = `${startMs}:${endMs}:${!!live}:${gone}:${lifting}:${floating ? drag.preview?.offsetY : ''}:${overHeads}:${picked}:${pickedAlone}:${Math.round(winFrom)}-${Math.round(winTo)}:${trouble ?? ''}:${failedWhy}:${chatLit}:${chatNumbers.join(',')}:${fade[0]}-${fade[1]}:${fadeTip}:${volume}:${volumeTip ? Math.round(volumeTip.x) : ''}:${keys ? JSON.stringify(keys) : ''}:${keyPicked ?? ''}:${keysTip ? `${Math.round(keysTip.x)}${keysTip.text}` : ''}:${speeding}:${pointed}:${block.words ?? ''}:${captionMark}:${!!block.reverse}:${marksLive}:${motionPicked ?? ''}:${motionTip ? motionTip.toMs : ''}:${headKey?.startsWith(`${block.id}@`) ? headKey : ''}`;
            /* on whole pixels: a fractional left and width blur the edges, and a cut between two clips is the key
               information. 1 px narrower: clips end to end must read as two; the gap is on the right so the start
               still lines up with the ruler */
            const left = Math.round(startMs * pxPerMs);
            const strip = clipThumbs.get(clipThumbId(block));
            const poster = block.src ? posters?.[block.src] : undefined;
            const cached = clipElements.get(block.id);
            if (cached?.pose === pose && cached.poster === poster && sameClipThumbs(cached.strip, strip)) {
              return overHeads ? floatOverHeads(cached.node, left, laneIndex) : cached.node;
            }
            const width = Math.max(2, Math.round(endMs * pxPerMs) - left - 1);
            /* a line of the library's words (a row of them, or one among other clips): drawn as a caption track is, its
               words, no pictures */
            const textRow = Boolean(track.text) || block.words != null;
            /* a sticker of the library: a block of its own color with its picture at its start, no filmstrip */
            const sticker = !textRow && isLibrarySticker(block.src);
            /* a filter or an effect of the library over the film: a block of its kind's color, its mark and name, no
               pictures (a filter's page is see-through, an effect's says nothing at a glance) */
            const laid = textRow || sticker ? null : isFilterLayer(block.src) ? 'filter' as const : isLibraryEffect(block.src) ? 'effect' as const : null;
            const color = block.label ? labelColor(block.label) : textRow ? 'var(--clip-text)' : sticker ? 'var(--clip-sticker)' : laid ? `var(--clip-${laid})`
              : block.kind === 'video' && block.src && filmSrcIsStill(block.src) ? 'var(--clip-image)' : block.color ?? KIND_COLOR[block.kind];
            const able = drag.can(block);
            const trimFromMs = block.inMs ?? Math.round((block.anchor?.trimFrom ?? 0) * 1000);
            /* thumbnails are keyed by the source's ms: a sped-up clip covers `speed` times as much source as film */
            const ownSpeed = block.speed && block.speed > 0 ? block.speed : 1;
            /* a speed in hand keeps the clip's source and changes its length: the same source, squeezed or spread */
            const speedLive = live && (drag.preview?.mode === 'speed-start' || drag.preview?.mode === 'speed-end')
              && Math.abs(endMs - startMs - (block.endMs - block.startMs)) >= 0.5;
            const thumbSpeed = speedLive ? ((block.endMs - block.startMs) * ownSpeed) / Math.max(1, endMs - startMs) : ownSpeed;
            /* A magnetic head trim closes up on release: its in point still follows the amount trimmed, even though
               its start has returned to the cut while the write is landing. */
            const headTrimMs = live && drag.preview?.mode === 'trim-start'
              ? (block.endMs - block.startMs) - (endMs - startMs) : null;
            const reverseIn = trimFromMs + (!speedLive && live && drag.preview?.mode === 'trim-end'
              ? ((block.endMs - block.startMs) - (endMs - startMs)) * ownSpeed : 0);
            const intoOrigin = block.reverse ? reverseIn : speedLive ? trimFromMs : headTrimMs != null ? trimFromMs + headTrimMs * thumbSpeed : thumbIntoOrigin({
              committedStart: block.startMs,
              committedEnd: block.endMs,
              visualStart: startMs,
              visualEnd: endMs,
              trimFromMs,
              speed: thumbSpeed,
            });
            /* the source under the clip as drawn, for its waveform: a left trim moves the in point, a speed does not */
            const waveInMs = block.reverse ? reverseIn : trimFromMs + (headTrimMs != null ? headTrimMs * ownSpeed : !speedLive && endMs === block.endMs ? (startMs - block.startMs) * ownSpeed : 0);
            const waveDurMs = (endMs - startMs) * thumbSpeed;
            /* a speed that changes: which ms of its file each moment of the clip as drawn shows */
            const bent = !block.curve ? null : speedLive ? { ...block, startMs, endMs, speed: thumbSpeed } : block;
            const bentFrom = speedLive ? 0 : headTrimMs ?? (endMs === block.endMs ? startMs - block.startMs : 0);
            const bentAt = bent ? (ms: number) => sourceMsAt(bent, ms) : undefined;
            /* a compound clip, or another timeline held as one (`nested`: the word its mark says) */
            const nested = compoundFolder(block.src) ? null : nestedWord?.(block) ?? null;
            const compound = Boolean(compoundFolder(block.src)) || nested !== null;
            const visual = block.kind === 'mg' || block.kind === 'video';
            const soundBand = compound ? Boolean(block.ownAudio) : block.kind === 'video' && !(block.src && filmSrcIsStill(block.src));
            /* Turned down is still a sound: keep its band and volume handle so silence can be turned up again. */
            const bandAudio = visual && !!block.ownAudio;
            const grade = visual && !textRow && !sticker && !laid ? cfMarkers.get(block.id) : undefined;
            // Reuse a silent video's empty band. Keep actual waveforms, thumbnails and the title above the footer.
            const room = clipHeight - INFO_H;
            const gradeSpace = grade ? Math.min(16, Math.max(8, room - 6 - (bandAudio ? 8 : 0))) : 0;
            const gradeBottom = Math.max(0, gradeSpace - 12);
            const soundBottom = bandAudio ? clipHeight - gradeSpace : clipHeight;
            const band = Math.max(AUDIO_BAND_H, Math.round(room * 0.3));
            const audioBandH = grade && bandAudio ? Math.min(band, Math.max(8, room - gradeSpace - 6)) : band;
            const pictureEnd = Math.min(clipHeight - gradeSpace, soundBottom - (soundBand ? audioBandH : 0));
            // On a manually collapsed picture track, put the title over the thumbnail to keep the waveform and footer separate.
            const thumbTop = grade && pictureEnd < INFO_H + 6 ? 0 : INFO_H;
            const previewH = Math.max(6, pictureEnd - thumbTop);
            /* where its sound starts: the top of a video's audio band, or of a sound's waveform (a page's or a still's
               picture, which has none). The volume line is across it */
            const soundTop = soundBand ? soundBottom - audioBandH : INFO_H;
            /* the fade handles: on the bottom of the picture (a video's, where its audio band starts; a page's or a
               still's, just inside the clip's bottom), or on the top of a sound's waveform */
            const fadeY = visual && gradeSpace ? pictureEnd - FADE_DOT_INSET : soundBand ? soundTop : visual ? clipHeight - FADE_DOT_INSET : INFO_H;
            /* the volume line: on the clip under the pointer, including silence, with nothing else on its edges */
            const volumeLine = pointed && !floating && !speeding && mode === 'select' && !track.locked && width > 18
              && Boolean(onEditBlocks && block.loc) && hasVolume(block) && (!visual || bandAudio) && !keys?.length;
            /* a clip with points: its line through them always, quiet on the clips not under the pointer, so a point
               is seen and aimed at before the pointer gets there (people, 2026-12-11: only seen while hovered, hard to
               hit); it takes the hand on the clip under the pointer alone (keyLive) */
            const keyLine = Boolean(keys?.length) && !floating && width > 18 && (!visual || bandAudio);
            /* its points as the waveform takes them: drawn as loud as each moment plays */
            const waveLevels = keyLine && keys ? { keys: clipKeys(keys, block), offsetMs: startMs - block.startMs, pxPerMs } : undefined;
            const keyLive = keyLine && pointed && !speeding && mode === 'select' && !track.locked && Boolean(onEditBlocks && block.loc);
            /* At silence/full scale the hit area must stay inside the clipped block, so the line can be grabbed. */
            const lineY = Math.max(soundTop + 4, Math.min(soundBottom - 4, soundTop + volumeLineY(volume, soundBottom - soundTop)));
            /* the labels of a drag go over the picture on a video, and down over the waveform on a sound */
            const tipUp = soundTop > clipHeight / 2;
            const fadeTipUp = fadeY > clipHeight / 2;
            /* A group selection needs only the frame on a tiny clip. Keep the full contents
               when it is picked alone. The frame and trim handles live outside the contents. */
            const compact = width <= COMPACT_W && !pickedAlone && !speeding && !lifting && !live && !chatLit && !trouble && !chatNumbers.length
              && !captionMark && !((pointed || picked) && block.keysMs?.length);
            const node = (
              <div
                key={block.id}
                /* data-* for automated UI checks: where a clip is drawn, whether a drag moved it */
                data-block-id={block.id}
                data-block-disabled={block.disabled ? '1' : undefined}
                data-block-kind={block.kind}
                data-block-title={block.title}
                data-can-move={able.move ? '1' : '0'}
                data-can-resize={able.resize ? '1' : '0'}
                data-media-trouble={trouble}
                data-chat-lit={chatLit ? '' : undefined}
                data-block-compact={compact ? '' : undefined}
                /* overflow is clipped on the inner box so the selection and trim handles can extend past it */
                className={`group/block absolute ${
                  lifting ? 'z-[12]' : picked || chatLit ? 'z-10' : live ? 'z-10' : ''
                }${compact ? 'rounded-[4px]' : ''}`}
                style={{
                  left,
                  top: CLIP_INSET_Y,
                  width,
                  height: clipHeight,
                  opacity: gone ? 0.25 : block.off ? 0.4 : 1,
                  /* drawn as one element: its own color, and under a video the shade of its audio band */
                  ...(compact ? { background: soundBand ? `linear-gradient(to top, rgba(0,0,0,0.22) ${audioBandH}px, transparent ${audioBandH}px), ${color}` : color } : null),
                  /* follows the pointer up and down: a lifted clip really leaves its row */
                  transform: floating
                    ? `translateY(${drag.preview?.offsetY ?? 0}px)`
                    : undefined,
                  /* always a pointer (a grab hand would promise a drag some clips cannot do); empty in split mode, where
                     .tl-blade on the scroller sets the blade and an inline cursor would override it */
                  cursor: track.locked ? 'default' : mode === 'split' ? undefined : floating ? 'grabbing' : 'pointer',
                }}
                title={trouble === 'failed' ? `${blockTitleOf(block)}\n${t('plugin.cut.timeline.pageFailedHint').replace('{why}', failedWhy)}`
                  : trouble ? `${blockTitleOf(block)}\n${t(trouble === 'length' ? 'plugin.cut.timeline.noLengthHint' : trouble === 'missing' ? 'plugin.cut.timeline.mediaMissingHint' : trouble === 'waiting' ? 'plugin.cut.timeline.mediaWaitingHint' : trouble === 'decode' ? 'plugin.cut.timeline.mediaCannotPlay' : 'plugin.cut.timeline.mediaReconnecting')}` : compound && onEnterCompound ? `${blockTitleOf(block)}\n${t(nested ? 'plugin.cut.timelines.openHint' : 'plugin.cut.timeline.compoundOpenHint')}` : blockTitleOf(block)}
                onDoubleClick={(e) => {
                  if (track.locked || mode === 'split') return;
                  /* a compound clip opens: its own film, edited as any (a breadcrumb leads back) */
                  if (onEnterCompound && compound) {
                    e.stopPropagation();
                    onEnterCompound(block);
                    return;
                  }
                  /* a layer (Motion) opens what it is made of, as its name double-clicked does */
                  if (layers?.open?.(block)) e.stopPropagation();
                }}
                onPointerDown={(e) => {
                  /* a click selects and does not move the playhead (only empty space seeks); stop it reaching the
                     empty-space handler, which would seek and clear the selection */
                  e.stopPropagation();
                  /* a right press does not change the selection (it comes before contextmenu; see openBlockMenu) */
                  if (e.button !== 0 || track.locked) return;
                  /* the clip's track is the targeted one */
                  if (track.docIndex != null) setTargetLane(track.lane);
                  const current = selectedRef.current;
                  const inGroup = current.includes(block.id);
                  /* the clip with the clips linked to it (⌥: it alone) */
                  const own = withLinked([block.id], e.altKey);
                  /* ⌘/Ctrl click toggles the clip (no drag); ⇧ click adds it and can drag the group */
                  if ((e.metaKey || e.ctrlKey) && mode !== 'split') {
                    e.preventDefault();
                    setSelected(inGroup ? current.filter((id) => !own.includes(id)) : [...new Set([...current, ...own])]);
                    return;
                  }
                  if (e.shiftKey && !e.altKey && !inGroup && mode !== 'split') {
                    const next = [...new Set([...current, ...own])];
                    setSelected(next);
                    if (able.move) drag.start(e, block, 'move', next);
                    return;
                  }
                  /* split mode: cut where clicked (the clips linked to it too), no need to move the playhead first */
                  if (mode === 'split') {
                    if (!inGroup) setSelected(own);
                    if (track.locked) return;
                    const aimed = bladeAimRef.current;
                    const playheadMs = timeMsRef.current;
                    const result = aimed && aimed.blockId === block.id && aimed.clientX === e.clientX && aimed.playheadMs === playheadMs
                      ? aimed.result
                      : bladeAtClientX(block.id, e.clientX, playheadMs);
                    /* ⇧: every track is cut there, even when the hovered clip itself is too short or near its end */
                    if (e.shiftKey) {
                      const at = result?.ms ?? bladeAllAtClientX(e.clientX, playheadMs)?.ms;
                      if (at == null) return;
                      hideBlade();
                      void runSplit(splitAllTargets(tracks, at), at);
                      return;
                    }
                    if (!result) return;
                    const at = result.ms;
                    hideBlade();
                    const cut = new Set(own);
                    void runSplit(tracks.flatMap((tr) => tr.blocks).filter((b) => cut.has(b.id)), at);
                    return;
                  }
                  /* ⌥-drag copies (this clip alone, or the group it is in); a ⌥-click picks this clip alone */
                  if (e.altKey) {
                    if (!inGroup) setSelected(withLinked([block.id]));
                    collapseIfClick(e, block.id, true);
                    if (able.move) drag.start(e, block, 'move', inGroup ? current : [block.id], true);
                    return;
                  }
                  if (!inGroup) setSelected(own);
                  /* in a group: select it alone or drag the group — known on release */
                  if (inGroup) collapseIfClick(e, block.id);
                  /* the 5 px threshold is in the drag, so click and drag are one gesture; the group is taken as selected
                     at this moment */
                  if (able.move) drag.start(e, block, 'move', inGroup ? current : own);
                }}
                onContextMenu={(e) => openBlockMenu(e, block)}
                onPointerEnter={() => { if (!scrubCleanup.current) { hoverBlockRef.current?.(block); setPointedBlock(block.id); } }}
                /* after a box or a drag the pointer may already be on it: the next move says so */
                onPointerMove={() => { if (!scrubCleanup.current) setPointedBlock(block.id); }}
                onPointerLeave={() => { hoverBlockRef.current?.(null); setPointedBlock((id) => (id === block.id ? null : id)); }}
              >
                {compact ? null : (
                <div
                  className="absolute inset-0 overflow-hidden rounded-[4px]"
                  style={{
                    background: color,
                    boxShadow: floating
                      ? '0 8px 18px rgba(0,0,0,0.32)'
                      : chatLit
                        ? CHAT_RING
                        : live
                          ? '0 2px 8px rgba(0,0,0,0.18)'
                          : undefined,
                  }}
                >
                {/* its keyframes, marked along its bar under its name, on the clip in hand (an editor's way: the others'
                    are not shown); on the one clip in hand they are pressed (the playhead goes there), dragged and given
                    a menu */}
                {(picked || motionTip) && block.keysMs?.length ? (
                  <div className="pointer-events-none absolute inset-x-0 z-[3]" style={{ top: INFO_H, height: Math.max(8, previewH) }} data-block-keys={block.keysMs.length}>
                    {block.keysMs.map((ms) => {
                      const at = motionTip && motionTip.fromMs === ms ? motionTip.toMs : ms;
                      /* lit: picked, in hand, or the one the playhead is on (as an editor lights it) */
                      const lit = motionPicked === ms || (motionTip?.fromMs === ms) || (!motionTip && headKey === `${block.id}@${ms}`);
                      return (
                        <span key={ms} data-keyframe={`motion@${ms}`} title={marksLive ? t('plugin.cut.timeline.keyHint') : undefined}
                          className={`absolute top-1/2 grid h-[18px] w-[18px] -translate-y-1/2 place-items-center ${marksLive ? 'pointer-events-auto cursor-pointer' : ''}`}
                          style={{ left: Math.round((at - (startMs - block.startMs)) * pxPerMs) - 9 }}
                          {...(marksLive ? {
                            onPointerDown: (e: React.PointerEvent) => startMotionKey(e, block, ms),
                            onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); e.stopPropagation(); setPickedMotionKey({ block: block.id, ms }); setMotionKeyMenu({ x: e.clientX, y: e.clientY, block, ms }); },
                          } : {})}>
                          <svg width={12} height={12} viewBox="0 0 12 12" aria-hidden data-keyframe-lit={lit ? '' : undefined}>
                            <path d="M6 1 11 6 6 11 1 6Z" fill={lit ? 'var(--accent)' : 'rgb(255 255 255 / 0.95)'} stroke={lit ? 'rgb(255 255 255 / 0.95)' : 'rgb(0 0 0 / 0.55)'} strokeWidth="1" strokeLinejoin="round" />
                          </svg>
                        </span>
                      );
                    })}
                  </div>
                ) : null}
                {/* info strip: name and length side by side (one statement), not at opposite ends of a wide clip; none on
                    a clip too narrow to show any of it (NAMELESS_W) */}
                {width > NAMELESS_W ? (
                <div
                  className="pointer-events-none absolute inset-x-0 top-0 flex items-center overflow-hidden px-1.5"
                  style={thumbTop === 0 ? { height: Math.min(INFO_H, pictureEnd), zIndex: 1, background: 'rgba(0,0,0,0.5)' }
                    : { height: textRow || sticker || laid ? '100%' : INFO_H }}
                >
                  {/* pinned to the left of the view so a clip wider than the screen still says what it is (pinLabels,
                      on scroll: scrolling rebuilds nothing) */}
                  <span className="flex min-w-0 origin-left items-center gap-1" data-pin={left} data-pin-max={width - 48} data-zoom-keep="">

                    {compound && width > 14 ? (
                      <span data-clip-compound={nested ? 'timeline' : ''} role="img" aria-label={nested ?? t('plugin.cut.timeline.compoundClip')} className="flex shrink-0 items-center gap-0.5 text-white/90">
                        {nested ? <Film size={12} /> : <Layers size={12} />}
                        {width >= 160 ? <span aria-hidden className="text-[10px] leading-none text-white/75">{nested ?? t('plugin.cut.timeline.compoundClip')}</span> : null}
                      </span>
                    ) : null}
                    {laid && width > 14 ? <span aria-hidden className="flex shrink-0 text-white/85"><CategoryIcon id={laid} on={false} size={12} /></span> : null}
                    {sticker && width > 14 ? (() => {
                      const shot = stickerShot(strip, poster);
                      return (
                        <span aria-hidden data-clip-sticker="" className="block shrink-0 rounded-[3px] bg-black/45 bg-contain bg-center bg-no-repeat"
                          style={{ width: Math.min(rowH(track) - 10, width - 8), height: rowH(track) - 10, ...(shot ? { backgroundImage: `url(${JSON.stringify(shot)})` } : {}) }} />
                      );
                    })() : null}
                    {/* its words are the film's captions' source (its transcript) */}
                    {block.src && transcribed?.has(block.src.replace(/#.*$/, '')) ? (
                      <span data-clip-transcribed="" role="img" aria-label={t('plugin.cut.timeline.hasTranscript')} className="flex shrink-0 text-white/90"><CcMark size={12} /></span>
                    ) : null}
                    {/* which of its file's sounds it plays, when the file holds several (film.html's #track=) */}
                    {block.stream && width > 28 ? (
                      <span data-clip-stream={block.stream}
                        title={(block.streams ? t('plugin.cut.timeline.streamOfTitle') : t('plugin.cut.timeline.streamTitle')).replace('{n}', String(block.stream)).replace('{m}', String(block.streams ?? ''))}
                        className="shrink-0 rounded-[3px] bg-black/35 px-1 text-[9px] font-semibold leading-[13px] tabular-nums text-white/90">
                        {width > 96 ? t('plugin.cut.timeline.streamChip').replace('{n}', String(block.stream)) : block.stream}
                      </span>
                    ) : null}
                    {renaming === block.id && block.clipId ? (() => {
                      /* its name typed in: Enter or leaving keeps it, Esc leaves it as it was; emptied, it is called by its file again */
                      const shown = block.named ? block.title : textRow ? block.words ?? block.title : libraryTitle(block) ?? block.title;
                      const clip = block.clipId;
                      const done = (value: string | null) => {
                        setRenaming(null);
                        const name = value?.trim() ?? null;
                        if (name == null || name === shown) return;
                        void onEditOps?.([{ op: 'props', edits: [{ clip, prop: 'name', value: name || null }] }] as never, 'plugin.cut.history.stepRename')
                          .then((why) => { if (why) setNotice(why); });
                      };
                      return (
                        <input autoFocus defaultValue={shown} data-clip-rename="" aria-label={t('plugin.cut.timeline.menuRename')} spellCheck={false}
                          onFocus={(e) => e.currentTarget.select()}
                          onPointerDown={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
                          onContextMenu={(e) => e.stopPropagation()}
                          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') done(e.currentTarget.value); else if (e.key === 'Escape') done(null); }}
                          onBlur={(e) => done(e.currentTarget.value)}
                          className={`of-rename pointer-events-auto [--name-lit:#3f638b] h-[14px] w-[140px] min-w-0 font-medium leading-none text-white ${textRow ? 'text-[11px]' : 'text-[10px]'}`} />
                      );
                    })() : (
                      <span className={`min-w-0 truncate font-medium leading-none text-white/90 ${textRow ? 'text-[11px]' : 'text-[10px]'}`}>
                        {block.named ? block.title : textRow ? block.words ?? block.title : libraryTitle(block) ?? block.title}
                      </span>
                    )}
                    {width > 64 && !textRow ? (
                      <span className="shrink-0 text-[10px] leading-none tabular-nums text-[var(--tl-clip-detail)]">
                        {block.noLength ? t('plugin.cut.timeline.noLength') : `${((endMs - startMs) / 1000).toFixed(endMs - startMs < 1000 ? 2 : 1)}s`}
                      </span>
                    ) : null}
                    {/* the speed handles on: the speed they set, as it is now */}
                    {speeding && width > 96 ? (
                      <span data-clip-speed="" className="shrink-0 text-[10px] font-medium leading-none tabular-nums text-white/90">
                        {speedText(roundSpeed(thumbSpeed))}
                      </span>
                    ) : null}
                  </span>
                </div>
                ) : null}
                {/* the file is not in the project any more: say so where the picture would be (an editor's "media offline") */}
                {trouble === 'missing' ? (
                  <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] flex items-center justify-center overflow-hidden bg-[#4a0d0d]" style={{ top: INFO_H }}>
                    {width > 64 ? <span className="truncate px-1 text-[11px] font-medium text-white/90">{t('plugin.cut.timeline.mediaMissing')}</span> : null}
                  </span>
                ) : null}
                {/* a page that could not be drawn (its film.ready failed): said where its picture would be, its reason in
                    its title, as a missing file is */}
                {trouble === 'failed' ? (
                  <span aria-hidden data-clip-page-failed="" className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] flex items-center justify-center overflow-hidden bg-[#4a0d0d]" style={{ top: INFO_H }}>
                    {width > 64 ? <span className="truncate px-1 text-[11px] font-medium text-white/90">{t('plugin.cut.timeline.pageFailed')}</span> : null}
                  </span>
                ) : null}
                {/* gone while an agent changes the film: on its way, so neutral stripes and a word, not an alarm */}
                {trouble === 'waiting' ? (
                  <span aria-hidden data-clip-waiting="" className="pointer-events-none absolute inset-x-0 bottom-0 z-[2] flex items-center justify-center overflow-hidden" style={{ top: INFO_H, background: 'repeating-linear-gradient(135deg, rgb(255 255 255 / .07) 0 6px, rgb(255 255 255 / .02) 6px 12px), #2a2a2a' }}>
                    {width > 64 ? <span className="truncate px-1 text-[11px] font-medium text-white/60">{t('plugin.cut.timeline.mediaWaiting')}</span> : null}
                  </span>
                ) : null}
                {/* preview band: thumbnails by the clip's own time (a move keeps them, a left trim seeks deeper).
                    Before thumbnails exist, one poster at the left — tiling it would fake a filmstrip. */}
                {strip?.size && visual && !textRow && !sticker && !laid && width > 8 ? (
                  <BlockThumbs
                    thumbs={strip}
                    startMs={bentAt ? bentFrom : intoOrigin}
                    endMs={bentAt ? bentFrom + endMs - startMs : intoOrigin + (endMs - startMs) * thumbSpeed}
                    pxPerMs={bentAt ? pxPerMs : pxPerMs / thumbSpeed}
                    sourceAt={bentAt}
                    topOffset={thumbTop}
                    height={previewH}
                    thumbWidthPx={THUMB_CELL_PX}
                    visiblePx={{ from: overHeads ? 0 : thumbWindow.from - left, to: thumbWindow.to - left }}
                    zoom={overHeads ? undefined : thumbZoom}
                    reverse={block.reverse && !bentAt}
                  />
                ) : poster && visual && !textRow && !sticker && !laid && width > 8 ? (
                  <span
                    aria-hidden
                    data-zoom-keep=""
                    className="pointer-events-none absolute left-0 origin-top-left opacity-90"
                    style={{
                      top: thumbTop,
                      height: previewH,
                      width: THUMB_CELL_PX,
                      backgroundImage: `url(${JSON.stringify(poster)})`,
                      backgroundSize: 'cover',
                      backgroundPosition: 'center',
                      backgroundRepeat: 'no-repeat',
                    }}
                  />
                ) : null}
                {/* audio band: a video's own sound, or an empty band so preview bands line up */}
                {soundBand ? (
                  <span
                    aria-hidden={!bandAudio}
                    data-audio-band={bandAudio ? 'on' : 'off'}
                    data-audio-muted={bandAudio && block.silent ? '1' : undefined}
                    className="absolute inset-x-0 bottom-0"
                    style={{
                      height: audioBandH,
                      bottom: clipHeight - soundBottom,
                      background: 'rgba(0,0,0,0.22)',
                    }}
                  >
                    {bandAudio && block.silent && width > 24 ? (
                      <span className="pointer-events-none absolute left-1 top-0 z-[1]" title={t('plugin.cut.timeline.menuMute')}>
                        <VolumeX size={10} />
                      </span>
                    ) : null}
                    {bandAudio && waveUrl && block.src && width > 8 ? (
                      <BlockWaveform
                        url={waveUrl(block.src)}
                        width={width}
                        height={audioBandH - 2}
                        color="var(--tl-wave-band)"
                        clipColor="var(--tl-wave-clip)"
                        /* as loud as it plays: the volume as written, or as the line in hand has it, and its points */
                        volume={volume}
                        levels={waveLevels}
                        visiblePx={{ from: winFrom, to: winTo }}
                        /* the source span under this block: film length × the clip's speed */
                        inMs={waveInMs}
                        durMs={waveDurMs}
                        reverse={block.reverse}
                        sourceAt={bentAt && ((part) => bentAt(bentFrom + part * (endMs - startMs)))}
                      />
                    ) : null}
                  </span>
                ) : null}
                {/* word cues (voice): to see whether a cut lands mid-word. Not snap targets (see snapTargetsFor);
                    not drawn when too dense. */}
                {block.cues?.length && width > 40 ? (
                  <span className="pointer-events-none absolute inset-x-0" style={{ top: INFO_H, bottom: 0 }}>
                    {cueTicks(block.cues, pxPerMs).map((c) => (
                      <span
                        key={c.tMs}
                        className="absolute top-0 bottom-0 w-px"
                        style={{ left: c.tMs * pxPerMs, background: 'rgba(255,255,255,0.4)' }}
                        title={c.word}
                      />
                    ))}
                  </span>
                ) : null}
                {/* sound clips' waveform (picture clips draw their sound in the audio band). In point and length
                    follow the preview, so a left trim moves the in point; a move does not. */}
                {!visual && waveUrl && block.src && width > 8 ? (
                  <BlockWaveform
                    url={waveUrl(block.src, block.stream)}
                    width={width}
                    height={Math.max(6, clipHeight - INFO_H - 2)}
                    color="var(--tl-wave)"
                    clipColor="var(--tl-wave-clip)"
                    volume={volume}
                    levels={waveLevels}
                    visiblePx={{ from: winFrom, to: winTo }}
                    inMs={waveInMs}
                    durMs={waveDurMs}
                    sourceAt={bentAt && ((part) => bentAt(bentFrom + part * (endMs - startMs)))}
                  />
                ) : null}
                </div>
                )}
                {grade && gradeSpace > 0 && block.clipId && colorFilterTrack ? (
                  <ShotMarker clipId={block.clipId} filters={grade} width={width} height={gradeSpace - gradeBottom} bottom={gradeBottom}
                    interactive={!track.locked && mode === 'select'}
                    onInspect={() => { setSelected([block.id]); colorFilterTrack.inspectShot(); }}
                    onMenu={e => {
                      if (grade.length === 1) cfOpenMenu(e, grade[0]!.filterId, block.clipId!);
                      else cfOpenList(e.currentTarget, block.clipId!);
                    }} />
                ) : null}
                {picked ? <SelectFrame width={width} speed={speeding} /> : null}
                {chatNumbers.length ? <ChatNumbers numbers={chatNumbers} /> : null}
                {/* handles on clips down to 6 px wide (short sounds zoomed out are often a dozen pixels), each never more
                    than a quarter of the clip: the middle half always takes the press that selects or moves it. Pressing
                    one selects the clip too (⌥: alone, and trims it alone) */}
                {able.resize && width > 6 && !floating ? (
                  <>
                    {able.move ? (
                      <TrimHandle
                        edge="start"
                        picked={picked}
                        hit={trimHit(width)}
                        speed={speeding}
                        title={speeding ? t('plugin.cut.timeline.speedHandle') : undefined}
                        onDown={(e) => { e.stopPropagation(); pickForTrim(e, block); drag.start(e, block, speeding ? 'speed-start' : 'trim-start'); }}
                      />
                    ) : null}
                    <TrimHandle
                      edge="end"
                      picked={picked}
                      hit={trimHit(width)}
                      speed={speeding}
                      title={speeding ? t('plugin.cut.timeline.speedHandle') : undefined}
                      onDown={(e) => { e.stopPropagation(); pickForTrim(e, block); drag.start(e, block, speeding ? 'speed-end' : 'trim-end'); }}
                    />
                  </>
                ) : null}
                {/* the volume line across its sound: a hairline (one device pixel), barely there until hovered; dragged up or
                    down (lib/clip-volume). Its grab, wider than it, leaves the trim handles their edges */}
                {volumeLine ? (
                  <span role="presentation" data-volume-line={volume}
                    title={`${t('plugin.cut.inspector.gainDb')} ${volumeText(volume)} · ${t('plugin.cut.timeline.volumeKeyHint')}`}
                    className="group/vol absolute z-[4] h-[7px] -translate-y-1/2 cursor-ns-resize"
                    style={{ top: lineY, left: trimHit(width), right: trimHit(width) }}
                    onPointerDown={(e) => startVolume(e, block, h - soundTop - (clipHeight - soundBottom))}
                  >
                    <span aria-hidden className={`pointer-events-none absolute top-[3px] h-px origin-top transition-opacity [@media(min-resolution:2dppx)]:scale-y-50 ${volumeTip ? 'opacity-60' : 'opacity-30 group-hover/vol:opacity-60'}`}
                      style={{ left: -trimHit(width), right: -trimHit(width), background: '#fff' }} />
                    {volumeTip ? (
                      <span className={`pointer-events-none absolute ${tipUp ? 'bottom-[8px]' : 'top-[8px]'} -translate-x-1/2 whitespace-nowrap rounded-[4px] px-1.5 py-[1px] text-[10.5px] font-medium leading-[15px] text-[var(--on-accent)] tabular-nums shadow-[0_1px_4px_rgba(0,0,0,.35)]`}
                        style={{ left: Math.max(36, Math.min(width - 36, volumeTip.x)) - trimHit(width), background: 'var(--accent)' }}>
                        {`${t('plugin.cut.inspector.gainDb')} ${volumeText(volume)}`}
                      </span>
                    ) : null}
                  </span>
                ) : null}
                {keyLine && keys ? (
                  <VolumeKeysLine keys={clipKeys(keys, block)} volume={volume} offsetMs={startMs - block.startMs} pxPerMs={pxPerMs} width={width}
                    top={soundTop} height={soundBottom - soundTop} edge={trimHit(width)} live={keyLive} picked={keyPicked} held={Boolean(keysTip)} selected={picked}
                    label={t('plugin.cut.timeline.volumeKeys')} hint={t('plugin.cut.timeline.volumeKeyHint')}
                    onKeyDown={(e, i) => startKey(e, block, i, soundBottom - soundTop)}
                    onLineDown={(e) => startKeyLine(e, block, soundBottom - soundTop)}
                    onKeyMenu={(e, i) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setPickedKey({ block: block.id, i });
                      setMenu({ x: e.clientX, y: e.clientY, blocks: [block], lane: null, atMs: msAtClientX(e.clientX), clicked: block, volumeKey: { block, i } });
                    }} />
                ) : null}
                {keysTip ? (
                  <span className={`pointer-events-none absolute z-[5] -translate-x-1/2 whitespace-nowrap rounded-[4px] px-1.5 py-[1px] text-[10.5px] font-medium leading-[15px] text-[var(--on-accent)] tabular-nums shadow-[0_1px_4px_rgba(0,0,0,.35)]`}
                    style={{ left: Math.max(60, Math.min(width - 60, keysTip.x)), ...(tipUp ? { bottom: clipHeight - soundTop + 4 } : { top: soundTop + 4 }), background: 'var(--accent)' }}
                    data-volume-keys-tip="">
                    {keysTip.text}
                  </span>
                ) : null}
                {/* fade handles on the clip under the pointer, a dot just inside each end, on the bottom of its picture or
                    the top of its waveform: dragged inward, the clip fades in or out, the dot where the fade ends
                    (lib/clip-fade) */}
                {pointed && onEditOps && block.clipId && !block.cue && !track.locked && width > 18 && !floating && mode === 'select' && !speeding ? (['in', 'out'] as const).map((edge) => {
                  const ms = edge === 'in' ? fade[0] : fade[1];
                  const x = fadeHandleX(edge, ms, width, pxPerMs, FADE_DOT_INSET);
                  const what = t(edge === 'in' ? 'plugin.cut.inspector.fadeIn' : 'plugin.cut.inspector.fadeOut');
                  return (
                    <span key={edge} role="presentation" data-fade-handle={edge}
                      title={t('plugin.cut.transitions.handle').replace('{what}', what).replace('{s}', (ms / 1000).toFixed(2))}
                      className="group/fade absolute z-[5] flex h-[13px] w-[13px] -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center"
                      style={{ left: x, top: fadeY }}
                      onPointerDown={(e) => startFade(e, block, edge)}
                    >
                      <span aria-hidden className={`pointer-events-none box-border rounded-full border-2 border-solid bg-black shadow-[0_0_2px_rgba(0,0,0,.5)] transition-transform ${fadeTip === edge ? 'scale-[1.25]' : 'group-hover/fade:scale-[1.25]'}`}
                        style={{ width: FADE_DOT, height: FADE_DOT, borderColor: '#fff' }} />
                      {fadeTip === edge ? (
                        <span className={`pointer-events-none absolute left-1/2 ${fadeTipUp ? 'bottom-[14px]' : 'top-[14px]'} -translate-x-1/2 whitespace-nowrap rounded-[4px] px-1.5 py-[1px] text-[10.5px] font-medium leading-[15px] text-[var(--on-accent)] tabular-nums shadow-[0_1px_4px_rgba(0,0,0,.35)]`}
                          style={{ background: 'var(--accent)' }}>
                          {t('plugin.cut.transitions.fadeTip').replace('{what}', what).replace('{s}', (ms / 1000).toFixed(2))}
                        </span>
                      ) : null}
                    </span>
                  );
                }) : null}
                {/* New captions open: the clips its captions are made of framed, a tick on those it may take or leave */}
                {captionPick && block.clipId && captionPick.lit.has(block.clipId) ? (
                  <span aria-hidden data-caption-lit="" className="pointer-events-none absolute inset-0 z-[6] rounded-[4px] shadow-[inset_0_0_0_2px_var(--accent)]" />
                ) : null}
                {!track.locked && captionPick && block.clipId && captionPick.choosable.has(block.clipId) && width > 22 ? (
                  <button type="button" role="checkbox" aria-checked={captionPick.picked.has(block.clipId)} data-caption-tick=""
                    aria-label={t('plugin.cut.timeline.captionTick')} title={t('plugin.cut.timeline.captionTick')}
                    className={`absolute right-1 top-[3px] z-[7] grid h-[14px] w-[14px] place-items-center rounded-[3px] ${captionPick.picked.has(block.clipId) ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'bg-black/45 shadow-[inset_0_0_0_1.5px_rgba(255,255,255,.85)] hover:bg-black/60'}`}
                    onPointerDown={(e) => { e.stopPropagation(); }}
                    onClick={(e) => { e.stopPropagation(); captionPick.toggle(block.clipId!); }}>
                    {captionPick.picked.has(block.clipId) ? <Check size={10} strokeWidth={3} /> : null}
                  </button>
                ) : null}
              </div>
            );
            clipElements.set(block.id, { pose, strip, poster, node });
            return overHeads ? floatOverHeads(node, left, laneIndex) : node;
          })}
        {/* something of the Library tried on the film: where it would go */}
        {track.triedAt || track.blocks.some((b) => b.tried) ? <TriedOnTimeline track={track} pxPerMs={pxPerMs} top={CLIP_INSET_Y} height={h - 2 * CLIP_INSET_Y} /> : null}
        {/* the transitions drawn on this row: over the frames they blend (under the clip's name), a shade with the
            transition's own shape (a dissolve's ramp, a dip's V, a crossfade's two curves), picked by a click, resized by
            its edges, its name at a zoom it fits */}
        {near && (transitions ?? []).filter((tr) => track.blocks.some((b) => b.clipId === tr.on)).map((tr) => {
          const span = transitionDrag?.key === tr.key ? transitionSpan(tr, transitionDrag.durationMs) : tr;
          const x = Math.round(span.startMs * pxPerMs);
          const w = Math.max(8, Math.round(span.endMs * pxPerMs) - x);
          const on = pickedTransition === tr.key;
          const len = ((span.endMs - span.startMs) / 1000).toFixed(2);
          const name = tr.label ?? t(`plugin.cut.transitions.${tr.kind}`);
          const top = CLIP_INSET_Y + INFO_H;
          const height = Math.max(8, h - 2 * CLIP_INSET_Y - INFO_H);
          return (
            <div key={`tr:${tr.key}`} role="button" tabIndex={-1} data-transition={tr.kind} data-transition-picked={on ? '1' : '0'}
              title={t('plugin.cut.transitions.mark').replace('{kind}', name).replace('{s}', len)}
              className="group/tr absolute z-[13] flex items-center justify-center overflow-hidden rounded-b-[4px] text-[10px] font-medium leading-none"
              style={{
                left: x, width: w, top, height,
                background: on ? 'color-mix(in srgb, var(--accent) 30%, rgba(10,12,16,.45))' : 'rgba(10,12,16,.42)',
                boxShadow: on ? 'inset 0 0 0 1.5px var(--accent)' : 'inset 0 0 0 1px rgba(255,255,255,.22)',
                color: '#fff',
                cursor: 'pointer',
              }}
              onPointerDown={(e) => { e.stopPropagation(); if (e.button !== 0 || track.locked) return; setSelected([]); onPickTransition?.(tr.key); }}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (track.locked) return;
                onPickTransition?.(tr.key);
                setMenu({ x: e.clientX, y: e.clientY, blocks: [], lane: track.lane, atMs: tr.cutMs, transition: tr });
              }}
            >
              {/* its shape: how the pictures (or sounds) go from one to the other over it */}
              <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full opacity-80 transition-opacity group-hover/tr:opacity-100" viewBox="0 0 100 100" preserveAspectRatio="none">
                {tr.kind === 'crossfade' ? (
                  <>
                    <path d="M0 96 C35 30 65 6 100 4" stroke="currentColor" strokeWidth="1.25" vectorEffect="non-scaling-stroke" fill="none" />
                    <path d="M0 4 C35 6 65 30 100 96" stroke="currentColor" strokeOpacity="0.6" strokeWidth="1.25" vectorEffect="non-scaling-stroke" fill="none" />
                  </>
                ) : tr.kind === 'dip-black' || tr.kind === 'dip-white' ? (
                  <>
                    <path d="M0 4 L50 96 L100 4 L100 100 L0 100 Z" fill={tr.kind === 'dip-white' ? '#fff' : '#000'} fillOpacity={tr.kind === 'dip-white' ? 0.3 : 0.45} />
                    <path d="M0 4 L50 96 L100 4" stroke="currentColor" strokeWidth="1.25" vectorEffect="non-scaling-stroke" fill="none" />
                  </>
                ) : (
                  <>
                    <path d="M0 96 L100 4 L100 100 L0 100 Z" fill="currentColor" fillOpacity="0.14" />
                    <path d="M0 96 L100 4" stroke="currentColor" strokeWidth="1.25" vectorEffect="non-scaling-stroke" fill="none" />
                  </>
                )}
              </svg>
              {w > 96 && height > 22 ? (
                <span className="relative max-w-full truncate rounded-[3px] bg-[rgba(10,12,16,.72)] px-1.5 py-[3px]">{name} · {Number(len)}s</span>
              ) : null}
              {!track.locked && onTransition ? (['start', 'end'] as const).map((side) => (
                <span key={side} role="presentation" data-transition-edge={side}
                  className="absolute inset-y-0 flex w-[6px] cursor-ew-resize justify-center"
                  style={side === 'start' ? { left: 0 } : { right: 0 }}
                  onPointerDown={(e) => startTransitionResize(e, tr, side)}>
                  <span aria-hidden className={`my-[3px] w-[2px] rounded-full bg-white transition-opacity ${on ? 'opacity-90' : 'opacity-0 group-hover/tr:opacity-70'}`} />
                </span>
              )) : null}
            </div>
          );
        })}
        {/* the gap picked on this track (on its first row): ⌫ closes it, its menu works on it; nothing is drawn, only its
            place is kept (for automated UI checks) */}
        {near && gap && track.docIndex === gap.track && track.index === 1 ? (
          <div
            data-gap=""
            aria-hidden
            className="pointer-events-none absolute inset-y-[2px]"
            style={{
              left: Math.round(gap.startMs * pxPerMs),
              width: Math.max(2, Math.round(gap.endMs * pxPerMs) - Math.round(gap.startMs * pxPerMs) - 1),
            }}
          />
        ) : null}
        {near ? trackOverlay?.(track, pxPerMs, commitPlayhead) : null}
        {near && track.locked ? (
          <div
            className="pointer-events-none absolute inset-0 z-[20]"
            style={{
              backgroundImage:
                'repeating-linear-gradient(-45deg, transparent, transparent 5px, color-mix(in srgb, var(--accent) 16%, transparent) 5px, color-mix(in srgb, var(--accent) 16%, transparent) 10px)',
            }}
          />
        ) : null}
        </div>
      </div>
    );
    });
    return { rows, floatingClips };
  }, [
    tracks, trackPx, pxPerMs, ringed, selected, drag, waveUrl, mode, msAtClientX, bladeAtClientX, bladeAllAtClientX, hideBlade, onSplit, clipThumbs, posters, mediaTrouble, failedPages, t, libraryTitle,
    openBlockMenu, openLaneMenu, onEditBlocks, collapseIfClick, selectOne, setSelected, clipElements, thumbWindow, thumbZoom, view.width,
    chatClip, chatDraft, placedOf, pickForTrim, gap, withLinked, runSplit, trackOverlay, commitPlayhead,
    fadeOfBlock, fadeDrag, startFade, volumeDrag, startVolume, keysOfBlock, keysDrag, pickedKey, startKey, startKeyLine, transitions, transitionDrag, pickedTransition, onPickTransition, onTransition, startTransitionResize,
    nearFirst, nearLast, speedOn, hoveredBlock, clipLanes, layers, onEnterCompound, nestedWord, snap, allBlocks, onSeek, totalMs, transcribed, captionPick,
    movingClips, floatingScrollLeft, floatingScrollTop, headW, padTop, oneInHand, pickedMotionKey, motionKeyDrag, startMotionKey, motionKeys, headKey,
    colorFilterTrack, cfMarkers, cfOpenList, cfOpenMenu,
  ]);

  const tickMarks = React.useMemo(() => ticks.map(({ ms, label }) => {
    return (
      <span
        key={ms}
        data-zoom-keep=""
        className={`absolute top-1 origin-left select-none border-l tabular-nums ${
          label ? 'h-[11px] pl-[3px] text-[10px] leading-[11px]' : 'h-[5px]'
        }`}
        style={{
          left: ms * pxPerMs,
          borderColor: label ? 'color-mix(in srgb, var(--text-muted) 65%, transparent)' : TL.tick,
          color: label ? 'color-mix(in srgb, var(--text-muted) 82%, transparent)' : undefined,
        }}
      >
        {label ? formatRulerLabel(ms, fps) : null}
      </span>
    );
  }), [ticks, pxPerMs, fps]);

  const rulerMs = scrubMs ?? markerDragMs ?? parkedMs ?? timeMs;
  const playheadX = rulerMs * pxPerMs;
  const beyond = (scrubMs != null || parkedMs != null) && rulerMs > totalMs && !prefs.magnet;
  const shownRange = rangeDraft ?? range ?? null;

  /**
   * What release will look like — for a media-pane drop and for moving clips (the floating clip is not the landing).
   *   · `slot`: a shaded background for an existing clip, or a filled preview for a library asset, on the target row;
   *   · `line`: an insert line between rows — a new track opens here (no slot: it could only be drawn on a neighbor).
   * Drawn only where it can land (`droppable`); for a group one slot per clip, and none if slots overlap.
   */
  const landings = React.useMemo((): DropLanding[] => {
    if (assetHint) {
      if (assetHint.newTrack) {
        return [{
          type: 'line',
          startMs: assetHint.startMs,
          endMs: assetHint.endMs,
          top: laneBoundaryY(tracks, assetHint.laneIndex, padTop),
        }];
      }
      const top = clipBandTop(tracks, assetHint.laneIndex, padTop);
      /* Match the clip band of the row it lands on. */
      const row = tracks[assetHint.laneIndex];
      const height = row ? baseRowH(row) : ownTrackHeight({ kind: laneKindForHint(assetHint.blockKind) });
      const insert = { type: 'insert' as const, startMs: assetHint.startMs, endMs: assetHint.startMs, top, height };
      if (assetHint.anchored && assetHint.editMode === 'insert' && !assetHint.error) return [insert];
      return [{
        type: 'slot',
        startMs: assetHint.startMs,
        endMs: assetHint.endMs,
        title: assetHint.title,
        color: assetHint.look === 'text' ? 'var(--clip-text)' : assetHint.look === 'sticker' ? 'var(--clip-sticker)' : KIND_COLOR[assetHint.blockKind],
        top,
        height,
        refused: Boolean(assetHint.error),
      }, ...(assetHint.editMode === 'insert' && !assetHint.error && onEditOps ? [insert] : [])];
    }
    const p = drag.preview;
    /* after release the preview only holds the place (DragPreview.landed); where it cannot land, nothing */
    if (!p || p.mode !== 'move' || p.landed || !p.droppable) return [];
    if (p.dropTarget && p.dropTarget.zone !== 'above' && p.dropTarget.zone !== 'below') {
      const { block, laneIndex, zone } = p.dropTarget;
      const row = tracks[laneIndex];
      if (!row) return [];
      const top = clipBandTop(tracks, laneIndex, padTop);
      const height = baseRowH(row);
      if (zone === 'replace') return [{ type: 'replace', startMs: block.startMs, endMs: block.endMs, top, height }];
      const at = zone === 'before' ? block.startMs : block.endMs;
      return [{ type: 'insert', startMs: at, endMs: at, top, height }];
    }
    const landById = new Map<string, { startMs: number; endMs: number }>();
    landById.set(p.id, { startMs: p.landStartMs, endMs: p.landEndMs });
    for (const m of p.landMoves) landById.set(m.id, { startMs: m.startMs, endMs: m.endMs });
    const followById = new Map<string, { startMs: number; endMs: number }>();
    followById.set(p.id, { startMs: p.startMs, endMs: p.endMs });
    for (const m of p.moves) followById.set(m.id, { startMs: m.startMs, endMs: m.endMs });
    const out: DropLanding[] = [];
    for (const [id, land] of landById) {
      const home = tracks.findIndex((tr) => tr.blocks.some((b) => b.id === id));
      const block = allBlocks.find((b) => b.id === id);
      if (!block || home < 0) continue;
      /* a spot that is taken: the new track the move opens above it */
      const opens = p.opens.get(id);
      const at = opens != null
        ? moveLandingLane({ action: 'insert', at: opens }, tracks, home)
        : p.laneDelta
        ? { laneIndex: home + p.laneDelta, newTrack: false }
        : moveLandingLane(id === p.id ? p.drop : { action: 'stay' }, tracks, home);
      /* the floating clip already sits at its own row and time: a slot there would just double it */
      const follow = followById.get(id);
      if (follow && !at.newTrack && at.laneIndex === home && Math.abs(p.offsetY) < 1
        && Math.abs(follow.startMs - land.startMs) < 1) continue;
      out.push(landingForClip(block, land.startMs, land.endMs, at, tracks, padTop));
    }
    /* two slots on the same row and time = it cannot land here: none */
    for (let i = 0; i < out.length; i += 1) {
      for (let j = i + 1; j < out.length; j += 1) {
        if (landingSlotsOverlap(out[i]!, out[j]!)) return [];
      }
    }
    /* an insert: the point it goes in at, on the row it lands on */
    if (p.insertAtMs != null) {
      const home = tracks.findIndex((tr) => tr.blocks.some((b) => b.id === p.id));
      const at = moveLandingLane(p.laneDelta ? { action: 'stay' } : p.drop, tracks, home + p.laneDelta);
      const row = tracks[at.laneIndex];
      if (row && !at.newTrack) {
        out.push({ type: 'insert', startMs: p.insertAtMs, endMs: p.insertAtMs, top: trackSlotTop(tracks, at.laneIndex, padTop), height: rowH(row) });
      }
    }
    return out;
  }, [allBlocks, assetHint, drag.preview, padTop, tracks, onEditOps]);

  /* the snap guide when snapped (to an edge, zero, a marker or the playhead) and landing right there (useBlockDrag
     landsFlush): over the playhead too, so the person sees it caught */
  const snapGuideMs = drag.preview?.snappedTo ? drag.preview.snappedTo.ms : (assetHint?.snapGuideMs ?? applyCutMs ?? null);

  /** The selected clips, in timeline order. */
  const selectedBlocks = React.useMemo(
    () => allBlocks.filter((b) => selectedIds.has(b.id)),
    [selectedIds, allBlocks],
  );

  const canOpenRangeMenu = playable && Boolean(onMarkRange || onRangeFromClips || range);
  const timeRangeItem = React.useCallback((atMs: number): ContextMenuEntry | null => {
    if (!canOpenRangeMenu) return null;
    const at = Math.max(0, Math.min(totalMs, atMs));
    const submenu: ContextMenuEntry[] = [];
    if (onMarkRange) {
      submenu.push(
        { id: 'mark-in', label: t('plugin.cut.settings.shortcuts.actions.mark-in'), icon: <ArrowRightToLine size={14} />, shortcut: keyHint('mark-in'), onSelect: () => onMarkRange('in', at) },
        { id: 'mark-out', label: t('plugin.cut.settings.shortcuts.actions.mark-out'), icon: <ArrowLeftToLine size={14} />, shortcut: keyHint('mark-out'), onSelect: () => onMarkRange('out', at) },
      );
    }
    if (onRangeFromClips) {
      submenu.push({ id: 'range-clip', label: t('plugin.cut.settings.shortcuts.actions.range-clip'), icon: <SquareDashed size={14} />, shortcut: keyHint('range-clip'),
        disabled: !selectedBlocks.length, hint: t('plugin.cut.clipAttrs.selectFirst'), onSelect: onRangeFromClips });
    }
    if (range && (onExportRange || onPlayRange || onRangeChange)) {
      if (submenu.length) submenu.push({ id: 'range-actions-sep', separator: true });
      if (onExportRange) submenu.push({ id: 'export-range', label: t('plugin.cut.timeline.menuExportRange'), icon: <Upload size={14} />, shortcut: keyHint('export'), onSelect: onExportRange });
      if (onPlayRange) submenu.push({ id: 'play-range', label: t('plugin.cut.timeline.menuPlayRange'), icon: <Play size={14} />, shortcut: keyHint('play-range'), onSelect: () => onPlayRange(range) });
      if (onRangeChange) submenu.push({ id: 'clear-range', label: t('plugin.cut.timeline.menuClearRange'), icon: <X size={14} />, shortcut: keyHint('clear-range'), onSelect: () => onRangeChange(null) });
    }
    return submenu.length ? { id: 'time-range', label: t('plugin.cut.timeline.menuTimeRange'), icon: <SquareDashed size={14} />, submenu } : null;
  }, [canOpenRangeMenu, totalMs, onMarkRange, t, keyHint, onRangeFromClips, selectedBlocks.length, range, onExportRange, onPlayRange, onRangeChange]);

  const rulerItems = (atMs: number): ContextMenuEntry[] => {
    const own = withSkimming(rulerMenu?.(atMs) ?? []);
    const timeRange = timeRangeItem(atMs);
    if (!timeRange) return own;
    return own.length ? [timeRange, { id: 'range-sep', separator: true }, ...own] : [timeRange];
  };

  /**
   * Ripple trim to the playhead (Q / W): `start` takes the head of the clip off up to the playhead, `end` its tail
   * from it, and what follows on its track closes up (with linkage, what rides on the main track along). On the clips
   * given, else the selected ones the playhead is inside, else the main track's under it, else the one
   * under it on the targeted track, else the topmost under it; the clips linked to them go along. After Q the
   * playhead goes to the clip's start, where what was under it now is.
   */
  const rippleTrimToPlayhead = React.useCallback((edge: 'start' | 'end', given?: readonly TimelineBlock[]) => {
    const atMs = timeMsRef.current;
    const lockedRow = (b: TimelineBlock) => tracks.some((tr) => tr.locked && tr.blocks.some((x) => x.id === b.id));
    const inside = (b: TimelineBlock) => Boolean(b.clipId) && !lockedRow(b) && atMs > b.startMs + TOUCH_MS && atMs < b.endMs - TOUCH_MS;
    const all = tracks.flatMap((tr) => tr.blocks);
    const onMain = tracks.filter((tr) => tr.docIndex != null && tr.docIndex === mainDoc).flatMap((tr) => tr.blocks);
    const onTarget = tracks.filter((tr) => tr.lane === targetLaneRef.current).flatMap((tr) => tr.blocks);
    const lead = (given ?? all.filter((b) => selectedRef.current.includes(b.id))).find(inside)
      ?? onMain.find(inside) ?? onTarget.find(inside) ?? all.find(inside);
    if (!lead?.clipId) return;
    const ids = [lead.clipId, ...linkedIds(modelRef.current, [lead.clipId]).filter((id) => id !== lead.clipId)];
    const plan = planRippleTrimTo(modelRef.current, ids, edge, atMs, switchesOf(prefsRef.current));
    const start = plan?.placed.get(lead.clipId)?.startMs;
    /* after a head trim the playhead goes to where the clip starts now: a cue's start moves with its words */
    void runPlan(plan, `history.stepRippleTrimmed|${lead.clipId}`).then((done) => { if (done && edge === 'start') onSeek(start ?? lead.startMs); });
  }, [tracks, mainDoc, runPlan, onSeek]);

  /** Link clips (one `data-link`), or unlink them. */
  const linkBlocks = React.useCallback((blocks: readonly TimelineBlock[]) => {
    const ids = blocks.flatMap((b) => (b.clipId ? [b.clipId] : []));
    void runPlan({ ops: planLink(modelRef.current, ids), placed: new Map(), shortMs: 0 }, `history.stepLinked|${ids.slice(0, 2).join(', ')}`);
  }, [runPlan]);
  const unlinkBlocks = React.useCallback((blocks: readonly TimelineBlock[]) => {
    const ids = blocks.flatMap((b) => (b.clipId ? [b.clipId] : []));
    void runPlan({ ops: planUnlink(modelRef.current, ids), placed: new Map(), shortMs: 0 }, `history.stepUnlinked|${ids.slice(0, 2).join(', ')}`);
  }, [runPlan]);

  const selectSide = React.useCallback((dir: -1 | 1) => {
    setMode('select');
    setSelected(sideTargets(tracks, timeMsRef.current, dir).map((b) => b.id));
  }, [tracks, setSelected]);

  /* the commands keys bound outside call (see TimelineProps.commandsRef) */
  React.useEffect(() => {
    if (!commandsRef) return undefined;
    const picked = () => {
      const ids = new Set(selectedRef.current);
      return allBlocks.filter((b) => ids.has(b.id));
    };
    commandsRef.current = {
      rippleTrimStart: () => rippleTrimToPlayhead('start'),
      rippleTrimEnd: () => rippleTrimToPlayhead('end'),
      closeGap,
      link: () => linkBlocks(picked()),
      unlink: () => unlinkBlocks(picked()),
      selectSide,
      toggleMagnet: () => togglePref('magnet'),
      toggleSnap: () => togglePref('snap'),
      toggleLinkage: () => togglePref('linkage'),
      toggleSkimming,
      takeSkim,
      split: () => {
        const atMs = activeSkim() ?? timeMsRef.current;
        const found = splitTargets(tracks, selectedRef.current, atMs, targetLaneRef.current);
        /* the clips linked to them too (runSplit leaves out those the playhead is not inside) */
        const ids = new Set(withLinked(found.map((b) => b.id)));
        if (found.length) void runSplit(allBlocks.filter((b) => ids.has(b.id)), atMs);
      },
      splitAll: () => {
        const atMs = activeSkim() ?? timeMsRef.current;
        void runSplit(splitAllTargets(tracks, atMs), atMs);
      },
      cut: () => {
        const clips = picked().filter((b) => b.loc);
        if (!clips.length) return;
        keysCopiedRef.current = null;
        onCopy?.(clips);
        void magnetRemove(clips);
      },
      nudge: (frames) => {
        const ids = picked().flatMap((b) => (b.clipId ? [b.clipId] : []));
        if (!ids.length) return;
        const plan = planNudge(modelRef.current, ids, frames, switchesOf(prefsRef.current));
        if (plan) void runPlan(plan, 'plugin.cut.history.stepMove');
      },
      overwriteTrack: (dir) => {
        if (inHandRef.current) return;
        const clips = picked();
        if (!clips.length) return;
        const ids = clips.flatMap((clip) => clip.loc && clip.clipId && !clip.noLength ? [clip.clipId] : []);
        const plan = ids.length === clips.length ? planOverwriteTrack(modelRef.current, tracks, ids, dir) : null;
        if (plan) void runPlan(plan, dir < 0 ? 'plugin.cut.settings.shortcuts.actions.overwrite-track-up' : 'plugin.cut.settings.shortcuts.actions.overwrite-track-down');
        else setNotice(t(dir < 0 ? 'plugin.cut.timeline.overwriteUpUnavailable' : 'plugin.cut.timeline.overwriteDownUnavailable'));
      },
      zoomFit: () => zoomToStable(ZOOM_DEFAULT, { scroll: 0 }),
      zoom: (action) => { zoomKeyRef.current(action); },
      target: () => tracks.find((tr) => tr.lane === targetLaneRef.current)?.docIndex ?? null,
      rename: (blockId) => { if (onEditOps) setRenaming(blockId); },
      speedHandles: () => {
        if (!onEditOps) return;
        if (speedOnRef.current) { setSpeedFor(null); return; }
        if (selectedRef.current.length) {
          /* as the menu's entry: on if any selected clip has a speed (the others keep trimming), else why not */
          if (picked().some((b) => b.clipId && canChangeSpeed(b))) setSpeedFor(selectionKey(selectedRef.current));
          else setNotice(t('plugin.cut.timeline.speedNone'));
          return;
        }
        const lead = speedTarget(tracks, timeMsRef.current, targetLaneRef.current);
        if (!lead) { setNotice(t('plugin.cut.timeline.speedPick')); return; }
        const ids = withLinked([lead.id]);
        setSelected(ids);
        setSpeedFor(selectionKey(ids));
      },
    };
    return () => { commandsRef.current = null; };
  }, [commandsRef, tracks, allBlocks, selectSide, rippleTrimToPlayhead, closeGap, linkBlocks, unlinkBlocks, togglePref, toggleSkimming, activeSkim, takeSkim, withLinked, setSelected, runSplit, onCopy, magnetRemove, runPlan, zoomToStable, onEditOps, t]);

  /** A fade's entry for a clip's edge: put there at its default length, in one step. */
  const transitionEntries = React.useCallback((cut: CutRef, kinds: readonly TransitionKind[]): ContextMenuEntry[] => kinds.map((kind) => ({
    id: `tr-${kind}-${cut.a ?? ''}-${cut.b ?? ''}`,
    label: t(`plugin.cut.transitions.${kind}`),
    icon: <Blend size={14} />,
    onSelect: () => { void onTransition?.({ kind: 'add', type: kind, cut }).then((err) => { if (err) setDropError(err); }); },
  })), [t, onTransition]);

  /**
   * The context menu's items — all actions that exist elsewhere (split, copy, paste, delete). Items that cannot run
   * stay in place, disabled, with the reason (`hint`): an item that is "Delete" one time and "Copy" the next cannot be
   * learned.
   */
  const menuItems = React.useMemo((): ContextMenuEntry[] => {
    if (!menu) return [];
    if (menu.headControls) {
      const track = tracks.find((tr) => tr.lane === menu.lane);
      return track ? trackControls(track) : [];
    }
    if (menu.head) return headEntries(menu.head);
    /* a point of a clip's volume over its time: as a keyframe's (motionKeyMenuItems), the curve after it by name (Ease
       In, Ease Out, Ease, Linear), the one it has ticked; copying it, taking it away */
    if (menu.volumeKey) {
      const { block, i } = menu.volumeKey;
      const had = block.clipId ? volumeKeysRef.current?.get(block.clipId) : null;
      const now = had?.[i] ? curveAfter(had, block, i) : null;
      const ease = (id: VolumeCurve, label: string): ContextMenuItem => ({ id: `volume-key-ease-${id}`, label: t(label), checked: now === id, onSelect: () => curveKey(block, i, id) });
      return [
        ease('ease-in', 'plugin.cut.timeline.keyEaseIn'),
        ease('ease-out', 'plugin.cut.timeline.keyEaseOut'),
        ease('ease-in-out', 'plugin.cut.timeline.keyEaseEasy'),
        ease('linear', 'plugin.cut.timeline.keyEaseLinear'),
        { id: 'volume-key-sep', separator: true },
        { id: 'volume-key-copy', label: t('plugin.cut.timeline.keyCopy'), shortcut: keyHint('copy'), onSelect: () => copyKey(block, i) },
        { id: 'volume-key-remove', label: t('plugin.cut.timeline.keyRemove'), shortcut: keyHint('remove'), onSelect: () => removeKey(block, i) },
      ];
    }
    /* a transition's mark (one the film has; none is put on from a menu: an agent writes transitions): taking it away */
    if (menu.transition) {
      const there = menu.transition;
      return [{
        id: 'tr-remove', label: t('plugin.cut.transitions.remove'), icon: <Trash2 size={14} />, danger: true, shortcut: keyHint('remove'),
        onSelect: () => { void onTransition?.({ kind: 'remove', key: there.key }).then((err) => { if (err) setDropError(err); }); onPickTransition?.(null); },
      }];
    }
    const picked = menu.blocks;
    /* one clip, or one clip with the clips linked to it: the entries about a single clip are about the one clicked */
    const one = picked.length === 1 ? picked[0]!
      : menu.clicked && withLinked([menu.clicked.id]).length === picked.length ? menu.clicked : null;

    /* empty track space: paste here; in a gap, close it */
    if (!picked.length) {
      const laneLocked = Boolean(tracks.find((tr) => tr.lane === menu.lane)?.locked);
      const entries: ContextMenuEntry[] = [];
      const finishEntries = () => {
        const items = withTrackOrganizer(entries);
        const timeRange = timeRangeItem(menu.atMs);
        if (timeRange) {
          if (items.length) items.push({ id: 'range-sep', separator: true });
          items.push(timeRange);
        }
        const result = withSkimming(items);
        if (emptyMenuItem) {
          if (result.length) result.push({ id: 'empty-extra-sep', separator: true });
          result.push(emptyMenuItem);
        }
        if (filmMenuItem) {
          if (result.length) result.push({ id: 'film-sep', separator: true });
          result.push(filmMenuItem);
        }
        return result;
      };
      /* a caption track: a caption put in here (its words typed in the inspector) */
      const captionRow = tracks.find((tr) => tr.lane === menu.lane)?.captions;
      if (captionRow && onAddCaption) {
        const at = menu.atMs;
        entries.push({ id: 'add-caption', label: t('plugin.cut.captionTrack.addHere'), icon: <Plus size={14} />, disabled: laneLocked, onSelect: () => { void onAddCaption(captionRow.src, at).then((err) => { if (err) setDropError(err); }); } });
        return finishEntries();
      }
      if (onPaste && menu.lane) {
        entries.push({
          id: 'paste',
          label: t('plugin.cut.timeline.menuPaste'),
          icon: <ClipboardPaste size={14} />,
          shortcut: keyHint('paste'),
          disabled: !onPaste || !hasClipboard || !menu.lane || laneLocked,
          hint: laneLocked ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.menuPasteEmpty'),
          onSelect: () => { if (menu.lane) void onPaste?.({ lane: menu.lane, pointed: true }, menu.atMs); },
        });
      }
      if (menu.gap && onEditOps) {
        const found = menu.gap;
        entries.push({
          id: 'close-gap',
          label: t('plugin.cut.timeline.menuCloseGap'),
          icon: <BetweenHorizontalStart size={14} />,
          shortcut: keyHint('remove'),
          onSelect: () => closeGapOn(found),
        });
      }
      /* every gap on this track closed at once */
      const row = tracks.find((tr) => tr.lane === menu.lane);
      if (onEditOps && row?.docIndex != null && !laneLocked && gapsOf(modelRef.current, row.docIndex).length) {
        const doc = row.docIndex;
        entries.push({
          id: 'close-gaps',
          label: t('plugin.cut.timeline.menuCloseGaps'),
          icon: <BetweenHorizontalStart size={14} />,
          onSelect: () => { void runPlan(planCloseTrackGaps(modelRef.current, doc, switchesOf(prefsRef.current)), 'plugin.cut.history.stepGapsClosed'); },
        });
      }
      return finishEntries();
    }

    const pickedLocked = picked.some((b) => (
      tracks.some((tr) => tr.locked && tr.blocks.some((row) => row.id === b.id))
    ));
    const nowMs = timeMsRef.current;
    const spans = (b: TimelineBlock) => nowMs > b.startMs + MIN_BLOCK_MS && nowMs < b.endMs - MIN_BLOCK_MS;
    const canSplit = Boolean(onSplit && !pickedLocked && picked.some((b) => (b.loc || b.cue) && spans(b)));
    const out: ContextMenuEntry[] = [];
    const extra = blockMenuExtra?.(picked, menu.clicked) ?? [];
    if (extra.length) out.push(...extra, { id: 'extra-sep', separator: true });

    if (one && onSplit) {
      out.push({
        id: 'split',
        label: t('plugin.cut.timeline.menuSplitHere'),
        icon: <SplitGlyph size={14} />,
        shortcut: keyHint('split'),
        disabled: !canSplit,
        /* disabled for one reason only: the playhead is not over this clip */
        hint: t('plugin.cut.timeline.menuSplitOutside'),
        onSelect: () => { void runSplit(picked); },
      });
    }
    /* ripple trims to the playhead (Q / W): off the head up to it, or off the tail from it, closing up */
    if (one && onEditOps && one.clipId) {
      const under = spans(one) && !pickedLocked;
      out.push({
        id: 'ripple-start',
        label: t('plugin.cut.timeline.menuRippleStart'),
        icon: <ArrowLeftToLine size={14} />,
        shortcut: keyHint('ripple-start'),
        disabled: !under,
        hint: pickedLocked ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.menuSplitOutside'),
        onSelect: () => { rippleTrimToPlayhead('start', [one]); },
      }, {
        id: 'ripple-end',
        label: t('plugin.cut.timeline.menuRippleEnd'),
        icon: <ArrowRightToLine size={14} />,
        shortcut: keyHint('ripple-end'),
        disabled: !under,
        hint: pickedLocked ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.menuSplitOutside'),
        onSelect: () => { rippleTrimToPlayhead('end', [one]); },
      });
    }
    if (onEditOps && !pickedLocked && picked.length > 1) {
      const trim = planTrimSubframeOverlaps(modelRef.current, picked.flatMap((b) => b.kind === 'video' && b.clipId ? [b.clipId] : []));
      if (trim.ops.length) out.push({
        id: 'trim-subframe-overlaps', label: t('plugin.cut.timeline.menuTrimSubframeOverlaps'), icon: <SplitGlyph size={14} />,
        onSelect: () => { void runPlan(trim, 'plugin.cut.history.stepSubframeOverlapsTrimmed'); },
      });
    }
    /* the gaps after the picked clips filled, each running on to the next one (captions read through a pause) */
    const fill = onEditOps && picked.length ? planFillGaps(modelRef.current, picked.flatMap((b) => (b.clipId ? [b.clipId] : []))) : null;
    if (fill?.ops.length) {
      out.push({
        id: 'fill-gaps', label: t('plugin.cut.timeline.menuFillGaps'), icon: <ArrowRightFromLine size={14} />,
        onSelect: () => { void runPlan(fill, 'plugin.cut.history.stepGapsFilled'); },
      });
    }
    /* its speed by its edges (lib/clip-speed): on, the edge handles change the speed instead of trimming (R, as
       TimelineCommands speedHandles) */
    if (onEditOps && picked.some((b) => b.clipId)) {
      const speedable = picked.some((b) => b.clipId && canChangeSpeed(b));
      out.push({
        id: 'speed', label: t('plugin.cut.timeline.speed'), icon: <Gauge size={14} />, shortcut: keyHint('speed-handles'), checked: speedOn,
        disabled: pickedLocked || !speedable, hint: pickedLocked ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.speedNone'),
        onSelect: () => setSpeedFor(speedOn ? null : selectedKey),
      });
    }
    /* clips that go together: link them, or take them apart */
    if (onEditOps) {
      const ids = picked.flatMap((b) => (b.clipId ? [b.clipId] : []));
      const linkOps = planLink(modelRef.current, ids);
      const unlinkOps = planUnlink(modelRef.current, ids);
      if (linkOps.length && ids.length > 1) {
        out.push({
          id: 'link', label: t('plugin.cut.timeline.menuLink'), icon: <Link2 size={14} />, disabled: pickedLocked, hint: t('plugin.cut.timeline.trackLocked'),
          onSelect: () => { linkBlocks(picked); },
        });
      }
      if (unlinkOps.length) {
        out.push({
          id: 'unlink', label: t('plugin.cut.timeline.menuUnlink'), icon: <Link2Off size={14} />, disabled: pickedLocked, hint: t('plugin.cut.timeline.trackLocked'),
          onSelect: () => { unlinkBlocks(picked); },
        });
      }
    }
    /* the picked clips as one compound clip (a film of their own), and one taken apart */
    const placed = picked.filter((b) => b.clipId && b.loc && parseFilmDocLoc(b.loc) != null);
    if (onCompound && placed.length && placed.length === picked.length) {
      out.push({
        id: 'compound', label: t('plugin.cut.timeline.menuCompound'), icon: <Layers size={14} />, shortcut: keyHint('compound'),
        disabled: pickedLocked, hint: t('plugin.cut.timeline.trackLocked'), onSelect: () => { onCompound(placed); },
      });
    }
    if (one && onUncompound && compoundFolder(one.src)) {
      out.push({
        id: 'uncompound', label: t('plugin.cut.timeline.menuUncompound'), icon: <Layers size={14} />, shortcut: keyHint('uncompound'),
        disabled: pickedLocked, hint: t('plugin.cut.timeline.trackLocked'), onSelect: () => { onUncompound(one); },
      });
    }
    /* the videos' sounds onto tracks of their own: their pictures and sounds edited apart from then on */
    if (onDetachAudio && picked.some(canDetachAudio)) {
      const heard = picked.filter(hasSoundToDetach);
      out.push({
        id: 'detach-audio',
        label: t('plugin.cut.timeline.menuDetachAudio'),
        icon: <Waves size={14} />,
        disabled: !heard.length || pickedLocked,
        hint: pickedLocked ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.menuDetachAudioNone'),
        onSelect: () => { void onDetachAudio(heard); },
      });
    }
    /* a recording's other sounds (the microphone and the computer's sound kept apart): each a sound clip under it */
    const streamy = picked.filter((b) => b.streamsMissing?.length);
    if (onAddStreams && streamy.length) {
      const n = streamy.reduce((sum, b) => sum + b.streamsMissing!.length, 0);
      out.push({
        id: 'add-streams',
        label: t('plugin.cut.timeline.menuAddStreams').replace('{n}', String(n)),
        icon: <Waves size={14} />,
        disabled: pickedLocked,
        hint: t('plugin.cut.timeline.trackLocked'),
        onSelect: () => { void onAddStreams(streamy); },
      });
    }
    const enableEdits = toggleClipEdits(picked);
    if (onEditBlocks && enableEdits.length) {
      const enable = enableEdits[0]!.value === null;
      out.push({
        id: 'toggle-clip', label: t(enable ? 'plugin.cut.timeline.menuEnableClip' : 'plugin.cut.timeline.menuDisableClip'),
        icon: enable ? <Eye size={14} /> : <EyeOff size={14} />, shortcut: keyHint('toggle-clip'),
        disabled: pickedLocked, hint: t('plugin.cut.timeline.trackLocked'),
        onSelect: () => { void onEditBlocks(enableEdits); },
      });
    }
    /* a color to tell clips apart by at a glance (#574): film.html's `data-label`, each picked clip marked or cleared */
    const labelable = picked.filter((b) => b.loc && parseFilmDocLoc(b.loc) != null);
    if (onEditBlocks && labelable.length) {
      const first = labelable[0]!.label ?? null;
      const shared = labelable.every((b) => (b.label ?? null) === first) ? first : undefined;
      const mark = (label: ClipLabel | null) => () => {
        const edits = labelClipEdits(labelable, label);
        if (edits.length) void onEditBlocks(edits);
      };
      out.push({
        id: 'label', label: t('plugin.cut.timeline.menuLabel'), icon: <Tag size={14} />,
        disabled: pickedLocked, hint: t('plugin.cut.timeline.trackLocked'),
        submenu: [
          ...CLIP_LABELS.map((label) => ({ id: `label-${label}`, label: t(`plugin.cut.timeline.label_${label}`), icon: <LabelSwatch label={label} />, checked: shared === label, onSelect: mark(label) })),
          { id: 'label-sep', separator: true as const },
          { id: 'label-none', label: t('plugin.cut.timeline.labelNone'), checked: shared === null, disabled: shared === null, hint: t('plugin.cut.timeline.labelNoneHint'), onSelect: mark(null) },
        ],
      });
    }
    /* a clip's own sound: film.html's `volume` 0 is silent; unmuted it plays as is (the inspector sets a level) */
    const sounding = picked.filter((b) => b.loc && parseFilmDocLoc(b.loc) != null
      && (b.kind === 'voice' || b.kind === 'sfx' || b.kind === 'music' || Boolean(b.ownAudio)));
    if (onEditBlocks && sounding.length) {
      const allSilent = sounding.every((b) => b.silent);
      out.push({
        id: 'mute', label: t(allSilent ? 'plugin.cut.timeline.menuUnmute' : 'plugin.cut.timeline.menuMute'), icon: allSilent ? <Volume2 size={14} /> : <VolumeX size={14} />,
        disabled: pickedLocked, hint: t('plugin.cut.timeline.trackLocked'),
        onSelect: () => { void onEditBlocks(sounding.map((b) => ({ loc: b.loc!, prop: 'volume', value: allSilent ? null : 0 }))); },
      });
    }
    /* its volume over its time: all its points taken away, the level at the playhead kept */
    if (one?.clipId && volumeKeysRef.current?.get(one.clipId)?.length && hasVolume(one)) {
      out.push({ id: 'volume-keys-clear', label: t('plugin.cut.timeline.volumeKeysClear'), disabled: pickedLocked, hint: t('plugin.cut.timeline.trackLocked'),
        onSelect: () => clearKeys(one) });
    }
    /* fades at the clip's start and end (lib/transitions) */
    if (one && onTransition && one.clipId && !pickedLocked) {
      const row = tracks.find((tr) => tr.blocks.some((b) => b.id === one.id));
      const at = (ms: number) => (row?.docIndex != null ? cutNear(modelRef.current, row.docIndex, ms, 1) : null);
      const start = at(one.startMs), end = at(one.endMs);
      const startCut: CutRef = { a: start?.b === one.clipId ? start.a : null, b: one.clipId };
      const endCut: CutRef = { a: one.clipId, b: end?.a === one.clipId ? end.b : null };
      out.push(
        { id: 'tr-sep-1', separator: true },
        ...transitionEntries(startCut, ['fade-in']),
        ...transitionEntries(endCut, ['fade-out']),
        { id: 'tr-sep-2', separator: true },
      );
    }
    /* a clip whose file went away: point it at the file again (found by name in the project, or a new one) */
    if (one?.src && onRelink && mediaTrouble?.get(one.src) === 'missing') {
      const found = relinkCandidates?.(one.src) ?? [];
      out.push({
        id: 'relink',
        label: t('plugin.cut.timeline.menuRelink'),
        icon: <Link2 size={14} />,
        submenu: [
          ...found.slice(0, 8).map((path) => ({ id: `relink:${path}`, label: path, onSelect: () => onRelink(one, path) })),
          ...(found.length ? [{ id: 'relink-sep', separator: true } as const] : []),
          { id: 'relink-pick', label: t('plugin.cut.timeline.menuRelinkPick'), onSelect: () => onRelink(one, null) },
        ],
      });
    }
    if (onCopy) {
      out.push({
        id: 'copy',
        label: t('plugin.cut.timeline.menuCopy'),
        icon: <Copy size={14} />,
        shortcut: keyHint('copy'),
        disabled: !picked.some((b) => b.loc),
        hint: t('plugin.cut.timeline.menuCopyNone'),
        onSelect: () => { keysCopiedRef.current = null; onCopy(picked.filter((b) => b.loc)); },
      });
    }
    if (onPaste) {
      const laneToPaste = one ? laneOfBlock(tracks, one.id) : (picked[0] ? laneOfBlock(tracks, picked[0].id) : null);
      out.push({
        id: 'paste',
        label: t('plugin.cut.timeline.menuPaste'),
        icon: <ClipboardPaste size={14} />,
        shortcut: keyHint('paste'),
        disabled: !hasClipboard || !laneToPaste || pickedLocked,
        hint: pickedLocked ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.menuPasteEmpty'),
        onSelect: () => { if (laneToPaste) void onPaste({ lane: laneToPaste }, menu.atMs); },
      });
    }
    if (onDuplicate) {
      out.push({
        id: 'duplicate', label: t('plugin.cut.stageMenu.duplicate'), icon: <CopyPlus size={14} />, shortcut: keyHint('duplicate'),
        disabled: pickedLocked || !picked.some((b) => b.clipId), hint: pickedLocked ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.menuCopyNone'),
        onSelect: () => { void onDuplicate(picked.filter((b) => b.clipId)); },
      });
    }
    /* exporting one clip is for MG only: its point is a transparent background, which only an MG page has */
    if (onExportBlock && one?.kind === 'mg') {
      out.push({
        id: 'export',
        label: t('plugin.cut.timeline.menuExportClip'),
        icon: <Download size={14} />,
        /* a clip without an id is not on film.html and cannot be found by it */
        disabled: !one.clipId,
        hint: t('plugin.cut.timeline.menuExportNoId'),
        onSelect: () => { if (one.clipId) onExportBlock(one.clipId); },
      });
    }
    if (onExportMedia) {
      const ids = picked.flatMap((block) => {
        const clip = mediaExportClip(block);
        return clip ? [clip.id] : [];
      });
      if (ids.length) out.push({
        id: 'export-media',
        label: t('plugin.cut.timeline.menuExportMedia'),
        icon: <Download size={14} />,
        onSelect: () => onExportMedia(ids),
      });
    }
    if (onRemove || onRemoveMany || onEditOps) {
      out.push({ id: 's2', separator: true });
      out.push({
        id: 'remove',
        label: t('plugin.cut.timeline.removeBlock'),
        icon: <Trash2 size={14} />,
        danger: true,
        disabled: pickedLocked || !picked.some((b) => b.loc),
        hint: pickedLocked ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.menuCopyNone'),
        shortcut: keyHint('remove'),
        /* as ⌫: a gap is left */
        onSelect: () => { void magnetRemove(picked); },
      });
      if (onEditOps) {
        out.push({
          id: 'ripple',
          label: t('plugin.cut.timeline.rippleRemove'),
          icon: <Trash2 size={14} />,
          danger: true,
          disabled: pickedLocked || !picked.some((b) => b.loc),
          hint: pickedLocked ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.menuCopyNone'),
          shortcut: keyHint('ripple-delete'),
          onSelect: () => { void rippleRemove(picked); },
        });
      }
    }
    /* a caption's cues: what a clip's menu does that a line of words has (no speed, sound, media or file of its own) */
    if (picked.length && picked.every((b) => b.cue)) return out.filter((e) => 'separator' in e || CUE_MENU.has(e.id));
    return out;
  }, [
    menu, t, keyHint, onSplit, onDetachAudio, onAddStreams, onRemove, onRemoveMany, onCopy, onPaste, onExportBlock, onExportMedia, mediaTrouble, relinkCandidates,
    onRelink, hasClipboard, runSplit, removeMany, rippleRemove, magnetRemove, onEditOps, onAddCaption, tracks, blockMenuExtra, headEntries, withLinked, removeKey, clearKeys, curveKey, copyKey,
    runPlan, closeGapOn, rippleTrimToPlayhead, linkBlocks, unlinkBlocks, transitions, onTransition, onPickTransition, transitionEntries,
    speedOn, selectedKey, onEditBlocks, onDuplicate, onCompound, onUncompound, withTrackOrganizer, withSkimming, trackControls, timeRangeItem, emptyMenuItem, filmMenuItem,
  ]);

  inHandRef.current = Boolean(drag.preview || assetHint || marquee || rangeDraft || referDraft || scrubbing || markerGuide?.held || laneOrder || fadeDrag || volumeDrag || keysDrag || transitionDrag);
  const panCursor = trackPx > laneW + 1 ? ' cursor-grab active:cursor-grabbing' : '';

  return (
    /* no background on the outer box: the pane's rounded corners come from the pane's own background */
    <div
      ref={rootRef}
      data-timeline=""
      data-timeline-skimming={skimming ? '1' : '0'}
      /* Speed on: the picture's Esc leaves it to the timeline (FilmStageSelect) */
      data-speed-mode={speedOn ? '' : undefined}
      className="relative isolate overflow-hidden flex min-h-0 min-w-0 flex-1 flex-col"
      /* any press here takes focus out of a text field: most presses preventDefault (which also stops the browser's
         own blur), and a focused field would keep eating Space */
      onPointerDownCapture={(e) => {
        const active = document.activeElement;
        if (active && active !== e.target && isTypingTarget(active) && !isTypingTarget(e.target)) {
          (active as HTMLElement).blur();
        }
      }}
    >
      {/* ── Toolbar: mode (select / split) · undo / redo / history · split · status · the switches · zoom · subtitles ── */}
      <div
        ref={toolbarRef}
        className="@container relative flex h-[34px] shrink-0 items-center gap-1.5 border-b px-2"
        style={{ background: TL.head, borderColor: TL.line }}
      >
        {toolbarLead ? <>
          {toolbarLead}
          <span className="mx-0.5 h-4 w-px" style={{ background: TL.toolbarDivider }} />
        </> : null}
        {onSplit && !layers ? <>
          <ModePicker mode={mode} onPick={setMode} onSelectSide={selectSide} />
          <span className="mx-0.5 h-4 w-px" style={{ background: TL.toolbarDivider }} />
        </> : null}

        {history ? (
          <>
            <ToolButton
              onClick={() => history.step('undo')}
              disabled={!history.canUndo}
              label={t('plugin.cut.history.undo')}
              hint={keyHint('undo')}
            >
              <Undo2 size={16} />
            </ToolButton>
            <ToolButton
              onClick={() => history.step('redo')}
              disabled={!history.canRedo}
              label={t('plugin.cut.history.redo')}
              hint={keyHint('redo')}
            >
              <Redo2 size={16} />
            </ToolButton>
            {/* edit history next to undo: it answers "where does the next ⌘Z go" (not version history) */}
            {history.ops && history.rollbackTo ? (
              <OpsButton ops={history.ops} onRollback={history.rollbackTo} />
            ) : null}
          </>
        ) : null}

        {onAddMarker ? (
          <ToolButton onClick={onAddMarker} disabled={!playable} label={t('plugin.cut.editorTools.markerAdd')} hint={keyHint('add-marker')}>
            <MarkerGlyph size={16} />
          </ToolButton>
        ) : null}

        {layers?.tools?.length ? <>
          <span className="mx-0.5 h-4 w-px" style={{ background: TL.toolbarDivider }} />
          {layers.tools.map((tool) => (
            <span key={tool.id} data-motion-tool={tool.id}>
              <ToolButton onClick={tool.onClick} active={Boolean(tool.active)} disabled={Boolean(tool.disabled)} label={tool.label} {...(tool.hint ? { hint: tool.hint } : {})}>
                {tool.icon}
              </ToolButton>
            </span>
          ))}
        </> : null}

        {onSplit && !layers ? (
          <ToolButton
            onClick={() => { void runSplit(selectedBlocks.filter((b) => drag.can(b).resize)); }}
            /* lit only with a selection: a disabled button already says "this acts on the selection" */
            disabled={!selectedBlocks.some((b) => drag.can(b).resize)}
            label={t('plugin.cut.timeline.split')}
            hint={keyHint('split')}
          >
            <SplitGlyph size={16} />
          </ToolButton>
        ) : null}
        {/* the middle is for status: "Editing source…" and errors (not among the tools, where it would look like one) */}
        <div className="flex min-w-0 flex-1 items-center justify-center">
          {crumb && !(dropBusy || drag.saving || dropError || drag.error || notice) ? (
            <button type="button" data-compound-back="" onClick={crumb.onBack} title={crumb.outer}
              className="flex max-w-[min(360px,100%)] items-center gap-1 truncate rounded-[4px] px-1.5 py-0.5 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
              <ChevronLeft size={14} className="shrink-0" aria-hidden />
              <span className="truncate text-[var(--text-muted)]">{crumb.outer}</span>
              <span className="text-[var(--text-faint)]">/</span>
              <span className="truncate">{crumb.name}</span>
            </button>
          ) : null}
          {dropBusy || drag.saving ? (
            <span className="text-[11px]" style={{ color: TL.faint }}>{t('plugin.cut.timeline.applying')}</span>
          ) : dropError || drag.error ? (
            <button
              type="button"
              onClick={() => {
                setDropError(null);
                drag.dismissError();
              }}
              className="max-w-[min(280px,100%)] truncate rounded-[4px] bg-[color-mix(in_srgb,var(--err)_14%,transparent)] px-1.5 py-0.5 text-[11px] text-[var(--err)]"
              title={dropError ?? drag.error ?? undefined}
            >
              {dropError ?? drag.error}
            </button>
          ) : notice ? (
            <button
              type="button"
              data-timeline-notice=""
              onClick={() => setNotice(null)}
              className="flex max-w-[min(320px,100%)] items-center gap-1 truncate rounded-[4px] bg-[color-mix(in_srgb,var(--warn)_14%,transparent)] px-1.5 py-0.5 text-[11px] text-[var(--text)]"
              title={notice}
            >
              <TriangleAlert size={12} className="shrink-0 text-[var(--warn)]" aria-hidden />
              <span className="min-w-0 truncate">{notice}</span>
            </button>
          ) : null}
        </div>

        {/* the right side: the switches (lib/timeline-prefs), in this order: snapping, the main-track magnet and linkage */}
        {onEditOps && layers ? (
          <span data-timeline-snap={snap ? '1' : '0'}>
            <ToolButton onClick={() => togglePref('snap')} active={snap} label={t('plugin.cut.timeline.snap')}
              action="toggle-snap" note={snap ? t('plugin.cut.timeline.snapOn') : t('plugin.cut.timeline.snapOff')}>
              <SeparatorVertical size={15} />
            </ToolButton>
          </span>
        ) : null}
        {onEditOps && !layers ? <>
          <span data-timeline-snap={snap ? '1' : '0'}>
            <ToolButton onClick={() => togglePref('snap')} active={snap} label={t('plugin.cut.timeline.snap')}
              action="toggle-snap" note={snap ? t('plugin.cut.timeline.snapOn') : t('plugin.cut.timeline.snapOff')}>
              <SeparatorVertical size={15} />
            </ToolButton>
          </span>
          <span data-timeline-magnet={prefs.magnet ? '1' : '0'}>
            <ToolButton onClick={() => togglePref('magnet')} active={prefs.magnet} label={t('plugin.cut.timeline.magnet')}
              action="toggle-magnet" note={prefs.magnet ? t('plugin.cut.timeline.magnetOn') : t('plugin.cut.timeline.magnetOff')}>
              <Magnet size={15} />
            </ToolButton>
          </span>
          <span data-timeline-linkage={prefs.linkage ? '1' : '0'}>
            <ToolButton onClick={() => togglePref('linkage')} active={prefs.linkage} label={t('plugin.cut.timeline.linkage')}
              action="toggle-linkage" note={prefs.linkage ? t('plugin.cut.timeline.linkageOn') : t('plugin.cut.timeline.linkageOff')}>
              <Paperclip size={15} />
            </ToolButton>
          </span>
        </> : null}

        <span className="mx-0.5 h-4 w-px" style={{ background: TL.toolbarDivider }} />
        <ToolButton
          onClick={() => zoomBy(1 / ZOOM_STEP)}
          disabled={!(hasLanes && spanMs > 0) || viewZoom <= zoomMinOf(spanMs)}
          label={t('plugin.cut.timeline.zoomOut')}
          hint={keyHint('zoom-out')}
        >
          <ZoomOut size={15} />
        </ToolButton>
        <Tooltip side="bottom" label={`${Math.round(viewZoom * 100)}%`}>
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={zoomToSlider(viewZoom, spanMs)}
            onChange={(e) => zoomTo(sliderToZoom(Number(e.target.value), spanMs))}
            disabled={!(hasLanes && spanMs > 0)}
            aria-label={t('plugin.cut.timeline.zoom')}
            className="tl-zoom hidden h-[3px] w-[56px] shrink-0 cursor-pointer disabled:opacity-40 @lg:block"
            style={{ '--pos': zoomToSlider(zoom, spanMs) } as React.CSSProperties}
          />
        </Tooltip>
        <ToolButton
          onClick={() => zoomBy(ZOOM_STEP)}
          disabled={!(hasLanes && spanMs > 0) || viewZoom >= zoomMaxOf(spanMs)}
          label={t('plugin.cut.timeline.zoomIn')}
          hint={keyHint('zoom-in')}
        >
          <ZoomIn size={15} />
        </ToolButton>
        {/* 字幕, at the toolbar's end: made in the inspector, lit while they are */}
        {onCaptions && !layers ? (
          <>
            <span className="mx-0.5 h-4 w-px" style={{ background: TL.toolbarDivider }} />
            <span data-captions-tool="" className="contents">
              <ToolButton onClick={(event) => onCaptions(event.currentTarget)} active={Boolean(captionsOpen)} label={t('plugin.cut.assetDrawer.cat_captions')}>
                <CaptionsIcon size={16} />
              </ToolButton>
            </span>
          </>
        ) : null}
      </div>

      {/* ── Body: the track area scrolls the heads vertically and the ruler horizontally. ── */}
      <div className="relative flex min-h-0 min-w-0 flex-1">
        {/* left: track heads */}
        <div
          className="relative z-20 shrink-0 overflow-hidden"
          style={{
            width: headW,
            background: TL.head,
            /* a shadow only once content has scrolled under it */
            boxShadow: view.left > 0 ? '6px 0 8px -6px rgba(0,0,0,0.55)' : undefined,
          }}
        >
          {/* Match the ruler and fixed gap so heads line up with their rows. */}
          <div style={{ height: RULER_H + trackInset }} />
          <div
            className="relative overflow-hidden"
            /* the ground the heads lie on, seen in the gaps between them as between the rows */
            style={{ height: `calc(100% - ${RULER_H + trackInset + H_SCROLL_H}px)`, background: trackBackground }}
          >
            {/* moved with the track area's vertical scroll (onScroll), as the rows' backgrounds are; its own block
                (flow-root), so the first head's margin stays inside it and the reorder guide's top counts from it */}
            <div ref={headShiftRef} className="relative flow-root" style={{ transform: rowsShift }}>
              {heads}
              {laneOrder ? (() => {
                const hover = laneOrder.hoverLane;
                let top = 0;
                if (hover < 0) {
                  /* above all rows */
                } else if (hover >= tracks.length) {
                  top += tracksH;
                } else {
                  for (let i = 0; i < hover; i += 1) top += GAP + rowH(tracks[i]!);
                  if (hover > laneOrder.fromLane) top += GAP + rowH(tracks[hover]!);
                  else top += GAP / 2;
                }
                return (
                  <div
                    className="pointer-events-none absolute left-0 right-0 z-40 h-0.5"
                    data-lane-order-guide=""
                    style={{ top, background: 'var(--accent)' }}
                  />
                );
              })() : null}
            </div>
          </div>
          <div aria-hidden className="pointer-events-none absolute bottom-0 right-0 z-10 w-px" style={{ top: emptyEdit ? RULER_H : 0, background: TL.line }} />
        </div>
        {hasLanes && !layers ? (
          <TrackHeadDividerToggle
            x={headW - 0.5}
            bottom={H_SCROLL_H}
            collapsed={headsCollapsed}
            disabled={inHandRef.current}
            onToggle={() => { setHeadsCollapsed((value) => !value); closeMenu(); }}
          />
        ) : null}

        {/* right: ruler + track area; the only part that scrolls, and where media-pane drops land */}
        <div
          className="relative flex min-w-0 flex-1 flex-col"
          onPointerDownCapture={(e) => { clearSkim(); focusTimeline(e); }}
          onPointerMoveCapture={skimPointer}
          onPointerLeave={clearSkim}
          onWheelCapture={clearSkim}
          onDragOver={onAssetDragOver}
          onDragLeave={onAssetDragLeave}
          onDrop={onAssetDrop}
        >
          {/* The ruler follows the track area's horizontal scroll. */}
          <div
            ref={rulerRef}
            className="relative shrink-0 overflow-hidden"
            style={{ height: RULER_H, background: TL.ruler, visibility: emptyEdit ? 'hidden' : undefined }}
          >
            <div
              ref={seekRef}
              data-zoom-layer="content"
              role="slider"
              tabIndex={playable ? 0 : -1}
              aria-label={t('plugin.cut.timeline.seek')}
              aria-disabled={!playable}
              aria-valuemin={0}
              aria-valuemax={Math.round(beyond ? extentMs : totalMs)}
              aria-valuenow={Math.round(rulerMs)}
              aria-valuetext={`${formatTimecode(rulerMs)} / ${formatTimecode(totalMs)}`}
              onPointerDown={(e) => (e.shiftKey && onRangeChange ? startRange(e)
                : referKeyHeld(e) && onReferRuler ? startRefer(e)
                  : startScrub(e))}
              onKeyDown={onKeyDown}
              onPointerMove={hoverRuler}
              onPointerLeave={() => { rulerPointerX.current = null; setRulerHoverMs(null); }}
              onContextMenu={rulerMenu || canOpenRangeMenu || onSkimPreview ? (e) => {
                e.preventDefault();
                const items = rulerItems(Math.max(0, Math.min(totalMs, msAtClientX(e.clientX))));
                if (items.length) setRulerMenuAt({ x: e.clientX, y: e.clientY, items });
              } : undefined}
              className="relative h-full touch-none select-none outline-none"
              /* pointing at time for the chat (⌘ held): a crosshair, as on the picture, and the moment under it drawn */
              style={{ width: trackPx, marginLeft: coverInset, cursor: rulerHoverMs != null || referDraft ? 'crosshair' : 'default' }}
            >
              {tickMarks}
              {onReferRuler ? <RulerRefer hoverMs={rulerHoverMs} draft={referDraft} pxPerMs={pxPerMs} widthPx={trackPx} /> : null}
            </div>
          </div>

          {/* track area: backgrounds fixed to the view, clips scroll horizontally above them */}
          <div className="relative min-h-0 min-w-0 flex-1" style={{ background: trackBackground }}
            onPointerDownCapture={grabPlayhead}
            onPointerMove={hotPlayhead}
            onPointerLeave={coldPlayhead}
            onContextMenu={emptyMenuItem || filmMenuItem || (hasLanes && (onOrganizeTracks || onSkimPreview || canOpenRangeMenu)) ? (e) => openLaneMenu(e, null) : undefined}>
            {trackInset ? (
              <div data-timeline-pan="" className={`absolute inset-x-0 top-0 touch-none${panCursor}`}
                style={{ height: trackInset }} onPointerDown={(e) => startMarquee(e, true)} />
            ) : null}
            {markerRowH && markerLane ? (
              <div ref={markerViewportRef} data-marker-lane=""
                className="pointer-events-none absolute left-0 top-0 z-[22] touch-none overflow-hidden select-none [&_[data-marker]]:pointer-events-auto"
                style={{ width: view.width || '100%', height: markerRowH }}>
                <div data-zoom-layer="content" className="absolute inset-y-0"
                  style={{ left: coverInset, width: trackPx }}>
                  {markerLane.render({ pxPerMs, widthPx: trackPx, snapForDrag: snapMarkerDrag, preview: previewMarker, seek: commitPlayhead, guide: setMarkerGuide })}
                </div>
              </div>
            ) : null}
            {hasLanes ? (
              <div
                aria-hidden
                data-lane-skins=""
                className="pointer-events-none absolute inset-y-0 right-0 overflow-hidden"
                style={{ left: Math.max(0, -scrollLeft), top: trackInset }}
              >
                <div ref={skinsShiftRef} style={{ transform: rowsShift }}>
                  {laneSkins}
                </div>
              </div>
            ) : null}
          <div
            ref={scrollRef}
            onScroll={() => { hideBlade(); onScroll(); }}
            style={{ top: trackInset }}
            onPointerMove={aimBlade}
            onPointerLeave={hideBlade}
            onPointerCancel={hideBlade}
            /* no rubber-band: a ruler that bounces makes people think they dragged wrong */
            className={`tl-scroll absolute inset-0 overflow-y-auto overflow-x-hidden overscroll-none bg-transparent${
              mode === 'split' ? ' tl-blade' : ''
            }`}
          >
            {cover && coverTrack && !coverTrack.folded ? (
              <div data-zoom-layer="cover" className="absolute left-0 z-10"
                style={{ width: coverInset, top: clipBandTop(tracks, coverLane, padTop), height: baseRowH(coverTrack) }}>
                <CoverTile tile={cover} size={COVER_TILE} className="absolute top-1/2 z-10 -translate-y-1/2" style={{ left: COVER_LEFT_GAP }} />
              </div>
            ) : null}
            {!hasLanes && !landings.length ? (
              /* empty timeline: a dashed drop hint. Drops are handled on the whole right column, so dropping on the
                 hint adds the first clip and its track. */
              <div className="flex h-full items-center" style={{ marginLeft: coverInset }}>
                <div
                  data-timeline-empty=""
                  className="pointer-events-none flex h-[70px] max-h-full w-full items-center gap-4 rounded-[8px] border border-dashed border-[var(--border-strong)] bg-[var(--tl-empty-drop)] px-6"
                >
                  <Film size={16} className="shrink-0 text-[var(--text-muted)]" aria-hidden />
                  <p className="text-[12px] font-medium text-[var(--text)]">
                    {t('plugin.cut.timeline.emptyStudio')}
                  </p>
                </div>
              </div>
            ) : (
              <div
                ref={contentRef}
                data-zoom-layer="content"
                className="relative select-none"
                /* full height, so the empty space below the rows can be clicked too (a seek); the centering space is
                   padding, not a child's margin — a margin would collapse outside this box and not take clicks */
                style={{
                  width: trackPx, marginLeft: coverInset, minHeight: '100%', paddingTop: padTop, paddingBottom: padBottom,
                }}
                onPointerDown={startMarquee}
              >
                {rows}
                {landings.length ? (
                  <div className="pointer-events-none absolute inset-0" aria-hidden>
                    {landings.map((landing, i) => (
                      <LandingMark
                        key={`${landing.type}:${Math.round(landing.startMs)}:${Math.round(landing.endMs)}:${Math.round(landing.top)}:${i}`}
                        landing={landing}
                        pxPerMs={pxPerMs}
                        assetDrop={Boolean(assetHint)}
                      />
                    ))}
                  </div>
                ) : null}
                {/* while trimming, rolling, slipping or sliding: how far, beside the edge in hand */}
                {drag.preview?.tip && !drag.preview.landed ? (
                  <GestureLabel tip={drag.preview.tip} left={Math.round(drag.preview.tip.atMs * pxPerMs)} top={clipBandTop(tracks, drag.preview.tip.lane, padTop)} />
                ) : null}
                {marquee ? (
                  <div
                    className="pointer-events-none absolute z-20 rounded-[2px] border"
                    style={{
                      left: Math.min(marquee.fromMs, marquee.toMs) * pxPerMs,
                      width: Math.abs(marquee.toMs - marquee.fromMs) * pxPerMs,
                      /* follows the pointer, not row edges (contentY already includes the scroll) */
                      top: Math.min(marquee.fromY, marquee.toY),
                      height: Math.abs(marquee.toY - marquee.fromY),
                      borderColor: 'var(--accent)',
                      background: 'color-mix(in srgb, var(--accent) 18%, transparent)',
                    }}
                  />
                ) : null}
                {/* the blade (positioned by aimBlade): white with a dark halo so it shows on every clip color */}
                {mode === 'split' ? (
                  <div
                    ref={bladeRef}
                    data-timeline-blade=""
                    aria-hidden
                    className="pointer-events-none absolute left-0 z-30 w-px"
                    style={{
                      display: 'none',
                      background: '#fff',
                      boxShadow: '0 0 0 0.5px rgba(0,0,0,0.55), 0 0 3px rgba(0,0,0,0.35)',
                    }}
                  />
                ) : null}
              </div>
            )}
            {hasLanes && !layers ? (
              <div data-timeline-pan="" className={`absolute left-0 top-0 z-[1] touch-none${panCursor}`}
                style={{ height: padTop + GAP, width: coverInset + trackPx }} onPointerDown={(e) => startMarquee(e, true)} />
            ) : null}
          </div>
          </div>
          <TimelineRangeBar
            zoom={hasLanes && laneW > 0 ? trackPx / laneW : 1}
            totalMs={hasLanes ? Math.max(totalMs, extentMs) : 0}
            fromMs={pxPerMs > 0 ? view.left / pxPerMs : 0}
            viewMs={pxPerMs > 0 ? laneW / pxPerMs : 0}
            height={H_SCROLL_H}
            onPan={panViewTo}
          />
        </div>
      </div>

      {/* The layer reaches PLAYHEAD_BLEED to keep the knob whole. */}
      <div
        className="pointer-events-none absolute inset-y-0 z-[35]"
        style={{ left: headW - PLAYHEAD_BLEED, right: 0, top: TOOLBAR_H, bottom: H_SCROLL_H, overflow: 'hidden', opacity: playable ? 1 : 0.23 }}
      >
        <div data-zoom-layer="view" data-zoom-bleed={PLAYHEAD_BLEED} className="absolute inset-0">
          <PlayheadTrack
            clock={clock}
            animate={playable && playing && scrubMs == null && markerDragMs == null}
            x={scrubMs == null || !playable ? (playable ? playheadX : 0) - scrollLeft + PLAYHEAD_BLEED : null}
            moveRef={playheadMove}
            pxPerMs={pxPerMs}
            originX={coverInset}
            totalMs={totalMs}
            scrollRef={scrollRef}
          >
            {beyond ? (
              <>
                <div className="absolute inset-y-0 left-0 border-l border-dashed" style={{ borderColor: 'var(--tl-playhead)' }} />
                <span ref={tailLabel} data-zoom-keep="" className="absolute top-0 whitespace-nowrap rounded bg-[var(--bg-raised)] px-1 py-0.5 font-mono text-[11px] tabular-nums text-[var(--tl-playhead)]"
                  style={playheadX - scrollLeft > laneW / 2 ? { right: 9 } : { left: 9 }}>
                  {formatTimecode(rulerMs)}
                </span>
              </>
            ) : <div className="absolute inset-y-0 left-0 w-px -translate-x-1/2 bg-[var(--tl-playhead)]" />}
            {/* The 24×20 hit area makes the knob easier to grab. */}
            <span
              role="presentation"
              onPointerDown={playable ? startScrub : undefined}
              data-zoom-keep=""
              className={`absolute top-0 left-0 flex h-[20px] w-[24px] -translate-x-1/2 items-start justify-center ${playable ? 'pointer-events-auto cursor-col-resize' : ''}`}
            >
              <PlayheadKnob filled={scrubbing} />
            </span>
          </PlayheadTrack>
        </div>
      </div>

      {floatingClips.length ? (
        <div aria-hidden inert className="pointer-events-none absolute inset-x-0 z-[50]" style={{ top: TOOLBAR_H + RULER_H + trackInset }}>
          {floatingClips}
        </div>
      ) : null}

      {colorFilterTrack ? (
        <ColorFilterOverlayHost
          overlay={cfOverlay}
          onChange={setCfOverlay}
          onClose={cfCloseOverlay}
          entries={colorFilterTrack.entries}
          clipChains={colorFilterTrack.clipChains}
          pillKeys={cfPillKeys}
          actions={colorFilterTrack.actions}
        />
      ) : null}

      {hasLanes && onSkimPreview ? (
        <div aria-hidden className="pointer-events-none absolute z-[34] overflow-hidden"
          style={{ left: headW, right: 0, top: TOOLBAR_H, bottom: H_SCROLL_H }}>
          <div ref={skimLine} data-timeline-skimmer="" className="absolute inset-y-0 w-px bg-[var(--accent)]" style={{ display: 'none' }}>
            {/* over the ruler with the refer key held, the moment a click would refer is drawn there: its time is read, not this one */}
            <span ref={skimLabel} className="absolute left-1 top-0 rounded bg-[var(--bg-raised)] px-1 py-0.5 font-mono text-[10px] tabular-nums text-[var(--accent)]"
              style={rulerHoverMs != null ? { visibility: 'hidden' } : undefined} />
          </div>
        </div>
      ) : null}

      {/* a marker's guide, through the ruler and every row: where it is while it is hovered or dragged */}
      {markerGuide ? (
        <div
          className="pointer-events-none absolute inset-y-0 z-[25] overflow-hidden"
          style={{ left: headW - PLAYHEAD_BLEED, right: 0, top: TOOLBAR_H, bottom: H_SCROLL_H }}
        >
          <div
            data-marker-guide=""
            className="absolute inset-y-0 left-0 w-0"
            style={{
              borderLeft: `1px dashed ${markerGuide.color}`,
              opacity: markerGuide.held ? 1 : 0.6,
              transform: `translate3d(${markerGuide.ms * pxPerMs - scrollLeft + PLAYHEAD_BLEED}px,0,0)`,
            }}
          />
        </div>
      ) : null}

      {/* the snap guide: only when snapped to an edge; a thin accent line, nothing more */}
      {mode === 'split' ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-0 z-[25] overflow-hidden"
          style={{ left: headW - PLAYHEAD_BLEED, right: 0, top: TOOLBAR_H, bottom: H_SCROLL_H }}
        >
          <div
            ref={bladeGuideRef}
            data-blade-snap-guide=""
            className="absolute inset-y-0 left-0 w-px bg-[var(--accent)]"
            style={{ display: 'none' }}
          />
        </div>
      ) : null}
      {snapGuideMs != null ? (
        <div
          className="pointer-events-none absolute inset-y-0 z-[25] overflow-hidden"
          style={{ left: headW - PLAYHEAD_BLEED, right: 0, top: TOOLBAR_H, bottom: H_SCROLL_H }}
        >
          <div
            data-snap-guide=""
            className="absolute inset-y-0 left-0 w-px bg-[var(--accent)]"
            style={{
              transform: `translate3d(${snapGuideMs * pxPerMs - scrollLeft + PLAYHEAD_BLEED}px,0,0)`,
            }}
          />
        </div>
      ) : null}

      {/* the span of a pill hovered in the app's chat (a range, a subtitle line, a moment), tinted on the ruler */}
      {!emptyEdit && chat?.span ? (
        <div className="pointer-events-none absolute z-[26] overflow-hidden" style={{ left: headW, right: 0, top: TOOLBAR_H, height: RULER_H }}>
          <div data-zoom-layer="view" className="absolute inset-0">
            <div
              data-chat-span=""
              className="absolute inset-y-0 left-0"
              style={{
                transform: `translate3d(${chat.span.startMs * pxPerMs - scrollLeft}px,0,0)`,
                width: Math.max(2, (chat.span.endMs - chat.span.startMs) * pxPerMs),
                background: 'color-mix(in srgb, var(--accent) 45%, transparent)',
                boxShadow: 'inset 0 -2px 0 var(--accent)',
              }}
            />
          </div>
        </div>
      ) : null}

      {/* Recalling a range briefly lights only the ruler, without a persistent selection or toolbar. */}
      {flashRange && hasLanes ? (
        <div className="pointer-events-none absolute z-[25] overflow-hidden" style={{ left: headW, right: 0, top: TOOLBAR_H, height: RULER_H }}>
          <div data-zoom-layer="view" className="absolute inset-0">
            <div
              data-timeline-range-flash=""
              className="absolute inset-y-0 left-0 border-x"
              style={{
                transform: `translate3d(${flashRange.startMs * pxPerMs - scrollLeft}px,0,0)`,
                width: Math.max(1, (flashRange.endMs - flashRange.startMs) * pxPerMs),
                borderColor: 'color-mix(in srgb, var(--accent) 55%, transparent)',
                background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
              }}
            />
          </div>
        </div>
      ) : null}

      {/* the range marked on the ruler: a band from the ruler's top down through the tracks. It takes no pointer (the
          ruler scrubs and the clips under it are pressed as ever); its label does, and is dragged into the app's chat */}
      {shownRange && hasLanes ? (() => {
        const fromX = shownRange.startMs * pxPerMs - scrollLeft;
        const width = Math.max(1, (shownRange.endMs - shownRange.startMs) * pxPerMs);
        const label = rangeLabel(shownRange, rangeRef ? keyHint('refer') : undefined);
        return (
          <>
            <div className="pointer-events-none absolute z-[24] overflow-hidden" style={{ left: headW, right: 0, top: TOOLBAR_H, bottom: H_SCROLL_H }}>
              <div data-zoom-layer="view" className="absolute inset-0">
                <div
                  data-timeline-range=""
                  className="absolute inset-y-0 left-0 border-x"
                  style={{
                    transform: `translate3d(${fromX}px,0,0)`,
                    width,
                    borderColor: 'var(--accent)',
                    background: 'color-mix(in srgb, var(--accent) 13%, transparent)',
                  }}
                >
                  <div className="absolute inset-x-0 top-0" style={{ height: RULER_H, background: 'color-mix(in srgb, var(--accent) 28%, transparent)' }} />
                </div>
              </div>
            </div>
            {/* Only the spacer shrinks as the band approaches the right edge, keeping Clear in view. */}
            {fromX + width > 0 && fromX < view.width ? (
              <div className="pointer-events-none absolute z-[36] overflow-hidden" style={{ left: headW, right: 0, top: TOOLBAR_H + RULER_H + (trackInset ? MARKER_ROW_PADDING : 0) + 3, height: 20 }}>
                <div data-zoom-layer="view" className="absolute inset-0 flex items-start px-1">
                  <div aria-hidden style={{ width: Math.max(0, fromX) }} />
                  <div
                    data-zoom-keep=""
                    draggable={Boolean(rangeRef && range && !rangeDraft)}
                    title={rangeRef ? t('plugin.cut.host.rangeDrag') : undefined}
                    onDragStart={(e) => {
                      if (!rangeRef || !range) return;
                      e.dataTransfer.setData(STUDIO_REF_TYPE, JSON.stringify([filmReference(rangeRef(range))]));
                      e.dataTransfer.setData('text/plain', label);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    className={`inline-flex max-w-full shrink-0 origin-left items-center gap-1 whitespace-nowrap rounded-[4px] px-1.5 py-[2px] text-[10.5px] font-medium leading-[15px] text-[var(--on-accent)] tabular-nums shadow-[0_1px_4px_rgba(0,0,0,.25)] ${rangeRef ? 'pointer-events-auto cursor-grab active:cursor-grabbing' : ''}`}
                    style={{ background: 'var(--accent)' }}
                  >
                    <span className="truncate">{label}</span>
                    {range && !rangeDraft && onExportRange ? (
                      <button type="button" draggable={false} aria-label={t('plugin.cut.timeline.menuExportRange')}
                        title={[t('plugin.cut.timeline.menuExportRange'), keyHint('export')].filter(Boolean).join(' · ')}
                        className="pointer-events-auto flex h-[15px] w-[15px] cursor-pointer items-center justify-center rounded-sm hover:bg-black/15 focus-visible:outline focus-visible:outline-1"
                        onPointerDown={(e) => e.stopPropagation()}
                        onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                        onClick={(e) => { e.stopPropagation(); onExportRange(); }}>
                        <Upload size={11} />
                      </button>
                    ) : null}
                    {range && !rangeDraft && onRangeChange ? (
                      <button type="button" draggable={false} aria-label={t('plugin.cut.timeline.menuClearRange')}
                        title={`${t('plugin.cut.timeline.menuClearRange')} · Esc`}
                        className="pointer-events-auto flex h-[15px] shrink-0 cursor-pointer items-center gap-0.5 rounded-sm px-0.5 hover:bg-black/15 focus-visible:outline focus-visible:outline-1"
                        onPointerDown={(e) => e.stopPropagation()}
                        onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); }}
                        onClick={(e) => { e.stopPropagation(); onRangeChange(null); }}>
                        <X size={11} /> Esc
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}
          </>
        );
      })() : null}

      {/* the context menu; with no items (read-only) the browser's own menu shows instead of an empty box */}
      {menu && menuItems.length ? (
        <ContextMenu x={menu.x} y={menu.y} items={menuItems} onClose={closeMenu} />
      ) : null}
      {rulerMenuAt ? (
        <ContextMenu x={rulerMenuAt.x} y={rulerMenuAt.y} items={rulerMenuAt.items} onClose={() => setRulerMenuAt(null)} />
      ) : null}
      {motionKeyMenu && motionKeyMenuItems.length ? (
        <ContextMenu x={motionKeyMenu.x} y={motionKeyMenu.y} items={motionKeyMenuItems} onClose={() => setMotionKeyMenu(null)} />
      ) : null}
      {replaceRequest ? (
        <ConfirmDialog
          open
          title={t('plugin.cut.timeline.replaceClip')}
          description={t('plugin.cut.timeline.replaceClipConfirm')
            .replace(/\{(target|source)\}/g, (_match, name: string) => name === 'target' ? replaceRequest.target.title
              : replaceRequest.kind === 'clip' ? replaceRequest.source.title : replaceRequest.source.name)}
          confirmLabel={t('plugin.cut.timeline.replaceClip')}
          initialFocus="cancel"
          onCancel={() => setReplaceRequest(null)}
          onConfirm={confirmReplace}
        />
      ) : null}
    </div>
  );
});

/** A length as the label beside a trim says it: signed, in seconds to the hundredth (`+0.40 s`, `−1.20 s`). */
function signedSeconds(ms: number): string {
  const s = (Math.abs(ms) / 1000).toFixed(2);
  return `${ms < 0 ? '\u2212' : '+'}${s} s`;
}

/**
 * The label beside the edge in hand while trimming, rolling, slipping or sliding: what, how far, how long now; for a
 * speed, the speed and how long now.
 */
function GestureLabel({ tip, left, top }: { tip: GestureTip; left: number; top: number }) {
  const t = useT();
  const what = t(`plugin.cut.timeline.tip.${tip.kind}`);
  return (
    <div
      data-gesture-tip={tip.kind}
      className="pointer-events-none absolute z-[70] whitespace-nowrap rounded-[4px] px-1.5 py-[2px] text-[10.5px] font-medium leading-[15px] text-[var(--on-accent)] tabular-nums shadow-[0_1px_4px_rgba(0,0,0,.35)]"
      /* centred on the edge, but never cut off at the film's start (a clip at 0 s made 100× has its edge there) */
      style={{ left, top: Math.max(0, top - 21), transform: `translateX(max(-50%, ${-left}px))`, background: 'var(--accent)' }}
    >
      {what} {tip.speed != null ? speedText(roundSpeed(tip.speed)) : signedSeconds(tip.deltaMs)}
      {tip.lengthMs != null ? <span className="opacity-75"> · {(tip.lengthMs / 1000).toFixed(2)} s</span> : null}
      {/* the source ends here: why the edge stops */}
      {tip.sourceEnd ? <span> · {t('plugin.cut.timeline.tip.sourceEnd')}</span> : null}
    </div>
  );
}

/**
 * The playhead's knob: flat on top, round at the bottom like a pin's head — it points down at the line, which leaves
 * from the bottom of the curve. A capsule would have no direction.
 */
function PlayheadKnob({ filled }: { filled: boolean }) {
  /* no taller than the ruler (20 px): the layer clips, and anything above its top is cut */
  return (
    <svg width="12" height="17" viewBox="0 0 12 17" aria-hidden="true">
      <path
        d="M1.9 3.4a2 2 0 0 1 2-2h4.2a2 2 0 0 1 2 2v5.3a4.1 4.1 0 0 1-8.2 0z"
        fill={filled ? 'var(--tl-playhead)' : 'var(--bg-panel)'}
        stroke="var(--tl-playhead)"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The CC mark, the same shape as the player's captions button: one thing, one look. */
/** A toggle on a track head. Its press does not bubble (it would start a track reorder). */
function TrackHeadButton({
  label,
  active,
  disabled,
  onToggle,
  children,
}: {
  label: string;
  active: boolean;
  disabled?: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip label={label}>
      <button
        type="button"
        tabIndex={-1}
        aria-label={label}
        aria-pressed={active}
        disabled={disabled}
        onPointerDown={(e) => {
          /* no focus on press: Space plays, and a focused button would show a ring and toggle again */
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.stopPropagation();
          (e.currentTarget as HTMLButtonElement).blur();
          if (!disabled) onToggle();
        }}
        className={`flex size-6 items-center justify-center rounded-[4px] outline-none ring-0 transition-colors focus:outline-none focus:ring-0 focus-visible:outline-none focus-visible:ring-0 disabled:text-[var(--editor-control-disabled)] disabled:opacity-100 disabled:hover:bg-transparent ${
          active && !disabled ? 'text-[var(--accent)]' : 'text-[var(--editor-control)] hover:bg-[var(--bg-hover)]'
        }`}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** The "Edit history" button: keeps its own open state and anchor. */
function OpsButton({
  ops, onRollback,
}: { ops: SessionTimeline; onRollback: (cursor: number) => void }) {
  const t = useT();
  const box = React.useRef<HTMLDivElement | null>(null);
  const [at, setAt] = React.useState<DOMRect | null>(null);
  return (
    <div ref={box} className="flex items-center">
      <ToolButton
        onClick={() => setAt((open) => (open ? null : box.current?.getBoundingClientRect() ?? null))}
        label={t('plugin.cut.history.opsTitle')}
        active={at !== null}
      >
        <ListRestart size={16} />
      </ToolButton>
      {at ? (
        <OperationHistory
          ops={ops}
          anchor={at}
          trigger={box.current}
          onRollback={onRollback}
          onClose={() => setAt(null)}
        />
      ) : null}
    </div>
  );
}

/** CC: captions (the timeline's 字幕), as players mark them: a rounded box, two square Cs open to the right, drawn
    as the toolbar's other icons are */
function CaptionsIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.75" y="4.75" width="18.5" height="14.5" rx="2.75" />
      <path d="M10.6 10.4v-.1a1.3 1.3 0 0 0-1.3-1.3H8.1a1.3 1.3 0 0 0-1.3 1.3v3.4A1.3 1.3 0 0 0 8.1 15h1.2a1.3 1.3 0 0 0 1.3-1.3v-.1" />
      <path d="M17.2 10.4v-.1a1.3 1.3 0 0 0-1.3-1.3h-1.2a1.3 1.3 0 0 0-1.3 1.3v3.4a1.3 1.3 0 0 0 1.3 1.3h1.2a1.3 1.3 0 0 0 1.3-1.3v-.1" />
    </svg>
  );
}

/** A button of the timeline's toolbar, as its others are drawn (the project's timelines' `+` too: TimelineTabs). */
export function ToolButton({
  onClick,
  disabled,
  label,
  hint,
  action,
  note,
  active = false,
  children,
}: {
  onClick: (event: React.MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  label: string;
  /** The shortcut, already formatted by shortcutHint (⌘ on Mac, Ctrl elsewhere); shown as `Label (⌘Z)`. */
  hint?: string;
  action?: ActionId;
  note?: string;
  /** Pressed state: a toggle that is on. */
  active?: boolean;
  children: React.ReactNode;
}) {
  const keyHint = useKeyHint();
  hint = action ? keyHint(action) : hint;
  label = note ? `${label} · ${note}` : label;
  const title = hint ? `${label} (${hint})` : label;
  return (
    <Tooltip side="bottom" label={label} action={action} wrap={Boolean(note)} {...(hint ? { shortcut: hint } : {})}>
      <button
        type="button"
        onClick={(event) => { if (!disabled) onClick(event); }}
        /* a mouse click leaves no focus: otherwise the next Space presses this button (and shows a focus ring)
           instead of playing. Keyboard focus is unaffected. */
        onMouseDown={(e) => e.preventDefault()}
        /* aria-disabled, not disabled: a disabled button gets no mouse events and so no tooltip, and a disabled
           button's tooltip ("why can't I") is the one most needed */
        aria-disabled={disabled}
        aria-label={title}
        aria-pressed={active}
        /* no focus outline after a click; focus-visible still shows for keyboard users */
        className={`flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[6px] outline-none transition focus-visible:ring-1 focus-visible:ring-[var(--accent)] aria-disabled:opacity-100 ${
          disabled ? 'cursor-default' : ''
        } ${active || disabled ? '' : 'hover:bg-[var(--bg-hover)]'}`}
        style={{
          color: disabled ? 'var(--editor-control-disabled)' : active ? 'var(--accent)' : 'var(--editor-control)',
          background: active && !disabled ? 'var(--accent-soft)' : undefined,
        }}
      >
        {children}
      </button>
    </Tooltip>
  );
}

/** What the pointer does on the timeline. */
export type TimelineMode = 'select' | 'split';

/**
 * Select / split — a button and a dropdown. Split is a mode, not only a button: a rough cut is a dozen cuts in a row,
 * and the pointer becoming a blade beats select-then-split each time.
 */
function ModePicker({
  mode, onPick, onSelectSide,
}: { mode: TimelineMode; onPick: (m: TimelineMode) => void; onSelectSide: TimelineCommands['selectSide'] }) {
  const t = useT();
  const keyHint = useKeyHint();
  const [open, setOpen] = React.useState(false);
  const toolsRef = React.useRef<HTMLDivElement>(null);

  const items = [
    { id: 'select', run: () => onPick('select'), label: t('plugin.cut.timeline.modeSelect'), key: keyHint('select-mode'), icon: <MousePointer2 size={16} /> },
    { id: 'split', run: () => onPick('split'), label: t('plugin.cut.timeline.modeSplit'), key: keyHint('split-mode'), icon: <SplitSquareHorizontal size={16} /> },
    { id: 'select-left', run: () => onSelectSide(-1), label: t('plugin.cut.timeline.selectLeft'), key: keyHint('select-left'), icon: <ArrowLeftFromLine size={16} /> },
    { id: 'select-right', run: () => onSelectSide(1), label: t('plugin.cut.timeline.selectRight'), key: keyHint('select-right'), icon: <ArrowRightFromLine size={16} /> },
  ];
  const current = items.find((i) => i.id === mode) ?? items[0]!;

  return (
    <div ref={toolsRef} data-mode-picker="" className="relative flex items-center">
      {/* no active background: the cursor and the blade line already say split mode is on, and the icon changes.
          The button toggles between modes; its tooltip names the mode it switches to, with that mode's key. */}
      <ToolButton
        onClick={() => onPick(mode === 'split' ? 'select' : 'split')}
        label={mode === 'split' ? t('plugin.cut.timeline.modeSelect') : t('plugin.cut.timeline.modeSplit')}
        hint={mode === 'split' ? keyHint('select-mode') : keyHint('split-mode')}
      >
        {current.icon}
      </ToolButton>
      {/* Popover closes on pointerdown in the capture phase: timeline gestures preventDefault their pointerdown,
          which suppresses mousedown, so a mousedown listener would never hear them. Esc closes too. */}
      <Popover
        open={open}
        onOpenChange={setOpen}
        anchorRef={toolsRef}
        placement="bottom"
        align="start"
        trigger={
          <button
            type="button"
            className="flex h-[28px] w-[15px] shrink-0 items-center justify-center rounded-[6px] text-[var(--editor-control)] transition hover:bg-[var(--bg-hover)]"
            aria-label={current.label}
          >
            <ChevronDown size={12} />
          </button>
        }
      >
        {/* the popup menu (globals.css .of-menu): the mode in use ticked, its room kept on the other so the keys line up */}
        <div className="of-menu min-w-[136px]">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => { item.run(); setOpen(false); }}
              className="of-menu-item"
            >
              <span className="of-menu-icon">{item.icon}</span>
              <span className="flex-1">{item.label}</span>
              {item.key ? <span className="of-menu-hint">{item.key}</span> : null}
              <Check aria-hidden className={item.id === mode ? undefined : 'invisible'} />
            </button>
          ))}
        </div>
      </Popover>
    </div>
  );
}

/**
 * A playhead held at a place: an animation paused, its time the place in px from HELD_FROM to the left, so moving it is
 * setting its time. A transform written from script made the browser lay the whole page out again on each move (all the
 * timeline's clips); an animation's moves are the compositor's.
 */
const HELD_FROM = 100_000;
const HELD_SPAN = 10_000_000;
function holdAt(el: HTMLElement): Animation {
  const a = el.animate([{ transform: `translate3d(${-HELD_FROM}px,0,0)` }, { transform: `translate3d(${HELD_SPAN - HELD_FROM}px,0,0)` }], { duration: HELD_SPAN, fill: 'both' });
  a.pause();
  return a;
}

/**
 * The playhead line — while playing it moves by itself, outside React and off the page's main thread: an animation
 * from where the film is to its end, on the clock's line (`line`: where the film is at a moment, and how fast it goes),
 * which the compositor draws every frame. It is made again only when the line changes (a seek, a loop, another speed),
 * the timeline scrolls or zooms. Moved from script each frame instead, the editor laid out its whole page every frame.
 *
 * Follow-scroll happens here too: out of view, the timeline pages (the playhead at 10% from the left) rather than
 * recentring every step, which would slide constantly. For a while after the user scrolls, it does not follow.
 */
function PlayheadTrack({
  clock,
  animate,
  x,
  moveRef,
  pxPerMs,
  originX,
  totalMs,
  scrollRef,
  children,
}: {
  clock: PlaybackClock | null | undefined;
  /** Playing and not scrubbing: the line moves itself. Otherwise it is drawn at `x`. */
  animate: boolean;
  /** Where the line is when not moving itself (scroll already taken off); null: moved by `moveRef` (a scrub). */
  x: number | null;
  /** Set here: moves the line to x at once, outside React (a scrub moves it each frame). */
  moveRef?: React.MutableRefObject<((x: number) => void) | null>;
  pxPerMs: number;
  /** Where zero is in the scroller's content, before subtracting the scroll. */
  originX: number;
  totalMs: number;
  scrollRef: React.RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const live = Boolean(clock) && animate;
  /* still, or dragged: an animation held at the place (its time is the px), not a transform written from script,
     which laid the page out again on every step of a drag */
  const held = React.useRef<Animation | null>(null);

  const hold = React.useCallback((at: number) => {
    const el = ref.current;
    if (!el) return;
    held.current ??= holdAt(el);
    held.current.currentTime = at + HELD_FROM;
  }, []);
  React.useLayoutEffect(() => {
    if (live || x == null) return;
    hold(x);
  }, [live, x, hold]);
  React.useLayoutEffect(() => {
    if (!moveRef) return undefined;
    /* A pointer-down can take over while the playback animation is still attached. Set the scrub position before
       React detaches it, so there is always a transform on the playhead. */
    moveRef.current = hold;
    return () => { moveRef.current = null; };
  }, [moveRef, hold]);
  React.useLayoutEffect(() => () => { held.current?.cancel(); held.current = null; }, []);

  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!live || !clock || !el) return undefined;
    held.current?.cancel();
    held.current = null;
    const scroller = scrollRef.current;
    let userAt = -Infinity;
    let scroll = scroller?.scrollLeft ?? 0;
    let width = scroller?.clientWidth ?? 0;
    /* the line the animation runs on now, and the scroll it was made for */
    let made: { ms: number; at: number; rate: number; scroll: number } | null = null;
    let anim: Animation | null = null;
    const lineNow = () => clock.line?.() ?? { ms: clock.get(), at: performance.now(), rate: 1 };
    const make = () => {
      const line = lineNow();
      const from = Math.min(line.ms, totalMs);
      const place = (ms: number) => `translate3d(${originX + ms * pxPerMs - scroll + PLAYHEAD_BLEED}px,0,0)`;
      anim?.cancel();
      anim = el.animate([{ transform: place(from) }, { transform: place(totalMs) }], {
        duration: Math.max(1, (totalMs - from) / Math.max(1e-6, line.rate)), easing: 'linear', fill: 'both',
      });
      /* on the page's clock: the document's timeline counts from the same origin as performance.now() */
      anim.startTime = line.at;
      made = { ...line, scroll };
    };
    /* a new line moves the film elsewhere than this one: within a pixel, it is the same line (the sound's small
       corrections) */
    const moved = () => {
      const line = lineNow();
      if (!made || line.rate !== made.rate || made.scroll !== scroll) return true;
      const now = performance.now();
      const at = (l: { ms: number; at: number; rate: number }) => l.ms + Math.max(0, now - l.at) * l.rate;
      return Math.abs(at(line) - at(made)) * pxPerMs > 1;
    };
    const follow = () => {
      const px = originX + clock.get() * pxPerMs;
      if (scroller && performance.now() - userAt > 1500 && pxPerMs > 0 && (px < scroll + FOLLOW_EDGE || px > scroll + width - FOLLOW_EDGE)) {
        scroller.scrollLeft = Math.max(0, px - width * 0.1);
        scroll = scroller.scrollLeft;
      }
    };
    const tick = () => { follow(); if (moved()) make(); };
    make();
    tick();
    const off = clock.subscribe(tick);
    const onUser = () => { userAt = performance.now(); };
    const onScroll = () => { scroll = scroller?.scrollLeft ?? 0; if (moved()) make(); };
    const sized = new ResizeObserver(() => { width = scroller?.clientWidth ?? 0; });
    if (scroller) {
      scroller.addEventListener('wheel', onUser, { passive: true });
      scroller.addEventListener('pointerdown', onUser, { passive: true });
      scroller.addEventListener('scroll', onScroll, { passive: true });
      sized.observe(scroller);
    }
    return () => {
      off();
      anim?.cancel();
      sized.disconnect();
      scroller?.removeEventListener('wheel', onUser);
      scroller?.removeEventListener('pointerdown', onUser);
      scroller?.removeEventListener('scroll', onScroll);
    };
  }, [live, clock, pxPerMs, originX, totalMs, scrollRef]);

  return (
    <div ref={ref} className="absolute inset-y-0 left-0 will-change-transform" style={{ width: 1 }}>
      {children}
    </div>
  );
}

/**
 * Auto-scroll while scrubbing or drawing a marquee near the track area's left or right edge (moving clips has its
 * own, see useBlockDrag): faster nearer the edge; each step calls back so the caller recomputes the time under the
 * pointer.
 */
const EDGE_SCROLL_PX = 40;
function edgeAutoScroll(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  onScrolled: () => void,
): { at: (clientX: number) => void; stop: () => void } {
  let x = 0;
  let raf = 0;
  const step = (): void => {
    raf = 0;
    const el = scrollRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let d = 0;
    if (x < rect.left + EDGE_SCROLL_PX) d = -Math.ceil(6 + 18 * Math.min(1, (rect.left + EDGE_SCROLL_PX - x) / EDGE_SCROLL_PX));
    else if (x > rect.right - EDGE_SCROLL_PX) d = Math.ceil(6 + 18 * Math.min(1, (x - (rect.right - EDGE_SCROLL_PX)) / EDGE_SCROLL_PX));
    if (!d) return;
    const next = Math.max(0, Math.min(el.scrollWidth - el.clientWidth, el.scrollLeft + d));
    if (next === el.scrollLeft) return;
    el.scrollLeft = next;
    onScrolled();
    raf = requestAnimationFrame(step);
  };
  return {
    at(clientX: number) {
      x = clientX;
      if (!raf) raf = requestAnimationFrame(step);
    },
    stop() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
  };
}

/** A moment as the chat's pills write it: m:ss.s. */
const chatClock = (ms: number): string => {
  const tenths = Math.round(ms / 100);
  const m = Math.floor(tenths / 600);
  return `${m}:${String(((tenths % 600) / 10).toFixed(1)).padStart(4, '0')}`;
};

/**
 * What a ⌘-click or a ⌘-drag on the ruler gives the chat, drawn where it will be: under the pointer a line and a tag with
 * the moment (the chat's mark and its time, as its pill will read), while dragged the span and its two ends. In the
 * timeline's accent, as its switches; it takes no pointer.
 */
function RulerRefer({ hoverMs, draft, pxPerMs, widthPx }: { hoverMs: number | null; draft: FilmRange | null; pxPerMs: number; widthPx: number }) {
  if (!draft && hoverMs == null) return null;
  const tag = (x: number, text: string) => {
    const flip = x > widthPx - 96;
    return (
      <span
        data-zoom-keep=""
        className="absolute top-1/2 flex h-[15px] origin-left items-center gap-[3px] whitespace-nowrap rounded-[4px] px-[5px] text-[10px] font-medium leading-none tabular-nums text-[var(--on-accent)] shadow-[0_1px_3px_rgba(0,0,0,.35)]"
        style={{ left: x, background: 'var(--accent)', transform: `translate(${flip ? 'calc(-100% - 5px)' : '5px'}, -50%)` }}
      >
        <MessageSquarePlus size={9} aria-hidden />
        {text}
      </span>
    );
  };
  if (draft) {
    const left = draft.startMs * pxPerMs;
    const width = Math.max(1, (draft.endMs - draft.startMs) * pxPerMs);
    return (
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div data-timeline-refer-range="" className="absolute inset-y-0" style={{ left, width, background: 'color-mix(in srgb, var(--accent) 22%, transparent)', boxShadow: 'inset 1px 0 var(--accent), inset -1px 0 var(--accent)' }} />
        {tag(left + width, `${chatClock(draft.startMs)}–${chatClock(draft.endMs)}`)}
      </div>
    );
  }
  const x = hoverMs! * pxPerMs;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      <div className="absolute inset-y-0 w-px" style={{ left: x, background: 'var(--accent)' }} />
      {tag(x, chatClock(hoverMs!))}
    </div>
  );
}

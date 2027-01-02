/**
 * A project in Studio: the top bar, then the assets, the picture and the inspector side by side, and the timeline
 * across the bottom. Every pane floats on the darker board; the seams between them are the board showing through and
 * can be dragged.
 *
 * The film is film.html in the project folder. Edits made here show at once (applied with the server's own code) and
 * are written one at a time (the film library's use-film); the agent's writes come in through the folder's events.
 */
import * as React from 'react';
import * as ReactDOM from 'react-dom';
import { BookmarkPlus, ClipboardCopy, ClipboardPaste, FolderOpen, Gauge, Layers, LibraryBig, LoaderCircle, MessageSquarePlus, PencilLine, Plus, Settings2, Sparkles, TriangleAlert, Upload } from 'lucide-react';
import { copiedKeys, curveAt, curvedMotion, keyId, movedKeys, pastedKeys, poseAt, withoutKeys, type CopiedKeys } from '../lib/motion-keys';
import { CoverDesigner } from './cover/CoverDesigner';
import {
  useFrame, useKeyHint, useLanguage, useLibraryIndex, useMediaImages, usePageInFront, usePluginsOn, usePublishWiring, useRecorder, useSteady, useT,
} from 'openfilm/studio/react';
import { useCutHand, type CutHand } from '../editor/use-cut-hand';
import { cut, laneHeight, publishCut, showSection, useAdded, wordsIn, type CutChange, type CutClip, type CutDraft, type CutFile, type CutState } from '../extend';
import { audioClips, audioDraftOf } from '../extend/audio';
import { audioRepairOf, FilmFullscreenBar, timelineLabel, useFullscreenKeys } from '@openfilm/film/page';
import { PluginBoundary } from '../extend/boundary';
import { addCue, applyOps, assetDropInsert, assetRunInsert, assetRunMs, clipboardItemsOf, clipboardNow, compactScale, compoundFolder, compoundOf, createViewerZoom, cueRule, cutForClick, cutMovesOn, declarations, declared, dissolvedOf, editModelOf, exactRate, FILM_SUBTITLE_LANGUAGES, filmApi, filmClipKind, filmDocLoc, filmFrameBox, filmShape, filmSrcIsPage, filmSrcIsStill, filmSrcKind, filmTrackBadges, findTransitions, foldHeads, footageFps, frameMs, freshLink, headsOf, isLibraryText, layoutTracks, linkedIds, madeOfSpeech, magnetOn, mainTrackOf, missingStreams, nestedFilmSrc, otherStreams, parseFilmDocLoc, PARTS, pasteEdit, pendingDropOf, pictureCuts, placeCues, planAddStreams, planCutRange, planDetachAudio, planMove, planRippleTrim, planRoom, planSpeed, PLAYBACK_SPEED_MAX, Player, presetsOn, Preview, readMotion, readVtt, setCueRule, setTimecodeFps, shifted, slowestSpeed, snapToFrame, soundLaneHit, srcInto, srcOutOf, stepFrames, takesMotion, takesSpeed, textVars, TRANSITION_MS, untouchedSpeech, usePreviewPrefs, useFilmProblem, withIds, withMotion, withPendingBlocks, withPreset, withWords, writePreviewPref, writeVtt, type AssetDropTarget, type AssetLaneHit, type AssetRunInsert, type EditMode, type FilmBox, type FilmDoc, type FilmFrameId, type FilmInfo, type FilmOverride, type FilmTransition, type FilmValue, type MediaFacts, type MgTransform, type Motion, type NodeOverride, type OverridePivot, type PendingDrop, type PlayedReport, type Preset, type PresetSlot, type PreviewHandle, type StageElement, type StageElementStyle, type StageGeometry, type TimelineBlock, type TimelineClipboardItem, type TimelineTrack, type TransitionAsk, reverseTrimSource, canvasOfFilm, ofTrial, Tried, type EditModel, localMsOf, planEdges, sourceMsAt, type SpeedCurve, inLook, withVars, withDeclarations, clipboardTracksOf, pasteLane, trackByLane, type PasteTarget } from '@openfilm/film/page';
import { clipAudio, clipRef, cutsOf, cutTrack, FILM, filmCommandOf, filmCommandOfRef, filmFrame, filmReference, filmRefOf, filmRefOfLink, isLibraryClip, isTextClip, layerRef, markRange, momentRef, onCut, orderedRange, placedGroup, rangeRef, regionRef, trackRef, withLibraryLook as withLook, type Clip, type ClipFrameSource, type Film, type FilmRange, type Op, type ProjectSettings, type FilmCommand, type FilmRef, isLibraryTitle } from '@openfilm/film/page';
import { frameQueue, formatDuration, fromLibrary, libraryBox, type SavedGroupClip } from 'openfilm/studio';
import { filmProgress, filmReceipt, libraryItemOfClip } from '@openfilm/film/page';
import { CAPTION_DEFAULTS, captionPresetOf, JUMP_FRAMES, loopBack, playStart, shuttleRate, firstWords, varsOf, WORDS_AT, type CaptionsActions, type CaptionsMake, type ProjectFilm } from '@openfilm/film/page';
import {
  ApiError, keepsakeScope, watchKeepsakeScope, appHost as studioHost, attachedBlocks, blockKey, blockScope, BUILT_IN, builtInItem, comboOf, currentKeymap,
  defaultTextWords, factsOfProbe, inNameOrder, isComputerFileDrag, itemByCid, keyAction, libraryDragItem,
  libraryUrl, makeMedia, mediaFetch, nameOf, openingTitleBox, openingTitleVars, pageUrl, parseCombo, parseLink, presetsPack, project, projectEvents, resourceKindOf,
  revealInLibrary, savedSources, saveToEntry, speakWords, useSavedLooks, srcHitsAsset, TEXT_COMPONENT, titleInFilm, type BlockPlace, type BlockRoom, type BlockSizer,
  type Command as StudioCommand, type DockRect, type FileMade as MediaMade, type LibraryActions, type LibraryItem,
  type LibraryVoice, type MediaSources, type OpeningTitle, type ProjectFile as WorkspaceResource, type ProjectListing as Listing,
  type Ref as StudioRef, type Reference, type ResourceDragItem, type SavedTaken, type StageBox, type VoiceAccess,
  type VoiceSpeech,
} from 'openfilm/studio';
import { usePreviewRenders } from '../editor/use-preview-renders';
import { previewPauseFor, type PreviewPause } from '../lib/preview-renders';
import { isCoverPath } from '../lib/picture-files';
import { STANDARD, colorFilesChanged, readColorTexts, writeColorFiles, type ColorHost, type PeopleState, recordPanelColorProvenance } from '../lib/color-files';
import { draftOf, filterWrite, lookOf, lookPaths, lookWrite, canWriteColorFiles, prepareColorWrite, type ColorClip, type ColorText } from '../lib/clip-color';
import { chainOf, filterUrl } from 'openfilm/color';
import { replaceClip, type ReplaceFamily } from '../lib/clip-replace';
import { failedPageAt, failedPagesOf } from '../lib/page-failures';
import { fillFor, filmTemplate, isSlotSrc, markedClips, placeFrame, retimedTemplate, templateFolderOf, templateMark, templateMarks, templateOf, templateOfFolder, withPlaceFrame } from '../lib/template-instance';
import { keepTemplateFilm, TemplateFilmSection, TemplateSection, type TemplateHost } from './TemplateSection';
import { ClipMotionSection, type ClipMotionHost } from './ClipMotionSection';
import type { PlayheadHost } from './VolumeKeysField';
import { TemplatePicker } from './TemplatePicker';
import { organizeTracks } from '../lib/organize-tracks';
import { useAgentWorking } from '../lib/agent-working';
import {
  ContextMenu, DEFAULT_INSPECTOR, DOCK_GAP, isTextField, isTypingTarget, MIN_DOCK_H, MIN_INSPECTOR, MIN_STAGE_H, projectTakesKey,
  MIN_VIEWER, PANE_BAR, PANE_BTN_ON, PANE_TOGGLE, PANE_TOGGLE_ICON, Tooltip, TOP_BTN, type ContextMenuEntry,
} from 'openfilm/studio/ui';
import { attrsOf, isShot, motionKeyframes, pasteAttrs, type AttrGroup, type CopiedAttrs } from '../lib/clip-attrs';
import { cutPoints, nextCut } from '../lib/timeline-nav';
import { anyLocked, lockedEdits } from '../lib/track-lock';
import { placeMedia, type OutsideStep, type SourceRange } from '@openfilm/film/page';
import { mediaRunFiles } from '../lib/media-run';
import { LibraryTrial, type TemplatePreviewState } from './library/LibraryTrial';
import { useLibraryGeneration } from './library/useLibraryGeneration';
import { hugText } from '@openfilm/film/page';
import { textPageDrawsArcs } from '../lib/text-page';
import { latestOnly } from '../lib/latest-only';
import { apartOnTracks, stackClipEdit, toggleClipEdits, type ClipEdit } from '../lib/film-clip-edits';
import { readTimelinePrefs, switchesOf, useTimelinePrefs } from '../lib/timeline-prefs';
import { pastedStartMs, savedTailPaste, scrubReports, type TailPaste } from '../lib/timeline-scrub';
import { averageOf, sameShape, shownPoints, type SpeedPoint } from '../lib/speed-curve';
import { filmSpeed, planRetime, planSpeeds, retimedLength, retimeRange, retimeVtt, slowestSpeeds } from '../lib/clip-retime';
import { canChangeSpeed } from '../lib/clip-speed';
import { MIXED } from '../lib/mixed';
import { motionShown, type MotionShown } from '../lib/motion-shown';
import { fadeMsOf, type FadeMs } from '../lib/clip-fade';
import { transitionEverywhere, transitionOps, type TransitionRefusal, type TransitionState } from '../lib/transition-ops';
import { hasSoundToDetach, volumeKeysOf, type VolumeKeys } from '../lib/clip-volume';
import { loudnessOf, soundsAlike, soundsWith } from '../lib/clip-sound';
import type { ClipSoundHost } from './ClipSoundSections';
import { voiceChangeOps } from '../lib/voice-change';
import { ChangeVoiceDialog } from './ChangeVoiceDialog';
import { TrackDialog, type TrackSelection } from './TrackDialog';
import { ReselectDialog } from './ReselectDialog';
import { planReselect, reselectable, reselectBounds, reselectIds, reselectWindow } from '../lib/clip-reselect';
import { splitHalves, splitOnFrame } from '../lib/timeline-split';
import { freezeSourceMs } from '../lib/freeze-frame';
import { ladderStepMs, THUMB_CELL_PX, thumbAnchorTimes } from '../lib/thumb-cache';
import {
  clipThumbId, emptyFilm, liftedStyle, overridesToken, stillHasSmallCopy, stillThumbUrl, stripCell, stripHas, stripShots, useFilm, useFilmCover, useFilmFiles, useLoadedThumbs, useReloadPicture, useStillThumbs, useThumbStrips, versionOf, type Step,
} from '@openfilm/film/page';
import { droppedOverrides, overridesSetBy, overrideTarget, undoneFields, type DroppedEdits, type PersonEdit } from '../lib/dropped-overrides';
import { canvasFor, firstPictureSize, fitToCanvas } from '../lib/canvas-fit';
import { positionOf } from '../lib/stage-crop';
import { boxNow, chatPointOf, draftBoxesAt, draftMarksOf, sameClip, NO_DRAFT, type DraftMarks, type PictureMarks } from '../lib/chat-marks';
import { filmChat } from '../lib/film-chat';
import { usePageChanges } from './use-page-changes';
import { CaptionInspector } from './CaptionInspector';
import { CaptionStage } from './CaptionStage';
import { CaptionsMaker } from './CaptionsMaker';
import { captionSelectionNow, captionTrackNow, carryLooks, configureCaptionTracks, refreshCaptionTracks, setCaptionSelection, useCaptionSelection, useCaptionTracksOf, writeCaptionTrack, writeCaptionTracksWith } from '@openfilm/film/page';
import { cueClipId, cueEditOf, cueOf, cueStandIn, isCueClip, withCueBlocks, type KeptCue } from '@openfilm/film/page';

/** How long a clip graded on the color workbench is on the film, seconds. */

import { useFilmSubtitles } from '../lib/use-film-subtitles';
import { LayersPanel } from './LayersPanel';
import type { LayerRow, LayerSelection } from '../lib/layers-tree';
import { SourcePreview } from './SourcePreview';
import { ResourceInspector, type MadeProps } from './ResourceInspector';
import type { DraftProject, FilmSpeed } from './DraftPanel';
import { followReader } from './inspector-follow';
import { FilmInspector, type ClipMotionHost as InspectorMotion, type ManySpeed } from './FilmInspector';
import { Timeline, timelineFitHeight, timelineMinimumHeight, type ClipLanes, type MotionKeyEase, type MotionKeysHost, type TimelineCommands, type TimelineHistory } from './Timeline';
import { AddedTabs, AddedToSections, type AddedRows, type AddedTab } from './InspectorWorkspace';
import { OVERLAY_TRACK_H, trackHeightsOf } from '../lib/track-heights';
import { useEditorTools } from './use-editor-tools';
import { trackFlagStep, type SessionTimeline } from './OperationHistory';
import { MarkButton, ViewerBar } from './ViewerBar';
import { SafeArea } from './SafeArea';
import { useTimelines } from './TimelineTabs';
import { AudioMeters, AUDIO_METERS_WIDTH } from './AudioMeters';
import { ViewerZoom, ViewerZoomButton } from './ViewerZoom';
import type { PlaybackClock } from './LiveTime';
import { ExportCenter } from './export/ExportCenter';
import { startExportSnapshot, type ExportSnapshot } from '../lib/export-snapshot';
import { stripPreview } from '../lib/export-strip-preview';
import { exportMediaBlocks, exportMgBlocks, exportMissingClips, exportTextFaces, mediaFactsOf } from '../lib/export-film';
import { PasteAttrsDialog } from './PasteAttrsDialog';
import { RetimeFilmDialog } from './RetimeFilmDialog';
import { ExportTray, type ExportTrayHandle } from './export/ExportTray';
import { FilmStageSelect, type FilmStageControl, type FilmStageSelectRequest, type LayerGeometry, type StageClipEdit, type StagePick } from './FilmStageSelect';
import { openSection } from './inspector-fields';
import { FontScopeContext, type FontScope } from '../lib/use-fonts';
import { sourceEntries, stageMenu, stageRecoveryMenu, type SourceActions, type StageArrangeResult, type StageMenuContext, type StagePictureActions } from './stage-menu';
import type { StageEditFailure, StageTextEdit } from './FilmInspector';
import { layerTarget, pageClipOf, recoverLayer } from '../lib/stage-layers';
import { pictureProjectPath, pictureStyle, relativeTo, withText, withVar, type TemplateControls } from '../lib/template-controls';
import { readVarMotion } from '../lib/page-motion';
import { propsAttr, propsOf, withPropValue, type ComponentProp } from '../lib/component-props';
import { pointersOf, propsWithoutDeleted, withDeleted } from '../lib/layer-delete';
import {
  isLayerClipboardKey, LAYER_CLIPBOARD_EVENT, PASTE_OFFSET, pasteGoals, pasteOffset, readLayerClipboard, whyNowhere, writeLayerClipboard, type CopiedLayers,
  type LayerClipboard,
} from '../lib/layer-clipboard';
import { clipMoved, copiedClips, copiedFor, copyColors, keyframesFor, movedColors, pasteWithColors, useCopiedClips, type ColorCopy } from '../lib/clip-clipboard';
import { useProjectTimelineFit } from '../lib/timeline-fit';
import { idsIn, pastedElsewhere, pastedPage, withoutPaste, withPaste, type PasteItem, type PasteLayer, type PastedPage } from '../lib/layer-paste';
import { pasteTargets, targetById } from '../lib/layer-paste-target';
import { type PropsHost } from './PropertiesSection';
import type { LayerPropsActions } from './FilmInspector';
import { clipFactsOf, filmLength, groupFilm, groupInsertAt, groupInsertOps, keyframesOps, linksOf, PRESET_ATTR, soundVersions, tuneOf, useDeliveryLoudness, WHITE_SRC } from '@openfilm/film/page';
import { pageClips, pageMayHave, similarEdits } from '../lib/similar-layers';
import { keyedBoxes, pieceMotion, piecesOf, saidInPage, shotInHand as wholeInHand, wholeMotion, type BoxChange } from '../lib/whole-shot';
import type { MaskSession } from '../lib/stage-mask';
import type { EffectsHost } from './inspector-effects';
import type { MaskShape } from '@openfilm/film/page';
import { nextOverrides, overrideOf, type OverrideGeometry, type OverrideTarget } from '../lib/film-overrides';
/* Studio's public interface for what it offers (the app's chat, its commands, the edit's `add`, Settings), and the
   shell's frame and wiring, OpenFilm-internal, for the rest */
import { blocks, chat, fileRef, frameUrl, lettersOf, onCommand, openSettings, provide, showProjectHere, stillUrl } from 'openfilm/studio';
import { gradeZh } from '../i18n/grading.zh-CN.ts';
import { beginColorWrite, colorWriteIsActive, confirmColorBinding, endColorWrite, readColorWriteRecovery, resumeColorWrite } from '../lib/color-write-recovery';
import { createColorCompare, flagsForMode, nextAfterShiftD } from '../lib/color-compare';
import { createColorAssist, samePlaybackLine } from '../lib/color-assist';
import { ColorStageAssist } from './ColorStageAssist';
import { SelectiveColorPasteDialog } from './color-batch2-cards';
import { frameCanvas, type FrameSample, type MatchReference } from '../lib/match-frame';
import { colorLayerRows, shouldBlockColorFilterKey, type ColorFilterTrackView, type TimedColors } from '../lib/color-filter-pills';
import { ColorLayerInspector } from './TimedColorLayers';
import type { ColorLayer } from '@openfilm/film/film-doc';
import { useColorFilterActions, useColorFilterTrack } from '../lib/use-color-filter-track';

/** How far a caption track's translation sits above it (% of the frame): about a line. */
const TRANSLATION_LIFT_PCT = 7;

const PANE = 'relative flex min-h-0 min-w-0 flex-col overflow-hidden';
/** The files a picture inside a page can be replaced with. */
const PICTURE_FILE = /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i;
/** The words of a subtitle file brought in, whatever letters it is in: those of a Chinese Windows are often GBK. */
const wordsOf = async (file: File) => lettersOf(new Uint8Array(await file.arrayBuffer()));
/** A move's transition in the library, by the move's name. */
const moveItem = (move: string | undefined) => (move ? itemByCid(`transition/move-${move}`) ?? builtInItem(`${BUILT_IN}/motions/move-${move}`) : null);
/* ⌘ is the modifier on a Mac, Ctrl elsewhere (the editor's keys, lib/timeline-keys) */
const MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

const TIMELINE_H = 200;
const colorStripHost = (track: TimelineTrack) => !track.folded && track.role !== 'audio' && !track.captions;
const TIMELINE_SHARE = 0.45;
const TIMELINE_SPARE = 48;

/**
 * Which edit-history label a batch of clip edits gets: by its most telling property; a track's switch by its badge; a
 * move or a trim of one or two clips by their names ("Moved title2").
 */
function editStepLabel(edits: readonly ClipEdit[], tracks: readonly TimelineTrack[]): string {
  const props = new Set(edits.map((e) => e.prop));
  const [first] = edits;
  if (first && props.size === 1 && (first.prop === 'locked' || first.prop === 'hidden' || first.prop === 'muted')) {
    const badge = tracks.find((tr) => tr.docIndex === parseFilmDocLoc(first.loc)?.track)?.badge ?? '';
    return trackFlagStep(first.prop, first.value === true, badge);
  }
  if (props.has('box')) return 'plugin.cut.history.stepTransform';
  if (props.has('fade')) return 'plugin.cut.history.stepFade';
  if (props.has('audio')) return 'plugin.cut.history.stepSound';
  if (props.has('volume') || props.has('muted')) return 'plugin.cut.history.stepVolume';
  if (props.has('disabled')) return first?.value === true ? 'plugin.cut.history.stepClipsDisabled' : 'plugin.cut.history.stepClipsEnabled';
  if (props.size === 1 && props.has('label')) return 'plugin.cut.history.stepLabel';
  if (first?.prop === 'reverse' && edits.length === 1) {
    const id = tracks.flatMap((tr) => tr.blocks).find((b) => b.loc === first.loc)?.clipId;
    if (id) return clipStep(first.value === true ? 'plugin.cut.history.stepReverse' : 'plugin.cut.history.stepForward', [id]);
  }
  if (props.has('trackOrder')) return 'plugin.cut.history.stepTrackOrder';
  if (props.has('locked') || props.has('hidden')) return 'plugin.cut.history.stepTrackFlag';
  if (['at', 'start', 'end', 'track'].some((p) => props.has(p))) {
    const blocks = tracks.flatMap((tr) => tr.blocks);
    const names = [...new Set(edits.map((e) => blocks.find((b) => b.loc === e.loc)?.clipId ?? ''))];
    if (names.some((n) => !n) || names.length > 2) return 'plugin.cut.history.stepMove';
    return clipStep(props.has('start') || props.has('end') ? 'plugin.cut.history.stepTrimmed' : 'plugin.cut.history.stepMoved', names);
  }
  return 'plugin.cut.history.stepStyle';
}

const LIBRARY_GENERATION_ENABLED = false;

/** An edit-history label naming the clips it was done to (see OperationHistory's stepText): "Deleted slow". */
const clipStep = (key: string, ids: readonly string[]) => `${key}|${ids.join(', ')}`;

/** Nothing on the clipboard to paste here; no cues kept. */
const NO_ITEMS: readonly TimelineClipboardItem[] = [];
const NO_CUES: ReadonlyMap<string, KeptCue> = new Map();
/** Where a project's other timelines are, each a film in a folder of its own (plugins/film/server/timelines.mjs). */
const TIMELINES = 'timelines';

/** Where keyframes are, ms on a bar that starts at second `from` of their time and is `lenMs` long; each once. */
function keyTimesMs(motion: Motion, from: number, lenMs: number): number[] {
  const out = new Set<number>();
  for (const keys of Object.values(motion)) for (const k of keys ?? []) { const ms = Math.round((k.t - from) * 1000); if (ms >= 0 && ms <= lenMs) out.add(ms); }
  return [...out].sort((a, b) => a - b);
}

/** A compound clip's folder (`parts/<name>`), from its src; null for any other clip. */

/** The project's id-named clips by their place in film.html (`film.html#t.c`). */
function clipIdAt(film: Film | null, loc: string): string | null {
  const at = parseFilmDocLoc(loc);
  return at ? film?.tracks[at.track]?.clips[at.clip]?.id ?? null : null;
}

const AUDIO_METERS_KEY = 'openfilm.viewer.audioMeters';
const AUDIO_METERS_POSITION_KEY = 'openfilm.viewer.audioMetersPosition';

/* where each conversation left the playhead, by timeline: its own Cut, let go once more conversations were shown
   (shell/workbenches KEEP_CONVERSATIONS), is made again as it is shown again */
const playheads = new Map<string, number>();
const PLAYHEADS_MAX = 200;
function rememberPlayhead(key: string, time: number) {
  playheads.delete(key);
  playheads.set(key, time);
  if (playheads.size > PLAYHEADS_MAX) playheads.delete(playheads.keys().next().value!);
}

/** The app's commands that take the person to a place in the film: they wait for one still being read. */
const PLACE_COMMANDS: ReadonlySet<string> = new Set(['seek', 'show-range', 'show-subtitle', 'show-box', 'show-track', 'select-clip']);

/** The keys that step the playhead; and those that do while K is held. */
const STEP_KEYS = /^(frame|jump)-|^(start|end)$/, SHUTTLE_STEPS = /^shuttle-(back|forward)$/;

export function ProjectView({ projectId, conversation = null, onProject }: {
  projectId: string;
  /** the conversation of the app's chat this Cut is for (each has its own: the playhead it left is where it opens) */
  conversation?: string | null;
  /** go to another project */
  onProject: (id: string) => void;
}) {
  const t = useT();
  /* Desktop recovery must skip the very first mount of Preview. Keep other open timelines dormant when one resumes. */
  const [previewPause, setPreviewPause] = React.useState<PreviewPause>(() => document.documentElement.hasAttribute('data-openfilm-preview-paused') ? 'recovery' : null);
  const previewPaused = previewPause !== null;
  const [lowMemory, setLowMemory] = React.useState(false);
  /* what the shell holds of the project (shell/ProjectFrame): the project and its files as read there, how they were
     made, the media pane's operations on them, the toast. What is read of the project here is put there with its
     operations (adoptFilm, readFilm, listFiles) */
  const {
    toast, showToast, loaded: loadedRead, failure, firstRead: firstReadRaw, adoptFilm, readFilm, listFiles, rawListing, facts, pageFailures, probeMedia, proxies, onUndecoded, prioritizePlayback, prioritizeSeek, prefsTick,
    folder, mediaSources, listing, mediaMade, setMissingMedia, findMissing,
    projectApi, onPick, onBring, onImport,
    slots,
    showWorkbench, showing, keptOpen, workModes,
    setRevealMedia, showFile, reveal, saveThings, folders, onLibraryDownloadFailed,
    title,
    arrangement, openBlock, openLibrary, libraryPane, renameProject,
  } = useFrame(projectId);
  /* the project as the shell read it, with what the film library adds as it opens it (its `opened` hook: the film) */
  const loaded = loadedRead as ProjectFilm | null;
  const firstRead = firstReadRaw as ProjectFilm | null;
  const keyHint = useKeyHint();
  /* whether a workbench kept in a box of its own (the canvas) is shown over the cut */
  const keptOver = keptOpen != null;
  /**
   * film.html not in the folder: `none`, the project has no film yet (it was not there as the project opened, nor since:
   * a project need not have one, src/project-folder.mjs): an empty film is edited, and the first edit written starts it;
   * `gone`, it was there and went (an agent writing it again, or it lost): said on the
   * picture until it is back, and edits wait. Null: it is there.
   */
  const [filmMissing, setFilmMissing] = React.useState<'none' | 'gone' | null>(null);
  const filmNoneRef = React.useRef(false);
  filmNoneRef.current = filmMissing === 'none';
  /* what the shell's first read of the project said of film.html, taken as it is drawn (never painted before it is) */
  const [firstReadSeen, setFirstReadSeen] = React.useState<typeof firstRead>(null);
  if (firstRead && firstRead !== firstReadSeen) {
    setFirstReadSeen(firstRead);
    filmNoneRef.current = Boolean(firstRead.filmMissing);
    setFilmMissing(firstRead.filmMissing ? 'none' : null);
  }
  /** why the picture could not draw the film (shown on the stage; the timeline then places clips by film.html alone) */
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const previewErrorRef = React.useRef(previewError);
  previewErrorRef.current = previewError;
  const [info, setInfo] = React.useState<FilmInfo | null>(null);
  const preview = React.useRef<PreviewHandle>(null);
  /* what the Library beside the film tries on it and puts in (editor/use-cut-hand, made further down) */
  const cutHandRef = React.useRef<CutHand | null>(null);
  const [trialShown, setTrialShown] = React.useState(false);
  const readCaptions = React.useCallback(() => { if (cutHandRef.current) cutHandRef.current.here.captionsRead(); else preview.current?.captions?.(); }, []);

  /* ── the film's picture, as the folder changes (the project and its files are read by the shell: shell/project-read) ── */
  React.useEffect(() => {
    const stop = projectEvents(projectId, (event) => {
      if (event.type === 'preview-pressure') { setLowMemory(event.low); return; }
      const film = event.type === 'followed' && (event.file == null || event.file === FILM);
      /* film.html alone gone: the project stays open (an agent at work in it goes on), and the picture says so until
         the film is back; a page opened while it was missing reads it then */
      if (film && event.missing) { setFilmMissing((was) => (was === 'none' ? 'none' : 'gone')); return; }
      if (event.type === 'files') colorFilesChanged(projectId, event.paths);
    });
    return () => { stop(); };
  }, [projectId]);
  /* the picture follows the files it is drawn from (the film library's, as Screening's does) */
  const reconnectedRef = React.useRef<(files: number) => void>(() => {});
  useFilmFiles(projectId, preview, {
    failed: () => previewErrorRef.current !== null,
    used: () => {
      const used = new Set(blocksRef.current.flatMap((b) => (b.src ? [b.src] : [])));
      for (const track of filmRef.current?.tracks ?? []) for (const clip of track.clips) {
        const repair = audioRepairOf(clip);
        if (repair) used.add(repair.src);
      }
      return used;
    },
    prefsTick, onReconnected: (files) => reconnectedRef.current(files),
  });

  /* the person's changes inside pages an outside write left out (see droppedOverrides) */
  const [dropped, setDropped] = React.useState<DroppedEdits[] | null>(null);
  /* the person's field edits an outside write changed (see undoneFields), and the steps they were made in. They are
     watched as long as their values are in the film, across any number of outside writes; `settledEdits` are the ones
     the person already put back or left out, and those whose clip went */
  const [undone, setUndone] = React.useState<PersonEdit[]>([]);
  const personSteps = React.useRef<readonly Step[]>([]);
  const settledEdits = React.useRef(new Set<PersonEdit>());
  /* the film as loaded: a new project name (a rename, or the snapshot a reconnecting page is sent) leaves it as it is;
     a project with no film yet has an empty one */
  const initial = React.useMemo(() => (loaded?.doc && loaded.value ? { value: loaded.value, rev: loaded.rev }
    : loaded?.filmMissing ? { value: emptyFilm(), rev: loaded.rev } : null), [loaded?.doc, loaded?.value, loaded?.rev, loaded?.filmMissing]);
  /* the film with every edit made here, at once: an edit begun before the one before it was drawn (a color typed,
     then a stroke added with the same click) starts from it, not from the film before it */
  const filmRef = React.useRef<Film | null>(initial?.value ?? null);
  const film = useFilm(projectId, initial, React.useCallback((value: Film, kind: 'edit' | 'server', head?: string, presented?: boolean) => {
    const before = filmRef.current;
    filmRef.current = value;
    if (!presented) preview.current?.update(value, head);
    if (kind === 'server') {
      filmProgress(projectId, (session) => session.server(value));
      /* both are told from the film shown here (the person's edits in it), not the folder's last: an edit of theirs
         being written is no change, and what they took off themselves (a dip, for another transition) no one undid */
      /* the person's (their steps here): an agent's own overrides, a fade it wrote, are its to change */
      const found = droppedOverrides(before as unknown as FilmDoc, value as unknown as FilmDoc, overridesSetBy(personSteps.current));
      if (found.length) setDropped(found);
      /* what the person set (and is still in the film), that this write changed */
      const edits = personSteps.current.flatMap((s) => s.redo.flatMap((op) => (op.op === 'props' ? op.edits : [])));
      const fields = undoneFields(before as unknown as FilmDoc, value as unknown as FilmDoc, edits, settledEdits.current);
      for (const e of fields.gone) settledEdits.current.add(e);
      if (fields.undone.length) {
        const key = (e: PersonEdit) => `${e.clip}\u0000${e.prop}`;
        const fresh = new Set(fields.undone.map(key));
        setUndone((cur) => [...cur.filter((e) => !fresh.has(key(e))), ...fields.undone]);
      }
    }
  }, [projectId]), (latest) => {
    adoptFilm(latest);
    setFilmMissing((was) => (!latest.filmMissing ? null : was === 'none' ? 'none' : 'gone'));
  }, { presentOnDraw: true, editUnavailable: t('plugin.cut.project.filmBroken'), changedMeanwhile: t('plugin.cut.project.changedMeanwhile'), noFilmYet: () => filmNoneRef.current });
  personSteps.current = film.steps.done;
  filmRef.current = film.film;
  const { candidate, present, showUndrawn } = film;
  /* When the picture is deliberately skipped or a page fails to load, edit the clips where film.html puts them
     without waiting for a frame. On resume the viewer draws the current revision, including any edits made here. */
  React.useEffect(() => { if ((previewPaused || previewError) && candidate) showUndrawn(); }, [previewPaused, previewError, candidate, showUndrawn]);
  const value = film.film ?? candidate?.value ?? null;
  /* On open, use the first read for the transport and pane layout while the preview draws that revision. */
  const layoutFilm = value ?? (film.broken ? null : initial?.value);
  const previewRevision = React.useMemo(() => {
    return candidate ? { rev: candidate.rev, present: () => present(candidate) } : null;
  }, [candidate, present]);
  /* on `showError`, which stays the same: `toast` is new with every message, so showing it would run this again, and
     again (the editor gone) */
  const { showError } = toast;
  React.useEffect(() => { if (film.error) showError(film.error); }, [film.error, showError]);
  /* the project's timelines: `+` on the timeline's toolbar, and their tabs once there are two (TimelineTabs). A
     compound clip's or a cover's film has its way back instead */
  const stageControl = React.useRef<FilmStageControl | null>(null);
  const settleTimeline = React.useCallback(async () => {
    stageControl.current?.flushPending();
    await film.savedRevision();
  }, [film.savedRevision]);
  const timelinesHere = useTimelines(projectId, showError, settleTimeline);
  /* kept in the window behind the timeline shown (a project's timelines: openfilm/studio keepPages), this editor tells
     and takes nothing of the page's (its workbench, the app's commands, its selection for the chat, its wiring) until
     it is in front again; its keys step aside under [inert] */
  const inFront = usePageInFront(projectId);
  /* where its panes are drawn: this page's places, this conversation's own (InBlock) */
  const blockPlaces = React.useMemo(() => ({ project: projectId, scope: blockScope(projectId, conversation) }), [projectId, conversation]);
  const inFrontRef = React.useRef(inFront);
  inFrontRef.current = inFront;
  const timelines = loaded?.outer && loaded.outer.kind !== 'timeline' ? { ...timelinesHere, plus: null, tabs: null } : timelinesHere;
  const nestedTimelineOf = timelines.nestedOf, allTimelines = timelines.all;

  /* for the pictures' thumbnails in a menu built after the render that made it */
  const mediaSourcesRef = React.useRef(mediaSources);
  mediaSourcesRef.current = mediaSources;
  /* the caption tracks' files: read again when the folder changed (the agent may have written one), the picture too */
  React.useEffect(() => {
    if (!rawListing) return;
    refreshCaptionTracks(projectId);
    readCaptions();
  }, [rawListing, projectId, readCaptions]);
  React.useEffect(() => () => setCaptionSelection(null), [projectId]);
  /* which workbench is shown (the canvas over the panes, the edit, Motion, a plugin's surface) is the shell's
     (shell/workbenches); what it asks of the edit as it changes that is kept here */
  /* opening it stops the film playing (the panes under it are hidden): the player's pause, set once it is made */
  const pauseRef = React.useRef<() => void>(() => {});

  /* ── transport: the sound is the clock; the picture follows it, drawn in the preview from the player's line ── */
  const player = React.useRef(new Player());
  const playPending = React.useRef<object | null>(null);
  React.useEffect(() => {
    const p = player.current;
    p.onAnchor = (anchor) => preview.current?.play?.(anchor);
    return () => { playPending.current = null; p.onAnchor = null; p.close(); };
  }, []);
  const [playing, setPlaying] = React.useState(false);
  const [preparingPlayback, setPreparingPlayback] = React.useState(false);
  const playbackActive = preparingPlayback || playing;
  React.useLayoutEffect(() => playbackActive ? prioritizePlayback() : undefined, [playbackActive, prioritizePlayback]);

  const reloadPicture = useReloadPicture(preview, () => Boolean(playPending.current || player.current.playing), playbackActive);
  const [timeMs, setTimeMs] = React.useState(0);
  const [pageShown, setPageShown] = React.useState(0);
  const reports = React.useMemo(() => scrubReports<FilmInfo['spans']>((spans, shown) => {
    if (spans) setInfo((had) => had && had.spans !== spans ? { ...had, spans } : had);
    if (shown) setPageShown((n) => n + 1);
  }), []);
  React.useEffect(() => reports.clear, [reports]);
  /* Never feed a position outside the film to the player, history, range or saved playhead. */
  const [tailPaste, setTailPaste] = React.useState<TailPaste | null>(null);
  const { magnet } = useTimelinePrefs();
  React.useLayoutEffect(() => { setTailPaste(null); }, [projectId, inFront, magnet]);
  const timeRef = React.useRef(0);
  if (!reports.dragging) timeRef.current = timeMs;
  const listeners = React.useRef(new Set<() => void>());
  /* where playback stops by itself (Play range: the range's end) and where the playhead rests then, ms; null: the film's end */
  const stopAtRef = React.useRef<{ endMs: number; restMs: number } | null>(null);
  /* where the playhead was before motions were tried (showMotion), until it is moved by hand or back there */
  const triedFromRef = React.useRef<number | null>(null);
  /* loop playback (⇧L, the viewer's button): the range marked, else the whole film, over and over */
  const [loop, setLoop] = React.useState(false);
  /* the picture's videos shown as their files are, their color grades left off: a before and after (⇧D) */
  /** Mark is on: every box drawn on the picture points at that part of it in the app's chat; off, a box selects. */
  const [marking, setMarking] = React.useState(false);
  /** The safe-area lines over the picture: a key alone shows them, and they are gone the next time the film is opened. */
  const [safeArea, setSafeArea] = React.useState(false);
  const [compare] = React.useState(createColorCompare);
  const [assist] = React.useState(createColorAssist);
  const [reference, setReference] = React.useState<MatchReference | null>(null);
  const [paired, setPaired] = React.useState(false);
  const { mode: compareMode, split: compareSplit } = React.useSyncExternalStore(compare.subscribe, compare.getSnapshot);
  const { ungraded, split: splitAt } = flagsForMode(compareMode, compareSplit);
  const applyCompareMode = compare.setMode;
  const splitOverlayRef = React.useRef<HTMLDivElement | null>(null);

  const startSplitDrag = React.useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const updateFromClientX = (clientX: number) => {
      const rect = splitOverlayRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      applyCompareMode('split', (clientX - rect.left) / rect.width);
    };
    updateFromClientX(e.clientX);
    const onMove = (ev: PointerEvent) => updateFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }, [applyCompareMode]);
  const loopRef = React.useRef(loop);
  loopRef.current = loop;
  /* the speed picked in the viewer's playback settings: what plays once a J/K/L shuttle is let go */
  const speedRef = React.useRef(1);
  /* the range marked (set below, with the timeline's): what loops */
  const rangeNowRef = React.useRef<FilmRange | null>(null);
  const clock = React.useMemo<PlaybackClock>(() => ({
    get: () => player.current.time() * 1000,
    subscribe: (fn) => { listeners.current.add(fn); return () => listeners.current.delete(fn); },
    line: () => { const a = player.current.anchor(); return a ? { ms: a.t * 1000, at: a.at, rate: a.rate } : null; },
  }), []);
  /* the player never says 0 (it divides by its length): an empty film is 0.001 s long, here 0 */
  const drawnMs = (info?.duration ?? 0) > 0.001 ? Math.round(info!.duration * 1000) : 0;
  /* the picture at t: at the film's very end (where nothing plays any more) its last frame, not black */
  const pictureAt = React.useCallback((t: number) => {
    const d = player.current.duration;
    return d > 0 ? Math.min(t, d - 1e-3) : t;
  }, []);

  React.useEffect(() => {
    if (!playing) return undefined;
    let lastTick = 0;
    const tick = (now: number) => {
      if (playPending.current) { frameQueue.put(tick, 'input', tick); return; }
      const t = player.current.time();
      /* looping: back to the start of what loops once its end is reached (a motion shown is played once) */
      const back = loopRef.current && triedFromRef.current == null ? loopBack(t * 1000, rangeNowRef.current, player.current.duration * 1000) : null;
      filmProgress(projectId, (session) => {
        if (document.hidden || !document.hasFocus() || stopAtRef.current || triedFromRef.current != null ||
          !inFrontRef.current || player.current.rate !== 1) session.stop();
        else session.tick(t, now, player.current.duration, player.current.muted || player.current.volume <= 0, back == null ? null : back / 1000);
      });
      if (back != null) {
        stopAtRef.current = null;
        /* the player plays on from there: the preview is told its new line */
        player.current.seek(back / 1000);
        setTimeMs(back);
        for (const fn of listeners.current) fn();
        frameQueue.put(tick, 'input', tick);
        return;
      }
      const stop = stopAtRef.current;
      if (stop && (t * 1000 >= stop.endMs || t >= player.current.duration - 1e-3)) {
        stopAtRef.current = null;
        triedFromRef.current = null;
        player.current.pause();
        player.current.seek(stop.restMs / 1000);
        setPlaying(false);
        setTimeMs(stop.restMs);
        preview.current?.seek(pictureAt(stop.restMs / 1000));
        for (const fn of listeners.current) fn();
        return;
      }
      /* the picture draws itself from the player's line (Preview's play); the playhead, timecode and subtitles read the
         clock; the rest of the editor hears the time a few times a second (each time, all of it renders again) */
      for (const fn of listeners.current) fn();
      if (now - lastTick > 250) { lastTick = now; React.startTransition(() => setTimeMs(t * 1000)); }
      if (!player.current.playing || t >= player.current.duration - 1e-3) {
        player.current.pause();
        setPlaying(false);
        setTimeMs(player.current.time() * 1000);
        preview.current?.seek(pictureAt(player.current.time()));
        return;
      }
      frameQueue.put(tick, 'input', tick);
    };
    frameQueue.put(tick, 'input', tick);
    return () => {
      frameQueue.cancel(tick);
      filmProgress(projectId, (session) => session.stop());
    };
  }, [pictureAt, playing, projectId]);

  /* After a jump or a pause, cue the target picture before starting the audio clock. A later seek or pause can
     supersede the cue while the decoder is working. */
  const startPlayback = React.useCallback((from = player.current.time()) => {
    const p = player.current;
    if (previewPaused || !(p.duration > 0)) return;
    setTailPaste(null);
    const playAt = from >= p.duration - 1e-3 ? 0 : Math.max(0, from);
    const request = {};
    playPending.current = request;
    setPreparingPlayback(true);
    if (p.playing) { p.pause(); setPlaying(false); }
    p.seek(playAt);
    setTimeMs(playAt * 1000);
    for (const fn of listeners.current) fn();
    const start = (ready: boolean | null) => {
      if (playPending.current !== request) return;
      playPending.current = null;
      setPreparingPlayback(false);
      if (ready === null) {
        stopAtRef.current = null;
        return;
      }
      /* A decoder that cannot cue a still frame can resume on the normal playback clock. */
      p.play(playAt);
      setPlaying(true);
    };
    const audio = p.cue(playAt);
    const picture = preview.current?.cue?.(pictureAt(playAt));
    if (audio || picture) void Promise.all([picture, audio]).then(([ready]) => start(ready === undefined ? true : ready));
    else start(true);
  }, [pictureAt, previewPaused]);
  /** What was just put on a clip, about to be played to show it: a pause or a seek before then, and it is not. */
  const playSoon = React.useRef(0);
  /** K held down: J and L step a frame each. */
  const kHeld = React.useRef(false);
  /** The step of the keys drawn last, and the one after it that waits for the screen's next frame (`due`). */
  const stepping = React.useRef<{ ms: number; due: boolean; frame: number } | null>(null);
  const seek = React.useCallback((ms: number) => {
    setTailPaste(null);
    window.clearTimeout(playSoon.current);
    /* wherever the keys had stepped to, it goes there instead */
    if (stepping.current) { window.cancelAnimationFrame(stepping.current.frame); stepping.current = null; }
    const p = player.current;
    const t = Math.max(0, Math.min(ms / 1000, p.duration || ms / 1000));
    triedFromRef.current = null;
    if ((p.playing || playPending.current) && t < p.duration - 1e-3) { startPlayback(t); return; }
    playPending.current = null;
    setPreparingPlayback(false);
    if (p.playing) { p.pause(); setPlaying(false); }
    p.seek(t);
    timeRef.current = t * 1000;
    setTimeMs(t * 1000);
    if (preview.current) prioritizeSeek();
    preview.current?.seek(pictureAt(t));
    for (const fn of listeners.current) fn();
  }, [pictureAt, startPlayback, prioritizeSeek]);
  /* stepped by the keys: held down, they can come faster than a busy computer draws. Those of one frame of the screen
     are one seek, every one of them counted, so the picture keeps up with the hand and stops when it does */
  const seekRef = React.useRef(seek);
  seekRef.current = seek;
  const stepTo = React.useCallback((ms: number) => {
    if (stepping.current) { Object.assign(stepping.current, { ms, due: true }); return; }
    const take = (to: number) => {
      ReactDOM.flushSync(() => seekRef.current(to));
      stepping.current = { ms: to, due: false, frame: window.requestAnimationFrame(() => {
        const step = stepping.current;
        stepping.current = null;
        if (step?.due) take(step.ms);
      }) };
    };
    take(ms);
  }, []);
  /* a press or a key that is no step is for the moment the hand has stepped to: a step that still waits is taken first */
  React.useEffect(() => {
    const before = (event: Event) => {
      const step = stepping.current;
      if (!step?.due) return;
      if (event instanceof KeyboardEvent) {
        const cmd = keyAction(event);
        if (cmd ? STEP_KEYS.test(cmd) || (kHeld.current && SHUTTLE_STEPS.test(cmd)) : /^(Arrow|Shift$|Home$|End$)/.test(event.key)) return;
      }
      ReactDOM.flushSync(() => seekRef.current(step.ms));
    };
    window.addEventListener('keydown', before, true);
    window.addEventListener('pointerdown', before, true);
    return () => { window.removeEventListener('keydown', before, true); window.removeEventListener('pointerdown', before, true); };
  }, []);
  /* the playhead for the inspector's keyframes (VolumeKeysField): a store, so a seek re-renders the field, not the panel */
  const playheadStore = React.useMemo(createPlayheadStore, []);
  React.useEffect(() => { playheadStore.set(timeMs, playing); }, [playheadStore, timeMs, playing]);
  const playheadHost = React.useMemo<PlayheadHost>(() => ({ store: playheadStore, clock, onSeek: seek }), [playheadStore, clock, seek]);
  /* ── J / K / L: the shuttle. 1×, 2× and 4× forward are the player's own (with sound); backwards, the picture alone
     is sought along at that rate, silent, as a scrub is (the player plays forward only, at most 4×) ── */
  const shuttleRateRef = React.useRef(0);
  const shuttleFrame = React.useRef(0);
  /** The shuttle let go: the player back at the speed picked if the shuttle changed its rate. */
  const stopShuttle = React.useCallback(() => {
    if (shuttleFrame.current) cancelAnimationFrame(shuttleFrame.current);
    shuttleFrame.current = 0;
    if (shuttleRateRef.current !== 0 && player.current.rate !== speedRef.current) {
      player.current.setRate(speedRef.current);
      setRateState(player.current.rate);
    }
    shuttleRateRef.current = 0;
  }, []);
  const stopPlayback = React.useCallback(() => {
    stopAtRef.current = null;
    if (playPending.current) {
      playPending.current = null;
      setPreparingPlayback(false);
    }
    /* a picture-alone shuttle stops too */
    if (shuttleFrame.current) { cancelAnimationFrame(shuttleFrame.current); shuttleFrame.current = 0; shuttleRateRef.current = 0; }
    if (!player.current.playing) return false;
    player.current.pause();
    setPlaying(false);
    return true;
  }, []);
  const pause = React.useCallback(() => {
    window.clearTimeout(playSoon.current);
    if (!stopPlayback()) return;
    /* stopped on the frame being shown: the timecode, the picture and an edit at the playhead all mean that frame */
    player.current.seek(snapToFrame(player.current.time() * 1000) / 1000);
    setTimeMs(player.current.time() * 1000);
    preview.current?.seek(pictureAt(player.current.time()));
    for (const fn of listeners.current) fn();
  }, [pictureAt, stopPlayback]);
  pauseRef.current = pause;
  const toggle = React.useCallback(() => {
    stopShuttle();
    triedFromRef.current = null;
    if (player.current.playing || playPending.current) { pause(); return; }
    if (!(player.current.duration > 0)) return;
    stopAtRef.current = null;
    /* looping, it starts inside what loops */
    const now = player.current.time();
    const from = loopRef.current ? playStart(now * 1000, rangeNowRef.current, player.current.duration * 1000) / 1000 : now;
    startPlayback(from);
  }, [pause, startPlayback, stopShuttle]);
  /** J, K or L pressed (see lib/timeline-keys shuttleRate). */
  const shuttle = React.useCallback((key: 'j' | 'k' | 'l') => {
    if (previewPaused) return;
    triedFromRef.current = null;
    const was = shuttleRateRef.current || (player.current.playing ? player.current.rate : 0);
    const rate = shuttleRate(was, key);
    if (rate === 0) { stopShuttle(); pause(); return; }
    if (!(player.current.duration > 0)) return;
    if (rate > 0 && rate <= PLAYBACK_SPEED_MAX) {
      if (shuttleFrame.current) { cancelAnimationFrame(shuttleFrame.current); shuttleFrame.current = 0; }
      shuttleRateRef.current = rate;
      player.current.setRate(rate);
      setRateState(player.current.rate);
      if (!player.current.playing) { stopAtRef.current = null; startPlayback(); }
      return;
    }
    pause();
    shuttleRateRef.current = rate;
    const end = player.current.duration * 1000;
    let at = player.current.time() * 1000;
    let last = performance.now();
    let told = 0;
    const step = (now: number) => {
      at = Math.max(0, Math.min(end, at + (now - last) * rate));
      last = now;
      const done = at <= 0 || at >= end;
      /* the picture is told every 40 ms, as a scrub tells it */
      if (now - told >= 40 || done) { told = now; seek(at); }
      if (done) { shuttleFrame.current = 0; shuttleRateRef.current = 0; return; }
      shuttleFrame.current = requestAnimationFrame(step);
    };
    shuttleFrame.current = requestAnimationFrame(step);
  }, [pause, seek, startPlayback, stopShuttle, previewPaused]);
  React.useEffect(() => () => { if (shuttleFrame.current) cancelAnimationFrame(shuttleFrame.current); }, []);
  /* Play range (its key, the ruler's menu): from its start, stopping at its end (the playhead then rests at `restMs`) */
  const playRange = React.useCallback((range: FilmRange, restMs = range.endMs) => {
    if (previewPaused) return;
    stopPlayback();
    if (!(player.current.duration > 0)) return;
    stopAtRef.current = { endMs: range.endMs, restMs };
    startPlayback(range.startMs / 1000);
  }, [startPlayback, stopPlayback, previewPaused]);
  /**
   * A motion just written (`on`: when what it moves is on the film, and its time) is played on the picture, so it is
   * seen, a moment after: the picture has it then. The playhead goes back to where it was (lib/motion-shown).
   */
  const showMotion = React.useCallback((way: MotionShown, on: () => { startMs: number; endMs: number; ms: number } | null) => {
    window.clearTimeout(playSoon.current);
    playSoon.current = window.setTimeout(() => {
      const shown = on();
      if (!shown) return;
      const from = triedFromRef.current ?? player.current.time() * 1000;
      const { startMs, endMs, restMs } = motionShown(way, shown, from);
      triedFromRef.current = from;
      playRange({ startMs, endMs }, restMs);
    }, 150);
  }, [playRange]);
  /* a browser that held the sound back lets it start on the next click or key anywhere on the page */
  React.useEffect(() => {
    if (previewPaused) return;
    const wake = () => player.current.wake();
    window.addEventListener('pointerdown', wake, true);
    window.addEventListener('keydown', wake, true);
    return () => { window.removeEventListener('pointerdown', wake, true); window.removeEventListener('keydown', wake, true); };
  }, [previewPaused]);
  /* scrubbing the timeline pauses, and stays paused */
  /* The ruler and LiveText follow the clock directly. Even on a long drag, lay the edit out just once on
     release. Markers and the full-screen bar still use the editor's time while dragging. */
  const onScrubbingChange = React.useCallback((active: boolean) => {
    if (active) {
      reports.moving(true);
      setTailPaste(null);
    } else React.startTransition(() => reports.moving(false));
  }, [reports]);
  const scrubTold = React.useRef(0);
  const scrubPreview = React.useCallback((ms: number) => {
    if (!reports.dragging) setTailPaste(null);
    triedFromRef.current = null;
    const wasPlaying = stopPlayback();
    const seconds = snapToFrame(ms) / 1000;
    const t = Math.max(0, Math.min(seconds, player.current.duration || seconds));
    player.current.seek(t);
    timeRef.current = t * 1000;
    if (preview.current) prioritizeSeek();
    preview.current?.scrub(pictureAt(t));
    for (const fn of listeners.current) fn();
    if (reports.dragging) return;
    const now = performance.now();
    if (wasPlaying || now - scrubTold.current > 100) {
      scrubTold.current = now;
      if (wasPlaying) setTimeMs(t * 1000);
      else React.startTransition(() => setTimeMs(t * 1000));
    }
  }, [pictureAt, stopPlayback, reports, prioritizeSeek]);
  const scrubCommit = React.useCallback((ms: number) => { stopPlayback(); seek(ms); }, [stopPlayback, seek]);
  const commitRuler = React.useCallback((ms: number, parkedMs?: number) => {
    scrubCommit(ms);
    if (parkedMs != null && !readTimelinePrefs().magnet) setTailPaste({ state: 'parked', atMs: parkedMs });
  }, [scrubCommit]);
  const fullscreenScrubResume = React.useRef<{ playing: boolean; stopAt: typeof stopAtRef.current } | null>(null);
  const fullscreenScrubPreview = React.useCallback((ms: number) => {
    fullscreenScrubResume.current ??= { playing: player.current.playing || Boolean(playPending.current), stopAt: stopAtRef.current };
    scrubPreview(ms);
  }, [scrubPreview]);
  const fullscreenScrubCommit = React.useCallback((ms: number) => {
    const resume = fullscreenScrubResume.current;
    fullscreenScrubResume.current = null;
    const at = snapToFrame(ms);
    if (resume?.playing && at / 1000 < player.current.duration - 1e-3) {
      stopAtRef.current = resume.stopAt;
      startPlayback(at / 1000);
    } else seek(at);
  }, [seek, startPlayback]);
  /* Skimming shows a silent frame without moving the playback clock or the edit's playhead. */
  const skimPreview = React.useCallback((ms: number | null) => {
    if (player.current.playing || playPending.current || shuttleFrame.current || !preview.current) return;
    prioritizeSeek();
    if (ms == null) preview.current.seek(pictureAt(player.current.time()));
    else preview.current.scrub(pictureAt(ms / 1000));
  }, [pictureAt, prioritizeSeek]);

  /* a seek asked for past the film's end as it was (the end of a clip just put on): made once the film is that long */
  const seekWhenLonger = React.useRef<number | null>(null);
  /* the conversation's playhead on this timeline, kept as it goes and taken back as it is shown again */
  const playheadKey = conversation ? `${projectId}\n${conversation}` : null;
  React.useState(() => {
    const was = playheadKey ? playheads.get(playheadKey) : undefined;
    if (was) seekWhenLonger.current = was;
  });
  React.useEffect(() => {
    if (!inFront || !conversation) return;
    const copy = (event: Event) => {
      const { from, to } = (event as CustomEvent).detail ?? {};
      if (from === conversation && to) rememberPlayhead(`${projectId}\n${to}`, timeRef.current);
    };
    window.addEventListener('openfilm:continue-conversation', copy);
    return () => window.removeEventListener('openfilm:continue-conversation', copy);
  }, [inFront, conversation, projectId]);
  React.useEffect(() => () => {
    if (playheadKey) rememberPlayhead(playheadKey, timeRef.current);
  }, [playheadKey]);
  const onSpans = React.useCallback((next: FilmInfo['spans']) => {
    /* of the film with something tried in it: the timeline is the film's as it is written */
    const tried = cutHandRef.current?.here.trying.shown;
    if (tried && !tried.cues) return;
    reports.learned(next);
  }, [reports]);
  /* a change of a clip's sound is being heard that the film does not have (see soundHost) */
  const soundTried = React.useRef(false);
  const onInfo = React.useCallback((next: FilmInfo) => {
    const trial = ofTrial(next);
    if (!trial) { reports.clear(); setInfo(next); }
    soundTried.current = false;
    if (loaded) player.current.load(new URL(loaded.folder).origin, next.sounds, next.duration);
    cutHandRef.current?.here.told(next);
    if (trial) return;
    const want = seekWhenLonger.current;
    if (want != null && next.duration * 1000 >= want - 1) { seekWhenLonger.current = null; seek(want); }
    /* Loading a shorter film keeps the paused clock where it was, even on the second undo after a redo. */
    else if (loaded && player.current.time() > next.duration) seek(next.duration * 1000);
  }, [loaded, seek, reports]);

  /* ── the timeline: film.html + where the preview placed each clip ── */
  const spans = React.useMemo(() => info?.spans ?? [], [info]);
  /* the Layers panel reads its tree again when film.html changes, when the preview drew the film anew (a page
     written: a layer pasted into it, or the agent's edit), and when a page that came on is shown (it is in the tree
     only once drawn; the picture says so, and nothing else is rebuilt for it) */
  /* Send the comparison to the stage before the exposure effect requests its first frame, also after a reload. */
  React.useLayoutEffect(() => { void preview.current?.stage?.('compare', { off: ungraded, split: splitAt }); }, [ungraded, splitAt, pageShown]);
  const layersKey = React.useMemo(() => ({}), [film.film, info, pageShown]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a file's length draws a clip that plays to its end before the preview places it (a split's second half, a drop);
     a video file that is a sound alone (a song kept as an .mp4) is drawn as a sound */
  const mediaFacts = React.useMemo<MediaFacts>(() => mediaFactsOf(facts), [facts]);
  const factsRef = React.useRef(facts);
  factsRef.current = facts;
  React.useEffect(() => {
    if (previewPaused) return;
    probeMedia(layoutFilm?.tracks.flatMap((track) => track.clips.map((clip) => clip.src)) ?? []);
  }, [layoutFilm, probeMedia, previewPaused]);
  const [pendingDrops, setPendingDrops] = React.useState<PendingDrop[]>([]);
  const [generationDrop, setGenerationDrop] = React.useState<PendingDrop | null>(null);
  const [generationTrack, setGenerationTrack] = React.useState<number | null>(null);
  /* the caption tracks' files, read: their cues are blocks of their rows (lib/caption-blocks) */
  const captionSrcs = React.useMemo(() => (film.film?.tracks ?? []).flatMap((tr) => (tr.captions ? [tr.captions.src] : [])), [film.film]);
  const cuesOf = useCaptionTracksOf(projectId, captionSrcs);
  /* the clips are placed by film.html alone where the picture could not place them: it failed, or it never drew this
     film (shown when it failed, and edited since: the next picture is on its way) */
  const placedByFilm = Boolean(previewError) || (!info && Boolean(film.film));
  const baseTracks = React.useMemo(() => (
    layoutFilm ? layoutTracks(filmShape(layoutFilm as unknown as FilmDoc, spans, mediaFacts, placedByFilm)) : []
  ), [layoutFilm, spans, mediaFacts, placedByFilm]);
  const timelineTracks = React.useMemo<TimelineTrack[]>(() => {
    if (!film.film) return [];
    const base = withCueBlocks(baseTracks, cuesOf);
    const drops = generationDrop ? [...pendingDrops, generationDrop] : pendingDrops;
    return drops.length ? withPendingBlocks(base, drops) : base;
  }, [film.film, baseTracks, pendingDrops, generationDrop, cuesOf]);
  const tracksRef = React.useRef(timelineTracks);
  tracksRef.current = timelineTracks;
  /* the clips' links (`data-link`, by clip id): clips sharing one are edited together (lib/timeline-edit) */
  const clipLinks = React.useMemo(() => linksOf(film.film ?? { tracks: [] }), [film.film]);
  const clipLinksRef = React.useRef(clipLinks);
  clipLinksRef.current = clipLinks;
  /** The timeline as an edit sees it now (lib/timeline-edit). */
  const editModel = React.useCallback(() => editModelOf(tracksRef.current, clipLinksRef.current), []);
  /** The main track (the lowest picture track), where the magnet acts: the inspector asks. */
  const mainTrack = React.useMemo(() => mainTrackOf(editModelOf(timelineTracks)), [timelineTracks]);
  /** How slow a clip can go without the magnet, with the clips linked to it (they take its speed too): the inspector asks. */
  const speedFloorOf = React.useCallback((block: TimelineBlock) => {
    if (!block.clipId) return 0;
    const model = editModel();
    return slowestSpeed(model, [block.clipId, ...linkedIds(model, [block.clipId]).filter((id) => id !== block.clipId)]);
  }, [editModel]);
  const blocksRef = React.useRef<readonly TimelineBlock[]>([]);
  blocksRef.current = React.useMemo(() => timelineTracks.flatMap((tr) => tr.blocks), [timelineTracks]);
  /* the film's pages that could not be drawn (their probe failed), each with why: marked on their clips, said over the
     picture while the playhead is on one, and no pictures of them asked for (lib/page-failures) */
  const failedPages = React.useMemo(() => failedPagesOf(blocksRef.current, pageFailures, t),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timelineTracks, pageFailures, t]);
  /* Until the first draw, use the duration already known for this revision or the length the timeline can read.
     If the preview fails, use the timeline's length without the stand-ins for clips that have no length. */
  const cachedDuration = !film.film && !previewError && layoutFilm && initial && (!candidate || candidate.rev === initial.rev)
    ? loaded?.project.duration ?? 0 : 0;
  const durationBlocks = film.film ? blocksRef.current : baseTracks.flatMap((track) => track.blocks);
  const totalMs = info && !previewError ? drawnMs : cachedDuration > 0.001 ? Math.round(cachedDuration * 1000)
    : durationBlocks.reduce((end, b) => (b.noLength || b.cue ? end : Math.max(end, Math.round(b.endMs))), 0);
  /* Only a saved paste may move the clock. An unrelated edit can extend the film past a parked choice,
     and our own preview can reach it while the paste is still being saved. */
  React.useLayoutEffect(() => {
    if (!tailPaste || !inFront || magnet) return;
    if (tailPaste.state !== 'saved') {
      if (tailPaste.state === 'parked' && tailPaste.atMs <= totalMs) setTailPaste(null);
      return;
    }
    const { clipAtMs, clipId } = tailPaste;
    if (!film.film?.tracks.some((tr) => !tr.hidden && tr.clips.some((c) => !c.disabled && c.id === clipId && Math.round((c.at ?? 0) * 1000) === clipAtMs))) {
      setTailPaste(null);
      return;
    }
    const start = info && pastedStartMs(tailPaste, info);
    if (start != null) seek(start);
  }, [tailPaste, film.film, info, totalMs, inFront, magnet, seek]);
  /** So many frames on (or back) from the frame the playhead is on, so stepping never drifts. */
  const stepBy = React.useCallback((frames: number) => {
    pause();
    stepTo(Math.max(0, Math.min(totalMs, stepFrames(stepping.current?.ms ?? player.current.time() * 1000, frames))));
  }, [pause, stepTo, totalMs]);
  /* before the preview is up (a long film still loading), that reading is the film's length too: the playhead moves
     and plays at once, the picture and the sound join it as they come (see onInfo) */
  React.useEffect(() => {
    if (!info) player.current.duration = totalMs / 1000;
  }, [info, totalMs]);

  /* ── the project's editor settings (`.openfilm/settings.json`): its frame rate, its tracks' names ── */
  const [settings, setSettings] = React.useState<ProjectSettings | null>(null);
  const trackHeights = React.useMemo(() => trackHeightsOf(settings?.trackHeights ?? [], film.film?.tracks ?? []), [settings?.trackHeights, film.film]);
  React.useEffect(() => {
    setSettings(null);
    void filmApi.settings(projectId).then(setSettings, () => setSettings({}));
  }, [projectId]);
  const patchSettings = React.useCallback((patch: Parameters<typeof filmApi.patchSettings>[1]) =>
    filmApi.patchSettings(projectId, patch).then(setSettings, (e: Error) => { toast.showError(e.message); }), [projectId, toast]);
  /* the rate frames are counted in: the project's own, else its first footage's (on the film by time, then the
     project's other videos), else 30 */
  const footageRate = React.useMemo(() => footageFps([
    // Single-image demuxers report a nominal rate, including 25 fps for PNG. Only footage sets project time.
    ...timelineTracks.flatMap((tr) => tr.blocks).filter((b) => b.kind === 'video' && b.src && !filmSrcIsStill(b.src)).sort((a, b) => a.startMs - b.startMs).map((b) => facts.get(b.src!)?.fps),
    ...(rawListing?.files ?? []).filter((f) => f.kind === 'video').map((f) => facts.get(f.path)?.fps),
  ]), [timelineTracks, rawListing, facts]);
  const projectFps = settings?.fps ?? footageRate;
  /* stretches that play late, rendered in the background to play smoothly (editor/use-preview-renders) */
  const { renders: rendersOn, stats: statsOn } = usePreviewPrefs();
  /* the project's files as the film's pages are drawn from them: a change only to its covers (covers/, the cover design
     writing them) asks none of the timeline's pictures again and renders none of the film again */
  const [pageFilesTick, setPageFilesTick] = React.useState(0);
  React.useEffect(() => projectEvents(projectId, (event) => {
    if (event.type !== 'files' || (event.paths?.length && event.paths.every(isCoverPath))) return;
    setPageFilesTick((n) => n + 1);
  }), [projectId]);
  const [renderInTab, setRenderInTab] = React.useState(true);
  const allowRenders = rendersOn && !previewPaused && !trialShown;
  const previewRenders = usePreviewRenders({ projectId, folder, fps: exactRate(projectFps), playing: playing || preparingPlayback, on: inFront && renderInTab && allowRenders, lowMemory, film: film.film, files: pageFilesTick, preview, duration: totalMs / 1000 });
  /* Settings → Developer: how playing goes, in the viewer's corner, said about once a second */
  const showingStats = statsOn && playing;
  const [played, setPlayed] = React.useState<PlayedReport | null>(null);
  React.useEffect(() => { if (!showingStats) setPlayed(null); }, [showingStats]);
  const renderPreview = React.useCallback((clipId?: string) => {
    const range = rangeNowRef.current;
    const block = clipId ? blocksRef.current.find((b) => b.clipId === clipId) : blocksRef.current.find((b) => b.kind === 'video' && b.startMs <= player.current.time() * 1000 && b.endMs > player.current.time() * 1000);
    const a = range ? range.startMs / 1000 : block ? block.startMs / 1000 : Math.max(0, player.current.time());
    const b = range ? range.endMs / 1000 : block ? block.endMs / 1000 : Math.min(totalMs / 1000, a + 5);
    pause(); writePreviewPref('renders', true); previewRenders.request([[Math.max(0, a), Math.min(totalMs / 1000, b)]]);
  }, [previewRenders.request, totalMs, pause]);
  const visionPreview = { ...previewRenders, render: renderPreview };
  const onPlayed = React.useCallback((report: PlayedReport) => {
    previewRenders.onPlayed(report);
    if (showingStats) setPlayed(report);
  }, [previewRenders, showingStats]);
  /* the rate frames are counted in is the page's one: the timeline in front's (one kept behind, of another rate, or
     one let go, never sets it under the one shown) */
  React.useEffect(() => { if (inFront) setTimecodeFps(projectFps); }, [projectFps, inFront]);
  /* gone behind (another conversation's Cut in front, or another page): it stops playing, as nothing of it is seen */
  const tabShown = React.useRef(true);
  const hasPreviewWork = allowRenders && previewRenders.total > 0;
  const syncForeground = React.useEffectEvent(() => {
    const foreground = inFront && tabShown.current;
    if (!foreground && (player.current.playing || playPending.current || shuttleFrame.current || playSoon.current)) pause();
    player.current.setForeground(foreground);
    const next = previewPauseFor(previewPause, foreground, lowMemory);
    if (next !== previewPause) {
      if (next === 'memory') releasePreview();
      setPreviewPause(current => previewPauseFor(current, foreground, lowMemory));
    }
    // A tab change alone need not redraw the timeline. Follow it in React only while there are previews to manage.
    if (hasPreviewWork) setRenderInTab(tabShown.current);
  });
  React.useLayoutEffect(() => { syncForeground(); }, [inFront, hasPreviewWork, lowMemory, previewPause]);
  React.useEffect(() => {
    const tabs = studioHost?.tabs;
    if (!tabs) {
      const shown = () => { tabShown.current = !document.hidden; syncForeground(); };
      document.addEventListener('visibilitychange', shown);
      shown();
      return () => document.removeEventListener('visibilitychange', shown);
    }
    if (studioHost?.windows?.self) return;
    let live = true;
    let latest: { id: string; active: boolean }[] | undefined;
    let self: string | null = null;
    const update = (list: { id: string; active: boolean }[]) => {
      latest = list;
      if (!live || !self) return;
      const shown = list.some((tab) => tab.id === self && tab.active);
      if (shown === tabShown.current) return;
      tabShown.current = shown;
      syncForeground();
    };
    const off = tabs.onChange(update);
    void tabs.list().then((state) => { self = state.self; update(latest ?? state.tabs); }, () => {});
    return () => { live = false; off(); };
  }, []);
  React.useEffect(() => () => { if (inFrontRef.current) setTimecodeFps(30); }, []);
  const frameRate = React.useMemo(() => ({ fps: projectFps, fromFootage: settings?.fps == null, onChange: (fps: number) => patchSettings({ fps }) }), [projectFps, settings, patchSettings]);

  const personal = React.useSyncExternalStore(watchKeepsakeScope, keepsakeScope, () => null);
  React.useEffect(() => {
    if (!personal || film.writing) return;
    filmProgress(projectId, (session) => {
      session.update({ fps: projectFps, spans, media: mediaFacts, sounds: info?.sounds ?? [], cues: cuesOf, outer: loaded?.outer }, film.film);
    });
  }, [personal, projectId, projectFps, spans, mediaFacts, info, cuesOf, film.film, film.writing, loaded?.outer]);
  React.useEffect(() => {
    if (ungraded) filmProgress(projectId, (session) => session.compare(timeRef.current / 1000));
  }, [ungraded, projectId]);

  /* selection, by clip id: a block's own id is its place, and that changes when it moves */
  const lockedSelection = React.useMemo(() => new Set(timelineTracks.filter((tr) => tr.locked)
    .flatMap((tr) => tr.blocks.map((b) => b.clipId ?? b.id))), [timelineTracks]);
  const lockedSelectionRef = React.useRef(lockedSelection);
  lockedSelectionRef.current = lockedSelection;
  const [storedSelectedKeys, writeSelectedKeys] = React.useState<readonly string[]>([]);
  const selectedKeys = React.useMemo(() => storedSelectedKeys.some((key) => lockedSelection.has(key))
    ? storedSelectedKeys.filter((key) => !lockedSelection.has(key)) : storedSelectedKeys, [lockedSelection, storedSelectedKeys]);
  const setSelectedKeys = React.useCallback((update: React.SetStateAction<readonly string[]>) => {
    writeSelectedKeys((keys) => {
      const next = typeof update === 'function' ? update(keys) : update;
      const locked = lockedSelectionRef.current;
      return next.some((key) => locked.has(key)) ? next.filter((key) => !locked.has(key)) : next;
    });
  }, []);
  React.useLayoutEffect(() => {
    if (selectedKeys !== storedSelectedKeys) writeSelectedKeys(selectedKeys);
  }, [selectedKeys, storedSelectedKeys]);
  const selectedKeysRef = React.useRef(selectedKeys);
  selectedKeysRef.current = selectedKeys;
  const selectedBlocks = React.useMemo(() => {
    const keys = new Set(selectedKeys);
    return blocksRef.current.filter((b) => keys.has(b.clipId ?? b.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timelineTracks, selectedKeys]);
  const selectedIds = React.useMemo(() => selectedBlocks.map((b) => b.id), [selectedBlocks]);
  /* the clips of film.html among them: a caption track's cues are picked with them, and have their own inspector */
  const selectedClips = React.useMemo(() => selectedBlocks.filter((b) => !b.cue), [selectedBlocks]);
  /** The pieces of the shot in hand (a transition's head and its rest, two halves of a clip both picked), in time; null: no such. */
  const shotInHand = React.useMemo(() => {
    const said = (b: TimelineBlock) => { const p = parseFilmDocLoc(b.loc ?? ''); return saidInPage(p && filmRef.current?.tracks[p.track]?.clips[p.clip]?.overrides); };
    return selectedClips.length > 1 && wholeInHand(selectedClips, said) ? [...selectedClips].sort((a, b) => a.startMs - b.startMs) : null;
  }, [selectedClips]);
  const shotInHandRef = React.useRef(shotInHand);
  shotInHandRef.current = shotInHand;
  /** The clip at `loc` with the other pieces of the shot it is one of: those a transition linked to it, or those in hand with it. */
  const shotAt = React.useCallback((loc: string): readonly TimelineBlock[] => {
    const held = shotInHandRef.current;
    if (held?.some((b) => b.loc === loc)) return held;
    const block = blocksRef.current.find((b) => b.loc === loc);
    if (!block?.clipId) return block ? [block] : [];
    const linked = new Set(linkedIds(editModelOf(tracksRef.current, clipLinksRef.current), [block.clipId]));
    return piecesOf(block, blocksRef.current.filter((b) => b.clipId && b.loc && linked.has(b.clipId)));
  }, []);
  /* the timeline's commands (⌘B, Q / W, ⌥← / →, its switches), for the keys bound here */
  const timelineCommands = React.useRef<TimelineCommands | null>(null);
  /**
   * The picture has the keyboard (the last press was on it; the inspector and the picture's own bars and menus keep
   * it): ⌘ and the arrow keys move what is in hand there. The arrows alone move the playhead, wherever the press was.
   * The frame round what is in hand is the only mark: a ring round the whole picture read as the picture being selected.
   */
  const [viewerFocus, setViewerFocus] = React.useState(false);
  React.useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (el?.closest?.('[data-viewer-picture]')) { setViewerFocus(true); return; }
      if (el?.closest?.('[data-film-inspector], [role="menu"], [data-popover-panel]')) return;
      setViewerFocus(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);

  /* ── layout ── */
  /* how the window is laid out is the shell's (shell/layout, shell/arrangement): it lays out the edit's blocks (the
     viewer, the layers, the inspector, the timeline) wherever the arrangement shown puts them, and the edit draws each
     into its place (InBlock). What the edit reads of where they are (`arrangement`): their places by id, the room they
     share where the panels are docked, and their boxes where they float. How each is drawn there (the timeline fitted
     to its tracks, the inspector left out of a narrow window while idle) is the edit's (editSizes below), told to the
     shell through the wiring (`blocks`). A block shown or hidden here is told with `openBlock` */
  const own = React.useMemo(() => {
    const places: Record<string, BlockPlace> = {}, free: Record<string, DockRect> = {};
    for (const block of arrangement.spec.blocks) {
      if (block.owner !== 'cut') continue;
      const place = arrangement.layout.blocks[block.key], box = arrangement.free?.[block.key];
      if (place) places[block.id] = place;
      if (box) free[block.id] = box;
    }
    return { places, free: arrangement.free ? free : null };
  }, [arrangement]);
  const timelineOpen = Boolean(own.places.timeline?.open);
  const inspectorOpen = Boolean(own.places.inspector?.open);
  const [inspectorRequested, setInspectorRequested] = React.useState(false);
  const setLayersPaneOpen = React.useCallback((value: boolean) => openBlock('cut', 'layers', value), [openBlock]);
  const setInspectorOpen = React.useCallback((value: boolean) => {
    if (!value) setInspectorRequested(false);
    openBlock('cut', 'inspector', value);
  }, [openBlock]);
  const layersPaneRef = React.useRef<HTMLDivElement | null>(null);
  const closeInspector = React.useCallback(() => setInspectorOpen(false), [setInspectorOpen]);
  /* the timeline fits its tracks (not taller than they need, up to 45% of the window) unless the person dragged it */
  const sizingTracks = film.film ? timelineTracks : baseTracks;
  const colorRows = React.useMemo(() => colorLayerRows(film.film?.colorLayers ?? []), [film.film?.colorLayers]);
  const colorStripH = Math.max(1, colorRows.length) * OVERLAY_TRACK_H;
  const fitTimelineHeight = React.useRef<number>(TIMELINE_H);
  if (!pendingDrops.length) {
    const cap = Math.round(window.innerHeight * 0.45);
    const fit = timelineFitHeight(sizingTracks) + (sizingTracks.some(colorStripHost) ? colorStripH : 0);
    fitTimelineHeight.current = Math.max(TIMELINE_H, Math.min(fit, cap));
  }
  /* one height for the project's timelines kept in the window: the editor keeps its place from one to another */
  const timelineFit = useProjectTimelineFit(loaded?.outer?.kind === 'timeline' ? loaded.outer.id : projectId, projectId, fitTimelineHeight.current);
  const timelineMin = Math.max(MIN_DOCK_H, timelineMinimumHeight(sizingTracks, trackHeights));

  /* what is selected in the picture: a layer of a page, or a clip in hand */
  const [stageElement, setStageElement] = React.useState<StageElement | null>(null);
  React.useLayoutEffect(() => {
    if (stageElement?.clipLoc && anyLocked(film.film, [stageElement.clipLoc])) setStageElement(null);
  }, [film.film, stageElement]);
  /* the inspector's font menu: this project's fonts, for the page the layer in hand is in */
  const stageClipLoc = stageElement?.clipLoc;
  const fontScope = React.useMemo<FontScope>(() => {
    const src = stageClipLoc ? blocksRef.current.find((b) => b.loc === stageClipLoc)?.src : undefined;
    return { projectId, folder, page: src && filmSrcIsPage(src) ? src : null, tick: pageFilesTick };
  }, [projectId, folder, stageClipLoc, pageFilesTick, timelineTracks]);
  const stageElementRef = React.useRef(stageElement);
  stageElementRef.current = stageElement;
  /* the inspector shows a media file, or what is selected */
  const [pickedMedia, setPickedMedia] = React.useState<WorkspaceResource | null>(null);
  const dismissLibraryPreview = React.useRef<() => boolean>(() => false);
  const [libraryPreviewBar, setLibraryPreviewBar] = React.useState<HTMLDivElement | null>(null);
  const [libraryPreviewPicture, setLibraryPreviewPicture] = React.useState<HTMLDivElement | null>(null);
  /* the file picked is one of Saved (lib/saved): shown from there, and brought into the project when it is used */
  const [pickedSaved, setPickedSaved] = React.useState(false);
  /* the file picked is one of another project's media (the drawer's Projects): shown from there, copied in when used */
  const [pickedFrom, setPickedFrom] = React.useState<{ project: string; sources: MediaSources } | null>(null);
  /* only looked at, from where the Library says it is read (a free photo not taken yet): the Library puts it in */
  const [pickedFar, setPickedFar] = React.useState<MediaSources | null>(null);
  /* what the inspector shows: the selection, the cues picked ('captions'), captions being made ('make-captions', the
     timeline's 字幕), or a file of the media */
  const [inspectorContent, setInspectorContent] = React.useState<'selection' | 'captions' | 'make-captions' | 'color-layer' | WorkspaceResource>('selection');
  const [colorLayerId, setColorLayerId] = React.useState<string | null>(null);
  const subs = useFilmSubtitles(projectId);
  /* Refresh shot corrections on film events and record a single undo step for each successful edit. */
  const colorFilterState = useColorFilterTrack(projectId);
  const colorFilterNotify = React.useCallback((message: string, kind?: 'info' | 'error') => {
    if (kind === 'error') toast.showError(message); else toast.show(message);
  }, [toast]);
  const paramSteps = React.useRef(new WeakSet<() => Promise<string | null>>());
  const colorFilterActions = useColorFilterActions({
    projectId,
    record: film.record,
    commitParam(label, step) {
      paramSteps.current.add(step.redo);
      return film.commitOutside(label, step);
    },
    previewParam(entry, text, drag, linkedTexts) {
      // Keep the clip's input, other looks, and output in their original order.
      for (const track of filmRef.current?.tracks ?? []) for (const clip of track.clips) {
        if (!clip.id || !entry.scopeClipIds.includes(clip.id)) continue;
        const files = chainOf(clip.style);
        if (!files.includes(entry.layerPath)) continue;
        const draft = text == null ? { written: true } : { files, texts: { [entry.layerPath]: text, ...linkedTexts }, drag: drag ?? null };
        void preview.current?.stage?.('grade', { id: clip.id, draft });
      }
    },
    refreshFilm: film.refresh,
    refreshFilters: colorFilterState.refresh,
    notify: colorFilterNotify,
  });
  const colorFilterClipChains = React.useMemo(() => {
    const out = new Map<string, string[]>();
    for (const track of film.film?.tracks ?? []) {
      for (const clip of track.clips ?? []) {
        if (!clip || !clip.id) continue;
        out.set(clip.id, chainOf(clip.style));
      }
    }
    return out;
  }, [film.film]);
  /** Cues of a caption track picked (on its row, or on the picture): their look and words in the inspector. */
  const showCaptionLook = React.useCallback(() => {
    // The second press can land on the picture after the inspector moves the cue.
    // A late response from the picture must not take the selection back.
    stageControl.current?.cancelPendingPick();
    setSelectedKeys((keys) => keys.filter((k) => isCueClip(k)));
    setStageElement(null);
    setInspectorContent('captions');
    setInspectorOpen(true);
  }, []);
  /** `quiet`: only looked at, as what is held over the film is: the inspector stays as it is, open or closed. */
  const pickMedia = React.useCallback((file: WorkspaceResource | null, quiet = false) => {
    if (file) { dismissLibraryPreview.current(); pause(); }
    setPickedMedia(file);
    /* one of the project's, unless the Saved pane says otherwise right after (pickSaved), or another project's */
    setPickedSaved(false);
    setPickedFrom(null);
    setPickedFar(null);
    if (file) { setInspectorContent(file); if (!quiet) setInspectorOpen(true); }
    else setInspectorContent((c) => (typeof c === 'object' ? 'selection' : c));
  }, [pause]);
  /* Blank space anywhere in the workspace dismisses a source preview. Controls and selectable items handle their
     own presses, including the timeline, which also returns from preview on a clip click. */
  React.useEffect(() => {
    const interactive = [
      'button, a[href], input, select, textarea, [contenteditable], [draggable="true"]',
      '[role="button"], [role="tab"], [role="slider"], [role="treeitem"], [role="menu"], [role="listbox"], [role="dialog"]',
      '[data-media-key], [data-library-card], [data-library-audio], [data-library-voice], [data-asset-preview-control]',
      '[data-workspace-timeline], [data-popover-panel]',
    ].join(', ');
    const onDown = (event: PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      /* a source preview's own surface can be dragged onto the film, yet beside its picture it is blank space */
      const hit = event.target.closest(interactive);
      if (hit && !hit.matches('[data-source-drag]')) return;
      dismissLibraryPreview.current();
      /* the Library beside the film lets go of what it holds itself; what is tried is moved on the picture */
      if (event.target.closest('[data-film-library], [data-film-tried]')) return;
      cutHandRef.current?.letGo();
      if (pickedMedia) pickMedia(null);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [pickedMedia, pickMedia]);
  /* a caption's cues picked on the timeline are the picked cues of the caption inspector and the picture too, and
     those picked there are picked on the timeline (one selection, seen in three places) */
  const fromTimeline = React.useRef(false);
  const onTimelineSelected = React.useCallback((ids: readonly string[]) => {
    const selected = new Set(ids);
    const picked = blocksRef.current.filter((b) => selected.has(b.id) && !lockedSelectionRef.current.has(b.clipId ?? b.id));
    setSelectedKeys(picked.map((b) => b.clipId ?? b.id));
    setPickedTransition(null);
    const cues = picked.flatMap((b) => (b.cue ? [b.cue] : []));
    const src = cues[0]?.src;
    const next = src && cues.every((c) => c.src === src) ? { src, ids: new Set(cues.map((c) => c.id)) } : null;
    const now = captionSelectionNow();
    /* told only when it changes (the effect below then knows it came from here) */
    if (next?.src !== now?.src || next?.ids.size !== now?.ids.size || [...(next?.ids ?? [])].some((id) => !now?.ids.has(id))) {
      fromTimeline.current = true;
      setCaptionSelection(next);
    }
    if (picked.length) {
      setInspectorContent(cues.length === picked.length ? 'captions' : 'selection');
      setInspectorOpen(true);
      setStageElement((el) => (el && el.kind !== 'clip' ? null : el));
    }
  }, [setSelectedKeys]);
  const cuePick = useCaptionSelection();
  React.useEffect(() => {
    if (fromTimeline.current) { fromTimeline.current = false; return; }
    const cues = cuePick ? [...cuePick.ids].map((id) => cueClipId(cuePick.src, id)) : [];
    setSelectedKeys((keys) => {
      const next = [...keys.filter((k) => !isCueClip(k)), ...cues];
      return next.length === keys.length && next.every((k, i) => k === keys[i]) ? keys : next;
    });
  }, [cuePick]);
  const inspectorIdle = inspectorContent === 'selection' && !stageElement && !selectedBlocks.length;
  /**
   * How the edit's blocks are drawn where the panels are docked, in `room` (the row's width beside the viewer, the
   * column's height; 0: not measured yet), with their places (by id) and, where the panels float, their boxes.
   */
  const editSizes = React.useCallback((room: BlockRoom, places: Readonly<Record<string, BlockPlace>>, free: Readonly<Partial<Record<string, DockRect>>> | null) => {
    const { width: rowWidth, height: colHeight } = room;
    /* a height the person dragged is theirs, as tall as the picture's minimum allows; until then the tracks' fit (not
       taller than they need, nor than 45% of the column) */
    const storedTimelineHeight = places.timeline?.size ?? null;
    const timelineHeight = storedTimelineHeight ?? timelineFit;
    const timelineTallest = colHeight ? Math.max(MIN_DOCK_H, colHeight - MIN_STAGE_H - DOCK_GAP) : Infinity;
    const timelineMinHeight = Math.min(timelineMin, timelineTallest);
    const preferredTimelineHeight = storedTimelineHeight !== null
      ? Math.min(timelineHeight ?? TIMELINE_H, timelineTallest)
      : colHeight
        ? Math.min(timelineHeight, timelineTallest, timelineFit + TIMELINE_SPARE, Math.max(MIN_DOCK_H, Math.round(colHeight * TIMELINE_SHARE)))
        : Math.min(timelineHeight ?? TIMELINE_H, timelineFit + TIMELINE_SPARE);
    const timelineShownHeight = Math.max(timelineMinHeight, preferredTimelineHeight);
    const rowNarrow = rowWidth > 0 && rowWidth < MIN_VIEWER + DEFAULT_INSPECTOR + 240;
    /* A narrow editor hides the idle inspector until the person asks to see it. */
    const inspectorShown = Boolean(places.inspector?.open) && (Boolean(free) || inspectorRequested || !(rowNarrow && inspectorIdle));
    const inspectorWanted = places.inspector?.size ?? DEFAULT_INSPECTOR;
    const inspectorShownWidth = free?.inspector?.width ?? (rowWidth && inspectorShown ? Math.max(200, Math.min(inspectorWanted, rowWidth - MIN_VIEWER - 8)) : inspectorWanted);
    const layersWidth = places.layers?.size ?? 240;
    const layersRoom = rowWidth - (inspectorShown ? inspectorShownWidth : 0) - MIN_VIEWER - 16;
    const layersShownWidth = free?.layers?.width ?? (rowWidth ? Math.min(layersWidth, layersRoom) : layersWidth);
    const layersFit = Boolean(free) || !rowWidth || layersShownWidth >= 180;
    const layersShown = Boolean(places.layers?.open) && layersFit;
    return {
      timelineShownHeight, timelineMinHeight, timelineShown: Boolean(places.timeline?.open), inspectorShown, inspectorShownWidth,
      layersWidth, layersShownWidth, layersFit, layersShown,
    };
  }, [timelineFit, timelineMin, inspectorIdle, inspectorRequested]);
  const { inspectorShown, inspectorShownWidth, layersShownWidth, layersFit, layersShown } = editSizes(arrangement.room, own.places, own.free);
  const toggleInspector = () => {
    if (!inspectorShown) setInspectorRequested(true);
    setInspectorOpen(!inspectorShown);
  };

  /* ── edits: the timeline's and the inspector's, turned into the server's operations by clip id ── */
  /**
   * Every edit goes through here: what the arrow keys moved on the picture and is not written yet is written first, so
   * it is a step of its own before this one (and is never written after an undo, over it).
   */
  const filmEdit = film.edit;
  const filmRecord = film.record;
  const filmHold = film.hold;
  const edit = React.useCallback(async (ops: Op[], label?: string, quiet?: boolean, outside?: OutsideStep): Promise<string | null> => {
    stageControl.current?.flushPending();
    /* a text of the library put in without a box of its own would be laid out over the whole picture, its words in
       the middle of an empty page as big as the frame: it gets its catalog shape's box (libraryBox) */
    ops = ops.map((op) => {
      if (op.op !== 'insert') return op;
      const clip = op.clip as { src?: string; box?: unknown; size?: unknown } | undefined;
      if (!clip?.src || clip.box || clip.size || !isLibraryText(clip.src)) return op;
      const folder = /^saved\/openfilm\/text-([^/]+)\//.exec(clip.src)?.[1] ?? '';
      const item = builtInItem(`${BUILT_IN}/text/${folder}`) ?? builtInItem(`${BUILT_IN}/${TEXT_COMPONENT}`);
      const box = libraryBox(item ?? { w: 1600, h: 260, fit: 0.14 }, stageRef.current ?? { w: 1920, h: 1080 });
      return box ? { ...op, clip: { ...op.clip, box, size: { w: box.w, h: box.h } } as never } : op;
    });
    /* the caption tracks' cues are clips of the timeline (lib/caption-blocks): what an edit does to them is written to
       their files first, and is one undo step with what it does to film.html */
    const current = filmRef.current;
    if (!current || outside || !current.tracks.some((tr) => tr.captions)) return filmEdit(ops, label, quiet, outside);
    const split = cueEditOf(current as never, ops, (src) => captionTrackNow(projectId, src), copiedClips.get()?.cues ?? NO_CUES);
    if (!split) return t('plugin.cut.captionTrack.onlyCues');
    const cues = split.files.length ? await writeCaptionTracksWith(projectId, split.files) : null;
    if (typeof cues === 'string') return cues;
    const followSelection = () => {
      const sel = captionSelectionNow();
      if (!sel || !split.moved?.length) return;
      const picked = [...sel.ids].map((id) => split.moved!.find((c) => c.from === cueClipId(sel.src, id)) ?? { src: sel.src, id });
      const src = picked[0]?.src;
      setCaptionSelection(src && picked.every((c) => c.src === src) ? { src, ids: new Set(picked.map((c) => c.id)) } : null);
    };
    /* Empty caption tracks remain available for another caption or a drag back onto them. Removing a whole track is
       explicit (the track's menu), rather than a side effect of moving or deleting its last cue. */
    const filmOps = split.ops;
    if (!filmOps.length) {
      if (cues) filmRecord(label ?? 'plugin.cut.history.stepEdit', cues);
      followSelection();
      return null;
    }
    const why = await filmEdit(filmOps, label, quiet, cues ?? undefined);
    if (why && cues) await cues.undo();
    if (!why) followSelection();
    return why;
  }, [filmEdit, filmRecord, projectId, t]);
  /** `quiet`: the caller shows why an edit was refused itself (the inspector does, beside its field); `outside`: files
      written with it, one step with it */
  const editBlocks = React.useCallback((given: ClipEdit[], quiet = false, outside?: OutsideStep): Promise<string | null> => {
    const current = filmRef.current;
    /* a box changed (on the picture, by its fields) while its position, scale or rotation moves: a keyframe at the
       playhead for those, as an animation editor keys a value changed with its stopwatch on (lib/whole-shot keyedBoxes);
       an edit that writes the clip's keyframes itself is taken as it is */
    const boxed = new Map(given.flatMap((e) => {
      if (e.prop !== 'box' || !e.value || given.some((o) => o.loc === e.loc && o.prop === 'motion')) return [];
      const id = clipIdAt(current, e.loc);
      const clip = id ? current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id) : null;
      const block = blocksRef.current.find((bl) => bl.clipId === id);
      if (!clip || !block?.size) return [];
      return [[e, { ...block, was: clip.box ?? {}, now: e.value, own: block.size, motion: readMotion(clip as { id: string; style?: string }, current?.keyframes) } as BoxChange] as const];
    }));
    const keyed = keyedBoxes([...boxed.values()], timeRef.current, 1 / Math.max(1, projectFps)), changes = [...boxed.keys()];
    const asked = given.flatMap((e): ClipEdit[] => {
      const next = keyed[changes.indexOf(e)];
      if (!next) return [e];
      return [{ loc: e.loc, prop: 'box', value: Object.keys(next.box).length ? next.box as Record<string, number> : null }, { loc: e.loc, prop: 'motion', value: next.motion as unknown as Record<string, unknown> }];
    });
    /* a locked track is the person's: nothing on it changes, whichever way the edit came (the picture, the inspector) */
    if (lockedEdits(asked, current).length) return Promise.resolve(t('plugin.cut.timeline.trackLocked'));
    const edits = apartOnTracks(asked, blocksRef.current);
    const mapped = edits.map((e) => ({ clip: clipIdAt(current, e.loc), prop: e.prop, value: e.value }));
    if (mapped.some((e) => !e.clip)) return Promise.resolve(t('plugin.cut.timeline.editFail'));
    return edit([{ op: 'props', edits: mapped as { clip: string; prop: string; value: never }[] }], editStepLabel(edits, tracksRef.current), quiet, outside);
  }, [edit, t, projectFps]);
  /* the film's clips by id: the timeline asks of each of its blocks as it draws, hundreds of them */
  const filmClipById = React.useMemo(() => new Map((film.film?.tracks ?? []).flatMap((tr) => tr.clips.map((c) => [c.id, c] as const))), [film.film]);
  const motionOfBlock = React.useCallback((block: TimelineBlock | null): Motion => {
    const clip = block?.clipId ? filmClipById.get(block.clipId) : null;
    return clip ? readMotion(clip as { id: string; style?: string }, film.film?.keyframes) : {};
  }, [film.film, filmClipById]);
  /* where a clip's keyframes have its picture at the playhead: its frame on the picture is drawn there */
  const poseOf = React.useCallback((clipId: string) => {
    const block = blocksRef.current.find((b) => b.clipId === clipId);
    if (!block) return null;
    const local = Math.min(Math.max((timeRef.current - block.startMs) / 1000, 0), (block.endMs - block.startMs) / 1000);
    const style = (film.film?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === clipId) as { style?: string } | undefined)?.style ?? '';
    const still = (p: 'ax' | 'ay') => { const n = Number.parseFloat(declared(style, `--fx-${p}`) ?? ''); return Number.isFinite(n) ? n : 0; };
    return poseAt(motionOfBlock(block), local, { ax: still('ax'), ay: still('ay') });
  }, [motionOfBlock, film.film]);
  const stagePoseKey = playing ? '' : JSON.stringify(selectedBlocks.filter((b) => b.clipId && b.loc && (selectedBlocks.length === 1 || (timeMs >= b.startMs && timeMs <= b.endMs))).map((b) => poseOf(b.clipId!)));
  /* keyframes copied from a clip's bar (⌘C on a moment), to be pasted at the playhead */
  const copiedMotionRef = React.useRef<CopiedKeys | null>(null);
  /* the marks of a clip's keyframes on its bar (Timeline motionKeys): every keyframe of its own at a moment moved,
     given a curve to the next, copied or taken away, in one step; a clip a transition cut in two is one clip here too */
  const motionKeysHost = React.useMemo<MotionKeysHost>(() => {
    const shotOf = (block: TimelineBlock) => {
      const held = block.loc ? shotAt(block.loc) : [], pieces = held.length ? held : [block];
      const start = pieces[0]!.startMs, from = pieces.map((p) => (p.startMs - start) / 1000);
      return { pieces, from, into: block.startMs - start, motion: pieces.length > 1 ? wholeMotion(pieces.map(motionOfBlock), from) : motionOfBlock(block) };
    };
    const at = (block: TimelineBlock, blockMs: number) => {
      const { motion, into } = shotOf(block), ms = blockMs + into;
      const half = 500 / Math.max(1, projectFps);
      const ids = new Set<string>();
      for (const [prop, keys] of Object.entries(motion) as [keyof Motion, Motion[keyof Motion]][]) {
        for (const k of keys ?? []) if (Math.abs(k.t * 1000 - ms) < half) ids.add(keyId(prop, k.t));
      }
      return { motion, ids };
    };
    const write = (block: TimelineBlock, motion: Motion) => {
      const { pieces, from } = shotOf(block);
      const edits = pieces.flatMap((p, i): ClipEdit[] => (p.loc ? [{ loc: p.loc, prop: 'motion', value: pieceMotion(motion, from[i]!) as unknown as Record<string, unknown> }] : []));
      if (edits.length) void editBlocks(edits).then((why) => { if (why) toast.show(why); });
    };
    return {
      move: (block, fromMs, toMs) => { const { motion, ids } = at(block, fromMs); if (ids.size) write(block, movedKeys(motion, ids, (toMs - fromMs) / 1000)); },
      remove: (block, ms) => { const { motion, ids } = at(block, ms); if (ids.size) write(block, withoutKeys(motion, ids)); },
      ease: (block, ms, ease: MotionKeyEase) => { const { motion, ids } = at(block, ms); if (ids.size) write(block, curvedMotion(motion, ids, ease)); },
      easeAt: (block, ms) => { const { motion, ids } = at(block, ms); return ids.size ? curveAt(motion, ids) : null; },
      copy: (block, ms) => { const { motion, ids } = at(block, ms); const copied = ids.size ? copiedKeys(motion, ids) : null; if (copied) copiedMotionRef.current = copied; },
      paste: (block, ms) => {
        const copied = copiedMotionRef.current;
        if (!copied) return false;
        const { motion, into } = shotOf(block);
        write(block, pastedKeys(motion, copied, (ms + into) / 1000, 1 / Math.max(1, projectFps)).motion);
        return true;
      },
    };
  }, [motionOfBlock, editBlocks, projectFps, toast, shotAt]);
  /* the inspector's keyframes (FilmInspector motion): the diamonds beside a clip's Position & size and its Opacity */
  const inspectorMotion = React.useMemo<InspectorMotion>(() => ({
    of: (clipId) => motionOfBlock(blocksRef.current.find((b) => b.clipId === clipId) ?? null),
  }), [motionOfBlock]);
  /* ── what other plugins read of Cut and add to it (extend/: its plug-in points), each drawn while its plugin is on ── */
  const pluginsOn = usePluginsOn(projectId);
  const cutClips = React.useMemo<CutClip[]>(() => selectedClips.flatMap((b) => {
    const clip = b.clipId ? filmClipById.get(b.clipId) : undefined;
    const kind = clip ? (clip.sound ? 'sound' : filmSrcKind(clip.src)) : null;
    return clip && kind ? [{ id: clip.id, kind, src: clip.src, startMs: b.startMs, endMs: b.endMs }] : [];
  }), [selectedClips, filmClipById]);
  const cutAudio = React.useMemo(() => audioClips(baseTracks), [baseTracks]);
  const cutState = React.useMemo<CutState>(() => ({
    projectId, clips: cutClips, audio: cutAudio, film: film.film ?? null, timeMs, playing: playbackActive, fps: Math.max(1, projectFps),
  }), [projectId, cutClips, cutAudio, film.film, timeMs, playbackActive, projectFps]);
  const cutEdit = React.useCallback(async (changes: readonly CutChange[], files?: readonly CutFile[]): Promise<string | null> => {
    const places = new Map(blocksRef.current.map((b) => [b.clipId, b.loc]));
    const asked = changes.map((c) => ({ loc: places.get(c.clip), prop: c.prop, value: c.value }));
    if ((!asked.length && !files?.length) || asked.some((c) => !c.loc || typeof c.prop !== 'string' || !c.prop)) return t('plugin.cut.timeline.editFail');
    if (!files?.length) return editBlocks(asked as ClipEdit[]);
    /* the files first, then film.html with them as one step (lib/color-files: one changed since it was read is refused) */
    if (lockedEdits(asked as ClipEdit[], filmRef.current).length) return t('plugin.cut.timeline.trackLocked');
    return filmHold((async () => {
      const step = await writeColorFiles(projectId, files);
      if (typeof step === 'string') return step;
      const failed = asked.length ? await editBlocks(asked as ClipEdit[], false, step) : (filmRecord('plugin.cut.history.stepEdit', step), null);
      if (failed) return step.rollback(failed);
      /* a clip whose style changed, or whose style names a file written, is shown graded as written once that is
         drawn, its draft until then */
      const named = new Set(files.map((f) => f.path));
      for (const c of (filmRef.current?.tracks ?? []).flatMap((tr) => tr.clips)) {
        if (changes.some((x) => x.clip === c.id && x.prop === 'style') || chainOf(c.style).some((path) => named.has(path))) {
          void preview.current?.stage?.('grade', { id: c.id, draft: { written: true } });
        }
      }
      return null;
    })());
  }, [editBlocks, filmRecord, filmHold, projectId, t]);
  /* a clip's colour shown as a plugin's change would grade it, nothing written (the inspector's own colour does so too) */
  const cutPreview = React.useCallback((clip: string, draft: CutDraft | null) => {
    void preview.current?.stage?.('grade', { id: clip, draft: draft ? draftOf({ styles: [{ id: clip, style: draft.style }], files: [...draft.files ?? []] }, clip) : null });
  }, []);
  const cutPreviewAudio = React.useCallback((changes: readonly CutChange[] | null) => {
    player.current.previewAudio(audioDraftOf(changes));
  }, []);
  const cutPlay = React.useCallback((ms?: number) => {
    stopShuttle();
    if (ms == null && (player.current.playing || playPending.current)) return;
    stopAtRef.current = null;
    startPlayback(ms == null ? undefined : ms / 1000);
  }, [startPlayback, stopShuttle]);
  /* what other plugins read of Cut and how they edit and seek: the timeline in front's (lib/page-front) */
  React.useEffect(() => {
    if (inFront) publishCut(cutState, { edit: cutEdit, seek, preview: cutPreview, previewAudio: cutPreviewAudio, play: cutPlay, pause });
    else player.current.previewAudio(null);
  }, [cutState, cutEdit, seek, cutPreview, cutPreviewAudio, cutPlay, pause, inFront]);
  React.useEffect(() => () => { if (inFrontRef.current) publishCut(null, null); }, []);
  const cutLanguage = useLanguage();
  const sectionsAdded = useAdded(cut.inspector, pluginsOn);
  const { addedTabs, addedRows } = React.useMemo(() => {
    const addedTabs: AddedTab[] = [], addedRows: AddedRows[] = [];
    for (const s of sectionsAdded.filter((one) => showSection(one, cutClips))) {
      const key = `${s.plugin}:${s.id}`, content = <PluginBoundary plugin={s.plugin}><s.Section cut={cutState} /></PluginBoundary>;
      if (s.within) addedRows.push({ key, within: s.within, content }); else addedTabs.push({ key, label: wordsIn(s.title, cutLanguage), content });
    }
    return { addedTabs, addedRows };
  }, [sectionsAdded, cutClips, cutState, cutLanguage]);
  const lanesAdded = useAdded(cut.lanes, pluginsOn);
  /* rows plugins added under the track of the one clip in hand */
  const clipLanes = React.useMemo<ClipLanes | null>(() => {
    const clip = cutClips.length === 1 ? cutClips[0]! : null;
    const lanes = clip ? lanesAdded.filter((l) => { try { return l.when ? l.when(clip) : true; } catch { return false; } }) : [];
    if (!clip || !lanes.length) return null;
    return {
      clipId: clip.id,
      height: lanes.reduce((h, l) => h + laneHeight(l, clip, cutState), 0),
      heads: lanes.map((l) => (
        <div key={`${l.plugin}:${l.id}`} style={{ height: laneHeight(l, clip, cutState) }} className="overflow-hidden" data-plugin-lane-head={`${l.plugin}:${l.id}`}>
          <PluginBoundary plugin={l.plugin}><l.Head cut={cutState} clip={clip} /></PluginBoundary>
        </div>
      )),
      body: (pxPerMs: number) => (
        <div className="absolute top-0" style={{ left: clip.startMs * pxPerMs, width: Math.max(2, (clip.endMs - clip.startMs) * pxPerMs) }}>
          {lanes.map((l) => (
            <div key={`${l.plugin}:${l.id}`} style={{ height: laneHeight(l, clip, cutState) }} className="relative overflow-hidden" data-plugin-lane={`${l.plugin}:${l.id}`}>
              <PluginBoundary plugin={l.plugin}><l.Body cut={cutState} clip={clip} pxPerMs={pxPerMs} /></PluginBoundary>
            </div>
          ))}
        </div>
      ),
    };
  }, [cutClips, lanesAdded, cutState]);
  /** An edit the timeline planned (lib/timeline-edit), as it planned it: one write, one undo step. */
  /* a template's clip made longer or shorter on the timeline: its film retimed first (set where its films are read) */
  const retimeRef = React.useRef<(ops: Op[]) => Promise<Op[]>>(async (ops) => ops);
  const editOps = React.useCallback((ops: Op[], label: string) => retimeRef.current(ops).then((next) => edit(next, label)), [edit]);

  /* ── a clip's attributes copied onto others (lib/clip-attrs, ⌘⇧C / ⌘⇧V) ── */
  const [copiedAttrs, setCopiedAttrs] = React.useState<CopiedAttrs | null>(null);
  const copiedColorRef = React.useRef<{ clip: ColorClip; name: string; text: Promise<ColorText> } | null>(null);
  const [selectiveAttrs, setSelectiveAttrs] = React.useState(false);
  // The modal can release the selection. Resolve its original targets against the current film on paste.
  const [attrTargets, setAttrTargets] = React.useState<ReadonlySet<string> | null>(null);
  const filmClipOf = React.useCallback((id: string) => filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id) ?? null, []);
  const copyAttrs = React.useCallback((blocks: readonly TimelineBlock[]) => {
    const block = blocks.find((b) => b.clipId && filmClipOf(b.clipId));
    const clip = block ? filmClipOf(block.clipId!) : null;
    if (!block || !clip) { toast.show(t('plugin.cut.clipAttrs.selectFirst')); return; }
    const attrs = attrsOf(clip, { block, includePlainColor: true, ...(filmRef.current?.keyframes ? { keyframes: filmRef.current.keyframes } : {}) });
    setCopiedAttrs(attrs);
    /* its color is files of the project: read now, as the rest of the copy is */
    const source = { id: clip.id, style: clip.style };
    copiedColorRef.current = attrs.color && attrs.shot ? {
      clip: source, name: block.title || clip.id, text: readColorTexts(projectId, lookPaths(source)),
    } : null;
    toast.show(t('plugin.cut.clipAttrs.copied'));
  }, [filmClipOf, projectId, toast, t]);
  const askPasteAttrs = React.useCallback((blocks: readonly TimelineBlock[]) => {
    if (!copiedAttrs) { toast.show(t('plugin.cut.clipAttrs.nothing')); return; }
    if (!blocks.some((b) => b.clipId && b.loc)) { toast.show(t('plugin.cut.clipAttrs.selectFirst')); return; }
    setSelectiveAttrs(false);
    setAttrTargets(new Set(blocks.flatMap((b) => b.clipId && b.loc && !b.cue ? [b.clipId] : [])));
  }, [copiedAttrs, toast, t]);

  /* ── fades and transitions: each clip's fades (its `overrides`' own entry), and the transitions they make ── */
  const clipFades = React.useMemo(() => new Map<string, FadeMs>((film.film?.tracks ?? []).flatMap((tr) => tr.clips.flatMap((c) => {
    const fade = fadeMsOf(c);
    return fade[0] > 0 || fade[1] > 0 ? [[c.id, fade] as const] : [];
  }))), [film.film]);
  /** Each clip's volume over its time (its `overrides`' own entry): its points on its volume line. */
  const clipVolumeKeys = React.useMemo(() => new Map<string, VolumeKeys>((film.film?.tracks ?? []).flatMap((tr) => tr.clips.flatMap((c) => {
    const keys = volumeKeysOf(c);
    return keys ? [[c.id, keys] as const] : [];
  }))), [film.film]);
  /** What a transition's plan needs of each clip: picture or sound, its fades, whether it is the white page. */
  const clipFacts = React.useMemo(() => clipFactsOf(film.film, mediaFacts), [film.film, mediaFacts]);
  /* a move is called by its library transition's name */
  const moveLanguage = useLanguage();
  const filmTransitions = React.useMemo(() => findTransitions(editModelOf(timelineTracks, clipLinks), clipFacts).map((tr) => {
    const item = moveItem(tr.move);
    return item ? { ...tr, label: nameOf(item.name, moveLanguage) } : tr;
  }), [timelineTracks, clipLinks, clipFacts, moveLanguage]);
  /* the heads of transitions on one track folded away on the timeline: each shown by its mark on the main track */
  const foldedHeads = React.useMemo(() => headsOf(editModelOf(timelineTracks, clipLinks), filmTransitions), [timelineTracks, clipLinks, filmTransitions]);
  const [pickedTransition, setPickedTransition] = React.useState<string | null>(null);
  const pickTransition = React.useCallback((key: string | null) => {
    setPickedTransition(key);
    if (key) { setSelectedKeys([]); setInspectorContent('selection'); setInspectorOpen(true); }
  }, []);
  const pickedTr = filmTransitions.find((x) => x.key === pickedTransition) ?? null;
  /** Whether its track has other cuts to put it on. */
  const cutsBeside = React.useCallback((tr: FilmTransition) => {
    const model = editModelOf(timelineTracks, clipLinks);
    const track = model.find((x) => x.clips.some((c) => c.id === tr.a))?.index;
    return pictureCuts(model, clipFacts).filter((c) => c.track === track).length > 1;
  }, [timelineTracks, clipLinks, clipFacts]);
  /**
   * A transition put on a cut, made longer or shorter, or taken away (lib/transitions): planned on the timeline as it
   * is (on the main track with the magnet what follows an overlap closes up, linked clips along), one write and one
   * undo step. The menus put on fades only; other transitions are an agent's to write.
   */
  /* the magnet acts on the main track: there an overlap closes up what follows, no gap opens after it */
  const cutOpts = React.useCallback((model: EditModel, clip: string | null | undefined) => (
    { ripple: magnetOn(model, model.find((tr) => tr.clips.some((c) => c.id === clip))?.index, readTimelinePrefs().magnet), linked: true, linkage: readTimelinePrefs().linkage, whiteSrc: WHITE_SRC }
  ), []);
  const cutRefused = React.useCallback((why: TransitionRefusal) => t(why === 'locked' ? 'plugin.cut.transitions.locked' : why === 'short' ? 'plugin.cut.transitions.short' : 'plugin.cut.transitions.none'), [t]);
  const askTransition = React.useCallback(async (ask: TransitionAsk): Promise<string | null> => {
    const model = editModel();
    /* the default length, a move's as long as the library has it, on the frame grid */
    const frame = frameMs(1);
    const ms = ask.kind !== 'add' ? 0 : ask.durationMs ?? (ask.move ? ask.move.in.secs * 1000 : TRANSITION_MS);
    const made = transitionOps({ model, facts: clipFacts, styleOf: (id) => filmClipOf(id)?.style ?? '' }, ask, Math.round(ms / frame) * frame,
      cutOpts(model, ask.kind === 'add' ? ask.cut.a : filmTransitions.find((x) => x.key === ask.key)?.a));
    if ('error' in made) return cutRefused(made.error);
    const label = ask.kind === 'add' ? 'plugin.cut.history.stepTransition' : ask.kind === 'remove' ? 'plugin.cut.history.stepTransitionRemove' : 'plugin.cut.history.stepTransitionResize';
    return made.ops.length ? edit(made.ops, label) : null;
  }, [editModel, clipFacts, filmTransitions, filmClipOf, edit, cutOpts, cutRefused]);
  /** The transition picked put on every cut of its track, as it is and as long: one undo step. */
  const transitionToAll = React.useCallback(async (tr: FilmTransition): Promise<string | null> => {
    const current = filmRef.current;
    if (!current || tr.kind === 'crossfade') return null;
    const half = (id: string, edge: 'in' | 'out') => {
      const on = cutMovesOn(filmClipOf(id)?.style)[edge];
      const body = on && (current as { keyframes?: Record<string, string> }).keyframes?.[on.name];
      return on && body ? { name: on.name, secs: on.secs, ease: on.ease, body } : undefined;
    };
    const into = half(tr.b, 'in'), out = half(tr.a, 'out');
    if (tr.kind === 'move' && !into) return null;
    const ask = { kind: 'add' as const, type: tr.kind, cut: { a: tr.a, b: tr.b }, ...(into && tr.kind === 'move' ? { move: { in: into, ...(out ? { out } : {}) } } : {}) };
    /* the film as each cut leaves it: a clip changed on the way is where film.html alone puts it, the others where the
       picture has them; a page's own length is the picture's to tell */
    const own = new Map(mediaFacts);
    for (const s of spans) if (s.native && !own.get(s.src)?.duration) own.set(s.src, { ...own.get(s.src), duration: s.native });
    const was = new Map(current.tracks.flatMap((track) => track.clips.map((c) => [c.id, JSON.stringify(c)] as const)));
    const read = (value: Film): TransitionState => {
      const clips = value.tracks.flatMap((track) => track.clips);
      const same = new Set(clips.filter((c) => was.get(c.id) === JSON.stringify(c)).map((c) => c.id));
      const links = new Map(clips.flatMap((c) => (c.attrs?.['data-link'] ? [[c.id, c.attrs['data-link']] as const] : [])));
      const styles = new Map(clips.map((c) => [c.id, c.style ?? '']));
      return {
        model: editModelOf(layoutTracks(filmShape(value as unknown as FilmDoc, spans.filter((s) => same.has(s.id)), own, true)), links),
        facts: clipFactsOf(value, own),
        styleOf: (id) => styles.get(id) ?? '',
      };
    };
    const made = transitionEverywhere(current, read, tr, ask, tr.endMs - tr.startMs, (state, clip) => cutOpts(state.model, clip));
    const failed = made.ops.length ? await edit(made.ops, 'plugin.cut.history.stepTransitionAll') : null;
    if (failed) return failed;
    return made.refused ? t('plugin.cut.transitions.someLeft').replace('{n}', String(made.refused)) : null;
  }, [cutOpts, edit, filmClipOf, mediaFacts, spans, t]);
  /**
   * The inspector's edits (its refusals it says beside its field). A new speed goes to the clips linked to the clip
   * too. On the main track with the magnet (the timeline's switch) a speed or a length that makes the clip longer or
   * shorter pushes or pulls what follows, as a ripple trim does; elsewhere a speed too slow to fit before the next clip
   * is refused, and the inspector says why. With linkage what rides on the main track stays on its footage.
   */
  /** A line of words' motion shown on the picture once written, as its look says it now. */
  const playTextMotion = React.useCallback((clipId: string, slot: 'in' | 'loop' | 'out') => showMotion(slot, () => {
    const b = blocksRef.current.find((x) => x.clipId === clipId);
    const at = b?.loc ? parseFilmDocLoc(b.loc) : null;
    if (!b || !at) return null;
    const vars = textVars(filmRef.current?.tracks[at.track]?.clips[at.clip]?.overrides as unknown[] | undefined);
    return { startMs: b.startMs, endMs: b.endMs, ms: (Number.parseFloat(vars[`--${slot}-time`] ?? '') || 0.5) * 1000 };
  }), [showMotion]);
  /** A clip's animation shown on the picture once put on, as a line of words' is. */
  const playClipMotion = React.useCallback((clipId: string, slot: PresetSlot, secs: number) => showMotion(slot, () => {
    const b = blocksRef.current.find((x) => x.clipId === clipId);
    return b ? { startMs: b.startMs, endMs: b.endMs, ms: secs * 1000 } : null;
  }), [showMotion]);
  /** A clip played from its start once its new speed is on the timeline. */
  const playClip = React.useCallback((clipId: string) => {
    window.clearTimeout(playSoon.current);
    playSoon.current = window.setTimeout(() => {
      const b = blocksRef.current.find((x) => x.clipId === clipId);
      if (b) playRange({ startMs: b.startMs, endMs: b.endMs });
    }, 150);
  }, [playRange]);
  const editClips = React.useCallback(async (edits: ClipEdit[]): Promise<string | null> => {
    const [one] = edits;
    /* a speed over the clip's time: its points and their average, together (points of null: one speed) */
    const bent = edits.length === 2 && one!.prop === 'speedCurve' && edits[1]!.prop === 'speed' ? edits[1]! : null;
    const block = one && (edits.length === 1 || bent) ? blocksRef.current.find((b) => b.loc === one.loc) : undefined;
    /* the same words in the pieces of one shot: each piece's box fitted, in one edit */
    if (edits.length > 1 && edits.every((e) => e.prop === 'overrides' && isTextClip(blocksRef.current.find((b) => b.loc === e.loc)?.src ?? '')) && !lockedEdits(edits, filmRef.current).length) {
      const fitted: ClipEdit[] = [];
      for (const e of edits) fitted.push(...((await stageControl.current?.fitText(e.loc, (e.value ?? []) as unknown as unknown[])) as unknown as ClipEdit[] | null ?? [e]));
      const failed = await editBlocks(fitted, true);
      if (failed) for (const e of edits) void stageControl.current?.fitText(e.loc, null);
      return failed;
    }
    if (block?.loc && lockedEdits(edits, filmRef.current).length) return t('plugin.cut.timeline.trackLocked');
    /* a line of words given new words or a new look: its box stays its words (FilmStageControl fitText), in one edit */
    if (block?.loc && one!.prop === 'overrides' && isTextClip(block.src ?? '')) {
      const fitted = await stageControl.current?.fitText(block.loc, (one!.value ?? []) as unknown as unknown[]);
      if (fitted) {
        const failed = await editBlocks(fitted as unknown as ClipEdit[], true);
        if (failed) void stageControl.current?.fitText(block.loc, null);
        return failed;
      }
    }
    const model = editModel();
    const prefs = readTimelinePrefs();
    const switches = switchesOf(prefs);
    /* the magnet acts on the main track alone */
    const magnet = magnetOn(model, model.find((tr) => tr.clips.some((c) => c.id === block?.clipId))?.index, prefs.magnet);
    const tailProp = block?.reverse ? 'start' : 'end';
    if (!block?.clipId || (one!.prop !== 'speed' && !bent && one!.prop !== 'at' && !(one!.prop === tailProp && (magnet || block.curve)))) return editBlocks(edits, true);
    const ids = [block.clipId, ...linkedIds(model, [block.clipId]).filter((id) => id !== block.clipId)];
    if (one!.prop === 'at') {
      /* a start typed in: the clip (and those linked to it) moves as a drag would: on the main track with the magnet
         it goes in at the insert point there; elsewhere it lands there, or on a new track beside its own when that
         time is taken. Nothing there is cut */
      const startMs = Number(one!.value) * 1000 + (block.anchor?.parentStartMs ?? 0);
      if (!Number.isFinite(startMs)) return Promise.resolve(t('plugin.cut.timeline.editFail'));
      const plan = planMove(model, { ids, deltaMs: startMs - block.startMs, pointerMs: startMs, mode: 'place', ...switches });
      if (!plan) return Promise.resolve(t('plugin.cut.timeline.trackLocked'));
      return plan.ops.length ? edit(plan.ops, clipStep('plugin.cut.history.stepMoved', [block.clipId]), true) : Promise.resolve(null);
    }
    if (one!.prop === 'speed' || bent) {
      const { value } = bent ?? one!;
      const speed = typeof value === 'number' ? value : 1;
      /* one speed asked for is one for all of the clip: a curve it had goes */
      const curve = bent ? one!.value as SpeedCurve | null : block.curve ? null : undefined;
      const plan = planSpeed(model, ids, speed, { ripple: magnet, ...switches, ...(curve !== undefined ? { curve } : {}) });
      if (plan.slowest != null) return Promise.resolve(t('plugin.cut.inspector.speedTooSlow').replace('{n}', String(plan.slowest)));
      return plan.ops.length ? edit(plan.ops, `history.stepSpeed|${block.clipId}`, true) : Promise.resolve(null);
    }
    /* a new length, with the magnet: a ripple trim of the tail by the difference (source seconds over the speed) */
    const k = block.anchor?.trimFrom != null && block.speed ? block.speed : 1;
    const deltaMs = block.curve ? localMsOf(block, Number(one!.value) * 1000) - (block.endMs - block.startMs)
      : ((Number(one!.value) - Number(one!.from ?? one!.value)) * (block.reverse ? -1000 : 1000)) / k;
    const plan = magnet ? planRippleTrim(model, ids, 'end', deltaMs, switches) : planEdges(model, ids.map((id) => ({ id, kind: 'end' as const })), deltaMs, switches);
    return plan.ops.length ? edit(plan.ops, `history.stepRippleTrimmed|${block.clipId}`, true) : Promise.resolve(null);
  }, [editBlocks, editModel, edit, t]);
  /**
   * Several clips' speed, for the inspector (lib/clip-retime planSpeeds): one speed for every video, sound and page
   * among them and the clips linked to them, in one write. With the magnet, when one of them is on the main track, what
   * follows on their tracks moves (as one clip's speed does there); else each run of them keeps its start and the
   * speed goes no slower than fits.
   */
  const manySpeedOf = React.useCallback((blocks: readonly TimelineBlock[]): ManySpeed | null => {
    const picked = blocks.filter((b) => b.clipId && canChangeSpeed(b));
    if (!picked.length) return null;
    const model = editModel();
    const speedable = new Set(blocksRef.current.filter((b) => b.clipId && canChangeSpeed(b)).map((b) => b.clipId!));
    const ids = linkedIds(model, picked.map((b) => b.clipId!)).filter((id) => speedable.has(id));
    const idSet = new Set(ids);
    const prefs = readTimelinePrefs();
    const switches = switchesOf(prefs);
    const main = mainTrackOf(model);
    const ripple = prefs.magnet && model.some((tr) => tr.index === main && !tr.locked && tr.clips.some((c) => idSet.has(c.id)));
    const first = picked[0]!.speed ?? 1;
    /* how long they last together, first start to last end: now, and at a speed */
    const inHand = model.flatMap((tr) => (tr.locked ? [] : tr.clips.filter((c) => idSet.has(c.id) && takesSpeed(c))));
    const spanMs = inHand.length ? Math.max(...inHand.map((c) => c.endMs)) - Math.min(...inHand.map((c) => c.startMs)) : 0;
    const spanAt = (speed: number) => planSpeeds(model, ids, speed, { ripple, ...switches }).span?.afterMs ?? spanMs;
    const planned = (speed: number, clips: readonly string[], along?: { points: readonly SpeedPoint[]; whole?: boolean }) => planSpeeds(editModel(), clips, speed, { ripple, ...switches, ...along });
    const write = (speed: number, clips: readonly string[], along?: { points: readonly SpeedPoint[]; whole?: boolean }) => {
      const plan = planned(speed, clips, along);
      if (plan.slowest != null) return Promise.resolve(t('plugin.cut.inspector.speedTooSlow').replace('{n}', String(plan.slowest)));
      if (!plan.ops.length) return Promise.resolve(null);
      const named = picked.map((b) => b.clipId!);
      return edit(plan.ops, named.length <= 2 ? clipStep('plugin.cut.history.stepSpeed', named) : 'plugin.cut.history.stepSpeedMany', true);
    };
    /* a page has one speed and no curve: the footage among them, and what is linked to it */
    const footage = picked.filter((b) => b.kind !== 'mg');
    const bent = footage.filter((b) => b.curve);
    const shapes = bent.length === footage.length ? footage.map(shownPoints) : [];
    const alike = shapes.length > 0 && shapes.every((p) => sameShape(p, shapes[0]!));
    const footageIds = linkedIds(model, footage.map((b) => b.clipId!)).filter((id) => speedable.has(id));
    return {
      id: ids.slice().sort().join('|'),
      count: picked.length,
      skipped: blocks.length - picked.length,
      speed: picked.every((b) => (b.speed ?? 1) === first) ? first : MIXED,
      floor: ripple ? 0 : slowestSpeeds(model, ids),
      ripple,
      spanMs,
      spanAt,
      onCommit: (speed) => write(speed, ids),
      plan: (speed, points) => planned(speed, ids, points && { points }),
      ...(footage.length ? { curve: {
        points: bent.length ? (alike ? shapes[0]! : null) : shownPoints({ startMs: 0, endMs: 1000, speed: first }),
        on: bent.length > 0,
        onCommit: (points, whole) => (points ? write(averageOf(points), footageIds, { points, ...(whole ? { whole } : {}) }) : write(1, footageIds)),
      } } : {}),
    };
  }, [editModel, edit, t]);
  const removeBlock = React.useCallback((block: TimelineBlock): Promise<string | null> => {
    if (!block.clipId) return Promise.resolve(t('plugin.cut.timeline.removeFail'));
    return edit([{ op: 'remove', clip: block.clipId }], clipStep('plugin.cut.history.stepRemoved', [block.clipId]));
  }, [edit, t]);
  const removeBlocks = React.useCallback((blocks: readonly TimelineBlock[]): Promise<string | null> => {
    const ops: Op[] = blocks.flatMap((b) => (b.clipId ? [{ op: 'remove' as const, clip: b.clipId }] : []));
    const gone = blocks.flatMap((b) => (b.clipId ? [b.clipId] : []));
    return ops.length ? edit(ops, gone.length <= 2 ? clipStep('plugin.cut.history.stepRemoved', gone) : 'plugin.cut.history.stepRemove') : Promise.resolve(null);
  }, [edit]);
  /**
   * Clips split at one moment, in one edit (the timeline sends a clip with the clips linked to it). The right halves
   * of linked clips are linked to each other with a link of their own, as the left halves stay linked.
   */
  const splitBlocks = React.useCallback((blocks: readonly TimelineBlock[], atMs: number): Promise<string | null> => {
    const current = filmRef.current;
    const clips = current?.tracks.flatMap((tr) => tr.clips) ?? [];
    const model = editModel();
    /* a caption's cue is cut as a still is (its halves' lengths); its words are parted by its file (lib/caption-blocks) */
    const sec = (ms: number) => Math.round(ms) / 1000;
    const cueOps: Op[] = blocks.filter((b) => b.cue && atMs > b.startMs && atMs < b.endMs).map((b) => ({
      op: 'split', clip: b.clipId!, left: { end: sec(atMs - b.startMs) }, right: { at: sec(atMs), end: sec(b.endMs - atMs) },
    }));
    const fps = exactRate(projectFps);
    const frameSeconds = Math.round(atMs * fps / 1000) / fps;
    /* A typed millisecond or a free playhead keeps its actual time. Only a frame-grid playhead opts in. */
    const onFrame = Math.abs(atMs - frameSeconds * 1000) <= 1e-7;
    const halves = blocks.flatMap((block) => {
      if (!block.clipId || block.cue || !block.anchor?.move) return [];
      /* the halves' trims are the source's seconds, and the rest starts exactly where the first half ends */
      const clip = clips.find((c) => c.id === block.clipId);
      const frameCut = clip && onFrame
        ? splitOnFrame(clip, frameSeconds - block.anchor.parentStartMs / 1000, block.sourceDurMs)
        : null;
      const split = frameCut ?? splitHalves(block, atMs, Array.isArray(clip?.time) && clip.time.length === 2 ? clip.time[1] : undefined);
      return split ? [{ block, split, frameCut: Boolean(frameCut), link: clip?.attrs?.['data-link'] }] : [];
    });
    if (!halves.length && !cueOps.length) return Promise.resolve(t('plugin.cut.timeline.splitFail'));
    const rightLinks = new Map<string, string>();
    const taken = new Set<string>();
    for (const { link } of halves) {
      if (!link || rightLinks.has(link) || halves.filter((h) => h.link === link).length < 2) continue;
      const made = freshLink(model, `${link}-b`, taken);
      taken.add(made);
      rightLinks.set(link, made);
    }
    /* a selected clip's selection goes to its right half: named here so it can be selected once written */
    const selected = new Set(selectedKeysRef.current);
    const used = new Set(clips.map((c) => c.id));
    const rightIds = new Map<string, string>();
    for (const { block } of halves) {
      if (!selected.has(block.clipId!)) continue;
      let id = `${block.clipId}-b`;
      for (let n = 2; used.has(id); n++) id = `${block.clipId}-b-${n}`;
      used.add(id);
      rightIds.set(block.clipId!, id);
    }
    const ops: Op[] = halves.map(({ block, split, frameCut, link }) => ({
      op: 'split',
      ...(frameCut ? { frameCut: fps } : {}),
      clip: block.clipId!,
      left: split.left,
      /* a half left alone with a link (its linked clip not under the cut) keeps none: it would pull the other along */
      right: { ...split.right, link: link ? rightLinks.get(link) ?? null : null },
      ...(rightIds.has(block.clipId!) ? { rightId: rightIds.get(block.clipId!)! } : {}),
    }));
    return edit([...ops, ...cueOps], halves.length ? clipStep('plugin.cut.history.stepSplit', halves.slice(0, 2).map((h) => h.block.clipId!)) : 'plugin.cut.captionTrack.stepSplit').then((err) => {
      if (!err && rightIds.size) setSelectedKeys((keys) => keys.map((k) => rightIds.get(k) ?? k));
      return err;
    });
  }, [edit, editModel, projectFps, t]);
  /**
   * Videos' sounds taken apart from their pictures, as an editor unlinks them (lib/timeline-edit planDetachAudio): each
   * the same file's sound alone, at the same seconds and speed, on a sound track that has room for it (a new one under
   * the sound tracks only when none has), linked to its video (`data-link`) so they still move, trim, split and delete
   * together; the videos silent from then on. One edit, one step to undo.
   */
  const detachAudio = React.useCallback((blocks: readonly TimelineBlock[]): Promise<string | null> => {
    const clips = new Map((filmRef.current?.tracks ?? []).flatMap((tr) => tr.clips.map((c) => [c.id, c] as const)));
    const videos = blocks.flatMap((b) => {
      const clip = b.clipId ? clips.get(b.clipId) : undefined;
      return clip ? [clip] : [];
    });
    /* a recording's other sounds it has no clip of yet come off with its own (lib/clip-streams) */
    const more = (video: Clip) => missingStreams(filmRef.current?.tracks ?? [], video, factsRef.current.get(video.src)?.sounds);
    const ops = videos.length ? planDetachAudio(editModel(), videos, more) : [];
    if (!ops.length) return Promise.resolve(t('plugin.cut.timeline.detachFail'));
    return edit(ops, clipStep('plugin.cut.history.stepDetachAudio', videos.slice(0, 2).map((c) => c.id)));
  }, [edit, editModel, t]);
  /**
   * A recording's other sounds (the microphone and the computer's sound kept apart) put in under its videos, each a
   * sound clip of its own linked to its video (lib/clip-streams, timeline-edit planAddStreams): one edit.
   */
  const addStreams = React.useCallback((blocks: readonly TimelineBlock[]): Promise<string | null> => {
    const clips = new Map((filmRef.current?.tracks ?? []).flatMap((tr) => tr.clips.map((c) => [c.id, c] as const)));
    const videos = blocks.flatMap((b) => {
      const clip = b.clipId ? clips.get(b.clipId) : undefined;
      return clip ? [clip] : [];
    });
    const ops = planAddStreams(editModel(), videos, (video) => missingStreams(filmRef.current?.tracks ?? [], video, factsRef.current.get(video.src)?.sounds));
    if (!ops.length) return Promise.resolve(t('plugin.cut.timeline.editFail'));
    return edit(ops, clipStep('plugin.cut.history.stepAddStreams', videos.slice(0, 2).map((c) => c.id)));
  }, [edit, editModel, t]);
  /**
   * Files just put on the timeline: a video is one clip that plays its file's first sound, whatever else the file holds.
   * Said when it holds more (a recording with the microphone and the computer's sound apart), with where they are
   * added (`addStreams`).
   */
  const sayOtherSounds = React.useCallback((files: readonly (ResourceDragItem & { sounds?: number })[]) => {
    const more = files.some((f) => f.kind === 'video' && otherStreams(f.sounds ?? factsRef.current.get(f.path)?.sounds).length);
    if (more) toast.show(t('plugin.cut.timeline.streamsMore'));
  }, [t, toast]);
  /**
   * Clips made one compound clip (plugins/film/server/compound.mjs): their own film written under parts/, then one edit puts
   * it where they were (undone and redone as any); and one taken apart, its clips back where it plays them.
   */
  const makeCompound = React.useCallback(async (blocks: readonly TimelineBlock[]): Promise<string | null> => {
    const current = filmRef.current;
    const ids = blocks.flatMap((b) => (b.clipId ? [b.clipId] : []));
    if (!current || !ids.length) return null;
    const ends = Object.fromEntries(blocksRef.current.flatMap((b) => (b.clipId ? [[b.clipId, b.endMs / 1000]] : [])));
    const draft = compoundOf(current as unknown as FilmValue, ids, ends, `${PARTS}/compound`);
    if (!draft) return null;
    try {
      const record = filmReceipt(projectId);
      const { folder } = await filmApi.writePartFilm(projectId, 'compound', draft.film as unknown as Film);
      const made = compoundOf(filmRef.current as unknown as FilmValue, ids, ends, folder);
      if (!made) return null;
      const err = await edit(made.ops as Op[], clipStep('plugin.cut.history.stepCompound', ids));
      if (!err && ids.length >= 2) record?.((session) => session.compound(folder));
      if (!err) setSelectedKeys([folder.split('/').pop()!]);
      return err;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [edit, projectId]);
  const breakCompound = React.useCallback(async (block: TimelineBlock): Promise<string | null> => {
    const folder = compoundFolder(block.src);
    if (!folder || !block.clipId) return null;
    try {
      const { film: inner } = await filmApi.readPartFilm(projectId, folder);
      const current = filmRef.current;
      const outer = current?.tracks.flatMap(tr => tr.clips).find(c => c.id === block.clipId);
      if (!current || !outer || compoundFolder(outer.src) !== folder) return null;
      // Most clips carry both endpoints. Only look up lengths for open-ended reverse trims,
      // once per source even when the same footage appears on several tracks.
      const sources = new Set<string>();
      for (const track of inner.tracks) for (const clip of track.clips) {
        const path = reverseTrimSource(outer, clip, folder);
        if (path != null) sources.add(path);
      }
      const durations = new Map<string, number>();
      if (sources.size) {
        await Promise.all([...sources].map(async path => {
          const ms = factsRef.current.get(path)?.durationMs;
          const seconds = ms ? ms / 1000 : await mediaFetch(`${projectApi}/media?what=probe&path=${encodeURIComponent(path)}`, undefined, 'visible')
            .then(async r => r.ok ? (await r.json()).duration : null).catch(() => null);
          if (!Number.isFinite(seconds) || seconds <= 0) throw new Error(t('plugin.cut.project.previewDurationUnknown').replace('{file}', path));
          durations.set(path, seconds);
        }));
        if (filmRef.current !== current) return t('plugin.cut.timeline.editFail');
      }
      const ops = dissolvedOf(current as unknown as FilmValue, block.clipId, inner as unknown as FilmValue, folder, durations);
      return ops ? await edit(ops as Op[], clipStep('plugin.cut.history.stepUncompound', [block.clipId])) : null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }, [edit, projectApi, projectId, t]);
  /* a compound clip double-clicked: its film opened as a project of its own, which leads back here; another timeline
     held as a clip: that timeline shown, as its tab shows it */
  const enterCompound = React.useCallback((block: TimelineBlock) => {
    const timeline = nestedTimelineOf(block.src);
    if (timeline) { if (timeline.id !== projectId) showProjectHere(timeline.id); return; }
    const folder = compoundFolder(block.src);
    if (!folder) return;
    void filmApi.openPartFilm(projectId, folder).then(({ project }) => onProject(project.id), (e) => toast.showError(e instanceof Error ? e.message : String(e)));
  }, [projectId, onProject, toast, nestedTimelineOf]);
  /* the clips copied: one clipboard for the page, so a copy on one of the project's timelines pastes on another
     (lib/clip-clipboard); what a paste here takes of it, and whether its clips come from another of the films */
  const copiedBoard = useCopiedClips();
  const timelineFolder = !loaded?.outer ? '' : loaded.outer.kind === 'timeline' ? `${TIMELINES}/${loaded.outer.folder}` : null;
  const pasteHere = copiedFor(copiedBoard, projectId, timelineFolder);
  const clipboard: readonly TimelineClipboardItem[] = pasteHere?.board.items ?? NO_ITEMS;
  /* layers copied (lib/layer-clipboard): kept in the browser, so another window or project pastes them too; the
     timeline's clipboard and this one are emptied by a copy to the other, so a paste pastes what was copied last */
  const [layerBoard, setLayerBoard] = React.useState<LayerClipboard | null>(readLayerClipboard);
  const layerBoardRef = React.useRef(layerBoard);
  layerBoardRef.current = layerBoard;
  React.useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (isLayerClipboardKey(e.key)) setLayerBoard(readLayerClipboard()); };
    /* another of this page's timelines copied or emptied it (the storage event is only another page's) */
    const onHere = () => setLayerBoard(readLayerClipboard());
    window.addEventListener('storage', onStorage);
    window.addEventListener(LAYER_CLIPBOARD_EVENT, onHere);
    return () => { window.removeEventListener('storage', onStorage); window.removeEventListener(LAYER_CLIPBOARD_EVENT, onHere); };
  }, []);
  const keepLayerBoard = React.useCallback((board: LayerClipboard | null) => {
    writeLayerClipboard(board);
    setLayerBoard(board);
  }, []);
  /* the clips copied as film.html had them then (a clip cut, ⌘X, is gone from the film, and is pasted from these), and
     the captions copied, as their files had them (a cue cut is pasted from these): the page's clipboard's */
  const copyBlocks = React.useCallback((blocks: readonly TimelineBlock[]) => {
    const clips = new Map((filmRef.current?.tracks ?? []).flatMap((tr) => tr.clips.map((c) => [c.id, c] as const)));
    const copied = new Map(blocks.flatMap((b) => {
      const clip = b.clipId ? clips.get(b.clipId) : undefined;
      return clip ? [[clip.id, structuredClone(clip)] as const] : [];
    }));
    copiedClips.set({
      project: projectId,
      folder: timelineFolder,
      items: clipboardItemsOf(blocks, timelineTracks),
      sourceTracks: clipboardTracksOf(timelineTracks),
      clips: copied,
      colors: timelineFolder === null ? undefined : copyColors(copied.values(), path =>
        filmApi.readPage(loaded?.outer?.id ?? projectId, srcOutOf(path, timelineFolder))),
      cues: new Map(blocks.flatMap((b) => {
        const vtt = b.cue ? captionTrackNow(projectId, b.cue.src) : null;
        const cue = vtt?.cues.find((c) => c.id === b.cue!.id);
        return vtt && cue ? [[b.clipId!, { cue: structuredClone(cue), rule: cueRule(vtt, `::cue(#${cue.id})`) }] as const] : [];
      })),
      keyframes: { ...(filmRef.current?.keyframes ?? {}) },
    });
    keepLayerBoard(null);
  }, [timelineTracks, keepLayerBoard, projectId, timelineFolder, loaded?.outer?.id]);
  /**
   * Layers copied (⌘C, the menus): per page clip, each as writing it into a page needs it (plugins/film/server/stage.js
   * `layerSource`). Null, or why not.
   */
  const copyLayers = React.useCallback(async (elements: readonly StageElement[]): Promise<string | null> => {
    const doc = filmRef.current as unknown as FilmDoc | null;
    if (!doc) return t('plugin.cut.layers.copyFail');
    const byClip = new Map<string, { clip: FilmDoc['tracks'][number]['clips'][number]; targets: OverrideTarget[] }>();
    for (const element of elements) {
      const found = pageClipOf(doc, element);
      const target = layerTarget(element);
      if (!found || !target) continue;
      const entry = byClip.get(found.clip.id) ?? { clip: found.clip, targets: [] };
      entry.targets.push(target);
      byClip.set(found.clip.id, entry);
    }
    const clips: CopiedLayers[] = [];
    for (const { clip, targets } of byClip.values()) {
      const layers = await preview.current?.stage?.<(PasteLayer | null)[]>('layerSource', { clip: clip.id, of: targets });
      if (!layers?.length || layers.some((l) => !l)) return t('plugin.cut.layers.copyFail');
      clips.push({ from: clip.id, src: clip.src, layers: layers as PasteLayer[] });
    }
    if (!clips.length) return t('plugin.cut.layers.copyFail');
    keepLayerBoard({ project: projectId, atMs: Math.round(timeRef.current), clips });
    copiedClips.set(null);
    return null;
  }, [keepLayerBoard, projectId, t]);
  /* one paste at a time: the next one reads the page the last one wrote, as the picture draws it */
  const pasting = React.useRef<Promise<unknown>>(Promise.resolve());
  /**
   * The copied layers pasted (lib/layer-clipboard pasteGoals): each written into a page (lib/layer-paste), into its
   * own page as itself, into another page as it looks, the files it loads brought in first from another project.
   * Every page written and film.html's changes are one step: one undo takes them all back. The pasted layers are
   * selected together, to be moved as one. Null, or why not.
   */
  const pasteLayers = React.useCallback((intoLoc: string | null): Promise<string | null> => {
    const run = pasting.current.then(() => pasteNowRef.current(intoLoc));
    pasting.current = run.catch(() => {});
    return run;
  }, []);
  const pasteNowRef = React.useRef<(intoLoc: string | null) => Promise<string | null>>(async () => null);
  pasteNowRef.current = async (intoLoc: string | null): Promise<string | null> => {
    const board = layerBoardRef.current;
    const doc = filmRef.current as unknown as FilmDoc | null;
    if (!board || !doc) return t('plugin.cut.timeline.menuPasteEmpty');
    const pageClips = doc.tracks.flatMap((track) => track.clips.filter((c) => filmSrcIsPage(c.src)).map((c) => ({ id: c.id, src: c.src, locked: Boolean(track.locked), hidden: Boolean(track.hidden) })));
    const heldLoc = intoLoc ?? stageElementRef.current?.clipLoc ?? null;
    const heldAt = heldLoc ? parseFilmDocLoc(heldLoc) : null;
    const heldId = heldAt ? doc.tracks[heldAt.track]?.clips[heldAt.clip]?.id : undefined;
    const now = timeRef.current;
    const under = pageClips.filter((c) => {
      const b = blocksRef.current.find((x) => x.clipId === c.id);
      return !c.hidden && b && now >= b.startMs && now < b.endMs;
    });
    const goals = pasteGoals(board, projectId, pageClips.find((c) => c.id === heldId) ?? null, under, pageClips);
    if (!goals.length) return t(whyNowhere(board, projectId, pageClips) === 'locked' ? 'plugin.cut.timeline.trackLocked' : 'plugin.cut.layers.pasteNoPage');
    const { spot, n } = pasteOffset(board, goals);
    /* from another project: the files it loads brought in first (none: nothing to bring) */
    let moved = (path: string) => path;
    const loads = board.clips.some((c) => c.layers.some((l) => l.snapshot && [l.snapshot.html, ...l.snapshot.fonts].some((x) => x.includes(l.snapshot!.base))));
    if (board.project !== projectId && loads) {
      try {
        /* each page's files (copied from several clips: each one's), all under the same place here */
        let prefix = '';
        for (const src of new Set(board.clips.map((c) => c.src))) {
          const brought = (await filmApi.bringClip(projectId, board.project, { src })).src;
          prefix = brought.slice(0, brought.length - src.length);
        }
        moved = (path) => `${prefix}${path}`;
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    }
    const ops: Op[] = [];
    const steps: OutsideStep[] = [];
    const sources = new Map<string, string>();
    const made: string[] = [];
    /* each copy, by its clip, to be selected once drawn */
    const copies: { clip: string; at: string }[] = [];
    const undoAll = async () => { for (const st of [...steps].reverse()) await st.undo().catch(() => null); };
    for (const goal of goals) {
      const into = doc.tracks.flatMap((track) => track.clips).find((c) => c.id === goal.clip)!;
      let page: { text: string; rev: string };
      try { page = await filmApi.readPage(projectId, into.src); } catch (e) { await undoAll(); return e instanceof Error ? e.message : String(e); }
      let out: PastedPage | null = null;
      if (goal.kind === 'own') {
        const targets = pasteTargets(page.text, goal.layers);
        const after = targets ? await preview.current?.stage?.<{
          places: { after: number; siblings: string[] }[];
          moved: (string | null)[];
          looks: NonNullable<PasteItem['look']>[];
        }>('afterCopy', { clip: into.id, of: goal.layers.map((l) => ({ at: l.at })) }) : null;
        /* pasted at this spot before: over the last copy */
        const lastAts = board.pasted?.spot === spot ? board.pasted.ats ?? [] : [];
        out = targets && after ? pastedPage(page.text, goal.layers.map((layer, i) => {
          const lastId = lastAts[i] ? idsIn(lastAts[i]!)[0]?.id : undefined;
          const last = lastId ? targetById(page.text, lastId) : null;
          return { layer, target: targets[i]!, place: after.places[i], look: after.looks[i], ...(last ? { over: last } : {}) };
        }), PASTE_OFFSET * n) : null;
        /* the clip's changes that would find others once the copies are there point at what they found */
        if (out && after && into.overrides) {
          const overrides = structuredClone(into.overrides);
          after.moved.forEach((at, i) => { const o = overrides[i]; if (at && o?.at) { o.at = at; delete o.n; } });
          if (JSON.stringify(overrides) !== JSON.stringify(into.overrides)) ops.push({ op: 'set', clip: into.id, field: 'overrides', value: overrides });
        }
      }
      /* another page, or a layer its page's code makes as it plays (it is not in the file): as it looks */
      out ??= pastedElsewhere(page.text, into.src, goal.layers, PASTE_OFFSET * n, board.project === projectId ? undefined : moved);
      if (!out) { await undoAll(); return t('plugin.cut.layers.copyFail'); }
      const written = await writeIntoPage(into, page, out, ops);
      if (typeof written === 'string') { await undoAll(); return written; }
      steps.push(written.step);
      if (written.src !== into.src) sources.set(into.src, written.src);
      for (const at of out.ats) if (at) copies.push({ clip: into.id, at });
      made.push(...out.ats);
    }
    const outside: OutsideStep = {
      undo: async () => { for (const st of [...steps].reverse()) { const why = await st.undo(); if (why) return why; } return null; },
      redo: async () => { for (const st of steps) { const why = await st.redo(); if (why) return why; } return null; },
    };
    if (ops.length) {
      const failed = await edit(ops, 'plugin.cut.history.stepPaste', false, outside);
      if (failed) { await undoAll(); return failed; }
    } else film.record('plugin.cut.history.stepPaste', outside);
    /* a clip given a page of its own: the layers copied from it are of that page now */
    const clips = board.clips.map((c) => (sources.has(c.src) ? { ...c, src: sources.get(c.src)! } : c));
    keepLayerBoard({ ...board, clips, pasted: { spot, n, ats: made } });
    if (copies.length) await selectPasted(copies, 20_000);
    return null;
  };
  /**
   * The page of clip `into` written as a paste made it (`out`, from the page read as `page`). A page other clips show
   * too is not written: this clip gets a page of its own first (`<name> 2.html` beside it, its src in `ops`), the others
   * keep theirs as it is. Its undo puts the page back, or, the page changed since (the agent wrote it), takes out what
   * the paste wrote in. The step, and the page's place; or why it was not written.
   */
  const writeIntoPage = async (into: FilmDoc['tracks'][number]['clips'][number], page: { text: string; rev: string }, out: PastedPage, ops: Op[]): Promise<{ step: OutsideStep; src: string } | string> => {
    const doc = filmRef.current as unknown as FilmDoc | null;
    const shared = Boolean(doc?.tracks.some((track) => track.clips.some((x) => x.id !== into.id && x.src === into.src)));
    const text = out.text;
    try {
      if (shared) {
        const dot = into.src.lastIndexOf('.');
        const [stem, ext] = dot > into.src.lastIndexOf('/') ? [into.src.slice(0, dot), into.src.slice(dot)] : [into.src, '.html'];
        let path = '';
        let rev: string | null = null;
        for (let k = 2; rev == null; k++) {
          path = `${stem} ${k}${ext}`;
          rev = await filmApi.writePage(projectId, path, text, null).catch((e: unknown) => {
            if (e instanceof ApiError && e.status === 409 && k < 50) return null;
            throw e;
          });
        }
        const made = rev;
        ops.unshift({ op: 'set', clip: into.id, field: 'src', value: path });
        return {
          src: path,
          step: {
            /* written since (the agent): kept, the clip goes back to the page it showed */
            undo: () => filmApi.writePage(projectId, path, null, made, true).then(() => null, () => null),
            redo: () => filmApi.writePage(projectId, path, text, null).then(() => null),
          },
        };
      }
      const path = into.src;
      const made = await filmApi.writePage(projectId, path, text, page.rev);
      /* an undo of a page written since takes out what the paste wrote, and says where it was, for the redo */
      let undone: { rev: string | null; at: number[]; text: string } | null = null;
      return {
        src: path,
        step: {
          undo: async () => {
            try {
              await filmApi.writePage(projectId, path, page.text, made, true);
              undone = null;
              return null;
            } catch (e) {
              if (!(e instanceof ApiError && e.status === 409)) throw e;
              const now = await filmApi.readPage(projectId, path);
              const back = withoutPaste(now.text, out.inserted);
              if (back == null) return t('plugin.cut.layers.pasteChanged');
              undone = { rev: await filmApi.writePage(projectId, path, back.text, now.rev, true), at: back.at, text: back.text };
              return null;
            }
          },
          redo: async () => {
            if (!undone) await filmApi.writePage(projectId, path, text, page.rev);
            else await filmApi.writePage(projectId, path, withPaste(undone.text, out.inserted, undone.at), undone.rev);
            return null;
          },
        },
      };
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  };
  /* what was pasted is selected, all of it together, once the picture draws it (a new page loads first, slowly on a
     slow computer); the copies the picture has not drawn within `wait` ms are left out */
  const selectPasted = async (copies: readonly { clip: string; at: string }[], wait = 3000) => {
    let there: { loc: string; clipLoc: string }[] = [];
    for (const end = Date.now() + wait; ;) {
      const doc = filmRef.current as unknown as FilmDoc | null;
      const found = await Promise.all(copies.map(async ({ clip, at }) => {
        const clipLoc = doc?.tracks.flatMap((tr, ti) => tr.clips.map((c, ci) => (c.id === clip ? filmDocLoc(ti, ci) : null))).find(Boolean);
        return clipLoc && await preview.current?.stage?.<object>('layer', { clip, loc: at, any: true }) ? { loc: at, clipLoc } : null;
      }));
      there = found.filter((x): x is { loc: string; clipLoc: string } => x != null);
      if (there.length === copies.length || Date.now() >= end) break;
      await new Promise((done) => window.setTimeout(done, 150));
    }
    if (there.length) selectStageLayers(there);
  };
  /** Both keyboards use the original tracks for local clips. A menu explicitly targets a row. */
  const pasteAt = React.useCallback((target: PasteTarget, atMs: number): Promise<string | null> => {
    const local = !layerBoardRef.current && pasteHere?.board.project === projectId && pasteHere.board.clips.size > 0;
    const { lane, pointed, sourceTracks } = pasteLane(timelineTracks, target, local ? pasteHere.board.sourceTracks : undefined);
    if (lane && trackByLane(timelineTracks, lane)?.locked) return Promise.resolve(t('plugin.cut.timeline.trackLocked'));
    /* layers copied last: pasted as layers, over a clip of that row when one is selected there */
    if (layerBoardRef.current) {
      const row = lane ? timelineTracks.find((tr) => tr.lane === lane) : null;
      const picked = row?.blocks.find((b) => selectedClips.some((x) => x.id === b.id) && b.loc);
      return pasteLayers(picked?.loc ?? row?.blocks.find((b) => b.loc)?.loc ?? null);
    }
    if (!pasteHere || !clipboard.length) return Promise.resolve(t('plugin.cut.timeline.menuPasteEmpty'));
    const { board, moved } = pasteHere;
    /* copied in another of the project's films: every clip as it was copied (its id there is none of this film's
       clips, or another one's: a copy of a timeline keeps the ids it had) */
    const other = board.project !== projectId;
    const { items, missing } = other ? { items: [], missing: 0 } : clipboardNow(clipboard, timelineTracks);
    const cut = clipboard.filter((item) => !items.some((i) => i.clipId === item.clipId) && (board.clips.has(item.clipId) || board.cues.has(item.clipId)));
    if (missing > cut.length) toast.show(t('plugin.cut.timeline.pasteGone'));
    const all = [...items, ...cut].sort((a, b) => a.startMs - b.startMs);
    if (!all.length) return Promise.resolve(null);
    const prefs = readTimelinePrefs();
    const parked = 'hovered' in target && !prefs.magnet && tailPaste?.state !== 'saved' ? tailPaste : null;
    const ops = pasteEdit(all, timelineTracks, editModel(), parked?.atMs ?? atMs, lane, { mode: 'place', pointed, sourceTracks, elsewhere: other, ...switchesOf(prefs) });
    if (!ops) return Promise.resolve(t('plugin.cut.timeline.trackLocked'));
    const gone = new Set(cut.map((item) => item.clipId));
    const current = filmRef.current;
    const used = moved && board.colors ? new Set((current?.tracks ?? []).flatMap(tr => tr.clips.map(c => c.id))) : null;
    const files: ColorCopy[] = [];
    const pasted: Clip[] = [];
    const written = ops.map((op): Op => {
      if (op.op !== 'insert' || !op.from || !gone.has(op.from)) return op;
      /* a new id: the place it had may be another clip's by now, and a stale reading of the timeline would edit it */
      const { from, ...rest } = op;
      const kept = board.cues.get(from);
      if (kept) return { ...rest, clip: cueStandIn(from, (kept.cue.end - kept.cue.start) * 1000) as never };
      const copy = structuredClone(board.clips.get(from)!);
      pasted.push(copy);
      const local = moved && board.folder !== null && timelineFolder !== null
        ? clipMoved(copy, board.folder, timelineFolder, used ? movedColors(copy, used, files) : undefined) : copy;
      if (used) return { ...rest, clip: local };
      const { id: _id, ...clip } = local;
      return { ...rest, clip };
    });
    /* from another film: the keyframes its clips play, where this one has none of that name */
    const keys = other ? keyframesFor(pasted, board.keyframes, filmRef.current?.keyframes) : null;
    const before = filmRef.current;
    const writing = parked && { state: 'writing' as const, atMs: parked.atMs };
    if (writing) setTailPaste(writing);
    else if ('lane' in target) setTailPaste(null);
    const inserts = keys ? [...written, keys] : written;
    const label = 'plugin.cut.history.stepPaste';
    const save = () => {
      if (!files.length) return edit(inserts, label);
      // One undo step owns the copied grades and any captions that travel with them.
      const split = current && cueEditOf(current as never, inserts, src => captionTrackNow(projectId, src), board.cues);
      if (!split) return Promise.resolve(t('plugin.cut.captionTrack.onlyCues'));
      return filmHold(pasteWithColors(board.colors, files,
        writes => writeColorFiles(projectId, writes),
        () => writeCaptionTracksWith(projectId, split.files),
        step => filmRef.current === current ? edit(split.ops, label, true, step) : Promise.resolve(t('plugin.cut.timeline.editFail')),
      ));
    };
    const saved = save();
    if (!writing) return saved;
    const mediaStarts = new Set(ops.flatMap((op) =>
      op.op === 'insert' && op.at != null && !isCueClip(op.from) ? [Math.round(op.at * 1000)] : []));
    return saved.then((error) => {
      const next = error ? { state: 'parked' as const, atMs: writing.atMs }
        : savedTailPaste(writing.atMs, before, filmRef.current, mediaStarts);
      /* A seek, undo or another click (even at the same frame) supersedes this request. */
      setTailPaste((now) => now === writing ? next : now);
      return error;
    });
  }, [pasteHere, clipboard, timelineTracks, selectedClips, pasteLayers, editModel, edit, filmHold, t, toast, projectId, timelineFolder, tailPaste]);
  /** Room for clips dropped onto a track (an insert pushes on, an overwrite cuts out): after the inserts, in one edit. */
  const roomFor = React.useCallback((spans: { track: number | { insert: number } | undefined; atSec: number; durMs: number }[], mode?: EditMode): Op[] => {
    const onTracks = spans.flatMap((s) => (typeof s.track === 'number' ? [{ track: s.track, startMs: Math.round(s.atSec * 1000), endMs: Math.round(s.atSec * 1000) + s.durMs }] : []));
    if (!mode || !onTracks.length) return [];
    return planRoom(editModel(), onTracks, { mode, ...switchesOf(readTimelinePrefs()) }).ops;
  }, [editModel]);
  /* a group of Saved or the library, laid out for this picture (lib/library placedGroup); a template of the library has
     its music (one of the library's) taken in too, on a track of its own under it, fading out at its end */
  const templateClips = React.useCallback(async (saved: string | undefined, clips: SavedGroupClip[]): Promise<SavedGroupClip[]> => {
    const item = builtInItem(saved);
    /* a template of the library: each of its clips marked as this time's of it (lib/template-instance), so it is one
       template in the inspector (TemplateSection) */
    const laid = placedGroup(clips, stageRef.current ?? { w: 1920, h: 1080 });
    const mark = item?.cat === 'template' ? templateMark(item.id, templateMarks(filmRef.current?.tracks ?? [])) : null;
    const placed = mark ? markedClips(laid, mark) : laid;
    const tune = item ? await tuneOf(item, (path) => project(projectId).takeSaved(path)) : null;
    return [...placed, ...(tune ? mark ? markedClips([tune], mark) : [tune] : [])];
  }, [projectId]);
  const language = useLanguage();
  /** The clip put in since `before` (the clips there were), picked on the timeline once it is drawn there. */
  const pickNewClip = React.useCallback((before: ReadonlySet<string>) => {
    let left = 30;
    const find = () => {
      const block = blocksRef.current.find((b) => b.clipId && !before.has(b.clipId));
      if (block) { setStageElement(null); setSelectedKeys([block.clipId ?? block.id]); return; }
      if (--left > 0) requestAnimationFrame(find);
    };
    requestAnimationFrame(find);
  }, []);
  /* the person's own chosen for a template's places at once (TemplatePicker): its places' lengths, and what it does with them */
  const [templateAsk, setTemplateAsk] = React.useState<{ name: string; slots: number[]; use: (paths: string[]) => void } | null>(null);
  /*
   * A template of the library: one compound clip, from where it was asked (the playhead, or where it was dropped), its
   * film of its own (parts/templates-<id>) the template's clips laid out for this picture, its example pictures in its
   * places and its music under them: it plays as the template's example until the person's own go in its places
   * (TemplateSection, or a file dropped on it on the timeline), its words and looks changed there too.
   */
  /** A template of the library as a film of its own, laid out for this picture, its files taken into the project. */
  const buildTemplateFilm = React.useCallback(async (item: LibraryItem): Promise<{ film: FilmValue; name: string; length: number } | null> => {
    let taken: SavedTaken;
    try { taken = await project(projectId).takeSaved(`${BUILT_IN}/${item.id}`); } catch (e) { toast.show(e instanceof Error ? e.message : String(e)); return null; }
    if (!('clips' in taken)) return null;
    const name = item.id.replace(/\//g, '-');
    const tune = await tuneOf(item, (path) => project(projectId).takeSaved(path));
    return { name, ...groupFilm(taken.clips, stageRef.current ?? { w: 1920, h: 1080 }, name, { keyframes: taken.keyframes, tune }) };
  }, [projectId, toast]);
  const insertTemplate = React.useCallback(async (item: LibraryItem, at: number, track: Parameters<typeof groupInsertAt>[0]) => {
    const made = await buildTemplateFilm(item);
    if (!made) return;
    const { film: inner, name, length: len } = made;
    let folder: string;
    try { ({ folder } = await filmApi.writePartFilm(projectId, name, inner as unknown as Film)); } catch (e) { toast.showError(e instanceof Error ? e.message : String(e)); return; }
    keepTemplateFilm(folder, inner);
    const before = new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
    const failed = await edit([{ op: 'insert', clip: { src: `${folder}/film.html`, time: [0, len] } as never, at, track: track ?? { insert: 0 } }] as never, 'plugin.cut.history.stepDrop');
    if (failed) { toast.show(failed); return; }
    toast.show(t('plugin.cut.assetDrawer.added').replace('{name}', nameOf(item.name, language)));
    pickNewClip(before);
  }, [projectId, buildTemplateFilm, edit, toast, t, language, pickNewClip]);
  /*
   * A preset of the person's own kept as one (lib/own-packs presetsPack, saved `whole`): one compound clip, its film of
   * its own (parts/<its name>) its clips as they were kept, laid out for this picture; named by it (PRESET_ATTR), so the
   * inspector offers its words and looks as a template's (TemplateFilmSection). Null, or why not.
   */
  const insertWhole = React.useCallback(async (taken: { clips: SavedGroupClip[]; keyframes?: Record<string, string> }, name: string, at: number, track: Parameters<typeof groupInsertAt>[0], origin: string): Promise<string | null> => {
    const record = filmReceipt(projectId);
    const part = name.trim() || 'preset';
    const { film: inner, length } = groupFilm(taken.clips, stageRef.current ?? { w: 1920, h: 1080 }, part, { keyframes: taken.keyframes });
    let folder: string;
    try { ({ folder } = await filmApi.writePartFilm(projectId, part, inner as unknown as Film)); } catch (e) { return e instanceof Error ? e.message : String(e); }
    keepTemplateFilm(folder, inner);
    const before = new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
    const failed = await edit([{ op: 'insert', clip: { src: `${folder}/film.html`, time: [0, length], attrs: { [PRESET_ATTR]: part } } as never, at, track: track ?? { insert: 0 } }] as never, 'plugin.cut.history.stepDrop');
    if (!failed) { pickNewClip(before); record?.((session) => session.placePreset(origin, folder)); }
    return failed;
  }, [projectId, edit, pickNewClip]);
  /* the first picture put on a film that fits its footage (the draft panel's Ratio) gives the canvas its shape, in the
     same edit; null: the canvas stays as it is */
  const canvasFrom = React.useCallback((files: readonly ResourceDragItem[]): { w: number; h: number } | null => {
    const first = files.find((file) => (file.kind === 'video' || file.kind === 'image') && !file.path.startsWith('saved/'));
    return first?.w && first.h ? canvasOfFilm(projectId, { stage: stageRef.current, tracks: filmRef.current?.tracks ?? [] }, { w: first.w, h: first.h }) : null;
  }, [projectId]);
  const dropAsset = React.useCallback(async (file: ResourceDragItem, target: AssetDropTarget, atMs: number): Promise<string | null> => {
    const canvas = file.saved || file.fromProject ? null : canvasFrom([file]);
    const plan = assetDropInsert(file, timelineTracks, target, atMs, canvas ?? stageRef.current);
    if ('error' in plan) return plan.error === 'locked' ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.dropNotClip');
    /* a file of another project's media: copied into this one's assets first, then put where it was dropped as one of
       this project's files goes */
    if (file.fromProject) {
      let path: string;
      try { path = await project(projectId).fileFrom(file.fromProject, file.path); } catch (e) { return e instanceof Error ? e.message : String(e); }
      const { fromProject: _from, ...rest } = file;
      return dropAssetRef.current({ ...rest, path }, target, atMs);
    }
    /* a thing of Saved (lib/saved): brought into the project first (a file imported, a bundle's files copied in), then
       put where it was dropped: a file as a file of the project goes, a clip as it was saved */
    if (file.saved) {
      /* a template: the person's own for its places first */
      const asked = builtInItem(file.saved);
      if (asked?.kind === 'group') { void insertTemplate(asked, plan.at, plan.track); return null; }
      /* a text style: a new line of words in it, in its box (a title's taller) */
      const style = builtInItem(file.saved);
      const textStyle = style?.kind === 'textstyle' ? style : null;
      const from = textStyle ? `${BUILT_IN}/${TEXT_COMPONENT}` : file.saved;
      let taken: SavedTaken;
      try { taken = await project(projectId).takeSaved(from); } catch (e) { return e instanceof Error ? e.message : String(e); }
      /* a group: its tracks new ones, where it was dropped */
      if ('clips' in taken && taken.whole) return insertWhole(taken, file.name, plan.at, plan.track, from);
      if ('clips' in taken) return edit(groupInsertOps(await templateClips(file.saved, taken.clips), plan.at, groupInsertAt(plan.track), editModel(), taken.keyframes), 'plugin.cut.history.stepDrop');
      if ('path' in taken) {
        const { saved: _from, ...rest } = file;
        return dropAssetRef.current({ ...rest, path: taken.path }, target, atMs);
      }
      /* a sticker of the library: in the middle of the picture at a size it reads, not over all of it; a line of words
         in a box that hugs them (lib/text-box) */
      const own = builtInItem(from);
      const shape = textStyle?.w ? textStyle : own;
      const stageNow = stageRef.current ?? { w: 1920, h: 1080 };
      const shaped = libraryBox(shape, stageNow);
      /* a line of words says what was typed for it, else the default words, in a box that hugs them */
      const words = own?.id === TEXT_COMPONENT ? file.words || defaultTextWords() : undefined;
      const vars = textStyle?.vars ?? file.vars;
      const { box, vars: look = {} } = shaped && own && words != null ? await hugText(pageUrl(own), shaped, stageNow, vars, words) : { box: shaped, vars };
      const had = taken.clip as { overrides?: unknown[]; attrs?: Record<string, string> };
      /* a title that is a page of its own: the same, on the lines its page has for them */
      const lines = own && words == null && file.words != null ? await titleInFilm(own, file.words, box ?? stageNow, had.attrs?.['data-props']) : [];
      const overrides = words != null ? withWords(withVars(had.overrides, look), words) : lines.length ? [...(had.overrides ?? []), ...lines] : undefined;
      const clip = { ...taken.clip, ...(box ? { box, size: { w: box.w, h: box.h } } : {}), ...(overrides ? { overrides } : {}) };
      const durMs = file.durationMs ?? assetRunMs([file]);
      /* the thing tried on the picture is the thing now put in: the try goes; what was put in is picked, as "+" does */
      dismissLibraryPreview.current();
      const before = new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
      const picked = (failed: string | null) => { if (!failed) pickNewClip(before); return failed; };
      /* a transition of OpenFilm's library (lib/library): its middle on the cut it was put near, never pushing or
         cutting what is under it */
      if (builtInItem(file.saved)?.place === 'cut') {
        const at = onCut(plan.at, durMs, cutsOf(timelineTracks));
        return edit([{ op: 'insert', clip: clip as never, at, track: cutTrack(timelineTracks, plan.track, at, durMs) }], 'plugin.cut.history.stepDrop');
      }
      return picked(await edit([
        { op: 'insert', clip: clip as never, at: plan.at, ...(plan.track != null ? { track: plan.track } : {}) },
        ...roomFor([{ track: plan.track, atSec: plan.at, durMs }], target.edit),
      ], 'plugin.cut.history.stepDrop'));
    }
    const pending = pendingDropOf(file, target, atMs);
    if (pending) setPendingDrops((all) => [...all, pending]);
    try {
      const failed = await edit([
        ...(canvas ? [{ op: 'stage' as const, ...canvas }] : []),
        { op: 'insert', clip: plan.element as never, at: plan.at, ...(plan.track != null ? { track: plan.track } : {}) },
        ...roomFor([{ track: plan.track, atSec: plan.at, durMs: assetRunMs([file]) }], target.edit),
      ], 'plugin.cut.history.stepDrop');
      if (!failed) sayOtherSounds([file]);
      return failed;
    } finally {
      if (pending) setPendingDrops((all) => all.filter((d) => d.id !== pending.id));
    }
  }, [timelineTracks, edit, canvasFrom, roomFor, t, projectId, editModel, language, pickNewClip, insertTemplate, insertWhole, sayOtherSounds]);
  const dropAssetRef = React.useRef(dropAsset);
  dropAssetRef.current = dropAsset;
  /**
   * A file just imported, as the media pane would hand it to a drop: its kind from its name, its length and size probed
   * (a video file that is a sound alone, a song kept as an .mp4, is a sound).
   */
  const resourceOf = React.useCallback(async (path: string): Promise<ResourceDragItem> => {
    const kind = resourceKindOf(path);
    const base: ResourceDragItem = { path, name: path.slice(path.lastIndexOf('/') + 1), kind, dir: '', size: 0, mtimeMs: 0 };
    if (kind !== 'video' && kind !== 'image' && kind !== 'audio') return base;
    const probe = await fetch(`${projectApi}/media?what=probe&path=${encodeURIComponent(path)}`).then((r) => (r.ok ? r.json() : null), () => null);
    const facts = factsOfProbe(probe);
    return { ...base, ...facts, kind: resourceKindOf(path, facts) };
  }, [projectApi]);
  /**
   * A media file put on the timeline without a drag (lib/media-place): the media pane's "+" and Enter and the library's
   * (at the playhead, which stays where it is), the source viewer's `,` and `.` (insert or overwrite the part marked, at
   * the playhead; the playhead then goes to its end: `follow`); a cut of the canvas, at the end of the film.
   */
  const addMedia = React.useCallback(async (file: WorkspaceResource, how: { mode?: EditMode; range?: SourceRange | null; atPlayhead?: boolean; follow?: boolean; openingTitle?: OpeningTitle } = {}) => {
    // Prepare the editable library clip before planning either insertion. A failed title leaves the timeline alone.
    let title: (Partial<Clip> & { src: string }) | undefined;
    const opening = how.openingTitle;
    if (opening && file.kind === 'video') {
      try {
        const words = opening.text.replace(/[\r\n\u2028\u2029]+/g, ' ').trim();
        if (!words) throw new Error(t('plugin.cut.timeline.dropNotClip'));
        // New videos can be listed before Cut knows their dimensions or duration.
        if (!file.durationMs || !file.w || !file.h) {
          const { durationMs, w, h } = await resourceOf(file.path);
          if (!durationMs || !w || !h) throw new Error(t('plugin.cut.timeline.dropNotClip'));
          file = { ...file, durationMs, w, h };
        }
        const taken = await project(projectId).takeSaved(`${BUILT_IN}/${TEXT_COMPONENT}`);
        if (!('clip' in taken)) throw new Error(t('plugin.cut.timeline.dropNotClip'));
        const own = taken.clip as Partial<Clip> & { src: string };
        title = { ...own, overrides: withWords(withVars(own.overrides, openingTitleVars(opening.style)), words) };
      } catch (e) {
        toast.show(e instanceof Error ? e.message : String(e));
        return false;
      }
    }
    const target = timelineCommands.current?.target() ?? null;
    const at = how.atPlayhead || target != null ? snapToFrame(timeRef.current) : 'end';
    const canvas = canvasFrom([file]);
    const plan = placeMedia(editModel(), { file, range: how.range ?? null, target, at, ...(how.mode ? { mode: how.mode } : {}), ...switchesOf(readTimelinePrefs()), stage: canvas ?? stageRef.current });
    if ('error' in plan) { toast.show(plan.error === 'locked' ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.dropNotClip')); return false; }
    const ops: Op[] = [...(canvas ? [{ op: 'stage' as const, ...canvas }] : []), ...plan.ops];
    if (title) {
      // A new top track goes in last so the video's planned track indices stay valid.
      const box = openingTitleBox(canvas ?? stageRef.current);
      ops.push({ op: 'insert', at: plan.startMs / 1000, track: { insert: 0 },
        clip: { ...title, box, size: { w: box.w, h: box.h }, time: [0, Math.min(3, plan.durMs / 1000)] } });
    }
    const failed = await edit(ops, 'plugin.cut.history.stepDrop');
    if (failed) { toast.show(failed); return false; }
    sayOtherSounds([file]);
    if (how.follow) {
      const end = plan.startMs + plan.durMs;
      pause();
      if (end <= player.current.duration * 1000 + 1) seek(end);
      else seekWhenLonger.current = end;
    }
    return true;
  }, [projectId, resourceOf, editModel, edit, canvasFrom, pause, seek, t, toast, sayOtherSounds]);
  /*
   * A part of a file of the project's put after what is on the timeline, asked by a page over the film (the Library's):
   * nothing is said here, who asked says it. Answers how it is taken off again: the step undone while it is the last
   * one, else its clip deleted; null, it could not be put there.
   */
  const placePart = React.useCallback(async (file: WorkspaceResource, range: SourceRange): Promise<(() => Promise<void>) | null> => {
    // The Library may cover Cut before the first frame is drawn. Commit the
    // loaded film and its track layout together before measuring the end.
    if (!filmRef.current) ReactDOM.flushSync(showUndrawn);
    if (!filmRef.current) return null;
    const clips = () => (filmRef.current?.tracks ?? []).flatMap((track) => track.clips.map((clip) => clip.id));
    const before = new Set(clips());
    const canvas = canvasFrom([file]);
    const plan = placeMedia(editModel(), { file, range, target: null, at: 'end', ...switchesOf(readTimelinePrefs()), stage: canvas ?? stageRef.current });
    if ('error' in plan || await edit([...(canvas ? [{ op: 'stage' as const, ...canvas }] : []), ...plan.ops], 'plugin.cut.history.stepDrop')) return null;
    const put = clips().filter((id) => !before.has(id));
    if (!put.length) return null;
    const step = personSteps.current.at(-1);
    return async () => {
      if (step && personSteps.current.at(-1) === step) film.undo();
      else {
        const there = new Set(clips());
        const left = put.filter((id) => there.has(id));
        if (left.length) await edit(left.map((clip) => ({ op: 'remove' as const, clip })), 'plugin.cut.history.stepRemove');
      }
      /* an undo is taken in its turn, and written after what is on its way */
      await new Promise((done) => window.setTimeout(done, 0));
      await film.settled();
    };
  }, [editModel, edit, canvasFrom, film.undo, film.settled, showUndrawn]); // eslint-disable-line react-hooks/exhaustive-deps
  /* Files handed over by another workbench. Only a single video can bring an opening title. */
  const receiveMedia = React.useCallback(async (list: WorkspaceResource[], show: boolean, openingTitle?: OpeningTitle, fromCanvas?: boolean) => {
    const record = fromCanvas ? filmReceipt(projectId) : undefined;
    const prior = record ? filmRef.current?.tracks.flatMap((track) => track.clips.map((clip) => clip.id)) ?? [] : [];
    if (!list.length) { toast.show(t('plugin.cut.timeline.dropNotClip')); return; }
    for (const file of list) {
      const added = await addMedia(file, { openingTitle });
      if (!show && added) toast.show(t('plugin.cut.canvas.added'));
      if (show && !added) return;
    }
    record?.((session) => session.canvas(prior, list.map((file) => file.path)));
    if (show) {
      toast.show(t('plugin.cut.canvas.cut.sent').replace('{n}', String(list.length)));
      showWorkbench('cut');
    }
  }, [addMedia, projectId, t, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  /*
   * A thing of Saved put on the timeline without a drag (its "+", Enter, the source viewer's `,` and `.`): brought into
   * the project first, then as a file of the project goes (`how`), or a clip as it was saved, at the playhead on the
   * targeted track; a group on new tracks at the top, from the playhead.
   */
  const placeSaved = React.useCallback(async (file: WorkspaceResource, how: { mode?: EditMode; range?: SourceRange | null; atPlayhead?: boolean; follow?: boolean } = {}) => {
    let taken: SavedTaken;
    try { taken = await project(projectId).takeSaved(file.path); } catch (e) { toast.show(e instanceof Error ? e.message : String(e)); return; }
    if ('path' in taken) {
      const { bundle: _bundle, ...rest } = file;
      await addMedia({ ...rest, path: taken.path }, how);
      return;
    }
    /* a preset kept as one: one compound clip at the playhead, on a new track at the top */
    if ('clips' in taken && taken.whole) {
      const failed = await insertWhole(taken, file.name, snapToFrame(timeRef.current) / 1000, { insert: 0 }, file.path);
      if (failed) toast.show(failed);
      return;
    }
    /* a group: on new tracks at the top, from the playhead */
    if ('clips' in taken) {
      const failed = await edit(groupInsertOps(taken.clips, snapToFrame(timeRef.current) / 1000, 0, editModel(), taken.keyframes), 'plugin.cut.history.stepDrop');
      if (failed) toast.show(failed);
      return;
    }
    const target = timelineCommands.current?.target() ?? null;
    const plan = placeMedia(editModel(), { file, range: null, target, at: snapToFrame(timeRef.current), ...switchesOf(readTimelinePrefs()), stage: stageRef.current });
    if ('error' in plan) { toast.show(plan.error === 'locked' ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.dropNotClip')); return; }
    const clip = taken.clip;
    const failed = await edit([...keyframesOps(taken.keyframes), ...plan.ops.map((op) => (op.op === 'insert' ? { ...op, clip: clip as never } : op))], 'plugin.cut.history.stepDrop');
    if (failed) toast.show(failed);
  }, [projectId, editModel, edit, addMedia, insertWhole, t, toast]);
  const placeFromSource = React.useCallback((mode: EditMode, range: SourceRange | null) => {
    if (pickedMedia && pickedFrom) {
      /* another project's: copied into this one's assets first */
      void project(projectId).fileFrom(pickedFrom.project, pickedMedia.path).then(
        (path) => addMedia({ ...pickedMedia, path }, { mode, range, atPlayhead: true, follow: true }),
        (e: unknown) => toast.showError(e instanceof Error ? e.message : String(e)));
    } else if (pickedMedia && pickedSaved) void placeSaved(pickedMedia, { mode, range, atPlayhead: true, follow: true });
    else if (pickedMedia) void addMedia(pickedMedia, { mode, range, atPlayhead: true, follow: true });
  }, [addMedia, placeSaved, pickedMedia, pickedSaved, pickedFrom, projectId, toast]);
  /*
   * The source viewer's file into the message being written in the app's chat (its button, ⌘L): the part marked as a
   * stretch of it (`#t=`), with a frame of where it starts as its picture. Another project's, or one of Saved, is
   * brought into this project first, as placing it does: what the agent is given is a file of the project.
   */
  const referFromSource = React.useCallback((range: SourceRange | null) => {
    const refer = chat.refer;
    const file = pickedMedia;
    if (!refer || !file) return;
    const part = range && range.outMs > range.inMs ? { start: range.inMs / 1000, end: range.outMs / 1000 } : null;
    const send = (path: string) => {
      const { bundle: _bundle, ...rest } = file;
      const here = { ...rest, path };
      const picture = file.kind === 'video' ? frameUrl(projectId, path, part ? part.start * 1000 : 0)
        : file.kind === 'image' ? stillUrl(projectId, path, Math.round(file.mtimeMs ?? 0))
          : file.kind === 'mg' ? mediaSources.pagePoster?.(here) : undefined;
      refer(fileRef(here, picture, mediaMade[path], part));
    };
    const failed = (e: unknown) => toast.showError(e instanceof Error ? e.message : String(e));
    if (pickedFrom) void project(projectId).fileFrom(pickedFrom.project, file.path).then(send, failed);
    else if (pickedSaved) void project(projectId).takeSaved(file.path).then((taken) => { if ('path' in taken) send(taken.path); }, failed);
    else send(file.path);
  }, [pickedMedia, pickedFrom, pickedSaved, projectId, mediaSources, mediaMade, toast]);
  /*
   * OpenFilm's library in the assets drawer (components/library/LibraryDrawer, lib/library). A click tries a thing in
   * the viewer, nothing written (components/library/LibraryTrial; a look through the stage's look preview, on the clip
   * it would go on). Enter or "+" puts it in: a page or a sound taken into the project and put at the
   * playhead (a sound as a file of the project goes, a page on a new track at the top, a transition's middle on the
   * cut), a look written into the clips' style, a fade made on a cut as the timeline's menu makes one; what was put
   * in is then picked on the timeline, so the inspector shows what can be changed in it. A drag onto the timeline
   * goes through dropAsset, or for a look or a fade through applyDrop.
   */
  const [libraryTrial, setLibraryTrial] = React.useState<LibraryItem | null>(null);
  const [templateStatus, setTemplateStatus] = React.useState<Partial<Record<string, 'failed'>>>({});
  const onTemplateState = React.useCallback((id: string, state: TemplatePreviewState) => {
    setTemplateStatus((current) => {
      if (state === null) {
        if (!(id in current)) return current;
        const copy = { ...current }; delete copy[id]; return copy;
      }
      return current[id] === state ? current : { ...current, [id]: state };
    });
  }, []);
  const beginLibraryPreview = React.useCallback(() => { pause(); pickMedia(null); }, [pause, pickMedia]);
  /* A project already kept open behind the library can enter recovery in place. Flush stage edits and let go of
     decoded sound (including queued loads), keeping the player, playhead and edit history for this timeline. */
  const releasePreview = React.useEffectEvent(() => {
    stageControl.current?.flushPending();
    stopShuttle();
    pause();
    dismissLibraryPreview.current();
    pickMedia(null);
    reports.clear();
    player.current.load('', [], player.current.duration);
    setInfo(null);
    setPreviewError(null);
  });
  React.useLayoutEffect(() => {
    const skipPreview = () => { releasePreview(); setPreviewPause('recovery'); };
    window.addEventListener('openfilm:preview-paused', skipPreview);
    return () => window.removeEventListener('openfilm:preview-paused', skipPreview);
  }, []);
  const resumePreview = () => {
    dismissLibraryPreview.current();
    pickMedia(null);
    document.documentElement.removeAttribute('data-openfilm-preview-paused');
    setPreviewPause(null);
    window.dispatchEvent(new CustomEvent('openfilm:preview-resumed'));
  };
  /* tried again, it starts again */
  const [libraryTrialRound, setLibraryTrialRound] = React.useState(0);
  /* The viewer stays mounted under other workbenches. Its previews play independently of the timeline
     and the source viewer would still receive Space while hidden. */
  const cutShown = showing === 'cut';
  React.useLayoutEffect(() => { if (playing || !cutShown) dismissLibraryPreview.current(); }, [playing, cutShown]);
  /* Only as Cut is left: a file picked while another workbench is shown is that one's to show, and stays picked. */
  React.useLayoutEffect(() => { if (!cutShown) pickMedia(null); }, [cutShown]);
  /* A filter uses a single local layer page. Removing the clip leaves its page in this project. */
  const filterPages = React.useMemo(() => new Map<string, Extract<SavedTaken, { clip: unknown }>['clip']>(), [projectId]);
  /* the Library beside the film: a thing tried on it in the viewer, seen on the timeline where it would go, put in */
  const cutHand = useCutHand({
    projectId, film: film.film, spans, media: mediaFacts, vttOf: cuesOf, preview, tracks: timelineTracks,
    clock, player, pending: playPending, playing: playbackActive, play: startPlayback, pause, seek, seekWhenLonger,
    edit, record: film.record, undo: () => { stageControl.current?.flushPending(); film.undo(); }, last: film.last,
    viewed: React.useMemo(() => (pickedMedia ? { path: pickedMedia.path, saved: pickedSaved } : null), [pickedMedia, pickedSaved]),
    view: (file, saved, sources) => { pickMedia(file, true); if (file) { setPickedSaved(saved); setPickedFar(sources ?? null); } },
    pickNew: pickNewClip, away: !inFront || !cutShown || previewPaused,
  });
  cutHandRef.current = cutHand;
  React.useEffect(() => setTrialShown(cutHand.shown), [cutHand.shown]);
  const library = React.useMemo(() => {
    const picked = () => selectedClips.flatMap((b) => (b.clipId ? [b.clipId] : []));
    const target = () => timelineCommands.current?.target() ?? null;
    /* the cut a transition goes on: the picked clip's, else the one nearest the playhead; and the track it is on */
    const cutHere = () => {
      const model = editModel();
      const cut = cutForClick(model, 'dissolve', picked(), timeRef.current, target());
      const clips = model.flatMap((tr) => tr.clips.map((c) => ({ ...c, track: tr.index })));
      const after = clips.find((c) => c.id === cut?.b);
      const before = clips.find((c) => c.id === cut?.a);
      const edge = after ?? before;
      return cut && edge ? { cut, atMs: after ? after.startMs : before!.endMs, track: edge.track } : null;
    };
    /* the clips a look goes on: the picked pictures, else the main track's clip under the playhead */
    const lookTargets = (): { loc: string; style: string | undefined }[] => {
      const pics = selectedClips.flatMap((b) => {
        const clip = b.clipId && b.loc ? filmClipOf(b.clipId) : null;
        return clip && !clip.sound && filmSrcKind(clip.src) !== 'sound' ? [{ loc: b.loc!, style: clip.style }] : [];
      });
      if (pics.length) return pics;
      const model = editModel();
      const main = mainTrackOf(model);
      const ms = timeRef.current;
      const under = model.find((tr) => tr.index === main)?.clips.find((c) => ms >= c.startMs && ms < c.endMs);
      const block = under ? blocksRef.current.find((b) => b.clipId === under.id) : undefined;
      const clip = under ? filmClipOf(under.id) : null;
      return block?.loc && clip ? [{ loc: block.loc, style: clip.style }] : [];
    };
    /* what was just put in, picked on the timeline once it is drawn there */
    const pickAdded = pickNewClip;
    const clipIds = () => new Set(blocksRef.current.flatMap((b) => (b.clipId ? [b.clipId] : [])));
    const look = (item: LibraryItem, on: { loc: string; style: string | undefined }[]) => {
      if (!on.length) { toast.show(t('plugin.cut.assetDrawer.pickClips')); return; }
      /* a video wears it as a file of the project, graded at its own depth (lib/clip-color); a picture or a page in CSS */
      const videos = on.flatMap((c) => {
        const block = blocksRef.current.find((b) => b.loc === c.loc);
        return block?.kind === 'video' && block.clipId && item.grade ? [{ id: block.clipId, style: c.style, loc: c.loc }] : [];
      });
      const rest = on.filter((c) => !videos.some((v) => v.loc === c.loc));
      void (async () => {
        if (videos.length && item.grade) {
          const filter = { id: item.id, title: nameOf(item.name, 'en'), grade: item.grade };
          const text = await readColorTexts(projectId, [filterUrl(item.id, 1), ...Object.keys(STANDARD)]);
          const err = await colorHost.commit(filterWrite(videos, text, filter, 1, STANDARD), 'plugin.cut.history.stepColor');
          if (err) return err;
        }
        return rest.length ? editBlocks(rest.map((c) => ({ loc: c.loc, prop: 'style', value: withLook(c.style, item.filter ?? null) }))) : null;
      })().then((err) => {
        if (err) toast.showError(err);
        else toast.show(t('plugin.cut.assetDrawer.looked').replace('{name}', nameOf(item.name, language)).replace('{n}', String(on.length)));
      });
    };
    /* a motion preset (plugins/film/lib/clip-motion.mjs withPreset): on the picked clips, in its slots; a camera move on the cut
       nearest, the clip before it going out and the one after it coming in. Its keyframes go in the film's style */
    const motion = (item: LibraryItem, on?: { a: string | null; b: string | null }) => {
      const presets = item.motion ?? {};
      /* two shots moving at once: the next one overlapping the last, as a transition of the timeline's */
      if (item.place === 'cut' && item.lap && presets.in) {
        const cut = on ?? cutHere()?.cut ?? null;
        if (!cut?.a || !cut.b) { toast.show(t('plugin.cut.assetDrawer.noCut')); return; }
        void askTransition({ kind: 'add', type: 'move', cut, move: { in: presets.in, ...(presets.out ? { out: presets.out } : {}) } }).then((err) => {
          if (err) toast.show(err);
          else toast.show(t('plugin.cut.assetDrawer.added').replace('{name}', nameOf(item.name, language)));
        });
        return;
      }
      const keyframes = Object.fromEntries(Object.values(presets).map((p) => [p!.name, p!.body]));
      const styled: { clip: string; prop: string; value: string | null }[] = [];
      if (item.place === 'cut') {
        const cut = on ?? cutHere()?.cut ?? null;
        if (!cut) { toast.show(t('plugin.cut.assetDrawer.noCut')); return; }
        for (const [id, slot] of [[cut.a, 'out'], [cut.b, 'in']] as const) {
          const clip = id ? filmClipOf(id) : null;
          if (clip && presets[slot]) styled.push({ clip: clip.id, prop: 'style', value: withPreset(clip.style, slot, presets[slot]!) || null });
        }
      } else {
        for (const c of lookTargets()) {
          const id = clipIdAt(filmRef.current, c.loc);
          if (!id) continue;
          let style = c.style;
          for (const slot of ['in', 'out', 'loop'] as const) if (presets[slot]) style = withPreset(style, slot, presets[slot]!);
          styled.push({ clip: id, prop: 'style', value: style || null });
        }
      }
      if (!styled.length) { toast.show(t('plugin.cut.assetDrawer.pickClips')); return; }
      void edit([{ op: 'keyframes', set: keyframes }, { op: 'props', edits: styled as never }], 'plugin.cut.history.stepDrop').then((err) => {
        if (err) toast.showError(err);
        else toast.show(t('plugin.cut.assetDrawer.added').replace('{name}', nameOf(item.name, language)));
      });
    };
    const fade = (item: LibraryItem, cut: { a: string | null; b: string | null } | null) => {
      if (!cut || !item.fade) { toast.show(t('plugin.cut.assetDrawer.noCut')); return; }
      void askTransition({ kind: 'add', type: item.fade, cut }).then((err) => { if (err) toast.show(err); });
    };
    /* the text component's clips picked, which a text style or motion goes on */
    const textTargets = () => selectedClips.flatMap((b) => {
      const clip = b.clipId && b.loc ? filmClipOf(b.clipId) : null;
      return clip && b.loc && isTextClip(clip.src) ? [{ loc: b.loc, overrides: clip.overrides }] : [];
    });
    /* a text style (or a look of one's own): a new line of words in it at the playhead, as its "+" says, whatever is
       picked (a look goes on picked words from the Text inspector's word art) */
    const textLine = (item: LibraryItem) => {
      const text = builtInItem(`${BUILT_IN}/${TEXT_COMPONENT}`);
      if (text) void place(text, item.vars ?? {}, nameOf(item.name, language), item.w ? item : text);
    };
    /* a text motion: on the words picked; none picked, a new line of words with it at the playhead */
    const textLook = (item: LibraryItem) => {
      const vars = item.vars ?? {};
      const on = textTargets();
      if (!on.length) {
        const text = builtInItem(`${BUILT_IN}/${TEXT_COMPONENT}`);
        /* its box the basic line's own (a title's taller), else the text's */
        if (text) void place(text, vars, nameOf(item.name, language), item.w ? item : text);
        return;
      }
      /* as the Text inspector puts them on: a look in place of the last one, a motion in its slot; each line of words
         refitted to its new look (editClips) */
      const slot = item.kind === 'textmotion' && (item.group === 'in' || item.group === 'loop' || item.group === 'out') ? item.group : null;
      const next = (own: unknown[] | undefined) => (slot ? withMotion(own, slot, vars) : inLook(own, vars));
      const edits = on.map((c) => ({ loc: c.loc, prop: 'overrides' as const, value: next(c.overrides as unknown[] | undefined) as never }));
      void editClips(edits as never).then((err) => {
        if (err) { toast.showError(err); return; }
        toast.show(t('plugin.cut.assetDrawer.looked').replace('{name}', nameOf(item.name, language)).replace('{n}', String(on.length)));
        /* a motion put on: played, so it is seen */
        const id = on.length === 1 ? clipIdAt(filmRef.current, on[0]!.loc) : null;
        if (slot && id) playTextMotion(id, slot);
      });
    };
    /** `vars`: the page's CSS variables set on the clip put in (a text style or motion on new words), named `as`, its box
        `shape`'s (libraryBox). */
    const place = async (item: LibraryItem, vars?: Record<string, string>, as?: string, shape: LibraryItem = item) => {
      const name = as ?? nameOf(item.name, language);
      const drag = libraryDragItem(item, name);
      if (!drag) return;
      let at = snapToFrame(timeRef.current) / 1000;
      let track: number | { insert: number } = { insert: 0 };
      if (item.place === 'cut') {
        const here = cutHere();
        if (!here) { toast.show(t('plugin.cut.assetDrawer.noCut')); return; }
        at = Math.max(0, Math.round(here.atMs - (item.durationMs ?? 0) / 2) / 1000);
        track = cutTrack(timelineTracks, here.track, at, item.durationMs ?? 0);
      }
      let taken: SavedTaken;
      try { taken = await project(projectId).takeSaved(`${BUILT_IN}/${item.id}`); } catch (e) { toast.show(e instanceof Error ? e.message : String(e)); return; }
      const before = clipIds();
      if ('path' in taken) {
        if (await addMedia({ path: taken.path, name, dir: '', size: 0, kind: item.kind === 'file' ? drag.kind : 'audio', mtimeMs: 0, ...(drag.durationMs ? { durationMs: drag.durationMs } : {}) }, { atPlayhead: true })) {
          toast.show(t('plugin.cut.assetDrawer.added').replace('{name}', name));
          pickAdded(before);
        }
        return;
      }
      /* a template: its tracks new ones at the top, from the playhead, laid out for this picture */
      if ('clips' in taken) {
        const failed = await edit(groupInsertOps(await templateClips(`${BUILT_IN}/${item.id}`, taken.clips), at, groupInsertAt(track), editModel(), taken.keyframes), 'plugin.cut.history.stepDrop');
        if (failed) { toast.show(failed); return; }
        toast.show(t('plugin.cut.assetDrawer.added').replace('{name}', name));
        pickAdded(before);
        return;
      }
      if (!('clip' in taken)) return;
      /* in a box of its own, the page drawn at the box's size (not the picture's, shrunk into it); a line of words in a
         box that hugs them (lib/text-box) */
      const stageNow = stageRef.current ?? { w: 1920, h: 1080 };
      const shaped = libraryBox(shape, stageNow);
      /* a line of words says the default words, in a box that hugs them */
      const words = item.id === TEXT_COMPONENT ? defaultTextWords() : undefined;
      const { box, vars: look } = shaped && words != null ? await hugText(pageUrl(item), shaped, stageNow, vars, words) : { box: shaped, vars };
      const own = (taken.clip as { overrides?: unknown[] }).overrides;
      const overrides = words != null ? withWords(withVars(own, look ?? {}), words) : look ? withVars(own, look) : undefined;
      const clip = { ...taken.clip, ...(box ? { box, size: { w: box.w, h: box.h } } : {}), ...(overrides ? { overrides } : {}) };
      const failed = await edit([{ op: 'insert', clip: clip as never, at, track }], 'plugin.cut.history.stepDrop');
      if (failed) { toast.show(failed); return; }
      toast.show(t('plugin.cut.assetDrawer.added').replace('{name}', name));
      pickAdded(before);
    };
    /* a filter on a track of its own over the film, from the playhead, its own length: a see-through page whose
       backdrop-filter grades every layer under it (lib/library isFilterLayer); dropped on a clip, that clip alone */
    const filterLayer = async (item: LibraryItem) => {
      if (!item.filter) return;
      const name = nameOf(item.name, language);
      const at = snapToFrame(timeRef.current) / 1000;
      let layer = filterPages.get(item.id);
      if (!layer || !rawListing?.pages.some(page => page.path === layer?.src)) {
        let taken: SavedTaken;
        try { taken = await project(projectId).takeSaved(`${BUILT_IN}/${item.id}`); } catch (e) { toast.show(e instanceof Error ? e.message : String(e)); return; }
        if (!('clip' in taken)) return;
        layer = taken.clip;
        filterPages.set(item.id, layer);
      }
      const before = clipIds();
      const clip = { ...layer, style: `backdrop-filter: ${item.filter}` };
      const failed = await edit([{ op: 'insert', clip: clip as never, at, track: { insert: 0 } }], 'plugin.cut.history.stepDrop');
      if (failed) { toast.show(failed); return; }
      toast.show(t('plugin.cut.assetDrawer.added').replace('{name}', name));
      pickAdded(before);
    };
    const actions: LibraryActions = {
      add: (item) => {
        if (item.kind === 'look') void filterLayer(item);
        else if (item.kind === 'fade') fade(item, cutHere()?.cut ?? null);
        else if (item.kind === 'motion') motion(item);
        else if (item.kind === 'group') void insertTemplate(item, snapToFrame(timeRef.current) / 1000, { insert: 0 });
        else if (item.kind === 'textstyle') textLine(item);
        else if (item.kind === 'textmotion') textLook(item);
        else void place(item);
      },
      tryOut: (item) => { setLibraryTrial(item); if (item) setLibraryTrialRound((r) => r + 1); },
    };
    /* a look or a fade dropped on the timeline (Timeline onApplyDrop): on that clip, on that cut */
    const applyDrop = async (file: ResourceDragItem, at: { blockId: string } | { cut: { a: string | null; b: string | null } }): Promise<string | null> => {
      const item = builtInItem(file.saved);
      if (!item) return null;
      dismissLibraryPreview.current();
      if ('cut' in at) { if (item.kind === 'motion') motion(item, at.cut); else fade(item, at.cut); return null; }
      const block = blocksRef.current.find((b) => b.id === at.blockId);
      const clip = block?.clipId ? filmClipOf(block.clipId) : null;
      look(item, block?.loc && clip ? [{ loc: block.loc, style: clip.style }] : []);
      return null;
    };
    return { actions, applyDrop, lookTargets, place, cutHere };
  }, [language, selectedClips, editModel, projectId, addMedia, timelineTracks, edit, filmClipOf, editBlocks, editClips, playTextMotion, askTransition, t, toast, insertTemplate, filterPages, rawListing]);
  const saveBlocks = React.useCallback((blocks: readonly TimelineBlock[], into: string, together = false) => {
    const kept = blocks.filter((b) => b.clipId);
    /* several as one: laid out as they are, from the first one's start to the last one's end */
    if (together && kept.length > 1) {
      const startMs = Math.min(...kept.map((b) => b.startMs));
      const endMs = Math.max(...kept.map((b) => b.endMs));
      /* named and pictured by the top one that draws a picture */
      const trackOf = (b: TimelineBlock) => parseFilmDocLoc(b.loc ?? '')?.track ?? 0;
      const byTrack = [...kept].sort((a, b) => trackOf(a) - trackOf(b) || a.startMs - b.startMs);
      const top = byTrack.find((b) => b.kind === 'mg' || b.kind === 'video') ?? byTrack[0]!;
      const w = top.box?.w ?? top.size?.w;
      const h = top.box?.h ?? top.size?.h;
      const name = `${top.title}${kept.length > 1 ? ` +${kept.length - 1}` : ''}`;
      void saveThings({ groups: [{ ids: kept.map((b) => b.clipId!), name, durationMs: endMs - startMs, ...(w ? { w } : {}), ...(h ? { h } : {}) }], into }, 1);
      return;
    }
    const clips = kept.map((b) => {
      const w = b.box?.w ?? b.size?.w;
      const h = b.box?.h ?? b.size?.h;
      return { id: b.clipId!, name: b.title, durationMs: Math.max(0, b.endMs - b.startMs), ...(w ? { w } : {}), ...(h ? { h } : {}) };
    });
    void saveThings({ clips, into }, clips.length);
  }, [saveThings]);
  /* one clip, or several as one (each one alone, too) */
  const saveEntry = (blocks: readonly TimelineBlock[]): ContextMenuEntry[] => {
    const n = blocks.filter((b) => b.clipId).length;
    if (!n) return [];
    /* to a place of the person's shelf (lib/library-places): the one there, or picked from them */
    const icon = <BookmarkPlus size={14} />;
    if (n === 1) return saveToEntry(folders, { id: 'save', label: t('plugin.cut.saved.add'), many: t('plugin.cut.saved.addTo'), icon, pick: (into) => saveBlocks(blocks, into) });
    return [
      ...saveToEntry(folders, { id: 'save', label: t('plugin.cut.saved.addTogether').replace('{n}', String(n)), many: t('plugin.cut.saved.addTogetherTo').replace('{n}', String(n)), icon, pick: (into) => saveBlocks(blocks, into, true) }),
      ...saveToEntry(folders, { id: 'save-each', label: t('plugin.cut.saved.addEach'), many: t('plugin.cut.saved.addEachTo'), icon, pick: (into) => saveBlocks(blocks, into) }),
    ];
  };
  /*
   * 「添加到我的预设」, kept at once, nothing asked: a caption's look (with how it comes in, stays and goes) among the
   * looks of 文字 › 我的; clips in the person's own pack of presets (lib/own-packs presetsPack): words only under
   * 文字 › 我的, with pictures or sound under 模板 › 我的. One clip goes in again as itself; several, or a compound
   * clip (kept as what is inside it), go in again as one compound clip. Named by its first line of words.
   */
  const [savedLooks, saveLook] = useSavedLooks();
  const savePreset = React.useCallback(async (blocks: readonly TimelineBlock[], clicked?: TimelineBlock) => {
    const showText = { label: t('plugin.cut.saved.presetShow'), run: () => revealInLibrary('text', undefined, 'presets') };
    const cue = (clicked?.cue ? clicked : null) ?? blocks.find((b) => b.cue);
    if (cue?.cue) {
      const vtt = captionTrackNow(projectId, cue.cue.src);
      if (!vtt) { toast.show(t('plugin.cut.timeline.editFail')); return; }
      const look = captionPresetOf({ ...CAPTION_DEFAULTS, ...varsOf(cueRule(vtt, '::cue')), ...varsOf(cueRule(vtt, `::cue(#${cue.cue.id})`)) });
      const same = (a: Record<string, string>) => Object.keys(a).length === Object.keys(look).length && Object.entries(look).every(([k, v]) => a[k] === v);
      const had = savedLooks.some((l) => same(l.vars));
      if (!had) saveLook(look);
      toast.show(t(had ? 'plugin.cut.saved.presetHad' : 'plugin.cut.saved.presetLook'), showText);
      return;
    }
    const kept = blocks.filter((b) => b.clipId);
    if (!kept.length) return;
    const trackOf = (b: TimelineBlock) => parseFilmDocLoc(b.loc ?? '')?.track ?? 0;
    const byTrack = [...kept].sort((a, b) => trackOf(a) - trackOf(b) || a.startMs - b.startMs);
    const one = kept.length === 1 ? kept[0]! : null;
    const folder = one ? compoundFolder(one.src) : null;
    /* words only, or pictures and sound too: a compound clip by what is inside it */
    let wordsOnly = kept.every((b) => isLibraryTitle(b.src));
    let said = firstWords(byTrack.map((b) => (b.clipId ? filmClipOf(b.clipId) : null)));
    if (folder) {
      const inner = await filmApi.readPartFilm(projectId, folder).then((r) => r.film as unknown as FilmValue, () => null);
      if (!inner) { toast.show(t('plugin.cut.timeline.editFail')); return; }
      const clips = inner.tracks.flatMap((tr) => tr.clips).sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
      const texts = clips.filter((c) => isLibraryTitle(srcOutOf(String(c.src), folder)));
      wordsOnly = clips.length > 0 && texts.length === clips.length;
      said = firstWords(texts as never);
    }
    const name = (said.trim().split('\n')[0]!.trim() || byTrack[0]!.title).slice(0, 40);
    let pack: { id: string; path: string };
    try { pack = await presetsPack(wordsOnly ? 'text' : 'template', t(wordsOnly ? 'plugin.cut.saved.presetsText' : 'plugin.cut.saved.presetsTemplate')); } catch (e) { toast.showError(e instanceof Error ? e.message : String(e)); return; }
    const top = byTrack.find((b) => b.kind === 'mg' || b.kind === 'video') ?? byTrack[0]!;
    const w = top.box?.w ?? top.size?.w;
    const h = top.box?.h ?? top.size?.h;
    const startMs = Math.min(...kept.map((b) => b.startMs));
    const endMs = Math.max(...kept.map((b) => b.endMs));
    const shape = { name, durationMs: Math.max(0, endMs - startMs), ...(w ? { w } : {}), ...(h ? { h } : {}) };
    try {
      const record = filmReceipt(projectId);
      const paths = await project(projectId).save(one && !folder
        ? { clips: [{ id: one.clipId!, ...shape }], into: pack.path }
        : { groups: [{ ids: kept.map((b) => b.clipId!), ...shape, whole: true }], into: pack.path });
      if (!one || folder) record?.((session) => paths.forEach((path) => session.keepPreset(path)));
    } catch (e) { toast.showError(e instanceof Error ? e.message : String(e)); return; }
    toast.show(t(wordsOnly ? 'plugin.cut.saved.presetText' : 'plugin.cut.saved.presetTemplate').replace('{name}', name), wordsOnly ? showText
      : { label: t('plugin.cut.saved.presetShow'), run: () => revealInLibrary('template', undefined, `library:ownpack:${pack.id}`) });
  }, [projectId, savedLooks, saveLook, toast, t, filmClipOf]);
  const presetEntry = (blocks: readonly TimelineBlock[], clicked?: TimelineBlock): ContextMenuEntry[] => (
    blocks.some((b) => b.clipId || b.cue)
      ? [{ id: 'preset', label: t('plugin.cut.saved.preset'), icon: <Sparkles size={14} />, onSelect: () => { void savePreset(blocks, clicked); } }]
      : []);
  /* caption tracks' edits are steps of the editor's history; a file written, the picture reads it again */
  React.useEffect(() => {
    if (!inFront) return undefined;
    return configureCaptionTracks(projectId, { commit: film.commitOutside, written: readCaptions, changedMeanwhile: t('plugin.cut.captionTrack.changedMeanwhile') });
  }, [projectId, film.commitOutside, inFront, readCaptions, t]);
  /**
   * What is said in the film made a caption track (plugins/film/server/caption-tracks.mjs), on top: one undo step. False when
   * it was not (said why).
   */
  /* the caption tracks the library's captions act on (components/library/CaptionsPane): the captions of speech are made
     again on the top one made of what is said (SPEECH_NOTE), a caption typed in goes on the picked track */
  const captionRows = timelineTracks.filter((tr) => tr.captions && tr.docIndex != null);
  const speechRow = captionRows.find((tr) => { const vtt = cuesOf(tr.captions!.src); return vtt ? madeOfSpeech(vtt) : false; }) ?? null;
  const captionRow = captionRows.find((tr) => tr.captions?.src === cuePick?.src)
    ?? captionRows.find((tr) => !tr.locked) ?? captionRows[0] ?? null;
  const speechSrc = speechRow?.captions?.src ?? null;
  /** Captions of what `clips` say (the files they play, not their ids; null: all that speak): again on the speech's track, else on a new one; its file, or null. */
  const captionsFromSpeech = React.useCallback(async (clips: readonly string[] | null): Promise<string | null> => {
    /* captions there already: what is said now, in their place, their look kept (a cue's own look goes with it) */
    if (speechSrc) {
      const got = await fetch(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/caption-tracks/speech${clips ? `?clips=${encodeURIComponent(clips.join(','))}` : ''}`).then((r) => (r.ok ? r.json() : null), () => null) as { text?: string } | null;
      const was = captionTrackNow(projectId, speechSrc);
      if (typeof got?.text !== 'string' || !was) { toast.show(t('plugin.cut.timeline.editFail')); return null; }
      const said = withIds(readVtt(got.text));
      if (!said.cues.length) { toast.show(t('plugin.cut.timeline.captionsNone')); return null; }
      /* its note says what its cues are now, so it follows the cuts again from here */
      let next = { ...was, notes: said.notes, cues: carryLooks(was.cues, said.cues).map((c) => ({ ...c, settings: was.cues[0]?.settings ?? c.settings })) };
      for (const c of was.cues) next = setCueRule(next, `::cue(#${c.id})`, null);
      const why = await writeCaptionTrack(projectId, speechSrc, next, 'plugin.cut.captionTrack.stepRemake');
      if (why) { toast.show(why); return null; }
      return speechSrc;
    }
    const res = await fetch(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/caption-tracks/from-subtitles`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: t('plugin.cut.captionTrack.fileName'), ...(clips ? { clips } : {}) }),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({})) as { src?: string; text?: string; error?: string } | undefined;
    if (!res?.ok || !body?.src) { toast.show(body?.error ?? t('plugin.cut.timeline.editFail')); return null; }
    if (!body.text?.includes('-->')) { toast.show(t('plugin.cut.timeline.captionsNone')); return null; }
    const why = await editOps([{ op: 'captions', at: 0, captions: { src: body.src, kind: 'captions', label: t('plugin.cut.captionTrack.name') } }], 'plugin.cut.captionTrack.stepAuto');
    if (why) { toast.show(why); return null; }
    return body.src;
  }, [projectId, speechSrc, editOps, toast, t]);
  /**
   * A caption track's translation (components/CaptionInspector) put in the film just above it, its lines a little
   * higher so the two languages read one over the other: one undo step. Null, or why not.
   */
  const addTranslation = React.useCallback(async (from: string | null, src: string, language: string): Promise<string | null> => {
    const at = Math.max(0, from ? film.film?.tracks.findIndex((tr) => tr.captions?.src === from) ?? 0 : 0);
    /* alone (no track of the words said under it): where its captions were made to sit */
    const got = from ? await fetch(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/caption-tracks/file?src=${encodeURIComponent(src)}`).then((r) => r.json(), () => null) as { text?: string } | null : null;
    if (typeof got?.text === 'string') {
      const above = writeVtt(placeCues(withIds(readVtt(got.text)), null, 0, -TRANSLATION_LIFT_PCT));
      await fetch(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/caption-tracks/file`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ src, text: above }) }).catch(() => null);
    }
    const name = FILM_SUBTITLE_LANGUAGES.find((l) => l.code === language)?.native ?? language;
    return editOps([{ op: 'captions', at, captions: { src, kind: 'subtitles', srclang: language, label: `${t('plugin.cut.captionTrack.name')} · ${name}` } }], 'plugin.cut.captionTrack.stepTranslate');
  }, [projectId, film.film, editOps, t]);
  /** A caption put in on a caption track at a time (a caption row's menu): picked, its words to type in the inspector. */
  const addCaption = React.useCallback(async (src: string, atMs: number): Promise<string | null> => {
    if (tracksRef.current.some((tr) => tr.captions?.src === src && tr.locked)) return t('plugin.cut.timeline.trackLocked');
    const vtt = captionTrackNow(projectId, src);
    if (!vtt) return t('plugin.cut.timeline.editFail');
    if (atMs >= totalMs - 100) return t('plugin.cut.captionTrack.pastEnd');
    const made = addCue(vtt, snapToFrame(atMs) / 1000, t('plugin.cut.subtitleRow.newText'), totalMs / 1000);
    if (!made) return t('plugin.cut.subtitleRow.noRoom');
    const why = await writeCaptionTrack(projectId, src, made.vtt, 'plugin.cut.captionTrack.stepAdd');
    if (!why) { setCaptionSelection({ src, ids: new Set([made.id]) }); showCaptionLook(); }
    return why;
  }, [projectId, totalMs, showCaptionLook, t]);
  /**
   * A new caption track on top (the library's captions, components/library/CaptionsPane): of a file's captions (SRT or
   * WebVTT, `file`; from `atMs` on when it was dropped there), or with one caption at the playhead, picked, its words to
   * type in the inspector. One undo step.
   */
  const newCaptionTrack = React.useCallback(async (file: File | null, atMs = 0): Promise<string | null> => {
    let text = '';
    let picked: string | null = null;
    if (file) text = await wordsOf(file);
    else {
      const atMs = snapToFrame(timeRef.current);
      const made = atMs < totalMs - 100 ? addCue(readVtt('WEBVTT\n'), atMs / 1000, t('plugin.cut.subtitleRow.newText'), totalMs / 1000) : null;
      if (!made) { toast.show(t(atMs >= totalMs - 100 ? 'plugin.cut.captionTrack.pastEnd' : 'plugin.cut.subtitleRow.noRoom')); return null; }
      text = writeVtt(made.vtt);
      /* Extra tracks begin above the existing captions, so simultaneous lines can be read straight away. Their
         positions stay editable on the picture, independently of which timeline row they occupy. */
      if (captionRows.length) text = writeVtt(placeCues(made.vtt, null, 0, -Math.min(captionRows.length, 5) * TRANSLATION_LIFT_PCT));
      picked = made.id;
    }
    const res = await fetch(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/caption-tracks/new`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: file ? file.name.replace(/\.[^.]+$/, '') : t('plugin.cut.captionTrack.fileName'), text }),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({})) as { src?: string; error?: string } | undefined;
    if (!res?.ok || !body?.src) { toast.show(body?.error ?? t('plugin.cut.timeline.editFail')); return null; }
    const src = body.src;
    /* dropped at a time: its captions from there on, their words' times with them */
    const by = file && atMs > 0 ? snapToFrame(atMs) / 1000 : 0;
    if (by && typeof (body as { text?: string }).text === 'string') {
      const vtt = readVtt((body as { text: string }).text);
      const later = writeVtt({ ...vtt, cues: vtt.cues.map((c) => ({ ...c, start: c.start + by, end: c.end + by, text: shifted(c.text, by) })) });
      await fetch(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/caption-tracks/file`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ src, text: later }) }).catch(() => null);
    }
    const why = await editOps([{ op: 'captions', at: 0, captions: { src, kind: 'captions', label: file ? file.name.replace(/\.[^.]+$/, '') : t('plugin.cut.captionTrack.name') } }], file ? 'plugin.cut.captionTrack.stepImport' : 'plugin.cut.captionTrack.stepNew');
    if (why) { toast.show(why); return null; }
    if (picked) { setCaptionSelection({ src, ids: new Set([picked]) }); showCaptionLook(); }
    return src;
  }, [projectId, totalMs, captionRows.length, editOps, showCaptionLook, toast, t]);
  /** A caption at the playhead: on the picked caption track, else the first unlocked one or a new track. */
  const captionHere = React.useCallback(async () => {
    const src = captionRow?.captions?.src;
    if (!src) { await newCaptionTrack(null); return; }
    const why = await addCaption(src, timeRef.current);
    if (why) toast.show(why);
  }, [captionRow, newCaptionTrack, addCaption, toast]);
  /**
   * Captions translated into `language` (the library's New captions): a caption track's (`src`), on a track just above
   * it; or captions given whole (`text`: what is said, a subtitle file), alone on a track on top.
   */
  const translateTrack = React.useCallback(async (from: { src: string } | { text: string; name: string }, language: string) => {
    const res = await fetch(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/caption-tracks/translate`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...from, language }),
    }).catch(() => null);
    const body = await res?.json().catch(() => ({})) as { src?: string; error?: string; code?: string } | undefined;
    if (!res?.ok || !body?.src) {
      toast.show(body?.code === 'no-translator' ? t(studioHost?.agents ? 'plugin.cut.timeline.subtitleTranslateAgent' : 'plugin.cut.timeline.subtitleTranslateConnect') : t('plugin.cut.timeline.subtitleTranslateFailed'));
      return;
    }
    const why = await addTranslation('src' in from ? from.src : null, body.src, language);
    if (why) toast.show(why);
  }, [projectId, addTranslation, toast, t]);
  /** Subtitle files (SRT, WebVTT) among files dropped on the timeline or the picture: each a caption track from `atMs`. */
  const takeSubtitleFiles = React.useCallback((files: File[], atMs: number): File[] => {
    const subtitles = files.filter((f) => /\.(srt|vtt)$/i.test(f.name));
    for (const f of subtitles) void newCaptionTrack(f, atMs);
    return files.filter((f) => !subtitles.includes(f));
  }, [newCaptionTrack]);
  /* the captions of what is said kept in step with the film (server caption-tracks syncSpeechCaptions), from the
     transcripts as they are: a voice made with its words timed is never heard again. Asked as the project opens and
     whenever what is said changes (a voice put in, a clip cut or moved); not part of the person's undo */
  /* the media the film's words come from: their clips are marked on the timeline */
  const transcribedSrcs = React.useMemo(() => new Set((subs.captions?.cues ?? []).flatMap((c) => (c.src ? [c.src.replace(/#.*$/, '')] : []))), [subs.captions]);
  /**
   * The words of captions cut out of the film, picture and sound with them (the caption inspector's list): each stretch
   * (those that touch as one) taken out and the film closed up, the last first, each planned on the film the one
   * before made.
   */
  const cutRanges = React.useCallback(async (ranges: readonly { startMs: number; endMs: number }[]): Promise<string | null> => {
    const joined: { startMs: number; endMs: number }[] = [];
    for (const r of [...ranges].sort((a, b) => a.startMs - b.startMs)) {
      const last = joined.at(-1);
      if (last && r.startMs <= last.endMs + 1) last.endMs = Math.max(last.endMs, r.endMs);
      else joined.push({ ...r });
    }
    for (const r of joined.reverse()) {
      const before = filmRef.current;
      const plan = planCutRange(editModel(), r);
      if (!plan.ops.length) continue;
      const why = await edit(plan.ops, 'plugin.cut.captionTrack.stepCut');
      if (why) { toast.show(why); return why; }
      for (let i = 0; i < 80 && filmRef.current === before; i += 1) await new Promise((done) => window.setTimeout(done, 25));
      await new Promise((done) => requestAnimationFrame(() => done(null)));
    }
    return null;
  }, [editModel, edit, toast]);
  /* the clips that speak, for the library's New captions to choose from: with a transcript, or wanting one */
  const heardClips = React.useMemo(() => {
    const wanting = new Set(subs.captions?.untranscribed ?? []);
    return timelineTracks.flatMap((tr) => (tr.muted || tr.hidden ? [] : tr.blocks.flatMap((b) => {
      const src = b.src?.replace(/#.*$/, '');
      if (!b.clipId || !src || b.cue || b.disabled) return [];
      const transcribed = transcribedSrcs.has(src);
      return transcribed || wanting.has(src) ? [{ clipId: b.clipId, name: b.title || src, src, startMs: b.startMs, endMs: b.endMs, transcribed }] : [];
    })));
  }, [timelineTracks, transcribedSrcs, subs.captions]);
  /* the clips with no transcript ticked to be transcribed for New captions (there and on the timeline): ticked by
     themselves only while nothing in the film has its words yet (then they are what speaks; else most likely music) */
  const [captionTicks, setCaptionTicks] = React.useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [captionChoosing, setCaptionChoosing] = React.useState(false);
  const captionPicked = React.useMemo(() => {
    const anyReady = heardClips.some((h) => h.transcribed);
    return new Set(heardClips.filter((h) => !h.transcribed && (captionTicks.get(h.clipId) ?? !anyReady)).map((h) => h.clipId));
  }, [heardClips, captionTicks]);
  const pickCaptionClip = React.useCallback((clipId: string, on: boolean) => setCaptionTicks((m) => new Map(m).set(clipId, on)), []);
  const timelineCaptionPick = React.useMemo(() => (captionChoosing ? {
    lit: new Set(heardClips.filter((h) => h.transcribed || captionPicked.has(h.clipId)).map((h) => h.clipId)),
    choosable: new Set(heardClips.filter((h) => !h.transcribed).map((h) => h.clipId)),
    picked: captionPicked,
    toggle: (clipId: string) => pickCaptionClip(clipId, !captionPicked.has(clipId)),
  } : null), [captionChoosing, heardClips, captionPicked, pickCaptionClip]);
  const saidKey = subs.captions ? JSON.stringify(subs.captions.cues.map((c) => [c.startMs, c.durMs, c.text])) : null;
  React.useEffect(() => {
    if (saidKey == null) return undefined;
    let gone = false;
    const timer = window.setTimeout(() => {
      void fetch(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/caption-tracks/sync`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: t('plugin.cut.captionTrack.fileName'), label: t('plugin.cut.captionTrack.name') }),
      }).then((r) => (r.ok ? r.json() : null), () => null).then((body: { made?: string } | null) => { if (!gone && body?.made) toast.show(t('plugin.cut.captionTrack.autoMade')); });
    }, 300);
    return () => { gone = true; window.clearTimeout(timer); };
  }, [projectId, saidKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const relinkInputRef = React.useRef<HTMLInputElement>(null);
  const relinkTarget = React.useRef<TimelineBlock | null>(null);
  const relinkBlock = React.useCallback(async (block: TimelineBlock, path: string | null) => {
    if (!block.loc) return;
    if (path == null) { relinkTarget.current = block; relinkInputRef.current?.click(); return; }
    const error = await editBlocks([{ loc: block.loc, prop: 'src', value: path }]);
    if (error) toast.show(error);
  }, [editBlocks, toast]);
  /* a media file going to the trash takes its clips off the timeline first, in one step a person can undo */
  const dropClipsForAssets = React.useCallback((paths: readonly string[]): Promise<string | null> => {
    const doomed = blocksRef.current.filter((b) => !!b.src && paths.some((p) => srcHitsAsset(b.src!, p)));
    return doomed.length ? removeBlocks(doomed) : Promise.resolve(null);
  }, [removeBlocks]);
  /* markers, solo, track heights, loudness, freeze frame, replace (use-editor-tools); a replacement from this computer
     is picked and brought in as the media pane's Import does (pickReplacement, below) */
  const pickReplacementRef = React.useRef<(family: ReplaceFamily) => Promise<string | null>>(async () => null);
  const pickReplacement = React.useCallback((family: ReplaceFamily) => pickReplacementRef.current(family), []);
  /* ── Change voice (ChangeVoiceDialog, lib/voice-change): one clip's sound spoken in another voice, put in its place ── */
  const [voiceChanging, setVoiceChanging] = React.useState<TimelineBlock | null>(null);
  const changeVoice = React.useCallback((block: TimelineBlock) => {
    if (tracksRef.current.some((tr) => tr.locked && tr.blocks.some((x) => x.id === block.id))) { toast.show(t('plugin.cut.timeline.trackLocked')); return; }
    setVoiceChanging(block);
  }, [toast, t]);
  const putChangedVoice = React.useCallback(async (block: TimelineBlock, made: { src: string; seconds: number }): Promise<string | null> => {
    const clip = filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === block.clipId);
    if (!clip) return t('plugin.cut.timeline.editFail');
    if (tracksRef.current.some((tr) => tr.locked && tr.blocks.some((x) => x.id === block.id))) return t('plugin.cut.timeline.trackLocked');
    const ops = voiceChangeOps(editModel(), clip, block.kind === 'video', made);
    if (!ops.length) return t('plugin.cut.timeline.editFail');
    const why = await edit(ops, clipStep('plugin.cut.history.stepVoiceChanged', [clip.id]));
    if (!why) toast.show(t('plugin.cut.voiceChange.done'));
    return why;
  }, [edit, editModel, toast, t]);
  /*
   * ── Reselect part (ReselectDialog, lib/clip-reselect; 重选时段): another part of its file played by a clip, its place and
   * length on the film kept. The film stops playing while the dialog plays the part. ──
   */
  const [tracking, setTracking] = React.useState<TrackSelection | null>(null);
  const [reselecting, setReselecting] = React.useState<TimelineBlock | null>(null);
  const reselect = React.useCallback((block: TimelineBlock) => {
    if (tracksRef.current.some((tr) => tr.locked && tr.blocks.some((x) => x.id === block.id))) { toast.show(t('plugin.cut.timeline.trackLocked')); return; }
    if (reselectable(block) !== 'ok') { toast.show(t('plugin.cut.reselect.wholeUsed')); return; }
    pause();
    setReselecting(block);
  }, [toast, t, pause]);
  /* the clip as it is when the dialog opens: the part it plays, the clips slipping with it (its sound taken off it),
     how far they all can go, and its file to play */
  const reselectSetup = React.useMemo(() => {
    if (!reselecting?.clipId) return null;
    const srcOf = (id: string) => blocksRef.current.find((b) => b.clipId === id)?.src;
    const block = blocksRef.current.find((b) => b.clipId === reselecting.clipId) ?? reselecting;
    const w = reselectWindow(block);
    if (!w) return null;
    const model = editModel();
    const ids = reselectIds(model, block.clipId!, srcOf);
    return { block, w, ids, bounds: reselectBounds(model, ids, w), file: listing?.files.find((f) => f.path === block.src) ?? null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reselecting, editModel]);
  const applyReselect = React.useCallback(async (clipId: string, ids: readonly string[], inMs: number): Promise<string | null> => {
    /* from the clip as it is now (an agent may have changed it meanwhile): the edit moves it from where it is */
    const block = blocksRef.current.find((b) => b.clipId === clipId);
    const w = block ? reselectWindow(block) : null;
    if (!w) return t('plugin.cut.timeline.editFail');
    const plan = planReselect(editModel(), ids, w, inMs);
    if (!plan) return null;
    return editOps(plan.ops, clipStep('plugin.cut.history.stepReselected', [clipId]));
  }, [editModel, editOps, t]);
  const mtimeOf = React.useMemo(() => new Map([...(rawListing?.files ?? []), ...(rawListing?.pages ?? []), ...(rawListing?.others ?? [])].map((f) => [f.path, f.mtime])), [rawListing]);
  const waveEpoch = React.useRef(Date.now());
  const waveUrl = React.useCallback((src: string, stream?: number) => {
    const mtime = mtimeOf.get(src) ?? 0;
    const version = nestedFilmSrc(src) ? `${mtime}.${waveEpoch.current}.${pageFilesTick}` : mtime;
    /* another of its file's sounds than the first: that one's (film.html's #track=) */
    const track = stream && stream > 1 ? `&track=${stream}` : '';
    return `/api/projects/${encodeURIComponent(projectId)}/media?what=wave&path=${encodeURIComponent(src)}${track}&v=${version}`;
  }, [projectId, mtimeOf, pageFilesTick]);
  const tools = useEditorTools({
    waveUrl, fps: exactRate(projectFps),
    projectId, tracks: timelineTracks, heights: trackHeights, film: film.film, settings, patchSettings, player, timeRef, seek: scrubCommit, edit: editOps, record: film.record,
    editModel, selectedClipIds: selectedKeys, listing, toast, pickFile: pickReplacement, onChangeVoice: changeVoice, onReselect: reselect,
  });
  /*
   * ── Change film speed (lib/clip-retime planRetime): every track faster or slower by one factor, picture and sound in
   * sync. film.html, the caption tracks' files and the film's markers change in one undo step. ──
   */
  const [retimeOpen, setRetimeOpen] = React.useState(false);
  const openRetime = React.useCallback(() => setRetimeOpen(true), []);
  const closeRetime = React.useCallback(() => setRetimeOpen(false), []);
  const retimeMarkersStep = tools.retimeMarkersStep;
  const retimeFacts = React.useCallback(() => ({
    speedable: new Set(blocksRef.current.filter((b) => b.clipId && canChangeSpeed(b)).map((b) => b.clipId!)),
    fades: clipFades,
    styleOf: (id: string) => filmClipOf(id)?.style,
  }), [clipFades, filmClipOf]);
  const retimeInfo = React.useMemo(() => {
    if (!retimeOpen) return null;
    const model = editModel();
    const facts = retimeFacts();
    return {
      range: retimeRange(model, facts.speedable),
      lengthAt: (factor: number) => planRetime(model, factor, facts).lengthMs,
      lockedTracks: (filmRef.current?.tracks ?? []).filter((tr) => tr.locked && tr.clips.length).length,
    };
  }, [retimeOpen, editModel, retimeFacts]);
  const retimeFilm = React.useCallback(async (factor: number): Promise<string | null> => {
    const current = filmRef.current;
    if (!current) return t('plugin.cut.timeline.editFail');
    const plan = planRetime(editModel(), factor, retimeFacts());
    /* the caption tracks' cues are on the film's time: their files, retimed, are written first (put back if refused) */
    const files = current.tracks.flatMap((tr) => {
      const vtt = tr.captions && !tr.locked ? captionTrackNow(projectId, tr.captions.src) : null;
      return vtt && tr.captions ? [{ src: tr.captions.src, next: retimeVtt(vtt, factor) }] : [];
    });
    const cues = files.length ? await writeCaptionTracksWith(projectId, files) : null;
    if (typeof cues === 'string') return cues;
    /* the film's markers too, made before the film's edit as the caption files are (and put back with them) */
    const markers = retimeMarkersStep(factor);
    const marked = markers ? await markers.redo() : null;
    if (marked) { await cues?.undo(); return marked; }
    const steps = [cues, markers].filter((s): s is OutsideStep => Boolean(s));
    const outside: OutsideStep | undefined = steps.length ? {
      undo: async () => { for (const s of [...steps].reverse()) { const why = await s.undo(); if (why) return why; } return null; },
      redo: async () => { for (const s of steps) { const why = await s.redo(); if (why) return why; } return null; },
    } : undefined;
    const label = 'plugin.cut.history.stepRetimeFilm';
    if (!plan.ops.length) {
      if (outside) filmRecord(label, outside);
      return null;
    }
    const why = await edit(plan.ops, label, true, outside);
    if (why) { await markers?.undo(); await cues?.undo(); }
    return why;
  }, [editModel, retimeFacts, projectId, retimeMarkersStep, edit, filmRecord, t]);
  const applyRetime = React.useCallback(async (factor: number) => {
    const why = await retimeFilm(factor);
    if (!why) setRetimeOpen(false);
    return why;
  }, [retimeFilm]);
  /* the same as one of the film's values, in its panel: the speed it plays at now, another put on it (what was put at 2×
     and is put at 1× again is as it was) */
  const filmPace = React.useMemo<FilmSpeed | null>(() => {
    const model = editModelOf(timelineTracks, clipLinks);
    if (!model.some((tr) => tr.clips.length)) return null;
    const speedable = new Set(timelineTracks.flatMap((tr) => tr.blocks).filter((b) => b.clipId && canChangeSpeed(b)).map((b) => b.clipId!));
    const now = filmSpeed(model, speedable);
    const range = retimeRange(model, speedable);
    return {
      now, min: range.min * now, max: range.max * now,
      lengthAt: (speed) => retimedLength(model, speed / now),
      set: (speed) => { if (speed > 0 && Math.abs(speed - now) > 1e-9) void retimeFilm(speed / now).then((why) => { if (why) toast.showError(why); }); },
    };
  }, [timelineTracks, clipLinks, retimeFilm, toast]);
  /* the timeline's menus offer it too: on the ruler, and on empty space (a film with clips) */
  const filmHasClips = Boolean(film.film?.tracks.some((tr) => tr.clips.length));
  const timelineFilmItem = React.useMemo(() => (filmHasClips ? {
    id: 'retime-film', label: t('plugin.cut.retime.open'), icon: <Gauge size={14} />, shortcut: keyHint('speed'), onSelect: openRetime,
  } : undefined), [filmHasClips, t, keyHint, openRetime]);
  const toolsRulerMenu = tools.timeline.rulerMenu;
  const timelineRulerMenu = React.useCallback((atMs: number): ContextMenuEntry[] => (
    timelineFilmItem ? [...toolsRulerMenu(atMs), { id: 'film-sep', separator: true }, timelineFilmItem] : toolsRulerMenu(atMs)
  ), [toolsRulerMenu, timelineFilmItem]);
  const [showMeters, setShowMeters] = React.useState(() => {
    try { return localStorage.getItem(AUDIO_METERS_KEY) !== 'hidden'; }
    catch { return true; }
  });
  const [metersInTimeline, setMetersInTimeline] = React.useState(() => {
    try { return localStorage.getItem(AUDIO_METERS_POSITION_KEY) === 'right'; }
    catch { return false; }
  });
  const meterTrigger = React.useRef<HTMLButtonElement>(null);
  const [meterMenu, setMeterMenu] = React.useState<{ x: number; y: number; flipTo?: number } | null>(null);
  const openMeterMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (e.type === 'click') {
      const rect = e.currentTarget.getBoundingClientRect();
      setMeterMenu(current => current?.flipTo !== undefined ? null : { x: rect.left, y: rect.bottom + 4, flipTo: rect.top - 4 });
    } else {
      setMeterMenu({ x: e.clientX, y: e.clientY });
    }
  };
  const meterVisibilityItem = React.useMemo(() => ({
    id: 'audio-meters',
    label: t(showMeters ? 'plugin.cut.editorTools.metersHide' : 'plugin.cut.editorTools.metersShow'),
    onSelect: () => {
      setShowMeters(!showMeters);
      try {
        if (showMeters) localStorage.setItem(AUDIO_METERS_KEY, 'hidden');
        else localStorage.removeItem(AUDIO_METERS_KEY);
      } catch { /* still applied in this editor */ }
    },
  }), [showMeters, t]);
  const moveMeters = () => {
    setMetersInTimeline(!metersInTimeline);
    try {
      if (metersInTimeline) localStorage.removeItem(AUDIO_METERS_POSITION_KEY);
      else localStorage.setItem(AUDIO_METERS_POSITION_KEY, 'right');
    } catch { /* still applied in this editor */ }
  };
  const timelineMetersShown = metersInTimeline && showMeters;
  const timelineMeterItem = metersInTimeline ? meterVisibilityItem : undefined;
  const shownTracks = React.useMemo(() => foldHeads(tools.tracks, foldedHeads), [tools.tracks, foldedHeads]);
  const organizeTimelineTracks = React.useCallback(async () => {
    const current = filmRef.current;
    if (!current) return;
    if (current !== film.film || pendingDrops.length) { toast.show(t('plugin.cut.timeline.applying')); return; }
    const durations = new Map<string, number>();
    for (const span of spans) if (span.native != null) durations.set(span.src, span.native);
    for (const [src, fact] of mediaFacts) if (fact.duration != null) durations.set(src, fact.duration);
    const protectedTracks = new Set(tools.timeline.solo.tracks);
    if (mainTrack != null) protectedTracks.add(mainTrack);
    for (const row of shownTracks) {
      if (row.docIndex != null && (row.main || row.height != null)) protectedTracks.add(row.docIndex);
    }
    const protectedClips = new Set(clipFades.keys());
    for (const tr of filmTransitions) {
      for (const id of [tr.a, tr.b, tr.rest, tr.white]) if (id) protectedClips.add(id);
    }
    const ops = organizeTracks(current, durations, protectedTracks, protectedClips);
    if (!ops.length) { toast.show(t('plugin.cut.timeline.organizeTracksNone')); return; }
    const why = await edit(ops, 'plugin.cut.history.stepTrackOrganize');
    if (why) toast.showError(why);
  }, [film.film, pendingDrops, spans, mediaFacts, shownTracks, tools.timeline.solo.tracks, mainTrack, clipFades, filmTransitions, edit, toast, t]);
  /* a template put in as one compound clip: its film read from its folder (TemplateFilmSection keeps each) */
  const loadTemplateFilm = React.useCallback(async (dir: string) => (await filmApi.readPartFilm(projectId, dir)).film as unknown as FilmValue, [projectId]);
  /*
   * What the inspector offers of a template put in as one compound clip (`block`, its film `film` in `dir`): its places,
   * words, looks, switches, pictures and sound (lib/template-instance filmTemplate). A change writes its film again in a
   * folder of its own and shows the clip from there: one step, undone as any other, the film before kept as it was.
   */
  const templateFilmHost = React.useCallback((block: TimelineBlock, dir: string, film: FilmValue, preset?: string): TemplateHost => {
    const offered = filmTemplate(film.tracks as never);
    const item = builtInItem(`${BUILT_IN}/${templateOfFolder(dir)}`);
    const clipOf = (id: string) => film.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id) as unknown as Clip | undefined;
    /* a file of its film as the project names it */
    const outer = (src: string) => srcOutOf(src.split('#')[0]!, dir);
    const lenOf = (c: Clip) => Math.round(((c.time?.[1] ?? 0) - (c.time?.[0] ?? 0)) * 1000);
    const own = (kind: 'picture' | 'sound') => (listing?.files ?? []).filter((f) => (kind === 'sound' ? f.kind === 'audio' : f.kind === 'video' || f.kind === 'image') && !fromLibrary(f.path));
    /* the film as it is to be, written in a folder of its own; the clip shown from there (and changed so, `also`) */
    const rewriteFilm = async (next: FilmValue, label: string, also: { prop: string; value: unknown }[] = [], name = dir.split('/').pop()!.replace(/-\d+$/, '')) => {
      let made: string;
      try { ({ folder: made } = await filmApi.writePartFilm(projectId, name, next as unknown as Film)); } catch (e) { toast.showError(e instanceof Error ? e.message : String(e)); return; }
      keepTemplateFilm(made, next);
      const err = await edit([{ op: 'props', edits: [{ clip: block.clipId!, prop: 'src', value: `${made}/film.html` }, ...also.map((x) => ({ clip: block.clipId!, ...x }))] }] as never, label);
      if (err) toast.showError(err);
    };
    const rewrite = (ops: Op[], label: string) => rewriteFilm(applyOps(film, ops as never) as FilmValue, label);
    const step = `history.stepReplaced|${block.clipId}`;
    /* a file of the project in a place (or the sound's): its edits */
    const putEdits = (id: string, file: { path: string; kind: string; durationMs?: number }) => {
      const c = clipOf(id);
      const plan = c ? replaceClip(c, lenOf(c), { ...file, path: srcInto(file.path, dir) }) : null;
      return plan && !('error' in plan) ? plan.edits.map((e) => ({ clip: id, ...e })) : [];
    };
    const put = (id: string, file: { path: string; kind: string; durationMs?: number }) => {
      const edits = putEdits(id, file);
      if (edits.length) void rewrite([{ op: 'props', edits }] as never, step);
    };
    const fileEntries = (id: string, kind: 'picture' | 'sound'): ContextMenuEntry[] => [
      ...own(kind).map((f) => ({ id: `use:${f.path}`, label: f.name, onSelect: () => put(id, f) })),
      ...(own(kind).length ? [{ id: 'sep', separator: true as const }] : []),
      { id: 'computer', label: t('plugin.cut.template.import'), onSelect: () => { void pickReplacement(kind).then((path) => { if (path) put(id, { path, kind: kind === 'sound' ? 'audio' : PICTURE_FILE.test(path) ? 'image' : 'video' }); }); } },
    ];
    const setOverrides = (pairsOf: { clip: string; value: unknown }[], label: string) => {
      if (pairsOf.length) void rewrite([{ op: 'props', edits: pairsOf.map((x) => ({ clip: x.clip, prop: 'overrides', value: x.value })) }] as never, label);
    };
    const switchOf = (key: string) => offered.switches.find((s) => `${s.clip} ${s.prop.name}` === key);
    const pictureOf = (key: string) => offered.pictures.find((s) => `${s.clip} ${s.prop.name}` === key);
    const thumbOf = (src: string, ms = 0) => {
      const path = outer(src);
      return PICTURE_FILE.test(path) ? `${folder}${path.split('/').map(encodeURIComponent).join('/')}`
        : /\.html?$/i.test(path) ? null : `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(path)}&ms=${ms}&w=200`;
    };
    const empty = offered.places.filter((s) => s.empty).map((s) => s.clip);
    const placeFiles = (paths: string[], ids: string[]) => ids.flatMap((id, i) => {
      const path = paths[i];
      if (!path) return [];
      const f = listing?.files.find((x) => x.path === path);
      return putEdits(id, { path, kind: f?.kind ?? (PICTURE_FILE.test(path) ? 'image' : 'video'), ...(f?.durationMs ? { durationMs: f.durationMs } : {}) });
    });
    return {
      instance: { mark: dir, id: templateOfFolder(dir), clips: film.tracks.flatMap((tr) => tr.clips.map((c) => c.id)), slots: offered.places, words: offered.words },
      name: preset ?? (item ? nameOf(item.name, language) : dir),
      slotOf: (id) => { const c = clipOf(id); return { durMs: c ? lenOf(c) : 0, thumb: c ? thumbOf(c.src, Math.round((c.time?.[0] ?? 0) * 1000)) : null }; },
      pickEntries: (id) => fileEntries(id, 'picture'),
      put: (id, file) => put(id, file),
      fill: own('picture').length && empty.length ? () => {
        const used = new Set(filmRef.current?.tracks.flatMap((tr) => tr.clips.map((c) => c.src.split('#')[0]!)) ?? []);
        const picks = fillFor(empty.length, own('picture'), used);
        const edits = placeFiles(picks.map((f) => f.path), empty);
        if (edits.length) void rewrite([{ op: 'props', edits }] as never, step);
      } : null,
      pickMany: !offered.places.length ? null : () => setTemplateAsk({
        name: item ? nameOf(item.name, language) : dir,
        slots: offered.places.map((s) => { const c = clipOf(s.clip); return c ? lenOf(c) : 0; }),
        use: (paths) => { const edits = placeFiles(paths, offered.places.map((s) => s.clip)); if (edits.length) void rewrite([{ op: 'props', edits }] as never, step); },
      }),
      setWord: (w, text) => {
        const c = clipOf(w.clip);
        /* a line of words of the library's: as its own inspector writes them */
        const value = c && w.at === WORDS_AT && isLibraryText(c.src) ? withWords(c.overrides as never, text) : c ? withText(c.overrides as never, w.at, w.n, text) : null;
        if (value) setOverrides([{ clip: w.clip, value }], 'plugin.cut.history.stepEdit');
      },
      pageUrl: (id) => { const c = clipOf(id); return c && folder ? `${folder}${outer(c.src)}` : null; },
      pickAll: null,
      looks: offered.looks.map((l) => { const c = clipOf(l.clips[0]!); return { key: `${l.var} ${l.name}`, name: l.name, var: l.var, value: l.value, page: c && folder ? `${folder}${outer(c.src)}` : null }; }),
      setLook: (key, value) => {
        const look = offered.looks.find((l) => `${l.var} ${l.name}` === key);
        if (look) setOverrides(look.clips.flatMap((id) => { const c = clipOf(id); return c ? [{ clip: id, value: withVar(c.overrides as never, look.var, value) }] : []; }), 'plugin.cut.history.stepStyle');
      },
      switches: offered.switches.map((s) => ({ key: `${s.clip} ${s.prop.name}`, name: s.prop.name, on: s.on })),
      setSwitch: (key, on) => { const s = switchOf(key); const c = s ? clipOf(s.clip) : null; if (s && c) setOverrides([{ clip: s.clip, value: withPropValue(c.overrides as never, s.prop, on ? null : false) }], 'plugin.cut.history.stepStyle'); },
      pictures: offered.pictures.map((s) => {
        const c = clipOf(s.clip);
        const page = c ? outer(c.src) : '';
        const at = s.value ? new URL(s.value, `http://x/${page}`).pathname.slice(1) : null;
        return { key: `${s.clip} ${s.prop.name}`, name: s.prop.name, thumb: at && folder ? `${folder}${at}` : null };
      }),
      pictureEntries: (key) => {
        const s = pictureOf(key);
        const c = s ? clipOf(s.clip) : null;
        if (!s || !c) return [];
        const set = (path: string) => setOverrides([{ clip: s.clip, value: withPropValue(c.overrides as never, s.prop, relativeTo(outer(c.src), path)) }], 'plugin.cut.history.stepEdit');
        return [
          ...own('picture').filter((f) => f.kind === 'image').map((f) => ({ id: `use:${f.path}`, label: f.name, onSelect: () => set(f.path) })),
          { id: 'computer', label: t('plugin.cut.template.import'), onSelect: () => { void pickReplacement('picture').then((path) => { if (path) set(path); }); } },
        ];
      },
      frameOf: (id) => {
        const c = clipOf(id);
        if (!c) return null;
        const path = outer(c.src);
        const video = !PICTURE_FILE.test(path) && !/\.html?$/i.test(path);
        const dur = listing?.files.find((f) => f.path === path)?.durationMs;
        return { frame: placeFrame(typeof c.style === 'string' ? c.style : undefined), inSec: video ? c.time?.[0] ?? 0 : null, maxIn: video && dur ? Math.max(0, dur / 1000 - lenOf(c) / 1000) : 0 };
      },
      setFrame: (id, frame) => { const c = clipOf(id); if (c) void rewrite([{ op: 'props', edits: [{ clip: id, prop: 'style', value: withPlaceFrame(typeof c.style === 'string' ? c.style : undefined, frame) }] }] as never, 'plugin.cut.history.stepStyle'); },
      setIn: (id, sec) => { const c = clipOf(id); if (c) void rewrite([{ op: 'props', edits: [{ clip: id, prop: 'time', value: [Math.round(sec * 1000) / 1000, Math.round((sec + lenOf(c) / 1000) * 1000) / 1000] }] }] as never, 'plugin.cut.history.stepStyle'); },
      setLooks: (values) => {
        const edits = new Map<string, unknown>();
        for (const [key, value] of values) {
          const look = offered.looks.find((l) => `${l.var} ${l.name}` === key);
          for (const id of look?.clips ?? []) {
            const had = edits.get(id) ?? clipOf(id)?.overrides;
            edits.set(id, withVar(had as never, look!.var, value));
          }
        }
        setOverrides([...edits].map(([clip, value]) => ({ clip, value })), 'plugin.cut.history.stepStyle');
      },
      length: filmLength(film.tracks as never),
      setLength: (sec) => { void rewriteFilm(retimedTemplate(film as never, sec) as FilmValue, 'plugin.cut.history.stepStyle', [{ prop: 'time', value: [0, Math.round(sec * 1000) / 1000] }]); },
      swapOptions: preset ? [] : (templateItemsRef.current ?? []).map((i) => ({ id: i.id, name: nameOf(i.name, language) })),
      swapTo: (id) => {
        const next = builtInItem(`${BUILT_IN}/${id}`);
        if (next) void (async () => {
          const made = await buildTemplateFilm(next);
          if (!made) return;
          /* the person's own clips into its places in order, and the words they changed into its words in order */
          const mine = offered.places.filter((p) => !p.empty).map((p) => clipOf(p.clip)!).filter(Boolean);
          const into = filmTemplate(made.film.tracks as never);
          const innerOf = (id2: string) => made.film.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id2) as unknown as Clip;
          const edits: { clip: string; prop: string; value: unknown }[] = [];
          into.places.forEach((p, i) => {
            const from = mine[i];
            if (!from) return;
            const path = outer(from.src);
            const f = listing?.files.find((x) => x.path === path);
            const c = innerOf(p.clip);
            const plan = replaceClip(c, lenOf(c), { path: srcInto(path, `${PARTS}/${made.name}`), kind: f?.kind ?? (PICTURE_FILE.test(path) ? 'image' : 'video'), ...(f?.durationMs ? { durationMs: f.durationMs } : {}) });
            if (!('error' in plan)) edits.push(...plan.edits.map((e) => ({ clip: p.clip, ...e })));
          });
          /* the words the person wrote: not those the template has of its own (its saved.json's) */
          const own = new Map<string, string>();
          try {
            const was = (await (await fetch(libraryUrl(`${templateOfFolder(dir)}/saved.json`))).json()) as { clips?: { clip: { src?: string; overrides?: { at?: string; n?: number; text?: string }[] } }[] };
            for (const c of was.clips ?? []) for (const o of c.clip.overrides ?? []) if (typeof o.text === 'string') own.set(`${(c.clip.src ?? '').split('/').pop()} ${o.at} ${o.n ?? ''}`, o.text);
          } catch { /* none known: every word set is the person's */ }
          const said = offered.words.filter((w) => w.text != null && own.get(`${(clipOf(w.clip)?.src ?? '').split('#')[0]!.split('/').pop()} ${w.at} ${w.n ?? ''}`) !== w.text);
          into.words.forEach((w, i) => {
            const was = said[i];
            if (was) edits.push({ clip: w.clip, prop: 'overrides', value: withText(innerOf(w.clip).overrides as never, w.at, w.n, was.text) });
          });
          const film2 = edits.length ? applyOps(made.film, [{ op: 'props', edits }] as never) as FilmValue : made.film;
          await rewriteFilm(film2, 'plugin.cut.history.stepEdit', [{ prop: 'time', value: [0, made.length] }], made.name);
        })();
      },
      sounds: offered.sounds.map((s) => ({ key: s.clip, name: outer(s.src).split('/').pop() ?? s.src })),
      soundEntries: (key) => [
        ...fileEntries(key, 'sound'),
        { id: 'sep-off', separator: true as const },
        { id: 'remove', label: t('plugin.cut.timeline.removeBlock'), danger: true, onSelect: () => { void rewrite([{ op: 'remove', clip: key }] as never, 'plugin.cut.history.stepRemove'); } },
      ],
    };
  }, [listing, language, projectId, edit, toast, folder, t, pickReplacement, buildTemplateFilm]);
  /*
   * A template's clip made longer or shorter on the timeline (its `start` / `end`): its film retimed to that length
   * (lib/template-instance retimedTemplate: its places stretch, its opening and its end keep their time) and written
   * in a folder of its own, the clip shown from there from its start, in the same edit.
   */
  retimeRef.current = async (ops) => {
    const out: Op[] = [];
    for (const op of ops) {
      if (op.op !== 'props') { out.push(op); continue; }
      const edits = [...(op as { edits: { clip: string; prop: string; value: unknown }[] }).edits];
      for (const id of new Set(edits.filter((e) => e.prop === 'start' || e.prop === 'end').map((e) => e.clip))) {
        const clip = filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id);
        const dir = templateFolderOf(clip?.src);
        if (!clip || !dir) continue;
        const film = await loadTemplateFilm(dir).catch(() => null);
        if (!film) continue;
        const was = filmLength(film.tracks as never);
        const time = (clip as { time?: number[] }).time ?? [0, was];
        const startE = edits.find((e) => e.clip === id && e.prop === 'start');
        const endE = edits.find((e) => e.clip === id && e.prop === 'end');
        const from = startE ? Number(startE.value ?? 0) : time[0] ?? 0;
        const to = endE ? Number(endE.value ?? was) : time[1] ?? was;
        const len = Math.round((to - from) * 1000) / 1000;
        if (!(len > 0.2) || Math.abs(len - was) < 0.01) continue;
        let made: string;
        try { ({ folder: made } = await filmApi.writePartFilm(projectId, dir.split('/').pop()!.replace(/-\d+$/, ''), retimedTemplate(film as never, len) as unknown as Film)); } catch { continue; }
        keepTemplateFilm(made, retimedTemplate(film as never, len));
        for (let i = edits.length - 1; i >= 0; i--) if (edits[i]!.clip === id && (edits[i]!.prop === 'start' || edits[i]!.prop === 'end')) edits.splice(i, 1);
        edits.push({ clip: id, prop: 'src', value: `${made}/film.html` }, { clip: id, prop: 'start', value: 0 }, { clip: id, prop: 'end', value: len });
      }
      out.push({ ...op, edits } as Op);
    }
    return out;
  };
  /* a file dropped on a template's clip on the timeline: in the place playing where it was dropped (else the nearest) */
  const dropOnTemplate = React.useCallback(async (block: TimelineBlock, file: ResourceDragItem, atMs: number) => {
    const dir = templateFolderOf(block.src);
    if (!dir) return;
    const film = await loadTemplateFilm(dir).catch(() => null);
    if (!film) return;
    const at = (atMs - block.startMs) / 1000 + (block.inMs ?? 0) / 1000;
    const places = filmTemplate(film.tracks as never).places.map((s) => film.tracks.flatMap((tr) => tr.clips).find((c) => c.id === s.clip)!) as unknown as { id: string; at?: number; time?: readonly number[] }[];
    const span = (c: { at?: number; time?: readonly number[] }) => [c.at ?? 0, (c.at ?? 0) + ((c.time?.[1] ?? 0) - (c.time?.[0] ?? 0))] as const;
    const here = places.find((c) => { const [a, b] = span(c); return at >= a && at < b; })
      ?? [...places].sort((p, q) => Math.abs(span(p)[0] - at) - Math.abs(span(q)[0] - at))[0];
    if (here) templateFilmHost(block, dir, film).put(here.id, file);
  }, [loadTemplateFilm, templateFilmHost]);
  const replaceDroppedAsset = React.useCallback(async (block: TimelineBlock, file: ResourceDragItem, atMs: number): Promise<string | null> => {
    let source = file;
    if (file.fromProject) {
      try { source = { ...file, path: await project(projectId).fileFrom(file.fromProject, file.path) }; } catch (e) { return e instanceof Error ? e.message : String(e); }
      delete source.fromProject;
    }
    if (file.saved) {
      const item = builtInItem(file.saved);
      if (item?.kind === 'group') return t('plugin.cut.editorTools.replaceKind');
      const taken = await project(projectId).takeSaved(item?.kind === 'textstyle' ? `${BUILT_IN}/${TEXT_COMPONENT}` : file.saved);
      if ('clips' in taken) return t('plugin.cut.editorTools.replaceKind');
      source = { ...file, path: 'path' in taken ? taken.path : taken.clip.src };
    }
    const target = blocksRef.current.find((b) => b.clipId === block.clipId);
    if (!target || target.src !== block.src) return t('plugin.cut.timeline.editFail');
    if (lockedSelectionRef.current.has(target.clipId ?? target.id)) return t('plugin.cut.timeline.trackLocked');
    if (templateFolderOf(target.src)) {
      await dropOnTemplate(target, source, atMs);
      return null;
    }
    return tools.timeline.onReplaceDrop(target, source);
  }, [dropOnTemplate, projectId, t, tools.timeline.onReplaceDrop]);
  /* a template of the library the picked clip belongs to: its places for pictures, its words, picked whole
     (TemplateSection, lib/template-instance) */
  const templateSection = React.useCallback((blocks: readonly TimelineBlock[]): React.ReactNode => {
    /* put in as one compound clip: its film's */
    const one = blocks.length === 1 ? blocks[0]! : null;
    const dir = one ? templateFolderOf(one.src) : null;
    if (one && dir) return <TemplateFilmSection key={dir} folder={dir} load={loadTemplateFilm} hostOf={(film) => templateFilmHost(one, dir, film)} />;
    /* a preset of the person's own put in as one compound clip (insertWhole): its words and looks as a template's */
    const inPreset = one?.clipId ? compoundFolder(one.src) : null;
    const preset = inPreset && one?.clipId ? (filmClipOf(one.clipId) as { attrs?: Record<string, string> } | null)?.attrs?.[PRESET_ATTR] : null;
    if (one && inPreset && preset) return <TemplateFilmSection key={inPreset} folder={inPreset} load={loadTemplateFilm} hostOf={(film) => templateFilmHost(one, inPreset, film, preset)} />;
    const value = filmRef.current;
    const first = blocks[0]?.clipId;
    const instance = first && value ? templateOf(value.tracks, first) : null;
    /* one of its clips, or several all its own */
    if (!instance || !value || !blocks.every((b) => b.clipId && instance.clips.includes(b.clipId))) return null;
    const item = builtInItem(`${BUILT_IN}/${instance.id}`);
    const blockOf = (id: string) => blocksRef.current.find((b) => b.clipId === id);
    const clipOf = (id: string) => value.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id);
    const pictures = (listing?.files ?? []).filter((f) => (f.kind === 'video' || f.kind === 'image') && !fromLibrary(f.path));
    const host: TemplateHost = {
      instance,
      name: item ? nameOf(item.name, language) : instance.mark,
      slotOf: (id) => {
        const b = blockOf(id);
        const src = clipOf(id)?.src;
        const path = src && !isSlotSrc(src) ? src.split('#')[0]! : null;
        /* a picture as itself, a video its frame where the place starts it */
        const thumb = !path ? null : PICTURE_FILE.test(path) ? `${folder}${path.split('/').map(encodeURIComponent).join('/')}`
          : `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(path)}&ms=${Math.round(b?.inMs ?? 0)}&w=200`;
        return { durMs: b ? b.endMs - b.startMs : 0, thumb };
      },
      /* a place takes the person's own videos and pictures (or one from this computer), not pages */
      pickEntries: (id) => {
        const b = blockOf(id);
        const own = new Set(pictures.map((f) => `replace:${f.path}`));
        const entries = b ? tools.replaceEntries([b]).filter((e) => !e.id.startsWith('replace:') || own.has(e.id)) : [];
        return entries[0] && 'separator' in entries[0] ? entries.slice(1) : entries;
      },
      put: (id, file) => { const b = blockOf(id); if (b) tools.timeline.onReplaceDrop(b, file); },
      fill: pictures.length ? () => {
        const empty = instance.slots.filter((s) => s.empty).map((s) => s.clip);
        const used = new Set(value.tracks.flatMap((tr) => tr.clips.map((c) => c.src.split('#')[0]!)));
        const picks = fillFor(empty.length, pictures, used);
        const edits = picks.flatMap((file, i) => {
          const clip = clipOf(empty[i]!);
          const b = blockOf(empty[i]!);
          const plan = clip && b ? replaceClip(clip, b.endMs - b.startMs, file) : null;
          return plan && !('error' in plan) ? plan.edits.map((e) => ({ clip: clip!.id, ...e })) : [];
        });
        if (edits.length) void edit([{ op: 'props', edits }], `history.stepReplaced|${empty[0]}`).then((err) => { if (err) toast.showError(err); });
      } : null,
      setWord: (w, text) => {
        const b = blockOf(w.clip);
        const clip = clipOf(w.clip);
        if (b?.loc && clip) void editBlocks([{ loc: b.loc, prop: 'overrides', value: withText(clip.overrides as never, w.at, w.n, text) as never }]);
      },
      pageUrl: (id) => { const src = clipOf(id)?.src; return src && folder ? `${folder}${src.split('#')[0]}` : null; },
      pickAll: blocks.length < instance.clips.length ? () => { setStageElement(null); setSelectedKeys(instance.clips); } : null,
    };
    return <TemplateSection host={host} />;
  }, [listing, language, projectId, tools, edit, editBlocks, toast, folder, loadTemplateFilm, templateFilmHost, filmClipOf]);
  /* a clip's own picture, small, for the inspector's cards: a video's frame a moment in, a page's poster, a picture's
     small copy (the file itself, from the film's own origin, where the server makes none: its pixels cannot be read) */
  const pictureOf = React.useCallback((block: TimelineBlock): string | null => {
    const path = block.src?.split('#')[0];
    if (!path) return null;
    const api = `/api/projects/${encodeURIComponent(projectId)}/media`;
    return stillHasSmallCopy(path) ? stillThumbUrl(projectId, path, mtimeOf.get(path) ?? 0)
      : PICTURE_FILE.test(path) ? `${folder}${path.split('/').map(encodeURIComponent).join('/')}`
      : block.kind === 'video' ? `${api}?what=frame&path=${encodeURIComponent(path)}&ms=${Math.round((block.inMs ?? 0) + Math.min(1000, (block.endMs - block.startMs) / 2))}&w=240`
        : `${api}?what=poster&path=${encodeURIComponent(path)}`;
  }, [projectId, folder, mtimeOf]);
  /* one for several clips, the pieces of one shot: the longest's (a head cut for a transition is hardly begun) */
  const pictureOfClips = React.useCallback((ids: readonly (string | undefined)[]) => {
    const pieces = blocksRef.current.filter((b) => b.clipId && ids.includes(b.clipId));
    const longest = pieces.reduce<TimelineBlock | null>((best, b) => (best && best.endMs - best.startMs >= b.endMs - b.startMs ? best : b), null);
    return longest ? pictureOf(longest) : null;
  }, [pictureOf]);
  /* a clip's animation (ClipMotionSection, lib/clip-presets): one of the library's motions in its In, Out or Loop, drawn
     on the clip's own picture, written into its style with the motion's keyframes and played once put on */
  const motionSection = React.useCallback((pieces: readonly TimelineBlock[], each = false): React.ReactNode => {
    /* the pieces of one shot, in order (one: a clip): it comes in on its first, goes out on its last, loops on all;
       or several clips (`each`): every one of them comes in and goes out so, in the time it has */
    const block = pieces.reduce((best, b) => (b.endMs - b.startMs > best.endMs - best.startMs ? b : best), pieces[0]!);
    const clipsIn = pieces.flatMap((b) => (b.clipId ? filmClipOf(b.clipId) ?? [] : []));
    const clip = clipsIn.length === pieces.length ? clipsIn[0]! : null;
    const last = clipsIn.at(-1);
    if (!clip || !last || !block.src || !takesMotion(block)) return null;
    const styleOf = (c: typeof clip) => (typeof c.style === 'string' ? c.style : undefined);
    const lengthOf = (b: TimelineBlock) => (b.endMs - b.startMs) / 1000;
    if (each && pieces.length > 1) {
      if (!pieces.every(takesMotion)) return null;
      const rows = pieces.map((b, i) => ({ b, clip: clipsIn[i]!, on: presetsOn(styleOf(clipsIn[i]!)) }));
      const roomOf = ({ b, on }: (typeof rows)[number], slot: PresetSlot) => (slot === 'loop' ? Infinity : Math.max(0.1, lengthOf(b) - ((slot === 'in' ? on.out : on.in)?.secs ?? 0)));
      const slots: PresetSlot[] = ['in', 'out', 'loop'];
      const alike = (slot: PresetSlot) => new Set(rows.map((r) => r.on[slot]?.name)).size === 1;
      const host: ClipMotionHost = {
        picture: pictureOf(block),
        cover: block.kind === 'video',
        on: Object.fromEntries(slots.flatMap((slot) => {
          const now = rows[0]!.on[slot];
          return now && alike(slot) ? [[slot, { name: now.name, secs: rows.every((r) => r.on[slot]!.secs === now.secs) ? now.secs : MIXED }]] : [];
        })),
        mixed: Object.fromEntries(slots.map((slot) => [slot, !alike(slot)])),
        lengthSecs: lengthOf(block),
        apart: { in: Math.max(...rows.map((r) => roomOf(r, 'in'))), out: Math.max(...rows.map((r) => roomOf(r, 'out'))) },
        put: (slot, preset) => {
          const fitted = (r: (typeof rows)[number]) => preset && { ...preset, secs: Math.min(preset.secs, roomOf(r, slot)) };
          void edit([
            ...(preset ? [{ op: 'keyframes', set: { [preset.name]: preset.body } }] : []),
            { op: 'props', edits: rows.map((r) => ({ clip: r.clip.id, prop: 'style', value: withPreset(styleOf(r.clip), slot, fitted(r)) || null })) },
          ] as never, 'plugin.cut.history.stepMotion').then((err) => {
            const first = rows.reduce((a, r) => (r.b.startMs < a.b.startMs ? r : a));
            if (err) toast.showError(err);
            else if (preset) playClipMotion(first.clip.id, slot, fitted(first)!.secs);
          });
        },
      };
      return <ClipMotionSection key={rows.map((r) => r.clip.id).join(' ')} host={host} />;
    }
    const host: ClipMotionHost = {
      picture: pictureOf(block),
      cover: block.kind === 'video',
      on: pieces.length === 1 ? presetsOn(styleOf(clip)) : { ...presetsOn(styleOf(last)), in: presetsOn(styleOf(clip)).in },
      lengthSecs: lengthOf(block),
      ...(pieces.length > 1 ? { apart: { in: lengthOf(pieces[0]!), out: lengthOf(pieces.at(-1)!) } } : {}),
      put: (slot: PresetSlot, preset: Preset | null) => {
        const on = slot === 'in' ? [clip] : slot === 'out' ? [last] : clipsIn;
        const ops = [
          ...(preset ? [{ op: 'keyframes', set: { [preset.name]: preset.body } }] : []),
          { op: 'props', edits: on.map((c) => ({ clip: c.id, prop: 'style', value: withPreset(styleOf(c), slot, preset) || null })) },
        ];
        void edit(ops as never, 'plugin.cut.history.stepMotion').then((err) => {
          if (err) toast.showError(err);
          else if (preset) playClipMotion(on.length > 1 ? block.clipId! : on[0]!.id, slot, preset.secs);
        });
      },
    };
    return <ClipMotionSection key={clip.id} host={host} />;
  }, [filmClipOf, pictureOf, edit, toast, playClipMotion]);
  /* another transition in the place of the one picked, as long as it is, played once it is there */
  const changeTransition = React.useCallback(async (tr: FilmTransition, item: LibraryItem): Promise<string | null> => {
    const cut = { a: tr.a, b: tr.b };
    const durationMs = tr.endMs - tr.startMs;
    const move = item.kind === 'motion' && item.motion?.in ? { in: item.motion.in, ...(item.motion.out ? { out: item.motion.out } : {}) } : undefined;
    if (!move && !item.fade) return null;
    const failed = await askTransition(move ? { kind: 'add', type: 'move', cut, durationMs, move } : { kind: 'add', type: item.fade!, cut, durationMs });
    if (!failed) window.setTimeout(() => playRange({ startMs: Math.max(0, tr.startMs - 400), endMs: tr.endMs + 400 }), 150);
    return failed;
  }, [askTransition, playRange]);

  /* how many of the person's edits an outside write undid: edits inside pages it left out, and clip edits it changed */
  const undoneCount = (dropped ?? []).reduce((n, d) => n + d.dropped.length, 0) + undone.length;
  /* edits left out or undone by an outside write: put them back on the clips as they are now */
  const restoreDropped = React.useCallback(async () => {
    const found = dropped;
    const again = undone;
    setDropped(null);
    setUndone([]);
    for (const e of again) settledEdits.current.add(e);
    if (again.length) { const failed = await film.edit([{ op: 'props', edits: again as never }], 'plugin.cut.history.stepRestoreEdits'); if (failed) toast.show(failed); }
    const current = filmRef.current;
    if (!found?.length || !current) return;
    const edits: ClipEdit[] = [];
    for (const d of found) {
      const at = parseFilmDocLoc(d.loc);
      const clip = at ? current.tracks[at.track]?.clips[at.clip] : undefined;
      if (!clip || clip.src !== d.src) continue;
      const have = new Set(((clip.overrides ?? []) as never[]).map(overrideTarget));
      const back = d.dropped.filter((o) => !have.has(overrideTarget(o)));
      if (back.length) edits.push({ loc: d.loc, prop: 'overrides', value: [...(clip.overrides ?? []), ...back] as unknown as Record<string, unknown> });
    }
    if (edits.length) { const failed = await editBlocks(edits); if (failed) toast.show(failed); }
  }, [dropped, undone, film, editBlocks, toast]);

  /* ── the picture: what is selected in it, and its edits (film.html `overrides` on the page clip, `box` on a clip) ── */
  const clipPreviewRef = React.useRef<((clipLoc: string, patch: Partial<MgTransform> | null) => void) | null>(null);
  const lookPreviewRef = React.useRef<((clipLoc: string, css: string | null) => void) | null>(null);
  /* where the thing in hand is, for the inspector only: it changes every frame of a drag */
  const geometryStore = React.useMemo(() => createGeometryStore(), []);
  /* the viewer's zoom: only the picture and its fit button re-render as it changes (components/ViewerZoom) */
  const viewerZoom = React.useMemo(() => createViewerZoom(), []);
  /* the layers selected together on the picture (its geometry's group), by name: the Layers panel shows each of them,
     and is drawn again when they change, not with every frame they are dragged */
  const groupKey = React.useSyncExternalStore(geometryStore.subscribe, () => groupLayersKey(geometryStore.get()));
  const [stageSelectRequest, setStageSelectRequest] = React.useState<FilmStageSelectRequest | null>(null);
  const [inlineTextFailure, setInlineTextFailure] = React.useState<{ loc: string; value: string; failure: StageEditFailure; seq: number } | null>(null);
  const setSelectedLocs = React.useCallback((locs: readonly string[], toggle = false) => {
    const want = new Set(locs);
    const keys = blocksRef.current.filter((b) => b.loc && want.has(b.loc)).map((b) => b.clipId ?? b.id);
    setSelectedKeys((current) => toggle ? [...current.filter((key) => !keys.includes(key)), ...keys.filter((key) => !current.includes(key))] : keys);
  }, []);
  /* a shot a transition cut in two is one clip wherever it is picked */
  const withPieces = React.useCallback((locs: readonly string[]) => [...new Set(locs.flatMap((loc) => [loc, ...shotAt(loc).flatMap((b) => b.loc ?? [])]))], [shotAt]);
  /* the picture and the timeline share one selection of clips; a layer picked in the picture drops the timeline's */
  const selectStageElement = React.useCallback((element: StageElement | null, rowClipLocs?: readonly string[]) => {
    if (element?.clipLoc && anyLocked(filmRef.current, [element.clipLoc])) return;
    setStageElement(element);
    if (element) setInspectorContent('selection');
    if (element && element.kind !== 'clip') setInspectorOpen(true);
    if (rowClipLocs) {
      const cues = rowClipLocs.flatMap((loc) => { const cue = cueOf(loc); return cue ? [cue] : []; });
      const src = cues[0]?.src;
      const next = src && cues.every((c) => c.src === src) ? { src, ids: new Set(cues.map((c) => c.id)) } : null;
      const now = captionSelectionNow();
      if (next?.src !== now?.src || next?.ids.size !== now?.ids.size || [...(next?.ids ?? [])].some((id) => !now?.ids.has(id))) {
        fromTimeline.current = true;
        setCaptionSelection(next);
      }
      if (next && cues.length === rowClipLocs.length && !element) showCaptionLook();
      setSelectedLocs(rowClipLocs);
      return;
    }
    setSelectedLocs(element?.kind === 'clip' && element.clipLoc ? withPieces([element.clipLoc]) : []);
  }, [setSelectedLocs, showCaptionLook, withPieces]);

  /* ── the app Studio is embedded in (lib/host.ts): what the person points at, handed to it; what it asks to be shown ── */
  /* the library's templates, for one to take another's place (TemplateSection) */
  const libraryIndex = useLibraryIndex();
  const templateItemsRef = React.useRef<LibraryItem[]>([]);
  templateItemsRef.current = (libraryIndex?.items ?? []).filter((i) => i.cat === 'template' && i.kind === 'group');
  /* the range marked on the timeline (⇧-drag on the ruler, I and O): Studio's, told to the app with the selection */
  const [rangeSelection, setMarkedRange] = React.useState<FilmRange | null>(null);
  const markedRange = React.useMemo(() => rangeSelection
    && orderedRange(Math.min(totalMs, rangeSelection.startMs), Math.min(totalMs, rangeSelection.endMs)), [rangeSelection, totalMs]);
  const markTimelineRange = React.useCallback((point: 'in' | 'out', atMs = player.current.time() * 1000) => {
    const at = snapToFrame(atMs);
    setMarkedRange((range) => markRange(range, point, at, totalMs));
  }, [totalMs]);
  const hadRange = React.useRef(false);
  React.useEffect(() => {
    if (hadRange.current && !rangeSelection) toast.show(t('plugin.cut.timeline.rangeCleared'));
    hadRange.current = Boolean(rangeSelection);
  }, [rangeSelection, t, toast]);
  const rangeFromClips = React.useCallback(() => {
    if (!selectedBlocks.length) return;
    setMarkedRange(orderedRange(Math.min(...selectedBlocks.map((b) => b.startMs)), Math.max(...selectedBlocks.map((b) => b.endMs))));
  }, [selectedBlocks]);
  const [exportTarget, setExportTarget] = React.useState<{ kind: 'film'; range: FilmRange | null; snapshot?: ExportSnapshot | null } | { kind: 'clip'; id: string } | { kind: 'media'; ids: string[] } | null>(null);
  // Keep the request until the saved frame rate is known. Opening sooner can submit the fallback rate.
  const exportOpen = exportTarget != null && settings !== null;
  /* the export's window over the edit stops the film, as anything shown over it does (River, 2026-12-11: it played on) */
  React.useEffect(() => { if (exportOpen) pauseRef.current(); }, [exportOpen]);
  const openFilmExport = React.useCallback((snapshot: ExportSnapshot | null = null) => {
    if (previewError && !markedRange) toast.showError(`${t('plugin.cut.project.filmCannotExport')} ${previewError}`);
    else if (totalMs > 0) setExportTarget({ kind: 'film', range: markedRange, snapshot });
    else toast.show(t('plugin.cut.project.filmNotReady'));
  }, [markedRange, previewError, totalMs, toast, t]);
  /* Clicking a range in chat briefly points it out, separately from the editing selection. */
  const [flashRange, setFlashRange] = React.useState<FilmRange | null>(null);
  React.useEffect(() => {
    if (!flashRange) return;
    const timer = setTimeout(() => setFlashRange(null), 1200);
    return () => clearTimeout(timer);
  }, [flashRange]);
  rangeNowRef.current = markedRange;
  /* the film's stage, for boxes in stage px (film.html's, set below with the picture) */
  const stageRef = React.useRef({ w: 1920, h: 1080 });
  /* the app's chat, told of the film's things as the film library makes them references (lib/film-chat) */
  const refChat = React.useMemo(() => filmChat(() => stageRef.current), []);
  /* a clip's reference shows its own frame, asked by its file's version: set with the thumbnails below, read through a
     ref (the menus' callbacks outlive the render they were made in, and the versions come later) */
  const refSource = React.useRef<ClipFrameSource>({ projectId });
  const refOfBlock = (b: TimelineBlock) => clipRef(b, refSource.current);
  /* what a link to the film names, as the edit's reference: what an agent points back at in the app's chat */
  const describeFilm = React.useRef<(link: string) => Reference | null>(() => null);
  describeFilm.current = (link) => {
    const ref = filmRefOfLink(link, (id) => {
      const block = blocksRef.current.find((b) => b.clipId === id);
      return block ? refOfBlock(block) : null;
    });
    return ref ? filmReference(ref, stageRef.current) : null;
  };
  /* a layer where it is drawn now: the picture reports the thing in hand (geometryStore) once it has measured it */
  const refOfLayer = (el: StageElement): FilmRef => {
    const g = geometryStore.get();
    const box: StageBox | null = g?.kind === 'layer' && g.loc === el.loc ? { x: g.x, y: g.y, w: g.w, h: g.h } : null;
    return layerRef(el, { projectId: refSource.current.projectId, ms: timeRef.current, box, stage: stageRef.current });
  };
  const layerPicked = (el: StageElement | null): el is StageElement => Boolean(el && el.kind !== 'clip' && !el.isMgOuter);
  /** A thing in hand on the picture as a reference: a whole clip as its block is, a layer where it is drawn. */
  const refOfStagePick = (pick: StagePick): FilmRef | null => {
    const el = pick.element;
    if (el.kind === 'clip' || el.isMgOuter) {
      const block = el.clipLoc ? blocksRef.current.find((b) => b.loc === el.clipLoc) : undefined;
      return block ? refOfBlock(block) : null;
    }
    return layerRef(el, { projectId: refSource.current.projectId, ms: timeRef.current, box: pick.box, stage: stageRef.current });
  };
  /**
   * What ⌘L references: a selection with captions, else the layer picked in the picture (each of several),
   * else each clip selected and the range, else the moment.
   */
  const selectedRefs = (): FilmRef[] => {
    if (selectedBlocks.some((b) => b.cue)) return selectedBlocks.map(refOfBlock);
    const el = stageElementRef.current;
    if (layerPicked(el)) return [refOfLayer(el)];
    const layers = stageControl.current?.picked() ?? [];
    if (layers.length > 1) return layers.flatMap((p) => refOfStagePick(p) ?? []);
    const refs = selectedClips.map(refOfBlock);
    if (markedRange) refs.push(rangeRef(projectId, markedRange, blocksRef.current));
    if (refs.length) return refs;
    return [momentRef(projectId, timeRef.current)];
  };
  const hostSelection = refChat.select;
  React.useEffect(() => {
    if (!hostSelection || !inFront) return undefined;
    const timer = setTimeout(() => {
      const refs = selectedBlocks.map(refOfBlock);
      if (layerPicked(stageElement)) refs.push(refOfLayer(stageElement));
      hostSelection(projectId, { time: Math.round(timeMs) / 1000, refs, range: markedRange ? { start: Math.round(markedRange.startMs) / 1000, end: Math.round(markedRange.endMs) / 1000 } : null });
    }, 80);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostSelection, projectId, timeMs, selectedBlocks, stageElement, markedRange, inFront]);
  /* a box the app shows on the picture (show-box), flashed there */
  const [flashBox, setFlashBox] = React.useState<{ box: StageBox; seq: number } | null>(null);
  /* what the app's chat points at (lib/chat-marks): the pill hovered there, the references of the message being written */
  /* a thing of the film's under the pointer (the workbench's `hover`), else one of Studio's own (a file: `highlight`) */
  const [chatFilmRef, setChatFilmRef] = React.useState<FilmRef | null>(null);
  const [chatOwnRef, setChatOwnRef] = React.useState<StudioRef | null>(null);
  const chatRef = chatFilmRef ?? chatOwnRef;
  const [draftMarks, setDraftMarks] = React.useState<DraftMarks>(NO_DRAFT);
  const hostCommands = React.useRef<(command: FilmCommand | StudioCommand) => void>(() => {});
  /* one asked for before the film is read (a timeline brought to the front for it): done once it is */
  const askedEarly = React.useRef<FilmCommand | StudioCommand | null>(null);
  hostCommands.current = (command) => {
    if (command.type === 'highlight') { setChatOwnRef(command.ref ?? null); return; }
    if (!PLACE_COMMANDS.has(command.type)) return;
    if (!filmRef.current) { askedEarly.current = command; return; }
    /* there, not back to where the playhead was kept (seekWhenLonger): said again once the film says its length */
    const goTo = (ms: number) => { seekWhenLonger.current = info ? null : ms; seek(ms); };
    if (command.type === 'seek' && Number.isFinite(command.time)) { pause(); goTo(command.time * 1000); return; }
    if ((command.type === 'show-range' || command.type === 'show-subtitle') && Number.isFinite(command.start) && Number.isFinite(command.end)) {
      /* a subtitle's span marked, the playhead at its start */
      const startMs = Math.max(0, Math.min(command.start, command.end) * 1000);
      const endMs = Math.max(command.start, command.end) * 1000;
      if (command.type === 'show-range') {
        if (endMs > startMs) setFlashRange({ startMs, endMs });
        pause();
        goTo(startMs);
        return;
      }
      if (endMs > startMs) setMarkedRange({ startMs, endMs });
      pause();
      goTo(startMs);
      return;
    }
    if (command.type === 'show-box' && Number.isFinite(command.time) && command.box) {
      pause();
      goTo(command.time * 1000);
      setFlashBox((cur) => ({ box: command.box, seq: (cur?.seq ?? 0) + 1 }));
      return;
    }
    if (command.type === 'show-track') {
      /* the track's clips selected: the timeline frames them, the inspector shows them */
      const keys = blocksRef.current.filter((b) => b.loc && parseFilmDocLoc(b.loc)?.track === command.track).map((b) => b.clipId ?? b.id);
      if (!keys.length) return;
      setStageElement(null);
      setSelectedKeys(keys);
      return;
    }
    if (command.type !== 'select-clip') return;
    const block = blocksRef.current.find((b) => (command.id && b.clipId === command.id) || (command.loc && b.loc === command.loc));
    if (!block) return;
    setStageElement(null);
    setSelectedKeys([block.clipId ?? block.id]);
    if (command.seek) { pause(); goTo(block.startMs); }
  };
  const filmHere = film.film !== null;
  React.useEffect(() => {
    const asked = askedEarly.current;
    if (!filmHere || !asked) return;
    askedEarly.current = null;
    hostCommands.current(asked);
  }, [filmHere]);
  const chatPoint = React.useMemo(() => chatPointOf(chatRef), [chatRef]);
  const timelineChat = React.useMemo(() => ({
    clip: chatPoint?.clip ?? null, track: chatPoint?.track ?? null, span: chatPoint?.span ?? null, draft: draftMarks,
  }), [chatPoint, draftMarks]);
  /* on the picture: the hovered clip's box while it shows at the playhead, a hovered layer's or region's box and the
     message's numbered ones when the picture is of their moment */
  const chatOnPicture = ((): PictureMarks => {
    const hovered = chatRef?.kind === 'clip' && chatPoint?.clip
      ? blocksRef.current.find((b) => sameClip(chatPoint.clip!, { clipId: b.clipId, loc: b.loc }))
      : undefined;
    const showing = hovered?.loc && (hovered.kind === 'mg' || hovered.kind === 'video') && timeMs >= hovered.startMs && timeMs < hovered.endMs;
    return { clipLoc: showing ? hovered.loc! : null, box: boxNow(chatPoint?.box, timeMs), numbered: draftBoxesAt(draftMarks, timeMs) };
  })();
  /* what the pointer is over, told to the app (its chat lights the pills that point at it) */
  const hostHover = refChat.hover;
  const hoverBlock = React.useCallback((b: TimelineBlock | null) => hostHover?.(b ? refOfBlock(b) : null), [hostHover]); // eslint-disable-line react-hooks/exhaustive-deps
  const hoverLayer = React.useCallback((hit: { element: StageElement; box: StageBox } | null) => {
    hostHover?.(hit ? layerRef(hit.element, { projectId: refSource.current.projectId, ms: timeRef.current, box: hit.box, stage: stageRef.current }) : null);
  }, [hostHover]);
  React.useEffect(() => () => hostHover?.(null), [hostHover]);

  const editStageOverride = React.useCallback(async (
    element: StageElement, rawPatch: OverrideGeometry | null, allCopies = false, pivot?: OverridePivot,
  ): Promise<string | null> => {
    const patch = rawPatch && pivot && stageControl.current ? await stageControl.current.previewOverride(element, rawPatch, pivot) : rawPatch;
    /* the blocks written inside a line keep their place and look: their overrides go with it, one edit */
    const riders = await stageControl.current?.riders(element, patch) ?? [];
    /* the film read after the last wait and written with nothing between: an edit made meanwhile is in it, and kept */
    const doc = filmRef.current as unknown as FilmDoc | null;
    const found = doc ? pageClipOf(doc, element) : null;
    const target = layerTarget(element, allCopies);
    if (!found || !target) return t('plugin.cut.timeline.editFail');
    let next = nextOverrides(found.clip.overrides, target, patch);
    for (const r of riders) next = nextOverrides(next ?? undefined, { at: r.at, ...(r.n != null ? { n: r.n } : {}) }, r.patch);
    /* the panel shows the new numbers at once; refused, they go back */
    const now = next ? overrideOf(next, target) : null;
    const before = element.override ?? null;
    setStageElement((el) => (el?.loc === element.loc ? { ...el, override: now ? {
      ...(now.t ? { t: now.t } : {}), ...(now.s != null ? { s: now.s } : {}), ...(now.r != null ? { r: now.r } : {}),
      ...(now.style ? { style: now.style } : {}), ...(now.lock ? { lock: true } : {}), ...(now.text != null ? { text: now.text } : {}),
    } as StageElement['override'] : null } : el));
    const failed = await editBlocks([{ loc: found.loc, prop: 'overrides', value: next as unknown as Record<string, unknown> | null }]);
    if (failed) {
      setStageElement((el) => (el?.loc === element.loc ? { ...el, override: before } : el));
      stageControl.current?.release(element);
    }
    /* a style taken away: the panel reads the page's own value again, once the picture has it */
    if (!failed && (patch === null || patch.style)) {
      window.setTimeout(() => {
        void stageControl.current?.describe(element).then((fresh) => {
          if (fresh) setStageElement((el) => (el?.loc === element.loc ? { ...el, style: fresh.style, ...(fresh.picture ? { picture: fresh.picture } : {}) } : el));
        });
      }, 120);
    }
    return failed;
  }, [editBlocks, t]);
  const editStageOverrideRef = React.useRef(editStageOverride);
  editStageOverrideRef.current = editStageOverride;
  /* several layers at once (moved, hidden, aligned together): one write, one undo step */
  const editStageOverrides = React.useCallback(async (list: ReadonlyArray<{ element: StageElement; patch: OverrideGeometry | null }>): Promise<string | null> => {
    const riders: Awaited<ReturnType<FilmStageControl['riders']>>[] = [];
    for (const { element, patch } of list) riders.push(await stageControl.current?.riders(element, patch) ?? []);
    /* read after the waits, as for one layer (editStageOverride) */
    const doc = filmRef.current as unknown as FilmDoc | null;
    if (!doc || !list.length) return t('plugin.cut.timeline.editFail');
    const byClip = new Map<string, ReturnType<typeof nextOverrides>>();
    for (const [i, { element, patch }] of list.entries()) {
      const found = pageClipOf(doc, element);
      const target = layerTarget(element);
      if (!found || !target) continue;
      const prev = byClip.has(found.loc) ? byClip.get(found.loc) ?? undefined : found.clip.overrides;
      let next = nextOverrides(prev, target, patch);
      for (const r of riders[i]!) next = nextOverrides(next ?? undefined, { at: r.at, ...(r.n != null ? { n: r.n } : {}) }, r.patch);
      byClip.set(found.loc, next);
    }
    if (!byClip.size) return t('plugin.cut.timeline.editFail');
    return editBlocks([...byClip].map(([loc, value]) => ({ loc, prop: 'overrides', value: value as unknown as Record<string, unknown> | null })));
  }, [editBlocks, t]);
  /* layers deleted (lib/layer-delete): in each clip a `display: none` entry for each, and every change or property
     that pointed only at them, or inside them, gone too (the stage tells which); one write, one undo step */
  const deleteLayers = React.useCallback(async (elements: readonly StageElement[]): Promise<string | null> => {
    type Clip = NonNullable<ReturnType<typeof pageClipOf>>['clip'];
    /* the layers by the clip they are in (its place in film.html) */
    const byClip = (doc: FilmDoc) => {
      const out = new Map<string, { clip: Clip; targets: OverrideTarget[] }>();
      for (const element of elements) {
        const found = pageClipOf(doc, element);
        const target = layerTarget(element);
        if (!found || !target) continue;
        const entry = out.get(found.loc) ?? { clip: found.clip, targets: [] };
        entry.targets.push(target);
        out.set(found.loc, entry);
      }
      return out;
    };
    const keyOf = (at: OverrideTarget) => JSON.stringify([at.at, at.n ?? null]);
    const asked = filmRef.current ? byClip(filmRef.current as unknown as FilmDoc) : null;
    if (!asked?.size) return t('plugin.cut.timeline.editFail');
    /* per clip, where its changes and properties point that is only at the deleted layers or inside them */
    const gone = new Map<string, Set<string>>();
    for (const { clip, targets } of asked.values()) {
      const pointers = pointersOf(clip.overrides, propsOf(clip));
      const all = [...pointers.overrides, ...pointers.props].filter((at): at is OverrideTarget => at != null);
      const answer = await preview.current?.stage?.<boolean[]>('within', { clip: clip.id, of: targets, targets: all }) ?? [];
      gone.set(clip.id, new Set(all.filter((_, i) => answer[i] === true).map(keyOf)));
    }
    /* the film read again after asking: an edit kept meanwhile is not written over */
    const doc = filmRef.current as unknown as FilmDoc | null;
    const now = doc ? byClip(doc) : null;
    if (!now?.size) return t('plugin.cut.timeline.editFail');
    const edits: ClipEdit[] = [];
    for (const [loc, { clip, targets }] of now) {
      const out = gone.get(clip.id) ?? new Set<string>();
      const isGone = (at: OverrideTarget | null) => Boolean(at && out.has(keyOf(at)));
      const props = propsOf(clip);
      const pointers = pointersOf(clip.overrides, props);
      const overrides = withDeleted(clip.overrides, targets, pointers.overrides.map(isGone));
      edits.push({ loc, prop: 'overrides', value: overrides as unknown as Record<string, unknown> | null });
      const kept = propsWithoutDeleted(props, pointers.props.map(isGone));
      if (kept.length !== props.length) edits.push({ loc, prop: 'props', value: propsAttr(kept) });
    }
    const failed = await editBlocks(edits);
    /* refused (a locked track), what is in hand stays in hand */
    if (!failed) {
      setStageElement((el) => (el && elements.some((x) => x.loc === el.loc && x.clipId === el.clipId) ? null : el));
      stageControl.current?.letGo(elements);
    }
    return failed;
  }, [editBlocks, t]);
  const editStageStyle = React.useCallback(async (loc: string, patch: StageElementStyle): Promise<string | null> => {
    const held = stageElementRef.current;
    if (!held?.clipLoc) return t('plugin.cut.timeline.editFail');
    const clean: Record<string, string | number | null> = {};
    for (const [key, v] of Object.entries(patch)) clean[key] = v ?? null;
    /* kept with what holds the other layers where they are (a wider font would push the words beside it on) */
    const hold = await stageControl.current?.holdStyle(held, clean) ?? {};
    const message = await editStageOverrideRef.current(held, { style: { ...clean, ...hold } } as OverrideGeometry);
    if (!message) setStageElement((cur) => (cur && (cur.loc === loc || cur.loc?.split('#')[0] === loc) ? { ...cur, style: { ...cur.style, ...patch } } : cur));
    return message;
  }, [t]);
  /* "All like it": the style for every layer of its tag and classes, in each page clip that may have one
     (lib/similar-layers), read from the pages' own files */
  const similarClips = React.useCallback(async (element: StageElement): Promise<{ doc: FilmDoc; holds: Set<string> } | null> => {
    const doc = filmRef.current as unknown as FilmDoc | null;
    if (!doc || !element.similar) return null;
    const srcs = [...new Set(pageClips(doc).map((c) => c.src))];
    const sources = await Promise.all(srcs.map((src) => fetch(`${folder}${src.split('/').map(encodeURIComponent).join('/')}`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.text() : ''), () => '')));
    return { doc, holds: new Set(srcs.filter((_, i) => pageMayHave(sources[i]!, element.similar!))) };
  }, [folder]);
  const countSimilar = React.useCallback(async (element: StageElement): Promise<number> => {
    const found = await similarClips(element);
    const own = found ? pageClipOf(found.doc, element)?.loc : undefined;
    return found ? pageClips(found.doc).filter((c) => c.loc === own || found.holds.has(c.src)).length : 0;
  }, [similarClips]);
  const editStageStyleSimilar = React.useCallback(async (element: StageElement, patch: StageElementStyle): Promise<string | null> => {
    const found = await similarClips(element);
    const own = found ? pageClipOf(found.doc, element) : null;
    if (!found || !own || !element.similar) return t('plugin.cut.timeline.editFail');
    const clean: Record<string, string | number | null> = {};
    for (const [key, v] of Object.entries(patch)) clean[key] = v ?? null;
    const edits = similarEdits(found.doc, element.similar, clean, (src) => found.holds.has(src), own.loc);
    const message = await editBlocks(edits.map((e) => ({ loc: e.loc, prop: 'overrides', value: e.value as unknown as Record<string, unknown> | null })));
    if (!message) setStageElement((cur) => (cur && cur.loc === element.loc ? { ...cur, style: { ...cur.style, ...patch } } : cur));
    return message;
  }, [similarClips, editBlocks, t]);
  const previewStageStyle = React.useCallback((_loc: string, patch: StageElementStyle) => {
    const held = stageElementRef.current;
    if (held) stageControl.current?.previewStyle(held, patch);
  }, []);
  const previewStageText = React.useCallback((_loc: string, v: string) => {
    const held = stageElementRef.current;
    if (held) stageControl.current?.previewText(held, v);
  }, []);
  /* `on`: the element typed in, when it is known (typing in place); the inspector edits the one it shows. A double-click
     selects and types at once, so the element held may still be the one before: written to that, the edit failed */
  /* kept with what holds the other layers where they are (more words would push those beside them on): `hold`, worked
     out as the words were typed in place, else asked for now */
  const editStageText = React.useCallback(async (e: StageTextEdit, on?: StageElement, typedHold?: Record<string, string | null>): Promise<StageEditFailure | null> => {
    const held = on ?? stageElementRef.current;
    if (!held?.clipLoc) return { error: t('plugin.cut.timeline.editFail') };
    const hold = typedHold ?? await stageControl.current?.holdStyle(held, {}, e.value) ?? {};
    stageControl.current?.previewText(held, e.value);
    const failed = await editStageOverrideRef.current(held, { text: e.value, ...(Object.keys(hold).length ? { style: hold } : {}) } as OverrideGeometry);
    if (failed) { stageControl.current?.previewText(held, e.expect); return { error: failed }; }
    setStageElement((el) => (el?.text?.loc === e.loc ? { ...el, text: { ...el.text, value: e.value }, label: e.value.slice(0, 40) } : el));
    return null;
  }, [t]);
  const previewStageOverride = React.useCallback((_loc: string, g: NodeOverride, pivot?: OverridePivot) => {
    const held = stageElementRef.current;
    if (held) void stageControl.current?.previewOverride(held, g as OverrideGeometry, pivot);
  }, []);
  const transformStageLayer = React.useCallback(
    (element: StageElement, g: LayerGeometry) => editStageOverride(element, { t: g.t, s: compactScale(g.s[0], g.s[1]), r: g.r }),
    [editStageOverride],
  );
  const transformStageLayers = React.useCallback((list: ReadonlyArray<{ element: StageElement; g: LayerGeometry }>) => {
    void editStageOverrides(list.map(({ element, g }) => ({ element, patch: { t: g.t, s: compactScale(g.s[0], g.s[1]), r: g.r } })))
      .then((failed) => { if (failed) toast.show(failed); });
  }, [editStageOverrides, toast]);
  const editStageTextInline = React.useCallback(async (element: StageElement, v: string, hold?: Record<string, string | null>) => {
    const text = element.text;
    if (!text) return t('plugin.cut.timeline.editFail');
    const failed = await editStageText({ loc: text.loc, value: v, expect: text.value }, element, hold ?? {});
    if (failed) {
      setInlineTextFailure((cur) => ({ loc: text.loc, value: v, failure: failed, seq: (cur?.seq ?? 0) + 1 }));
      return failed.error;
    }
    setInlineTextFailure(null);
    setStageElement((el) => (el?.loc === element.loc && el.text ? { ...el, text: { ...el.text, value: v } } : el));
    return null;
  }, [editStageText, t]);
  const editClipsFromStage = React.useCallback(async (edits: StageClipEdit[]) => {
    /* one piece of a shot is on the picture at a time: what is done to it there is done to the shot */
    const asked = new Set(edits.map((e) => `${e.loc} ${e.prop}`));
    const failed = await editBlocks(edits.flatMap((e) => [e, ...shotAt(e.loc).flatMap((b) => (b.loc && !asked.has(`${b.loc} ${e.prop}`) ? [pieceEdit(filmRef.current, e, b.loc)] : []))]) as unknown as ClipEdit[]);
    if (failed) toast.show(failed);
    return failed;
  }, [editBlocks, shotAt, toast]);
  /* layers selected on the picture from here (several: together); `toggle`, each added or taken away, as a Shift-click */
  const selectStageLayers = React.useCallback((layers: FilmStageSelectRequest['layers'], toggle = false) => {
    setStageSelectRequest((cur) => ({ layers, ...(toggle ? { toggle } : {}), seq: (cur?.seq ?? 0) + 1 }));
  }, []);
  const selectStageParent = React.useCallback((loc: string, clipLoc?: string) => {
    selectStageLayers([{ loc, ...(clipLoc ? { clipLoc } : {}) }]);
  }, [selectStageLayers]);
  const selectStageClip = React.useCallback((clipLoc: string, toggle = false) => {
    /* a caption's row in Layers: its cue picked, as a click on it on the picture does */
    const cue = cueOf(clipLoc);
    if (cue) { setCaptionSelection({ src: cue.src, ids: new Set([cue.id]) }); showCaptionLook(); return; }
    setStageElement(null);
    setSelectedLocs(withPieces([clipLoc]), toggle);
  }, [setSelectedLocs, showCaptionLook, withPieces]);
  /* a marquee on the picture around several clips: the timeline selects them */
  const selectStageClips = React.useCallback((locs: readonly string[]) => { setStageElement(null); setSelectedLocs(withPieces(locs)); }, [setSelectedLocs, withPieces]);
  /* ── the Layers panel: its rows select on the picture, outline there, hide, lock and restack (overrides) ── */
  const [pointedLayer, setPointedLayer] = React.useState<{ clipId: string; loc: string } | null>(null);
  /* its rows selected: each layer of a group in hand, else the one layer */
  const layersSelected = React.useMemo((): { clipId?: string; loc: string | null }[] => {
    if (groupKey) return (JSON.parse(groupKey) as [string, string | null][]).map(([clipId, loc]) => ({ clipId, loc }));
    return stageElement && stageElement.kind !== 'clip' ? [{ ...(stageElement.clipId ? { clipId: stageElement.clipId } : {}), loc: stageElement.loc }] : [];
  }, [groupKey, stageElement]);
  /* the captions shown at the playhead, which the picture's stage does not list: each by its caption track's place */
  const layerCaptions = React.useMemo(() => timelineTracks.flatMap((tr) => (tr.captions && !tr.hidden && tr.docIndex != null
    ? tr.blocks.flatMap((b) => (b.cue && b.clipId && b.startMs <= timeMs && timeMs < b.endMs
      ? [{ clip: b.clipId, track: tr.docIndex!, selected: Boolean(cuePick?.src === b.cue.src && cuePick.ids.has(b.cue.id)) }] : []))
    : [])), [timelineTracks, timeMs, cuePick]);
  const askStage = React.useCallback(<T,>(op: string, args: object = {}): Promise<T | null> => (
    preview.current?.stage?.<T>(op, args) ?? Promise.resolve(null)
  ), []);
  const layerClipOf = React.useCallback((clipId: string) => {
    const b = blocksRef.current.find((x) => x.clipId === clipId);
    /* a thing of the library: one row, as it is one thing on the picture */
    /* a thing of the library by its name there (every emoji's page is emoji.html) */
    const item = b ? libraryItemOfClip(b.src) : null;
    return b ? {
      label: item && !b.named ? nameOf(item.name, language) : b.title, kind: b.kind, ...(b.loc ? { loc: b.loc } : {}), ...(b.src ? { src: b.src } : {}),
      ...(isLibraryClip(b.src) ? { whole: true } : {}), ...(b.words != null ? { words: true } : {}),
    } : null;
  }, [language]);
  const selectLayerRows = React.useCallback((rows: readonly LayerSelection[]) => {
    const layers: FilmStageSelectRequest['layers'][number][] = [];
    const clipLocs: string[] = [];
    for (const { clipId, loc } of rows) {
      const clipLoc = blocksRef.current.find((b) => b.clipId === clipId)?.loc;
      if (!clipLoc) continue;
      if (loc == null) clipLocs.push(clipLoc);
      else layers.push({ loc, clipLoc });
    }
    setStageSelectRequest((cur) => ({ layers, clipLocs, seq: (cur?.seq ?? 0) + 1 }));
  }, []);
  const layerElement = (clipId: string, at: string, n: number | undefined, label: string): StageElement => (
    { kind: 'box', loc: n ? `${at}#${n}` : at, label, clipId, ...(n ? { instance: n } : {}) }
  );
  const toggleLayerRow = React.useCallback((clipId: string, row: LayerRow, what: 'hidden' | 'locked') => {
    const at = row.instance ? row.loc.slice(0, -`#${row.instance}`.length) : row.loc;
    const patch = what === 'hidden' ? { style: { visibility: row.hidden ? null : 'hidden' } } : { lock: !row.locked };
    void editStageOverrides([{ element: layerElement(clipId, at, row.instance, row.label), patch: patch as OverrideGeometry }]).then((f) => { if (f) toast.show(f); });
  }, [editStageOverrides, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  const deleteLayerRow = React.useCallback((clipId: string, row: LayerRow) => {
    const at = row.instance ? row.loc.slice(0, -`#${row.instance}`.length) : row.loc;
    /* its outline on the picture goes with it */
    setPointedLayer(null);
    void deleteLayers([layerElement(clipId, at, row.instance, row.label)]).then((f) => { if (f) toast.show(f); });
  }, [deleteLayers, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a Layers row's right-click: the picture's own menu, its layer (or clip) taken in hand there first */
  const openLayerMenu = React.useCallback((target: { clipId: string; loc?: string }, at: { x: number; y: number }) => {
    /* a caption has no menu on the picture: the right-click picks it */
    if (isCueClip(target.clipId)) { selectStageClip(target.clipId); return; }
    const clipLoc = blocksRef.current.find((b) => b.clipId === target.clipId)?.loc;
    if (clipLoc) stageControl.current?.openMenu({ clipLoc, ...(target.loc != null ? { loc: target.loc } : {}) }, at);
  }, [selectStageClip]);
  const restackLayers = React.useCallback((clipId: string, edits: StageArrangeResult['edits']) => {
    void editStageOverrides(edits.map(({ target, style }) => ({ element: layerElement(clipId, target.at, target.n, target.at), patch: { style } as OverrideGeometry })))
      .then((f) => { if (f) toast.show(f); });
  }, [editStageOverrides, toast]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a clip that has keyframes shows them on its bar, cutting it or animating it: what moves is in sight */
  const withKeyMarks = React.useCallback((b: TimelineBlock): TimelineBlock => {
    if (!b.clipId || (b.kind !== 'mg' && b.kind !== 'video')) return b;
    const clip = filmClipById.get(b.clipId);
    const own = keyTimesMs(motionOfBlock(b), 0, b.endMs - b.startMs);
    const vars = clip ? Object.values(readVarMotion(clip.id, clip.overrides as readonly FilmOverride[] | undefined, film.film?.keyframes)).flatMap((v) => v.keys.map((k) => Math.round(k.t * 1000))) : [];
    const keysMs = [...new Set([...own, ...vars])].filter((ms) => ms >= 0 && ms <= b.endMs - b.startMs).sort((x, y) => x - y);
    return keysMs.length ? { ...b, keysMs } : b;
  }, [film.film, filmClipById, motionOfBlock]);
  /* a clip that is another timeline: its mark's word on the timeline */
  const nestedWord = React.useCallback((b: TimelineBlock) => (nestedTimelineOf(b.src) ? t('plugin.cut.timelines.nestedClip') : null), [nestedTimelineOf, t]);
  /* a clip that is another timeline is called by that timeline's name (its file is film.html) */
  const withTimelineName = React.useCallback((b: TimelineBlock): TimelineBlock => {
    const timeline = nestedTimelineOf(b.src);
    return timeline ? { ...b, title: timelineLabel(t, timeline) } : b;
  }, [nestedTimelineOf, t]);
  const editTracks = React.useMemo(() => shownTracks.map((tr) => (tr.blocks.some((b) => b.clipId) ? { ...tr, blocks: tr.blocks.map((b) => withTimelineName(withKeyMarks(b))) } : tr)), [shownTracks, withKeyMarks, withTimelineName]);
  /* what is tried from the Library laid on them: drawn, never edited */
  const laidTracks = React.useMemo(() => cutHand.laid(editTracks), [cutHand, editTracks]);
  // The ledger can confirm an enable before the queued film refresh supplies its URL.
  // Keep the bypassed slot visible until that URL arrives, never after removal or a split.
  const previousFilters = React.useRef(colorFilterState.entries);
  const visibleFilters = React.useMemo(() => {
    const current = colorFilterState.entries;
    let result = current;
    for (const entry of Object.values(previousFilters.current)) {
      const next = current[entry.filterId];
      if (!next || !entry.disabledClipIds?.length) continue;
      const waiting = entry.disabledClipIds.filter(id => next.scopeClipIds.includes(id) && !next.disabledClipIds.includes(id)
        && colorFilterClipChains.has(id) && !colorFilterClipChains.get(id)!.includes(next.layerPath));
      if (!waiting.length) continue;
      if (result === current) result = { ...current };
      result[next.filterId] = { ...next, disabledClipIds: [...next.disabledClipIds, ...waiting] };
    }
    return result;
  }, [colorFilterState.entries, colorFilterClipChains]);
  React.useLayoutEffect(() => { previousFilters.current = visibleFilters; }, [visibleFilters]);
  const selectedLayer = inspectorContent === 'color-layer' ? film.film?.colorLayers?.find(l => l.id === colorLayerId) : undefined;
  const selectLayer = React.useCallback((id: string | null) => {
    setColorLayerId(id);
    setInspectorContent(id ? 'color-layer' : 'selection');
    if (id) {
      setSelectedKeys([]);
      setPickedTransition(null);
      setStageElement(null);
      setInspectorOpen(true);
    }
  }, [setSelectedKeys, setInspectorOpen]);
  const gradeFrame = React.useRef<number | null>(null);
  const cancelGradeFrame = React.useCallback(() => {
    if (gradeFrame.current != null) cancelAnimationFrame(gradeFrame.current);
    gradeFrame.current = null;
  }, []);
  React.useEffect(() => cancelGradeFrame, [cancelGradeFrame]);
  const previewLayer = React.useCallback((draft: ColorLayer | null) => {
    cancelGradeFrame();
    gradeFrame.current = requestAnimationFrame(() => {
      gradeFrame.current = null;
      const film = filmRef.current;
      if (film) preview.current?.update(draft ? { ...film, colorLayers: film.colorLayers?.map(l => l.id === draft.id ? draft : l) } : film);
    });
  }, [cancelGradeFrame]);
  const timedColors = React.useMemo<TimedColors>(() => {
    const layers = film.film?.colorLayers ?? [];
    return {
      layers, rows: colorRows, selected: selectedLayer?.id, select: selectLayer, preview: previewLayer,
      add() {
        const endMs = Math.round(totalMs);
        if (endMs <= 0) return;
        const id = crypto.randomUUID();
        void edit([{ op: 'color-layer', id, from: null, to: { id, startMs: 0, endMs, steps: [] } }], 'plugin.cut.history.stepColor');
        selectLayer(id);
      },
      async save(from, to) {
        cancelGradeFrame();
        const why = await edit([{ op: 'color-layer', id: from.id, from, to }], 'plugin.cut.history.stepColor');
        if (why) previewLayer(null);
      },
    };
  }, [film.film?.colorLayers, colorRows, selectedLayer?.id, selectLayer, previewLayer, totalMs, edit, cancelGradeFrame]);
  const colorFilterTrack = React.useMemo<ColorFilterTrackView>(() => ({
    entries: visibleFilters,
    clipChains: colorFilterClipChains,
    actions: colorFilterActions,
    timed: timedColors,
    inspectShot() { setInspectorContent('selection'); setInspectorOpen(true); openSection('color-layers'); },
  }), [visibleFilters, colorFilterClipChains, colorFilterActions, timedColors, setInspectorOpen]);
  // One film-wide strip. Its visual host has no ownership of the layers.
  const tracksForTimeline = React.useMemo<TimelineTrack[]>(() => {
    const host = laidTracks.find(colorStripHost);
    return laidTracks.map(track => track === host ? { ...track, colorStripH } : track);
  }, [laidTracks, colorStripH]);
  const previewClip = React.useCallback((clipLoc: string, patch: Partial<MgTransform> | null) => clipPreviewRef.current?.(clipLoc, patch), []);
  const previewLook = React.useCallback((clipLoc: string, css: string | null) => lookPreviewRef.current?.(clipLoc, css), []);
  /* a video clip's color (inspector-color): shown on the picture as dragged, baked there from the files as changed;
     written as the files and film.html's styles in one undo step, the draft kept on the picture until that is drawn */
  const sampleFrame = React.useCallback<NonNullable<ColorHost['sampleFrame']>>(async (clipId, maxSide = 384, purpose = 'final') => {
    const block = blocksRef.current.find((b) => b.clipId === clipId);
    const time = pictureAt(player.current.time()), ms = time * 1000;
    if (!block || ms < block.startMs || ms >= block.endMs) return null;
    const line = clock.line?.();
    const sample = await preview.current?.stage?.('sampleColorFrame', { id: clipId, time, maxSide, purpose }) as FrameSample | null;
    if (!sample || sample.clipId !== clipId || sample.purpose !== purpose || sample.time !== time ||
        !selectedKeysRef.current.includes(clipId) || !blocksRef.current.some(b => b.clipId === clipId && b.src === block.src)) return null;
    // A running clock advances normally. A seek, pause or different playback anchor invalidates the request.
    if (line ? !samePlaybackLine(line, clock.line?.()) : player.current.playing || pictureAt(player.current.time()) !== time) return null;
    if (!line && sample.currentTime != null &&
        Math.abs(sample.currentTime * 1000 - sourceMsAt(block, ms - block.startMs)) > 1000 / exactRate(projectFps)) return null;
    return sample;
  }, [clock, pictureAt, projectFps]);
  const colorHost = React.useMemo<ColorHost>(() => ({
    projectId, lutEntries: visibleFilters, shotFilters: colorFilterTrack,
    compare, assist,
    preview(write, ids) {
      for (const id of ids) void preview.current?.stage?.('grade', { id, draft: write ? draftOf(write, id) : null });
      assist.bumpGrade();
    },
    scope: async (id, since) => (await preview.current?.stage?.('scope', { id, since })) ?? null,
    view(ids, layer) { for (const id of ids) void preview.current?.stage?.('colorView', { id, layer }); },
    /* of several, the one furthest from done */
    async people(ids, retry) {
      const all = (await Promise.all(ids.map((id) => preview.current?.stage?.<PeopleState>('colorPeople', { id, retry })))).flatMap((one) => (one ? [one] : []));
      return (['error', 'loading', 'processing', 'ready', 'idle'] as const).map((phase) => all.find((one) => one.phase === phase)).find(Boolean) ?? null;
    },
    still(id) {
      const src = blocksRef.current.find((b) => b.clipId === id)?.src;
      return Boolean(src && filmSrcIsStill(src));
    },
    commit: (asked, label, along) => filmHold((async () => {
      /* the clips in hand change, not one cut from them or copied of them that still wears their file */
      const all = (filmRef.current?.tracks ?? []).flatMap((tr) => tr.clips.map((c) => ({ id: c.id, style: c.style })));
      const write = await prepareColorWrite(asked, all, paths => readColorTexts(projectId, paths));
      const its = new Set([...asked.styles, ...asked.motions ?? []].map((w) => w.id)), drawn = new Set([...its, ...write.styles.map((w) => w.id)]);
      const check = () => {
        const tracks = filmRef.current?.tracks ?? [];
        if (tracks.some((tr) => tr.locked && tr.clips.some((c) => its.has(c.id)))) return t('plugin.cut.timeline.trackLocked');
        const clips = tracks.flatMap((tr) => tr.clips);
        if (!canWriteColorFiles(write, clips, id => {
          const clip = clips.find(c => c.id === id);
          return clip ? readMotion(clip, filmRef.current?.keyframes) : {};
        })) return t('plugin.cut.inspector.lutClipChanged');
        return clips;
      };
      const before = check();
      if (typeof before === 'string') return before;
      const record = filmReceipt(projectId);
      const interrupted = !along && !write.motions?.length ? write.styles.filter((w) => (before.find((c) => c.id === w.id)?.style ?? null) !== w.style)
        .map((w) => ({ clip: w.id, before: before.find((c) => c.id === w.id)?.style ?? null, value: w.style })) : [];
      const pending = interrupted.length ? beginColorWrite(projectId, film.rev, label, write, interrupted) : null;
      try {
        const step = await writeColorFiles(projectId, write.files, write.base);
        if (typeof step === 'string') return step;
        const clips = check();
        if (typeof clips === 'string') return step.rollback(clips);
        /* a clip's style before its keyframes, which are written into it */
        const changed = [
          ...write.styles.filter((w) => (clips.find((c) => c.id === w.id)?.style ?? null) !== w.style).map((w) => ({ clip: w.id, prop: 'style' as const, value: w.style as unknown })),
          ...(write.motions ?? []).filter((w) => clips.some((c) => c.id === w.id)).map((w) => ({ clip: w.id, prop: 'motion' as const, value: (Object.keys(w.motion).length ? w.motion : null) as unknown })),
        ];
        const ops: Op[] = along ? along(changed) : changed.length ? [{ op: 'props', edits: changed as never }] : [];
        const failed = ops.length ? await edit(ops, label, false, step) : (filmRecord(label ?? 'plugin.cut.history.stepEdit', step), null);
        if (failed) return step.rollback(failed);
        record?.((session) => session.grade([...its], write.files));
        for (const id of drawn) void preview.current?.stage?.('grade', { id, draft: { written: true } });
        assist.bumpGrade();
        void recordPanelColorProvenance(projectId, write, label);
        return null;
      } finally {
        if (interrupted.length) endColorWrite(pending, projectId);
      }
    })()),
    motion(id) {
      const clip = filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id);
      return clip ? readMotion(clip as { id: string; style?: string }, filmRef.current?.keyframes) : {};
    },
    at(id) {
      const block = blocksRef.current.find((b) => b.clipId === id);
      return block && timeRef.current >= block.startMs && timeRef.current <= block.endMs ? (timeRef.current - block.startMs) / 1000 : null;
    },
    /* every video and still of the film: what the inspector's "Apply to all" copies a grade to, or what is behind one */
    clips() {
      return (filmRef.current?.tracks ?? []).flatMap((track) => (track.captions || track.locked ? [] : track.clips.flatMap((c) => (
        filmClipKind(c) === 'video' ? [{ id: c.id, style: c.style }] : []))));
    },
    picture: pictureOfClips,
    /* a video near its start, in its middle and near its end; a still is one picture */
    moments(id) {
      const block = blocksRef.current.find((b) => b.clipId === id), path = block?.src?.split('#')[0];
      if (!block || !path) return [];
      const still = pictureOf(block);
      if (PICTURE_FILE.test(path)) return still ? [still] : [];
      const length = block.endMs - block.startMs;
      return [0.15, 0.5, 0.85].map((k) => `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(path)}&ms=${Math.round(sourceMsAt(block, length * k))}&w=240`);
    },
    match: { reference, setReference, paired, setPaired },
    playhead: playheadHost,
    async captureFrame(clipId, purpose = 'reference') {
      try {
        const sample = await sampleFrame(clipId, 768, purpose);
        return sample ? frameCanvas(sample) : null;
      } catch { return null; }
    },
    sampleFrame,
    others(ids) {
      return (filmRef.current?.tracks ?? []).flatMap((track) => (track.captions ? [] : track.clips.flatMap((c) => (
        filmClipKind(c) === 'video' && !ids.includes(c.id) ? [{ clip: { id: c.id, style: c.style }, name: blocksRef.current.find((b) => b.clipId === c.id)?.title ?? c.id }] : []))));
    },
  }), [projectId, film.rev, visibleFilters, colorFilterTrack, compare, assist, edit, filmRecord, filmHold, t, workModes, showWorkbench, pictureOf, pictureOfClips, reference, paired, playheadHost, sampleFrame]);
  const recoveredColorWrite = React.useRef<string | null>(null);
  React.useEffect(() => {
    const pending = readColorWriteRecovery(projectId);
    if (!pending || colorWriteIsActive(projectId) || !film.film || !film.rev || recoveredColorWrite.current === pending.id) return;
    recoveredColorWrite.current = pending.id;
    void filmHold(resumeColorWrite(pending, { rev: film.rev, tracks: film.film.tracks }, async (edits, step) => {
      const rev = await film.savedRevision();
      const tracks = filmRef.current?.tracks ?? [];
      if (rev !== pending.rev || pending.edits.some(({ clip, before }) => (tracks.flatMap((track) => track.clips).find((one) => one.id === clip)?.style ?? null) !== before)) {
        return 'The timeline changed while the interrupted color save was being recovered.';
      }
      const why = await edit([{ op: 'props', edits: edits as never }], pending.label, false, step ?? undefined);
      return why ?? confirmColorBinding(projectId, edits);
    })).then((result) => {
      const zh = cutLanguage.startsWith('zh');
      if (result.state === 'recovered') {
        film.refresh();
        showToast(zh ? gradeZh.recovered : 'Recovered the interrupted color save.');
      } else if (result.state === 'blocked' || result.state === 'failed') {
        showToast(result.state === 'blocked'
          ? (zh ? gradeZh.laterChanges : 'The interrupted color save was not applied over later changes. Please review the grade.')
          : (zh ? gradeZh.recoveryFailed : 'The interrupted color save could not be recovered. Please review and save it again.'));
      }
    });
  }, [projectId, film.film, film.rev, film.refresh, film.savedRevision, filmHold, edit, showToast, cutLanguage]);
  /* the ticked attributes of the copy put onto the clips in hand, as one step: how fast they play first (what follows on
     their tracks may move), then all that is written into each, its color last, with its files */
  const doPasteAttrs = React.useCallback(async (groups: ReadonlySet<AttrGroup>) => {
    setAttrTargets(null);
    const attrs = copiedAttrs;
    const onto = blocksRef.current.flatMap((b) => {
      const clip = b.clipId && b.loc && !b.cue && attrTargets?.has(b.clipId) && b.clipId !== attrs?.from ? filmClipOf(b.clipId) : null;
      return clip ? [{ block: b, loc: b.loc!, clip }] : [];
    });
    if (!attrs || !onto.length) return;
    if (lockedEdits(onto.map(({ loc }): ClipEdit => ({ loc, prop: 'style', value: null })), filmRef.current).length) { toast.show(t('plugin.cut.timeline.trackLocked')); return; }
    const pace = groups.has('speed') ? attrs.speed : null;
    const paced = pace ? manySpeedOf(onto.map((o) => o.block))?.plan(pace.speed, pace.points ?? undefined) ?? null : null;
    /* too slow for the room there is: the rest is pasted, and why this is not is said */
    if (paced?.slowest != null) toast.show(t('plugin.cut.inspector.speedTooSlow').replace('{n}', String(paced.slowest)));
    const retimed = paced?.slowest == null && Boolean(paced?.ops.length);
    const targets = onto.map(({ block: b, loc, clip }) => ({
      loc, clip, lengthS: ((b.endMs - b.startMs) / 1000) * (retimed && canChangeSpeed(b) ? (b.speed ?? 1) / pace!.speed : 1),
      motion: readMotion(clip, filmRef.current?.keyframes),
    }));
    const idOf = new Map(targets.map((x) => [x.loc, x.clip.id]));
    const edits = pasteAttrs(attrs, groups, targets).map((e) => ({ clip: idOf.get(e.loc)!, prop: e.prop, value: e.value }));
    const keyframes = groups.has('motion') ? motionKeyframes(attrs) : {};
    const step = (props: readonly { clip: string; prop: string; value: unknown }[]): Op[] => [
      ...(retimed ? paced!.ops : []),
      ...(props.length && Object.keys(keyframes).length ? [{ op: 'keyframes', set: keyframes } as Op] : []),
      ...(props.length ? [{ op: 'props', edits: props as never } as Op] : []),
    ];
    const label = 'plugin.cut.history.stepPasteAttrs';
    const shots = groups.has('color') && attrs.color && attrs.shot ? targets.filter((x) => isShot(x.clip)).map((x) => x.clip) : [];
    let failed: string | null = null;
    try {
      if (!shots.length) {
        const ops = step(edits);
        failed = ops.length ? await edit(ops, label) : null;
      } else {
        const before = shots.map(({ id, style }) => ({ id, style }));
        const source = copiedColorRef.current;
        const [snapshot, text] = await Promise.all([source?.text, readColorTexts(projectId, before.flatMap(lookPaths))]);
        const copied = source && snapshot && attrs.color?.graded ? lookOf(source.clip, snapshot) : null;
        const look = copied ?? { layer: null, after: [], finish: Object.fromEntries(Object.entries(attrs.color!.finish).flatMap(([k, v]) => (v ? [[k, v]] : []))) };
        const styled = new Map(edits.filter((e) => e.prop === 'style').map((e) => [e.clip, e.value as string | null]));
        const clips = before.map((c) => ({ id: c.id, style: (styled.has(c.id) ? styled.get(c.id) : c.style) ?? undefined }));
        const write = lookWrite(clips, look, text, STANDARD, before);
        const of = new Set(shots.map((c) => c.id));
        /* a clip's style before its keyframes, which are written into it */
        failed = await colorHost.commit(write, label, (styles) => step([
          ...edits.filter((e) => e.prop === 'box'), ...edits.filter((e) => e.prop === 'style' && !of.has(e.clip)), ...styles, ...edits.filter((e) => e.prop !== 'box' && e.prop !== 'style'),
        ]));
      }
    } catch (e) { failed = e instanceof Error ? e.message : String(e); }
    if (failed) toast.showError(failed);
  }, [copiedAttrs, attrTargets, filmClipOf, manySpeedOf, edit, colorHost, projectId, toast, t]);
  /* the inspector's Crop: crop mode on the picture, for the video or still in hand there */
  const startStageCrop = React.useCallback(() => { stageControl.current?.startCrop(); }, []);
  const editStageMask = React.useCallback((session: MaskSession | null) => { stageControl.current?.editMask(session); }, []);
  /* the inspector's cutout and retouching: a body control's area on the picture, and what "Apply to all" writes on */
  const effectsHost = React.useMemo<EffectsHost>(() => ({
    editArea: (session) => { stageControl.current?.editArea(session); },
    clips: () => (filmRef.current?.tracks ?? []).flatMap((track, ti) => (track.captions || track.locked ? [] : track.clips.flatMap((c, ci) => (
      !c.sound && filmClipKind(c) === 'video' ? [{ loc: filmDocLoc(ti, ci), css: c.style ?? '' }] : [])))),
  }), []);
  const pageChangesOf = usePageChanges(preview, filmRef);
  /* the project's files as listed now, for the pictures a picture is replaced with (a host outlives a render) */
  const listingRef = React.useRef(listing);
  listingRef.current = listing;
  /* another file in the place of a picture inside a page (an <img>, a box painted with one image): the clip's override,
     the file named from the page's folder, as a picture property writes it */
  const putLayerPicture = React.useCallback((element: StageElement, path: string | null) => {
    const doc = filmRef.current as unknown as FilmDoc | null;
    const found = doc ? pageClipOf(doc, element) : null;
    const picture = element.picture;
    if (!found || !picture) { toast.show(t('plugin.cut.timeline.editFail')); return; }
    const style = pictureStyle(picture.kind, path == null ? null : relativeTo(found.clip.src, path));
    /* a box holding one picture: the file goes on its <img> */
    const target: StageElement = picture.at
      ? { ...element, loc: picture.n ? `${picture.at}#${picture.n}` : picture.at, ...(picture.n ? { instance: picture.n } : { instance: undefined }), override: null }
      : element;
    void editStageOverrideRef.current(target, { style }).then((failed) => {
      if (failed) { toast.show(failed); return; }
      /* the layer in hand shows the picture now on it once the page has it */
      window.setTimeout(() => {
        void stageControl.current?.describe(element).then((fresh) => {
          if (fresh) setStageElement((el) => (el?.loc === element.loc ? { ...el, ...(fresh.picture ? { picture: fresh.picture } : {}) } : el));
        });
      }, 150);
    });
  }, [t]); // eslint-disable-line react-hooks/exhaustive-deps
  /* The stage and timeline reveal the same file. A linked file or folder opens at its original location. */
  const sourceOf = React.useCallback((src: string): SourceActions => {
    const path = src.replace(/^(?:\.\/)+/, '');
    if (!path || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('/')) return {};
    const file = listing?.files.find((f) => f.path === path) ?? listing?.pages.find((f) => f.path === path) ?? listing?.others?.find((f) => f.path === path);
    const link = file?.link ?? Object.entries(rawListing?.links ?? {}).find(([at]) => path === at || path.startsWith(`${at}/`))?.[1];
    return {
      ...(file ? { inMedia: () => showFile(path, true) } : {}),
      ...(!link?.missing ? { inFiles: () => reveal(path, !!link) } : {}),
    };
  }, [listing, rawListing, showFile, reveal]);
  const pictureActions = React.useMemo<StagePictureActions>(() => ({
    source: (src) => {
      const path = pictureProjectPath(src, folder, rawListing?.assets);
      return path ? sourceOf(path) : null;
    },
    pictures: () => (listingRef.current?.files ?? []).filter((f) => PICTURE_FILE.test(f.path)).map((f) => ({ path: f.path, name: f.path.split('/').pop() ?? f.path, url: mediaSourcesRef.current.file(f) })),
    pickFromComputer: () => pickReplacement('picture'),
    put: putLayerPicture,
  }), [pickReplacement, putLayerPicture, sourceOf, folder, rawListing?.assets]);
  /* a page clip's component properties (lib/component-props): its data-props, read and written by its id */
  const clipPropsOf = React.useCallback((clipId: string | undefined): ComponentProp[] => (
    clipId ? propsOf(filmRef.current?.tracks.flatMap((tr) => tr.clips).find((c) => c.id === clipId)) : []
  ), []);
  const writeClipProps = React.useCallback((clipId: string | undefined, next: readonly ComponentProp[]) => {
    const loc = blocksRef.current.find((b) => b.clipId === clipId)?.loc;
    if (!loc) { toast.show(t('plugin.cut.timeline.editFail')); return; }
    void editBlocks([{ loc, prop: 'props', value: propsAttr(next) }]).then((failed) => { if (failed) toast.show(failed); });
  }, [editBlocks, t]); // eslint-disable-line react-hooks/exhaustive-deps
  /* a layer made a property of its clip (the inspector's ◇), or no longer one */
  const layerProps = React.useMemo<LayerPropsActions>(() => ({
    list: (element) => clipPropsOf(element.clipId),
    save: (element, next) => writeClipProps(element.clipId, next),
  }), [clipPropsOf, writeClipProps]);
  /* a page clip's Properties (components/PropertiesSection): what its page shows read on the picture, previewed there,
     filled in as its overrides by the inspector */
  const propsHostOf = React.useCallback((block: TimelineBlock): PropsHost | null => {
    const clip = block.clipId;
    if (!clip) return null;
    const overridesNow = () => {
      const at = parseFilmDocLoc(blocksRef.current.find((b) => b.clipId === clip)?.loc ?? '');
      return (at ? filmRef.current?.tracks[at.track]?.clips[at.clip]?.overrides : undefined) as readonly FilmOverride[] | undefined;
    };
    /* a line of words: a look previewed refits its box as it goes (FilmStageControl fitText), the last one asked shown */
    const text = isTextClip(block.src);
    const fitted = latestOnly((next: readonly unknown[] | null) => {
      const loc = blocksRef.current.find((b) => b.clipId === clip)?.loc;
      return loc ? stageControl.current?.fitText(loc, next) : undefined;
    });
    return {
      id: clip,
      read: () => askStage<TemplateControls>('controls', { clip }),
      props: () => clipPropsOf(clip),
      setProps: (next) => writeClipProps(clip, next),
      overrides: overridesNow,
      preview: (target, patch) => {
        if (text && target.at === ':root' && !target.n) {
          fitted.ask(patch?.style ? withVars(overridesNow(), patch.style) : null);
          return;
        }
        void (patch ? askStage('tweak', { clip, at: target.at, ...(target.n ? { n: target.n } : {}), patch }) : askStage('release', { clip }));
      },
      ...(text ? {
        fits: true,
        settle: fitted.drop,
        previewOverrides: fitted.ask,
        playMotion: (slot: 'in' | 'loop' | 'out') => playTextMotion(clip, slot),
        arcs: () => textPageDrawsArcs(projectId, block.src!),
        speak: (words: string) => speakWords({ text: words, atMs: snapToFrame(blocksRef.current.find((b) => b.clipId === clip)?.startMs ?? block.startMs) }),
      } : {}),
      page: block.src ?? '',
      pictures: pictureActions.pictures,
      pickPicture: () => pickReplacement('picture'),
      point: (target) => setPointedLayer(target ? { clipId: clip, loc: target.n ? `${target.at}#${target.n}` : target.at } : null),
    };
  }, [projectId, askStage, pickReplacement, pictureActions, clipPropsOf, writeClipProps, playTextMotion]);
  /* a caption track shown as an edit would make it, its file not written; null: as its file says again. The frames
     around its captions follow */
  const captionFrames = React.useRef<(() => void) | null>(null);
  const previewCaptions = React.useMemo(() => {
    const { ask } = latestOnly(async (draft: { src: string; text: string | null }) => { await askStage('captionDraft', draft); captionFrames.current?.(); });
    return (src: string, text: string | null) => ask({ src, text });
  }, [askStage]);
  /* a clip's own CSS as film.html has it, and the look the player measured (the Inspector's Look section) */
  const lookById = React.useMemo(() => {
    const looks = new Map<string, (typeof spans)[number]['look']>();
    for (const span of spans) if (span.id && !looks.has(span.id)) looks.set(span.id, span.look);
    return looks;
  }, [spans]);
  const clipLookOf = React.useCallback((clipLoc: string) => {
    const at = parseFilmDocLoc(clipLoc);
    const clip = at ? filmRef.current?.tracks[at.track]?.clips[at.clip] : undefined;
    if (!clip) return null;
    return { css: typeof clip.style === 'string' ? clip.style : '', look: lookById.get(clip.id) ?? null, cls: clip.class ?? '' };
  }, [lookById]);
  const openClipExportRef = React.useRef<(clipId: string) => void>(() => {});
  /* the picture's menu is built before Duplicate is: it reaches it through a ref */
  const duplicateRef = React.useRef<(blocks: readonly TimelineBlock[]) => Promise<string | null>>(async () => null);
  /* the whole clip's actions in the picture's menu: the timeline's own */
  const blockAt = (clipLoc: string) => blocksRef.current.find((b) => b.loc === clipLoc) ?? null;
  /* a clip with the clips linked to it, as the timeline acts on them */
  const withLinkedBlocks = (b: TimelineBlock): TimelineBlock[] => {
    if (!b.clipId) return [b];
    const ids = new Set(linkedIds(editModel(), [b.clipId]));
    return blocksRef.current.filter((x) => x === b || (x.clipId != null && ids.has(x.clipId)));
  };
  const stageMenuFor = React.useCallback((el: StageElement, ctx: StageMenuContext) => stageMenu(el, ctx, {
    editOverride: (element, patch) => { void editStageOverrideRef.current(element, patch).then((f) => { if (f) toast.show(f); }); },
    editOverrides: (list) => { void editStageOverrides(list).then((f) => { if (f) toast.show(f); }); },
    deleteLayers: (list) => { void deleteLayers(list).then((f) => { if (f) toast.show(f); }); },
    copyLayers: (list) => { void copyLayers(list).then((f) => { if (f) toast.show(f); }); },
    selectParent: selectStageParent,
    selectClip: selectStageClip,
    notify: (message) => toast.show(message),
    picture: pictureActions,
    clip: {
      source: (clipLoc) => {
        const src = blockAt(clipLoc)?.src;
        return src && filmSrcIsStill(src) ? sourceOf(src) : null;
      },
      isLocked: (clipLoc) => Boolean(timelineTracks.find((tr) => tr.blocks.some((b) => b.loc === clipLoc))?.locked),
      canSplit: (clipLoc) => { const b = blockAt(clipLoc); const now = timeRef.current; return !!b && now > b.startMs + 100 && now < b.endMs - 100; },
      split: (clipLoc) => {
        const b = blockAt(clipLoc);
        const now = timeRef.current;
        const under = b ? withLinkedBlocks(b).filter((x) => now > x.startMs + 100 && now < x.endMs - 100) : [];
        if (under.length) void splitBlocks(under, now).then((f) => { if (f) toast.show(f); });
      },
      copy: (clipLoc) => { const b = blockAt(clipLoc); if (b) copyBlocks(withLinkedBlocks(b)); },
      canPaste: () => clipboard.length > 0 || layerBoardRef.current != null,
      paste: (clipLoc) => {
        if (layerBoardRef.current) { void pasteLayers(clipLoc).then((f) => { if (f) toast.show(f); }); return; }
        const lane = timelineTracks.find((tr) => tr.blocks.some((b) => b.loc === clipLoc))?.lane ?? null;
        void pasteAt({ lane }, timeRef.current).then((f) => { if (f) toast.show(f); });
      },
      /* as ⌘D: right after it on its own track, in the timeline's mode */
      duplicate: (clipLoc) => {
        const b = blockAt(clipLoc);
        if (b?.clipId) void duplicateRef.current(withLinkedBlocks(b));
      },
      bringToFront: (clipLoc) => { const e = stackClipEdit(filmRef.current?.tracks ?? [], clipLoc, 'front'); if (e) void editBlocks([e]); },
      sendToBack: (clipLoc) => { const e = stackClipEdit(filmRef.current?.tracks ?? [], clipLoc, 'back'); if (e) void editBlocks([e]); },
      resetTransform: (clipLoc) => { void editBlocks(withPieces([clipLoc]).map((loc) => ({ loc, prop: 'box', value: null }))); },
      exportClip: (clipId) => openClipExportRef.current(clipId),
      remove: (clipLoc) => { const b = blockAt(clipLoc); if (b) { void removeBlocks(withLinkedBlocks(b)); setStageElement(null); } },
    },
  }, t), [editStageOverrides, selectStageParent, selectStageClip, splitBlocks, copyBlocks, copyLayers, pasteLayers, clipboard, timelineTracks, pasteAt, editBlocks, removeBlocks, t, toast, pictureActions, sourceOf]); // eslint-disable-line react-hooks/exhaustive-deps
  /*
   * "Reference in chat", first on the menus of a clip, a layer and a track, a line under it, when the app around Studio
   * has a chat. The references are made when it is chosen: a layer right-clicked is measured just after its menu
   * opens. ⌘L does the same for what is selected (the clips or the layer right-clicked are), so a clip's and a layer's
   * item says so.
   */
  const referEntry = (refs: () => FilmRef[], withKey = true): ContextMenuEntry[] => {
    const refer = refChat.refer;
    if (!refer) return [];
    return [{
      id: 'refer', label: t('plugin.cut.host.refer'), icon: <MessageSquarePlus size={14} />,
      ...(withKey ? { shortcut: keyHint('refer') } : {}),
      onSelect: () => { for (const ref of refs()) refer(ref); },
    }];
  };
  /** Two groups of menu entries, a line between them when both have some. */
  const menuGroups = (a: readonly ContextMenuEntry[], b: readonly ContextMenuEntry[]): ContextMenuEntry[] => (a.length && b.length ? [...a, { id: `${a[a.length - 1]!.id}-sep`, separator: true }, ...b] : [...a, ...b]);
  /* the picture's menu, and so the Layers panel's (one menu: the row's layer is taken in hand on the picture first);
     several layers in hand are referenced each where it is drawn */
  const stageMenuWithRefer = React.useCallback((el: StageElement, ctx: StageMenuContext): readonly ContextMenuEntry[] => {
    const entries = stageMenuFor(el, ctx);
    const block = el.clipLoc ? blocksRef.current.find((b) => b.loc === el.clipLoc) : null;
    const whole = el.kind === 'clip' || el.isMgOuter;
    const refs = (): FilmRef[] => (ctx.multi
      ? (stageControl.current?.picked() ?? []).flatMap((p) => refOfStagePick(p) ?? [])
      : [whole ? refOfBlock(block!) : refOfLayer(el)]);
    const refer = whole && !block ? [] : referEntry(refs);
    return menuGroups(refer, menuGroups(whole && block ? [...saveEntry([block]), ...presetEntry([block], block)] : [], entries));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageMenuFor, t, keyHint, saveBlocks, savePreset]);
  /* copy and paste attributes, in the clip menu */
  const attrsEntries = (blocks: readonly TimelineBlock[]): ContextMenuEntry[] => [
    { id: 'copy-attrs', label: t('plugin.cut.clipAttrs.copy'), icon: <ClipboardCopy size={14} />, shortcut: keyHint('copy-attrs'), disabled: blocks.length !== 1, onSelect: () => copyAttrs(blocks) },
    { id: 'paste-attrs', label: t('plugin.cut.clipAttrs.pasteMenu'), icon: <ClipboardPaste size={14} />, shortcut: keyHint('paste-attrs'), disabled: !copiedAttrs, hint: t('plugin.cut.clipAttrs.nothing'), onSelect: () => askPasteAttrs(blocks) },
  ];
  /*
   * The clip right-clicked by name and by its file: its name typed in on its bar (its own, kept in the film; its file is
   * not renamed), its file found in the media pane, and shown in the computer's file manager (a linked file where it
   * really is).
   */
  const clipEntries = (blocks: readonly TimelineBlock[], clicked?: TimelineBlock): ContextMenuEntry[] => {
    const it = clicked?.clipId ? clicked : blocks.length === 1 && blocks[0]!.clipId ? blocks[0]! : null;
    if (!it?.clipId) return [];
    /* A still's src is already a file path, including any literal # or ? in its name. */
    const src = it.src ?? '';
    return [
      { id: 'rename', label: t('plugin.cut.timeline.menuRename'), icon: <PencilLine size={14} />, onSelect: () => timelineCommands.current?.rename(it.id) },
      ...sourceEntries(sourceOf(filmSrcIsStill(src) ? src : src.split(/[?#]/)[0]!), t),
    ];
  };
  const timelineMenuExtra = React.useCallback((blocks: readonly TimelineBlock[], clicked?: TimelineBlock) => {
    if (!blocks.length) return [];
    const lead = referEntry(() => blocks.map(refOfBlock));
    if (clicked && compoundFolder(clicked.src)) {
      lead.push({ id: 'enter-compound', label: t('plugin.cut.timeline.menuEnterCompound'), icon: <FolderOpen size={14} />, onSelect: () => enterCompound(clicked) });
    } else if (clicked && nestedTimelineOf(clicked.src)) {
      lead.push({ id: 'enter-timeline', label: t('plugin.cut.timelines.open'), icon: <FolderOpen size={14} />, onSelect: () => enterCompound(clicked) });
    }
    return menuGroups(menuGroups(lead, clipEntries(blocks, clicked)), menuGroups(menuGroups([...saveEntry(blocks), ...presetEntry(blocks, clicked)], tools.menuExtra(blocks, clicked)), attrsEntries(blocks)));
  }, [t, keyHint, tools.menuExtra, copiedAttrs, copyAttrs, askPasteAttrs, saveBlocks, savePreset, enterCompound, nestedTimelineOf, sourceOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const trackMenuExtra = React.useCallback((track: TimelineTrack) => {
    const docIndex = track.docIndex;
    const refer = docIndex == null || !refChat.refer ? [] : referEntry(() => { const ref = trackRef(tracksRef.current, docIndex); return ref ? [ref] : []; }, false);
    /* the track and all on it, one undo step: a caption track taken out of the film (its file kept for the undo), a track
       of clips by its clips (a track with none goes, ops.mjs) */
    const src = track.captions?.src;
    const clips = (docIndex == null ? [] : filmRef.current?.tracks[docIndex]?.clips ?? []).map((c) => c.id);
    const remove: ContextMenuEntry[] = docIndex == null || (!src && !clips.length) ? [] : [{
      id: 'delete-track', label: t('plugin.cut.timeline.deleteTrack'), danger: true,
      disabled: Boolean(track.locked), ...(track.locked ? { hint: t('plugin.cut.timeline.trackLocked') } : {}),
      onSelect: () => {
        const ops: Op[] = src ? [{ op: 'uncaptions', src }] : clips.map((clip) => ({ op: 'remove', clip }));
        void edit(ops, 'plugin.cut.history.stepTrackDelete').then((why) => { if (why) toast.show(why); });
      },
    }];
    const add: ContextMenuEntry[] = src ? [{
      id: 'new-caption-track', label: t('plugin.cut.captionTrack.stepNew'), icon: <Plus size={14} />,
      onSelect: () => { void newCaptionTrack(null); },
    }] : [];
    return menuGroups(menuGroups(menuGroups(refer, add), tools.headMenuExtra(track)), remove);
  }, [t, tools.headMenuExtra, edit, toast, newCaptionTrack]); // eslint-disable-line react-hooks/exhaustive-deps
  /* The drag hands us the block under the pointer first. Keep subtitle lines in timeline order even when
     dragging a selection by its last line, as the menu and shortcut do. */
  const referBlocks = React.useCallback((blocks: TimelineBlock[]) => {
    const picked = blocks.length > 1 && blocks.some((b) => b.cue) ? new Set(blocks.map((b) => b.id)) : null;
    const ordered = picked ? blocksRef.current.filter((b) => picked.has(b.id)) : blocks;
    for (const b of ordered) refChat.refer?.(refOfBlock(b));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const markedRangeRef = React.useCallback((range: FilmRange) => rangeRef(projectId, range, blocksRef.current), [projectId]);
  /* the ruler points at time for the chat: a ⌘-click, that moment; a ⌘-drag, that span */
  const referRuler = React.useCallback((what: { atMs: number } | { range: FilmRange }) => {
    const refer = refChat.refer;
    if (!refer) return;
    refer('atMs' in what ? momentRef(projectId, what.atMs) : rangeRef(projectId, what.range, blocksRef.current));
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  /* what is under a mask, or in a box on the picture, followed through a clip's footage */
  const followFile = React.useMemo(() => followReader(projectId, async (id) => preview.current?.stage?.('processed', { id })), [projectId]);
  /* the picture's Mask menu: the shape goes to the clip's Mask section (put on, its handles shown), opened */
  const [maskAsk, setMaskAsk] = React.useState<{ shape: MaskShape | 'none'; clipLoc: string; n: number } | null>(null);
  const maskAsked = React.useCallback(() => setMaskAsk(null), []);
  const openMaskSection = React.useCallback((shape: MaskShape | 'none', clipLoc: string) => {
    setMaskAsk({ shape, clipLoc, n: Date.now() });
    openSection('mask');
    setInspectorContent('selection');
    setInspectorOpen(true);
    window.setTimeout(() => {
      document.querySelector('[data-film-inspector] [data-section="mask"]')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 60);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * Duplicate (⌘D, the clip menus'): copies right after the clips, each on its own track, going in
   * between (what follows on that track moves on; with linkage, what rides on the main track along), so nothing is
   * covered; never a new track.
   */
  const duplicateBlocks = React.useCallback(async (blocks: readonly TimelineBlock[]) => {
    const picked = blocks.filter((b) => b.clipId);
    if (!picked.length) return null;
    const tracks = tracksRef.current;
    const ops = pasteEdit(clipboardItemsOf(picked, tracks), tracks, editModel(), Math.max(...picked.map((b) => b.endMs)), null, { mode: 'insert', ...switchesOf(readTimelinePrefs()) });
    const failed = !ops ? t('plugin.cut.timeline.trackLocked') : ops.length ? await edit(ops, picked.length <= 2 ? clipStep('plugin.cut.history.stepDuplicated', picked.map((b) => b.clipId!)) : 'plugin.cut.history.stepDuplicate') : null;
    if (failed) toast.show(failed);
    return failed;
  }, [editModel, edit, t, toast]);
  duplicateRef.current = duplicateBlocks;
  /* a box drawn on the picture with ⌘ held, at the playhead */
  const referRegion = React.useCallback((region: { box: StageBox; clipIds: string[]; texts: string[] }) => {
    refChat.refer?.(regionRef(projectId, timeRef.current, region.box, region, stageRef.current));
  }, [projectId]);
  const recoveryMenu = React.useCallback(() => stageRecoveryMenu(filmRef.current as unknown as FilmDoc, (layer, action) => {
    const doc = filmRef.current as unknown as FilmDoc | null;
    const e = doc && recoverLayer(doc, layer, action);
    if (e) void editBlocks([{ ...e, value: e.value as unknown as Record<string, unknown> | null }]).then((f) => { if (f) toast.show(f); });
  }, t), [editBlocks, t, toast]);
  const selectedLocs = React.useMemo(() => selectedClips.flatMap((b) => (b.loc ? [b.loc] : [])), [selectedClips]);
  /* on the picture a shot in pieces is the one of them the playhead is on: in hand with its handles, as one clip is */
  const shotLoc = (shotInHand?.findLast((b) => timeMs >= b.startMs) ?? shotInHand?.[0])?.loc;
  const stageLocs = React.useMemo(() => (shotLoc ? [shotLoc] : selectedLocs), [shotLoc, selectedLocs]);
  /* what the inspector shows is on a locked track: shown, not changed */
  const inspectorLocked = anyLocked(film.film, [stageElement?.clipLoc, ...selectedLocs]);

  /* ── undo, redo and the edit history ── */
  /** Undo or redo, after what the arrow keys moved on the picture is written (so it is the step undone, not lost). */
  const stepHistory = React.useCallback((kind: 'undo' | 'redo') => {
    setTailPaste(null);
    stageControl.current?.flushPending();
    if (kind === 'undo') film.undo(); else film.redo();
  }, [film.undo, film.redo]); // eslint-disable-line react-hooks/exhaustive-deps
  const sessionTimeline = React.useMemo<SessionTimeline>(() => ({
    steps: [...film.steps.done, ...[...film.steps.undone].reverse()].map((s) => ({ label: s.label, at: s.at })),
    cursor: film.steps.done.length,
  }), [film.steps]);
  const timelineHistory = React.useMemo<TimelineHistory>(() => ({
    canUndo: film.canUndo,
    canRedo: film.canRedo,
    step: stepHistory,
    ops: sessionTimeline,
    rollbackTo: film.rollbackTo,
  }), [film.canUndo, film.canRedo, stepHistory, film.rollbackTo, sessionTimeline]);

  /* ── thumbnails: video frames from ffmpeg, page frames drawn headless (server), stills as they are ── */
  const [timelineView, setThumbView] = React.useState<{ fromMs: number; toMs: number; pxPerMs: number } | null>(null);
  const thumbView = previewPaused ? null : timelineView;
  /* a sound made again in place is heard as it is now, not as it was decoded */
  const soundVersion = React.useMemo(() => soundVersions(folder, mtimeOf, rawListing?.assets), [folder, mtimeOf, rawListing?.assets]);
  React.useEffect(() => { player.current.setVersions(soundVersion); }, [soundVersion]);
  useDeliveryLoudness(player, projectId, info, soundVersion);
  /* a clip's sound, as the inspector changes it: how it is now, a change tried heard as the film plays, how loud it is */
  const infoRef = React.useRef(info);
  infoRef.current = info;
  const soundHost = React.useMemo<ClipSoundHost>(() => ({
    of: (id) => clipAudio(filmClipById.get(id)),
    preview: (drafts) => {
      const now = infoRef.current;
      if (!now || !loaded || (!drafts && !soundTried.current)) return;
      soundTried.current = drafts != null;
      player.current.load(new URL(loaded.folder).origin, drafts ? soundsWith(now.sounds, drafts) : now.sounds, now.duration);
    },
    loudness: (block) => {
      const clip = filmClipById.get(block.clipId!);
      return loudnessOf(filmApi, projectId, block, clip, mtimeOf.get(audioRepairOf(clip)?.src ?? block.src!));
    },
    alike: (a, b) => soundsAlike(filmClipById.get(a.clipId!), filmClipById.get(b.clipId!)),
  }), [filmClipById, loaded, projectId, mtimeOf]);
  refSource.current = { projectId, version: (path) => mtimeOf.get(path) };
  /* a page clip's pictures are drawn with the changes made inside it (its overrides), by its id: changed, asked again */
  const tweakTokens = React.useMemo(() => {
    const out = new Map<string, string>();
    for (const track of film.film?.tracks ?? []) {
      for (const clip of track.clips) {
        const token = clip.id && filmSrcIsPage(clip.src) ? overridesToken(clip.overrides) : '';
        if (token) out.set(clip.id!, token);
      }
    }
    return out;
  }, [film.film]);
  /* each video's strip (lib/thumb-strips): every clip of the file draws its pictures from it at once */
  const stripWanted = React.useMemo(() => {
    const out = new Map<string, number>();
    if (previewPaused) return out;
    for (const track of timelineTracks) {
      for (const b of track.blocks) {
        if (b.kind === 'video' && b.src && !filmSrcIsStill(b.src) && !out.has(b.src)) out.set(b.src, mtimeOf.get(b.src) ?? 0);
      }
    }
    return out;
  }, [timelineTracks, mtimeOf, previewPaused]);
  const strips = useThumbStrips(projectId, stripWanted);
  /* each picture clip in or near view: its file's small copy (lib/still-thumbs), which its cells are drawn from */
  const stillWanted = React.useMemo(() => {
    const out = new Map<string, number>();
    if (!thumbView) return out;
    const span = thumbView.toMs - thumbView.fromMs;
    const fromMs = Math.max(0, thumbView.fromMs - span);
    const toMs = thumbView.toMs + span;
    for (const b of blocksRef.current) {
      if (b.kind === 'video' && b.src && b.endMs > fromMs && b.startMs < toMs && stillHasSmallCopy(b.src) && !out.has(b.src)) out.set(b.src, mtimeOf.get(b.src) ?? 0);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thumbView, timelineTracks, mtimeOf]);
  const fileAddress = React.useCallback((path: string) => `${folder}${path.split('/').map(encodeURIComponent).join('/')}`, [folder]);
  const stills = useStillThumbs(projectId, stillWanted, fileAddress);
  const thumbs = React.useMemo(() => {
    const out = new Map<string, string>();
    if (!thumbView || !(thumbView.pxPerMs > 0)) return out;
    /* a page's frames change with the files it loads too (pageFilesTick: asked again, an unchanged one answered 304), and
       with the clip's own changes (`clip`, and its token in the version) */
    const media = (path: string, ms: number, clip?: string) => {
      const token = clip ? tweakTokens.get(clip) : undefined;
      return `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(path)}&ms=${Math.round(ms)}&w=${THUMB_CELL_PX * 2}&v=${mtimeOf.get(path) ?? 0}${filmSrcIsPage(path) ? `.${pageFilesTick}` : ''}${token ? `.${token}&clip=${encodeURIComponent(clip!)}` : ''}`;
    };
    const span = thumbView.toMs - thumbView.fromMs;
    const fromMs = Math.max(0, thumbView.fromMs - span);
    const toMs = thumbView.toMs + span;
    const pictures = blocksRef.current.filter((b) => (b.kind === 'mg' || b.kind === 'video') && b.src && !failedPages.has(b.src) && b.endMs > fromMs && b.startMs < toMs);
    /* every clip's own shots are asked for before any shot past a clip's edges: the server shoots them in that order,
       and until a clip's own arrive its cells borrow the nearest it has (lib/thumb-pick) — a trimmed clip borrowed the
       frame from before its in-point, often its source's black first frame */
    const margins: Array<[string, string]> = [];
    for (const b of pictures) {
      const still = /\.(png|jpe?g|webp|avif|gif|bmp|svg)$/i.test(b.src!);
      const token = b.clipId ? tweakTokens.get(b.clipId) ?? '' : '';
      const key = (into: number) => `${mtimeOf.get(b.src!) ?? 0}${token ? `.${token}` : ''}:${clipThumbId(b)}@${into}#v`;
      if (still) {
        /* a picture: its file's small copy once it is in (lib/still-thumbs); the file itself where none is made */
        const from = stillHasSmallCopy(b.src!) ? stills.get(b.src!) : fileAddress(b.src!);
        if (from) out.set(key(0), from);
        continue;
      }
      const speed = b.speed && b.speed > 0 ? b.speed : 1;
      const trimMs = (b.anchor?.trimFrom ?? 0) * 1000;
      /* shot on the source's own grid (from its start, a step a cell in source ms), as BlockThumbs draws them: a trim
         keeps the shots and only crops the row. Past the clip's edges too, half a screen each way (and inside the
         file): an edge pulled out shows the source it reveals, not its edge frame again */
      const stepMs = ladderStepMs((THUMB_CELL_PX / thumbView.pxPerMs) * speed);
      const marginMs = (span / 2) * speed;
      const start = Math.max(b.startMs, fromMs), end = Math.min(b.endMs, toMs);
      const seenFrom = trimMs + (b.reverse ? b.endMs - end : start - b.startMs) * speed;
      const seenTo = trimMs + (b.reverse ? b.endMs - start : end - b.startMs) * speed;
      const lowerEdgeVisible = b.reverse ? b.endMs <= toMs : b.startMs >= fromMs;
      const upperEdgeVisible = b.reverse ? b.startMs >= fromMs : b.endMs <= toMs;
      const lo = Math.max(0, seenFrom - (lowerEdgeVisible ? marginMs : 0));
      /* past the end only when the source's length is known (before it is probed, a shot there is a frame after the
         file's end, which the server refuses) */
      const hi = b.sourceDurMs != null ? Math.min(b.sourceDurMs, seenTo + (upperEdgeVisible ? marginMs : 0)) : seenTo;
      /* a page's tile shows the frame from its middle, not its first: a scene starts on its fade-in, often blank */
      const lastMs = (b.sourceDurMs ?? Infinity) - 40;
      const grid: number[] = [];
      if (b.curve) {
        /* a speed that changes: a step a cell of the film, each at the ms of the file it shows there */
        const step = ladderStepMs(THUMB_CELL_PX / thumbView.pxPerMs);
        for (let at = Math.floor((start - b.startMs) / step) * step; at < end - b.startMs; at += step) {
          grid.push(Math.round(Math.max(0, Math.min(sourceMsAt(b, Math.max(0, at)), lastMs))));
        }
      } else for (let into = Math.floor(lo / stepMs) * stepMs; into < hi; into += stepMs) grid.push(Math.round(into));
      const own = { startMs: trimMs, endMs: trimMs + (b.endMs - b.startMs) * speed };
      /* a moment its file's strip has a picture of (within half of what a cell stands for) is not asked for: the
         cell shows as much of it from the strip, there already */
      const strip = b.kind === 'video' ? strips.get(b.src!) : undefined;
      for (const at of [...grid, ...thumbAnchorTimes({ times: grid, spans: [own] })]) {
        if (strip && stripHas(strip.times, at, stepMs / 2)) continue;
        const drawn = b.kind === 'mg' ? Math.round(Math.max(at, Math.min(at + stepMs / 2, lastMs))) : at;
        if (at >= own.startMs - stepMs && at <= own.endMs) out.set(key(at), media(b.src!, drawn, b.clipId));
        else margins.push([key(at), media(b.src!, drawn, b.clipId)]);
      }
    }
    for (const [k, u] of margins) if (!out.has(k)) out.set(k, u);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thumbView, timelineTracks, projectId, mtimeOf, folder, pageFilesTick, tweakTokens, strips, stills, fileAddress, failedPages]);
  /* drawn once loaded: a zoom keeps the pictures it has until the new shots arrive */
  const loadedThumbs = useLoadedThumbs(thumbs);
  /* each video clip's pictures from its file's strip, as shots of its own (the same keys): there from the start, and
     through any zoom, trim, split or move; a frame asked for by itself stands over the strip's at its moment */
  const shownThumbs = React.useMemo(() => {
    if (!strips.size || !thumbView) return loadedThumbs;
    const out = new Map<string, string>();
    /* each clip drawn from a strip, and the version of its file the strip stands for */
    const current = new Map<string, string>();
    const span = thumbView.toMs - thumbView.fromMs;
    const fromMs = Math.max(0, thumbView.fromMs - span);
    const toMs = thumbView.toMs + span;
    for (const b of blocksRef.current) {
      if (b.kind !== 'video' || !b.src || !(b.endMs > fromMs && b.startMs < toMs)) continue;
      const strip = strips.get(b.src);
      if (!strip) continue;
      const speed = b.speed && b.speed > 0 ? b.speed : 1;
      const trimMs = (b.anchor?.trimFrom ?? 0) * 1000;
      /* the clip's version, as its own frames' keys say it (thumbs, above) */
      const token = b.clipId ? tweakTokens.get(b.clipId) ?? '' : '';
      const version = `${mtimeOf.get(b.src) ?? 0}${token ? `.${token}` : ''}:${clipThumbId(b)}`;
      current.set(clipThumbId(b), version);
      for (const i of stripShots(strip.times, trimMs, trimMs + (b.endMs - b.startMs) * speed)) out.set(`${version}@${strip.times[i]}#v`, stripCell(strip, i));
    }
    if (!out.size) return loadedThumbs;
    for (const [key, url] of loadedThumbs) {
      /* a frame of the file as it was before (kept while none of the new file's is asked for by itself: its strip
         has every cell) is not drawn beside the new strip's pictures */
      const of = versionOf(key);
      const now = of ? current.get(of.clip) : undefined;
      if (now !== undefined && of!.version !== now) continue;
      out.set(key, url);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadedThumbs, strips, thumbView, timelineTracks, mtimeOf, tweakTokens]);
  const posters = React.useMemo(() => {
    const out: Record<string, string> = {};
    if (previewPaused) return out;
    for (const b of blocksRef.current) {
      if (!b.src || out[b.src] || failedPages.has(b.src)) continue;
      if (b.kind === 'mg' || (b.kind === 'video' && !/\.(png|jpe?g|webp|avif|gif|bmp|svg)$/i.test(b.src))) {
        out[b.src] = `/api/projects/${encodeURIComponent(projectId)}/media?what=poster&path=${encodeURIComponent(b.src)}&v=${mtimeOf.get(b.src) ?? 0}`;
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [timelineTracks, projectId, mtimeOf, failedPages, previewPaused]);
  /* each drawn once it has had its turn among Studio's media requests (lib/media-queue) */
  const shownPosters = useMediaImages(posters);
  /* the film's picture at the playhead, for the library's filter and effect cards to show themselves on: the frame of
     the video or picture there (the main track's first), else of the film's first; none without one. Kept while it
     plays, read again a second at a time once it stands */
  const frameSecRef = React.useRef(0);
  if (!playing) frameSecRef.current = Math.floor(timeMs / 1000);
  const frameSec = frameSecRef.current;
  const libraryFrame = React.useMemo(() => {
    if (previewPaused) return null;
    const film = blocksRef.current.filter((b) => b.kind === 'video' && b.src && !isLibraryClip(b.src));
    if (!film.length) {
      /* none of the person's own in the film: the first video or picture of theirs in the project, never the
         library's sample */
      const own = (listing?.files ?? []).find((f) => (f.kind === 'video' || f.kind === 'image') && !fromLibrary(f.path));
      if (!own) return null;
      if (own.kind === 'image') return `${folder}${own.path.split('/').map(encodeURIComponent).join('/')}?v=${Math.round(own.mtimeMs)}`;
      return `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(own.path)}&ms=${Math.round(Math.min(1000, (own.durationMs ?? 2000) / 2))}&w=360&v=${Math.round(own.mtimeMs)}`;
    }
    const at = frameSec * 1000;
    const here = film.filter((b) => b.startMs <= at && at < b.endMs);
    const main = timelineTracks.find((tr) => tr.main);
    const b = here.find((x) => main?.blocks.some((m) => m.id === x.id)) ?? here[0] ?? film[0]!;
    const ms = freezeSourceMs(b, here.includes(b) ? at : b.startMs) ?? 0;
    /* a picture as itself: it has no frames to take */
    if (PICTURE_FILE.test(b.src!)) return `${folder}${b.src!.split('/').map(encodeURIComponent).join('/')}?v=${mtimeOf.get(b.src!) ?? 0}`;
    return `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(b.src!)}&ms=${ms}&w=360&v=${mtimeOf.get(b.src!) ?? 0}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameSec, timelineTracks, projectId, mtimeOf, folder, listing, previewPaused]);
  /* clips whose files are gone, and where the same name may be now. A file a clip names that the listing does not have
     is gone only once a listing read after it was first named still lacks it: one just brought in as its clip was put
     on the timeline (from Saved, the library) is not in the listing read before, and is not shown missing meanwhile */
  const firstMissedIn = React.useRef(new Map<string, Listing>());
  const [mediaTrouble, awaitingFiles] = React.useMemo(() => {
    const out = new Map<string, 'decode' | 'unreachable' | 'missing'>();
    if (!rawListing) return [out, false] as const;
    const paths = new Set([...rawListing.files.map((f) => f.path), ...rawListing.pages.map((p) => p.path)]);
    let awaiting = false;
    const outer = loaded?.outer;
    const here = !outer ? '' : `${outer.kind === 'timeline' ? TIMELINES : outer.kind === 'cover' ? 'covers' : PARTS}/${outer.folder}`;
    for (const b of blocksRef.current) {
      if (!b.src || !(b.src.startsWith('assets/') || /\.html?$/i.test(b.src))) continue;
      /* a timeline's listing has the project's own files (`../../title.html`), but neither the films beside it nor what
         those keep: of these only a timeline is known to be gone, once the timelines are read */
      if (b.src.startsWith('../')) {
        const at = srcOutOf(b.src, here), film = new RegExp(`^${TIMELINES}/[^/]+/film\\.html$`).test(at);
        if ((at === 'film.html' || /^(parts|covers|timelines)\//.test(at)) && !(film && allTimelines.length && !nestedTimelineOf(b.src))) continue;
      }
      /* a link is listed though it leads nowhere: its file is as gone as one that is not listed */
      if (paths.has(b.src) && !rawListing.links?.[b.src]?.missing) { firstMissedIn.current.delete(b.src); continue; }
      const since = firstMissedIn.current.get(b.src);
      if (!since) firstMissedIn.current.set(b.src, rawListing);
      if (!since || since === rawListing) { awaiting = true; continue; }
      out.set(b.src, 'missing');
    }
    return [out, awaiting] as const;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawListing, timelineTracks, nestedTimelineOf, allTimelines, loaded?.outer]);
  /* the files read again for what is awaited */
  React.useEffect(() => { if (awaitingFiles) void listFiles(); }, [awaitingFiles, rawListing, listFiles]);
  /* while an agent changes the film, a file gone is on its way: its clips wait, and the viewer says nothing of it */
  const agentWorking = useAgentWorking();
  const unreadableFilm = film.broken ?? (!film.film && loaded && !loaded.doc && !loaded.filmMissing ? loaded : null);
  const filmProblem = filmMissing === 'gone' ? 'missing' : unreadableFilm?.rev ?? null;
  const showFilmProblem = useFilmProblem(filmProblem, agentWorking);
  const [restoringLastGood, setRestoringLastGood] = React.useState(false);
  const failedHere = React.useMemo(() => failedPageAt(timelineTracks, failedPages, timeMs), [timelineTracks, failedPages, timeMs]);
  const timelineTrouble = React.useMemo(() => {
    const out = new Map<string, 'decode' | 'unreachable' | 'missing' | 'waiting' | 'failed'>(agentWorking && [...mediaTrouble.values()].includes('missing')
      ? [...mediaTrouble].map(([src, why]) => [src, why === 'missing' ? 'waiting' as const : why]) : mediaTrouble);
    /* a page not there at all is missing, not failed */
    for (const src of failedPages.keys()) if (!out.has(src)) out.set(src, 'failed');
    return out;
  }, [agentWorking, mediaTrouble, failedPages]);
  /** The file of a clip under the playhead that is gone (on a track that is seen), for the viewer to say. */
  const missingHere = React.useMemo(() => {
    if (!mediaTrouble.size) return null;
    const hit = timelineTracks.filter((tr) => !tr.hidden).flatMap((tr) => tr.blocks)
      .find((b) => b.src && mediaTrouble.get(b.src) === 'missing' && timeMs >= b.startMs && timeMs < b.endMs);
    return hit?.src ? hit.src.split('/').pop() ?? hit.src : null;
  }, [mediaTrouble, timelineTracks, timeMs]);
  /* Keep the other layers visible. Show a repair hint only while the affected clip is active. */
  const clipWarnings = React.useMemo(() => new Map(spans.filter(span => span.missingScript || span.trimOutside || span.durationUnknown)
    .map(span => [span.id, span])), [spans]);
  const warningHere = React.useMemo(() => {
    if (!clipWarnings.size) return null;
    for (const track of timelineTracks) {
      if (track.hidden) continue;
      for (const block of track.blocks) {
        if (block.off || !block.clipId || timeMs < block.startMs || timeMs >= block.endMs) continue;
        const span = clipWarnings.get(block.clipId);
        if (span) return span;
      }
    }
    return null;
  }, [clipWarnings, timelineTracks, timeMs]);
  /** The footage of a clip under the playhead (on a track that is seen) that this browser does not decode and whose
      proxy is not made yet (or could not be): the viewer says so over the picture, which is empty meanwhile. */
  const preparingHere = React.useMemo(() => {
    const pending = Object.entries(proxies).filter(([, p]) => p.needed && p.state !== 'ready');
    if (!pending.length) return null;
    for (const b of timelineTracks.filter((tr) => !tr.hidden).flatMap((tr) => tr.blocks)) {
      if (!b.src || timeMs < b.startMs || timeMs >= b.endMs) continue;
      const hit = pending.find(([path]) => srcHitsAsset(b.src!, path));
      if (hit) return { path: hit[0], ...hit[1] };
    }
    return null;
  }, [proxies, timelineTracks, timeMs]);
  const relinkCandidates = React.useCallback((src: string): string[] => {
    const name = src.split('/').pop()?.toLowerCase();
    return name ? (rawListing?.files ?? []).filter((f) => f.path.split('/').pop()?.toLowerCase() === name && f.path !== src).map((f) => f.path) : [];
  }, [rawListing]);
  const usedSrcs = React.useMemo(() => blocksRef.current.flatMap((b) => (b.src ? [b.src] : [])), [timelineTracks]);

  /* ── media pane actions ── */
  /* media that cannot be found (studio/server/media-reconnect.mjs): asked for when a link leads nowhere or a clip
     names a file that is gone. What Studio finds on its own is connected again unasked, and said once; for the
     rest the person points at the folder it is in now */
  const linkMissing = React.useMemo(() => Object.values(rawListing?.links ?? {}).some((l) => l.missing), [rawListing]);
  const clipMissing = React.useMemo(() => [...mediaTrouble.values()].includes('missing'), [mediaTrouble]);
  React.useEffect(() => {
    if (!linkMissing && !clipMissing) { setMissingMedia([]); return undefined; }
    let live = true;
    void filmApi.missingMedia(projectId).then((missing) => { if (live) setMissingMedia(missing); }, () => {});
    return () => { live = false; };
  }, [projectId, rawListing, linkMissing, clipMissing]);
  /* what "Make another" made is picked once the listing has it (it may have it before the run answers, or after) */
  const [pickWhenListed, setPickWhenListed] = React.useState<string | null>(null);
  React.useEffect(() => {
    const file = pickWhenListed ? listing?.files.find((f) => f.path === pickWhenListed) : undefined;
    if (!file) return;
    setPickWhenListed(null);
    pickMedia(file);
    setRevealMedia((cur) => ({ path: file.path, seq: (cur?.seq ?? 0) + 1, highlight: true }));
  }, [listing, pickWhenListed, pickMedia]);
  const makeAgain = React.useCallback(async (request: NonNullable<MediaMade['again']>) => {
    const folder = loaded?.project.path;
    if (!folder) return;
    try {
      const receipt = JSON.parse(await makeMedia(folder, request.verb, request.args, { via: request.via, ...(request.model ? { model: request.model } : {}) })) as { src?: string; images?: Array<{ src?: string }> };
      const path = receipt.src ?? receipt.images?.[0]?.src;
      if (!path) return;
      setPickWhenListed(path);
      toast.show(t('plugin.cut.made.made').replace('{name}', path.slice(path.lastIndexOf('/') + 1)));
    } catch (e) { toast.showError(e instanceof Error ? e.message : String(e)); }
  }, [loaded?.project.path, t, toast]);
  /** What the inspector says of how a file of the project was made. */
  const madeFor = (file: WorkspaceResource): MadeProps | undefined => {
    if ((pickedSaved || pickedFrom) && file === pickedMedia) return undefined;
    const made = mediaMade[file.path];
    return made ? {
      made, sources: mediaSources,
      fileAt: (path) => listing?.files.find((f) => f.path === path),
      onShow: (path) => showFile(path),
      onAgain: makeAgain,
    } : undefined;
  };
  reconnectedRef.current = (files) => showToast(t('plugin.cut.media.reconnected').replace('{n}', String(files)));
  /* the person's own from this computer, into the project, for a template's places: where they landed */
  const importOwn = React.useCallback(async (): Promise<string[]> => {
    const picked = await onPick(t('plugin.cut.template.import'), false);
    if (picked !== 'no-dialog') return picked.length ? onBring(inNameOrder(picked), 'assets', 'auto') : [];
    const files = await new Promise<File[]>((done) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.accept = 'video/*,image/*';
      input.addEventListener('change', () => done(inNameOrder(input.files ?? [])));
      input.addEventListener('cancel', () => done([]));
      input.click();
    });
    return files.length ? onImport(files, 'assets', () => {}) : [];
  }, [onPick, onBring, onImport, t]);
  pickReplacementRef.current = async (family) => {
    /* the system's dialog where there is one (the app, or Studio on this computer), else the browser's */
    const picked = await onPick(t('plugin.cut.editorTools.replacePick'), false);
    if (picked !== 'no-dialog') {
      if (!picked.length) return null;
      const [at] = await onBring([picked[0]!], 'assets', 'auto');
      return at ?? null;
    }
    const file = await new Promise<File | null>((done) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = family === 'sound' ? 'audio/*,video/*' : 'video/*,image/*,.html,.htm';
      input.addEventListener('change', () => done(input.files?.[0] ?? null));
      input.addEventListener('cancel', () => done(null));
      input.click();
    });
    if (!file) return null;
    const [at] = await onImport([file], 'assets', () => {});
    return at ?? null;
  };

  /* ── files dropped from the computer: imported into assets/ (the media pane's own import), then put on the film ── */
  /**
   * Import `files`, then insert them as `where` says (worked out from their real lengths), making room for them where
   * they land on a track with an edit mode: one step to undo.
   */
  const importAndPlace = React.useCallback(async (
    files: File[],
    where: (items: ResourceDragItem[], stage: { w: number; h: number } | null) => { inserts: AssetRunInsert[] } | { error: 'not-clip' | 'locked' },
    mode?: EditMode,
  ): Promise<string | null> => {
    let items: ResourceDragItem[];
    try {
      items = await Promise.all((await onImport(files, 'assets', () => {})).map(resourceOf));
    } catch (e) {
      return e instanceof Error && e.message ? e.message : t('plugin.cut.assets.uploadFailed');
    }
    const canvas = canvasFrom(items);
    const plan = where(items, canvas ?? stageRef.current);
    if ('error' in plan) return plan.error === 'locked' ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.dropNotClip');
    const first = plan.inserts[0];
    const last = plan.inserts.at(-1);
    /* the run is one span on its track: from the first's start to the last's end */
    const room = first && last ? roomFor([{ track: first.track, atSec: first.at, durMs: Math.round((last.at - first.at) * 1000) + last.durMs }], mode) : [];
    const failed = await edit([
      ...(canvas ? [{ op: 'stage' as const, ...canvas }] : []),
      ...plan.inserts.map((i): Op => ({ op: 'insert', clip: i.element as never, at: i.at, ...(i.track != null ? { track: i.track } : {}) })),
      ...room,
    ], 'plugin.cut.history.stepDrop');
    if (!failed) sayOtherSounds(items);
    return failed;
  }, [onImport, resourceOf, edit, canvasFrom, roomFor, t, sayOtherSounds]);
  /* on the timeline: where they were dropped, as a drag from the media pane lands */
  const dropFiles = React.useCallback(async (
    all: File[], hit: AssetLaneHit | null, atMs: number, mode?: EditMode, target?: AssetDropTarget | { replace: TimelineBlock },
  ): Promise<string | null> => {
    const files = takeSubtitleFiles(all, atMs);
    if (!files.length) return null;
    if (target && 'replace' in target) {
      const [path] = await onImport(files, 'assets', () => {});
      return path ? replaceDroppedAsset(target.replace, await resourceOf(path), atMs) : null;
    }
    return importAndPlace(files, (items, stage) => assetRunInsert(items, tracksRef.current, hit, atMs, mode, stage, target), mode);
  }, [importAndPlace, onImport, replaceDroppedAsset, resourceOf, takeSubtitleFiles]);
  /* a sound recorded with the timeline's record button: where the playhead was as recording began, on a sound track
     with room there */
  /* words spoken in a voice of the library (VoicesPane's Generate), made by Studio's `get tts` as an agent's are (its
     words timed beside it: its captions come by themselves), put on a sound track at the playhead the same way */
  /* paid runs left pending when Studio or the network went (asked, never saved in the project): said as the project
     opens, with the way to collect them; collecting never makes and pays them again (server/get.mjs recoverRuns) */
  const pendingFolder = loaded?.project.path;
  React.useEffect(() => {
    if (!pendingFolder) return;
    let live = true;
    const post = (what: 'pending' | 'recover') => fetch(`/api/get/${what}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ folder: pendingFolder }) })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null);
    void post('pending').then((body: { runs?: unknown[] } | null) => {
      const n = body?.runs?.length ?? 0;
      if (!live || !n) return;
      showToast(t('plugin.cut.media.pendingRuns').replace('{n}', String(n)), { label: t('plugin.cut.media.pendingCollect'), run: () => {
        showToast(t('plugin.cut.media.pendingCollecting'));
        void post('recover').then((done: { recovered?: string[]; failed?: { why: string }[] } | null) => {
          const got = done?.recovered?.length ?? 0, lost = done?.failed?.length ?? 0;
          showToast(lost ? t('plugin.cut.media.pendingSome').replace('{n}', String(got)).replace('{m}', String(lost)) : t('plugin.cut.media.pendingDone').replace('{n}', String(got)));
        });
      } });
    });
    return () => { live = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingFolder]);
  /* `at` (ms): words of the film read aloud (speakWords), the sound put where they are */
  const speakVoice = React.useCallback(async (voice: LibraryVoice, access: VoiceAccess, text: string, at?: number): Promise<VoiceSpeech | string> => {
    const folder = loaded?.project.path;
    if (!folder) return t('plugin.cut.timeline.editFail');
    const model = access.models[0];
    /* Separate takes made with different chosen models, preserving the usual name for automatic selection. */
    const source = access.modelSelected && model ? `${access.via}\0${model}` : access.via;
    const res = await fetch('/api/get', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        folder, verb: 'tts', via: access.via, ...(model ? { model } : {}),
        /* named by what it says and in whose voice: asked again after an interruption, the paid take is recovered */
        args: { text, voice: voice.id, out: `vo-${stableName(`${source}\0${voice.id}\0${text}`)}` },
      }),
    }).catch(() => null);
    const body = await res?.json().catch(() => null) as { ok?: boolean; text?: string } | null;
    if (!body?.ok) return body?.text ?? t('plugin.cut.timeline.editFail');
    let made: { src?: string; dur?: number } | null = null;
    try { made = JSON.parse(body.text ?? '') as { src?: string; dur?: number }; } catch { made = null; }
    if (!made?.src) return t('plugin.cut.timeline.editFail');
    const durMs = Math.round((made.dur ?? 0) * 1000) || undefined;
    const items = [{ path: made.src, name: made.src.replace(/^.*\//, ''), kind: 'audio', ...(durMs ? { durationMs: durMs } : {}) } as ResourceDragItem];
    return { src: made.src, url: new URL(made.src, loaded.folder).href, add: async () => {
      const atMs = at ?? snapToFrame(timeRef.current);
      const plan = assetRunInsert(items, tracksRef.current, soundLaneHit(tracksRef.current, atMs, assetRunMs(items)), atMs);
      if ('error' in plan) return plan.error === 'locked' ? t('plugin.cut.timeline.trackLocked') : t('plugin.cut.timeline.dropNotClip');
      const why = await edit(plan.inserts.map((i): Op => ({ op: 'insert', clip: i.element as never, at: i.at, ...(i.track != null ? { track: i.track } : {}) })), 'plugin.cut.history.stepDrop');
      if (!why) toast.show(t(at == null ? 'plugin.cut.voiceSpeak.made' : 'plugin.cut.voiceSpeak.madeAtWords'));
      return why;
    } };
  }, [loaded, edit, toast, t]);
  /* recording from the microphone (voice-over's Record tab): the edit's own, so it goes on while that panel is closed */
  const recorder = useRecorder(React.useMemo(() => ({
    now: () => snapToFrame(timeRef.current),
    onSave: (file: File, atMs: number) => importAndPlace([file], (items) => (
      assetRunInsert(items, tracksRef.current, soundLaneHit(tracksRef.current, atMs, assetRunMs(items)), atMs))),
  }), [importAndPlace]));
  const dropOwner = React.useRef<AbortController | null>(null);
  React.useLayoutEffect(() => {
    const owner = new AbortController();
    dropOwner.current = owner;
    return () => owner.abort();
  }, [projectId, inFront]);
  /*
   * Several let go of together, of the media pane or of the Library (whose are brought into the project first): one after
   * another from where they were let go of, on the track the one held was let go of on; what is heard among what is seen (or
   * the other way round) goes on a track of its own kind, from the same moment. What is no clip stays out, and is said.
   * Written, and undone, as one step.
   */
  const dropAssets = React.useCallback(async (files: readonly ResourceDragItem[], target: AssetDropTarget, atMs: number, held: ResourceDragItem): Promise<string | null> => {
    const owner = dropOwner.current;
    if (!owner || !inFrontRef.current) return null;
    const before = filmRef.current;
    const pending: ResourceDragItem[] = [];
    try {
      for (const { saved, ...file } of files) {
        if (owner.signal.aborted) return null;
        if (file.kind === 'other') continue;
        if (!saved) { pending.push(file); continue; }
        const taken = await project(projectId).takeSaved(saved);
        if (!('path' in taken)) continue;
        const known = (file.kind === 'image' || file.durationMs) && (file.kind === 'audio' || (file.w && file.h));
        pending.push(known || file.kind === 'mg' ? { ...file, path: taken.path } : await resourceOf(taken.path));
      }
    } catch (e) { return e instanceof Error ? e.message : String(e); }
    const items = await mediaRunFiles(pending, projectApi, path => factsRef.current.get(path), owner.signal);
    if (!items || owner.signal.aborted || !inFrontRef.current) return null;
    if (before !== filmRef.current) return t('plugin.cut.timeline.editFail');
    if ('unreadable' in items) return t('plugin.cut.project.previewDurationUnknown').replace('{file}', items.unreadable);
    const tracks = tracksRef.current;
    const canvas = canvasFrom(items);
    const isHeard = (file: ResourceDragItem) => file.kind === 'audio';
    /* where they were let go of is where the one held goes */
    const lead = items.find((file) => file.path === held.path) ?? items[0];
    const led = lead ? isHeard(lead) : false;
    const lay = (heard: boolean) => {
      const some = items.filter((file) => isHeard(file) === heard);
      if (!some.length) return { inserts: [] };
      if (heard === led) return assetRunInsert(some, tracks, null, atMs, target.edit, canvas ?? stageRef.current, target);
      return heard ? assetRunInsert(some, tracks, soundLaneHit(tracks, atMs, assetRunMs(some, atMs)), atMs) : assetRunInsert(some, tracks, { lane: -1, band: 'body' }, atMs, undefined, canvas ?? stageRef.current);
    };
    /* what is heard first: a new track for what is seen goes in above, and moves every track under it down one */
    const plans = [lay(true), lay(false)];
    const refused = plans.find((plan) => 'error' in plan);
    if (refused && 'error' in refused && refused.error === 'locked') return t('plugin.cut.timeline.trackLocked');
    const runs = plans.map((plan) => ('inserts' in plan ? plan.inserts : []));
    const put = runs.reduce((n, run) => n + run.length, 0);
    if (!put) return t('plugin.cut.timeline.dropNotClip');
    dismissLibraryPreview.current();
    const failed = await edit([...(canvas ? [{ op: 'stage' as const, ...canvas }] : []), ...runs.flatMap((run, i): Op[] => {
      const first = run[0], last = run.at(-1);
      return [
        ...run.map((one): Op => ({ op: 'insert', clip: one.element as never, at: one.at, ...(one.track != null ? { track: one.track } : {}) })),
        ...(first && last && (i === 0) === led ? roomFor([{ track: first.track, atSec: first.at, durMs: Math.round((last.at - first.at) * 1000) + last.durMs }], target.edit) : []),
      ];
    })], 'plugin.cut.history.stepDrop');
    if (failed) return failed;
    sayOtherSounds(items);
    if (put < files.length) toast.show(t('plugin.cut.timeline.dropSome').replace('{n}', String(put)).replace('{m}', String(files.length - put)));
    return null;
  }, [projectId, projectApi, resourceOf, edit, canvasFrom, roomFor, sayOtherSounds, t, toast]);
  const carriedNow = React.useRef(cutHand.here.carried);
  carriedNow.current = cutHand.here.carried;
  /* put in, what the Library held over the picture is not held there any more */
  const letGoOf = React.useCallback(async (put: Promise<string | null>) => {
    const carried = carriedNow.current;
    const failed = await put;
    if (!failed) carried?.taken();
    return failed;
  }, []);
  const dropOne = React.useCallback((file: ResourceDragItem, target: AssetDropTarget, atMs: number) => letGoOf(dropAsset(file, target, atMs)), [letGoOf, dropAsset]);
  const dropSeveral = React.useCallback((files: ResourceDragItem[], target: AssetDropTarget, atMs: number, held: ResourceDragItem) => letGoOf(dropAssets(files, target, atMs, held)), [letGoOf, dropAssets]);
  /* on the picture: at the playhead, pictures on a new track on top, sounds on a sound track */
  const dropFilesOnPicture = React.useCallback((all: File[]) => {
    const atMs = snapToFrame(timeRef.current);
    const files = takeSubtitleFiles(all, atMs);
    if (!files.length) return Promise.resolve(null);
    return importAndPlace(files, (items, stage) => {
      const sounds = items.filter((f) => f.kind === 'audio');
      const pictures = items.filter((f) => f.kind !== 'audio');
      const tracks = tracksRef.current;
      const heard = sounds.length ? assetRunInsert(sounds, tracks, soundLaneHit(tracks, atMs, assetRunMs(sounds)), atMs) : { inserts: [] };
      const seen = pictures.length ? assetRunInsert(pictures, tracks, { lane: -1, band: 'body' }, atMs, undefined, stage) : { inserts: [] };
      /* the sounds first: the pictures' new track goes in at the top and moves every track under it down one */
      const inserts = [...('inserts' in heard ? heard.inserts : []), ...('inserts' in seen ? seen.inserts : [])];
      if (inserts.length) return { inserts };
      return 'error' in seen ? seen : 'error' in heard ? heard : { error: 'not-clip' };
    });
  }, [importAndPlace, takeSubtitleFiles]);
  const [pictureDrop, setPictureDrop] = React.useState(false);
  /* the cover a sound of the library shows over the picture is the shell's drawer's, put there from another React
     root: what is dragged over it reaches the picture's handlers now, and is left alone as it was before */
  const overLibraryCover = (e: React.DragEvent) => Boolean(libraryPreviewPicture?.contains(e.target as Node));
  const pictureDropProps = {
    onDragOver: (e: React.DragEvent) => {
      if (overLibraryCover(e) || !isComputerFileDrag(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      setPictureDrop(true);
    },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setPictureDrop(false); },
    onDrop: (e: React.DragEvent) => {
      if (overLibraryCover(e)) return;
      setPictureDrop(false);
      if (!isComputerFileDrag(e.dataTransfer) || !e.dataTransfer.files.length) return;
      e.preventDefault();
      void dropFilesOnPicture(inNameOrder(e.dataTransfer.files)).then((failed) => { if (failed) toast.show(failed); });
    },
  };
  /* anywhere else in the page a dropped file is imported into the media pane: left to the browser, it would open the
     file in place of Studio. While one is dragged, frames let it through (globals.css) */
  const importDroppedRef = React.useRef<(files: File[]) => void>(() => {});
  importDroppedRef.current = (files) => {
    void onImport(files, 'assets', () => {}).then(
      (landed) => { if (landed.length) toast.show(t('plugin.cut.assets.imported').replace('{n}', String(landed.length))); },
      (e: Error) => toast.show(e.message || t('plugin.cut.assets.uploadFailed')),
    );
  };
  React.useEffect(() => {
    const root = document.documentElement;
    const done = () => { delete root.dataset.fileDrag; setPictureDrop(false); };
    const over = (e: DragEvent) => {
      if (!e.dataTransfer || !isComputerFileDrag(e.dataTransfer)) return;
      root.dataset.fileDrag = '';
      if (e.defaultPrevented) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) done(); };
    const drop = (e: DragEvent) => {
      if (!e.dataTransfer || !isComputerFileDrag(e.dataTransfer)) return;
      if (e.defaultPrevented) return;
      e.preventDefault();
      if (e.dataTransfer.files.length) importDroppedRef.current(inNameOrder(e.dataTransfer.files));
    };
    window.addEventListener('dragenter', over);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    /* the drag is over wherever it lands, even where the drop goes no further (the timeline keeps it to itself) */
    window.addEventListener('drop', done, true);
    window.addEventListener('drop', drop);
    window.addEventListener('dragend', done);
    return () => {
      done();
      window.removeEventListener('dragenter', over);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', done, true);
      window.removeEventListener('drop', drop);
      window.removeEventListener('dragend', done);
    };
  }, []);

  /* ── picture: the delivery frame, fullscreen ── */
  /* the film's own stage from the moment it is read: before its picture is drawn, and when it cannot be */
  const stage = layoutFilm?.stage ?? { w: 1920, h: 1080 };
  stageRef.current = stage;
  const empty = !film.film?.tracks.some((tr) => tr.clips.length);
  /* the canvas (the stage in film.html), from the viewer's ratio button or the inspector: another shape
     keeps the canvas's short side (canvasFor; a typed size is that size), and every picture on it is scaled by one
     factor into the new canvas, centered, in the same edit (one undo). Laying the film out again for the new canvas
     is the agent's (the inspector gives the words) */
  /* "Fit (original)": the shape of the film's first picture (canvas-fit's firstPictureSize) */
  const originalSize = React.useMemo(() => firstPictureSize((film.film?.tracks ?? []).flatMap((track) => track.clips), spans, stage), [spans, film.film, stage]);
  /** The edit that makes the canvas `size`, the film fitted into it (see canvas-fit). */
  const canvasOps = React.useCallback((size: { w: number; h: number }): Op[] => {
    const own = new Map(spans.map((span) => [span.id, span.w && span.h ? { w: span.w, h: span.h } : null]));
    const reflows = new Set(spans.filter((span) => span.reflows).map((span) => span.id));
    const looks = new Map(spans.map((span) => [span.id, span.look]));
    const clips = (film.film?.tracks ?? []).flatMap((track) => track.clips.map((clip) => ({
      id: clip.id,
      kind: clip.sound ? 'sound' as const : filmSrcKind(clip.src),
      own: own.get(clip.id) ?? null,
      box: (clip.box as FilmBox | undefined) ?? null,
      reflows: reflows.has(clip.id),
      size: clip.size ?? null,
      /* the stage behind it filled: the canvas whatever its shape, as a cover (#674) */
      fit: /--of-fill\s*:\s*(?!none\b)\S/.test(String(clip.style ?? '')) ? 'blur' : looks.get(clip.id)?.fit ?? null,
      position: positionOf(looks.get(clip.id)?.position),
    })));
    return [
      { op: 'stage', w: size.w, h: size.h },
      ...fitToCanvas(clips, stage, size).flatMap((fit) => [
        { op: 'set' as const, clip: fit.id, field: 'box', value: fit.box },
        ...(fit.size ? [{ op: 'set' as const, clip: fit.id, field: 'size', value: fit.size }] : []),
      ]),
    ];
  }, [stage, spans, film.film]);
  /* a canvas size shown on the picture while its width or height is dragged, not kept yet */
  const [canvasDraft, setCanvasDraft] = React.useState<{ w: number; h: number } | null>(null);
  const shownStage = canvasDraft ?? stage;
  /* the picture is the canvas, nothing around it: another shape is another canvas (a delivery frame is the export's) */
  const frameBox = React.useMemo(() => filmFrameBox(shownStage, 'native'), [shownStage]);
  const previewCanvas = React.useCallback((size: { w: number; h: number } | null) => {
    const value = film.film;
    if (!value) return;
    if (!size || (size.w === stage.w && size.h === stage.h)) {
      setCanvasDraft((cur) => { if (cur) preview.current?.update(value); return null; });
      return;
    }
    let shown: Film;
    try { shown = applyOps(structuredClone(value), canvasOps(size)) as Film; } catch { return; }
    setCanvasDraft(size);
    preview.current?.update(shown);
  }, [film.film, stage, canvasOps]);
  const changeCanvas = React.useCallback((next: FilmFrameId, given?: { w: number; h: number }) => {
    const size = given ?? canvasFor(stage, next);
    setCanvasDraft(null);
    if (size.w === stage.w && size.h === stage.h) { if (canvasDraft && film.film) preview.current?.update(film.film); return; }
    void edit(canvasOps(size), 'plugin.cut.history.stepEdit');
  }, [edit, stage, canvasOps, canvasDraft, film.film]);
  const stageFullRef = React.useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = React.useState(false);
  /* the film's covers: the tile at the head of the main track opens the cover design (cover/CoverDesigner), a large
     window over the edit, which shows the edit's own player over its cover while a moment of the film is picked: the
     stage lifted into the page's top layer (the film library's use-film-cover); the film stays as it is under it */
  const cover = useFilmCover({
    projectId, stage: film.film?.stage, preview, lifted: stageFullRef, veiled: () => stageFullRef.current?.closest('[data-viewer-picture]'),
    skim: skimPreview, within: pictureAt, head: () => player.current.time(), pause: () => pauseRef.current(), say: toast,
  });
  const coverLive = cover.live;
  const coverLiveOn = coverLive != null;
  /** How loud the film is heard in full screen; the film and its exports keep their own levels. */
  const [heard, setHeard] = React.useState({ volume: 1, muted: false });
  React.useEffect(() => {
    const onChange = () => {
      const active = document.fullscreenElement === stageFullRef.current && !!stageFullRef.current;
      if (!active && fullscreenScrubResume.current !== null) fullscreenScrubCommit(player.current.time() * 1000);
      setFullscreen(active);
      /* only full screen has a volume: turned down there, the film is not left silent with nothing here to say so */
      if (!active) setHeard({ volume: 1, muted: false });
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [fullscreenScrubCommit]);
  const toggleFullscreen = React.useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stageFullRef.current?.requestFullscreen();
  }, []);
  const { volume, muted } = heard;
  React.useLayoutEffect(() => {
    const current = player.current;
    const audible = !current.muted && current.volume > 0;
    current.setVolume(volume);
    current.setMuted(muted);
    if (audible && (muted || volume === 0)) filmProgress(projectId, (session) => session.silence());
  }, [projectId, volume, muted]);
  const sound = {
    volume, muted,
    onVolume: (v: number) => setHeard({ volume: v, muted: false }),
    /* dragged down to nothing it is silent without being muted: unmuting it then is full volume */
    onToggleMute: () => setHeard(volume ? { volume, muted: !muted } : { volume: 1, muted: false }),
  };
  const [rate, setRateState] = React.useState(1);
  /** Play at this speed from now on (the viewer's playback settings, the full-screen player's). */
  const setSpeed = React.useCallback((speed: number) => {
    player.current.setRate(speed);
    speedRef.current = player.current.rate;
    setRateState(player.current.rate);
  }, []);
  /* full screen only: elsewhere K, M, C and F are the editor's keys */
  useFullscreenKeys({
    enabled: fullscreen,
    onToggle: toggle,
    onToggleMute: sound.onToggleMute,
    onExit: toggleFullscreen,
  });

  /*
   * ── keys (lib/keymap, the scheme chosen in Settings; by default): Space plays, J / K / L shuttle, I / O mark a range,
   * ← / → step a frame (⇧ ten), ↑ / ↓ go from cut to cut, ⌘Z / ⇧⌘Z undo; the timeline's own (⌘B, Q / W, ⌥← / →, N…)
   * through its commands. Not while typing, nor in a dialog. ──
   */
  const tabbed = React.useRef(false);
  React.useEffect(() => {
    const byKey = (e: KeyboardEvent) => { if (e.key === 'Tab') tabbed.current = true; };
    const byPointer = () => { tabbed.current = false; };
    window.addEventListener('keydown', byKey, true);
    window.addEventListener('pointerdown', byPointer, true);
    return () => { window.removeEventListener('keydown', byKey, true); window.removeEventListener('pointerdown', byPointer, true); };
  }, []);
  /* K (stop) held down: J and L (back, forward) step a frame (K+J, K+L) */
  React.useEffect(() => {
    const up = (e: KeyboardEvent) => {
      const key = parseCombo(comboOf({ key: e.key, code: e.code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, MAC) ?? '')?.key;
      if (key && currentKeymap()['shuttle-stop'].some((combo) => parseCombo(combo)?.key === key)) kHeld.current = false;
    };
    const lost = () => { kHeld.current = false; };
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', lost);
    return () => { window.removeEventListener('keyup', up, true); window.removeEventListener('blur', lost); };
  }, []);
  /**
   * With an app that has a chat (lib/host.ts `refer`): ⌘L (Ctrl+L) references what is selected (selectedRefs). True:
   * the key was taken.
   */
  const referKeysRef = React.useRef<(event: KeyboardEvent) => boolean>(() => false);
  referKeysRef.current = (event) => {
    const refer = refChat.refer;
    const el = event.target as HTMLElement | null;
    if (!refer || event.defaultPrevented || isTypingTarget(el) || el?.closest?.('[role="dialog"]')) return false;
    if (keyAction(event) === 'refer') {
      event.preventDefault();
      for (const ref of selectedRefs()) refer(ref);
      return true;
    }
    return false;
  };
  /* Esc ends Mark, and only that: the selection stays. Listened for from before the picture's and the timeline's own
     (a layout effect, once), so it is heard before them. In full screen, or with a crop open, Esc is theirs */
  const markEscRef = React.useRef<(event: KeyboardEvent) => void>(() => {});
  markEscRef.current = (event) => {
    if (!marking || fullscreen || event.key !== 'Escape' || isTypingTarget(event.target as HTMLElement | null)) return;
    if (document.querySelector('[role="menu"], [role="listbox"], [role="dialog"], [data-popover-panel], [data-stage-busy]')) return;
    const viewer = stageFullRef.current;
    if (!viewer || viewer.closest('[inert]') || !viewer.getClientRects().length) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    setMarking(false);
  };
  React.useLayoutEffect(() => {
    const onKey = (event: KeyboardEvent) => markEscRef.current(event);
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  /* the keys, read fresh each time (they act on what is selected and marked now) */
  const keyNowRef = React.useRef<(event: KeyboardEvent) => void>(() => {});
  keyNowRef.current = (event) => {
    /* Delete / Backspace inside a color filter pill, card, menu or dot never deletes a clip */
    if (shouldBlockColorFilterKey((event.target as EventTarget | null) || document.activeElement, event.key, keyAction(event))) return;
    /* the edit's keys are its own while it is shown: not under a page drawn over it (the Community, the library: the
       editor is inert then), nor while another workbench is shown in its place */
    const viewer = stageFullRef.current;
    if (viewer && (viewer.closest('[inert]') || !viewer.getClientRects().length)) return;
    if (referKeysRef.current(event)) return;
    const el = event.target as HTMLElement | null;
    /* the cover design (a window over the edit) has keys of its own */
    if (document.querySelector('[data-cover-design]')) return;
    let cmd = keyAction(event);
    // Also accept Ctrl+Z on macOS for a parameter step, without changing other shortcuts.
    if (!cmd && event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'z') {
      const step = (event.shiftKey ? film.steps.undone : film.steps.done).at(-1);
      if (step?.outside && paramSteps.current.has(step.outside.redo)) cmd = event.shiftKey ? 'redo' : 'undo';
    }
    if (cmd === 'undo' || cmd === 'redo') {
      const dialog = el?.closest('[role="dialog"]');
      if (event.defaultPrevented || event.isComposing || isTypingTarget(el) || (dialog && !dialog.hasAttribute('data-color-filter-card'))) return;
      /* not checked against canUndo: a nudge on the picture not written yet is written first, and is the step undone */
      event.preventDefault();
      stepHistory(cmd);
      return;
    }
    if (cmd === 'play-pause') {
      if (!inFront || !projectTakesKey(event, viewer)) return;
      if (el?.closest?.('[data-studio-library]') ? isTextField(el) : isTypingTarget(el)) return;
      if (event.repeat) { event.preventDefault(); return; }
      if (el?.closest('[role="dialog"]')) return;
      if (tabbed.current && el?.closest('button, a, [role="button"]')) return;
      event.preventDefault();
      const active = document.activeElement;
      if (!tabbed.current && active && active !== document.body && 'blur' in active) (active as HTMLElement).blur();
      if (!player.current.playing && !pickedMedia) {
        const from = timelineCommands.current?.takeSkim();
        if (from != null) seek(from);
      }
      toggle();
      return;
    }
    if (event.defaultPrevented || isTypingTarget(el) || el?.closest?.('[role="dialog"]')) return;
    /* Esc lets the range go as it lets the selection go (those listen on their own); a menu or a panel open takes it */
    if (event.key === 'Escape' && !document.querySelector('[role="menu"], [role="listbox"], [data-popover-panel]')) {
      if (dismissLibraryPreview.current()) { event.preventDefault(); return; }
      if (markedRange) setMarkedRange(null);
    }
    if (!cmd) return;
    /* a menu or a list open has the arrows; a slider (the ruler, a volume) steps itself with ← / → */
    if (el?.closest?.('[role="menu"], [role="listbox"]') && (/^(frame|second|prev|next|start|end|nudge|overwrite-track)/.test(cmd))) return;
    if (el?.closest?.('[role="slider"], input[type="range"]') && /^(frame|second|start|end)/.test(cmd)) return;
    const commands = timelineCommands.current;
    const now = player.current.time() * 1000;
    const go = (ms: number) => { pause(); seek(Math.max(0, Math.min(totalMs, ms))); };
    const take = () => event.preventDefault();
    const once = !event.repeat;
    switch (cmd) {
      case 'export':
        if (keptOver || fullscreen) return;
        take();
        if (once && !exportOpen) openFilmExport();
        return;
      case 'preview-fullscreen':
        if (!(totalMs > 0)) return;
        take();
        if (once) toggleFullscreen();
        return;
      case 'shuttle-back': case 'shuttle-stop': case 'shuttle-forward': {
        /* the source viewer has its own playhead: J / K / L are the film's only while the film is shown */
        if (pickedMedia || !(totalMs > 0)) return;
        take();
        if (cmd === 'shuttle-stop') { kHeld.current = true; if (once) shuttle('k'); return; }
        if (kHeld.current) { stepBy(cmd === 'shuttle-back' ? -1 : 1); return; }
        if (once) shuttle(cmd === 'shuttle-back' ? 'j' : 'l');
        return;
      }
      case 'mark-in': case 'mark-out':
        if (!(totalMs > 0)) return;
        take();
        if (once) markTimelineRange(cmd === 'mark-in' ? 'in' : 'out', now);
        return;
      case 'clear-range':
        if (!markedRange) return;
        take();
        setMarkedRange(null);
        return;
      case 'go-in': case 'go-out':
        if (!markedRange) return;
        take();
        go(cmd === 'go-in' ? markedRange.startMs : markedRange.endMs);
        return;
      case 'loop':
        take();
        if (once) setLoop((on) => !on);
        return;
      case 'compare-grades': {
        take();
        if (once) {
          applyCompareMode(nextAfterShiftD(compareMode));
        }
        return;
      }
      case 'mark-picture':
        if (!refChat.refer || fullscreen || pickedMedia) return;
        take();
        if (once) setMarking((on) => !on);
        return;
      case 'safe-area':
        take();
        if (!once) return;
        /* no button says they are there: how to be rid of them is said as they appear */
        if (!safeArea) toast.show(t('plugin.cut.viewer.safeAreaOn').replace('{key}', keyHint('safe-area') ?? ''));
        setSafeArea(!safeArea);
        return;
      case 'play-range':
        if (!(totalMs > 0)) return;
        take();
        if (!once) return;
        if (markedRange) playRange(markedRange); else toggle();
        return;
      case 'frame-back': case 'frame-forward': case 'jump-back': case 'jump-forward': case 'start': case 'end': {
        /* a file shown in the film's place steps itself (SourcePreview); a still has nowhere to go */
        if (!(totalMs > 0) || (pickedMedia && !previewPaused && /^(video|audio|mg)$/.test(pickedMedia.kind))) return;
        take();
        /* a frame, or ten (⇧) */
        if (cmd === 'start' || cmd === 'end') { pause(); stepTo(cmd === 'start' ? 0 : totalMs); } else stepBy((cmd.endsWith('back') ? -1 : 1) * (cmd.startsWith('jump') ? JUMP_FRAMES : 1));
        return;
      }
      case 'prev-cut': case 'next-cut': {
        if (!(totalMs > 0)) return;
        take();
        const to = nextCut(cutPoints(tracksRef.current), now, cmd === 'next-cut' ? 1 : -1);
        if (to != null) go(to);
        return;
      }
      case 'toggle-clip': {
        const edits = toggleClipEdits(selectedClips);
        if (!edits.length) return;
        take();
        if (once) void editBlocks(edits);
        return;
      }
      case 'duplicate':
        if (!selectedBlocks.length) return;
        take();
        if (once) void duplicateBlocks(selectedBlocks);
        return;
      case 'add-marker': case 'next-marker': case 'prev-marker':
        /* markers (use-editor-tools): the film's, while the film is shown */
        if (pickedMedia || !(totalMs > 0) || !once) return;
        take();
        tools.onKey(cmd);
        return;
      case 'insert-source': case 'overwrite-source':
        /* the source viewer's keys (it takes them first while it is up) */
        return;
      case 'range-clip': {
        /* ⇧X: the range is the selected clips' span */
        if (!selectedBlocks.length) return;
        take();
        rangeFromClips();
        return;
      }
      case 'copy-attrs': if (!selectedBlocks.length) return; take(); if (once) copyAttrs(selectedClips); return;
      case 'paste-attrs': if (!selectedBlocks.length) return; take(); if (once) askPasteAttrs(selectedClips); return;
      case 'speed': {
        /* ⌘R: with nothing selected, the whole film's speed; else the selected clips' speed, in the inspector (one
           clip's, or many at once) */
        if (!once) return;
        if (!selectedBlocks.length) {
          if (!filmRef.current?.tracks.some((tr) => tr.clips.length)) return;
          take();
          setRetimeOpen(true);
          return;
        }
        take();
        setInspectorContent('selection');
        setInspectorOpen(true);
        /* the number beside the slider: typed into at once */
        window.setTimeout(() => document.querySelector<HTMLInputElement>(`[data-speed-field] input[aria-label="${t('plugin.cut.inspector.speed')}"]:not([type=range])`)?.focus(), 80);
        return;
      }
      case 'compound': {
        /* ⌥G: the selected clips made one compound clip */
        const picked = selectedBlocks.filter((b) => b.clipId);
        if (!picked.length || !once) return;
        take();
        void makeCompound(picked).then((err) => { if (err) toast.showError(err); });
        return;
      }
      case 'uncompound': {
        /* ⌥⇧G: the selected compound clip taken apart */
        const held = selectedBlocks.find((b) => compoundFolder(b.src));
        if (!held || !once) return;
        take();
        void breakCompound(held).then((err) => { if (err) toast.showError(err); });
        return;
      }
      case 'detach-audio': {
        /* ⇧⌃S: the selected videos' sounds, each on a track of its own */
        const videos = selectedBlocks.filter(hasSoundToDetach);
        if (!videos.length || !once) return;
        take();
        void detachAudio(videos).then((err) => { if (err) toast.showError(err); });
        return;
      }
      default:
        break;
    }
    if (!commands || !timelineOpen) return;
    switch (cmd) {
      case 'freeze-frame':
        if (!pickedMedia && selectedBlocks.length === 1) {
          take();
          if (once) tools.freezeSelected(selectedBlocks);
        }
        return;
      case 'split': take(); if (once) commands.split(); return;
      case 'split-all': take(); if (once) commands.splitAll(); return;
      case 'cut': if (!selectedBlocks.length) return; take(); if (once) commands.cut(); return;
      case 'nudge-back': case 'nudge-forward':
        if (!selectedBlocks.length) return;
        take();
        commands.nudge(cmd === 'nudge-back' ? -1 : 1);
        return;
      case 'overwrite-track-down': case 'overwrite-track-up':
        if (!selectedBlocks.length) return;
        take();
        if (once) commands.overwriteTrack(cmd === 'overwrite-track-up' ? -1 : 1);
        return;
      case 'zoom-fit': take(); commands.zoomFit(); return;
      case 'zoom-in': case 'zoom-out': case 'zoom-reset':
        /* pressed in the picture (the film's frame passes its keys on, with no target here); the window's own presses
           are the timeline's (Timeline zooms on them itself) */
        if (event.target) return;
        take();
        commands.zoom(cmd);
        return;
      case 'toggle-skimming': take(); if (once) commands.toggleSkimming(); return;
      case 'select-left': case 'select-right': take(); if (once) commands.selectSide(cmd === 'select-left' ? -1 : 1); return;
      case 'ripple-start': take(); if (once) commands.rippleTrimStart(); return;
      case 'ripple-end': take(); if (once) commands.rippleTrimEnd(); return;
      /* R: speed by dragging edges on or off, on the selected clips (or the one under the playhead) */
      case 'speed-handles': take(); if (once) commands.speedHandles(); return;
      case 'toggle-snap': case 'toggle-magnet': case 'toggle-linkage': {
        take();
        if (!once) return;
        const pref = cmd === 'toggle-snap' ? 'snap' : cmd === 'toggle-magnet' ? 'magnet' : 'linkage';
        const on = !readTimelinePrefs()[pref];
        if (pref === 'snap') commands.toggleSnap();
        else if (pref === 'magnet') commands.toggleMagnet();
        else commands.toggleLinkage();
        toast.show(`${t(`plugin.cut.timeline.${pref}`)} · ${t(`plugin.cut.timeline.${pref}${on ? 'On' : 'Off'}`)}`);
        return;
      }
      default:
    }
  };
  /* the same keys pressed while the picture has focus come through the preview (key events stay in their document) */
  const onKeyRef = React.useRef<(event: KeyboardEvent) => void>(() => {});
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => keyNowRef.current(event);
    onKeyRef.current = onKey;
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  /* ⌘V with the picture's keyboard pastes what was copied last, as the timeline's does (which does not hear it) */
  const pasteKeyRef = React.useRef<() => void>(() => {});
  pasteKeyRef.current = () => {
    if (!layerBoardRef.current && !clipboard.length) return;
    void pasteAt({ hovered: null, selected: selectedBlocks[0]?.id ?? null }, timeRef.current).then((f) => { if (f) toast.show(f); });
  };
  const previewKey = React.useCallback((event: KeyboardEvent) => {
    if (keyAction(event) === 'paste' && !event.defaultPrevented) { event.preventDefault(); pasteKeyRef.current(); return; }
    onKeyRef.current(event);
  }, []);

  /* ── top bar: title, menus, panels ── */
  /* the tracks' names (V2, V1, A1), and the project the film is kept in, for the inspector */
  const trackBadges = React.useMemo(() => filmTrackBadges(film.film?.tracks ?? []), [film.film?.tracks]);
  const projectPath = loaded?.project.path;
  const draftProject = React.useMemo<DraftProject | null>(() => (projectPath ? {
    id: projectId, name: title, path: projectPath, rename: renameProject, reveal: () => reveal(''),
  } : null), [projectId, title, projectPath, renameProject, reveal]);
  /* what the cover design is given of the film (cover/CoverDesigner CoverFilm): its picture at a moment from the clip
     there, a picture the timeline has drawn already when it has one near it (shown at once), else that clip's own (a
     page drawn alone, a video's frame, a picture as it is: never the whole film drawn again); where the main track's
     shots start; what the cover shows at once as it opens (the viewer's picture, taken as it is pressed); and the edit's
     own player, which shows a moment as it is picked and is lifted over the cover meanwhile (coverLive) */
  const loadedThumbsRef = React.useRef(loadedThumbs);
  loadedThumbsRef.current = loadedThumbs;
  const coverFrameAt = React.useCallback((ms: number, w: number, stepMs = 100): string | null => {
    const picture = (b: TimelineBlock) => (b.kind === 'video' || b.kind === 'mg') && b.src != null && !b.cue && !b.noLength && b.startMs <= ms && ms < b.endMs;
    const main = tracksRef.current.find((tr) => tr.main);
    const b = main?.blocks.find(picture) ?? blocksRef.current.find(picture);
    if (!b?.src) return null;
    const version = mtimeOf.get(b.src) ?? 0;
    if (PICTURE_FILE.test(b.src)) return `${folder}${b.src.split('/').map(encodeURIComponent).join('/')}?v=${version}`;
    const token = b.clipId ? tweakTokens.get(b.clipId) : undefined;
    const into = freezeSourceMs(b, ms) ?? 0;
    /* the timeline's own picture of this clip nearest the moment, within half of what one stands for */
    const prefix = `${version}${token ? `.${token}` : ''}:${clipThumbId(b)}@`;
    let near: string | null = null;
    let best = stepMs / 2;
    for (const [key, url] of loadedThumbsRef.current) {
      if (!key.startsWith(prefix)) continue;
      const d = Math.abs(Number(key.slice(prefix.length, key.indexOf('#', prefix.length))) - into);
      if (d <= best) { best = d; near = url; }
    }
    if (near) return near;
    /* else asked for on a grid (a tenth of a second, a frame closer in), so the same moment is the same picture */
    const unit = stepMs < 100 ? 1000 / 30 : 100;
    return `/api/projects/${encodeURIComponent(projectId)}/media?what=frame&path=${encodeURIComponent(b.src)}&ms=${Math.round(Math.round(into / unit) * unit)}&w=${w}&v=${version}${filmSrcIsPage(b.src) ? `.${pageFilesTick}` : ''}${token ? `.${token}&clip=${encodeURIComponent(b.clipId!)}` : ''}`;
  }, [projectId, folder, mtimeOf, tweakTokens, pageFilesTick]);
  const coverShots = React.useMemo(() => {
    const main = timelineTracks.find((tr) => tr.main);
    return [...new Set((main?.blocks ?? []).filter((b) => (b.kind === 'video' || b.kind === 'mg') && !b.cue).map((b) => Math.round(b.startMs)))].sort((a, b) => a - b);
  }, [timelineTracks]);
  /* captions of what is said (the library's captions): what went wrong, shown there; with no service to transcribe, it opens Services */
  const [subtitleProblem, setSubtitleProblem] = React.useState<{ text: string; connect: boolean } | null>(null);
  const [captionsMaking, setCaptionsMaking] = React.useState(false);
  /**
   * The library's New captions of what is said: by every clip with a transcript and those ticked; in the words said
   * (`original`, on the track of speech, else a new one), translated (on a track of its own), or both.
   */
  const makeCaptions = React.useCallback(async ({ original, translate }: CaptionsMake) => {
    setSubtitleProblem(null);
    setCaptionsMaking(true);
    try {
      const chosen = heardClips.filter((h) => h.transcribed || captionPicked.has(h.clipId));
      /* the chosen clips with no transcript yet are transcribed first; those with one are used as they are (a voice made
         with its words timed is never heard again), and made captions even when the rest cannot be transcribed (which
         the library then says, and why) */
      const need = [...new Set(chosen.filter((h) => !h.transcribed).map((h) => h.src))];
      if (need.length) {
        const r = await subs.transcribe(need);
        if (!r.ok) {
          setSubtitleProblem({ text: r.error ?? '', connect: !!r.needsTranscriber });
          if (!chosen.some((h) => h.transcribed)) return;
        }
      }
      /* what speaks is what has its words (a clip not ticked has none): the captions follow whatever speaks from now on */
      const src = original ? await captionsFromSpeech(null) : null;
      if (original && !src) return;
      if (translate && src) await translateTrack({ src }, translate);
      else if (translate) {
        /* the translation alone: of what is said, kept nowhere in the words said */
        const got = await fetch(`/api/plugins/film/projects/${encodeURIComponent(projectId)}/caption-tracks/speech`).then((r) => (r.ok ? r.json() : null), () => null) as { text?: string } | null;
        if (!got?.text?.includes('-->')) { toast.show(t('plugin.cut.timeline.captionsNone')); return; }
        await translateTrack({ text: got.text, name: `${t('plugin.cut.captionTrack.fileName')}.${translate}` }, translate);
      }
    } finally { setCaptionsMaking(false); }
  }, [subs, heardClips, captionPicked, captionsFromSpeech, translateTrack, projectId, toast, t]);
  /** The library's New captions of a subtitle file: as it is, translated, or both. */
  const captionsFromFile = React.useCallback(async (file: File, { original, translate }: CaptionsMake) => {
    setCaptionsMaking(true);
    try {
      const src = original ? await newCaptionTrack(file) : null;
      if (original && !src) return;
      if (translate) await translateTrack(src ? { src } : { text: await wordsOf(file), name: `${file.name.replace(/\.[^.]+$/, '')}.${translate}` }, translate);
    } finally { setCaptionsMaking(false); }
  }, [newCaptionTrack, translateTrack]);
  /* the project's version history is the shell's (shell/history); what it asks of the edit is given with the rest
     below (provide): before it saves a version or puts files back, playing stopped and the edits still waiting to be
     written landed first, so the version holds what the person sees and a restore is not undone by them; once a
     version is put back, here or in another window, the folder's files changed under the editor: its undo steps were
     of the film before, and the film, its settings, markers and captions are read again (each where it is kept:
     use-editor-tools, use-film-subtitles, caption-tracks) */
  const forHistory = React.useRef({ settle: () => film.settled(), restored: () => {} });
  forHistory.current = {
    settle: () => { pause(); return film.settled(); },
    restored: () => {
      film.forget();
      readFilm();
      void filmApi.settings(projectId).then(setSettings, () => {});
    },
  };
  /* the picture's menu is built before this: it reaches export through a ref */
  const exportTrayRef = React.useRef<ExportTrayHandle>(null);
  const openClipExport = React.useCallback((clipId: string) => {
    if (!(totalMs > 0)) { toast.show(t('plugin.cut.project.filmNotReady')); return; }
    setExportTarget({ kind: 'clip', id: clipId });
  }, [totalMs, toast, t]);
  openClipExportRef.current = openClipExport;
  const openMediaExport = React.useCallback((ids: string[]) => setExportTarget({ kind: 'media', ids }), []);
  const mediaBlocks = React.useMemo(() => exportMediaBlocks(timelineTracks), [timelineTracks]);
  const mgBlocks = React.useMemo(() => exportMgBlocks(timelineTracks), [timelineTracks]);
  const missingMediaClips = React.useMemo(() => (
    mediaTrouble.size ? exportMissingClips(film.film, timelineTracks, (src) => mediaTrouble.get(src) === 'missing') : []
  ), [film.film, timelineTracks, mediaTrouble]);
  const textFaces = React.useMemo(() => (exportOpen && film.film ? exportTextFaces(film.film, timelineTracks) : []), [exportOpen, film.film, timelineTracks]);
  const exportFilm = React.useMemo(
    () => (film.film ? filmShape(film.film as unknown as FilmDoc, info?.spans ?? [], mediaFacts) : null),
    [film.film, info, mediaFacts],
  );
  const exportStripPreview = React.useMemo(() => {
    if (!exportOpen || !film.rev || candidate || filmProblem || previewError || !/^Win/i.test(navigator.platform)) return;
    return stripPreview(projectId, timelineTracks, mtimeOf, strips, loadedThumbs, mediaTrouble);
  }, [exportOpen, film.rev, candidate, filmProblem, previewError, projectId, timelineTracks, mtimeOf, strips, loadedThumbs, mediaTrouble]);

  /* what the shell reaches of the edit when it needs it (shell/frame): the picture drawn again, the files the film
     plays; what changing the workbench shown asks of the edit (playing stopped); what the
     layout reads of the edit's panes; what the library does here; and what the edit has on the top bar (below). The
     edit's own functions are called as the latest render made them */
  const forShell = React.useRef({ receiveMedia, listing });
  forShell.current = { receiveMedia, listing };
  /* what others put in the film (openfilm/studio addTo: the canvas's file, or its cut, then the film shown), by path;
     the links to the film it shows (lib/links: a clip, a moment, a stretch, as the app's commands they stand for); and
     the app's commands that are the edit's (openfilm/studio onCommand) */
  React.useEffect(() => {
    if (!inFront) return undefined;
    const show = (link: string) => {
      const command = filmCommandOf(parseLink(link)?.fragment ?? null);
      if (command) hostCommands.current(command);
    };
    const describe = (link: string) => describeFilm.current(link);
    const leaveEdit = provide('cut', {
      opens: [FILM],
      show,
      describe,
      /* a subtitle line pressed in the chat is marked, its panel opened on it; a track's clips selected. The rest of the
         film's things are their links (show) */
      reveal: (reference) => {
        const ref = filmRefOf(reference);
        if (ref?.kind !== 'subtitle' && ref?.kind !== 'track') return false;
        hostCommands.current(filmCommandOfRef(ref));
        return true;
      },
      hover: (reference) => setChatFilmRef(filmRefOf(reference)),
      draft: (references, numbers) => setDraftMarks(draftMarksOf(references.map(filmRefOf), numbers)),
      frame: (reference) => { const ref = filmRefOf(reference); return ref ? filmFrame(ref) : null; },
      add: (paths, { show, openingTitle, fromCanvas }) => {
        const { listing: listed } = forShell.current;
        const all = listed ? [...listed.files, ...listed.pages] : [];
        const files = paths.flatMap((path) => all.find((f) => f.path === path) ?? []);
        void forShell.current.receiveMedia(files, show, paths.length === 1 ? openingTitle : undefined, fromCanvas);
      },
      settle: () => forHistory.current.settle(),
      restored: () => forHistory.current.restored(),
    });
    return () => { leaveEdit(); };
  }, [inFront]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => onCommand((command) => { if (inFrontRef.current) hostCommands.current(command); }), []);
  /* the window is laid out by the shell (shell/layout); how the edit's blocks are drawn there is given here, for
     wherever they are and for the layout's menu, which draws each arrangement with it: each shown or not, its size
     (the layers' kept width while hidden, which rearranging begins from), its seam, and the timeline's fit */
  const blockSizer = React.useCallback<BlockSizer>((room, places, free) => {
    const drawn = editSizes(room, places, free);
    return {
      viewer: { shown: true, size: 0 },
      layers: { shown: drawn.layersShown, size: drawn.layersShown ? drawn.layersShownWidth : drawn.layersWidth, seam: { min: 180, minRest: MIN_VIEWER, label: t('plugin.cut.layers.resize') } },
      inspector: { shown: drawn.inspectorShown, size: drawn.inspectorShownWidth, seam: { min: MIN_INSPECTOR, minRest: MIN_VIEWER, label: t('plugin.cut.inspector.resize') } },
      timeline: { shown: drawn.timelineShown, size: drawn.timelineShownHeight, seam: { min: drawn.timelineMinHeight, minRest: MIN_STAGE_H, label: t('plugin.cut.timeline.resize') }, fit: timelineFit },
    };
  }, [editSizes, timelineFit, t]);
  /* the library is the shell's (shell/library); what it does in the edit is given here: a file of the media pane put in
     the film at the playhead or taken in hand (shown in the viewer and the inspector), the library's things added or
     tried over the picture, the captions, the voices. Each the same one until it changes (useSteady) */
  /* the captions' panel of the edit's toolbar: where its button is while it is open */
  /* the timeline's 字幕: captions made in the inspector (components/CaptionsMaker); pressed again, the selection again */
  const makingCaptions = inspectorOpen && inspectorContent === 'make-captions';
  const toggleCaptions = () => {
    if (makingCaptions) { setInspectorContent('selection'); return; }
    setInspectorContent('make-captions');
    setInspectorOpen(true);
  };
  const libraryCaptions = useSteady<CaptionsActions>({
              heard: heardClips, making: captionsMaking || subs.transcribing, problem: subtitleProblem,
              picked: captionPicked, pick: pickCaptionClip, choosing: setCaptionChoosing,
              speechTrack: speechRow?.badge ?? null, captionTrack: captionRow?.badge ?? null,
              speechAuto: Boolean(speechSrc && cuesOf(speechSrc) && untouchedSpeech(cuesOf(speechSrc)!)),
              make: (o) => void makeCaptions(o), connect: () => { setSubtitleProblem(null); openSettings('models'); },
              fromFile: (file, o) => void captionsFromFile(file, o), addOne: () => void captionHere(),
              addTrack: async () => { await newCaptionTrack(null); },
  });
  const libraryPreview = useSteady({ bar: libraryPreviewBar, picture: fullscreen ? null : libraryPreviewPicture, dismissRef: dismissLibraryPreview, begin: beginLibraryPreview });
  const generationCuts = () => LIBRARY_GENERATION_ENABLED
    ? pictureCuts(editModelOf(tracksRef.current.filter((track) => !track.hidden), clipLinks), clipFacts)
    : [];
  const assetGeneration = useLibraryGeneration({
    projectId, folder: loaded?.project.path,
    tracks: () => tracksRef.current,
    target: () => timelineCommands.current?.target() ?? generationTrack,
    time: () => timeRef.current,
    cut: () => {
      const cuts = generationCuts();
      if (!cuts.length) return null;
      const target = library.cutHere()?.cut;
      return cuts.find((cut) => cut.a === target?.a && cut.b === target.b) ?? null;
    },
    canCut: (cut) => generationCuts().some((candidate) => candidate.a === cut.a && candidate.b === cut.b),
    speech: () => {
      const at = timeRef.current;
      const heard = new Set(heardClips.map((clip) => clip.clipId));
      const rows = tracksRef.current.filter((row) => !row.hidden && !row.muted && !row.locked);
      const blocks = rows.flatMap((row) => row.blocks).filter((block) => block.clipId && heard.has(block.clipId));
      return blocks.find((block) => selectedClips.some((b) => b.clipId === block.clipId))
        ?? blocks.find((block) => block.startMs <= at && at < block.endMs) ?? null;
    },
    stage: () => stageRef.current,
    pending: setGenerationDrop,
    edit, transition: askTransition,
    done: (name) => toast.show(t('plugin.cut.assetDrawer.added').replace('{name}', name)),
  });
  const generationActions = useSteady(assetGeneration);
  const libraryActions = useSteady({ ...library.actions, ...(LIBRARY_GENERATION_ENABLED ? { generation: generationActions } : {}) });
  const shellLibrary = useSteady({
    add: (file: WorkspaceResource, saved: boolean) => { if (saved) void placeSaved(file, { atPlayhead: true }); else void addMedia(file, { atPlayhead: true }); },
    placePart,
    pickedPath: pickedMedia?.path ?? null, pickedSaved, pickedFrom: pickedFrom?.project ?? null,
    pick: (file: WorkspaceResource | null, how?: { saved?: boolean; quiet?: boolean; from?: { project: string; sources: MediaSources } }) => {
      /* with the canvas over the viewer: in hand only, nothing paused or opened */
      if (how?.quiet) { setPickedMedia(file); setPickedSaved(false); setPickedFrom(null); return; }
      pickMedia(file);
      if (how?.saved) setPickedSaved(Boolean(file));
      if (how?.from && file) setPickedFrom(how.from);
    },
    usedSrcs, onDropClipsForAssets: dropClipsForAssets, litPath: chatPoint?.file ?? null,
    actions: libraryActions, tried: libraryTrial?.id ?? null, templateStatus,
    preview: libraryPreview, captions: libraryCaptions, speak: speakVoice, recorder,
  });
  /* the top bar is the shell's (shell/top-bar); what the edit has on it is given here, and drawn there in the shell's
     own React root: the edit's own buttons (its export and the exports' tray: the
     canvas has its own bars), the picked keyframes' menu, which is kept in the bar, what the edit knows of the film
     for the project's card. Each the same one until what it shows
     changes: the buttons call the edit's functions as the latest render made them */
  const pressedExport = React.useRef<ReturnType<typeof startExportSnapshot>>(null);
  const pausedFrame = () => markedRange || playing || playPending.current || shuttleFrame.current || previewError
    || filmProblem || candidate || pickedMedia || libraryTrial || trialShown || missingHere || preparingHere || ungraded || agentWorking
    ? null : preview.current?.pausedFrame?.(timeRef.current / 1000) ?? null;
  const barDoes = useSteady({
    pressExport() {
      pressedExport.current = null;
      if (!studioHost?.capture || !/^Win/i.test(navigator.platform) || !film.rev) return;
      const frame = pausedFrame();
      if (frame) pressedExport.current = startExportSnapshot(frame, {
        projectId, revision: film.rev, files: pageFilesTick, ms: timeRef.current,
      }, studioHost.capture);
    },
    askExport(pointer: boolean) {
      const take = pressedExport.current;
      pressedExport.current = null;
      openFilmExport(pointer && take ? take(pausedFrame()) : null);
    },
  });
  /* the film's export wherever a workbench of the film is shown (the edit, Screening…); not over the canvas, which
     makes material and has bars of its own */
  const exportAway = keptOver;
  const topBarTools = React.useMemo(() => (<>
    {exportAway ? null : (<>
    <Tooltip label={t('plugin.cut.projectMenu.export')} side="bottom" action="export">
      <button type="button" aria-label={t('plugin.cut.projectMenu.export')} aria-haspopup="dialog" aria-expanded={exportOpen} className={TOP_BTN} data-film-export=""
        onPointerDown={(e) => { if (e.button === 0) barDoes.pressExport(); }}
        onPointerCancel={() => { pressedExport.current = null; }}
        onClick={(e) => barDoes.askExport(e.detail > 0)}>
        <Upload size={16} />
      </button>
    </Tooltip>
    </>)}
    <ExportTray ref={exportTrayRef} projectId={projectId} onError={showError} timelines={timelinesHere.all}
      waitingForSeek={() => !!preview.current?.waitingForSeek?.()} />
  </>), [barDoes, exportAway, exportOpen, timelinesHere.all, projectId, showError, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const stageW = stage.w, stageH = stage.h, filmClips = film.film?.tracks.reduce((n, tr) => n + tr.clips.length, 0) ?? 0;
  /* what the edit knows of the film, said on the project's card: its length, its picture's size, its rate, its clips */
  const topBarAbout = React.useMemo(() => ({
    shape: { w: stageW, h: stageH },
    facts: [formatDuration(totalMs), `${stageW} × ${stageH}`, `${Math.round(projectFps * 100) / 100} fps`, filmClips === 1 ? t('plugin.cut.switcher.oneClip') : t('plugin.cut.switcher.clips').replace('{n}', String(filmClips))],
  }), [totalMs, stageW, stageH, projectFps, filmClips, t]);
  const shellTopBar = React.useMemo(() => ({ tools: topBarTools, menu: null, about: topBarAbout }), [topBarTools, topBarAbout]);
  usePublishWiring('cut', React.useMemo(() => ({
    reloadPicture,
    proxyWindows: (list) => preview.current?.proxyWindows?.(list),
    proxyFocus: () => {
      const t = player.current.time() * 1000;
      const focus: [string, number][] = [];
      for (const b of blocksRef.current) {
        if (b.kind !== 'video' || !b.src || b.off || t < b.startMs || t >= b.endMs) continue;
        const elapsed = b.reverse ? Math.max(0, b.endMs - t - 1) : t - b.startMs;
        focus.push([b.src, ((b.inMs ?? 0) + elapsed * (b.speed ?? 1)) / 1000]);
        if (focus.length === 6) break;
      }
      return focus;
    },
    srcsInUse: (atPlayhead = false) => {
      const t = player.current.time() * 1000;
      return blocksRef.current.flatMap((b) => b.src && (!atPlayhead || (b.startMs <= t && t < b.endMs)) ? [b.src] : []);
    },
    pause: () => pauseRef.current(),
    blocks: blockSizer,
    library: shellLibrary,
    /* the picture put away to get the edit back (Preview paused): nothing can be tried on it */
    hand: previewPaused ? undefined : cutHand.here.hand,
    topBar: shellTopBar,
  }), [blockSizer, shellLibrary, shellTopBar, reloadPicture, previewPaused, cutHand.here.hand]), projectId);

  /* The page is the shell's (shell/ProjectFrame), and so is its top bar (shell/top-bar). In the edit's own element are
     only the edit's panes; the edit's own dialogs, which lie over the page, are put into the shell's places from here. */
  /* the shell draws the loading screen, and why the project could not be read */
  if (failure || !loaded) return null;

  const viewerReady = Boolean(info);
  return (
    <BlockProject.Provider value={blockPlaces}>
          {/* the panes, each drawn into its block's place, which the shell lays out among the page's panels
              (shell/arrangement) with the seams between them */}
          <>
            <>
              {layersShown ? (
                <InBlock id="layers">
                  <div ref={layersPaneRef} className={`${PANE} flex-1 bg-[var(--bg-panel)]`} data-workspace-layers>
                    <LayersPanel
                      ask={askStage}
                      timeMs={timeMs}
                      playing={playing}
                      filmKey={layersKey}
                      clipOf={layerClipOf}
                      selected={layersSelected}
                      selectedClipLocs={selectedLocs}
                      captions={layerCaptions}
                      onSelectRows={selectLayerRows}
                      onPoint={setPointedLayer}
                      onToggle={toggleLayerRow}
                      onDelete={deleteLayerRow}
                      onMenu={openLayerMenu}
                      onRestack={restackLayers}
                      onNotify={toast.show}
                      width={layersShownWidth}
                      onClose={() => { setPointedLayer(null); setLayersPaneOpen(false); }}
                    />
                  </div>
                </InBlock>
              ) : null}

              <InBlock id="viewer" kept>
              <div className={`${PANE} min-w-0 flex-1 bg-[var(--bg-viewer)]`} data-viewer-pane="" inert={cover.open}>
                <div className={PANE_BAR}>
                  {/* in a browser, the library opened or closed (the layers are in the layout's menu); in the app, whose
                      chat has the library's button, the layers and the inspector shown or hidden where the arrangement has them */}
                  {!studioHost ? (
                  <Tooltip label={t('plugin.cut.assetDrawer.library')} side="bottom">
                    <button type="button" data-viewer-library="" aria-pressed={libraryPane.open} onClick={() => openLibrary(!libraryPane.open)}
                      aria-label={t('plugin.cut.assetDrawer.library')}
                      className={`${PANE_TOGGLE} ${libraryPane.open ? PANE_BTN_ON : ''}`}>
                      <LibraryBig size={PANE_TOGGLE_ICON} />
                    </button>
                  </Tooltip>
                  ) : own.places.layers ? (
                  <Tooltip label={t(layersShown ? 'plugin.cut.layers.hidePane' : 'plugin.cut.layers.showPane')} side="bottom">
                    <button type="button"
                      onClick={() => {
                        if (layersShown) { setPointedLayer(null); setLayersPaneOpen(false); return; }
                        setLayersPaneOpen(true);
                        /* asked for in a window too narrow for it: the inspector makes room */
                        if (!layersFit) setInspectorOpen(false);
                      }}
                      aria-label={t(layersShown ? 'plugin.cut.layers.hidePane' : 'plugin.cut.layers.showPane')}
                      className={`${PANE_TOGGLE} ${layersShown ? PANE_BTN_ON : ''}`}>
                      <Layers size={PANE_TOGGLE_ICON} />
                    </button>
                  </Tooltip>
                  ) : null}
                  <span className="min-w-0 flex-1" />
                  {own.places.inspector ? (
                  <Tooltip label={t(inspectorShown ? 'plugin.cut.inspector.hide' : 'plugin.cut.inspector.show')} side="bottom">
                    <button type="button" onClick={toggleInspector}
                      aria-label={t(inspectorShown ? 'plugin.cut.inspector.hide' : 'plugin.cut.inspector.show')}
                      className={`${PANE_TOGGLE} ${inspectorShown ? PANE_BTN_ON : ''}`}>
                      <Settings2 size={PANE_TOGGLE_ICON} />
                    </button>
                  </Tooltip>
                  ) : null}
                </div>
                <input ref={relinkInputRef} type="file" accept="video/*,image/*,audio/*" className="hidden"
                  onChange={(e) => {
                    const picked = e.target.files?.[0];
                    e.target.value = '';
                    const block = relinkTarget.current;
                    if (!picked || !block) return;
                    void onImport([picked], 'assets', () => {}).then(([landed]) => relinkBlock(block, landed ?? `assets/${picked.name}`), (err: Error) => toast.show(err.message));
                  }} />
                {pickedMedia && !previewPaused ? (
                  <div className="absolute inset-x-0 bottom-0 top-8 z-20">
                    {/* a bundle of Saved plays its page as its clip had it; any other bundle shows its picture */}
                    <SourcePreview file={pickedSaved && pickedMedia.bundle && !pickedMedia.bundle.page && !pickedMedia.bundle.file ? { ...pickedMedia, kind: 'image' } : pickedMedia} saved={pickedSaved} sources={pickedFar ?? pickedFrom?.sources ?? (pickedSaved ? savedSources : mediaSources)} onClose={() => pickMedia(null)} {...(pickedFar ? {} : { onPlace: placeFromSource, ...(chat.refer ? { onRefer: referFromSource } : {}) })} />
                  </div>
                ) : null}
                {dropped?.length || undone.length ? (
                  <div role="status" className="@container mx-3 mt-1.5 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg-raised)] px-3 py-1 text-[12.5px] text-[var(--text)]">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      {/* edits inside pages left out and clip edits changed back are one thing to the person: their edits, undone */}
                      <span className="min-w-0 basis-full truncate @xs:basis-0 @xs:flex-1" title={t('plugin.cut.project.editsUndone').replace('{n}', String(undoneCount))}>
                        <span className="hidden @xl:inline">{t('plugin.cut.project.editsUndone').replace('{n}', String(undoneCount))}</span>
                        <span className="@xl:hidden">{t('plugin.cut.project.editsUndoneShort').replace('{n}', String(undoneCount))}</span>
                      </span>
                      <button type="button" onClick={() => void restoreDropped()} className="shrink-0 rounded-md bg-[var(--primary)] px-2.5 py-1 text-[var(--on-primary)] transition hover:bg-[var(--primary-hover)]">{t('plugin.cut.project.editsRestore')}</button>
                      <button type="button" onClick={() => { setDropped(null); for (const e of undone) settledEdits.current.add(e); setUndone([]); }} className="shrink-0 rounded-md px-2 py-1 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]">{t('plugin.cut.project.editsLeaveOut')}</button>
                    </div>
                  </div>
                ) : null}
                {/* select-none: a press here is the stage's (a click, a box drawn from the dark around the picture); the
                    browser's own text selection went with it over the film's video and frames and tinted them blue */}
                <div className="relative flex min-h-0 flex-1 select-none items-center justify-center px-3 py-2.5" style={{ containerType: 'size' }} {...pictureDropProps}
                  data-viewer-picture="" data-viewer-focus={viewerFocus ? '1' : '0'}>
                  {!previewPaused ? <div ref={setLibraryPreviewPicture} className="contents" /> : null}
                  {cover.veil ? <img src={cover.veil} alt="" aria-hidden draggable={false} data-cover-veil="" className="pointer-events-none absolute inset-0 z-40 h-full w-full" /> : null}
                  {pictureDrop ? (
                    <div className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] ring-2 ring-inset ring-[var(--accent)]">
                      <span className="rounded-md bg-[var(--bg-raised)] px-2.5 py-1 text-[12.5px] text-[var(--text)] shadow-sm">{t('plugin.cut.project.dropOnPicture')}</span>
                    </div>
                  ) : null}
                  {showFilmProblem && filmMissing === 'gone' ? (
                    <div data-film-missing="" className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-4">
                      <p role="status" className="max-w-[min(30rem,90%)] rounded-lg bg-black/70 px-3.5 py-2 text-center text-[12.5px] leading-snug text-white/90">{t('plugin.cut.project.filmMissing')}</p>
                    </div>
                  ) : null}
                  {previewPaused ? (
                    <div data-preview-paused="" className="flex max-h-full max-w-sm flex-col items-center gap-2 overflow-auto px-3 text-center">
                      <p role="status" className="text-[14px] font-medium text-[var(--text)]">{t('plugin.cut.project.previewPaused')}</p>
                      <p className="text-[12.5px] leading-snug text-[var(--text-muted)]">{t('plugin.cut.project.previewPausedHint')}</p>
                      <button type="button" data-resume-preview="" onClick={resumePreview}
                        className="mt-1 shrink-0 rounded-md bg-[var(--primary)] px-3 py-1.5 text-[13px] text-[var(--on-primary)] transition hover:bg-[var(--primary-hover)]">
                        {t('plugin.cut.project.resumePreview')}
                      </button>
                    </div>
                  ) : value ? (
                    <div ref={stageFullRef} className={`relative flex h-full w-full items-center justify-center ${fullscreen ? 'bg-black' : ''}`}
                      data-cover-live={coverLive ? '' : undefined}
                      style={coverLive ? liftedStyle(coverLive) : { containerType: 'size' }} onClick={fullscreen ? toggle : undefined}>
                      {coverLive ? <style>{'[data-cover-live] [data-capture-hide]{visibility:hidden!important}'}</style> : null}
                      {paired && reference && !fullscreen && !coverLiveOn ? (
                        <div data-match-reference="" data-color-compare-control className="absolute inset-y-0 left-0 flex w-1/2 items-center justify-center border-r border-[var(--border)] bg-black">
                          <img src={reference.thumbUrl} alt={reference.name} draggable={false} className="h-full w-full object-contain" />
                          <span className="absolute left-2 top-2 max-w-[75%] truncate rounded bg-black/70 px-2 py-1 text-[11px] text-white">
                            {cutLanguage.startsWith('zh') ? '固定参考' : 'Reference'} · {reference.name}
                          </span>
                          <button type="button" data-match-action="close-pair" aria-label={cutLanguage.startsWith('zh') ? '退出并排' : 'Close comparison'}
                            className="absolute right-2 top-2 rounded bg-black/70 px-2 text-white hover:bg-black" onClick={() => setPaired(false)}>×</button>
                        </div>
                      ) : null}
                      <div className={paired && reference && !fullscreen && !coverLiveOn ? 'absolute inset-y-0 right-0 w-1/2' : 'contents'} style={{ containerType: 'size' }}>
                      <ViewerZoom store={viewerZoom} frame={frameBox} off={fullscreen || coverLiveOn}
                        className={`relative bg-black ${frameBox.inner.left < -0.5 || frameBox.inner.top < -0.5 ? 'overflow-hidden' : 'overflow-visible'}`}
                        notices={<>
                          {/* a clip under the playhead whose file is gone plays as nothing (src/timeline.mjs, film-missing):
                              said here, over the picture, with what to do; in sight at any zoom */}
                          {showingStats && played && !coverLiveOn ? (
                            <div data-playback-stats="" className="pointer-events-none absolute right-2 top-2 z-10 rounded-[4px] bg-black/75 px-2 py-1 font-mono text-[11px] tabular-nums text-white">
                              {t('plugin.cut.viewer.stats').replace('{fps}', String(Math.round((played.drawn * 1000) / Math.max(1, played.ms)))).replace('{late}', String(Math.round((played.late * 1000) / Math.max(1, played.ms))))}
                              {' · '}{t(played.rendered ? 'plugin.cut.viewer.statsRendered' : 'plugin.cut.viewer.statsLive')}
                            </div>
                          ) : null}
                          {failedHere && !fullscreen && !agentWorking && !coverLiveOn ? (
                            <div data-preview-page-failed="" role="status" title={failedHere.why}
                              className="absolute left-2 top-2 z-10 max-w-[90%] rounded-[4px] bg-black/75 px-2 py-1 text-[11px] text-white">
                              {t('plugin.cut.project.previewPageFailed').replace('{file}', failedHere.file).replace('{why}', failedHere.why)}
                            </div>
                          ) : warningHere && !fullscreen && !agentWorking && !coverLiveOn ? (
                            <div data-preview-trim={warningHere.trimOutside ? '' : undefined}
                              data-preview-duration={warningHere.durationUnknown ? '' : undefined}
                              data-preview-missing-script={warningHere.missingScript ? '' : undefined}
                              role="status" title={warningHere.missingScript || warningHere.src}
                              className="absolute left-2 top-2 z-10 max-w-[90%] rounded-[4px] bg-black/75 px-2 py-1 text-[11px] text-white">
                              {warningHere.missingScript
                                ? t('plugin.cut.project.previewMissingScript').replace('{file}', warningHere.missingScript.split('/').pop() || warningHere.missingScript)
                                : t(warningHere.durationUnknown ? 'plugin.cut.project.previewDurationUnknown' : 'plugin.cut.project.previewTrimOutside')
                                  .replace('{file}', warningHere.src.split('/').pop() || warningHere.src)}
                            </div>
                          ) : missingHere && !fullscreen && !agentWorking && !coverLiveOn ? (
                            <div data-preview-missing="" className="absolute left-2 top-2 z-10 flex max-w-[80%] items-center gap-2 rounded-[4px] bg-black/75 px-2 py-1 text-[11px] text-white">
                              <span className="min-w-0 truncate">{t('plugin.cut.project.previewMissing').replace('{file}', missingHere)}</span>
                              <button type="button" onClick={() => void findMissing()} className="shrink-0 underline underline-offset-2 hover:text-white/80">{t('plugin.cut.media.findMissing')}</button>
                            </div>
                          ) : null}
  {preparingHere && !coverLiveOn ? (
                            <div data-preview-preparing="" className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
                              <div role="status" className="flex max-w-[min(26rem,85%)] flex-col items-center gap-1.5 rounded-lg bg-black/70 px-4 py-3 text-center text-white">
                                <span className={`break-words text-[13px] ${preparingHere.state === 'failed' ? 'text-white/85' : 'text-sweep relative'}`}>
                                  {preparingHere.state === 'failed' ? t('plugin.cut.project.previewPrepareFailed').replace('{reason}', preparingHere.reason ?? '')
                                    : preparingHere.state === 'making' ? t('plugin.cut.project.previewPreparing').replace('{p}', String(Math.round((preparingHere.ratio ?? 0) * 100)))
                                      : t('plugin.cut.project.previewPreparingWait')}
                                </span>
                                {preparingHere.state !== 'failed' ? (
                                  <span className="h-0.5 w-40 max-w-full overflow-hidden rounded-full bg-white/15">
                                    <span className="block h-full rounded-full bg-white/70 transition-[width] duration-500" style={{ width: `${Math.round((preparingHere.state === 'making' ? preparingHere.ratio ?? 0 : 0) * 100)}%` }} />
                                  </span>
                                ) : null}
                                <span className="text-[11px] leading-snug text-white/55">
                                  {preparingHere.state === 'failed' ? preparingHere.path.split('/').pop() : t('plugin.cut.project.previewPreparingWhy').replace('{file}', preparingHere.path.split('/').pop() ?? preparingHere.path)}
                                </span>
                              </div>
                            </div>
                          ) : null}
                        </>}>
                        <div className="absolute" style={{
                          left: `${(frameBox.inner.left / frameBox.w) * 100}%`,
                          top: `${(frameBox.inner.top / frameBox.h) * 100}%`,
                          width: `${(frameBox.inner.w / frameBox.w) * 100}%`,
                          height: `${(frameBox.inner.h / frameBox.h) * 100}%`,
                        }}>
                          <Preview ref={preview} folder={folder} stage={shownStage} time={() => player.current.time()} fps={exactRate(projectFps)}
                            onInfo={onInfo} onKey={previewKey} onError={setPreviewError} onPlayed={onPlayed} onUndecoded={onUndecoded} waiting={agentWorking}
                            filmUnavailable={filmProblem !== null} managed revision={previewRevision} onRevisionNeeded={film.refresh}
                            onSpans={onSpans} alsoAt={cover.serve}
                            onShown={reports.appeared}>
                            {/* grading, the picture is looked at, not arranged: no picking or moving layers on it */}
                            {!fullscreen ? (
                              <FilmStageSelect
                                previewRef={preview}
                                stage={shownStage}
                                doc={value as unknown as FilmDoc}
                                spans={spans}
                                timeMs={timeMs}
                                poseOf={poseOf}
                                poseKey={stagePoseKey}
                                playing={playing}
                                onPause={pause}
                                onSelectElement={selectStageElement}
                                onEditClip={editClipsFromStage}
                                linkedLocs={stageLocs}
                                linkedCaptions={selectedBlocks.length !== selectedClips.length}
                                onSelectClips={selectStageClips}
                                selectRequest={stageSelectRequest}
                                clipPreviewRef={clipPreviewRef}
                                lookPreviewRef={lookPreviewRef}
                                controlRef={stageControl}
                                onTransformLayer={transformStageLayer}
                                onTransformLayers={transformStageLayers}
                                onEditTextInline={editStageTextInline}
                                onGeometry={geometryStore.set}
                                menuFor={stageMenuWithRefer}
                                recoveryMenu={recoveryMenu}
                                {...(refChat.refer ? { onRegion: referRegion, regionHint: t('plugin.cut.host.regionHint'), marking } : {})}
                                flashBox={flashBox}
                                chat={chatOnPicture}
                                {...(hostHover ? { onHoverLayer: hoverLayer } : {})}
                                onStartMask={openMaskSection}
                                pointLayer={pointedLayer}
                                onDropPicture={putLayerPicture}
                                arrowsMove={viewerFocus}
                              />
                            ) : null}
                            {/* marking, a box is drawn over the subtitles too: none is picked up */}
                            {!fullscreen ? <div className="contents" inert={marking}><CaptionStage previewRef={preview} projectId={projectId} stage={shownStage} timeMs={timeMs} askRef={captionFrames} onPick={showCaptionLook} onPause={pause} /></div> : null}
                            {safeArea ? <SafeArea /> : null}
                            {!coverLiveOn && !pickedMedia ? (
                              <ColorStageAssist host={colorHost} stage={shownStage} playing={playing} fullscreen={fullscreen}
                                ungraded={ungraded} splitAt={splitAt} zh={cutLanguage.startsWith('zh')} />
                            ) : null}
                            {ungraded ? (
                              <button type="button" data-color-compare-control onClick={() => applyCompareMode('on')}
                                className="absolute left-2 top-2 z-20 rounded-full bg-black/70 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur-sm transition hover:bg-black/80">
                                {t('plugin.cut.project.ungraded')}<span className="ml-1.5 text-white/55">{keyHint('compare-grades')}</span>
                              </button>
                            ) : null}
                            {ungraded || splitAt != null ? (
                              <div data-color-compare-control className="absolute left-1/2 top-2 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-full bg-black/70 p-0.5 text-[11px] text-white backdrop-blur-sm">
                                {(['off', 'split', 'on'] as const).map((m) => {
                                  const active = compareMode === m;
                                  const labelKey = m === 'off' ? 'compareOff' : m === 'split' ? 'compareSplit' : 'compareOn';
                                  return (
                                    <button
                                      key={m}
                                      type="button"
                                      data-viewer-compare={m}
                                      aria-pressed={active}
                                      onClick={() => applyCompareMode(m)}
                                      className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                                        active ? 'bg-white text-black' : 'text-white/80 hover:bg-white/15 hover:text-white'
                                      }`}
                                    >
                                      {t(`plugin.cut.lookUi.${labelKey}`)}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : null}
                            {splitAt != null ? (
                              <div
                                ref={splitOverlayRef}
                                data-color-split-overlay="1"
                                className="pointer-events-none absolute inset-0 z-20"
                              >
                                <div
                                  data-color-compare-control
                                  data-color-split-line="1"
                                  onPointerDown={startSplitDrag}
                                  style={{ left: `${splitAt * 100}%` }}
                                  className="pointer-events-auto absolute bottom-0 top-0 w-[2px] -translate-x-1/2 cursor-ew-resize bg-white shadow-[0_0_4px_rgba(0,0,0,0.85)] after:absolute after:inset-y-0 after:-left-2 after:-right-2 after:content-['']"
                                />
                                <span className="pointer-events-none absolute bottom-2 left-2 rounded bg-black/65 px-2 py-0.5 text-[10.5px] font-medium text-white backdrop-blur-sm">
                                  {t('plugin.cut.lookUi.beforeLabel')}
                                </span>
                                <span className="pointer-events-none absolute bottom-2 right-2 rounded bg-black/65 px-2 py-0.5 text-[10.5px] font-medium text-white backdrop-blur-sm">
                                  {t('plugin.cut.lookUi.afterLabel')}
                                </span>
                              </div>
                            ) : null}
                          </Preview>
                          {/* a thing of the library tried from the assets drawer: over the picture, nothing written */}
                          {libraryTrial && !fullscreen ? <LibraryTrial key={libraryTrialRound} item={libraryTrial} frame={libraryFrame}
                            target={libraryPreviewBar} onLetGo={() => dismissLibraryPreview.current()} onTemplateState={onTemplateState}
                            onDownloadFailed={onLibraryDownloadFailed} /> : null}
                          {!fullscreen ? <Tried here={cutHand.here} preview={preview} stage={shownStage} /> : null}
                        </div>
                        {!viewerReady && !empty && !previewError && !filmProblem ? (
                          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-black">
                            <span role="status" className="text-sweep relative text-[13px] text-white/60">{t('plugin.cut.project.previewStageMount')}</span>
                          </div>
                        ) : null}
                        {fullscreen ? <div className="absolute inset-0 z-[5]" aria-hidden /> : null}
                      </ViewerZoom>
                      </div>
                      {fullscreen ? (
                        <FilmFullscreenBar
                          hostRef={stageFullRef}
                          timeMs={timeMs}
                          totalMs={totalMs}
                          playing={playing || preparingPlayback}
                          {...sound}
                          rate={rate}
                          onToggle={toggle}
                          onScrubPreview={fullscreenScrubPreview}
                          onScrubCommit={fullscreenScrubCommit}
                          onRate={setSpeed}
                          onExit={toggleFullscreen}
                        />
                      ) : null}
                    </div>
                  ) : (
                    filmProblem || layoutFilm ? null : <p className="max-w-[280px] text-center text-[12.5px] text-[var(--text-faint)]">{t('plugin.cut.project.filmEmptyHint')}</p>
                  )}
                </div>
                {showFilmProblem && filmMissing !== 'gone' && unreadableFilm ? (
                  <div data-film-broken="" role="alert" className="mx-2 mb-1 flex items-start gap-2 rounded-md border border-[var(--warn)] bg-[var(--bg-panel)] px-2.5 py-2 text-[12px] leading-snug text-[var(--text)]">
                    <TriangleAlert size={14} className="mt-0.5 shrink-0 text-[var(--warn)]" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">{t(film.film ? 'plugin.cut.project.previewPrevious' : 'plugin.cut.project.filmBroken')}</p>
                      {unreadableFilm.problems.length ? (
                        <details className="mt-0.5 text-[var(--text-muted)]">
                          <summary className="cursor-pointer">{t('plugin.cut.project.previewDetails')}</summary>
                          <p className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-words">{unreadableFilm.problems.join('\n')}</p>
                        </details>
                      ) : null}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button type="button" data-film-reload="" onClick={() => film.refresh()}
                          className="rounded-md border border-[var(--border)] bg-[var(--bg-raised)] px-2.5 py-1 font-medium text-[var(--text)] hover:bg-[var(--bg-hover)]">
                          {t('plugin.cut.project.filmReload')}
                        </button>
                        {unreadableFilm.lastGood ? (
                          <button type="button" data-film-restore-last-good="" disabled={restoringLastGood || agentWorking}
                            title={agentWorking ? t('plugin.cut.project.filmRestoreWhileWorking') : undefined}
                            onClick={() => {
                              setRestoringLastGood(true);
                              void filmApi.restoreLastGoodFilm(projectId)
                                .then(() => { film.refresh(); })
                                .catch((e: unknown) => showError(e instanceof Error ? e.message : String(e)))
                                .finally(() => setRestoringLastGood(false));
                            }}
                            className="rounded-md border border-[var(--accent)] px-2.5 py-1 font-medium text-[var(--accent)] hover:bg-[var(--bg-hover)] disabled:opacity-50">
                            {t('plugin.cut.project.filmRestoreLastGood')}
                          </button>
                        ) : null}
                        {agentWorking && unreadableFilm.lastGood ? (
                          <span className="w-full text-[11px] text-[var(--text-muted)]">{t('plugin.cut.project.filmRestoreWhileWorking')}</span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ) : null}
                {!previewPaused ? <div ref={setLibraryPreviewBar} data-library-preview-bar="" className="peer empty:hidden" /> : null}
                <div data-project-player="" data-film-transport={inFront && (playing || preparingPlayback || recorder.state !== 'idle') ? 'busy' : undefined} hidden={previewPaused || Boolean(pickedMedia)} className="peer-[:not(:empty)]:hidden">
                  <ViewerBar
                    timeMs={timeMs}
                    clock={clock}
                    totalMs={totalMs}
                    playing={playing || preparingPlayback}
                    meters={showMeters && !metersInTimeline ? <AudioMeters levels={tools.levels} playing={playing}
                      onMenu={openMeterMenu} menuTrigger={meterTrigger} menuOpen={Boolean(meterMenu)} /> : null}
                    onTimecodeContextMenu={openMeterMenu}
                    onPlayPause={toggle}
                    playback={{
                      loop,
                      ranged: Boolean(markedRange),
                      onLoop: () => setLoop((on) => !on),
                      speed: rate,
                      onSpeed: setSpeed,
                    }}
                    onFullscreen={toggleFullscreen}
                    extra={<>
                      <ViewerZoomButton store={viewerZoom} />
                      {refChat.refer ? <MarkButton on={marking} onToggle={() => setMarking((on) => !on)} /> : null}
                    </>}
                  />
                </div>
              </div>
              </InBlock>

              {inspectorShown ? (
                <InBlock id="inspector">
                  <div className={`${PANE} flex-1 bg-[var(--bg-panel)]`} data-workspace-inspector>
                  {selectedLayer ? (
                    <ColorLayerInspector key={selectedLayer.id} colors={timedColors} layer={selectedLayer} />
                  ) : typeof inspectorContent === 'object' ? (
                    <ResourceInspector file={inspectorContent} url={(pickedFrom && inspectorContent === pickedMedia ? pickedFrom.sources : pickedSaved && inspectorContent === pickedMedia ? savedSources : mediaSources).file(inspectorContent)} made={madeFor(inspectorContent)} width={inspectorShownWidth} onClose={closeInspector} />
                  ) : inspectorContent === 'make-captions' ? (
                    <CaptionsMaker actions={libraryCaptions} width={inspectorShownWidth} onClose={closeInspector} />
                  ) : inspectorContent === 'captions' ? (
                    <CaptionInspector projectId={projectId} width={inspectorShownWidth} onClose={closeInspector} timeMs={timeMs} onSeek={seek} onTranslated={addTranslation}
                      onCut={cutRanges} onAdd={addCaption} onPreview={previewCaptions} onShowMotion={showMotion} />
                  ) : (
                    <AddedTabs.Provider value={addedTabs}>
                    <AddedToSections.Provider value={addedRows}>
                    <FontScopeContext.Provider value={fontScope}>
                    <LiveGeometryInspector
                      store={geometryStore}
                      element={stageElement}
                      clips={selectedClips}
                      mainTrack={mainTrack}
                      speedFloorOf={speedFloorOf}
                      manySpeedOf={manySpeedOf}
                      filmSpeed={filmPace}
                      onEditClips={editClips}
                      width={inspectorShownWidth}
                      onEditStyle={editStageStyle}
                      onEditSimilar={editStageStyleSimilar}
                      countSimilar={countSimilar}
                      onPreviewStyle={previewStageStyle}
                      onPreviewText={previewStageText}
                      onEditText={editStageText}
                      inlineTextFailure={inlineTextFailure}
                      onEditOverride={editStageOverride}
                      onPreviewOverride={previewStageOverride}
                      onSelectParent={selectStageParent}
                      onSelectClip={selectStageClip}
                      onPreviewClip={previewClip}
                      pageChangesOf={pageChangesOf}
                      propsHostOf={propsHostOf}
                      layerProps={layerProps}
                      pictures={pictureActions}
                      replaceEntries={tools.replaceEntries}
                      onChangeVoice={changeVoice}
                      onReselect={reselect}
                      onPlayClip={playClip}
                      templateSection={templateSection}
                      motionSection={motionSection}
                      clipLookOf={clipLookOf}
                      onFollow={followFile}
                      onTrack={(block, id, apply, erase) => {
                        if (!block.src || /[:\\]/.test(block.src) || block.src.split('/').some(part => !part || part.startsWith('.'))) {
                          toast.show(t('plugin.cut.media.cannotPreview')); return;
                        }
                        // Agent-authored films can reference a local clip outside the media bin.
                        const file = listing?.files.find(item => item.path === block.src) ?? {
                          path: block.src, name: block.title, dir: '', size: 0, mtimeMs: 0, kind: 'video' as const,
                        };
                        pause();
                        setTracking({ block, file, id, apply, erase: !!erase, timeMs: player.current.time() * 1000 });
                      }}
                      {...(!previewPaused ? { visionPreview } : {})}
                      visionStatus={async (id, retry) => {
                        if (retry) await preview.current?.visionRetry?.(id);
                        return preview.current?.stage?.('vision', { id });
                      }}
                      visionPortrait={async (id) => preview.current?.stage?.('visionPortrait', { id })}
                      processedStatus={async (id) => preview.current?.stage?.('processed', { id })}
                      onPreviewLook={previewLook}
                      colorHost={colorHost}
                      onStartCrop={startStageCrop}
                      onEditMask={editStageMask}
                      effectsHost={effectsHost}
                      maskAsk={maskAsk}
                      onMaskAsked={maskAsked}
                      stage={stage}
                      trackBadges={trackBadges}
                      project={draftProject}
                      onCanvas={changeCanvas}
                      onCanvasPreview={previewCanvas}
                      canvasDraft={canvasDraft}
                      canvasOriginal={originalSize}
                      onEditLayers={editStageOverrides}
                      onPlaceLayers={(to) => stageControl.current?.placeLayers(to)}
                      locked={inspectorLocked}
                      rate={frameRate}
                      exportMotionBlur={settings && (settings.motionBlur?.enabled || film.film?.tracks.some((track) => !track.hidden && track.clips.some((clip) => filmSrcIsPage(clip.src))))
                        ? { value: settings.motionBlur, onChange: (motionBlur) => patchSettings({ motionBlur }) }
                        : null}
                      fades={clipFades}
                      sound={soundHost}
                      volumeKeys={clipVolumeKeys}
                      playhead={playheadHost}
                      motion={inspectorMotion}
                      transition={pickedTr && !selectedBlocks.length ? {
                        kind: pickedTr.kind,
                        move: pickedTr.move,
                        durationMs: pickedTr.endMs - pickedTr.startMs,
                        pictures: [pictureOfClips([pickedTr.a]), pictureOfClips([pickedTr.b, pickedTr.rest])],
                        /* one of two shots on two tracks is its writer's own: made longer, or taken away */
                        ...(pickedTr.rest || pickedTr.kind === 'dip-black' || pickedTr.kind === 'dip-white' ? {
                          onPick: (item: LibraryItem) => changeTransition(pickedTr, item),
                          ...(cutsBeside(pickedTr) ? { onAll: () => transitionToAll(pickedTr) } : {}),
                        } : {}),
                        onDuration: (ms) => askTransition({ kind: 'resize', key: pickedTr.key, durationMs: ms }),
                        onRemove: () => { void askTransition({ kind: 'remove', key: pickedTr.key }).then((err) => { if (err) toast.show(err); }); setPickedTransition(null); },
                      } : null}
                    />
                    </FontScopeContext.Provider>
                    </AddedToSections.Provider>
                    </AddedTabs.Provider>
                  )}
                  </div>
                </InBlock>
              ) : null}
            </>

            {timelineOpen ? (
              <InBlock id="timeline">
              <div className={`${PANE} flex-1 bg-[var(--bg-panel)]`} data-workspace-timeline
                onPointerDownCapture={() => { dismissLibraryPreview.current(); if (pickedMedia) pickMedia(null); }}>
                {/* until the film is read (or could not be), its place says the timeline is being read: left empty, it was
                    a blank panel for a moment, and for as long as a film whose pages do not come is waited for (River,
                    2026-12-12: "click and it goes at once; what has not loaded yet holds its place with a loading hint") */}
                {layoutFilm ? <>
                {!film.film && !previewError && (
                  <div role="status" aria-busy="true" className="absolute inset-0 flex items-center justify-center gap-2 text-[13px] text-[var(--text-muted)]">
                    <LoaderCircle size={15} className="animate-spin motion-reduce:animate-none" />
                    <span>{t('plugin.cut.timelines.reading')}</span>
                  </div>
                )}
                {(film.film || previewError) && <div className="absolute inset-0 flex min-h-0 min-w-0 flex-col" data-timeline-scope="main"
                  style={timelineMetersShown ? { right: AUDIO_METERS_WIDTH } : undefined}>
                  {/* the project's timelines as tabs, once there is more than one (TimelineTabs) */}
                  {timelines.tabs}
                  <Timeline
                    toolbarLead={timelines.plus}
                    keepMainOnResize={own.places.timeline?.size != null || own.free != null}
                    emptyMenuItem={timelineMeterItem}
                    blockMenuExtra={timelineMenuExtra}
                    chat={timelineChat}
                    {...(hostHover ? { onHoverBlock: hoverBlock } : {})}
                    /* the range (I / O, ⇧-drag on the ruler, Play range) is Studio's own; referring it is the app's */
                    range={markedRange}
                    flashRange={flashRange}
                    onRangeChange={setMarkedRange}
                    onMarkRange={markTimelineRange}
                    onRangeFromClips={rangeFromClips}
                    onExportRange={openFilmExport}
                    trackMenuExtra={trackMenuExtra}
                    onOrganizeTracks={organizeTimelineTracks}
                    transcribed={transcribedSrcs}
                    captionPick={timelineCaptionPick}
                    {...(refChat.refer ? {
                      onReferBlocks: referBlocks, rangeRef: markedRangeRef, onReferRuler: referRuler,
                    } : {})}
                    commandsRef={timelineCommands}
                    /* 字幕: made from the edit's toolbar (the chat's Assets has no captions) */
                    onCaptions={toggleCaptions}
                    captionsOpen={makingCaptions}
                    onDuplicate={duplicateBlocks}
                    {...(!previewPaused ? { onPlayRange: playRange, thumbs: shownThumbs, posters: shownPosters, onViewChange: setThumbView, waveUrl } : {})}
                    mediaTrouble={timelineTrouble}
                    failedPages={failedPages}
                    relinkCandidates={relinkCandidates}
                    onRelink={(block, path) => void relinkBlock(block, path)}
                    tracks={tracksForTimeline}
                    colorFilterTrack={colorFilterTrack}
                    clipLanes={clipLanes}
                    totalMs={totalMs}
                    timeMs={timeMs}
                    parkedMs={tailPaste && tailPaste.atMs > totalMs ? tailPaste.atMs : null}
                    clock={playing ? clock : null}
                    playing={playing}
                    onSeek={seek}
                    onStep={stepBy}
                    onScrubPreview={scrubPreview}
                    onScrubbingChange={onScrubbingChange}
                    onScrubCommit={commitRuler}
                    onSkimPreview={pickedMedia ? undefined : skimPreview}
                    onRemove={removeBlock}
                    onRemoveMany={removeBlocks}
                    onSplit={splitBlocks}
                    onAddCaption={addCaption}
                    onDetachAudio={detachAudio}
                    onAddStreams={addStreams}
                    onCompound={(blocks) => { void makeCompound(blocks).then((err) => { if (err) toast.showError(err); }); }}
                    onUncompound={(block) => { void breakCompound(block).then((err) => { if (err) toast.showError(err); }); }}
                    onEnterCompound={enterCompound}
                    nestedWord={nestedWord}
                    crumb={loaded?.outer && loaded.outer.kind !== 'timeline' ? { outer: loaded.outer.name, name: loaded.outer.folder, onBack: () => onProject(loaded.outer!.id) } : null}
                    cover={cover.tile}
                    onEditBlocks={editBlocks}
                    onEditOps={editOps}
                    links={clipLinks}
                    fades={clipFades}
                    volumeKeys={clipVolumeKeys}
                    motionKeys={motionKeysHost}
                    transitions={filmTransitions}
                    onTransition={askTransition}
                    pickedTransition={pickedTr?.key ?? null}
                    onPickTransition={pickTransition}
                    onCopy={copyBlocks}
                    onPaste={pasteAt}
                    onDropAsset={dropOne}
                    onDropAssets={dropSeveral}
                    onApplyDrop={library.applyDrop}
                    onDropFiles={dropFiles}
                    onExportBlock={openClipExport}
                    onExportMedia={openMediaExport}
                    hasClipboard={clipboard.length > 0 || layerBoard != null}
                    selected={selectedIds}
                    onSelectedChange={onTimelineSelected}
                    onTargetChange={setGenerationTrack}
                    history={timelineHistory}
                    {...tools.timeline}
                    rulerMenu={timelineRulerMenu}
                    filmMenuItem={timelineFilmItem}
                    onReplaceDrop={replaceDroppedAsset}
                  />
                </div>}
                </> : (
                  <div className="absolute inset-0 flex min-h-0 min-w-0 flex-col" data-timeline-scope="main" data-timeline-unreadable={unreadableFilm ? '' : undefined}
                    style={timelineMetersShown ? { right: AUDIO_METERS_WIDTH } : undefined}>
                    {timelines.tabs}
                    <div className="@container relative flex h-[34px] shrink-0 items-center gap-1.5 border-b px-2" style={{ background: 'var(--bg-panel)', borderColor: 'var(--border)' }}>
                      {timelines.plus}
                      <span className="mx-0.5 h-4 w-px" style={{ background: 'var(--tl-toolbar-divider)' }} />
                    </div>
                    <div className="flex min-h-0 flex-1 items-center justify-center p-4">
                      {unreadableFilm ? (
                        <p role="status" className="max-w-[36rem] text-center text-[12.5px] leading-relaxed text-[var(--text-muted)]">{t('plugin.cut.project.filmBrokenTabsHint')}</p>
                      ) : (
                        <div role="status" aria-busy="true" className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
                          <LoaderCircle size={15} className="animate-spin motion-reduce:animate-none" />
                          <span>{t('plugin.cut.timelines.reading')}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
                {timelineMetersShown ? (
                  <div className="absolute inset-y-0 right-0">
                    <AudioMeters levels={tools.levels} playing={playing} onMenu={openMeterMenu} vertical />
                  </div>
                ) : null}
              </div>
              </InBlock>
            ) : null}
          </>

      {meterMenu ? (
        <ContextMenu {...meterMenu} trigger={meterTrigger} dense onClose={() => setMeterMenu(null)} items={[
          ...(showMeters ? [{
            id: 'audio-meters-position',
            label: t(metersInTimeline ? 'plugin.cut.editorTools.metersMoveToTimecode' : 'plugin.cut.editorTools.metersMoveToRight'),
            onSelect: moveMeters,
          }] : []),
          meterVisibilityItem,
        ]} />
      ) : null}
      {ReactDOM.createPortal(<>
      {templateAsk ? (
        <TemplatePicker
          name={templateAsk.name}
          slots={templateAsk.slots}
          media={(listing?.files ?? []).filter((f) => (f.kind === 'video' || f.kind === 'image') && !fromLibrary(f.path)).map((f) => ({
            path: f.path, name: f.name, kind: f.kind as 'video' | 'image', ...(f.durationMs ? { durationMs: f.durationMs } : {}),
            thumb: (f.kind === 'video' ? mediaSources.poster?.(f) : mediaSources.still?.(f)) ?? mediaSources.file(f),
          }))}
          used={new Set(blocksRef.current.flatMap((b) => (b.src ? [b.src.split('#')[0]!] : [])))}
          onImport={importOwn}
          onUse={(paths) => { const ask = templateAsk; setTemplateAsk(null); ask.use(paths); }}
          onClose={() => setTemplateAsk(null)}
        />
      ) : null}
      </>, slots.over)}
      {/* the page's own windows, the library's pane and the layout's seams and editor are the shell's (shell/top-bar,
          shell/library, shell/layout), drawn between these two places */}
      {/* the cover design: a large window over the edit */}
      {cover.open ? (
        <CoverDesigner projectId={projectId} filmTitle={title} onClose={cover.close}
          film={{ ms: totalMs, /* a new cover starts from the film's very first frame, wherever the playhead is (River, 2026-12-09) */ atMs: 0,
            stage: film.film?.stage ?? { w: 1920, h: 1080 }, frameAt: coverFrameAt, shots: coverShots, instant: null, player: cover.player }} />
      ) : null}
      {ReactDOM.createPortal(<>
      <ExportCenter
        covers={{ projectId, list: cover.list?.covers ?? [], main: cover.list?.main ?? null }}
        open={exportOpen}
        stripPreview={exportStripPreview}
        snapshot={exportTarget?.kind === 'film' ? exportTarget.snapshot : null}
        onClose={() => setExportTarget(null)}
        projectId={projectId}
        displayedRevision={film.rev}
        savedRevision={film.savedRevision}
        refreshPreview={film.refresh}
        title={title || 'video'}
        textFaces={textFaces}
        fontFilesRevision={pageFilesTick}
        durationMs={totalMs}
        stage={stage}
        frame="native"
        film={exportFilm as never}
        visibleCaptionTracks={exportOpen ? film.film?.tracks.filter((tr) => tr.captions && !tr.hidden).length : 0}
        playheadMs={timeMs}
        markersMs={tools.timeline.snapPointsMs}
        mgBlocks={mgBlocks}
        mediaBlocks={mediaBlocks}
        focusMediaIds={exportTarget?.kind === 'media' ? exportTarget.ids : undefined}
        focusClipId={exportTarget?.kind === 'clip' ? exportTarget.id : undefined}
        timelineRange={exportTarget?.kind === 'film' ? exportTarget.range : null}
        onQueued={(jobs) => exportTrayRef.current?.push(jobs)}
        projectFps={projectFps}
        missingMediaClips={missingMediaClips}
        timelines={timelinesHere.all}
      />
      {attrTargets && selectiveAttrs && copiedAttrs?.color && copiedColorRef.current ? (
        <SelectiveColorPasteDialog open source={copiedColorRef.current.clip} sourceName={copiedColorRef.current.name}
          sourceMotion={copiedAttrs.color.keys} copiedText={copiedColorRef.current.text} targetIds={attrTargets}
          host={colorHost} onClose={() => setAttrTargets(null)} onDone={showToast} zh={cutLanguage.startsWith('zh')} />
      ) : (
        <PasteAttrsDialog attrs={attrTargets ? copiedAttrs : null} onPaste={(groups) => { void doPasteAttrs(groups); }}
          onSelectColor={copiedColorRef.current && attrTargets && colorHost.clips?.().some(c => attrTargets.has(c.id) && c.id !== copiedAttrs?.from)
            ? () => setSelectiveAttrs(true) : undefined} onCancel={() => setAttrTargets(null)} />
      )}
      <RetimeFilmDialog
        open={Boolean(retimeInfo)}
        lengthMs={totalMs}
        lengthAt={retimeInfo?.lengthAt ?? (() => totalMs)}
        range={retimeInfo?.range ?? { min: 0.1, max: 100 }}
        lockedTracks={retimeInfo?.lockedTracks ?? 0}
        onApply={applyRetime}
        onCancel={closeRetime}
      />
      {voiceChanging && loaded ? (
        <ChangeVoiceDialog block={voiceChanging} folder={loaded.project.path} folderUrl={loaded.folder}
          onUse={(made) => putChangedVoice(voiceChanging, made)} onClose={() => setVoiceChanging(null)} />
      ) : null}
      {tracking ? <TrackDialog key={tracking.block.clipId} selection={tracking} projectId={projectId}
        onEraseApply={async path => {
          // Another editor or an agent may have changed the source while we were processing it.
          const { block } = tracking;
          const current = blocksRef.current.find(b => b.clipId === block.clipId);
          const clip = filmRef.current?.tracks.flatMap(tr => tr.clips).find(c => c.id === block.clipId);
          const duration = block.endMs - block.startMs;
          if (!clip || !current || current.src !== block.src || current.inMs !== block.inMs ||
              current.endMs - current.startMs !== duration || current.speed !== block.speed ||
              current.reverse !== block.reverse || JSON.stringify(current.curve) !== JSON.stringify(block.curve))
            return t('plugin.cut.timeline.editFail');
          if (lockedSelectionRef.current.has(clip.id)) return t('plugin.cut.timeline.trackLocked');
          const plan = replaceClip(clip, duration, { path, kind: 'video' });
          if ('error' in plan || plan.shortMs) return t('plugin.cut.timeline.editFail');
          return edit([{ op: 'props', edits: plan.edits.map(e => ({ clip: clip.id, ...e })) }], 'history.stepReplaced|' + clip.id);
        }}
        sources={mediaSources} fps={exactRate(projectFps)} onClose={() => setTracking(null)} /> : null}
      {reselectSetup ? (
        <ReselectDialog key={reselectSetup.block.clipId} block={reselectSetup.block} window={reselectSetup.w} bounds={reselectSetup.bounds}
          file={reselectSetup.file} sources={mediaSources}
          strip={reselectSetup.block.kind === 'video' && reselectSetup.block.src ? strips.get(reselectSetup.block.src) : undefined}
          waveUrl={reselectSetup.block.src ? waveUrl(reselectSetup.block.src, reselectSetup.block.stream) : undefined}
          onApply={(inMs) => applyReselect(reselectSetup.block.clipId!, reselectSetup.ids, inMs)} onClose={() => setReselecting(null)} />
      ) : null}
      </>, slots.overLibrary)}
    </BlockProject.Provider>
  );
}

/**
 * A pane of the edit's, drawn into the place of its block (`id`, plugins/edit openfilm.json `blocks`) while it is
 * here: the shell lays out a slot for it and puts the place in it, and the pane is drawn there from then on (so what
 * it measures as it first draws is where it is shown). One `kept` stays drawn once it was, while another workbench's
 * arrangement has no place for it (Screening's): its place waits out of sight at the size it had (studio/blocks), so
 * the viewer's film is not loaded again on the way back. So does every pane of a conversation's Cut kept behind
 * another conversation's (shell/workbenches AmongPanes): its places are its own, out of the slots while it is behind.
 */
/* the project whose page this editor is, and the places of its blocks: that page's (studio/blocks), several projects'
   pages kept in the window at once (a project's timelines), and of this Cut's conversation (blockScope), several
   conversations' Cuts kept in the page at once, only the one in front in the slots (River, 2026-12-08: two Cuts, one
   above the other, the one kept behind drawing its panes into the places of the one shown) */
const BlockProject = React.createContext({ project: '', scope: '' });
function InBlock({ id, kept = false, children }: { id: string; kept?: boolean; children: React.ReactNode }) {
  const { project, scope } = React.useContext(BlockProject);
  React.useLayoutEffect(() => blocks.draw('cut', id, scope), [id, scope]);
  const key = blockKey('cut', id, scope);
  const there = React.useSyncExternalStore(attachedBlocks.subscribe, () => attachedBlocks.get().has(key));
  /* behind another conversation's Cut (or on a page behind): its place waits out of sight, as it was */
  const inFront = usePageInFront(project);
  const [drawn, setDrawn] = React.useState(false);
  if (there && !drawn) setDrawn(true);
  return there || (drawn && (kept || !inFront)) ? ReactDOM.createPortal(children, blocks.slot('cut', id, scope)) : null;
}

interface GeometryStore {
  get: () => StageGeometry | null;
  set: (g: StageGeometry | null) => void;
  subscribe: (fn: () => void) => () => void;
}

/** The layers of a group in hand (`[clipId, loc]` each), as one string; '' for none. */
function groupLayersKey(g: StageGeometry | null): string {
  const elements = g?.kind === 'group' ? g.group?.elements ?? [] : [];
  return elements.length ? JSON.stringify(elements.map((e) => [e.clipId ?? '', e.loc])) : '';
}

/**
 * Where the thing in hand is: only the inspector reads all of it, so a drag re-renders the inspector, not the editor
 * (which reads only which layers a group has, groupLayersKey).
 */
function createGeometryStore(): GeometryStore {
  let value: StageGeometry | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (g) => { value = g; for (const fn of listeners) fn(); },
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

/** The playhead while paused, and whether the film plays: only the fields that follow it read it (VolumeKeysField). */
function createPlayheadStore(): PlayheadHost['store'] & { set: (ms: number, playing: boolean) => void } {
  let value = { ms: 0, playing: false };
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (ms, playing) => {
      if (value.ms === ms && value.playing === playing) return;
      value = { ms, playing };
      for (const fn of listeners) fn();
    },
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

function LiveGeometryInspector({ store, ...props }: Omit<React.ComponentProps<typeof FilmInspector>, 'geometry'> & { store: GeometryStore }) {
  const geometry = React.useSyncExternalStore(store.subscribe, store.get, store.get);
  return <FilmInspector {...props} geometry={geometry} />;
}

/** What was done on the picture to one piece of a shot, for its piece at `loc`: its own CSS changed as that one's was, the words of its page with the entries that are its own (its fades) kept. */
function pieceEdit(film: Film | null, e: StageClipEdit, loc: string): StageClipEdit {
  const clipOf = (at: string) => { const p = parseFilmDocLoc(at); return p ? film?.tracks[p.track]?.clips[p.clip] : undefined; };
  if (e.prop === 'style') {
    const before = declarations(clipOf(e.loc)?.style ?? ''), after = declarations(typeof e.value === 'string' ? e.value : '');
    const now = new Map(after), was = new Map(before);
    const set = Object.fromEntries([...before.filter(([k]) => !now.has(k)).map(([k]) => [k, null]), ...after.filter(([k, v]) => was.get(k) !== v)]);
    return { ...e, loc, value: withDeclarations(clipOf(loc)?.style ?? '', set) || null };
  }
  if (e.prop === 'overrides') {
    const own = ((clipOf(loc)?.overrides ?? []) as readonly { at?: string }[]).filter((o) => o.at === undefined);
    const all = [...own, ...((e.value ?? []) as readonly { at?: string }[]).filter((o) => o.at !== undefined)];
    return { ...e, loc, value: all.length ? all : null };
  }
  return { ...e, loc };
}

/** A short name a text always gives (FNV-1a, base 36): the same request, the same file. */
function stableName(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

/** A point clicked on the picture (0–1 across and down it), as the color workbench's picker asks; Esc lets go without one. */


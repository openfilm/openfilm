/**
 * The export center: the project menu's "Export".
 *
 * Video files share one page: Default and platform presets fill the same editable encoding settings. Other
 * destinations cover editing projects, transparent assets, GIFs, sound, stills and project files.
 *
 * The window is a picture and an inspector, drawn as direction A of the export canvas is, to its sizes and words
 * (River, 2026-12-07: A picked, then: name things as the design does): the kinds of export down the side in groups, what
 * comes out in the middle (the film at one moment in the export's frame, or the files, or what to pick), under it the
 * range and the film as a strip with the stretches exported framed on it (FilmStrip: one strip in every kind, the
 * range edited on it, never in a second view), the kind's settings on the right in sections of label + control rows,
 * and where it goes, its name and the button along the foot. What most exports change is in the sections; the rest is
 * under Advanced at the inspector's foot, closed until opened, what it holds said beside its heading.
 *
 * Everything renders on this machine, in Studio's server (see lib/export-jobs): the dialog closes as soon as the
 * exports are queued, and the export tray follows them.
 *
 * What was chosen last time for each destination is kept in this browser (localStorage) and comes back next time; a
 * frame rate only in the project it was picked in: any other starts at its own.
 */
import {
  AlertTriangle, AudioLines, Captions, Check, ChevronRight, ChevronsUpDown, Clapperboard, Film, FolderArchive, FolderOpen, Images,
  Layers, Loader2, Minus, MoreHorizontal, Plus, Sparkles, X,
} from 'lucide-react';
import React from 'react';
import { createPortal } from 'react-dom';

import { useLanguage, useT } from 'openfilm/studio/react';
import { appleEncoderIssue, type EncoderMode, announceDeliveryLoudness, CODEC_LABEL, coversApi, coverThumb, DELIVERY_LOUDNESS, EXPORT_ALPHA_CODECS, exportCaptions, exportEstimateBytes, exportFilmPixels, exportFramedDims, exportGifDims, exportGifEstimateBytes, exportPreset, exportPresetsFor, exportProjectSizes, exportSettings, FILM_FRAME_IDS, filmFrameBox, filmFrameRatio, formatBytes, formatFilmTime, formatTimecode, FRAME_RATES, keptLoudness, probeFps, PROJECT_PARTS, rangeMarks, sizeTargetBitrate, snapToFrame, sizeTargetLeast, stageRatioName, startExports, TARGET_CODECS, TARGET_MBPS, targetAudioBps, targetEstimateBytes, type CoverInfo, type ExportCapabilities, type ExportJob, type ExportQuality, type ExportRequest, type ExportVideoCodec, type FilmFrameBox, type FilmFrameFill, type FilmFrameId, type NleAlpha, type ProjectPart, type ProjectSizes, listExports } from '@openfilm/film/page';
import { type FilmRange } from '@openfilm/film/page';
import { appHost as studioHost, pickFolder, shareFilm, usePart } from 'openfilm/studio';
import { LARGE_DIALOG_BACKDROP, LARGE_DIALOG_SURFACE, MenuSelect, Popover, type MenuChoice, type MenuGroup } from 'openfilm/studio/ui';
import { CoverLarge } from '../cover/CoverLarge';
import { CustomFrame, PHONE_FRAME } from '../FramePicker';
import { Segmented } from '../Segmented';
import { missingExportFaces, type ExportTextFace, type ProjectFont } from '../../lib/font-menu';
import { familyRenders } from '../../lib/use-fonts';
import { applyRangeDelivery, missingExportMedia, type MissingMediaClip, EXPORT_RANGE_MAX, parseExportTime, readExportRange, readExportRanges, requestDurationMs, type ExportRangeDraft, type RangeDelivery } from '../../lib/export-range';
import { capCutDraftHints, DEFAULT_NLE_MEDIA, NLE_APPS, nleLabel, readSavedNle } from '../../lib/nle-settings';
import { DEFAULT_VIDEO_EXPORT, legacySocialVideo, patchVideoExport, readVideoExport, videoExportElsewhere, videoExportFps, videoExportPreset, type VideoExportSettings } from '../../lib/video-export-preset';
import { captionSourceMessage, subtitleFile, videoSidecar } from '../../lib/video-sidecar';
import { cleanMoments, filmFrameUrl, loadSharedMoments, momentAt, MOMENTS_MAX, momentSeconds, saveMoments } from '../../lib/export-moments';
import capcutIcon from '../../assets/editors/capcut.png';
import finalcutIcon from '../../assets/editors/finalcut.png';
import jianyingIcon from '../../assets/editors/jianying.png';
import otioIcon from '../../assets/editors/otio.svg';
import premiereIcon from '../../assets/editors/premiere.png';
import resolveIcon from '../../assets/editors/resolve.png';
import { FilmStrip, StageColumn, StageStill, STILL_W, THUMB_W, useFilmFrames, useStill, type StripPart } from './FilmStrip';
import { MomentPicker } from './MomentPicker';
import { exportSnapshotAt, type ExportSnapshot } from '../../lib/export-snapshot';
import type { StripPreview } from '../../lib/export-strip-preview';
import { ExportSelectionPreview } from './ExportSelectionPreview';
import type { MediaExportClip } from '../../lib/export-media';

type Dest = 'video' | 'alpha' | 'nle' | 'gif' | 'audio' | 'subtitles' | 'images' | 'project' | 'media';
type ExportScope = 'all' | 'timeline' | 'custom';
function supportsRange(dest: Dest, alphaClip: boolean): boolean {
  return dest === 'video' || dest === 'gif' || dest === 'audio' || dest === 'subtitles' || (dest === 'alpha' && !alphaClip);
}
type ImageOutput = 'files' | 'zip' | 'pdf' | 'pptx';
const IMAGE_OUTPUTS: readonly ImageOutput[] = ['files', 'zip', 'pdf', 'pptx'];

/**
 * The side's groups: what is delivered as a film first, an editing project second in it (River, 2026-12-07:
 * the editing project second among films, the second most used export); then the parts of a film; then the project itself,
 * on its own under a line.
 */
const DEST_GROUPS: readonly { key: 'film' | 'assets' | null; ids: readonly Dest[] }[] = [
  { key: 'film', ids: ['video', 'nle', 'gif', 'images'] },
  { key: 'assets', ids: ['media', 'alpha', 'audio', 'subtitles'] },
  { key: null, ids: ['project'] },
];
const DESTS: readonly Dest[] = DEST_GROUPS.flatMap((g) => g.ids);
const DEST_ICON: Record<Dest, React.ReactNode> = {
  video: <Film size={16} strokeWidth={1.7} />,
  nle: <Clapperboard size={16} strokeWidth={1.7} />,
  gif: <Sparkles size={16} strokeWidth={1.7} />,
  images: <Images size={16} strokeWidth={1.7} />,
  media: <Layers size={16} strokeWidth={1.7} />,
  alpha: <Layers size={16} strokeWidth={1.7} />,
  audio: <AudioLines size={16} strokeWidth={1.7} />,
  subtitles: <Captions size={16} strokeWidth={1.7} />,
  project: <FolderArchive size={16} strokeWidth={1.7} />,
};

/** The editing programs' names, formats and units live with their reading (lib/nle-settings); the hint each one shows
 *  is this dialog's own words. */
const NLE_HINTS = {
  premiere: 'plugin.cut.exportCenter.nleHintPremiere',
  resolve: 'plugin.cut.exportCenter.nleHintResolve',
  finalcut: 'plugin.cut.exportCenter.nleHintFinalCut',
  otio: 'plugin.cut.exportCenter.nleHintOtio',
} as const;

const DRAFT_APP_NAME = { jianying: '剪映', capcut: 'CapCut' } as const;
/**
 * Each editor by its own app icon (River, 2026-12-07: each app with its logo): the icons the apps install (剪映,
 * CapCut, DaVinci Resolve), Premiere Pro's and Final Cut Pro's as their makers draw them, each on the same grid at
 * 128 px; each is its owner's trademark, shown to say which app the project opens in. OpenTimelineIO is a file format
 * with no app: its own mark, cut from the logo in its repository (docs/_static/OpenTimelineIO_Logo.svg, the Academy
 * Software Foundation's) and set on a light tile of the same set.
 */
const EDITOR_ICON = { jianying: jianyingIcon, capcut: capcutIcon, premiere: premiereIcon, resolve: resolveIcon, finalcut: finalcutIcon, otio: otioIcon } as const;

/** "As now" in a frame choice: the delivery frame picked beside the player. */
type FrameChoice = FilmFrameId | 'current';

/** Allow only the pixel of rounding used to make both dimensions even. */
function sameFrame(stage: { w: number; h: number }, frame: FilmFrameId): boolean {
  const ratio = filmFrameRatio(frame, stage);
  return Math.abs(stage.w - stage.h * ratio) <= Math.max(1, ratio);
}

/** The stems the server makes (exports.mjs STEMS): a video's own sound is the footage's, whatever the timeline calls it. */
type StemKind = 'voice' | 'music' | 'sfx' | 'footage';
const STEM_KINDS: readonly StemKind[] = ['voice', 'music', 'sfx', 'footage'];

/** "The whole film" in the transparent source list (a block is its clip id). */
const WHOLE_FILM = '__film__';

interface Settings {
  dest: Dest;
  encoderMode: EncoderMode;
  video: VideoExportSettings;
  gif: { width: number; fps: number; frame: FrameChoice; fill: FilmFrameFill };
  /** `source`: a block's clip id, or the whole film. */
  alpha: { codec: ExportVideoCodec; source: string; shortEdge: number; scale: number; fps: number | 'source'; audio: boolean };
  /** `loudness`: the mix's, as a video's (the film library's lib/delivery-loudness); the stems stay as they are */
  audio: { format: 'wav' | 'm4a' | 'mp3'; mix: boolean; stems: boolean; loudness: number | null; loudnessChosen?: boolean };
  /** For an editing program: the sound as clips or as mixed stems. */
  /** the app it is for: `draft` 剪映 (in Chinese) or CapCut (elsewhere), the same draft; `auto`: the draft when that app
      is on this computer, else Premiere Pro */
  nle: { app: 'auto' | 'draft' | keyof typeof NLE_APPS; fps: number | 'source'; audio: 'clips' | 'stems';
    media: 'link' | 'copy'; mediaChosen: boolean;
    draftCaptions?: 'native' | 'srt';
    /** How the pages are written: for a draft, and for Premiere Pro or DaVinci Resolve (Final Cut Pro takes ProRes). */
    alphaDraft: NleAlpha; alphaXml: NleAlpha };
  subtitles: { format: 'srt' | 'vtt' | 'txt'; timecodes?: boolean };
  images: { as: ImageOutput; format: 'png' | 'jpg'; shortEdge: number; frame: FrameChoice; fill: FilmFrameFill };
  /** The project itself: a zip or a folder, and which parts besides its work (conversations and logs are private). */
  project: { as: 'zip' | 'folder' } & Record<ProjectPart, boolean>;
  /** The project the frame rates were picked in (its id). */
  ratesOf: string;
  /** Where exports are written. Empty = the default folder. */
  folder: string;
  /** Advanced open: what most exports leave as it is, under its heading (kept as it was left). */
  advanced: boolean;
}

const DEFAULTS: Settings = {
  dest: 'video',
  encoderMode: 'auto',
  video: { ...DEFAULT_VIDEO_EXPORT },
  gif: { width: 640, fps: 15, frame: 'current', fill: 'contain' },
  alpha: { codec: 'prores4444', source: WHOLE_FILM, shortEdge: 1080, scale: 1, fps: 'source', audio: true },
  audio: { format: 'wav', mix: true, stems: false, loudness: DELIVERY_LOUDNESS },
  nle: { app: 'auto', fps: 'source', audio: 'clips', media: DEFAULT_NLE_MEDIA, mediaChosen: false, alphaDraft: 'auto', alphaXml: 'prores4444' },
  subtitles: { format: 'srt' },
  images: { as: 'files', format: 'png', shortEdge: 1080, frame: 'current', fill: 'contain' },
  project: { as: 'zip', history: false, chat: false, logs: false },
  ratesOf: '',
  folder: '',
  advanced: false,
};

const STORE_KEY = 'openfilm.exportCenter.v1';

/** Retain previous settings, including projects last exported from the former social-platform page. */
function loadSettings(language: string, projectFps: number, projectId: string): Settings {
  const first = { ...DEFAULTS, ratesOf: projectId };
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as (Omit<Partial<Settings>, 'dest' | 'nle'> & {
      softwareEncoding?: boolean;
      nle?: Partial<Settings['nle']> & { footage?: unknown; subtitles?: unknown };
      dest?: Dest | 'social' | 'slides';
      presets?: string[]; socialQuality?: ExportQuality; socialSubs?: 'auto' | 'on' | 'off';
      slides?: Omit<Settings['images'], 'as' | 'format'> & { format?: 'pdf' | 'pptx' };
    }) | null;
    if (!raw || typeof raw !== 'object') return first;
    const { footage: _oldFootage, subtitles: _oldSubtitles, ...savedNle } = raw.nle ?? {};
    /* what this version understands of a saved choice */
    const nle = { ...DEFAULTS.nle, ...savedNle, ...readSavedNle(savedNle), ...(raw.ratesOf === projectId ? {} : { fps: 'source' as const }) };
    const images = { ...DEFAULTS.images, ...raw.images };
    if (!IMAGE_OUTPUTS.includes(images.as)) images.as = 'files';
    if (raw.dest === 'slides') {
      const { format, ...framing } = raw.slides ?? {};
      Object.assign(images, framing, { as: format === 'pdf' ? 'pdf' : 'pptx' });
    }
    const offered = exportPresetsFor(language);
    const previousPlatform = Array.isArray(raw.presets)
      ? raw.presets.find((id) => offered.some((p) => p.id === id))
      : language === 'zh-CN' ? 'bilibili' : 'youtube';
    /* rates picked in another project, or kept before it was known in which: this one's own again */
    const elsewhere = raw.ratesOf !== projectId;
    let video = raw.dest === 'social'
      ? legacySocialVideo(previousPlatform ?? 'default', raw.socialQuality, raw.socialSubs, projectFps)
      : readVideoExport(raw.video);
    if (elsewhere) video = videoExportElsewhere(video);
    if (exportPreset(video.preset) && !offered.some((p) => p.id === video.preset)) video.preset = 'custom';
    return {
      ...DEFAULTS,
      ...raw,
      dest: raw.dest === 'slides' ? 'images' : raw.dest === 'social' ? 'video' : raw.dest ?? DEFAULTS.dest,
      /* sound starts on each time: switched off for one export and kept, every later one came out silent unnoticed */
      video,
      gif: { ...DEFAULTS.gif, ...raw.gif },
      alpha: { ...DEFAULTS.alpha, ...raw.alpha, ...(elsewhere ? { fps: 'source' as const } : {}), audio: true },
      audio: { ...DEFAULTS.audio, ...raw.audio, loudness: keptLoudness(raw.audio ? raw.audio.loudness : DELIVERY_LOUDNESS, raw.audio?.loudnessChosen === true) },
      nle,
      encoderMode: raw.encoderMode === 'apple-only' || raw.encoderMode === 'software' ? raw.encoderMode
        : raw.encoderMode == null && raw.softwareEncoding === true ? 'software' : 'auto',
      subtitles: { ...DEFAULTS.subtitles, ...raw.subtitles },
      images,
      /* the parts besides the work start off each time (history, chat and logs are the person's own): only zip or
         folder is kept */
      project: { ...DEFAULTS.project, ...(raw.project?.as === 'folder' ? { as: 'folder' } : {}) },
      advanced: raw.advanced === true,
      ratesOf: projectId,
    };
  } catch {
    return first;
  }
}

function saveSettings(s: Settings): void {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* storage off (private window) */ }
  /* the preview is heard at the video's loudness */
  announceDeliveryLoudness();
}

const SHORT_EDGES = [480, 720, 1080, 1440, 2160];
/** The loudness a video can be exported at, in LUFS: streaming sites, podcasts, broadcast (EBU R128). */
const LOUDNESS_TARGETS = [-14, -16, -23] as const;
const STILL_EDGES = [720, 1080, 1440, 2160];
/** A video's rates: the project's list (lib/timecode), one spec for both. */
const FPS_CHOICES = FRAME_RATES;
const GIF_WIDTHS = [320, 480, 640, 800, 1080];
const GIF_FPS = [10, 12, 15, 20, 24];
const VIDEO_CODECS: ExportVideoCodec[] = ['h264', 'hevc', 'prores422hq', 'prores4444', 'hevc_alpha', 'vp9', 'png'];
const ALPHA_SCALES = [0.5, 1, 2];
/** The rates editors take; a source at another NTSC rate (23.976, 59.94) comes as the "source" choice. */
const NLE_FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];
/** How a draft and an XML write their pages (exports.mjs), the default first. */
const NLE_ALPHA: Record<'draft' | 'xml', readonly NleAlpha[]> = { draft: ['auto', 'png', 'prores'], xml: ['prores4444', 'png'] };
const NLE_ALPHA_NAME: Record<Exclude<NleAlpha, 'auto'>, string> = { png: 'PNG', prores: 'ProRes', prores4444: 'ProRes 4444' };
const VIDEO_SRC = /\.(mp4|m4v|mov|webm|mkv|avi|ogv)$/i;

/** Whether this machine's ffmpeg makes a codec (unknown until the server answers: assumed yes). */
function codecAvailable(codec: ExportVideoCodec, can: ExportCapabilities | null): boolean {
  if (!can) return true;
  switch (codec) {
    case 'h264': return can.h264;
    case 'hevc': return can.hevc;
    case 'hevc_alpha': return can.hevcAlpha;
    case 'vp9': return can.vp9;
    case 'prores422hq':
    case 'prores4444': return can.prores;
    case 'png': return true;
  }
}

export interface ExportCenterProps {
  open: boolean;
  stripPreview?: StripPreview;
  snapshot?: ExportSnapshot | null;
  onClose: () => void;
  projectId: string;
  /** Save pending edits before choosing the displayed revision to export. */
  displayedRevision?: string | null;
  savedRevision?: () => Promise<string | undefined>;
  refreshPreview?: () => void;
  title: string;
  /** The film's length. */
  durationMs: number;
  stage: { w: number; h: number };
  /** The delivery frame picked beside the player. */
  frame: FilmFrameId;
  /**
   * What the timeline shows (its picture clips and sounds): scene boundaries for the range, the count of scene
   * stills, which stems there are. Missing: the range is the whole film or a part from 0, and the server finds the rest.
   */
  film?: {
    scenes: readonly { startMs: number; durMs: number; label: string; src?: string }[];
    sounds: readonly { kind: Exclude<StemKind, 'footage'>; durMs: number; src?: string }[];
    /** Video clips not probed yet: the film is not known to be silent while there are any. */
    unprobed?: number;
  } | null;
  /** Caption rows on the active timeline, excluding hidden tracks. */
  visibleCaptionTracks?: number;
  /** Visible library text clips with an explicitly selected primary font. */
  textFaces?: readonly ExportTextFace[];
  fontFilesRevision?: number;
  /** Where the playhead is: the image picked to begin with (the middle of the film without it). */
  playheadMs?: number;
  /** The markers on the film (ms): the images or slides can be one at each. */
  markersMs?: readonly number[];
  /** The timeline's motion-graphic blocks: a transparent export can be just one of them. */
  mgBlocks?: readonly { clipId: string; label: string; startMs: number; durMs: number }[];
  mediaBlocks?: readonly MediaExportClip[];
  focusMediaIds?: readonly string[];
  /** From a block's "Export this clip": opens on transparent assets with that block chosen. */
  focusClipId?: string;
  /** The marked timeline range when this export was opened. */
  timelineRange?: FilmRange | null;
  /** The exports were queued (the tray shows them). */
  onQueued?: (jobs: ExportJob[]) => void;
  /**
   * The film's covers (lib/covers): shown with a video, the ticked ones exported as pictures beside it. Looked at large
   * and ticked here, never edited: the export is not where a cover is made (River, 2026-12-09: "covers aren't the export's
   * business, no editing: only look at it and choose whether to save the cover").
   */
  covers?: { projectId: string; list: readonly CoverInfo[]; main: string | null } | null;
  /** The project's frame rate (`.openfilm/settings.json`, else its footage's): a video's rate unless another is picked. */
  projectFps?: number;
  missingMediaClips?: readonly MissingMediaClip[];
  /**
   * The project's timelines, in the tabs' order, while there are two or more: which of them to export, the one shown
   * (`projectId`) ticked to begin with, each a file named for it (River, 2026-12-04: what is exported is the one in
   * front unless another is picked, with no "main" one).
   */
  timelines?: ReadonlyArray<{ id: string; label: string }>;
}

/** Delivery types that a timeline picked beside the one shown is exported in too: a whole film, the same settings. */
const EACH_TIMELINE: ReadonlySet<Dest> = new Set(['video', 'gif', 'audio', 'subtitles']);

/** Delivery types that draw the project's picture. */
const PICTURE_EXPORTS: ReadonlySet<Dest> = new Set(['video', 'alpha', 'gif', 'images']);

export function ExportCenter(props: ExportCenterProps) {
  const { open, onClose, timelineRange, durationMs: totalMs } = props;
  const t = useT();
  const communityFilm = usePart('community.film');
  const language = useLanguage();
  /** the platforms offered in this language (a platform picked in another and not offered here is not exported) */
  const presets = React.useMemo(() => exportPresetsFor(language), [language]);
  const [can, setCan] = React.useState<ExportCapabilities | null>(null);
  /** 剪映 and CapCut on this computer: an editing project for one goes into its drafts */
  const [draftApps, setDraftApps] = React.useState<{ jianying: boolean; capcut: boolean }>({ jianying: false, capcut: false });
  const [s, setS] = React.useState<Settings>(DEFAULTS);
  const [hydrated, setHydrated] = React.useState(false);
  const [scope, setScope] = React.useState<ExportScope>('all');
  const range = scope !== 'all';
  /* the timelines ticked (the one shown to begin with, each time it opens) */
  const [picked, setPicked] = React.useState<ReadonlySet<string>>(() => new Set([props.projectId]));
  const [mediaPicked, setMediaPicked] = React.useState<ReadonlySet<string>>(() => new Set());
  React.useEffect(() => { if (open) setPicked(new Set([props.projectId])); }, [open, props.projectId]);
  /* an editing program's project: every timeline (to begin with, each time it opens), or those chosen, in one project */
  const [nleAll, setNleAll] = React.useState(true);
  const [nlePicked, setNlePicked] = React.useState<ReadonlySet<string>>(() => new Set((props.timelines ?? []).map((x) => x.id)));
  const timelineIds = (props.timelines ?? []).map((x) => x.id).join('\n');
  React.useEffect(() => {
    if (!open) return;
    setNleAll(true);
    setNlePicked(new Set(timelineIds ? timelineIds.split('\n') : []));
  }, [open, timelineIds]);
  const timelineDraft: ExportRangeDraft | null = timelineRange
    ? { id: 'timeline', from: String(timelineRange.startMs / 1000), to: String(timelineRange.endMs / 1000) }
    : null;
  const [rangeParts, setRangeParts] = React.useState<ExportRangeDraft[]>([]);
  const [rangeDelivery, setRangeDelivery] = React.useState<RangeDelivery>('separate');
  /** which stretch of a range of one's own the strip and the time fields edit */
  const [activePart, setActivePart] = React.useState(0);
  const [working, setWorking] = React.useState<string | null>(null);
  /* the covers exported as pictures with a video: the main one, until others are ticked */
  const [coverPick, setCoverPick] = React.useState<readonly string[] | null>(null);
  /* the film's cover as the video's first frame (platforms that take the first frame show it) */
  const [coverFirst, setCoverFirst] = React.useState(false);
  const [hlg, setHlg] = React.useState(false);
  const coversTicked = coverPick ?? (props.covers?.main ? [props.covers.main] : []);
  /* the cover looked at large (its folder) */
  const [coverPeek, setCoverPeek] = React.useState<string | null>(null);
  React.useEffect(() => { if (!open) setCoverPeek(null); }, [open]);
  const tickCover = (folder: string, on: boolean) =>
    setCoverPick([...coversTicked.filter((f) => f !== folder), ...(on ? [folder] : [])]);
  const [result, setResult] = React.useState<{ ok: boolean; text: string } | null>(null);
  const [defaultFolder, setDefaultFolder] = React.useState<string>('');
  const [captionInfo, setCaptionInfo] = React.useState<Awaited<ReturnType<typeof exportCaptions>> | null>(null);
  /** The revision of the film its frames and captions are read of: the one saved once what was edited last is written
   *  (null until then). Read before, a caption track hidden a moment ago was still in them. */
  const [filmRev, setFilmRev] = React.useState<string | null>(null);
  /* Opt in for this export only. Other films can have different languages and tracks. */
  const [mergeSidecar, setMergeSidecar] = React.useState(false);
  const [mergeSubtitles, setMergeSubtitles] = React.useState(false);
  /** How big the project and each of its parts are (null: not known yet). */
  const [projectFaces, setProjectFaces] = React.useState<ProjectFont[]>([]);
  const inspectTextFaces = open && s.dest === 'video' && Boolean(props.textFaces?.length);
  React.useEffect(() => {
    setProjectFaces([]);
    if (!inspectTextFaces) return;
    const life = new AbortController();
    void fetch(`/api/projects/${encodeURIComponent(props.projectId)}/fonts`, { signal: life.signal, cache: 'no-store' })
      .then(async res => {
        if (!res.ok) return;
        const result = await res.json() as { fonts: ProjectFont[] };
        if (!life.signal.aborted) setProjectFaces(result.fonts);
      }).catch(() => {});
    return () => life.abort();
  }, [inspectTextFaces, props.projectId, props.fontFilesRevision]);

  const [projectSizes, setProjectSizes] = React.useState<ProjectSizes | null>(null);
  /** The footage's frame rate, as an editor's rate (an editor wants the source's exact rate: 29.97 in a 30 timeline slips a frame every 1,000). */
  const [nleSourceFps, setNleSourceFps] = React.useState<number | null>(null);
  /** The folder being typed after "Change…" (null when not editing). */
  const [folderDraft, setFolderDraft] = React.useState<string | null>(null);
  /** Until edited, the name follows the timeline selection, even if the tabs load after the dialog opens. */
  const [exportName, setExportName] = React.useState<string | null>(null);
  // A completed delivery from this dialog is relevant only to the same project, revision and settings.
  const previousVideo = React.useRef<{ id: string; key: string } | null>(null);
  const [previousJob, setPreviousJob] = React.useState<ExportJob | null>(null);
  React.useEffect(() => {
    const candidate = previousVideo.current;
    if (!open || !candidate) return;
    let active = true;
    void listExports(props.projectId).then(({ exports }) => {
      const job = exports.find((item) => item.id === candidate.id && item.status === 'done');
      if (active) setPreviousJob(job ?? null);
    }, () => { if (active) setPreviousJob(null); });
    return () => { active = false; };
  }, [open, props.projectId]);
  const dialogRef = React.useRef<HTMLDivElement>(null);
  /** the inspector scrolled: a line under its heading */
  const [scrolled, setScrolled] = React.useState(false);

  React.useLayoutEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    dialogRef.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);

  React.useEffect(() => {
    if (!open) { setHydrated(false); return; }
    const loaded = loadSettings(language, props.projectFps ?? 30, props.projectId);
    const loadedAlphaClip = props.mgBlocks?.some((b) => b.clipId === loaded.alpha.source) ?? false;
    setMediaPicked(new Set(props.focusMediaIds));
    setS(props.focusMediaIds ? { ...loaded, dest: 'media' } : props.focusClipId
      ? { ...loaded, dest: 'alpha', alpha: { ...loaded.alpha, source: props.focusClipId } }
      : timelineRange && !supportsRange(loaded.dest, loadedAlphaClip) ? { ...loaded, dest: 'video' } : loaded);
    setHydrated(true);
    setResult(null);
    setWorking(null);
    setFolderDraft(null);
    setExportName(null);
    setScope(timelineDraft ? 'timeline' : 'all');
    /* a range of one's own starts as the one marked on the timeline, else is made when asked for (pickCustom) */
    setRangeParts(timelineDraft ? [timelineDraft] : []);
    setActivePart(0);
    setRangeDelivery('separate');
    setCaptionInfo(null);
    setFilmRev(null);
    setMergeSidecar(false);
    setMergeSubtitles(false);
    setProjectSizes(null);
    const life = new AbortController();
    void exportSettings(props.projectId, life.signal).then((r) => {
      if (life.signal.aborted) return;
      setCan(r.can);
      setDraftApps(r.drafts);
      setDefaultFolder(r.folder);
    }).catch(() => {});
    /* the film as saved once the last edit is written (a track hidden just before Export pressed), then what is read
       of it: its frames, how many captions it shows; a revision not known, one of this visit's own */
    void Promise.resolve(props.savedRevision?.()).catch(() => undefined).then((rev) => {
      if (life.signal.aborted) return undefined;
      setFilmRev(rev ?? `open-${Date.now()}`);
      return exportCaptions(props.projectId, life.signal).then((r) => {
        if (life.signal.aborted) return;
        setCaptionInfo(r);
      });
    }).catch(() => {});
    return () => life.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, props.projectId]);

  React.useEffect(() => {
    if (hydrated) saveSettings(s);
  }, [s, hydrated]);

  React.useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !working) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, working]);

  const stage = props.stage;
  const film = props.film ?? null;
  const soundKinds = React.useMemo(
    () => new Set<StemKind>((film?.sounds ?? []).filter((x) => x.durMs > 0).map((x) => (x.src && VIDEO_SRC.test(x.src) ? 'footage' : x.kind))),
    [film],
  );
  /* silent only when every video's file said it has no sound: one not probed yet (or that failed to be) may have */
  const knownSilent = film != null && soundKinds.size === 0 && !film.unprobed;

  const blocks = React.useMemo(() => props.mgBlocks ?? [], [props.mgBlocks]);

  /* the first footage clip's rate, for the editor's "source" choice */
  const footageSrc = React.useMemo(
    () => [...(film?.scenes ?? [])].sort((a, b) => a.startMs - b.startMs).find((sc) => sc.src && VIDEO_SRC.test(sc.src))?.src ?? null,
    [film],
  );
  React.useEffect(() => {
    setNleSourceFps(null);
    if (!open || !footageSrc) return undefined;
    let live = true;
    void probeFps(props.projectId, footageSrc).then((fps) => {
      if (!live || fps == null) return;
      setNleSourceFps(NLE_FPS.find((f) => Math.abs(f - fps) < 0.05) ?? null);
    }).catch(() => {});
    return () => { live = false; };
  }, [open, footageSrc, props.projectId]);

  /* Clip edges remain shortcuts; the time fields can name any point in the film. */
  const boundaries = React.useMemo(() => rangeMarks(film?.scenes ?? [], totalMs), [film, totalMs]);
  /* the clip edges, which pull a range's end on the strip */
  const boundaryMs = React.useMemo(() => [...boundaries.starts, ...boundaries.ends].map((b) => b.ms), [boundaries]);

  const projectFps = props.projectFps ?? 30;
  const activeParts = scope === 'timeline' ? (timelineDraft ? [timelineDraft] : []) : rangeParts;
  const parsedRanges = range ? readExportRanges(activeParts, totalMs, projectFps) : null;
  const rangeMs = range && parsedRanges ? parsedRanges.reduce((n, [from, to]) => n + (to - from) * 1000, 0) : totalMs;

  const resolveFrame = (f: FrameChoice): FilmFrameId => (f === 'current' ? props.frame : f);
  /* 'source' is the project's own rate */
  const videoFps = videoExportFps(s.video, projectFps);
  const alphaFps = s.alpha.fps === 'source' ? projectFps : s.alpha.fps;

  /* All four deliveries share the same picks. Read the old separate lists on first use, without losing a selection. */
  const [moments, setMoments] = React.useState<number[]>([]);
  React.useEffect(() => {
    if (!open || !(totalMs > 0)) return;
    const output = loadSettings(language, projectFps, props.projectId).images.as;
    const previous = output === 'pdf' || output === 'pptx' ? 'slides' : 'images';
    const list = cleanMoments(loadSharedMoments(props.projectId, previous) ?? [], totalMs, projectFps, MOMENTS_MAX.frames);
    setMoments(list);
    saveMoments(props.projectId, 'frames', list);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, props.projectId, totalMs > 0]);
  const pickMoments = (list: number[]) => {
    setMoments(list);
    saveMoments(props.projectId, 'frames', list);
  };

  const patch = <K extends keyof Settings>(key: K, value: Partial<Settings[K]> | Settings[K]) => {
    setS((prev) => key === 'video' ? { ...prev, video: patchVideoExport(prev.video, value as Partial<VideoExportSettings>, projectFps) } : ({
      ...prev,
      [key]: typeof value === 'object' && !Array.isArray(value) && value !== null
        ? { ...(prev[key] as object), ...(value as object) }
        : value,
    }));
  };

  const dest: Dest = DESTS.includes(s.dest) ? s.dest : 'video';
  React.useEffect(() => {
    if (!open || dest !== 'project') return undefined;
    const life = new AbortController();
    void exportProjectSizes(props.projectId, life.signal).then((sizes) => {
      if (!life.signal.aborted) setProjectSizes(sizes);
    }).catch(() => {});
    return () => life.abort();
  }, [open, dest, props.projectId]);
  const imageDocument = s.images.as === 'pdf' || s.images.as === 'pptx';
  const alphaBlock = blocks.find((b) => b.clipId === s.alpha.source);
  const canRange = totalMs > 0 && supportsRange(dest, Boolean(alphaBlock));
  const scopeUnavailable = dest !== 'media' && !canRange && range;
  const selectedMedia = React.useMemo(() => (props.mediaBlocks ?? []).filter((clip) => mediaPicked.has(clip.id)), [props.mediaBlocks, mediaPicked]);
  const rangeInvalid = canRange && range && !parsedRanges;
  const rangeError = activeParts.length ? t('plugin.cut.exportCenter.rangeInvalid').replace('{end}', String(totalMs / 1000)) : t('plugin.cut.exportCenter.rangePickOne');
  /* how long what comes out is: one element alone is its own length, not the film's */
  const outMs = dest === 'alpha' && alphaBlock ? alphaBlock.durMs : rangeMs;
  const selectedVideoPreset = exportPreset(s.video.preset);
  const videoCodec: ExportVideoCodec = codecAvailable(s.video.codec, can) && VIDEO_CODECS.includes(s.video.codec) ? s.video.codec : 'h264';
  const captionOptions = React.useMemo(() => ({
    desktop: studioHost != null, platform: typeof navigator === 'undefined' ? '' : navigator.platform,
    visibleTracks: props.visibleCaptionTracks ?? 0, captionCount: captionInfo?.subtitles ?? null,
    captionSourceFailure: captionInfo?.captionSourceFailure,
  }), [props.visibleCaptionTracks, captionInfo]);
  const sidecar = React.useMemo(() => videoSidecar({
    ...captionOptions, codec: videoCodec, format: s.video.sidecar, timecodes: s.video.timecodes, merge: mergeSidecar,
  }), [captionOptions, videoCodec, s.video.sidecar, s.video.timecodes, mergeSidecar]);
  const subtitles = React.useMemo(() => subtitleFile({
    ...captionOptions, format: s.subtitles.format, timecodes: s.subtitles.timecodes, merge: mergeSubtitles,
  }), [captionOptions, s.subtitles.format, s.subtitles.timecodes, mergeSubtitles]);
  React.useEffect(() => {
    if (!sidecar.showMerge) setMergeSidecar(false);
    if (!subtitles.showMerge) setMergeSubtitles(false);
  }, [sidecar.showMerge, subtitles.showMerge]);
  /* the cover put first: the one shaped most like the video (the main one when two are as close) */
  const firstCover = React.useMemo(() => {
    const list = props.covers?.list ?? [];
    if (!list.length) return null;
    const want = filmFrameRatio(resolveFrame(s.video.frame), props.stage);
    const off = (c: CoverInfo) => Math.abs(Math.log(c.stage.w / c.stage.h / want)) - (c.folder === props.covers?.main ? 1e-6 : 0);
    return [...list].sort((a, b) => off(a) - off(b))[0]!.folder;
  }, [props.covers, s.video.frame, props.stage]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstCoverInfo = props.covers?.list.find((c) => c.folder === firstCover);
  const firstCoverRatio = firstCoverInfo ? stageRatioName(firstCoverInfo.stage) : '';
  const appleOnly = s.encoderMode === 'apple-only';
  const mp4 = videoCodec === 'h264' || videoCodec === 'hevc';
  const targetable = TARGET_CODECS.includes(videoCodec) && (videoCodec !== 'hevc' || !can || can.hevcBitrate !== false || appleOnly);
  const videoTarget = targetable ? s.video.target : null;
  const withCover = scope !== 'timeline' && coverFirst && !!firstCover && mp4;
  const appleIssue = appleEncoderIssue(can, videoCodec, videoTarget, withCover);
  const hlgAvailable = !!can?.hevcHlg && videoCodec === 'hevc' && !videoTarget && s.video.quality !== 'master' && !coverFirst && !appleOnly;
  React.useEffect(() => { if (!hlgAvailable) setHlg(false); }, [hlgAvailable]);
  const softwareChoice = (videoCodec === 'h264' && can?.h264EncoderChoice) || (videoCodec === 'hevc' && can?.hevcEncoderChoice) ||
    (!videoTarget && (videoCodec === 'prores422hq' || videoCodec === 'prores4444') && can?.proresEncoderChoice);
  const showApple = appleOnly || (mp4 && !!can?.appleHardwareOnly);
  const canPickEncoder = appleOnly || (videoTarget !== 'size' && (showApple || softwareChoice));
  const encoderMode = appleOnly ? 'apple-only' : s.encoderMode === 'software' && !softwareChoice ? 'auto' : s.encoderMode;
  const alphaCodec: ExportVideoCodec = EXPORT_ALPHA_CODECS.includes(s.alpha.codec) && codecAvailable(s.alpha.codec, can) ? s.alpha.codec : 'prores4444';
  const audioFormat = s.audio.format === 'mp3' && can && !can.mp3 ? 'wav' : s.audio.format;
  /* the same draft is 剪映's or CapCut's: the one on this computer, else (both or neither) 剪映 in Chinese and CapCut in
     any other language; always by its own name */
  const known: 'jianying' | 'capcut' = language === 'zh-CN' ? 'jianying' : 'capcut';
  const draftApp = draftApps[known] || !draftApps[known === 'jianying' ? 'capcut' : 'jianying'] ? known : known === 'jianying' ? 'capcut' : 'jianying';
  const draftHere = draftApps[draftApp];
  /** a translation naming the draft's app */
  const tApp = (path: string) => t(path).replaceAll('{app}', DRAFT_APP_NAME[draftApp]);
  const nleApp = s.nle.app === 'auto' ? (draftHere ? 'draft' : 'premiere') : s.nle.app;
  /* a draft goes into its app's drafts folder, whatever folder is picked */
  const toDrafts = dest === 'nle' && nleApp === 'draft' && draftHere;
  /* Final Cut Pro takes ProRes only: no choice */
  const nleAlphaKind = nleApp === 'draft' ? 'draft' : nleApp === 'finalcut' ? null : 'xml';
  const nleAlphaPicked = nleAlphaKind === 'draft' ? s.nle.alphaDraft : s.nle.alphaXml;
  const nleAlpha: NleAlpha = !nleAlphaKind ? 'prores4444'
    : NLE_ALPHA[nleAlphaKind].includes(nleAlphaPicked) && (!nleAlphaPicked.startsWith('prores') || codecAvailable('prores4444', can)) ? nleAlphaPicked : NLE_ALPHA[nleAlphaKind][0];
  const codecName = (c: ExportVideoCodec) => CODEC_LABEL[c] + (c === 'png' ? ` ${t('plugin.cut.exportCenter.sequence')}` : '');

  /* the parts of the project asked that it has (a part it has none of is left out) */
  const projectParts = React.useMemo(
    () => PROJECT_PARTS.filter((part) => s.project[part] && (projectSizes == null || projectSizes[part] != null)),
    [s.project, projectSizes],
  );

  /* ── the exports this screen asks for ── */
  const baseRequests = React.useMemo((): ExportRequest[] => {
    /* the tracks as they are, in a video, a GIF and pictures alike: their picture, caption tracks in it, and no
       subtitles of the voices' transcripts burned in over it (River, 2026-12-09: "导出轨道画面就够了") */
    switch (dest) {
      case 'media':
        return selectedMedia.map((clip) => ({ kind: 'media', clip: clip.id, label: clip.label.slice(0, 120) }));
      case 'video': {
        const v = s.video;
        /* and their sound (a muted track's left out, as the render leaves it), never left out here (River,
           2026-12-09: "a video exports as the person set it up, not the export's business") */
        return [{
          ...(canPickEncoder && encoderMode !== 'auto' ? { encoderMode } : {}),
          ...(canPickEncoder && encoderMode === 'software' ? { hardware: false } : {}),
          kind: 'video', codec: videoCodec, frame: resolveFrame(v.frame), fill: v.fill, shortEdge: v.shortEdge, fps: videoFps,
          ...(hlgAvailable && hlg ? { hdr: 'hlg' as const } : {}),
          ...(videoTarget === 'bitrate' ? { bitrate: Math.round(v.targetMbps * 1e6) } : videoTarget === 'size' ? {} : { quality: v.quality }),
          audio: true, label: selectedVideoPreset?.name ?? codecName(videoCodec),
          ...(selectedVideoPreset ? { preset: selectedVideoPreset.name } : {}),
          ...sidecar.request,
          ...(v.loudness != null && videoCodec !== 'png' ? { loudness: v.loudness } : {}),
          ...(withCover && firstCover ? { cover: firstCover } : {}),
        }];
      }
      case 'alpha': {
        const a = s.alpha;
        return alphaBlock
          ? [{ kind: 'video', codec: alphaCodec, clip: alphaBlock.clipId, scale: a.scale, fps: alphaFps, quality: 'high', audio: a.audio, label: alphaBlock.label }]
          : [{ kind: 'video', codec: alphaCodec, frame: 'native', shortEdge: a.shortEdge, fps: alphaFps, quality: 'high', audio: a.audio, label: codecName(alphaCodec) }];
      }
      case 'gif':
        return [{ kind: 'gif', frame: resolveFrame(s.gif.frame), fill: s.gif.fill, width: s.gif.width, fps: s.gif.fps, label: 'GIF' }];
      case 'audio': {
        const stems = s.audio.stems;
        const mixed = stems ? s.audio.mix : true;
        return [{ kind: 'audio', format: audioFormat, stems, mix: mixed, label: t(stems ? 'plugin.cut.exportCenter.audioStems' : 'plugin.cut.exportCenter.audioMix'),
          ...(mixed && s.audio.loudness != null ? { loudness: s.audio.loudness } : {}) }];
      }
      case 'nle':
        return [{
          kind: 'nle', format: nleApp === 'draft' ? draftApp : NLE_APPS[nleApp].format, fps: s.nle.fps === 'source' ? (nleSourceFps ?? projectFps) : s.nle.fps, audio: s.nle.audio, media: s.nle.media, alpha: nleAlpha,
          ...(nleApp === 'draft' && draftApp === 'jianying' && s.nle.draftCaptions === 'srt' ? { draftCaptions: 'srt' as const } : {}),
          label: nleApp === 'draft' ? tApp('plugin.cut.exportCenter.nleDraftTitle') : nleLabel(nleApp),
        }];
      case 'subtitles':
        return [{ ...subtitles.request, label: s.subtitles.format === 'txt' ? t('plugin.cut.exportCenter.transcript') : s.subtitles.format.toUpperCase() }];
      case 'images': {
        const at = momentSeconds(moments);
        if (!at.length) return [];
        const framing = { shortEdge: s.images.shortEdge, frame: resolveFrame(s.images.frame), fill: s.images.fill, at };
        return s.images.as === 'pdf' || s.images.as === 'pptx'
          ? [{ kind: 'slides', format: s.images.as, ...framing, label: s.images.as.toUpperCase() }]
          : [{ kind: 'stills', as: s.images.as, format: s.images.format, ...framing, label: t('plugin.cut.exportCenter.summaryImages').replace('{n}', String(at.length)) }];
      }
      case 'project':
        return [{
          kind: 'project', as: s.project.as, parts: projectParts,
          label: t(s.project.as === 'zip' ? 'plugin.cut.exportCenter.projectZip' : 'plugin.cut.exportCenter.projectFolder'),
        }];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dest, s, can, nleApp, nleAlpha, draftApp, props.frame, blocks, videoFps, alphaFps, nleSourceFps, sidecar, subtitles, projectParts, moments, coverFirst, firstCover, scope, selectedMedia, hlg, hlgAvailable]); // eslint-disable-line react-hooks/exhaustive-deps

  /* the sound a video's size target leaves room for: none when the film is known to have none */
  const targetAudio = (r: ExportRequest) => (r.kind === 'video' && r.audio && !knownSilent ? targetAudioBps(r.codec) : 0);
  const requests = React.useMemo(() => {
    const asked = canRange && range && parsedRanges ? applyRangeDelivery(baseRequests, parsedRanges, rangeDelivery) : baseRequests;
    if (dest !== 'video' || videoTarget !== 'size') return asked;
    /* a size is a bitrate for each file, from its own length, its peaks held to it: the file never comes out over */
    return asked.map((r) => {
      if (r.kind !== 'video') return r;
      const bitrate = Math.min(TARGET_MBPS[1] * 1e6, sizeTargetBitrate(r.codec, s.video.targetMB * 1e6, requestDurationMs(r, totalMs), targetAudio(r)));
      return { ...r, bitrate, maxrate: bitrate };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseRequests, canRange, range, parsedRanges, rangeDelivery, dest, videoTarget, s.video.targetMB, totalMs, knownSilent]);

  /* a range, not a size: what is in the picture decides a video's or a GIF's size (export-spec.ts); sound is exact */
  const sizeEstimate = React.useMemo(() => requests.reduce((total, r) => {
    const add = ([low, high]: readonly [number, number]) => ({
      low: total.low + low, high: total.high + high, largestFileHigh: Math.max(total.largestFileHigh, high),
    });
    if (r.kind === 'video') {
      /* one block's size depends on the block: not guessed */
      if (r.clip) return total;
      /* held to a bitrate: about that, a still picture less */
      if (r.bitrate) {
        const bytes = targetEstimateBytes(r.bitrate, requestDurationMs(r, totalMs), targetAudio(r));
        return add([bytes, bytes]);
      }
      const frame = r.frame ?? 'native', fill = r.fill ?? 'contain';
      const size = exportFramedDims(stage, frame, fill, r.shortEdge ?? Math.min(stage.w, stage.h));
      return add(exportEstimateBytes({
        codec: r.codec, size, filmPixels: exportFilmPixels(stage, frame, fill, size), fps: r.fps, quality: r.quality ?? 'high', durationMs: requestDurationMs(r, totalMs),
        macHighAac: studioHost != null && typeof navigator !== 'undefined' && /^Mac/i.test(navigator.platform)
          && r.codec === 'h264' && r.quality === 'high' && r.bitrate == null && r.maxrate == null && r.loudness == null,
        audio: r.audio && r.codec !== 'png' && !knownSilent, proresKs: r.hardware === false || !can?.proresChip, h264VideoToolbox: r.hardware !== false && can?.h264VideoToolbox,
      }));
    }
    if (r.kind === 'gif') {
      const frame = r.frame ?? 'native', fill = r.fill ?? 'contain';
      const size = exportGifDims(filmFrameBox(stage, frame, fill), r.width);
      return add(exportGifEstimateBytes({ size, filmPixels: exportFilmPixels(stage, frame, fill, size), fps: r.fps, durationMs: requestDurationMs(r, totalMs) }));
    }
    if (r.kind === 'audio') {
      /* 48 kHz 16-bit stereo; AAC and MP3 at 256k (exports.mjs SOUND_CODECS) */
      const per = r.format === 'wav' ? 192_000 : 32_000;
      const files = (r.mix ? 1 : 0) + (r.stems ? soundKinds.size : 0);
      const bytes = per * (requestDurationMs(r, totalMs) / 1000) * Math.max(1, files);
      return add([bytes, bytes]);
    }
    if (r.kind === 'project' && projectSizes) {
      const bytes = r.parts.reduce((n, part) => n + (projectSizes[part] ?? 0), projectSizes.work);
      return add([bytes, bytes]);
    }
    return total;
  }, { low: 0, high: 0, largestFileHigh: 0 }), [requests, stage, totalMs, soundKinds, knownSilent, projectSizes, can]);
  const lowSize = formatBytes(sizeEstimate.low), highSize = formatBytes(sizeEstimate.high);
  const estText = sizeEstimate.high > 0 ? (lowSize === highSize ? highSize : `${lowSize}–${highSize}`) : '';
  /* a size asked is what the file stays under, said in its own words (formatBytes counts in 1024s) */
  const sizeCap = dest === 'video' && videoTarget === 'size' && requests.length === 1 ? `≤ ${Number(s.video.targetMB.toFixed(2))} MB` : '';

  const folder = s.folder || defaultFolder;
  const [disk, setDisk] = React.useState<{ folder: string; freeBytes: number; lowAPFS: boolean } | null>(null);
  // Recheck on entry and when a new destination is committed. Typing a name or scrubbing
  // a range only recomputes the existing estimate.
  const checkSpace = open && dest === 'video' && Boolean(folder);
  React.useEffect(() => {
    setDisk(null);
    if (!checkSpace) return;
    const life = new AbortController();
    const query = new URLSearchParams({ view: 'space', folder });
    const url = `/api/plugins/film/projects/${encodeURIComponent(props.projectId)}/exports?${query}`;
    void fetch(url, { signal: life.signal, cache: 'no-store' }).then(async res => {
      if (!res.ok) return;
      const { freeBytes, lowAPFS } = await res.json() as { freeBytes: number | null; lowAPFS?: boolean };
      if (!life.signal.aborted && freeBytes != null && Number.isSafeInteger(freeBytes) && freeBytes >= 0) setDisk({ folder, freeBytes, lowAPFS: lowAPFS === true });
    }).catch(() => {});
    return () => life.abort();
  }, [checkSpace, folder, props.projectId]);
  /* where it goes, in two names as the canvas has it ("日出 › 导出"): the folder in what holds it; one of the person's
     own folders (the Desktop, where exports go unless one is picked) by the name this language gives it, alone */
  const [folderIn, folderOwn] = folder ? placeNames(folder, t) : ['', t('plugin.cut.exportCenter.defaultFolder')];
  const folderLabel = [folderIn, folderOwn].filter(Boolean).join(' › ');

  /* which timelines go out: with two or more and a whole film of a kind each can be, those ticked; a stretch is the
     one shown's only */
  const timelineChoice = (props.timelines?.length ?? 0) > 1 && EACH_TIMELINE.has(dest);
  const selectedTimelines = timelineChoice ? props.timelines!.filter((x) => range ? x.id === props.projectId : picked.has(x.id)) : [];
  const otherTimelines = selectedTimelines.filter((x) => x.id !== props.projectId);
  const thisTimeline = !timelineChoice || range || picked.has(props.projectId);
  /* an editing program's: one project holding every timeline chosen (each a sequence of it), in the tabs' order */
  const nleTimelines = (props.timelines?.length ?? 0) > 1 && dest === 'nle' && nleApp !== 'otio';
  const nleChosen = nleTimelines ? (props.timelines ?? []).filter((x) => nleAll || nlePicked.has(x.id)).map((x) => x.id) : [];
  const timelineCount = nleTimelines ? Math.min(1, nleChosen.length) : (thisTimeline ? 1 : 0) + otherTimelines.length;
  const timelineLabel = (id: string) => selectedTimelines.find((x) => x.id === id)?.label ?? '';
  const timelineName = selectedTimelines.length === 1 ? selectedTimelines[0].label : '';
  const defaultName = timelineName || props.title;
  const typedName = !toDrafts && dest !== 'media' ? exportName?.trim() : undefined;
  // Leave an ordinary project's name unset so the server can add its size and range.
  const fileName = typedName || timelineName;
  // The current timeline supplies the duration and content used by estimates; other selections have their own.
  const estimatesShownTimeline = thisTimeline && otherTimelines.length === 0
    && (!nleTimelines || (nleChosen.length === 1 && nleChosen[0] === props.projectId));
  const fileCount = Math.max(1, timelineCount) * requests.reduce((n, r) => {
    if (r.kind === 'stills' && r.as === 'files') return n + (r.at?.length ?? 1);
    if (r.kind === 'audio') return n + (r.mix ? 1 : 0) + (r.stems ? Math.max(1, soundKinds.size) : 0);
    if (r.kind === 'video' && r.sidecar) return n + 2;
    return n + 1;
  }, 0);

  // The result is historical: source assets, machine load and caches can change without editing film.html.
  const videoKey = dest === 'video' && thisTimeline && !otherTimelines.length && requests.length === 1
    && fileCount === 1 && !coversTicked.length && props.displayedRevision && folder
    ? JSON.stringify([props.projectId, props.displayedRevision, totalMs, stage.w, stage.h, folder, requests[0]]) : null;
  const previous = previousJob && previousJob.id === previousVideo.current?.id && previousVideo.current.key === videoKey
    && previousJob.bytes != null && previousJob.bytes > 0 && previousJob.startedAt != null && previousJob.finishedAt != null
    ? { bytes: formatBytes(previousJob.bytes), time: formatFilmTime(previousJob.finishedAt - previousJob.startedAt) } : null;

  const missingFonts = React.useMemo(() => thisTimeline && inspectTextFaces && !rangeInvalid
    ? missingExportFaces(props.textFaces ?? [], projectFaces, range ? parsedRanges : null).filter(name => !familyRenders(name))
    : [], [thisTimeline, inspectTextFaces, rangeInvalid, props.textFaces, projectFaces, range, parsedRanges]);
  /* The preview's missing-file report is advisory. A selection may render without those sources. */
  const { files: missing, audioOnly } = missingExportMedia(props.missingMediaClips ?? [],
    canRange && range ? (dest === 'video' && parsedRanges ? parsedRanges : []) : null);
  // Recheck at export time so restoring the file while this dialog is open works immediately.
  const captionFailure = thisTimeline && (dest === 'subtitles' || (dest === 'video' && sidecar.request.sidecar))
    ? captionInfo?.captionSourceFailure : undefined;
  const missingReason = captionFailure ? captionSourceMessage(t, captionFailure)
    : thisTimeline && missing.length && PICTURE_EXPORTS.has(dest)
    ? t(dest === 'video' && audioOnly ? 'plugin.cut.exportCenter.missingAudioSkipped' : 'plugin.cut.exportCenter.missingMedia').replace('{n}', String(missing.length))
      .replace('{files}', missing.slice(0, 3).map((f) => f.split('/').pop()).join(', ') + (missing.length > 3 ? ', …' : ''))
    : null;
  const emptyReason = ((): string | null => {
    if (dest === 'media') {
      if (!selectedMedia.length) return t('plugin.cut.exportCenter.mediaPick');
      if (selectedMedia.length > 2400) return t('plugin.cut.exportCenter.mediaLimit');
      return null;
    }
    if (!totalMs && dest !== 'project') return t('plugin.cut.exportCenter.emptyFilm');
    if (scopeUnavailable) return t('plugin.cut.exportCenter.rangeUnavailable');
    if (rangeInvalid) return rangeError;
    if (dest === 'video' && appleOnly && appleIssue) return t(`plugin.cut.exportCenter.${appleIssue}`);
    if (dest === 'video' && videoTarget) {
      const mbps = videoTarget === 'bitrate' ? s.video.targetMbps : Math.min(...requests.map((r) => (r.kind === 'video' ? r.bitrate ?? 0 : Infinity))) / 1e6;
      if (videoTarget === 'bitrate' && !(mbps >= TARGET_MBPS[0] && mbps <= TARGET_MBPS[1])) return t('plugin.cut.exportCenter.targetRange');
      if (videoTarget === 'size' && !(mbps >= TARGET_MBPS[0])) {
        const least = Math.max(...requests.map((r) => (r.kind === 'video' ? sizeTargetLeast(r.codec, requestDurationMs(r, totalMs), targetAudio(r)) : 0)));
        return t('plugin.cut.exportCenter.targetTooSmall').replace('{min}', `${Math.ceil(least / 1e5) / 10} MB`);
      }
    }
    if (dest === 'images' && moments.length === 0) return t('plugin.cut.exportCenter.pickMoments');
    if (dest === 'images' && imageDocument && moments.length > MOMENTS_MAX.slides) return t('plugin.cut.exportCenter.imagePageLimit').replace('{n}', String(MOMENTS_MAX.slides));
    if (dest === 'subtitles' && subtitles.count === 0) return t('plugin.cut.exportCenter.noCaptions');
    if (dest === 'audio' && knownSilent) return t('plugin.cut.exportCenter.noAudio');
    if (timelineCount === 0) return t('plugin.cut.exportCenter.pickTimeline');
    return null;
  })();

  /* ── doing it ── */
  const whyNot = (e: unknown) => (e instanceof TypeError ? t('plugin.cut.exportCenter.engineDown') : e instanceof Error ? e.message : String(e));
  const queue = async (jobs: ExportRequest[]) => {
    if (working || rangeInvalid || scopeUnavailable) return;
    setResult(null);
    setWorking(t('plugin.cut.exportCenter.queueing'));
    try {
      const numberParts = canRange && range && rangeDelivery === 'separate' && (parsedRanges?.length ?? 0) > 1;
      const named = fileName ? jobs.map((job, index) => ({ ...job, name: numberParts ? `${fileName} - ${String(index + 1).padStart(2, '0')}` : fileName })) : jobs;
      /* For a batch, only a name entered by the user is a prefix. */
      const batchName = (label: string) => typedName ? `${typedName} - ${label}` : label;
      const forTimeline = (label: string) => selectedTimelines.length > 1 ? jobs.map((job) => ({ ...job, name: batchName(label) })) : named;
      /* an editing program's project of several timelines: one export of them all; of one, that one's own */
      if (nleTimelines && nleChosen.length) {
        const [only] = nleChosen;
        const shown = nleChosen.length > 1 || only === props.projectId;
        const asks = nleChosen.length > 1 ? named.map((job) => (job.kind === 'nle' ? { ...job, timelines: nleChosen } : job)) : named;
        const revision = shown ? await props.savedRevision?.() : undefined;
        props.onQueued?.(await startExports(nleChosen.length > 1 ? props.projectId : only, asks, s.folder || undefined, revision));
        onClose();
        return;
      }
      const own = thisTimeline ? forTimeline(timelineLabel(props.projectId)) : [];
      const revision = own.some((job) => job.kind !== 'project') ? await props.savedRevision?.() : undefined;
      const queued = own.length ? await startExports(props.projectId, own, s.folder || undefined, revision) : [];
      if (videoKey && revision === props.displayedRevision && queued.length === 1) {
        previousVideo.current = { id: queued[0].id, key: videoKey };
        setPreviousJob(null);
      }
      /* the others as their files are now (their pages save as they are edited); one refused keeps no other from going
         out, and is what stays ticked, so exporting again makes no second copy of the rest */
      const refused: { id: string; text: string }[] = [];
      for (const other of otherTimelines) {
        try {
          queued.push(...await startExports(other.id, forTimeline(other.label), s.folder || undefined));
        } catch (e) {
          refused.push({ id: other.id, text: t('plugin.cut.exportCenter.timelineRefused').replace(/\{(name|error)\}/g, (_, key: string) => (key === 'name' ? other.label : whyNot(e))) });
        }
      }
      props.onQueued?.(queued);
      /* the ticked covers, as pictures beside the video */
      if (dest === 'video' && scope !== 'timeline' && thisTimeline && props.covers && coversTicked.length) {
        void coversApi.draw(props.covers.projectId, [...coversTicked], 'jpg', { folder: folder || undefined, reveal: false }).catch(() => {});
      }
      if (refused.length) {
        // A single retry keeps the full name it had in the batch.
        if (refused.length === 1 && selectedTimelines.length > 1 && typedName) setExportName(batchName(timelineLabel(refused[0].id)));
        setPicked(new Set(refused.map((r) => r.id)));
        setResult({ ok: false, text: refused.map((r) => r.text).join('\n') });
        return;
      }
      onClose();
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === 'export-preview-expired') {
        props.refreshPreview?.();
        setResult({ ok: false, text: t('plugin.cut.exportCenter.previewRefreshing') });
      } else {
        setResult({ ok: false, text: whyNot(e) });
      }
    } finally {
      setWorking(null);
    }
  };

  const commitFolder = () => {
    if (folderDraft == null) return;
    const next = folderDraft.trim();
    patch('folder', next === defaultFolder ? '' : next);
    setFolderDraft(null);
  };
  /* the app's own folder dialog where there is an app (lib/host.ts `folders`); in a browser, the path typed */
  /* the system's folder dialog: the app's own where there is an app (lib/host.ts `folders`), else the one Studio opens
     on this computer for the page; only where neither can, the path is typed */
  const [picking, setPicking] = React.useState(false);
  const changeFolder = async () => {
    if (picking) return;
    setPicking(true);
    try {
      const ask = { title: t('plugin.cut.exportCenter.pickTitle'), button: t('plugin.cut.exportCenter.pickButton'), ...(folder ? { at: folder } : {}) };
      const pick = studioHost?.folders?.pick;
      const picked = pick ? await pick(ask) : await pickFolder(ask.title, ask.at);
      if (picked) patch('folder', picked === defaultFolder ? '' : picked);
    } catch {
      setFolderDraft(folder);
    } finally {
      setPicking(false);
    }
  };

  /* ── what the stage shows: the film at one moment in the export's frame, the film as a strip under it ── */
  /** the moment picked on the strip (null: the playhead, the stretch marked, or the film's middle) */
  const [playingSelection, playSelection] = React.useState<string | null>(null);
  React.useEffect(() => { if (!open) playSelection(null); }, [open]);
  const [peekMs, setPeekMs] = React.useState<number | null>(null);
  /** the moments the strip's frames show (it says, as its width changes) */
  const [stripCells, setStripCells] = React.useState<readonly number[]>([]);
  React.useEffect(() => {
    if (!open) { setPeekMs(null); setStripCells([]); }
  }, [open]);
  const restMs = scope === 'timeline' && timelineRange
    ? (timelineRange.startMs + timelineRange.endMs) / 2
    : props.playheadMs != null && props.playheadMs >= 0 && props.playheadMs < totalMs ? props.playheadMs : totalMs / 2;
  const stillMs = totalMs > 0 ? momentAt(peekMs ?? restMs, totalMs, projectFps) : 0;
  const stillUrl = filmFrameUrl(props.projectId, stillMs, STILL_W, filmRev ?? undefined, dest === 'video');
  const thumbUrl = (ms: number) => filmFrameUrl(props.projectId, ms, THUMB_W, filmRev ?? undefined, dest === 'video');
  const stripShown = canRange;
  const alphaCards = React.useMemo(
    () => [{ clipId: WHOLE_FILM, label: t('plugin.cut.exportCenter.alphaWhole'), startMs: 0, durMs: totalMs }, ...blocks],
    [blocks, totalMs, t],
  );
  const cardMs = (b: { clipId: string; startMs: number; durMs: number }) =>
    momentAt(b.clipId === WHOLE_FILM ? restMs : b.startMs + b.durMs / 2, totalMs, projectFps);
  // The first render still has the last visit's settings. Wait for this visit's range and destination.
  const drawFrames = open && hydrated && filmRev != null && totalMs > 0;
  const still = { url: stillUrl, thumb: thumbUrl(stillMs) };
  const stageShown = dest === 'video' || dest === 'gif' || (dest === 'alpha' && !blocks.length);
  const frames = useFilmFrames(props.projectId, drawFrames && stageShown ? still : null, !drawFrames ? [] : [
    ...(dest === 'alpha' && blocks.length ? alphaCards.map((b) => thumbUrl(cardMs(b))) : []),
    ...(stripShown ? stripCells.map(thumbUrl) : []),
  ], filmRev);
  /* while the picked moment's picture loads, its strip frame's (or the last one shown) stands in */
  const picture = useStill(frames, still);
  const openingStill = drawFrames && dest === 'video' && peekMs == null && !picture.retry && filmRev === props.displayedRevision
    ? exportSnapshotAt(props.snapshot, props.projectId, props.displayedRevision, props.fontFilesRevision, stillMs) : undefined;
  const advancedRef = React.useRef<HTMLElement>(null);

  /* ── the range: the stretches exported, as the strip draws them and the time fields say them ── */
  const frameGap = 1000 / projectFps;
  const partOf = (d: ExportRangeDraft): StripPart => {
    const r = readExportRange(d.from, d.to, totalMs, projectFps);
    return r ? { from: r.fromMs, to: r.toMs } : { from: 0, to: totalMs };
  };
  const draftOf = (p: StripPart, id: string): ExportRangeDraft => ({ id, from: String(p.from / 1000), to: String(p.to / 1000) });
  const customParts = rangeParts.map(partOf);
  const editing = Math.min(activePart, Math.max(0, customParts.length - 1));
  const selectedRange = parsedRanges?.[scope === 'custom' ? editing : 0];
  const video = baseRequests[0];
  const previewRequest = dest === 'video' && selectedRange && video?.kind === 'video'
    ? JSON.stringify({ video: { ...video, range: selectedRange }, filmRev: props.displayedRevision ?? undefined }) : null;
  const previewActive = previewRequest != null && playingSelection === previewRequest;
  React.useEffect(() => { playSelection(null); }, [props.projectId, previewRequest]);
  const stripParts: StripPart[] = scope === 'custom' ? customParts
    : scope === 'timeline' && timelineRange ? [{ from: timelineRange.startMs, to: timelineRange.endMs }]
      : [{ from: 0, to: totalMs }];
  /** the stretch edited, moved on the strip or typed: from the whole film or the timeline's, it becomes one's own */
  const editPart = (p: StripPart) => {
    if (scope === 'custom' && rangeParts.length) setRangeParts((was) => was.map((d, i) => (i === editing ? draftOf(p, d.id) : d)));
    else { setRangeParts([draftOf(p, 'strip')]); setActivePart(0); setScope('custom'); }
    setResult(null);
  };
  /** a range of one's own asked for: the last one made, else the middle half of the film */
  const pickCustom = () => {
    if (!rangeParts.length) {
      setRangeParts([draftOf({ from: snapToFrame(totalMs * 0.25, projectFps), to: snapToFrame(totalMs * 0.75, projectFps) }, 'part')]);
      setActivePart(0);
    }
    setScope('custom');
    setResult(null);
  };
  /** another stretch: the middle of the widest stretch not taken yet */
  const freeGap = (() => {
    const spans = [...customParts].sort((a, b) => a.from - b.from);
    let best = { from: 0, to: 0 };
    let at = 0;
    for (const p of [...spans, { from: totalMs, to: totalMs }]) {
      if (p.from - at > best.to - best.from) best = { from: at, to: p.from };
      at = Math.max(at, p.to);
    }
    return best.to - best.from >= 2 * frameGap ? best : null;
  })();
  const addPart = () => {
    if (!freeGap || rangeParts.length >= EXPORT_RANGE_MAX) return;
    const len = freeGap.to - freeGap.from;
    const part = len > 2000
      ? { from: snapToFrame(freeGap.from + len / 4, projectFps), to: snapToFrame(freeGap.to - len / 4, projectFps) }
      : { from: snapToFrame(freeGap.from, projectFps), to: snapToFrame(freeGap.to, projectFps) };
    const list = [...rangeParts, draftOf(part, `part-${Date.now()}`)].sort((a, b) => partOf(a).from - partOf(b).from);
    setRangeParts(list);
    setActivePart(list.findIndex((d) => partOf(d).from === part.from));
    setPeekMs(momentAt(part.from, totalMs, projectFps));
    setResult(null);
  };
  const removePart = () => {
    if (rangeParts.length < 2) return;
    setRangeParts((was) => was.filter((_, i) => i !== editing));
    setActivePart(Math.max(0, editing - 1));
    setResult(null);
  };
  /** one end typed: the other kept at least a frame away */
  const typeEdge = (edge: 'from' | 'to', ms: number) => {
    const p = customParts[editing];
    if (!p) return;
    const at = Math.min(totalMs, Math.max(0, snapToFrame(ms, projectFps)));
    editPart(edge === 'from' ? { from: Math.min(at, p.to - frameGap), to: p.to } : { from: p.from, to: Math.max(at, p.from + frameGap) });
    setPeekMs(momentAt(at, totalMs, projectFps));
  };

  if (!open || typeof document === 'undefined') return null;

  /** this dialog's own words */
  const x = (key: string) => t(`plugin.cut.exportCenter.${key}`);
  const primaryLabel = working
    ?? (fileCount > 1 ? x('exportN').replace('{n}', String(fileCount)) : x('export'));
  const disabled = Boolean(working) || Boolean(emptyReason) || (dest === 'nle' && s.nle.app === 'auto' && !can);
  const frameName = (f: FilmFrameId) => (f === 'native' ? stageRatioName(stage) : f);
  const edgeName = (p: number) => (p === 2160 ? '4K' : `${p}p`);

  /* ── the inspector of the kind picked: what most exports change in sections, the rest under Advanced at its foot
        (closed until opened, what it holds said beside it); the stage beside it shows what comes out ── */
  const sections: React.ReactNode[] = [];
  const advanced: React.ReactNode[] = [];
  const summary: string[] = [];
  let footnote: React.ReactNode = null;
  let stageBody: React.ReactNode = null;
  let stageInfo = '';
  const loudnessChoices: MenuChoice[] = [
    { value: 'mixed', label: x('loudnessAsMixed') },
    ...LOUDNESS_TARGETS.map((n) => ({ value: String(n), label: `${n} LUFS` })),
  ];
  const timelineCheck = (id: string, label: string, checked: boolean, off: boolean, onChange: (on: boolean) => void) => (
    <label key={id} className={`flex h-8 min-w-0 items-center gap-2.5 rounded-[7px] px-2 text-[13px] text-[var(--text)] ${off ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:bg-[var(--bg-hover)]'}`}>
      <input type="checkbox" className="h-[15px] w-[15px] shrink-0 accent-[var(--accent)]" disabled={off} checked={checked}
        onChange={(e) => { onChange(e.currentTarget.checked); setResult(null); }} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {id === props.projectId ? <span className="shrink-0 rounded-[5px] bg-[var(--bg-field)] px-1.5 py-px text-[11px] text-[var(--text-muted)]">{x('timelineShown')}</span> : null}
    </label>
  );
  const toggleIn = (set: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>, id: string) => (on: boolean) =>
    set((was) => { const next = new Set(was); if (on) next.add(id); else next.delete(id); return next; });
  /** the picture's frame and how the film goes in it; while the frame is the film's own shape there is nothing to fit,
      so the choice is not shown (River, 2026-12-07: no Fit when there is nothing to choose) */
  const frameFields = (value: FrameChoice, fill: FilmFrameFill, onFrame: (f: FrameChoice) => void, onFill: (f: FilmFrameFill) => void) => {
    const f = resolveFrame(value);
    const same = sameFrame(stage, f);
    const frameField = (
      <Field key="frame" label={x('frame')}>
        <FrameTiles value={value} current={props.frame} stage={stage} language={language} video={dest === 'video'} onChange={onFrame} t={t} />
      </Field>
    );
    if (same) return [frameField];
    return [
      frameField,
      <Field key="fill" label={x('fill')} note={dest === 'video' && f === PHONE_FRAME && fill === 'contain'
        && !EXPORT_ALPHA_CODECS.includes(videoCodec) ? x('phoneFit') : undefined}>
        <Segmented
          label={x('fill')}
          value={fill}
          options={[
            { value: 'contain', label: x('fillContain') },
            { value: 'cover', label: x('fillCover') },
          ]}
          onChange={onFill}
        />
      </Field>,
    ];
  };
  /* what the stage shows: the picture in this frame (video, GIF), else `stageBody`, taking the room (`stageGrow`) or
     not; the images' picker lays out the stage itself */
  let stagePicture: FilmFrameBox | null = null;
  let stageGrow = false;
  let stageOwn = false;
  /** where an editing program's timelines or a film's are listed */
  const timelinesNote = (text: string | undefined) => (text ? <p className="px-2 pt-1 text-[11.5px] leading-[1.45] text-[var(--text-faint)]">{text}</p> : null);

  if (dest === 'media') {
    const clips = props.mediaBlocks ?? [];
    const all = clips.length > 0 && selectedMedia.length === clips.length;
    stageOwn = true;
    stageInfo = x('mediaSelected').replace('{n}', String(selectedMedia.length));
    footnote = x('mediaHint');
    stageBody = clips.length ? (
      <>
        <label className="mb-2 flex h-8 shrink-0 cursor-pointer items-center gap-2.5 px-2 text-[13px] text-[var(--text)]">
          <input type="checkbox" className="h-[15px] w-[15px] accent-[var(--accent)]" checked={all}
            ref={(input) => { if (input) input.indeterminate = selectedMedia.length > 0 && !all; }}
            onChange={(e) => { setMediaPicked(new Set(e.currentTarget.checked ? clips.map((clip) => clip.id) : [])); setResult(null); }} />
          {x('mediaAll')}
        </label>
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {clips.map((clip) => (
            <label key={clip.id} className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-[7px] px-2 text-[13px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
              <input type="checkbox" className="h-[15px] w-[15px] shrink-0 accent-[var(--accent)]" checked={mediaPicked.has(clip.id)}
                onChange={(e) => { toggleIn(setMediaPicked, clip.id)(e.currentTarget.checked); setResult(null); }} />
              <span className="min-w-0 flex-1 truncate" title={clip.label}>{clip.label}</span>
              <span className="shrink-0 text-[11.5px] tabular-nums text-[var(--text-muted)]">
                {formatFilmTime(clip.fromMs)} – {formatFilmTime(clip.toMs)} · {clip.format}
              </span>
            </label>
          ))}
        </div>
      </>
    ) : <p className="text-[13px] text-[var(--text-muted)]">{x('mediaEmpty')}</p>;
  }

  if (dest === 'video') {
    const v = s.video;
    const frame = resolveFrame(v.frame);
    const dims = exportFramedDims(stage, frame, v.fill, v.shortEdge);
    const limitSeconds = selectedVideoPreset?.maxDurationSec;
    const tooLong = thisTimeline && (!range || parsedRanges != null) && limitSeconds != null &&
      requests.some((job) => job.kind === 'video' && requestDurationMs(job, totalMs) > limitSeconds * 1000);
    const maxMB = selectedVideoPreset?.standardWebUploadMaxMB;
    const mayExceedUploadSize = thisTimeline && (!range || parsedRanges != null) &&
      maxMB != null && sizeEstimate.largestFileHigh > maxMB * 1_000_000;
    const qualityShown = !(videoCodec.startsWith('prores') || videoCodec === 'png');
    const coverable = videoCodec === 'h264' || videoCodec === 'hevc';
    stageInfo = `${frameName(frame)} · ${dims.w} × ${dims.h} · ${videoFps} fps`;
    stagePicture = filmFrameBox(stage, frame, v.fill);
    sections.push(
      <Section key="preset">
        <Field
          label={x('videoPreset')}
          note={(
            <>
              {v.preset === 'custom' ? x('presetCustomHint') : x('presetChangeHint')}
              {tooLong ? <span className="block text-[var(--warn)]">{x(selectedVideoPreset?.durationLimitScope === 'standard-account' ? 'tooLongStandardAccount' : 'tooLong').replace('{max}', formatFilmTime(selectedVideoPreset!.maxDurationSec! * 1000))}</span> : null}
              {mayExceedUploadSize ? <span className="block text-[var(--warn)]">{x('uploadSizeStandardAccount').replace('{platform}', selectedVideoPreset!.name).replace('{max}', String(maxMB))}</span> : null}
            </>
          )}
        >
          <Popup
            label={x('videoPreset')}
            value={v.preset}
            detail={v.preset === 'custom' ? undefined : selectedVideoPreset ? `${selectedVideoPreset.frame} · ${edgeName(v.shortEdge)}` : x('presetFollowFrame')}
            groups={[
              { choices: [{ value: 'default', label: x('presetDefault') }] },
              { label: x('platformPresets'), choices: presets.map((p) => ({ value: p.id, label: p.name, sub: p.frame })) },
              ...(v.preset === 'custom' ? [{ choices: [{ value: 'custom', label: x('presetCustom') }] }] : []),
            ]}
            onPick={(id) => { if (id !== 'custom') patch('video', videoExportPreset(id, projectFps)); }}
          />
        </Field>
      </Section>,
      <Section key="picture" title={x('sectionPicture')}>
        {frameFields(v.frame, v.fill, (f) => patch('video', f === PHONE_FRAME ? { frame: f, fill: 'contain' } : { frame: f }),
          (fill) => patch('video', { fill }))}
        <Field label={x('resolution')}>
          <Popup
            label={x('resolution')}
            value={String(v.shortEdge)}
            detail={`${dims.w} × ${dims.h}`}
            choices={SHORT_EDGES.map((p) => {
              const d = exportFramedDims(stage, frame, v.fill, p);
              return { value: String(p), label: edgeName(p), sub: `${d.w} × ${d.h}` };
            })}
            onPick={(p) => patch('video', { shortEdge: Number(p) })}
          />
        </Field>
        {qualityShown ? (
          <Field label={x('quality')} note={videoTarget ? x('qualityTarget').replace('{what}', x(videoTarget === 'bitrate' ? 'qBitrate' : 'qSize')) : undefined}>
            <Segmented<ExportQuality>
              label={x('quality')}
              value={videoTarget ? null : v.quality}
              options={[
                { value: 'standard', label: x('qStandard') },
                { value: 'high', label: x('qHigh') },
                { value: 'master', label: x('qMaster') },
              ]}
              onChange={(quality) => patch('video', { quality, target: null })}
            />
          </Field>
        ) : null}
      </Section>,
    );
    /* the covers, made already: ticked ones come out as pictures beside the video */
    if (props.covers && scope !== 'timeline' && props.covers.list.length) {
      const covers = props.covers;
      sections.push(
        <Section key="covers" title={t('plugin.cut.covers.exportField')}>
          {/* a cover opens large; the check at its corner (or under it, large) says whether it is saved with the video */}
          <div className="flex flex-wrap items-end gap-3" data-export-covers="">
            {covers.list.map((c) => {
              const on = coversTicked.includes(c.folder);
              return (
                <div key={c.folder} data-export-cover={c.folder} className="flex flex-col items-center gap-1">
                  <div className="relative">
                    <button type="button" onClick={() => setCoverPeek(c.folder)} data-export-cover-open=""
                      aria-label={t('plugin.cut.covers.largeOpen')} title={t('plugin.cut.covers.largeOpen')}
                      className="block rounded-[5px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
                      <img src={coverThumb(covers.projectId, c, 200)} alt="" draggable={false}
                        className={`block max-h-[64px] max-w-[96px] rounded-[5px] transition ${on ? 'ring-2 ring-[var(--accent)]' : 'opacity-55 ring-1 ring-[var(--border)] hover:opacity-85'}`} />
                    </button>
                    <button type="button" role="checkbox" aria-checked={on} aria-label={t('plugin.cut.covers.exportSave')} title={t('plugin.cut.covers.exportSave')}
                      onClick={() => tickCover(c.folder, !on)} data-export-cover-tick=""
                      className={`absolute right-1 top-1 flex h-[18px] w-[18px] items-center justify-center rounded-full transition-colors ${
                        on ? 'bg-[var(--accent)] text-white shadow-[0_1px_3px_rgba(0,0,0,0.35)]'
                          : 'bg-[rgba(0,0,0,0.4)] text-transparent shadow-[inset_0_0_0_1.5px_rgba(255,255,255,0.9),0_1px_3px_rgba(0,0,0,0.35)] hover:text-white/80'}`}>
                      <Check size={11} strokeWidth={3} aria-hidden />
                    </button>
                  </div>
                  <span className="text-[11px] tabular-nums text-[var(--text-muted)]">{stageRatioName(c.stage)}{c.folder === covers.main ? ` · ${t('plugin.cut.covers.mainBadge')}` : ''}</span>
                </div>
              );
            })}
          </div>
        </Section>,
      );
    }

    advanced.push(
      <Field key="codec" label={x('codec')}>
        <Popup
          label={x('codec')}
          value={videoCodec}
          choices={VIDEO_CODECS.map((c) => {
            const unavailable = !codecAvailable(c, can);
            return { value: c, label: codecName(c), sub: unavailable ? x('notOnThisComputer') : x(`codecShort.${c}`), disabled: unavailable };
          })}
          onPick={(codec) => patch('video', { codec: codec as ExportVideoCodec })}
        />
      </Field>,
      <Field key="fps" label={x('fps')}>
        <FpsPopup label={x('fps')} value={videoFps} rates={FPS_CHOICES} own={{ fps: projectFps, note: x('fpsProject') }}
          onPick={(fps) => patch('video', { fps: fps === projectFps ? 'source' : fps })} />
      </Field>,
    );
    if (hlgAvailable) advanced.push(
      <Field key="hdr" label="HDR">
        <Segmented<'sdr' | 'hlg'> label="HDR" value={hlg ? 'hlg' : 'sdr'}
          options={[{ value: 'sdr', label: 'SDR · BT.709' }, { value: 'hlg', label: 'HLG · BT.2020 · 10-bit' }]}
          onChange={value => setHlg(value === 'hlg')} />
      </Field>,
    );
    if (qualityShown && targetable) {
      advanced.push(
        <Field key="rate" label={x('rateControl')}>
          <Segmented<'quality' | 'bitrate' | 'size'>
            label={x('rateControl')}
            value={videoTarget ?? 'quality'}
            options={[
              { value: 'quality', label: x('rateByQuality') },
              { value: 'bitrate', label: x('qBitrate') },
              ...(!appleOnly && (videoCodec !== 'hevc' || can?.hevcBitrate !== false) ? [{ value: 'size' as const, label: x('qSize') }] : []),
            ]}
            onChange={(q) => patch('video', { target: q === 'quality' ? null : q })}
          />
        </Field>,
      );
      if (videoTarget) {
        advanced.push(
          <Field
            key="target"
            label={x(videoTarget === 'bitrate' ? 'qBitrate' : 'qSize')}
            note={appleOnly ? undefined : videoTarget === 'bitrate' ? x('targetBitrateHint')
              : x('targetSizeHint').replace('{rate}', formatMbps(Math.min(...requests.map((r) => (r.kind === 'video' ? r.bitrate ?? 0 : Infinity)))))}
          >
            <TargetInput
              key={videoTarget}
              value={videoTarget === 'bitrate' ? v.targetMbps : v.targetMB}
              unit={videoTarget === 'bitrate' ? 'Mb/s' : 'MB'}
              label={x(videoTarget === 'bitrate' ? 'qBitrate' : 'qSize')}
              onChange={(n) => patch('video', videoTarget === 'bitrate' ? { targetMbps: n } : { targetMB: n })}
            />
          </Field>,
        );
      }
    }
    if (videoCodec !== 'png') {
      advanced.push(
        <Field key="loudness" label={x('loudness')} note={x('loudnessHint')}>
          <Popup label={x('loudness')} value={v.loudness == null ? 'mixed' : String(v.loudness)} choices={loudnessChoices}
            onPick={(value) => patch('video', { loudness: value === 'mixed' ? null : Number(value), loudnessChosen: true })} />
        </Field>,
      );
    }
    if (sidecar.showFormat) {
      advanced.push(
        <Field key="sidecar" label={x('sidecar')} note={x('sidecarHint')}>
          <Segmented
            label={x('sidecar')}
            value={v.sidecar}
            options={[
              { value: 'none', label: x('noSidecar') },
              { value: 'srt', label: 'SRT' },
              { value: 'vtt', label: 'VTT' },
              { value: 'txt', label: 'TXT' },
            ]}
            onChange={(sidecar) => patch('video', { sidecar })}
          />
        </Field>,
      );
      if (v.sidecar === 'txt') {
        advanced.push(
          <Toggle key="sidecar-timecodes" label={x('includeTimecodes')} note="[00:00:01.250]"
            checked={!!v.timecodes} onChange={(timecodes) => patch('video', { timecodes })} />,
        );
      }
      if (sidecar.showMerge) {
        advanced.push(
          <Toggle key="merge-sidecar" label={x('mergeSidecar')} note={x('mergeSidecarHint')}
            checked={mergeSidecar} onChange={setMergeSidecar} />,
        );
      }
    }
    /* a film with no cover yet says nothing of covers: they are made in the cover design, not here */
    if (props.covers && scope !== 'timeline' && props.covers.list.length) {
      advanced.push(
        <Toggle key="cover-first" label={t('plugin.cut.covers.exportFirst')} checked={coverFirst && coverable} disabled={!coverable} onChange={setCoverFirst}
          note={coverable ? t('plugin.cut.covers.exportFirstNote').replace('{ratio}', firstCoverRatio) : t('plugin.cut.covers.exportFirstCodec')} />,
      );
    }
    if (canPickEncoder) {
      advanced.push(
        <Field key="encoder" label={x('encoderMode')} note={showApple ? x(appleIssue ?? 'appleHint') : undefined}>
          <Popup label={x('encoderMode')} value={encoderMode}
            choices={[
              { value: 'auto', label: x('encoderAutomatic') },
              ...(showApple ? [{ value: 'apple-only', label: x('encoderApple'), disabled: !!appleIssue }] : []),
              ...(softwareChoice ? [{ value: 'software', label: x('encoderSoftware') }] : []),
            ]}
            onPick={(mode) => setS((current) => ({ ...current, encoderMode: mode as EncoderMode }))} />
        </Field>,
      );
      if (encoderMode !== 'auto') summary.push(x(appleOnly ? 'encoderApple' : 'encoderSoftware'));
    }
    summary.push(codecName(videoCodec), `${videoFps} fps`);
    if (qualityShown && videoTarget === 'bitrate') summary.push(`${Number(v.targetMbps.toFixed(2))} Mb/s`);
    if (qualityShown && videoTarget === 'size') summary.push(`≤ ${Number(v.targetMB.toFixed(2))} MB`);
    if (videoCodec !== 'png' && v.loudness != null) summary.push(`${v.loudness} LUFS`);
  }

  if (dest === 'gif') {
    const frame = resolveFrame(s.gif.frame);
    const dims = exportGifDims(filmFrameBox(stage, frame, s.gif.fill), s.gif.width);
    stageInfo = `${frameName(frame)} · ${dims.w} × ${dims.h} · ${s.gif.fps} fps`;
    stagePicture = filmFrameBox(stage, frame, s.gif.fill);
    sections.push(
      <Section key="picture" title={x('sectionPicture')}>
        {frameFields(s.gif.frame, s.gif.fill, (f) => patch('gif', { frame: f }), (fill) => patch('gif', { fill }))}
        <Field label={x('gifWidth')}>
          <Popup label={x('gifWidth')} value={String(s.gif.width)} detail={`${dims.w} × ${dims.h}`}
            choices={GIF_WIDTHS.map((w) => ({ value: String(w), label: `${w}px` }))} onPick={(w) => patch('gif', { width: Number(w) })} />
        </Field>
      </Section>,
    );
    footnote = x('gifHint');
    advanced.push(
      <Field key="fps" label={x('fps')}>
        <Popup label={x('fps')} value={String(s.gif.fps)} choices={GIF_FPS.map((f) => ({ value: String(f), label: `${f} fps` }))} onPick={(f) => patch('gif', { fps: Number(f) })} />
      </Field>,
    );
    summary.push(`${s.gif.fps} fps`);
  }

  if (dest === 'alpha') {
    const a = s.alpha;
    const chosen = alphaBlock ? alphaBlock.clipId : WHOLE_FILM;
    stageInfo = `${codecName(alphaCodec)} · ${alphaBlock ? `${a.scale}×` : edgeName(a.shortEdge)} · ${alphaFps} fps`;
    /* the whole film only (no page of its own to take out): the stage as a video's, the picture and the strip under it;
       with pages, each a card to pick from */
    if (!blocks.length) stagePicture = filmFrameBox(stage, 'native', 'contain');
    else stageGrow = true;
    if (blocks.length) stageBody = (
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <h4 className="text-[12px] font-semibold text-[var(--text)]">{x('alphaSource')}</h4>
        {/* 4 px all round, given back by -m-1: room for the chosen card's ring (2 px off it, 2 px wide), which the
            scrolling grid would otherwise cut at its top and left */}
        <div role="group" aria-label={x('alphaSource')} className="-m-1 grid min-h-0 content-start gap-3 overflow-y-auto overscroll-contain p-1"
          style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(168px, 1fr))' }}>
          {alphaCards.map((b) => {
            const on = chosen === b.clipId;
            return (
              <button key={b.clipId} type="button" aria-pressed={on} aria-label={b.label} onClick={() => patch('alpha', { source: b.clipId })}
                className="group flex min-w-0 flex-col gap-1.5 text-left">
                <span className={`relative block w-full overflow-hidden rounded-[7px] bg-black transition ${on ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--stage-bg)]' : 'ring-1 ring-[var(--border)] group-hover:ring-[var(--border-strong)]'}`}
                  style={{ aspectRatio: `${stage.w} / ${stage.h}` }}>
                  {frames.get(thumbUrl(cardMs(b))) ? <img src={frames.get(thumbUrl(cardMs(b)))} alt="" draggable={false} className="h-full w-full object-contain" /> : null}
                </span>
                <span className="flex min-w-0 items-baseline gap-2 px-0.5">
                  <span className={`min-w-0 flex-1 truncate text-[12.5px] ${on ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'}`}>{b.label}</span>
                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-faint)]">
                    {b.clipId === WHOLE_FILM ? x('alphaWholeHint') : formatFilmTime(b.durMs)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
    sections.push(
      <Section key="format">
        {blocks.length ? null : (
          <Field label={x('alphaSource')} note={x('alphaNoBlocks')}>
            <span className="flex min-h-[26px] items-center text-[13px] text-[var(--text)]">{x('alphaWhole')}</span>
          </Field>
        )}
        <Field label={x('format')}>
          <Popup
            label={x('format')}
            value={alphaCodec}
            choices={EXPORT_ALPHA_CODECS.map((c) => {
              const unavailable = !codecAvailable(c, can);
              return { value: c, label: codecName(c), sub: unavailable ? x('notOnThisComputer') : x(`alphaCodecHint.${c}`), disabled: unavailable };
            })}
            onPick={(codec) => patch('alpha', { codec: codec as ExportVideoCodec })}
          />
        </Field>
        {alphaBlock ? (
          <Field label={x('alphaScale')}>
            <Segmented label={x('alphaScale')} value={a.scale} options={ALPHA_SCALES.map((k) => ({ value: k, label: `${k}×` }))} onChange={(scale) => patch('alpha', { scale })} />
          </Field>
        ) : (
          <Field label={x('resolution')}>
            <Popup label={x('resolution')} value={String(a.shortEdge)} choices={SHORT_EDGES.map((p) => ({ value: String(p), label: edgeName(p) }))}
              onPick={(p) => patch('alpha', { shortEdge: Number(p) })} />
          </Field>
        )}
        {alphaCodec !== 'png' ? <Toggle label={x('includeAudio')} checked={a.audio} onChange={(audio) => patch('alpha', { audio })} /> : null}
      </Section>,
    );
    footnote = x('alphaHint');
    advanced.push(
      <Field key="fps" label={x('fps')}>
        <FpsPopup label={x('fps')} value={alphaFps} rates={FPS_CHOICES} own={{ fps: projectFps, note: x('fpsProject') }}
          onPick={(fps) => patch('alpha', { fps: fps === projectFps ? 'source' : fps })} />
      </Field>,
    );
    summary.push(`${alphaFps} fps`);
  }

  if (dest === 'nle') {
    const hints = nleApp === 'draft' ? capCutDraftHints(draftApp, studioHost != null) : null;
    const draftHint = draftHere
      ? hints?.detected ?? 'plugin.cut.exportCenter.nleHintDraft'
      : hints?.undetected ?? 'plugin.cut.exportCenter.nleHintDraftNone';
    const apps = [
      { value: 'draft' as const, label: DRAFT_APP_NAME[draftApp], icon: EDITOR_ICON[draftApp] },
      { value: 'premiere' as const, label: NLE_APPS.premiere.name, icon: EDITOR_ICON.premiere },
      { value: 'resolve' as const, label: NLE_APPS.resolve.name, icon: EDITOR_ICON.resolve },
      { value: 'finalcut' as const, label: NLE_APPS.finalcut.name, icon: EDITOR_ICON.finalcut },
      { value: 'otio' as const, label: NLE_APPS.otio.name, icon: EDITOR_ICON.otio },
    ];
    const nleFps = s.nle.fps === 'source' ? (nleSourceFps ?? projectFps) : s.nle.fps;
    stageInfo = `${stageRatioName(stage)} · ${stage.w} × ${stage.h} · ${nleFps} fps`;
    /* the editors as their own icons, the one picked lit; what that one gets said under them; the timelines after.
       Centred in the stage while it all fits; when it does not, the list of timelines gives up its room and scrolls
       in itself (#689: past 17 or so, the last ones were cut off below the dialog, out of reach) */
    stageGrow = true;
    stageBody = (
      <div className="mx-auto flex min-h-0 w-full max-w-[680px] flex-1 flex-col items-center justify-center">
        <div role="group" aria-label={x('nleFor')} className="flex shrink-0 flex-wrap justify-center gap-1.5">
          {apps.map((app) => {
            const on = nleApp === app.value;
            return (
              <button key={app.value} type="button" aria-pressed={on} aria-label={app.label} onClick={() => { if (!on) patch('nle', { app: app.value }); }}
                className={`group flex w-[118px] flex-col items-center gap-2 rounded-[14px] px-2 pb-3 pt-3.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--accent)_45%,transparent)] ${
                  on ? 'bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] shadow-[inset_0_0_0_1px_var(--accent)]' : 'hover:bg-[var(--bg-hover)]'
                }`}>
                <img src={app.icon} alt="" draggable={false}
                  className="h-[60px] w-[60px] select-none drop-shadow-[0_3px_8px_rgba(0,0,0,0.22)] transition-transform duration-150 group-active:scale-95 motion-reduce:transition-none" />
                <span className={`max-w-full text-center text-[12.5px] leading-[1.3] ${on ? 'font-medium text-[var(--text)]' : 'text-[var(--text-muted)]'}`}>{app.label}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-4 max-w-[540px] shrink-0 text-center text-[12.5px] leading-[1.55] text-[var(--text-muted)]">
          {tApp(nleApp === 'draft' ? draftHint : NLE_HINTS[nleApp])}
        </p>
        {nleTimelines ? (
          <div className="mt-6 flex min-h-0 w-full max-w-[520px] flex-col rounded-[12px] bg-[color-mix(in_srgb,var(--text)_4%,transparent)] p-3 shadow-[inset_0_0_0_0.5px_var(--border)]">
            <div className="flex shrink-0 items-center gap-3 pl-1">
              <h4 className="min-w-0 flex-1 text-[13px] text-[var(--text)]">{x('timelines')}</h4>
              <div className="w-[200px]">
                <Segmented<'all' | 'some'>
                  label={x('timelines')}
                  value={nleAll ? 'all' : 'some'}
                  options={[
                    { value: 'all', label: x('timelinesAll').replace('{n}', String(props.timelines!.length)) },
                    { value: 'some', label: x('timelinesSome') },
                  ]}
                  onChange={(next) => { setNleAll(next === 'all'); setResult(null); }}
                />
              </div>
            </div>
            {!nleAll ? (
              <div data-export-nle-timelines="" className="mt-2 min-h-0 overflow-y-auto overscroll-contain">
                {props.timelines!.map((tl) => timelineCheck(tl.id, tl.label, nlePicked.has(tl.id), false, toggleIn(setNlePicked, tl.id)))}
              </div>
            ) : null}
            {nleChosen.length > 1 ? <p className="mt-2 shrink-0 pl-1 text-[11.5px] leading-[1.45] text-[var(--text-faint)]">{x('timelinesNle')}</p> : null}
          </div>
        ) : null}
      </div>
    );
    sections.push(
      <Section key="media" title={x('nleMedia')}>
        <Choices
          label={x('nleMedia')}
          value={s.nle.media}
          options={[
            { value: 'link', label: x('nleMediaLink'), sub: x('nleMediaLinkHint') },
            { value: 'copy', label: x('nleMediaCopy'), sub: x(nleApp === 'draft' && draftApp === 'capcut' ? 'nleMediaCopyCapCutHint' : 'nleMediaCopyHint') },
          ]}
          onChange={(media) => patch('nle', { media, mediaChosen: true })}
        />
        <p className="mt-1 text-[11.5px] leading-[1.45] text-[var(--text-faint)]">{x('nleMediaGeneratedHint')}</p>
        {nleApp === 'draft' && s.nle.media === 'link' && (
          <p className="mt-1 text-[11.5px] leading-[1.45] text-[var(--text-faint)]">{x('nleDraftLinkedEffectsHint')}</p>
        )}
      </Section>,
    );
    if (nleApp === 'draft' && draftApp === 'jianying') {
      const subtitleLabel = x('dest.subtitles');
      advanced.push(
        <Field key="draftCaptions" stacked label={subtitleLabel} note={s.nle.draftCaptions === 'srt' ? x('draftLocalSrtHint') : undefined}>
          <Segmented<'native' | 'srt'> compact label={subtitleLabel} value={s.nle.draftCaptions === 'srt' ? 'srt' : 'native'}
            options={[{ value: 'native', label: x('draftCaptionTrack') }, { value: 'srt', label: x('draftLocalSrt') }]}
            onChange={(draftCaptions) => patch('nle', { draftCaptions })} />
        </Field>,
      );
      if (s.nle.draftCaptions === 'srt') summary.push(x('draftLocalSrt'));
    }
    if (nleAlphaKind) {
      const kind = nleAlphaKind;
      advanced.push(
        <Field key="pages" label={x('nleAlpha')} note={x(`nleAlphaHint.${nleAlpha}`)}>
          <Segmented
            label={x('nleAlpha')}
            value={nleAlpha}
            options={NLE_ALPHA[kind].map((c) => {
              const unavailable = c.startsWith('prores') && !codecAvailable('prores4444', can);
              return { value: c, label: c === 'auto' ? x('nleAlphaAuto') : NLE_ALPHA_NAME[c], disabled: unavailable, title: unavailable ? x('notOnThisComputer') : undefined };
            })}
            onChange={(c) => patch('nle', kind === 'draft' ? { alphaDraft: c } : { alphaXml: c })}
          />
        </Field>,
      );
      summary.push(nleAlpha === 'auto' ? x('nleAlphaAuto') : NLE_ALPHA_NAME[nleAlpha]);
    }
    /* the sound as clips or as stems, what each makes said under it: picked with nothing said, the two read as the same
       (a person's report, forwarded by River 2026-12-10). With the timeline shown alone, the stems it gives (one for
       each kind of sound in it, exports.mjs STEMS); a timeline with no sound gives the same project either way */
    const nleShownAlone = !nleTimelines || (nleChosen.length === 1 && nleChosen[0] === props.projectId);
    const nleSilent = nleShownAlone && knownSilent;
    const nleStems = nleShownAlone && film ? STEM_KINDS.filter((k) => soundKinds.has(k)) : [];
    const nleSoundNote = nleSilent ? x('nleAudioSilent') : s.nle.audio === 'clips' ? x('nleAudioClipsHint') : (
      <>
        {nleStems.length ? <span data-export-nle-stems="" className="block text-[var(--text-muted)]">{nleStems.map((k) => x(`stem.${k}`)).join(' · ')}</span> : null}
        {x('nleAudioStemsHint').replace('{footage}', x('stem.footage'))}
      </>
    );
    advanced.push(
      <Field key="fps" label={x('fps')}>
        <FpsPopup label={x('fps')} value={nleFps} rates={NLE_FPS}
          own={nleSourceFps ? { fps: nleSourceFps, note: x('fpsSource') } : { fps: projectFps, note: x('fpsProject') }}
          onPick={(fps) => patch('nle', { fps: fps === (nleSourceFps ?? projectFps) ? 'source' : fps })} />
      </Field>,
      <Field key="sound" label={x('nleAudio')} note={<span data-export-nle-sound={nleSilent ? 'silent' : s.nle.audio}>{nleSoundNote}</span>}>
        <Segmented
          label={x('nleAudio')}
          value={s.nle.audio}
          disabled={nleSilent}
          options={[
            { value: 'clips', label: x('nleAudioClips') },
            { value: 'stems', label: x('nleAudioStems') },
          ]}
          onChange={(audio) => patch('nle', { audio })}
        />
      </Field>,
    );
    summary.push(`${nleFps} fps`, ...(nleSilent ? [] : [x(s.nle.audio === 'stems' ? 'nleAudioStems' : 'nleAudioClips')]));
  }

  /* several stretches of one's own: each a file, or one file of them all in time order */
  if (canRange && scope === 'custom' && rangeParts.length > 1) {
    sections.unshift(
      <Section key="delivery">
        <Field label={x('rangeDelivery')} note={x(rangeDelivery === 'merged' ? 'rangeMergedHint' : 'rangeSeparateHint')}>
          <Popup
            label={x('rangeDelivery')}
            value={rangeDelivery}
            choices={[{ value: 'separate', label: x('rangeSeparate') }, { value: 'merged', label: x('rangeMerged') }]}
            onPick={(next) => { setRangeDelivery(next as RangeDelivery); setResult(null); }}
          />
        </Field>
      </Section>,
    );
  }

  const baseName = fileName || props.title;

  if (dest === 'audio') {
    const mixed = s.audio.mix || !s.audio.stems;
    const stems = STEM_KINDS.filter((k) => soundKinds.has(k));
    stageBody = (
      <FilesOut title={x('filesOut')} files={[
        ...(mixed ? [{ key: 'mix', icon: <AudioLines size={15} />, name: `${baseName}.${audioFormat}`, meta: x('audioMix') }] : []),
        ...(s.audio.stems ? (stems.length ? stems : [null]).map((k) => ({
          key: k ?? 'stems', icon: <AudioLines size={15} />, name: k ? `${baseName} - ${x(`stem.${k}`)}.${audioFormat}` : `${baseName} - ….${audioFormat}`, meta: k ? x(`stem.${k}`) : x('audioStems'),
        })) : []),
      ]} />
    );
    stageInfo = `${audioFormat.toUpperCase()}`;
    sections.push(
      <Section key="format">
        <Field label={x('format')} note={x(`audioHint.${audioFormat}`)}>
          <Segmented
            label={x('format')}
            value={audioFormat}
            options={(['wav', 'm4a', 'mp3'] as const).map((f) => {
              const unavailable = f === 'mp3' && can != null && !can.mp3;
              return { value: f, label: f.toUpperCase(), disabled: unavailable, title: unavailable ? x('notOnThisComputer') : undefined };
            })}
            onChange={(format) => patch('audio', { format })}
          />
        </Field>
      </Section>,
      <Section key="what" title={x('contents')}>
        <Toggle label={x('audioMix')} checked={mixed} locked={!s.audio.stems} onChange={(mix) => patch('audio', { mix })} />
        <Toggle label={x('audioStems')} checked={s.audio.stems} onChange={(on) => patch('audio', { stems: on })} note={(
          <>
            {s.audio.stems && film ? <span className="block text-[var(--text-muted)]">{stems.map((k) => x(`stem.${k}`)).join(' · ') || x('noAudio')}</span> : null}
            {x('stemsHint')}
          </>
        )} />
      </Section>,
    );
    if (mixed) {
      advanced.push(
        <Field key="loudness" label={x('loudness')} note={x('loudnessHint')}>
          <Popup label={x('loudness')} value={s.audio.loudness == null ? 'mixed' : String(s.audio.loudness)} choices={loudnessChoices}
            onPick={(value) => patch('audio', { loudness: value === 'mixed' ? null : Number(value), loudnessChosen: true })} />
        </Field>,
      );
      summary.push(s.audio.loudness == null ? x('loudnessAsMixed') : `${s.audio.loudness} LUFS`);
    }
  }

  if (dest === 'subtitles') {
    const ext = s.subtitles.format;
    stageBody = (
      <FilesOut title={x('filesOut')} files={[{ key: 'subs', icon: <Captions size={15} />, name: `${baseName}.${ext}`, meta: subtitles.count == null ? '' : x('captionCount').replace('{n}', String(subtitles.count)) }]} />
    );
    sections.push(
      <Section key="format">
        <Field label={x('format')} note={x(`subsHint.${s.subtitles.format}`)}>
          <Segmented
            label={x('format')}
            value={s.subtitles.format}
            options={(['srt', 'vtt', 'txt'] as const).map((f) => ({ value: f, label: f === 'txt' ? x('transcript') : f.toUpperCase() }))}
            onChange={(format) => patch('subtitles', { format })}
          />
        </Field>
        {s.subtitles.format === 'txt' ? (
          <Toggle label={x('includeTimecodes')} note="[00:00:01.250]"
            checked={!!s.subtitles.timecodes} onChange={(timecodes) => patch('subtitles', { timecodes })} />
        ) : null}
        {subtitles.showMerge ? (
          <Toggle label={x('mergeSidecar')} note={x('mergeSidecarHint')}
            checked={mergeSubtitles} onChange={setMergeSubtitles} />
        ) : null}
      </Section>,
    );
  }

  /* One set of frames, delivered as picture files, a zip, PDF or PPTX. */
  if (dest === 'images') {
    stageOwn = true;
    stageBody = drawFrames ? (
      <MomentPicker
        stripPreview={props.stripPreview}
        projectId={props.projectId}
        rev={filmRev}
        totalMs={totalMs}
        fps={projectFps}
        stage={stage}
        frame={resolveFrame(s.images.frame)}
        fill={s.images.fill}
        scenes={film?.scenes ?? []}
        markersMs={props.markersMs ?? []}
        playheadMs={props.playheadMs}
        value={moments}
        onChange={pickMoments}
        max={imageDocument ? MOMENTS_MAX.slides : MOMENTS_MAX.frames}
      />
    ) : null;
    sections.push(
      <Section key="output">
        <Field label={x('imageOutput')} note={x(s.images.as === 'files' ? 'imageFilesHint' : s.images.as === 'zip' ? 'imageZipHint' : `slidesHint.${s.images.as}`)}>
          <Popup label={x('imageOutput')} value={s.images.as}
            choices={IMAGE_OUTPUTS.map((output) => ({ value: output, label: output === 'files' ? x('imageFiles') : output.toUpperCase() }))}
            onPick={(as) => patch('images', { as: as as ImageOutput })} />
        </Field>
        {!imageDocument ? (
          <Field label={x('imageFormat')}>
            <Segmented label={x('imageFormat')} value={s.images.format} options={[{ value: 'png', label: 'PNG' }, { value: 'jpg', label: 'JPG' }]} onChange={(format) => patch('images', { format })} />
          </Field>
        ) : null}
        <Field label={x('resolution')}>
          <Popup label={x('resolution')} value={String(s.images.shortEdge)} choices={STILL_EDGES.map((p) => ({ value: String(p), label: edgeName(p) }))}
            onPick={(p) => patch('images', { shortEdge: Number(p) })} />
        </Field>
      </Section>,
    );
    const frame = resolveFrame(s.images.frame);
    advanced.push(...frameFields(s.images.frame, s.images.fill, (f) => patch('images', { frame: f }), (fill) => patch('images', { fill })));
    summary.push(frameName(frame));
  }

  if (dest === 'project') {
    const sizeBadge = (bytes: number | null | undefined) => (bytes != null && projectSizes
      ? <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-faint)]">{formatBytes(bytes)}</span> : null);
    stageBody = (
      <FilesOut title={x('filesOut')} files={[{
        key: 'project', icon: <FolderArchive size={15} />, name: s.project.as === 'zip' ? `${baseName}.zip` : `${baseName}/`,
        meta: estText,
      }]} />
    );
    sections.push(
      <Section key="format">
        <Field label={x('format')} note={x(s.project.as === 'zip' ? 'projectZipHint' : 'projectFolderHint')}>
          <Segmented
            label={x('format')}
            value={s.project.as}
            options={[{ value: 'zip', label: x('projectZip') }, { value: 'folder', label: x('projectFolder') }]}
            onChange={(as) => patch('project', { as })}
          />
        </Field>
      </Section>,
      <Section key="contents" title={x('contents')}>
        <Toggle label={x('projectPart.work')} badge={sizeBadge(projectSizes?.work)} note={x('projectPartHint.work')} checked locked onChange={() => {}} />
        {PROJECT_PARTS.map((part) => {
          const none = projectSizes != null && projectSizes[part] == null;
          return (
            <Toggle key={part} label={x(`projectPart.${part}`)} badge={none ? null : sizeBadge(projectSizes?.[part] ?? 0)}
              note={none ? x('projectPartNone') : x(`projectPartHint.${part}`)}
              checked={s.project[part] && !none} disabled={none} onChange={(on) => patch('project', { [part]: on })} />
          );
        })}
      </Section>,
    );
    footnote = x('projectHint');
  }

  /* which of the project's timelines, while it has two or more: the one shown ticked to begin with */
  const pickedLabels = selectedTimelines.map((tl) => tl.label);
  const timelinePicker = timelineChoice ? (
    <TimelinesButton
      label={x('timelines')}
      text={pickedLabels.length ? `${pickedLabels[0]}${pickedLabels.length > 1 ? ` +${pickedLabels.length - 1}` : ''}` : x('pickTimeline')}
    >
      <div data-export-timelines="" className="flex min-h-0 flex-col p-1">
        {range ? null : <>
          <label data-export-timelines-all="" className="flex h-8 shrink-0 cursor-pointer items-center gap-2.5 rounded-[7px] px-2 text-[13px] text-[var(--text)] hover:bg-[var(--bg-hover)]">
            <input type="checkbox" className="h-[15px] w-[15px] shrink-0 accent-[var(--accent)]" checked={pickedLabels.length === props.timelines!.length}
              ref={(input) => { if (input) input.indeterminate = pickedLabels.length > 0 && pickedLabels.length < props.timelines!.length; }}
              onChange={(e) => { setPicked(new Set(e.currentTarget.checked ? props.timelines!.map((tl) => tl.id) : [])); setResult(null); }} />
            <span className="min-w-0 flex-1 truncate">{x('timelinesAll').replace('{n}', String(props.timelines!.length))}</span>
          </label>
          <div aria-hidden className="mx-2 my-1 h-px shrink-0 bg-[var(--border)]" />
        </>}
        <div className="min-h-0 overflow-y-auto overscroll-contain">
          {props.timelines!.map((tl) => {
            const here = tl.id === props.projectId;
            const off = range && !here;
            return timelineCheck(tl.id, tl.label, here ? thisTimeline : !off && picked.has(tl.id), off || (here && range), toggleIn(setPicked, tl.id));
          })}
        </div>
        {timelinesNote(range ? x('timelinesRange') : undefined)}
      </div>
    </TimelinesButton>
  ) : null;

  /* the stretch exported: the whole film, the one marked on the timeline, or a range of one's own (its ends typed in
     place, a stretch added or taken away beside them) */
  const partLength = (ms: number) => (ms < 60_000 ? x('lengthSeconds').replace('{n}', String(Math.round(ms / 100) / 10)) : formatFilmTime(ms));
  const edited = customParts[editing];
  const rangeSide = scope === 'timeline' && timelineRange ? (
    <span className="min-w-0 truncate text-[13px] tabular-nums text-[var(--text)]">
      {`${formatFilmTime(timelineRange.startMs)} – ${formatFilmTime(timelineRange.endMs)}`}
    </span>
  ) : scope === 'custom' && edited ? (
    <div className="flex min-w-0 items-center gap-1">
      {customParts.length > 1 ? <span className="mr-1 shrink-0 text-[12px] text-[var(--text-faint)]">{x('rangeSegment').replace('{n}', String(editing + 1))}</span> : null}
      <TimeField ms={edited.from} fps={projectFps} label={x('rangeFrom')} onCommit={(ms) => typeEdge('from', ms)} />
      <span aria-hidden className="text-[13px] text-[var(--text-faint)]">–</span>
      <TimeField ms={edited.to} fps={projectFps} label={x('rangeTo')} onCommit={(ms) => typeEdge('to', ms)} />
      <span className="ml-1.5 shrink-0 text-[12px] tabular-nums text-[var(--text-faint)]">{partLength(edited.to - edited.from)}</span>
      <span aria-hidden className="mx-1.5 h-4 w-px shrink-0 bg-[var(--border)]" />
      <IconButton label={x('rangeAdd')} onClick={addPart} disabled={!freeGap || rangeParts.length >= EXPORT_RANGE_MAX}><Plus size={14} /></IconButton>
      <IconButton label={x('rangeRemove').replace('{n}', String(editing + 1))} onClick={removePart} disabled={rangeParts.length < 2}><Minus size={14} /></IconButton>
    </div>
  ) : (
    <span className="min-w-0 truncate text-[13px] tabular-nums text-[var(--text)]">{`0:00 – ${formatFilmTime(totalMs)}`}</span>
  );
  const scopeChoice = (
    <Segmented<ExportScope>
      fit
      label={x('range')}
      value={scope}
      options={[
        { value: 'all', label: x('rangeAll') },
        ...(timelineRange ? [{ value: 'timeline' as const, label: x('rangeTimeline') }] : []),
        { value: 'custom', label: x('rangePart') },
      ]}
      onChange={(next) => { if (next === 'custom') pickCustom(); else { setScope(next); setResult(null); } }}
    />
  );
  /* under the picture: the range and the strip, in every kind a range is exported of */
  const below = stripShown ? (
    <>
      <div className="flex h-[26px] min-w-0 items-center gap-3">
        {scopeChoice}
        <div className="ml-auto flex min-w-0 items-center justify-end">{rangeSide}</div>
      </div>
      <FilmStrip
        totalMs={totalMs}
        fps={projectFps}
        ratio={stage.w / Math.max(1, stage.h)}
        frameSrc={(ms) => frames.get(thumbUrl(ms))}
        preview={props.stripPreview}
        onCells={setStripCells}
        playhead={stillMs}
        onPlayhead={(ms) => { playSelection(null); setPeekMs(ms); }}
        parts={stripParts}
        active={scope === 'custom' ? editing : 0}
        onActive={setActivePart}
        onPart={editPart}
        snaps={boundaryMs}
        label={x('stripHint')}
        labels={{ from: x('rangeFrom'), to: x('rangeTo'), fit: x('stripFit'), zoom: x('stripZoom'), preview: x('stripSourcePreview') }}
      />
    </>
  ) : null;
  /* a range asked of a kind that takes none: said, with the way back to the whole film */
  const rangeRefused = scopeUnavailable && dest !== 'project' ? scopeChoice : null;

  /* the kind of file after the name, the same with one file or several of one kind (parts, timelines, pictures); none
     where they differ (a video with its subtitles beside it) or a draft is named by its app */
  const ext = toDrafts || requests.some((r) => r.kind === 'video' && r.sidecar) ? '' : (() => {
    switch (dest) {
      case 'video': return CODEC_EXT[videoCodec];
      case 'alpha': return CODEC_EXT[alphaCodec];
      case 'gif': return '.gif';
      case 'audio': return s.audio.stems ? '' : `.${audioFormat}`;
      case 'subtitles': return `.${s.subtitles.format}`;
      case 'project': return s.project.as === 'zip' ? '.zip' : '';
      case 'images': return imageDocument ? `.${s.images.as}` : s.images.as === 'zip' ? '.zip' : `.${s.images.format}`;
      default: return '';
    }
  })();
  /* under the kind's name: what it is made as (a video: its container and its codec's mark), else what it is for */
  const caption = dest === 'video' ? `${CODEC_EXT[videoCodec].slice(1).toUpperCase()} · ${x(`codecShort.${videoCodec}`)}`
    : dest === 'alpha' ? `${codecName(alphaCodec)} · ${x(`codecShort.${alphaCodec}`)}`
      /* an editing project: the app it opens in and what it is made as ("剪映草稿", "Final Cut Pro · FCPXML") */
      : dest === 'nle' ? (nleApp === 'draft' ? tApp('plugin.cut.exportCenter.nleDraftTitle') : `${NLE_APPS[nleApp].name} · ${NLE_APPS[nleApp].format === 'otio' ? '.otio' : NLE_APPS[nleApp].format.toUpperCase()}`)
        : tApp(`plugin.cut.exportCenter.destHint.${dest}`);
  /* the labels' column: as wide as the language's labels need, the same in every section */
  const labelW = language === 'zh-CN' ? 60 : language === 'ja' || language === 'ko' ? 72 : 84;
  const peeked = coverPeek ? props.covers?.list.find((c) => c.folder === coverPeek) ?? null : null;

  return createPortal(
    /* a plain dim, no backdrop blur: a blur over the whole window is drawn again on every frame of a wheel scroll in
       the dialog, and the window flickered on macOS. A press beside it does nothing: it closes by its × (or Esc) */
    <div data-export-backdrop="" className={LARGE_DIALOG_BACKDROP}>
      <div
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
        aria-modal="true"
        aria-label={x('title')}
        className={`${LARGE_DIALOG_SURFACE} relative flex h-[min(720px,calc(100dvh-48px))] w-[min(1200px,calc(100vw-48px))] min-w-0 overflow-hidden outline-none [--stage-bg:#efeff1] dark:[--stage-bg:#151516]`}
        style={{ animation: 'openfilm-rise 0.22s cubic-bezier(0.2, 0.8, 0.2, 1) both' }}
      >
        {/* left: the kinds of export, in groups: what is delivered as a film (an editing project second, the next
            most wanted), the parts of one, then the project itself */}
        <nav aria-label={x('title')} className="flex w-[184px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--dialog-side)] px-2.5 pb-4 pt-[18px]">
          <h2 className="shrink-0 px-2.5 text-[17px] font-semibold leading-[22px] tracking-[-0.015em] text-[var(--text)]">{x('title')}</h2>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
            {DEST_GROUPS.map((group) => (
              <div key={group.key ?? 'rest'}>
                {group.key
                  ? <div className="px-2.5 pb-1.5 pt-4 text-[11px] font-semibold leading-[14px] text-[var(--text-faint)]">{x(`group.${group.key}`)}</div>
                  : <div aria-hidden className="mx-2.5 mb-1.5 mt-2.5 h-px bg-[var(--border)]" />}
                <div className="flex flex-col gap-px">
                  {group.ids.map((id) => {
                    const on = dest === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={on}
                        title={tApp(`plugin.cut.exportCenter.destDesc.${id}`)}
                        onClick={() => { if (!on) { patch('dest', id); setResult(null); } }}
                        className={`flex h-[30px] min-w-0 shrink-0 items-center gap-[9px] rounded-[7px] px-2.5 text-left text-[13px] text-[var(--text)] transition-colors ${
                          on ? 'bg-[var(--bg-pressed)]' : 'hover:bg-[var(--bg-hover)]'
                        }`}
                      >
                        <span className="shrink-0 text-[var(--accent)]">{DEST_ICON[id]}</span>
                        <span className="min-w-0 flex-1 truncate">{x(`dest.${id}`)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <p className="shrink-0 px-2.5 pt-3 text-[11.5px] leading-[15px] text-[var(--text-faint)]">{x('engineDesktop')}</p>
        </nav>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1">
            {/* middle: what comes out — the picture as it will look, or the files, or what to pick — the range and the
                strip under it */}
            <section aria-label={x('stagePreview')} className="flex min-w-0 flex-1 flex-col bg-[var(--stage-bg)] px-6 pb-5 pt-4">
              <div className="flex h-7 shrink-0 items-center gap-2.5">
                {timelinePicker}
                {rangeRefused}
                {previewRequest ? <button type="button" aria-pressed={previewActive}
                  className="shrink-0 rounded-md px-2 py-1 text-[12px] text-[var(--text)] hover:bg-[var(--bg-hover)]"
                  onClick={() => playSelection(previewActive ? null : previewRequest)}>
                  {x(previewActive ? 'stopSelectionPreview' : 'playSelectionPreview')}
                </button> : null}
                <span className="ml-auto min-w-0 truncate text-[11.5px] tabular-nums text-[var(--text-faint)]">{stageInfo}</span>
              </div>
              {stageOwn ? <div className="flex min-h-0 min-w-0 flex-1 flex-col pt-4">{stageBody}</div> : (
                <StageColumn
                  ratio={stagePicture ? stagePicture.w / Math.max(1, stagePicture.h) : undefined}
                  still={stagePicture ? (size) => previewActive && previewRequest
                    ? <ExportSelectionPreview key={previewRequest} projectId={props.projectId} request={previewRequest} size={size} />
                    : <StageStill box={stagePicture!} size={size} src={picture.src ?? openingStill} retry={picture.retry} label={x('stagePreview')} /> : undefined}
                  body={stageBody}
                  grow={stageGrow}
                  below={below}
                />
              )}
            </section>

            {/* right: the kind's settings */}
            <aside aria-label={x(`dest.${dest}`)} className="flex w-[316px] shrink-0 flex-col border-l border-[var(--border)] bg-[var(--dialog-main)]"
              style={{ ['--label-w' as string]: `${labelW}px` }}>
              <header className={`relative z-[1] flex shrink-0 items-start gap-3 pb-1.5 pl-5 pr-3.5 pt-[18px] transition-shadow ${scrolled ? 'shadow-[0_0.5px_0_var(--border)]' : ''}`}>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-[17px] font-semibold leading-[22px] tracking-[-0.015em] text-[var(--text)]">{x(`dest.${dest}`)}</h3>
                  <p className="mt-[3px] truncate text-[11.5px] leading-[15px] text-[var(--text-faint)]" title={caption}>{caption}</p>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  disabled={Boolean(working)}
                  aria-label={t('plugin.cut.exportDialog.close')}
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:opacity-40"
                >
                  <X size={15} strokeWidth={1.8} />
                </button>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-3" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 0)}>
                {sections}
                {footnote ? <p className="border-t border-[var(--border)] py-3.5 text-[11.5px] leading-[1.5] text-[var(--text-faint)]">{footnote}</p> : null}
                {/* the rest, closed until opened (kept as it was left), what it holds said beside it */}
                {advanced.length ? (
                  <section ref={advancedRef} data-export-advanced="">
                    <button
                      type="button"
                      aria-expanded={s.advanced}
                      onClick={() => {
                        const opening = !s.advanced;
                        patch('advanced', opening);
                        if (opening) requestAnimationFrame(() => advancedRef.current?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' }));
                      }}
                      className="group flex h-[42px] w-full items-center gap-1.5 border-t border-[var(--border)] text-left"
                    >
                      <ChevronRight size={12} strokeWidth={2.2} aria-hidden className={`shrink-0 text-[var(--text-muted)] transition-transform duration-200 motion-reduce:transition-none ${s.advanced ? 'rotate-90' : ''}`} />
                      <span className="shrink-0 text-[13px] font-semibold text-[var(--text)]">{x('advanced')}</span>
                      {!s.advanced && summary.length ? (
                        <span className="ml-auto min-w-0 truncate pl-3 text-[12px] tabular-nums text-[var(--text-faint)]">{summary.join(' · ')}</span>
                      ) : null}
                    </button>
                    {s.advanced ? (
                      <div className="flex flex-col gap-2.5 pb-3 pt-1" style={{ animation: 'openfilm-rise 0.24s cubic-bezier(0.2, 0.8, 0.2, 1) both' }}>{advanced}</div>
                    ) : null}
                  </section>
                ) : null}
              </div>
            </aside>
          </div>

          {/* bottom: where it goes (a click picks another folder), what it is called, what comes out, and the button */}
          <footer className="flex h-[60px] shrink-0 items-center gap-3 border-t border-[var(--border)] bg-[var(--dialog-main)] px-5">
            {toDrafts ? (
              <span className="flex h-[26px] min-w-0 items-center gap-1.5 rounded-[7px] bg-[var(--bg-field)] px-2.5 text-[13px] text-[var(--text-muted)]">
                <Clapperboard size={14} className="shrink-0 text-[var(--accent)]" />
                <span className="truncate">{tApp('plugin.cut.exportCenter.nleDraftTitle')}</span>
              </span>
            ) : folderDraft != null ? (
              <input
                autoFocus
                value={folderDraft}
                spellCheck={false}
                aria-label={x('saveTo')}
                onChange={(e) => setFolderDraft(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                onBlur={commitFolder}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); commitFolder(); }
                  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFolderDraft(null); }
                }}
                className={`h-7 min-w-0 flex-1 rounded-[7px] px-2.5 font-mono text-[12.5px] text-[var(--text)] ${FIELD_LOOK}`}
              />
            ) : (
              <button
                type="button"
                onClick={() => void changeFolder()}
                disabled={picking}
                title={folder}
                aria-label={`${x('saveTo')}: ${folder || folderLabel}. ${x('change')}`}
                className="flex h-[26px] w-[158px] min-w-0 shrink items-center gap-1.5 rounded-[7px] bg-[var(--bg-field)] pl-2 pr-1.5 text-left text-[13px] text-[var(--text)] shadow-[0_0_0_0.5px_rgba(0,0,0,0.1),0_1px_1.5px_rgba(0,0,0,0.06)] outline-none transition-colors hover:bg-[var(--bg-pressed)] focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--accent)_45%,transparent)] disabled:opacity-60 dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.09),0_0_0_0.5px_rgba(0,0,0,0.5),0_1px_1.5px_rgba(0,0,0,0.3)]"
              >
                {picking ? <Loader2 size={14} className="shrink-0 animate-spin text-[var(--text-muted)]" /> : <FolderOpen size={14} className="shrink-0 text-[var(--accent)]" />}
                {/* the folder's own name stays whole as long as it can; what holds it gives way first */}
                <span className="flex min-w-0 flex-1 items-center overflow-hidden">
                  {folderIn && <span className="min-w-[1.5em] shrink truncate text-[var(--text-muted)]">{folderIn}</span>}
                  {folderIn && <span aria-hidden className="shrink-0 px-1 text-[var(--text-faint)]">›</span>}
                  <span className="max-w-full shrink-0 truncate">{folderOwn}</span>
                </span>
                <ChevronsUpDown size={12} aria-hidden className="shrink-0 text-[var(--text-faint)]" />
              </button>
            )}
            {/* A draft is named by its app. */}
            {!toDrafts && dest !== 'media' && folderDraft == null && (
              <label className={`flex h-7 w-[196px] min-w-[120px] shrink cursor-text items-center gap-0.5 rounded-[7px] px-2.5 text-[13px] ${FIELD_LOOK}`}>
                <input
                  value={exportName ?? defaultName}
                  spellCheck={false}
                  placeholder={defaultName}
                  aria-label={x('fileName')}
                  title={x('fileName')}
                  onChange={(e) => setExportName(e.target.value)}
                  onFocus={(e) => e.currentTarget.select()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing && !disabled) { e.preventDefault(); void queue(requests); }
                  }}
                  className="h-full min-w-0 flex-1 bg-transparent text-[var(--text)] outline-none placeholder:text-[var(--text-faint)]"
                />
                {ext ? <span aria-hidden className="shrink-0 text-[var(--text-faint)]">{ext}</span> : null}
              </label>
            )}
            <div className="min-w-0 flex-1" />
            <div className="min-w-0 max-w-[380px] text-right">
              {result ? (
                <span className={`flex items-center justify-end gap-1.5 text-[12.5px] leading-[1.35] ${result.ok ? 'text-[var(--ok)]' : 'text-[var(--text)]'}`}>
                  {result.ok ? null : <AlertTriangle size={15} className="shrink-0 text-[var(--warn)]" />}
                  <span className="min-w-0 whitespace-pre-line">{result.text}</span>
                </span>
              ) : emptyReason ? (
                <span data-export-reason="" className="block text-[12px] leading-[1.4] text-[var(--text-faint)]">{emptyReason}</span>
              ) : missingReason ? (
                <span className="flex items-center justify-end gap-1.5 text-[12px] leading-[1.4] text-[var(--text-muted)]">
                  <AlertTriangle size={14} className="shrink-0 text-[var(--warn)]" />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{missingReason}</span>
                </span>
              ) : (
                <>
                  {estimatesShownTimeline && sizeCap ? <span className="block text-[13px] font-semibold leading-4 tabular-nums text-[var(--text)]">{sizeCap}</span>
                    : estimatesShownTimeline && estText ? <span className="block text-[13px] font-semibold leading-4 tabular-nums text-[var(--text)]">{`${x('approx')} ${estText}`}</span> : null}
                  {missingFonts.length > 0 ? <span data-export-font-warning="" className="block text-[12px] leading-[15px] text-[var(--warn)]">
                    {x('missingFontFiles').replace('{fonts}', missingFonts.join(', '))}
                  </span> : null}
                  {previous ? <span className="block text-[11.5px] leading-[15px] tabular-nums text-[var(--text-muted)]" data-export-previous="">
                    {x('previousDelivery').replace('{bytes}', previous.bytes).replace('{time}', previous.time)}
                  </span> : null}
                  {estimatesShownTimeline && !rangeInvalid && disk?.folder === folder && sizeEstimate.high > 0 && (disk.lowAPFS || sizeEstimate.high > disk.freeBytes) ? (
                    <span data-export-space-warning="" className="block text-[12px] leading-[15px] text-[var(--warn)]">
                      {x(disk.lowAPFS ? 'destinationAlmostFull' : 'destinationSpace').replace('{free}', formatBytes(disk.freeBytes))}
                    </span>
                  ) : null}
                  {/* pictures are counted, not timed; a project is not a length of film: its size only */}
                  {dest === 'images' ? (
                    <span className="block text-[11.5px] leading-[15px] tabular-nums text-[var(--text-faint)]">{momentsSummary(s.images.as, moments.length, t)}</span>
                  ) : dest !== 'project' && dest !== 'media' ? (
                    <span className="block text-[11.5px] leading-[15px] tabular-nums text-[var(--text-faint)]">
                      {(estimatesShownTimeline ? x('summary').replace('{dur}', formatFilmTime(outMs)) : t('plugin.cut.exportTray.files')).replace('{n}', String(fileCount))}
                    </span>
                  ) : null}
                </>
              )}
            </div>
            <span aria-hidden className="h-[22px] w-px shrink-0 bg-[var(--border)]" />
            {communityFilm && !props.focusClipId && dest !== 'media' ? (
              <button type="button" disabled={Boolean(working)} onClick={() => { onClose(); shareFilm(props.projectId); }}
                className="flex h-[30px] shrink-0 items-center rounded-full bg-[var(--bg-field)] px-4 text-[13px] font-medium text-[var(--text)] shadow-[0_0_0_0.5px_rgba(0,0,0,0.08)] transition-colors hover:bg-[var(--bg-pressed)] disabled:opacity-40 dark:shadow-[inset_0_0.5px_0_rgba(255,255,255,0.1),0_0_0_0.5px_rgba(0,0,0,0.45)]">
                {t('assetDrawer.shareFilm')}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void queue(requests)}
              disabled={disabled}
              className="flex h-[30px] min-w-[72px] shrink-0 items-center justify-center gap-2 rounded-full bg-[var(--primary)] px-4 text-[13px] font-semibold text-[var(--on-primary)] shadow-[0_1px_2px_rgba(0,0,0,0.2)] transition-colors hover:bg-[var(--primary-hover)] disabled:cursor-not-allowed disabled:opacity-35 disabled:shadow-none"
            >
              {working ? <Loader2 size={14} className="animate-spin" /> : null}
              {primaryLabel}
            </button>
          </footer>
        </div>
      </div>
      {peeked && props.covers ? (() => {
        const on = coversTicked.includes(peeked.folder);
        const projectId = props.covers.projectId;
        return (
          <CoverLarge key={peeked.folder} stage={peeked.stage} onClose={() => setCoverPeek(null)}
            draw={() => coversApi.still(projectId, peeked.folder).then((r) => r.url)}
            said={`${stageRatioName(peeked.stage)} · ${peeked.stage.w} × ${peeked.stage.h}${peeked.folder === props.covers.main ? ` · ${t('plugin.cut.covers.mainBadge')}` : ''}`}
            footer={(
              <button type="button" role="checkbox" aria-checked={on} onClick={() => tickCover(peeked.folder, !on)} data-export-cover-save=""
                className={`flex h-8 items-center gap-2 rounded-full pl-2.5 pr-3.5 text-[12.5px] font-medium transition-colors ${on ? 'bg-white text-black hover:bg-white/90' : 'bg-white/10 text-white hover:bg-white/20'}`}>
                <span aria-hidden className={`flex h-4 w-4 items-center justify-center rounded-full ${on ? 'bg-[var(--accent)] text-white' : 'shadow-[inset_0_0_0_1.5px_rgba(255,255,255,0.6)]'}`}>
                  {on ? <Check size={10} strokeWidth={3.5} /> : null}
                </span>
                {t('plugin.cut.covers.exportSave')}
              </button>
            )} />
        );
      })() : null}
    </div>,
    document.body,
  );
}

/* ── small parts, one kit for every kind: an inspector's sections of label + control rows (a few choices a segmented
      control, on/off a switch, a longer list a popup), quiet fills, one accent for what is chosen ───────────────── */

/** The stage's picture and the strip's frames, in pixels wide. */
/** What a file of each codec ends in (exports.mjs CODEC_EXT). */
const CODEC_EXT: Record<ExportVideoCodec, string> = { h264: '.mp4', hevc: '.mp4', vp9: '.webm', prores422hq: '.mov', prores4444: '.mov', hevc_alpha: '.mov', png: '.zip' };

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** What the picked moments come out as: one picture, pictures in a zip, or pages. */
function momentsSummary(output: ImageOutput, n: number, t: (k: string) => string): string {
  if (output === 'pdf' || output === 'pptx') return `${output.toUpperCase()} · ${t(n === 1 ? 'plugin.cut.exportCenter.summarySlide' : 'plugin.cut.exportCenter.summarySlides').replace('{n}', String(n))}`;
  return t(output === 'zip' ? 'plugin.cut.exportCenter.summaryImagesZip' : n === 1 ? 'plugin.cut.exportCenter.summaryImage' : 'plugin.cut.exportCenter.summaryImages').replace('{n}', String(n));
}

/** The person's own folders, right in their home folder, as each language names them. */
const HOME_FOLDERS: Record<string, string> = { desktop: 'Desktop', downloads: 'Downloads', movies: 'Movies', videos: 'Videos', documents: 'Documents', pictures: 'Pictures' };

/**
 * A place in a word or two: the Desktop (or Downloads, Movies…) in the home folder by its name in this language, alone;
 * any other folder with what holds it ("日出 › 导出"). The whole path is the button's tooltip.
 */
function placeNames(path: string, t: (k: string) => string): [string, string] {
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
  const own = parts.length >= 3 && /^(users|home)$/i.test(parts[parts.length - 3]!) ? HOME_FOLDERS[parts[parts.length - 1]!.toLowerCase()] : undefined;
  if (own) return ['', t(`plugin.cut.exportCenter.folder${own}`)];
  return [parts.length > 1 ? parts[parts.length - 2]! : '', parts[parts.length - 1] || path];
}

/** A field's look: a well a little darker than the window, a hairline round it, the accent's ring when typed in. */
const FIELD_LOOK = 'bg-[var(--bg-field)] shadow-[inset_0_0_0_0.5px_var(--border)] outline-none transition-shadow focus-within:shadow-[inset_0_0_0_0.5px_var(--accent),0_0_0_3px_color-mix(in_srgb,var(--accent)_32%,transparent)] focus:shadow-[inset_0_0_0_0.5px_var(--accent),0_0_0_3px_color-mix(in_srgb,var(--accent)_32%,transparent)] dark:bg-[rgba(0,0,0,0.22)] dark:shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.15),inset_0_1px_1.5px_rgba(0,0,0,0.25)]';

/** A small round button with a mark, said by its label. */
function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}
      className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text)] disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent">
      {children}
    </button>
  );
}

/**
 * A moment of the film as plain text ("0:04.8") that is typed over in place: seconds, a clock or a timecode
 * (lib/export-range parseExportTime), kept on Return or when left, put back on Escape or when it reads as no time.
 */
function TimeField({ ms, fps, label, onCommit }: { ms: number; fps: number; label: string; onCommit: (ms: number) => void }) {
  const [text, setText] = React.useState<string | null>(null);
  const keep = (el: HTMLInputElement) => {
    if (text == null) return;
    const at = parseExportTime(text, fps);
    setText(null);
    if (at != null) onCommit(at);
    el.blur();
  };
  return (
    <input
      value={text ?? formatFilmTime(ms)}
      aria-label={`${label}: ${formatTimecode(ms, { fps })}`}
      title={formatTimecode(ms, { fps })}
      spellCheck={false}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={(e) => keep(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); keep(e.currentTarget); }
        if (e.key === 'Escape') { e.preventDefault(); setText(null); e.currentTarget.blur(); }
      }}
      className="h-[24px] min-w-[3.5ch] rounded-[6px] bg-transparent px-1.5 text-center text-[13px] tabular-nums text-[var(--text)] outline-none transition-colors [field-sizing:content] hover:bg-[var(--bg-field)] focus:bg-[var(--bg-field)] focus:shadow-[inset_0_0_0_0.5px_var(--accent),0_0_0_3px_color-mix(in_srgb,var(--accent)_32%,transparent)]"
    />
  );
}

/** One of the inspector's sections: a small heading (and what it can open beside it), its rows; hairlines between. */
function Section({ title, action, children }: { title?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 border-t border-[var(--border)] py-4 first:border-t-0 first:pt-2.5">
      {title || action ? (
        <div className="flex min-h-4 items-center gap-2">
          <h4 className="min-w-0 flex-1 text-[12px] font-semibold leading-4 text-[var(--text-muted)]">{title}</h4>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** Stack the label above controls that need the full panel width for translated options. */
function Field({ label, note, children, stacked }: { label: React.ReactNode; note?: React.ReactNode; children: React.ReactNode; stacked?: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <div className={stacked ? 'flex flex-col gap-1.5' : 'grid min-h-[26px] grid-cols-[var(--label-w)_minmax(0,1fr)] items-center gap-x-3'}>
        <span className="text-[13px] leading-[1.25] text-[var(--text-muted)]">{label}</span>
        <div className="flex min-w-0 items-center gap-2">{children}</div>
      </div>
      {note ? <div className={`text-[11.5px] leading-[1.45] text-[var(--text-faint)] ${stacked ? '' : 'pl-[calc(var(--label-w)+12px)]'}`}>{note}</div> : null}
    </div>
  );
}

/** On or off: what it is, the switch at the end of its line. `locked`: always on (a part always taken). */
function Toggle({ label, badge, note, checked, onChange, disabled, locked }: {
  label: string; badge?: React.ReactNode; note?: React.ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; locked?: boolean;
}) {
  return (
    <div className={`flex flex-col gap-0.5 ${disabled ? 'opacity-60' : ''}`}>
      <div className="flex min-h-[26px] items-center gap-3">
        <span className="flex min-w-0 flex-1 items-baseline gap-2 text-[13px] text-[var(--text)]">
          <span className="min-w-0 truncate">{label}</span>
          {badge}
        </span>
        <Switch checked={checked} onChange={onChange} label={label} disabled={disabled} locked={locked} />
      </div>
      {note ? <div className="pr-12 text-[11.5px] leading-[1.45] text-[var(--text-faint)]">{note}</div> : null}
    </div>
  );
}

/** A longer list: a popup the width of its column, the choice (and `detail`, what it makes) on its face. */
function Popup({ label, value, choices, groups, onPick, detail }: {
  label: string;
  value: string;
  choices?: MenuChoice[];
  groups?: MenuGroup[];
  onPick: (value: string) => void;
  detail?: string;
}) {
  return <MenuSelect size="field" menuWidth="content" label={label} value={value} detail={detail} groups={groups ?? [{ choices: choices ?? [] }]} onPick={onPick} />;
}

/**
 * A frame rate, from an editor's list: the film's own (or its footage's) is in it whatever it is, said beside its
 * number ("30 fps · project").
 */
function FpsPopup({ label, value, rates, own, onPick }: {
  label: string;
  value: number;
  rates: readonly number[];
  own: { fps: number; note: string } | null;
  onPick: (fps: number) => void;
}) {
  const all = [...new Set([...rates, ...(own ? [own.fps] : [])])].sort((a, b) => a - b);
  const name = (f: number) => `${f} fps${own && f === own.fps ? ` · ${own.note}` : ''}`;
  return <Popup label={label} value={String(value)} choices={all.map((f) => ({ value: String(f), label: name(f) }))} onPick={(v) => onPick(Number(v))} />;
}

/** On or off. `locked`: always on (a part always taken), shown on in full, not to be switched. */
function Switch({ checked, onChange, label, disabled, locked }: {
  checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; locked?: boolean;
}) {
  const on = checked || Boolean(locked);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      aria-readonly={locked || undefined}
      title={label}
      disabled={disabled}
      onClick={() => { if (!locked) onChange(!checked); }}
      className={`relative h-5 w-[34px] shrink-0 rounded-full transition-colors duration-200 motion-reduce:transition-none disabled:cursor-not-allowed ${on ? 'bg-[var(--switch-on)]' : 'bg-[var(--bg-pressed)]'} ${locked ? 'cursor-default opacity-70' : ''}`}
    >
      <span className={`absolute top-[2px] h-4 w-4 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.25)] transition-[left] duration-200 ease-out motion-reduce:transition-none ${on ? 'left-4' : 'left-[2px]'}`} />
    </button>
  );
}

/** A bitrate in Mb/s, as the dialog says it. @param bits a second */
const formatMbps = (bits: number) => `${Number((bits / 1e6).toFixed(bits < 1e8 ? 1 : 0))} Mb/s`;

/** A target's number and its unit: what is typed is kept while it is no number yet, and the last number stands. */
function TargetInput({ value, unit, label, onChange }: { value: number; unit: string; label: string; onChange: (n: number) => void }) {
  const [draft, setDraft] = React.useState(String(value));
  const n = Number(draft.trim());
  const valid = draft.trim() !== '' && Number.isFinite(n) && n > 0;
  return (
    <label className={`flex h-7 w-full items-center gap-1.5 rounded-[7px] bg-[var(--bg-field)] px-2.5 text-[13px] transition-shadow focus-within:ring-2 ${
      valid ? 'focus-within:ring-[color-mix(in_srgb,var(--accent)_45%,transparent)]' : 'ring-1 ring-[var(--warn)]'
    }`}>
      <input
        value={draft}
        inputMode="decimal"
        spellCheck={false}
        aria-label={`${label} (${unit})`}
        onChange={(e) => {
          setDraft(e.target.value);
          const next = Number(e.target.value.trim());
          if (e.target.value.trim() !== '' && Number.isFinite(next) && next > 0) onChange(next);
        }}
        onBlur={() => { if (!valid) setDraft(String(value)); }}
        className="min-w-0 flex-1 bg-transparent tabular-nums text-[var(--text)] outline-none"
      />
      <span className="shrink-0 text-[12px] text-[var(--text-muted)]">{unit}</span>
    </label>
  );
}

/**
 * A small glyph: the frame's shape drawn as an outline, all of one weight (about the same area whatever the shape, no
 * side past 21 by 18), in the accent when it is the one picked. It sits in a box of that size, so the names under the
 * tiles line up whatever the shapes above them.
 */
function AspectGlyph({ frame, stage, on = false, scale = 1 }: { frame: FilmFrameId; stage: { w: number; h: number }; on?: boolean; scale?: number }) {
  const r = Math.max(0.05, filmFrameRatio(frame, stage));
  let w = 15 * Math.sqrt(r);
  let h = 15 / Math.sqrt(r);
  const k = Math.min(1, 21 / w, 18 / h);
  w = Math.max(5, w * k) * scale;
  h = Math.max(5, h * k) * scale;
  return (
    <span aria-hidden className="flex shrink-0 items-center justify-center" style={{ width: 21 * scale, height: 18 * scale }}>
      <span className={`block rounded-[2.5px] border-[1.5px] ${on ? 'border-[var(--accent)]' : 'border-current'}`} style={{ width: w, height: h }} />
    </span>
  );
}

/**
 * The frame a delivery is cut to: the film's own shape and three common ones as tiles, the rest (and a ratio typed)
 * under "More". The 4th is 3:4 in Chinese (Xiaohongshu's) and 4:5 elsewhere (Instagram's).
 */
function FrameTiles({ value, current, stage, language, video, onChange, t }: {
  value: FrameChoice;
  current: FilmFrameId;
  stage: { w: number; h: number };
  language: string;
  video: boolean;
  onChange: (f: FrameChoice) => void;
  t: (k: string) => string;
}) {
  const [open, setOpen] = React.useState(false);
  const resolved = value === 'current' ? current : value;
  const sameShape = (f: FilmFrameId) => sameFrame(stage, f);
  const common: FilmFrameId[] = ['16:9', '9:16', language === 'zh-CN' ? '3:4' : '4:5', '1:1'];
  const tiles: FilmFrameId[] = (['native', ...common.filter((f) => !sameShape(f))] as FilmFrameId[]).slice(0, 4);
  const phone = video && resolved === PHONE_FRAME;
  const lit = tiles.includes(resolved) ? resolved : !phone && sameShape(resolved) ? 'native' : null;
  const name = (f: FilmFrameId) => (f === 'native' ? stageRatioName(stage) : f);
  const options = FILM_FRAME_IDS.flatMap<FilmFrameId>(f => video && f === '9:16' ? [f, PHONE_FRAME] : [f]);
  if (!options.includes(resolved)) options.push(resolved);
  const pick = (f: FilmFrameId) => {
    setOpen(false);
    // Picking the phone again restores Fit even if the last export was cropped.
    if (video && f === PHONE_FRAME) onChange(f);
    else if (f !== resolved) onChange(f === current ? 'current' : f);
  };
  const tile = (on: boolean) => `flex h-[46px] w-full min-w-0 flex-col items-center justify-center gap-[5px] rounded-[8px] text-[11px] leading-3 tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--accent)_45%,transparent)] ${
    on ? 'bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--text)] shadow-[inset_0_0_0_1px_var(--accent)]'
      : 'bg-[var(--bg-field)] text-[var(--text-muted)] shadow-[inset_0_0_0_0.5px_var(--border)] hover:bg-[var(--bg-pressed)] hover:text-[var(--text)] dark:bg-[rgba(255,255,255,0.07)] dark:shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.07)] dark:hover:bg-[rgba(255,255,255,0.11)]'
  }`;
  return (
    <div role="group" aria-label={t('plugin.cut.exportCenter.frame')} className="grid min-w-0 flex-1 grid-cols-5 gap-[5px]">
      {tiles.map((f) => (
        <button key={f} type="button" aria-pressed={lit === f} title={f === 'native' ? `${t('plugin.cut.exportCenter.frameNative')} · ${name(f)}` : f}
          onClick={() => pick(f)} className={tile(lit === f)}>
          <AspectGlyph frame={f} stage={stage} on={lit === f} />
          <span className="max-w-full truncate px-0.5">{name(f)}</span>
        </button>
      ))}
      <Popover open={open} onOpenChange={setOpen} placement="auto" align="end" clampToViewport block trigger={(
        <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-pressed={lit === null}
          aria-label={phone ? `${t('plugin.cut.viewer.ratioPhone')} · ${PHONE_FRAME}` : undefined}
          title={t('plugin.cut.exportCenter.frameMore')} className={tile(lit === null)}>
          {lit === null ? <AspectGlyph frame={resolved} stage={stage} on /> : <MoreHorizontal size={18} strokeWidth={1.6} aria-hidden className="h-[18px]" />}
          <span className="max-w-full truncate px-0.5">{phone ? `${(5.8).toLocaleString(language)}″` : lit === null ? name(resolved) : t('plugin.cut.exportCenter.frameMore')}</span>
        </button>
      )}>
        <div role="listbox" aria-label={t('plugin.cut.exportCenter.frame')} className="of-menu max-h-[min(440px,var(--popover-max-h))] overflow-y-auto" style={{ minWidth: 220 }}>
          {options.map((f) => (
            <button key={f} type="button" role="option" aria-selected={f === resolved} onClick={() => pick(f)} className="of-menu-item">
              <span className="of-menu-icon"><AspectGlyph frame={f} stage={stage} scale={0.76} /></span>
              <span className="min-w-0 flex-1 truncate">{f === 'native' ? `${t('plugin.cut.exportCenter.frameNative')} · ${name(f)}`
                : video && f === PHONE_FRAME ? `${t('plugin.cut.viewer.ratioPhone')} · ${f}` : f}</span>
              {f === resolved ? <Check aria-hidden /> : null}
            </button>
          ))}
          <div aria-hidden className="of-menu-sep" />
          <CustomFrame value={resolved} onPick={pick} />
        </div>
      </Popover>
    </div>
  );
}

/** One of a few, each with a line on what it does: a list of radio rows (the media an editing project takes). */
function Choices<V extends string>({ value, options, onChange, label }: {
  value: V;
  options: readonly { value: V; label: string; sub?: string }[];
  onChange: (v: V) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="-mx-2 flex flex-col gap-0.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" aria-pressed={on} aria-label={o.label} onClick={() => { if (!on) onChange(o.value); }}
            className="flex w-full items-start gap-2.5 rounded-[8px] px-2 py-2 text-left outline-none transition-colors hover:bg-[var(--bg-hover)] focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--accent)_45%,transparent)]">
            <span aria-hidden className={`mt-[2px] flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full ${on ? 'bg-[var(--accent)]' : 'border border-[var(--text-faint)]'}`}>
              {on ? <span className="h-[5px] w-[5px] rounded-full bg-white" /> : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] text-[var(--text)]">{o.label}</span>
              {o.sub ? <span className="mt-0.5 block text-[11.5px] leading-[1.45] text-[var(--text-faint)]">{o.sub}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** Which timelines go out: a button saying which, a list of them to tick under it. */
function TimelinesButton({ label, text, children }: { label: string; text: string; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen} placement="bottom" align="start" clampToViewport trigger={(
      <button type="button" aria-label={`${label}: ${text}`} aria-haspopup="dialog" aria-expanded={open}
        className="flex h-7 max-w-[260px] items-center gap-1.5 rounded-[7px] bg-[var(--bg-field)] pl-2.5 pr-1.5 text-[13px] text-[var(--text)] transition-colors hover:bg-[var(--bg-pressed)]">
        <Clapperboard size={13} aria-hidden className="shrink-0 text-[var(--text-muted)]" />
        <span className="min-w-0 truncate">{text}</span>
        <ChevronsUpDown size={12} aria-hidden className="shrink-0 text-[var(--text-faint)]" />
      </button>
    )}>
      <div className="of-menu flex max-h-[min(420px,var(--popover-max-h,420px))] w-[280px] flex-col">{children}</div>
    </Popover>
  );
}

/** What comes out, as files: each one's name and what it is. */
function FilesOut({ title, files }: { title: string; files: readonly { key: string; icon: React.ReactNode; name: string; meta: string }[] }) {
  return (
    <div className="flex justify-center">
      <div className="w-full max-w-[460px]">
        <h4 className="mb-2 px-1 text-[12px] font-semibold text-[var(--text-muted)]">{title}</h4>
        <ul className="overflow-hidden rounded-[10px] bg-[var(--dialog-main)] shadow-[0_1px_2px_rgba(0,0,0,0.1),0_0_0_0.5px_var(--border)]">
          {files.map((f) => (
            <li key={f.key} className="flex h-11 items-center gap-3 border-b border-[var(--border)] px-3.5 last:border-b-0">
              <span className="shrink-0 text-[var(--accent)]">{f.icon}</span>
              <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--text)]">{f.name}</span>
              {f.meta ? <span className="shrink-0 text-[12px] tabular-nums text-[var(--text-faint)]">{f.meta}</span> : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

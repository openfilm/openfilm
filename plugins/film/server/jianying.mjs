// @ts-check
/**
 * The film as a 剪映 (Jianying Pro) or CapCut draft (the same editor, one for China, one for elsewhere, with the same
 * drafts in their own folders): the editor's timeline (nle.mjs planNleTimeline, the same plan the XML is
 * written from) as the draft folder 剪映 lists on its home screen, so the film opens there as a project, ready to keep
 * cutting. exports.mjs makes the media the plan asks for; this file only writes the draft's JSON, so it can be
 * checked on its own.
 *
 * What 剪映 reads (tested with 剪映 11.6 on macOS): a folder in its drafts folder with `draft_info.json` (what Windows
 * calls `draft_content.json`: only the one of this computer is written, see draftFile) and `draft_meta_info.json`,
 * plain JSON. 剪映 saves its own drafts encrypted, but opens a plain one and saves it encrypted from then on. CapCut
 * keeps its drafts plain; a draft says which of the two wrote it.
 *
 * The rules:
 *   · Times are microseconds: a clip's frames on the plan's rate, rounded edge by edge, so two clips back to back
 *     share their cut.
 *   · A picture is fitted whole inside the canvas first (as 剪映 places anything new), then scaled: `scale` is the
 *     plan's Basic Motion over that fit; its place is in half-canvas units, y upward.
 *   · Footage keeps its own sound: the sound clip linked to it in the plan becomes the video clip's level, so nothing
 *     plays twice. Other sounds are audio clips, their fades 剪映's own fades.
 *   · A hidden track's clips come hidden, a muted track's sounds muted, one click from back on.
 *   · A line of words of the library (its text component) is the app's own text on a text track, layered among the
 *     pictures as in the film, typed into there: its look and its motion as draft-texts.mjs reads them, the motion as
 *     keyframes of its place, size, turn and opacity.
 *   · Each visible caption track becomes native subtitles (`flag` 1). The app lists, restyles and edits the
 *     lines of each subtitle task (`config.subtitle_taskinfo`) together. Overlapping lines use separate lanes.
 *   · Each file is in the draft's media library (draft_meta_info.json `draft_materials`, group 0, what the app lists
 *     under its media panel), and each material names its entry there (`local_material_id`): without it the app
 *     lists none of them and finds a video by nothing but its path.
 *   · Several timelines are one draft, as the app keeps its own since it has timelines (剪映 11.9, CapCut 9.9): each
 *     timeline a whole draft_info.json in `Timelines/<its id>/`, listed in `Timelines/project.json` (the first the
 *     main one, its id the draft's, and the draft's own file beside the meta, draftFile, a copy of it) and docked
 *     side by side in `timeline_layout.json`; the media library is the draft's, one entry a file whichever timelines
 *     use it.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { filmSubtitleLanguageOf } from './film-subtitle.mjs';
import { allocateLanes, ownLook } from './nle.mjs';
import { draftCaptionTracks } from './draft-captions.mjs';
import { casedAs, jianyingCaptionStyle, subtitleStyles } from './jianying-captions.mjs';

/**
 * @typedef {import('./nle.mjs').NleTimeline} NleTimeline
 * @typedef {import('./nle.mjs').NleClip} NleClip
 * @typedef {import('./nle.mjs').NleFile} NleFile
 * @typedef {import('./nle.mjs').DraftClipLook} DraftClipLook
 * @typedef {import('./draft-captions.mjs').DraftCue} JianyingCue
 * @typedef {{ track: number, start: number, end: number, visible: boolean, words: string,
 *   look: { css: Record<string, string> }, font?: import('./jianying-captions.mjs').DraftFont,
 *   shadow: ReturnType<typeof import('./jianying-captions.mjs').jianyingShadow>,
 *   place: import('./draft-texts.mjs').TextPlace, keys: import('./draft-texts.mjs').TextKeys[], runs?: readonly JianyingTextRun[] }} JianyingText
 *   A line of words as the editor's text: its film track (layered as the film's pictures are), its frames on the plan's
 *   rate, its words and their look (as a caption's CSS, see jianyingCaptionStyle), its place and keyframes (draft-texts.mjs),
 *   and its characters in a look of their own, each stretch a style of the text for those characters
 * @typedef {{ from: number, to: number, look: { css: Record<string, string> }, font?: import('./jianying-captions.mjs').DraftFont,
 *   shadow: ReturnType<typeof import('./jianying-captions.mjs').jianyingShadow> }} JianyingTextRun
 *   Characters `from` up to `to` of the words (counted as characters) and their look
 */

/** @typedef {'jianying' | 'capcut'} DraftApp */
/** @typedef {{ entries: Record<string, unknown>[], byPath: Map<string, string> }} DraftLibrary the media library of a draft, which its timelines share */

/** An empty media library, for the timelines of one draft. @returns {DraftLibrary} */
export const draftLibrary = () => ({ entries: [], byPath: new Map() });

/** Each app's folder, in Movies on a Mac and in the local app data on Windows. */
const APP_FOLDER = /** @type {Record<DraftApp, string>} */ ({ jianying: 'JianyingPro', capcut: 'CapCut' });

/** The custom folder in Qt's INI: quotes and escapes are storage syntax, not part of the path. @param {string} settings */
function customDraftPath(settings) {
  let section = 'General';
  let raw = '';
  for (const row of settings.split(/\r?\n/)) {
    const line = row.trim();
    const heading = /^\[(.*)\]$/.exec(line);
    if (heading) { section = heading[1]; continue; }
    if (section !== 'General') continue;
    const entry = /^currentCustomDraftPath\s*=\s*(.*)$/.exec(line);
    // QSettings uses the last occurrence when preferences contain duplicate keys.
    if (entry) raw = entry[1];
  }
  const value = raw.startsWith('"') && raw.endsWith('"') ? raw.slice(1, -1) : raw;
  const escapes = /** @type {Record<string, string>} */ ({ '0': '\0', a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' });
  return value.replace(/\\(?:x([0-9a-fA-F]{1,4})|(.))/g,
    (_match, hex, char) => hex ? String.fromCharCode(parseInt(hex, 16)) : escapes[char] ?? char) || null;
}

/** A disconnected folder, or a regular file now at its old path, cannot hold a draft.
 * @param {string} path */
function draftFolderExists(path) {
  try { return statSync(path).isDirectory(); } catch { return false; }
}

/**
 * Where 剪映 or CapCut keeps its drafts: the folder its Settings › Drafts location names (`currentCustomDraftPath` in
 * its `User Data/Config/globalSetting`, the same in both apps), else its default one, when that folder is there; else
 * null. A draft made anywhere else is not on the app's home screen.
 * @param {DraftApp} app
 * @param {{ platform?: NodeJS.Platform, home: string, localAppData?: string, exists?: (path: string) => boolean, read?: (path: string) => string }} where
 */
export function draftsRoot(app, { platform = process.platform, home, localAppData, exists = draftFolderExists, read = (path) => readFileSync(path, 'utf8') }) {
  const base = platform === 'darwin' ? join(home, 'Movies') : platform === 'win32' ? localAppData ?? join(home, 'AppData', 'Local') : null;
  if (!base) return null;
  const user = join(base, APP_FOLDER[app], 'User Data');
  let chosen = null;
  try {
    chosen = customDraftPath(read(join(user, 'Config', 'globalSetting')));
  } catch { /* the app has saved no settings yet */ }
  for (const dir of [chosen, join(user, 'Projects', 'com.lveditor.draft')]) if (dir && exists(dir)) return dir;
  return null;
}

/**
 * The file a draft is in, as 剪映 and CapCut on this computer read and save it: `draft_content.json` on Windows,
 * `draft_info.json` on a Mac. Only that one is written. The app saves its edits over the one it uses and leaves the
 * other as it was exported (剪映 11.9 on macOS never touches a `draft_content.json`; 剪映 12.0 on Windows saves an
 * encrypted `draft_content.json` beside a plain `draft_info.json`), so a copy under the other name stays the draft as
 * exported, and in 剪映 on Windows the draft came back so after a restart: its cutout and its new name gone (2026-12-21).
 * @param {NodeJS.Platform} [platform]
 */
export const draftFile = (platform = process.platform) => platform === 'win32' ? 'draft_content.json' : 'draft_info.json';

/** 剪映 ids: 32 hex digits for materials and clips, an upper-case UUID for the draft. */
const hex = () => randomUUID().replace(/-/g, '');

/** A photo's length in 剪映: three hours, so any clip of it fits. */
const PHOTO_US = 10_800_000_000;

// 剪映 expands this marker against the opened draft's folder. Plain relative paths only work in the media library.
export const JIANYING_DRAFT_PATH = '##_draftpath_placeholder_0E685133-18CE-45ED-8CB8-2904A212EC80_##';

/** The material kinds an empty draft lists (剪映 reads the draft whether or not they are there). */
const MATERIAL_KINDS = [
  'ai_translates', 'audio_balances', 'audio_effects', 'audio_fades', 'audio_track_indexes', 'audios', 'beats', 'canvases',
  'chromas', 'color_curves', 'common_mask', 'digital_humans', 'drafts', 'effects', 'flowers', 'green_screens', 'handwrites', 'hsl', 'images',
  'log_color_wheels', 'loudnesses', 'manual_deformations', 'masks', 'material_animations', 'material_colors',
  'multi_language_refs', 'placeholders', 'plugin_effects', 'primary_color_wheels', 'realtime_denoises', 'shapes',
  'smart_crops', 'smart_relights', 'sound_channel_mappings', 'speeds', 'stickers', 'tail_leaders', 'text_templates', 'texts',
  'time_marks', 'transitions', 'video_effects', 'video_trackings', 'videos', 'vocal_beautifys', 'vocal_separations',
];

/** The app a draft says wrote it: for 剪映 the one tested to open as a plain draft; CapCut's own id for CapCut. */
const PLATFORM = /** @type {Record<DraftApp, object>} */ ({
  jianying: { app_id: 3704, app_source: 'lv', app_version: '5.9.0', os: 'windows' },
  capcut: { app_id: 359289, app_source: 'cc', app_version: '5.9.0', os: 'windows' },
});

/** @typedef {{ opacity: number, maskImage: string, maskComposite: string, simple: boolean }} DraftStyle */

/* The inspector writes a square-cornered, unfeathered rectangle as two intersecting bands with hard stops.
   Keep the parser narrow: another shape, a soft edge, or an additional effect must still render. */
const percent = String.raw`(-?(?:\d+(?:\.\d+)?|\.\d+))%`;
const black = String.raw`(?:#000(?:000)?|black|rgb\(\s*0,\s*0,\s*0\s*\))`;
const transparent = String.raw`(?:transparent|rgba\(\s*0,\s*0,\s*0,\s*0\s*\))`;
const band = (/** @type {string} */ direction) => String.raw`linear-gradient\(\s*${direction}${transparent}\s+${percent}\s*,\s*${black}\s+${percent}\s*,\s*${black}\s+${percent}\s*,\s*${transparent}\s+${percent}\s*\)`;
const rectangle = new RegExp(String.raw`^${band(String.raw`90deg\s*,\s*`)}\s*,\s*${band(String.raw`(?:(?:180deg|to bottom)\s*,\s*)?`)}$`, 'i');
const nativeProperties = new Set(['opacity', 'mask-image', 'mask-composite']);

/**
 * A static look that can be recreated with editable 剪映 controls.
 * @param {string} style @param {DraftStyle | null} css @param {number} rotation @param {boolean} maskFits
 * @returns {DraftClipLook | undefined}
 */
export function jianyingClipLook(style, css, rotation, maskFits) {
  if (!css?.simple || ownLook(style).some(([key]) => !nativeProperties.has(key))) return;
  const { opacity, maskImage, maskComposite } = css;
  if (maskImage === 'none') return { opacity, rotation };
  // A draft mask is relative to the actual picture. CSS masks may be relative to a letterboxed clip box.
  if (!maskFits || rotation !== 0 || !/^intersect(?:,\s*intersect)?$/.test(maskComposite)) return;
  const match = rectangle.exec(maskImage);
  if (!match) return;
  const [x1, x2, x3, x4, y1, y2, y3, y4] = match.slice(1).map((v) => Number(v) / 100);
  if (x1 !== x2 || x3 !== x4 || y1 !== y2 || y3 !== y4 || x1 < 0 || y1 < 0 || x3 > 1 || y3 > 1 || x1 >= x3 || y1 >= y3) return;
  return { opacity, rotation, rectangle: { left: x1, top: y1, right: x3, bottom: y3 } };
}

/** A clip's picture settings, as the controls in the editor read them. */
const clipSettings = (/** @type {number} */ scale, /** @type {number} */ x, /** @type {number} */ y, /** @type {DraftClipLook | undefined} */ look = undefined) => ({
  alpha: look?.opacity ?? 1, flip: { horizontal: false, vertical: false }, rotation: look?.rotation ?? 0, scale: { x: scale, y: scale }, transform: { x, y },
});

/**
 * A language as the app names its subtitles' (`zh-CN`, `en-US`): a region-less code takes its usual region; one the
 * script does not tell (Latin) is English.
 * @param {string | null | undefined} code
 */
function appLanguage(code) {
  const [base, region] = String(code || 'en').split(/[-_]/);
  if (region) return `${base.toLowerCase()}-${/^hant$/i.test(region) ? 'TW' : /^hans$/i.test(region) ? 'CN' : region.toUpperCase()}`;
  const usual = /** @type {Record<string, string>} */ ({ zh: 'CN', ja: 'JP', ko: 'KR', en: 'US', es: 'ES', fr: 'FR', de: 'DE', pt: 'BR', ru: 'RU', th: 'TH', ar: 'SA', hi: 'IN', vi: 'VN', id: 'ID', it: 'IT' });
  const lower = base.toLowerCase();
  return `${lower}-${usual[lower] ?? lower.toUpperCase()}`;
}

/**
 * What the editor writes in a text's material where it has none of these: no box of a set size around the words (they
 * take the room they need), its usual padding, no template. Left out, the editor reads each as 0: a box 0 wide and 0 high.
 */
const PLAIN_TEXT = { fixed_width: -1, fixed_height: -1, inner_padding: -1, sub_template_id: -1 };

const round6 = (/** @type {number} */ n) => { const r = Math.round(n * 1e6) / 1e6; return Object.is(r, -0) ? 0 : r; };

/**
 * The draft: `info` (draft_info.json) and `meta` (draft_meta_info.json), for the folder `folder` in the app's drafts
 * folder `root`. One of several timelines of a draft: `library`, the one they share (the meta of the last made lists
 * every file), and `id`, the timeline's.
 * @param {NleTimeline} timeline
 * @param {{ app?: DraftApp, name: string, folder: string, root: string, cues?: readonly JianyingCue[], language?: string | null,
 *   fonts?: ReadonlyMap<string, import('./jianying-captions.mjs').DraftFont>, now?: number,
 *   texts?: readonly JianyingText[], library?: DraftLibrary, id?: string }} opts
 */
export function jianyingDraft(timeline, opts) {
  const platform = PLATFORM[opts.app ?? 'jianying'];
  const fps = timeline.rate.fps;
  /** frame → microseconds, on the plan's rate */
  const us = (/** @type {number} */ frame) => Math.round((frame * 1e6) / fps);
  // The library and the segment's material must expose all of a linked recording, including subframe handles.
  const mediaUs = (/** @type {NleFile} */ file) => file.sourceDuration ? Math.round(file.sourceDuration * 1e6) : us(file.durationFrames);
  const span = (/** @type {number} */ from, /** @type {number} */ to) => ({ start: us(from), duration: us(to) - us(from) });
  const sourceRange = (/** @type {NleClip} */ clip) => clip.draftSourceRange ?? span(clip.in, clip.out);
  const files = new Map(timeline.files.map((f) => [f.id, f]));
  /** @type {Record<string, any[]>} */
  const materials = Object.fromEntries(MATERIAL_KINDS.map((k) => [k, []]));
  /** @type {Map<string, string>} one material a file, however many clips use it */
  const materialOf = new Map();
  const shared = opts.library ?? draftLibrary();
  /** the media library: one entry a file */
  const library = shared.entries;
  /** a file's entry in the library, by its path */
  const entryOf = shared.byPath;
  /** @param {NleFile} file */
  const draftMediaPath = (file) => {
    if (opts.app === 'capcut' || file.job.kind === 'link') return null;
    const inside = relative(join(opts.folder, 'media'), file.path);
    if (!inside || isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`)) return null;
    return `media/${inside.split(sep).join('/')}`;
  };
  const register = (/** @type {NleFile} */ file, /** @type {'video' | 'photo' | 'music'} */ wanted, /** @type {string} */ name) => {
    const known = entryOf.get(file.path);
    if (known) return known;
    const kind = file.video ? file.video.still ? 'photo' : 'video' : wanted;
    const id = randomUUID().toUpperCase();
    const inside = draftMediaPath(file);
    library.push({
      ai_group_type: '', create_time: -1, duration: kind === 'photo' ? 5_000_000 : mediaUs(file), enter_from: 0,
      extra_info: name, file_Path: inside ? `./${inside}` : file.path, height: file.video?.h ?? 0, id, import_time: -1, import_time_ms: -1, item_source: 1,
      material_color_tag: '', md5: '', metetype: kind, roughcut_time_range: { duration: -1, start: -1 },
      sub_time_range: { duration: -1, start: -1 }, type: 0, width: file.video?.w ?? 0,
    });
    entryOf.set(file.path, id);
    return id;
  };

  const material = (/** @type {NleFile} */ file, /** @type {'video' | 'audio'} */ media) => {
    const key = `${media}:${file.id}`;
    const known = materialOf.get(key);
    if (known) return known;
    const id = hex();
    const name = file.path.split(/[\\/]/).pop() ?? file.name;
    const inside = draftMediaPath(file);
    const path = inside ? `${JIANYING_DRAFT_PATH}/${inside}` : file.path;
    if (media === 'video') {
      const still = Boolean(file.video?.still);
      // A local timeline video uses its library ID when the editor relinks the source.
      // An invented material_id makes 剪映 try to download the offline clip.
      const linkedVideo = opts.app !== 'capcut' && file.job.kind === 'link' && !still;
      materials.videos.push({
        audio_fade: null, category_id: '', category_name: 'local', check_flag: 63487,
        crop: { upper_left_x: 0, upper_left_y: 0, upper_right_x: 1, upper_right_y: 0, lower_left_x: 0, lower_left_y: 1, lower_right_x: 1, lower_right_y: 1 },
        crop_ratio: 'free', crop_scale: 1, duration: still ? PHOTO_US : mediaUs(file),
        height: file.video?.h ?? timeline.height, width: file.video?.w ?? timeline.width,
        id, local_material_id: register(file, still ? 'photo' : 'video', name), material_id: linkedVideo ? '' : id, material_name: name, media_path: '',
        path, type: still ? 'photo' : 'video',
      });
    } else {
      materials.audios.push({
        app_id: 0, category_id: '', category_name: 'local', check_flag: 3, copyright_limit_type: 'none',
        duration: mediaUs(file), effect_id: '', formula_id: '', id, local_material_id: register(file, 'music', name), music_id: id,
        name, path,
        source_platform: 0, type: 'extract_music', wave_points: [],
      });
    }
    materialOf.set(key, id);
    return id;
  };
  const speed = (value = 1) => {
    const id = hex();
    materials.speeds.push({ curve_speed: null, id, mode: 0, speed: value, type: 'speed' });
    return id;
  };

  /** @param {NonNullable<DraftClipLook['rectangle']>} rect */
  const mask = ({ left, top, right, bottom }) => {
    const id = hex();
    const material = {
      id, name: '矩形', type: 'mask', platform: 'all', position_info: '', resource_type: 'rectangle', resource_id: '6791700809454195207',
      config: { aspectRatio: 1, centerX: round6(left + right - 1), centerY: round6(1 - top - bottom),
        width: round6(right - left), height: round6(bottom - top), feather: 0, rotation: 0, roundCorner: 0, invert: false },
    };
    materials.masks.push(material);
    materials.common_mask.push({
      ...material, config: { ...material.config, expansion: 0 },
      category: 'video', category_id: 'jichu', category_name: '基础', is_old_version: false, loader_work_space: '',
      panel: '', source_platform: 0, track_segment: '',
      text_config: { align_type: 15, bold_width: 0, char_spacing: 0, content: '', font_name: '', font_path: '', font_resource_id: '',
        font_size: 15, has_underline: false, italic_degree: 0, line_gap: 0, scale: 1 },
    });
    return id;
  };

  /** @type {Record<string, any>[]} */
  const tracks = [];
  let renderIndex = 0;
  const segment = (/** @type {Record<string, any>} */ fields) => ({
    enable_adjust: true, enable_color_correct_adjust: false, enable_color_curves: true, enable_color_match_adjust: false,
    enable_color_wheels: true, enable_lut: true, enable_smart_color_adjust: false, last_nonzero_volume: 1, reverse: false,
    track_attribute: 0, track_render_index: 0, visible: true, id: hex(), common_keyframes: [], keyframe_refs: [],
    speed: 1, volume: 1, is_tone_modify: false, ...fields,
  });

  /* a sound's level: its own gain (its volume over its time is keyframes of its own, see volumeKeyframes; its fades are native audio_fades) */
  const audioLevel = (/** @type {NleClip} */ c) => c.volumeKeys || c.fadeFrames ? c.gain ?? 1 : c.levels ? Math.max(...c.levels.map((k) => k.value)) : c.gain ?? 1;
  /** A sound's fades use the same native material on a video segment and on an audio segment. */
  const audioFades = (/** @type {NleClip} */ c, /** @type {string[]} */ refs) => {
    let fadeIn = 0, fadeOut = 0;
    if (c.fadeFrames) [fadeIn, fadeOut] = c.fadeFrames;
    else if (c.levels && c.levels.length >= 2 && !c.volumeKeys) {
      const keys = c.levels;
      fadeIn = keys[0].value === 0 ? keys[1].when : 0;
      const last = keys[keys.length - 1];
      fadeOut = last.value === 0 ? last.when - keys[keys.length - 2].when : 0;
    }
    if (fadeIn > 0 || fadeOut > 0) {
      const id = hex();
      materials.audio_fades.push({ id, fade_in_duration: us(fadeIn), fade_out_duration: us(fadeOut), fade_type: 0, type: 'audio_fade' });
      refs.push(id);
    }
  };

  /**
   * When a clip's keyframe falls, as 剪映 reads it: on its file's own clock, from the file's first frame and at the
   * clip's speed (a clip 1 s into its file at 2×: its frame f at 1 s + 2f/fps), not from where the clip starts. Measured
   * in 剪映 11.9.3 (2026-12-04): clips 1 s into their file at 1×, 2× and 0.5× moved by PositionX keyframes, and a sound
   * 1 s into its file faded by KFTypeVolume ones; written from the clip's start, they all fell before it. A still's
   * clock starts with its clip.
   * @param {NleClip} c @param {number} frame from the clip's start, on the plan's rate as its edges are
   * @param {boolean} [still]
   */
  const keyTime = (c, frame, still = false) => {
    const elapsed = us(c.start + frame) - us(c.start);
    if (still) return Math.max(0, Math.min(us(c.end) - us(c.start), elapsed));
    const range = sourceRange(c);
    const offset = Math.round(elapsed * (c.speed ?? 1));
    return range.start + Math.max(0, Math.min(range.duration, offset));
  };

  /**
   * A sound's volume over its time as 剪映's own volume keyframes (KFTypeVolume: linear, 1 its file's level), on its
   * file's clock in microseconds without integer-frame rounding: still there to drag in the editor. None without any.
   */
  const volumeKeyframes = (/** @type {NleClip | undefined} */ c) => {
    if (!c?.volumeKeys?.length) return [];
    const range = sourceRange(c);
    const end = range.start + range.duration;
    /** @type {{ time_offset: number, value: number }[]} */
    const pts = [];
    for (const k of c.volumeKeys) {
      const offset = Math.round(((k.when * 1e6) / fps) * (c.speed ?? 1));
      const time_offset = range.start + Math.max(0, Math.min(range.duration, offset));
      const value = round6(Math.min(10, Math.max(0, k.value)));
      const prev = pts.at(-1);
      if (prev && prev.time_offset === time_offset) {
        if (time_offset < end) prev.value = value;
      } else if (!prev || time_offset > prev.time_offset) {
        pts.push({ time_offset, value });
      }
    }
    return pts.length ? [{
      id: hex(), material_id: '', property_type: 'KFTypeVolume',
      keyframe_list: pts.map(({ time_offset, value }) => ({
        curveType: 'Line', graphID: '', id: hex(), left_control: { x: 0, y: 0 }, right_control: { x: 0, y: 0 },
        time_offset, values: [value],
      })),
    }] : [];
  };

  /**
   * A clip's place, size, turn and opacity over its time as the editor's keyframes (draft-texts.mjs, draft-pictures.mjs):
   * linear, each at `when` its frame from the clip's start (a picture's on its file's clock, keyTime; a line of words,
   * which has no file, from its start).
   * @param {readonly import('./draft-texts.mjs').TextKeys[]} keys @param {(frame: number) => number} when
   */
  const motionKeyframes = (keys, when) => keys.map((k) => ({
    id: hex(), material_id: '', property_type: k.property,
    keyframe_list: k.points.map(([frame, value]) => ({
      curveType: 'Line', graphID: '', id: hex(), left_control: { x: 0, y: 0 }, right_control: { x: 0, y: 0 },
      time_offset: when(frame), values: [value],
    })),
  }));

  /* Only fold sound into a video that contains it on the same source clock. A linked external sound still needs
     its own segment; otherwise it could be dropped or played from the wrong trim after rendering. */
  /** @type {Map<string, NleClip[]>} */
  const pictures = new Map();
  for (const t of timeline.video) for (const c of t.clips) if (c.linkGroup) pictures.set(c.linkGroup, [...(pictures.get(c.linkGroup) ?? []), c]);
  /** @type {Map<string, { clip: NleClip, level: number, kept: number }>} video clip id → original sound */
  const ownSound = new Map();
  const embedded = new Set();
  for (const t of timeline.audio) {
    for (const c of t.clips) {
      if (!c.linkGroup || !files.get(c.fileId)?.audio) continue;
      const soundRange = sourceRange(c);
      const picture = pictures.get(c.linkGroup)?.find((p) => p.fileId === c.fileId && p.start === c.start && p.end === c.end
        && sourceRange(p).start === soundRange.start && sourceRange(p).duration === soundRange.duration
        && Math.abs((p.speed ?? 1) - (c.speed ?? 1)) < 1e-6);
      if (!picture || ownSound.has(picture.id)) continue;
      const kept = audioLevel(c);
      ownSound.set(picture.id, { clip: c, level: t.enabled && c.enabled ? kept : 0, kept });
      embedded.add(c);
    }
  }

  /* pictures and lines of words, layered as in the film: the plan's first track is the bottom one, as 剪映's first
     video track (its main track) is; a film track's words over its pictures */
  /** @type {{ order: number, write: (index: number) => Record<string, any> }[]} */
  // Never make the disabled backups the magnetic main track.
  const layers = timeline.video.map((t, i) => ({ order: t.backup ? -1 : t.sourceTrack ?? timeline.video.length - i, write: (/** @type {number} */ index) => ({
      attribute: 0, flag: 0, id: hex(), is_default_name: false, name: t.name, type: 'video',
      segments: t.clips.map((c) => {
        const file = /** @type {NleFile} */ (files.get(c.fileId));
        const w = file.video?.w ?? timeline.width, h = file.video?.h ?? timeline.height;
        /* 剪映 first fits it whole in the canvas; the plan's scale is of its own pixels, 100 when none */
        const fit = Math.min(timeline.width / w, timeline.height / h);
        // Cropped raster media must land on its original pixel grid; six decimal places can introduce a resize.
        const precision = c.rasterCrop || c.draftLook?.exactPixels ? (/** @type {number} */ n) => n : round6;
        const scale = precision((c.motion ? c.motion.scale / 100 : 1) / fit);
        const x = precision((c.motion?.center.h ?? 0) * 2), y = precision(-(c.motion?.center.v ?? 0) * 2);
        const sound = ownSound.get(c.id);
        const level = sound?.level ?? 0;
        const refs = [speed(c.speed)];
        if (sound) audioFades(sound.clip, refs);
        /* a clip moved as the film moves it: its settings, and keyframes for what changes (draft-pictures.mjs) */
        const moved = c.draftMotion;
        const rectangle = moved?.rectangle ?? c.draftLook?.rectangle;
        if (rectangle) refs.push(mask(rectangle));
        const keys = [...(moved ? motionKeyframes(moved.keys, (frame) => keyTime(c, frame, Boolean(file.video?.still))) : []),
          ...(level > 0 ? volumeKeyframes(sound?.clip) : [])];
        return segment({
          material_id: material(file, 'video'), target_timerange: span(c.start, c.end),
          source_timerange: file.video?.still ? { start: 0, duration: us(c.end) - us(c.start) } : sourceRange(c),
          visible: t.enabled && c.enabled, volume: level, last_nonzero_volume: sound?.kept || 1,
          ...(keys.length ? { common_keyframes: keys } : {}),
          speed: c.speed ?? 1, extra_material_refs: refs, uniform_scale: { on: true, value: 1 },
          clip: moved ? clipSettings(moved.place.scale, moved.place.x, moved.place.y, { opacity: moved.place.alpha, rotation: moved.place.rotation }) : clipSettings(scale, x, y, c.draftLook),
          hdr_settings: { intensity: 1, mode: 1, nits: 1000 }, render_index: index,
        });
      }),
    }) }));

  /* lines of words: the editor's own text, typed into there; a film track's overlapping ones on tracks of their own */
  const texts = opts.texts ?? [];
  for (const order of [...new Set(texts.map((t) => t.track))]) {
    const items = texts.filter((t) => t.track === order).sort((a, b) => a.start - b.start);
    const lanes = allocateLanes(items);
    const count = Math.max(0, ...lanes) + 1;
    for (let lane = 0; lane < count; lane++) {
      const own = items.filter((_, i) => lanes[i] === lane);
      layers.push({ order, write: (index) => ({
        attribute: 0, flag: 0, id: hex(), is_default_name: false, name: `Text ${order + 1}${count > 1 ? ` (${lane + 1})` : ''}`, type: 'text',
        segments: own.map((t) => {
          const id = hex();
          const glyphOf = (/** @type {{ look: { css: Record<string, string> }, font?: import('./jianying-captions.mjs').DraftFont }} */ l) =>
            jianyingCaptionStyle(l.look, timeline, l.font ? new Map([[l.look.css['font-family'], l.font]]) : undefined, undefined, t.words);
          const { glyph, material: style } = glyphOf(t);
          /* the text's styles by ranges of its characters: its own look, and each stretch in a look of its own */
          const length = [...t.words].length;
          /** @type {Record<string, unknown>[]} */
          const styles = [];
          let at = 0;
          for (const r of t.runs ?? []) {
            if (r.from < at || r.to > length || r.to <= r.from) continue;
            if (r.from > at) styles.push({ range: [at, r.from], ...glyph, ...(t.shadow ? { shadows: [t.shadow] } : {}) });
            styles.push({ range: [r.from, r.to], ...glyphOf(r).glyph, ...(r.shadow ? { shadows: [r.shadow] } : {}) });
            at = r.to;
          }
          if (at < length || !styles.length) styles.push({ range: [at, length], ...glyph, ...(t.shadow ? { shadows: [t.shadow] } : {}) });
          materials.texts.push({
            id, type: 'text', typesetting: 0, line_spacing: 0.02, line_feed: 1, line_max_width: 0.82, force_apply_line_max_width: false,
            ...PLAIN_TEXT, global_alpha: 1, ...style, check_flag: style.check_flag | (t.shadow ? 32 : 0),
            content: JSON.stringify({ styles, text: t.words }),
          });
          return segment({
            material_id: id, target_timerange: span(t.start, t.end), source_timerange: null, extra_material_refs: [],
            clip: clipSettings(t.place.scale, t.place.x, t.place.y, { opacity: t.place.alpha, rotation: t.place.rotation }), visible: t.visible,
            uniform_scale: { on: true, value: 1 }, render_index: index,
            common_keyframes: motionKeyframes(t.keys, (frame) => us(t.start + frame) - us(t.start)),
          });
        }),
      }) });
    }
  }
  // Keep each visible VTT track as native subtitles. Unrepresentable CSS
  // can affect the look, never the editability or visibility of the words.
  /** @type {Record<string, unknown>[]} */
  const subtitleTasks = [];
  const groupTime = opts.now ?? Date.now();
  for (const { source, items, lane } of draftCaptionTracks(opts.cues ?? [], timeline)) {
    const language = appLanguage(source?.language || opts.language || filmSubtitleLanguageOf(items.map(({ cue }) => cue.text).join(' ')));
    const task = `${hex().slice(0, 24)}_0_0`;
    const group = `${language}_${groupTime + subtitleTasks.length}`;
    subtitleTasks.push({ id: task, type: 10, language, content: '', remove_invalid_task_id: '', ai_accurate_recognize_enable: false, supplies_commit_id: '', is_local_asr: false });
    const label = source?.label?.trim() || 'Subtitles';
    layers.push({ order: source?.index ?? -1, write: (index) => ({
      attribute: 0, flag: 1, id: hex(), is_default_name: false,
      name: lane ? `${label} (${lane + 1})` : label, type: 'text',
      segments: items.map(({ cue, start: from, end: to, position }) => {
        const id = hex();
        const cased = (/** @type {string} */ words) => casedAs(words, cue.draftLook?.css['text-transform']);
        const said = cased(cue.text.trim());
        /* the lines it has in the film */
        const text = cased(cue.draftLook?.drawn?.lines.join('\n') ?? cue.text.trim());
        const { glyph, material: style, drop } = jianyingCaptionStyle(cue.draftLook, timeline, opts.fonts, text);
        materials.texts.push({
          id, type: 'subtitle', add_type: 1, recognize_task_id: task, recognize_text: said, language, group_id: group,
          words: { start_time: [], end_time: [], text: [] }, current_words: { start_time: [], end_time: [], text: [] },
          subtitle_keywords: { range: [] }, typesetting: 0, line_spacing: 0.02, line_feed: 1,
          line_max_width: 0.82, force_apply_line_max_width: false, ...PLAIN_TEXT, global_alpha: 1, ...style,
          content: JSON.stringify({
            styles: subtitleStyles(cue.draftLook, text, glyph),
            text,
          }),
        });
        return segment({
          material_id: id, target_timerange: span(from, to), source_timerange: null, extra_material_refs: [],
          clip: clipSettings(1, position.x, round6(position.y - drop)), visible: true,
          uniform_scale: { on: true, value: 1 }, render_index: index,
        });
      }),
    }) });
  }
  layers.sort((a, b) => b.order - a.order);
  for (const layer of layers) tracks.push(layer.write(renderIndex++));

  /* sounds: footage's own are already its picture's */
  for (const t of timeline.audio) {
    const clips = t.clips.filter((c) => !embedded.has(c));
    if (!clips.length) continue;
    const index = renderIndex++;
    tracks.push({
      attribute: t.enabled ? 0 : 1, flag: 0, id: hex(), is_default_name: false, name: t.name, type: 'audio',
      segments: clips.map((c) => {
        const file = /** @type {NleFile} */ (files.get(c.fileId));
        const level = audioLevel(c);
        const refs = [speed(c.speed)];
        audioFades(c, refs);
        return segment({
          material_id: material(file, 'audio'), target_timerange: span(c.start, c.end), source_timerange: sourceRange(c),
          speed: c.speed ?? 1,
          volume: c.enabled ? round6(level) : 0, last_nonzero_volume: round6(level) || 1,
          ...(c.enabled && c.volumeKeys?.length ? { common_keyframes: volumeKeyframes(c) } : {}),
          extra_material_refs: refs, clip: null, hdr_settings: null, render_index: index,
        });
      }),
    });
  }

  const duration = us(timeline.durationFrames);
  /* A processed clip can have an untouched original beside its rendered file, ready to replace it in the editor. */
  for (const file of timeline.files) if (file.video || !entryOf.has(file.path)) material(file, file.video ? 'video' : 'audio');
  const draftId = opts.id ?? randomUUID().toUpperCase();
  const now = opts.now ?? Date.now();
  const info = {
    canvas_config: { width: timeline.width, height: timeline.height, ratio: 'original' },
    color_space: 0,
    config: {
      adjust_max_index: 1, attachment_info: [], combination_max_index: 1, export_range: null, extract_audio_last_index: 1,
      lyrics_recognition_id: '', lyrics_sync: true, lyrics_taskinfo: [], maintrack_adsorb: false, material_save_mode: 0,
      multi_language_current: 'none', multi_language_list: [], multi_language_main: 'none', multi_language_mode: 'none',
      original_sound_last_index: 1, record_audio_last_index: 1, sticker_max_index: 1, subtitle_keywords_config: null,
      subtitle_recognition_id: '',
      /* one subtitle's look and place for all of them: with two languages at once, moving one put the other on top of it */
      subtitle_sync: subtitleTasks.length < 2, subtitle_taskinfo: subtitleTasks, system_font_list: [], video_mute: false,
      zoom_info_params: null,
    },
    cover: null, create_time: 0, duration, extra_info: null, fps, free_render_index_mode_on: false, group_container: null,
    id: draftId, keyframe_graph_list: [],
    keyframes: { adjusts: [], audios: [], effects: [], filters: [], handwrites: [], stickers: [], texts: [], videos: [] },
    last_modified_platform: platform, platform, materials, mutable_config: null, name: opts.name,
    new_version: '110.0.0', relationships: [], render_index_track_mode_on: false, retouch_cover: null, source: 'default',
    static_cover_image_path: '', time_marks: null, tracks, update_time: 0, version: 360000,
  };
  const meta = {
    cloud_package_completed_time: '', draft_cloud_capcut_purchase_info: '', draft_cloud_last_action_download: false,
    draft_cloud_materials: [], draft_cloud_purchase_info: '', draft_cloud_template_id: '', draft_cloud_tutorial_info: '',
    draft_cloud_videocut_purchase_info: '', draft_cover: '', draft_deeplink_url: '',
    draft_enterprise_info: { draft_enterprise_extra: '', draft_enterprise_id: '', draft_enterprise_name: '', enterprise_material: [] },
    draft_fold_path: opts.folder, draft_id: draftId, draft_is_ai_packaging_used: false, draft_is_ai_shorts: false,
    draft_is_ai_translate: false, draft_is_article_video_draft: false, draft_is_from_deeplink: 'false', draft_is_invisible: false,
    draft_materials: [0, 1, 2, 3, 6, 7, 8].map((type) => ({ type, value: type === 0 ? library : [] })), draft_materials_copied_info: [],
    draft_name: opts.name, draft_new_version: '', draft_removable_storage_device: '', draft_root_path: opts.root,
    draft_segment_extra_info: [], draft_type: '', tm_draft_cloud_completed: '', tm_draft_cloud_modified: 0,
    tm_draft_create: now * 1000, tm_draft_modified: now * 1000, tm_draft_removed: 0, tm_duration: duration,
  };
  return { info, meta };
}

/**
 * What lists a draft's timelines (`{ id, name }`, the first the main one, its id the draft's): `project`
 * (Timelines/project.json) and `layout` (timeline_layout.json, all of them docked side by side, the first shown).
 * @param {readonly { id: string, name: string }[]} timelines @param {{ now?: number }} [opts]
 */
export function jianyingTimelines(timelines, opts = {}) {
  const now = (opts.now ?? Date.now()) * 1000;
  const main = timelines[0].id;
  const project = {
    config: { color_space: 0, hdr_vivid: false, mixed_track_mode_on: false, render_index_track_mode_on: false, use_float_render: false },
    create_time: now, id: main, main_timeline_id: main,
    timelines: timelines.map(({ id, name }) => ({ create_time: now, id, is_marked_delete: false, name, update_time: now })),
    update_time: now, version: 0,
  };
  const layout = {
    activeTimeline: main,
    dockItems: [{ dockIndex: 0, ratio: 1, timelineIds: timelines.map((t) => t.id), timelineNames: timelines.map((t) => t.name) }],
    layoutOrientation: 1,
  };
  return { project, layout };
}

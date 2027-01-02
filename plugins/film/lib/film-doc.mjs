/**
 * film.html: what it says. The one reading of a project's edit, shared by everything that plays it: Studio (its
 * preview and its export), and `look` / `render` (the timeline, timeline.mjs). A film that one of them accepts the
 * other accepts, and the same clip lands at the same seconds and the same place in both. Plain JavaScript that imports
 * only media-kind.mjs (what kind of media a file is), clip-audio.mjs (how a clip's sound is changed) and speed-curve.mjs
 * (the clock of a clip whose speed changes), served beside it, so a browser page can import it as it is.
 *
 * The file is HTML; what it says is a value (`{ stage, tracks: [{ clips }] }`), the one every reader and editor works
 * on. The file is read into that value and the value written back into the file, changing only what changed.
 *
 *   readFilmFile(text)      → { value, doc, problems }: the file's edit, or every problem in it (nothing thrown)
 *   filmHtml(value, before) → the file that says `value`, written over `before` (what is unchanged stays as it was)
 *   readFilm(value)         → { doc, problems }: the normalized edit, or every problem in it
 *   parseFilm(value)        → doc, or an Error listing every problem
 *   clipSpan(clip, …)       → which seconds of its source a clip plays, and how long it lasts on the film
 *   pictureRect(kind, …)    → where a clip's picture lands on the stage (its `box`)
 */
import { AUDIO_FIELDS, checkAudio, clipAudio } from './clip-audio.mjs';
import { clipKind } from './media-kind.mjs';
import { clockFilm, clockSource, clockSpeed, curveAverage, curveClock, curveOfText, curveProblem, curveText } from './speed-curve.mjs';

/* how a clip's sound is changed: clip-audio.mjs's, given here with the rest of what a clip says */
export * from './clip-audio.mjs';
/* what kind of media a file is: the kernel's (media-kind.mjs), given here as before */
export { clipKind, hasPicture, isPage, isStill, soundOnly } from './media-kind.mjs';

export const FILM_FILE = 'film.html';
/** The stage of a film that says none. */
export const DEFAULT_STAGE = Object.freeze({ w: 1920, h: 1080 });
/** A video's, a sound's or a page's `speed`: 0.1× to 100×, the range people expect of an editor; the export plays any of it. */
export const SPEED_MIN = 0.1;
export const SPEED_MAX = 100;
/**
 * The rates a browser plays media at (Chromium's 1/16 to 16). A clip whose speed by the viewer's is outside them is
 * previewed by its frames, sought one by one, and not heard; an export never plays media, and has the whole range.
 */
export const MEDIA_RATE_MIN = 1 / 16;
export const MEDIA_RATE_MAX = 16;
/** Whether a browser plays media at `rate`. @param {number} rate */
export const mediaPlays = (rate) => rate >= MEDIA_RATE_MIN - 1e-9 && rate <= MEDIA_RATE_MAX + 1e-9;
const TRIM_EPS = 1e-6;
/* film.html's seconds are written to the millisecond, and Studio's timeline counts a file's length in whole
   milliseconds rounded down: a trim one millisecond past a file's length is its end */
const PAST_END_EPS = 0.001 + TRIM_EPS;
/* A container end, a browser's playable duration and a cut on the frame grid can be slightly
   apart. Allow up to 50 ms of source time (a 24 fps frame plus rounding), only at the out
   point of a clip that actually starts inside the file. Never move the next cut. */
export const MEDIA_END_TOLERANCE = 0.05 + TRIM_EPS;
export class MediaTrimError extends RangeError {}
// A browser seek and its retries can advance by up to two milliseconds.
const SEEK_MARGIN = 0.0021;
export const lastMediaSeek = (from, end) => Math.max(from, end - SEEK_MARGIN);

/**
 * What a sound is for: `sfx`, `music` and `voice` by a folder it is in (where openfilm media get saves them:
 * assets/audio/sfx/, music/, vo/; an agent's own assets/sfx/ alike), the nearest one deciding; elsewhere a name that
 * says music (bed, music, song, loop…) or an effect (sfx, hit, whoosh…) decides, and the Library's say which they are;
 * anything else (a video's own sound among them) is a voice.
 */
export const soundRole = (src) => soundSays(src) ?? 'voice';

/** What a sound is for as its folder or its name says it; null where neither does. */
export function soundSays(src) {
  const path = String(src).toLowerCase();
  const folders = path.split('/').slice(0, -1).reverse();
  for (const folder of folders) {
    if (/^(sfx|fx|effects?|sound-?effects?|音效)$/.test(folder)) return 'sfx';
    if (/^(music|bgm|音乐|配乐|背景音乐)$/.test(folder)) return 'music';
    if (/^(vo|voices?|voice-?over|narration|人声|配音|旁白)$/.test(folder)) return 'voice';
  }
  const name = path.split('/').pop() ?? '';
  /* one of the Library's says so itself, whatever else its name says (community-sound-music-box-…) */
  const own = /^community-(music|sound)-/.exec(name)?.[1];
  if (own) return own === 'music' ? 'music' : 'sfx';
  if (/(^|[^a-z])(bed|music|song|soundtrack|score|theme|loop|ambient|ambience|beat|bgm)([^a-z]|$)|音乐|配乐|伴奏|歌曲/.test(name)) return 'music';
  if (/(^|[^a-z])(sfx|fx|hit|whoosh|swoosh|riser|impact|ding|chime)([^a-z]|$)|音效/.test(name)) return 'sfx';
  if (/(^|[^a-z])(vo|voice|voice-?over|narration|narrator|dialogue|speech|interview)([^a-z]|$)|人声|配音|旁白|解说|口播|对白|采访/.test(name)) return 'voice';
  return null;
}

/* a src with a scheme (https:, data:) is an address, kept as written; any other is the path of a file */
const ADDRESS = /^[a-z][a-z0-9+.-]*:/i;

/**
 * A clip's src as an address: its file's path with the three characters an address reads otherwise escaped (`%` an
 * escape, `#` the part of the file, `?` a query). Any other character, a space or a Chinese comma, is written as is.
 */
export function srcHref(src) {
  return ADDRESS.test(src) ? src : src.replace(/[%#?]/g, (c) => encodeURIComponent(c));
}

/** The path a src attribute names: its escapes read (`%23` is `#`), a `%` that escapes nothing kept as it is. */
function srcPath(value) {
  if (ADDRESS.test(value)) return value;
  return value.replace(/(?:%[0-9a-f]{2})+/gi, (m) => { try { return decodeURIComponent(m); } catch { return m; } });
}

/**
 * What a clip is: its file's kind (clipKind), but a clip of a video's sound alone (`sound: true`, an <audio> of a
 * video file in film.html, as when its sound is taken apart from its picture) is a sound.
 */
export function kindOf(clip) {
  const kind = clipKind(clip?.src);
  return clip?.sound === true && kind === 'video' ? 'sound' : kind;
}

/* ── reading ─────────────────────────────────────────────────────────────── */

const isObject = (v) => v != null && typeof v === 'object' && !Array.isArray(v);
const isFinite = (v) => typeof v === 'number' && Number.isFinite(v);
const isPositive = (v) => isFinite(v) && v > 0;
const pair = (v, ok) => Array.isArray(v) && v.length === 2 && ok(v[0]) && ok(v[1]);

const REVERSE_SOUND_HINT = 'reverse applies to videos only, including their detached sounds. For a standalone sound, use a reversed audio file for backward playback or omit reverse for forward playback.';

/** The fields each kind of clip takes, in the order they are written back. */
const CLIP_FIELDS = {
  page: ['src', 'id', 'at', 'time', 'disabled', 'box', 'speed', 'size', 'class', 'style', 'overrides', 'attrs'],
  video: ['src', 'id', 'at', 'time', 'disabled', 'box', 'volume', 'speed', 'speedCurve', 'reverse', 'class', 'style', 'overrides', 'attrs'],
  still: ['src', 'id', 'at', 'time', 'disabled', 'box', 'class', 'style', 'overrides', 'attrs'],
  sound: ['src', 'id', 'sound', 'stream', 'at', 'time', 'disabled', 'volume', 'speed', 'speedCurve', 'reverse', 'overrides', 'attrs'],
};
/** The most sounds a clip can name in one file (`#track=`). */
export const STREAMS_MAX = 64;
/** Attributes a clip keeps that say nothing to the film: a description, a person's own data. */
const KEPT_ATTRIBUTE = /^(alt|title|lang|dir|data-[a-z0-9-]+|aria-[a-z]+)$/;
/** What a track keeps of its element that says nothing to the film: a name, a class, a description. */
const KEPT_TRACK_ATTRIBUTE = /^(id|class|title|lang|dir|data-[a-z0-9-]+|aria-[a-z]+)$/;
const OVERRIDE_FIELDS = ['at', 'n', 't', 's', 'r', 'style', 'lock', 'text', 'runs', 'split', 'fade', 'volume', 'audio', 'voiceClean', 'audioRepair'];
/** The most points a clip's volume over its time has (its own entry's `volume`). */
export const VOLUME_KEYS_MAX = 1000;
/** A stretch of an override's words in a look of its own (its `runs`). */
const RUN_FIELDS = ['from', 'to', 'style'];
/** The most stretches one line of words is cut into. */
const RUNS_MAX = 200;
/** How an element's words animate part by part (an override's `split`). */
const SPLIT_FIELDS = ['by', 'animation', 'stagger', 'start', 'order'];
/** A key of an override's style: a CSS property in camelCase, or a custom property as CSS writes it (`--accent`). */
const STYLE_KEY = /^(?:[a-zA-Z]{1,40}|--[A-Za-z0-9_-]{1,60})$/;
const BOX_FIELDS = ['x', 'y', 'w', 'h', 'r'];
/** The largest side a page is laid out at (`size`): a stage's (a wall of screens is 10800 × 1080). */
const PAGE_SIZE_MAX = 16384;
/** A copy of `row` with only `fields`, in that order: what is written back reads the same every time. */
const ordered = (row, fields) => Object.fromEntries(fields.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]));
const TRACK_FIELDS = ['clips', 'locked', 'hidden', 'muted', 'attrs', 'captions'];
/** A caption track's `<track>` (SPEC §1 Captions): what it may say. */
const CAPTION_KINDS = ['captions', 'subtitles'];
const CAPTION_FIELDS = ['src', 'kind', 'srclang', 'label'];

function unknownKeys(row, allowed, where, problems) {
  const extra = Object.keys(row).filter((k) => !allowed.includes(k));
  if (extra.length) problems.push(`${where}unrecognised field: ${extra.join(' · ')}`);
}

function checkTime(v, where, problems) {
  if (!Array.isArray(v) || (v.length !== 1 && v.length !== 2) || !v.every(isFinite)) {
    problems.push(`${where}its part of the file has to be [start, end] in seconds (#t=start,end).`);
    return;
  }
  if (v[0] < 0) problems.push(`${where}its part of the file (#t=${v.join(',')}) cannot start below 0.`);
  if (v.length === 2 && !(v[1] > v[0])) problems.push(`${where}its part of the file (#t=${v.join(',')}) has to end after it starts.`);
}

function checkBox(v, where, problems) {
  if (!isObject(v)) { problems.push(`${where}its place has to be left and top in px from the picture's top-left (style="left: 200px; top: 300px"), with a width and height if it has its own.`); return; }
  unknownKeys(v, BOX_FIELDS, `${where}its place: `, problems);
  if (!isFinite(v.x) || !isFinite(v.y)) problems.push(`${where}its place needs left and top: px from the picture's top-left.`);
  for (const [k, prop] of [['w', 'width'], ['h', 'height']]) if (v[k] !== undefined && !isPositive(v[k])) problems.push(`${where}${prop} has to be px above 0.`);
  if (v.r !== undefined && !isFinite(v.r)) problems.push(`${where}rotate has to be a number of degrees.`);
}

/** A clip's volume over its time: points of [second of its file, level, curve?], in order of time (SPEC §1). */
function checkVolumeKeys(v, where, problems) {
  if (!Array.isArray(v) || !v.length || v.length > VOLUME_KEYS_MAX || !v.every(isVolumePoint)) {
    problems.push(`${where}volume is its level over its time, [[second of its file, level], …]: from 1 to ${VOLUME_KEYS_MAX} points, seconds 0 or more as #t= counts them, levels 0 or more (1 the file's own level); a point may name the curve to the next as a third: ${VOLUME_EASES.filter((e) => e !== 'linear').map((e) => `"${e}"`).join(', ')} (none: linear).`);
    return;
  }
  for (let i = 1; i < v.length; i++) {
    if (!(v[i][0] > v[i - 1][0])) { problems.push(`${where}volume's points go in order of time, each later than the one before (${v[i - 1][0]} s, then ${v[i][0]} s).`); return; }
  }
}

function checkOverride(o, where, problems, kind) {
  if (!isObject(o)) { problems.push(`${where}an override has to be an object: { "at": "#title", … }.`); return; }
  /* an entry without `at` is the clip's own: its fades, and a video's or a sound's volume over its time and how its
     sound is changed */
  if (o.at === undefined) {
    const heard = kind === 'video' || kind === 'sound';
    unknownKeys(o, heard ? ['fade', 'volume', 'audio', 'voiceClean', 'audioRepair'] : ['fade'], `${where}the clip's own entry (no at) holds ${heard ? 'fade, volume, audio, voiceClean and audioRepair' : 'fade'} only: `, problems);
    if (o.fade === undefined && (!heard || (o.volume === undefined && o.audio === undefined && o.voiceClean === undefined && o.audioRepair === undefined))) {
      problems.push(`${where}the clip's own entry (no at) holds its fades, { "fade": [in, out] }${heard ? ', its volume over its time, { "volume": [[second of its file, level], …] }, or how its sound is changed, { "audio": { "denoise": 0.5 } }' : ''}.`);
      return;
    }
    if (o.fade !== undefined && !pair(o.fade, (v) => isFinite(v) && v >= 0)) problems.push(`${where}fade has to be [in, out]: seconds, 0 or more.`);
    if (heard && o.volume !== undefined) checkVolumeKeys(o.volume, where, problems);
    if (heard && o.audio !== undefined) checkAudio(o.audio, where, problems);
    if (heard && o.voiceClean !== undefined && !(typeof o.voiceClean === 'number' && o.voiceClean >= 0 && o.voiceClean <= 1)) {
      problems.push(`${where}voiceClean must be a number from 0 to 1.`);
    }
    if (heard && o.audioRepair !== undefined && !isAudioRepair(o.audioRepair)) {
      problems.push(`${where}audioRepair needs a project WAV, the original source, its stream number and optional settings from 0 to 100.`);
    }
    return;
  }
  if (kind !== 'page') { problems.push(`${where}at names an element inside a web page; this clip is not one (its own entry has no at: { "fade": [in, out] }).`); return; }
  unknownKeys(o, OVERRIDE_FIELDS.filter((k) => !['fade', 'volume', 'audio', 'voiceClean', 'audioRepair'].includes(k)), where, problems);
  if (typeof o.at !== 'string' || !o.at || o.at.length > 512) problems.push(`${where}at has to be a CSS selector of the element.`);
  if (o.n !== undefined && !(Number.isInteger(o.n) && o.n > 0)) problems.push(`${where}n has to be a whole number from 1.`);
  if (o.t !== undefined && !pair(o.t, isFinite)) problems.push(`${where}t has to be [x, y] in px.`);
  if (o.s !== undefined && !isPositive(o.s) && !pair(o.s, isPositive)) problems.push(`${where}s has to be a multiplier above 0, or [x, y].`);
  if (o.r !== undefined && !isFinite(o.r)) problems.push(`${where}r has to be a number of degrees.`);
  if (o.style !== undefined) {
    const entries = isObject(o.style) ? Object.entries(o.style) : null;
    /* a value up to 2000 characters; a mask's (its inline SVG, and its stroke's in `filter`) more: a shape drawn by hand has many points */
    if (!entries || entries.length > 24
      || !entries.every(([k, v]) => STYLE_KEY.test(k) && ((typeof v === 'string' && v.length <= (k === 'mask-image' || k === 'filter' ? 24_000 : 2000)) || isFinite(v)))) {
      problems.push(`${where}style has to be at most 24 properties, camelCase or custom (--name), each text or a number.`);
    }
  }
  if (o.lock !== undefined && o.lock !== true) problems.push(`${where}lock is true, or not written.`);
  if (o.text !== undefined && (typeof o.text !== 'string' || o.text.length > 2000)) problems.push(`${where}text has to be text (at most 2000 characters).`);
  if (o.runs !== undefined) checkRuns(o, where, problems);
  if (o.split !== undefined) {
    const sp = o.split;
    if (!isObject(sp)) { problems.push(`${where}split has to be { "by": "char", "animation": "rise .5s ease-out", "stagger": 0.04 }.`); return; }
    unknownKeys(sp, SPLIT_FIELDS, `${where}split: `, problems);
    if (!['char', 'word', 'line'].includes(sp.by)) problems.push(`${where}split.by is "char", "word" or "line".`);
    if (typeof sp.animation !== 'string' || !sp.animation || sp.animation.length > 200) problems.push(`${where}split.animation has to be an animation, as CSS writes one ("rise .5s ease-out").`);
    if (!(isFinite(sp.stagger) && sp.stagger >= 0 && sp.stagger <= 10)) problems.push(`${where}split.stagger has to be seconds between parts, 0 to 10.`);
    if (sp.start !== undefined && !(isFinite(sp.start) && sp.start >= 0)) problems.push(`${where}split.start has to be seconds, 0 or more.`);
    if (sp.order !== undefined && !['forward', 'reverse', 'center', 'random'].includes(sp.order)) problems.push(`${where}split.order is "forward", "reverse", "center" or "random".`);
  }
}

/**
 * An override's `runs`: stretches of its `text` in a look of their own, each { from, to, style }, from and to counting
 * the text's characters (a line break one), to not included, in order and apart.
 */
function checkRuns(o, where, problems) {
  if (typeof o.text !== 'string') { problems.push(`${where}runs style stretches of its text: write the words with them ("text").`); return; }
  if (!Array.isArray(o.runs) || o.runs.length > RUNS_MAX) {
    problems.push(`${where}runs has to be a list of at most ${RUNS_MAX} stretches: [{ "from": 0, "to": 2, "style": { "color": "#ffd400" } }].`);
    return;
  }
  const length = [...o.text].length;
  let end = 0;
  o.runs.forEach((r, i) => {
    const at = `${where}runs[${i}]: `;
    if (!isObject(r)) { problems.push(`${at}a stretch has to be { "from": 0, "to": 2, "style": { … } }.`); return; }
    unknownKeys(r, RUN_FIELDS, at, problems);
    if (!(Number.isInteger(r.from) && Number.isInteger(r.to) && r.from >= 0 && r.to > r.from && r.to <= length)) {
      problems.push(`${at}from and to are whole numbers of characters into the text (0 to ${length}, a line break one of them), to after from.`);
      return;
    }
    if (r.from < end) problems.push(`${at}stretches go in order and apart: this one starts before the last one ends (${end}).`);
    end = Math.max(end, r.to);
    const entries = isObject(r.style) ? Object.entries(r.style) : null;
    if (!entries || !entries.length || entries.length > 24
      || !entries.every(([k, v]) => STYLE_KEY.test(k) && ((typeof v === 'string' && v.length <= 500) || isFinite(v)))) {
      problems.push(`${at}style has to be 1 to 24 properties, camelCase or custom (--name), each text or a number.`);
    }
  });
}

/** One clip, checked for what its file is. Returns the clip with its fields in their written order. */
function readClip(raw, where, problems) {
  if (!isObject(raw)) { problems.push(`${where}: a clip has to be an object: { "src": …, "at": … }.`); return null; }
  const at = `${where}: `;
  if (typeof raw.src !== 'string' || !raw.src) {
    unknownKeys(raw, [...new Set(Object.values(CLIP_FIELDS).flat())], at, problems);
    problems.push(`${at}src has to be a path, relative to ${FILM_FILE}.`);
    return null;
  }
  /* a path written on Windows (path.join) uses `\`: a film's paths are `/` everywhere, as in a URL */
  if (raw.src.includes('\\') && !/^[a-z][a-z0-9+.-]*:/i.test(raw.src)) raw = { ...raw, src: raw.src.replace(/\\/g, '/') };
  if (raw.sound !== undefined && !(raw.sound === true && clipKind(raw.src) === 'video')) {
    problems.push(`${at}sound is true, on a clip of a video file's sound alone.`);
    return null;
  }
  const kind = kindOf(raw);
  if (!kind) {
    problems.push(`${at}src has to be a web page (.html), a video, a picture or a sound file — "${raw.src}" is none of them.`);
    return null;
  }
  const before = problems.length;
  const rate = frameCutRate(raw);
  if (macFrameCuts && rate && (kind === 'video' || kind === 'sound')) {
    raw = { ...raw };
    if (raw.at !== undefined) raw.at = markedTime(raw.at, rate);
    if (Array.isArray(raw.time) && raw.time.every(Number.isFinite)) {
      const times = raw.time.map((v) => markedTime(v, rate));
      // Never turn an intentional sliver into an empty range or repair an invalid range.
      if (times.length === 1 || (times.length === 2 && raw.time[1] > raw.time[0] && times[1] > times[0])) raw.time = times;
    }
  } else if (!rate) {
    if (typeof raw.at === 'number' && isFinite(raw.at)) raw.at = toMs(raw.at);
    if (Array.isArray(raw.time)) {
      const seconds = kind === 'video' || kind === 'sound' ? (n) => explicitMediaFrame(n) ?? toMs(n) : toMs;
      raw.time = raw.time.map((v) => (typeof v === 'number' && isFinite(v) ? seconds(v) : v));
    }
  }
  if (raw.at !== undefined && typeof raw.at !== 'number') {
    problems.push(`${at}at has to be a number of seconds from the film's start: work out the number before writing it.`);
    return null;
  }
  if (raw.time != null && !Array.isArray(raw.time)) {
    problems.push(`${at}its part of the file has to be #t=start,end in seconds.`);
    return null;
  }
  unknownKeys(raw, CLIP_FIELDS[kind], at, problems);
  if (typeof raw.id !== 'string' || !raw.id) problems.push(`${at}every clip needs an id, unique across the film`);
  if (raw.at !== undefined && !(isFinite(raw.at) && raw.at >= 0)) problems.push(`${at}at has to be seconds from the film's start (0 or more).`);
  if (raw.time !== undefined) checkTime(raw.time, at, problems);
  if (raw.disabled !== undefined && raw.disabled !== true) problems.push(`${at}disabled is true, or not written.`);
  if (raw.reverse !== undefined && raw.reverse !== true) problems.push(`${at}reverse is true, or not written.`);
  if (raw.reverse && kind === 'sound' && clipKind(raw.src) !== 'video') problems.push(`${at}${REVERSE_SOUND_HINT}`);
  /* the first sound is the one a file plays without a #track=: written so, it is not written */
  if (raw.stream === 1) { raw = { ...raw }; delete raw.stream; }
  if (raw.stream !== undefined && CLIP_FIELDS[kind].includes('stream') && !(Number.isInteger(raw.stream) && raw.stream >= 1 && raw.stream <= STREAMS_MAX)) {
    problems.push(`${at}stream is which of its file's sounds it plays, a whole number from 1 to ${STREAMS_MAX} (#track=2 is its second).`);
  }
  if (raw.volume !== undefined && CLIP_FIELDS[kind].includes('volume') && !(isFinite(raw.volume) && raw.volume >= 0)) problems.push(`${at}volume has to be 0 or more (1 is the original level).`);
  if (raw.speed !== undefined && CLIP_FIELDS[kind].includes('speed') && !(isFinite(raw.speed) && raw.speed >= SPEED_MIN && raw.speed <= SPEED_MAX)) {
    problems.push(`${at}speed has to be a number from ${SPEED_MIN} to ${SPEED_MAX}.`);
  }
  if (raw.speedCurve !== undefined && CLIP_FIELDS[kind].includes('speedCurve')) {
    const wrong = curveProblem(raw.speedCurve, SPEED_MIN, SPEED_MAX);
    if (wrong) problems.push(`${at}a speed curve ${wrong}, like [[2, 1], [3.4, 5], [6, 1]].`);
  }
  if (raw.box !== undefined && kind !== 'sound') checkBox(raw.box, at, problems);
  if (raw.size !== undefined && !(isObject(raw.size) && Object.keys(raw.size).length === 2 && [raw.size.w, raw.size.h].every((v) => Number.isInteger(v) && v > 0 && v <= PAGE_SIZE_MAX))) {
    problems.push(`${at}size is the px a page is laid out at, whole numbers up to ${PAGE_SIZE_MAX}: { "w": 1920, "h": 1080 }.`);
  }
  if (raw.overrides !== undefined) {
    /* no count: a page may have as many layers as it draws, and each the person changed is an entry */
    if (!Array.isArray(raw.overrides)) problems.push(`${at}overrides has to be a list.`);
    else {
      /* fades to the millisecond, as every time is; a volume's points too, their levels to a ten-thousandth (a curve
         kept, linear's name dropped: it is none) */
      for (const o of raw.overrides) if (isObject(o) && Array.isArray(o.fade)) o.fade = o.fade.map((v) => (typeof v === 'number' && isFinite(v) ? toMs(v) : v));
      for (const o of raw.overrides) {
        if (!isObject(o) || o.at !== undefined || !Array.isArray(o.volume)) continue;
        o.volume = o.volume.map((p) => (volumeShaped(p) ? volumePoint(toMs(p[0]), roundLevel(p[1]), p[2]) : p));
      }
      raw.overrides.forEach((o, i) => checkOverride(o, `${at}overrides[${i}]: `, problems, kind));
      const own = raw.overrides.filter((o) => isObject(o) && o.at === undefined);
      if (own.length > 1) problems.push(`${at}overrides has one entry of the clip's own (without at), not ${own.length}.`);
      /* both fades fit in the clip, when its length is written (a still's, or a fragment's end) */
      const fade = own[0]?.fade;
      const length = Array.isArray(raw.time) && raw.time.length === 2 && raw.time.every(isFinite) ? (raw.time[1] - raw.time[0]) / (CLIP_FIELDS[kind].includes('speed') && isFinite(raw.speed) && raw.speed > 0 ? raw.speed : 1) : null;
      if (pair(fade, isFinite) && length != null && fade[0] + fade[1] > length + 1e-3) {
        problems.push(`${at}fade [${fade.join(', ')}] is longer than the clip (${toMs(length)} s): in + out fit in its length.`);
      }
    }
  }
  if (raw.class !== undefined && (typeof raw.class !== 'string' || !raw.class.trim())) problems.push(`${at}class has to be class names.`);
  if (raw.style !== undefined && (typeof raw.style !== 'string' || !raw.style.trim())) problems.push(`${at}style has to be CSS declarations.`);
  if (raw.attrs !== undefined && !(isObject(raw.attrs) && Object.entries(raw.attrs).every(([k, v]) => (KEPT_ATTRIBUTE.test(k) || (kind === 'sound' && k === 'class')) && typeof v === 'string'))) {
    problems.push(`${at}attrs has to be text attributes: alt, title, lang, dir, data-* or aria-*.`);
  }
  if (problems.length > before) return null;
  const clip = ordered(raw, CLIP_FIELDS[kind]);
  if (clip.box) clip.box = ordered(clip.box, BOX_FIELDS);
  if (clip.size) clip.size = { w: clip.size.w, h: clip.size.h };
  if (clip.overrides) clip.overrides = clip.overrides.map((o) => ordered(o.audio ? { ...o, audio: ordered(o.audio, AUDIO_FIELDS) } : o, OVERRIDE_FIELDS));
  return clip;
}

/** Seconds, to the millisecond. @param {number} s */
const toMs = (s) => Math.round(s * 1000) / 1000 || 0;
// Standard video clocks whose timestamps can be written in a media fragment without a project frame marker.
const SOURCE_CLOCKS = [
  [24, 1], [25, 1], [30, 1], [48, 1], [50, 1], [60, 1], [100, 1], [120, 1],
  [24000, 1001], [30000, 1001], [48000, 1001], [60000, 1001], [120000, 1001],
];

/** An explicitly written physical frame time, either exact or rounded to the nearest nanosecond.
 * Ordinary millisecond cuts keep their side of the boundary. @param {number} value */
function explicitMediaFrame(value) {
  if (value === toMs(value) || value < 0) return null;
  for (const [numerator, denominator] of SOURCE_CLOCKS) {
    const tick = Math.round(value * numerator / denominator);
    const seconds = tick * denominator / numerator;
    if (value === seconds || value === Number(seconds.toFixed(9))) return seconds;
  }
  return null;
}

/** A level of a volume's point, to a ten-thousandth (a hundredth of a dB at the file's own level). @param {number} v */
const roundLevel = (v) => Math.round(v * 1e4) / 1e4 || 0;

/** A name without the dashes at its ends (by index: a pattern for it backtracks over a long run of them). */
function trimDashes(/** @type {string} */ name) {
  let start = 0, end = name.length;
  while (start < end && name[start] === '-') start++;
  while (end > start && name[end - 1] === '-') end--;
  return name.slice(start, end);
}

/**
 * A clip's (or a page element's) effects, each a number in a custom property of its own (`--fx-blur: 4px`) that its
 * `filter` reads, so each moves by keyframes of its own: its unit, its value when it does nothing, its CSS type, its
 * filter (with that value as the fallback). A host registers them (registerEffects) so their keyframes ease.
 */
export const EFFECTS = Object.freeze({
  blur: { unit: 'px', rest: 0, syntax: '<length>', filter: 'blur(var(--fx-blur, 0px))' },
  brightness: { unit: '%', rest: 100, syntax: '<percentage>', filter: 'brightness(var(--fx-brightness, 100%))' },
  contrast: { unit: '%', rest: 100, syntax: '<percentage>', filter: 'contrast(var(--fx-contrast, 100%))' },
  saturate: { unit: '%', rest: 100, syntax: '<percentage>', filter: 'saturate(var(--fx-saturate, 100%))' },
  hue: { unit: 'deg', rest: 0, syntax: '<angle>', filter: 'hue-rotate(var(--fx-hue, 0deg))' },
  grayscale: { unit: '%', rest: 0, syntax: '<percentage>', filter: 'grayscale(var(--fx-grayscale, 0%))' },
  invert: { unit: '%', rest: 0, syntax: '<percentage>', filter: 'invert(var(--fx-invert, 0%))' },
  glow: { unit: 'px', rest: 0, syntax: '<length>', filter: 'drop-shadow(0 0 var(--fx-glow, 0px) rgb(255 255 255 / 0.85))' },
  /* how much of a shape's stroke is drawn (0–100): its dash as long as its path, offset by what is not (no filter) */
  trim: { unit: '', rest: 100, syntax: '<number>', filter: null },
  /* a picture in 3D (a host turns it so about its middle, under a camera shared by the film): its depth, toward the
     viewer, and its turn about its X and Y axes */
  z: { unit: 'px', rest: 0, syntax: '<length>', filter: null },
  rx: { unit: 'deg', rest: 0, syntax: '<angle>', filter: null },
  ry: { unit: 'deg', rest: 0, syntax: '<angle>', filter: null },
  /* a picture's anchor point (a host turns, sizes and moves it in 3D about there): where it is from its box's middle,
     stage px */
  ax: { unit: 'px', rest: 0, syntax: '<length>', filter: null },
  ay: { unit: 'px', rest: 0, syntax: '<length>', filter: null },
});

/**
 * A picture's finish (SPEC.md `--of-sharpen`…), each a number in a custom property of its own, 0 when it does nothing:
 * its least and its most. Drawn by finish.mjs; registered beside the effects, so keyframes ease them.
 */
export const FINISH = Object.freeze({
  sharpen: { min: 0, max: 1 },
  clarity: { min: -1, max: 1 },
  grain: { min: 0, max: 1 },
  vignette: { min: -1, max: 1 },
});

/**
 * The numbers of a clip's mask (clip-mask.mjs), each in a custom property of its own (SPEC.md `--mask-x`…) that says it
 * in the place of the one its `mask-image` draws; `none`, the mask's own. What a mask moves by: mask-motion.mjs draws it.
 */
export const MASK_NUMBERS = Object.freeze(/** @type {const} */ (['x', 'y', 'w', 'h', 'rotate', 'feather', 'radius']));

/**
 * The parts of a clip's color its keyframes move, each in a custom property of its own (SPEC.md `--color-exposure`…)
 * that stands in the place of what its grade's files say, and how many numbers each is (0: a curve, its points' x and y
 * in turn). What each is, and how a grade is with it: openfilm's color/moving.mjs. Not registered: a host works a color
 * out from its keyframes itself, for moments ahead too (color-motion.mjs).
 */
export const COLOR_NUMBERS = Object.freeze(/** @type {const} */ ({
  temperature: 1, tint: 1, exposure: 1, contrast: 1, 'soft-contrast': 1, highlights: 1, shadows: 1, whites: 1, blacks: 1, brilliance: 1, saturation: 1, vibrance: 1, fade: 1,
  'red-hue': 1, 'red-saturation': 1, 'red-lightness': 1, 'orange-hue': 1, 'orange-saturation': 1, 'orange-lightness': 1,
  'yellow-hue': 1, 'yellow-saturation': 1, 'yellow-lightness': 1, 'green-hue': 1, 'green-saturation': 1, 'green-lightness': 1,
  'cyan-hue': 1, 'cyan-saturation': 1, 'cyan-lightness': 1, 'blue-hue': 1, 'blue-saturation': 1, 'blue-lightness': 1,
  'purple-hue': 1, 'purple-saturation': 1, 'purple-lightness': 1, 'magenta-hue': 1, 'magenta-saturation': 1, 'magenta-lightness': 1,
  'saturation-shadows': 1, 'saturation-midtones': 1, 'saturation-highlights': 1,
  lift: 4, gamma: 4, gain: 4, 'wheel-shadows': 3, 'wheel-midtones': 3, 'wheel-highlights': 3,
  curve: 0, 'curve-red': 0, 'curve-green': 0, 'curve-blue': 0, filter: 1, lut: 1,
  /* where a layer works (layer-place.mjs), the numbers of a mask's shape (MASK_NUMBERS) */
  'place-x': 1, 'place-y': 1, 'place-w': 1, 'place-h': 1, 'place-rotate': 1, 'place-feather': 1, 'place-radius': 1,
}));

/**
 * A clip's color may be several layers, one over another (openfilm's color/chain.mjs). What is said of the first has a
 * name alone (`--color-exposure`, `--of-sharpen`); of one put over it, that name and its number: `--color-exposure-2`.
 * How strong the files after the layers are (`filter`, `lut`) is of none of them. Up to LAYERS of a clip's own move.
 */
export const LAYERS = 9;
/** A name with its layer's number, as said above, taken apart: what it is of, and which layer's. @param {string} name @returns {{ part: string, layer: number }} */
export function layered(name) {
  const m = /^(.*[a-z])-(\d+)$/.exec(name);
  return m && Number(m[2]) > 1 && Number(m[2]) <= LAYERS && m[1] !== 'filter' && m[1] !== 'lut' ? { part: m[1], layer: Number(m[2]) } : { part: name, layer: 1 };
}
/** The name of `part` in layer `number`. @param {string} part @param {number} number */
export const inLayer = (part, number) => (number > 1 ? `${part}-${number}` : part);
/** How many numbers a part of a color is, by its name with its layer's number; none by that name: undefined. @param {string} name @returns {number | undefined} */
export function colorCount(name) {
  const { part } = layered(name);
  return Object.hasOwn(COLOR_NUMBERS, part) ? COLOR_NUMBERS[/** @type {keyof typeof COLOR_NUMBERS} */ (part)] : undefined;
}

/** The effects' custom properties registered in a window (the film's, a page's), so their keyframes ease. */
export function registerEffects(win) {
  if (!win?.CSS?.registerProperty) return;
  const register = (/** @type {{ name: string, syntax: string, initialValue: string }} */ property) => {
    try { win.CSS.registerProperty({ ...property, inherits: false }); } catch { /* already */ }
  };
  for (const [name, { unit, rest, syntax }] of Object.entries(EFFECTS)) register({ name: `--fx-${name}`, syntax, initialValue: `${rest}${unit}` });
  for (const name of Object.keys(FINISH)) for (let n = 1; n <= LAYERS; n++) register({ name: `--of-${inLayer(name, n)}`, syntax: '<number>', initialValue: '0' });
  for (const name of MASK_NUMBERS) register({ name: `--mask-${name}`, syntax: '<number> | none', initialValue: 'none' });
}

/**
 * The name a clip gets when it has none: its source's file name (`assets/audio/vo/02-turn.m4a` → `02-turn`), with
 * `-2`, `-3` when taken. Letters are Unicode letters: a file named in Chinese keeps its name.
 */
export function clipIdFor(src, used) {
  const base = (src ?? '').split(/[/\\]/).pop() ?? '';
  const stem = trimDashes(base.replace(/\.[A-Za-z0-9]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-')) || 'clip';
  const taken = new Set(used);
  if (!taken.has(stem)) return stem;
  let n = 2;
  while (taken.has(`${stem}-${n}`)) n++;
  return `${stem}-${n}`;
}

/**
 * Name the clips that have no id, in place (before checking, so every clip downstream has a name). In place on
 * purpose: what is written back is what was read, so a name, once given, stays put on disk.
 */
function fillClipIds(tracks) {
  const taken = new Set();
  const blank = [];
  for (const track of tracks) {
    if (!isObject(track) || !Array.isArray(track.clips)) continue;
    for (const clip of track.clips) {
      if (!isObject(clip)) continue;
      if (typeof clip.id === 'string' && clip.id) taken.add(clip.id);
      else blank.push(clip);
    }
  }
  for (const clip of blank) {
    clip.id = clipIdFor(typeof clip.src === 'string' ? clip.src : undefined, taken);
    taken.add(clip.id);
  }
}

/** Independent grades use the display-space adjust operations supported by pageStages. */
export const COLOR_STEP_KEYS = Object.freeze(['exposure', 'contrast', 'temperature', 'tint', 'soft-contrast', 'highlights', 'shadows', 'whites', 'blacks', 'brilliance', 'saturation', 'fade']);

export function validColorLayers(layers) {
  const named = (items) => Array.isArray(items) && items.every((x) => isObject(x) && typeof x.id === 'string' && x.id.trim())
    && new Set(items.map((x) => x.id)).size === items.length;
  return named(layers) && layers.every((l) => Number.isSafeInteger(l.startMs) && Number.isSafeInteger(l.endMs)
    && l.startMs >= 0 && l.endMs > l.startMs && named(l.steps) && l.steps.every((s) =>
      COLOR_STEP_KEYS.includes(s.key) && Number.isFinite(s.value) && Math.abs(s.value) <= (s.key === 'exposure' ? 4 : 100)
      && (s.key !== 'fade' || s.value >= 0) && ['user', 'agent', 'unknown'].includes(s.origin)
      && (s.agentId === undefined || typeof s.agentId === 'string')
      && (s.editedByPerson === undefined || typeof s.editedByPerson === 'boolean')
      && (s.enabled === undefined || typeof s.enabled === 'boolean')
      && (s.amount === undefined || (Number.isFinite(s.amount) && s.amount >= 0 && s.amount <= 1))));
}

/** Film time, never source or clip time. Absorb floating point noise at exact boundaries. */
export function activeColorLayers(layers, seconds) {
  const ms = Math.round(seconds * 1e9) / 1e6;
  return layers.filter((l) => l.startMs <= ms && ms < l.endMs);
}

/**
 * Read an edit. Returns the normalized edit (fields in their written order) and every
 * problem found; `doc` is null when there is any (`whole`: the problem is with the edit as a whole, so nothing in it
 * was checked). Clips without an id are named in `value` itself (see fillClipIds).
 */
export function readFilm(value) {
  /* a problem with the whole (a wrong stage, no tracks) stops the reading: nothing below it can be checked */
  const fail = (message) => ({ doc: null, problems: [message], whole: true });
  if (!isObject(value)) return fail(`${FILM_FILE} has to be read as a stage and its tracks.`);
  if ('clips' in value && !('tracks' in value)) {
    return fail(`${FILM_FILE} holds its clips in tracks: each <section> is a track.`);
  }
  const extra = Object.keys(value).filter((k) => !['stage', 'tracks', 'keyframes', 'colorLayers'].includes(k));
  if (extra.length) return fail(`${FILM_FILE} is a stage, its tracks and the keyframes its clips move by; there is nothing else: ${extra.join(' · ')}`);
  if (value.colorLayers !== undefined && !validColorLayers(value.colorLayers)) return fail(`${FILM_FILE} has invalid color layers: check ids, time ranges and steps.`);
  if (value.keyframes !== undefined && !(isObject(value.keyframes) && Object.entries(value.keyframes).every(([k, v]) => KEYFRAMES_NAME.test(k) && typeof v === 'string'))) {
    return fail(`${FILM_FILE}'s keyframes are named CSS @keyframes, each name its body's.`);
  }
  const stage = value.stage ?? DEFAULT_STAGE;
  if (!isObject(stage) || !(Number.isInteger(stage.w) && stage.w > 0) || !(Number.isInteger(stage.h) && stage.h > 0)) {
    return fail(`${FILM_FILE} wants a picture size of positive whole numbers: <meta name="viewport" content="width=1920, height=1080"> (without one, it is 1920 × 1080).`);
  }
  if (!Array.isArray(value.tracks)) return fail(`${FILM_FILE} needs its tracks: each <section> is one.`);
  fillClipIds(value.tracks);

  const problems = [];
  const tracks = [];
  const seen = new Map();
  value.tracks.forEach((row, ti) => {
    if (!isObject(row)) { problems.push(`tracks[${ti}]: a track is a <section> of clips.`); return; }
    const extraKeys = Object.keys(row).filter((k) => !TRACK_FIELDS.includes(k));
    if (extraKeys.length) problems.push(`tracks[${ti}]: unrecognised field: ${extraKeys.join(' · ')}`);
    if (!Array.isArray(row.clips)) { problems.push(`tracks[${ti}]: a track is a <section> of clips; this one has none to read.`); return; }
    const clips = [];
    row.clips.forEach((raw, ci) => {
      const src = isObject(raw) && typeof raw.src === 'string' ? ` "${raw.src}"` : '';
      const where = `tracks[${ti}].clips[${ci}]${src}`;
      const clip = readClip(raw, where, problems);
      if (!clip) return;
      const dup = seen.get(clip.id);
      if (dup != null) {
        problems.push(`tracks[${ti}].clips[${ci}] and ${dup} both have the id "${clip.id}" — every clip id has to be unique.`);
        return;
      }
      seen.set(clip.id, `tracks[${ti}].clips[${ci}]`);
      clips.push(clip);
    });
    for (const flag of ['locked', 'hidden', 'muted']) {
      if (row[flag] != null && typeof row[flag] !== 'boolean') { problems.push(`tracks[${ti}]: ${flag} has to be true / false.`); return; }
    }
    if (row.attrs !== undefined && !(isObject(row.attrs) && Object.entries(row.attrs).every(([k, v]) => KEPT_TRACK_ATTRIBUTE.test(k) && typeof v === 'string'))) {
      problems.push(`tracks[${ti}]: attrs has to be text attributes: id, class, title, lang, dir, data-* or aria-*.`);
      return;
    }
    const captions = row.captions === undefined ? null : readCaptions(row.captions, `tracks[${ti}]`, problems);
    if (row.captions !== undefined && !captions) return;
    if (captions && row.clips.length) { problems.push(`tracks[${ti}]: a caption track holds its <track> alone — its clips go on a track of their own.`); return; }
    tracks.push({ clips, ...(row.locked === true ? { locked: true } : {}), ...(row.hidden === true ? { hidden: true } : {}), ...(row.muted === true ? { muted: true } : {}), ...(row.attrs && Object.keys(row.attrs).length ? { attrs: row.attrs } : {}), ...(captions ? { captions } : {}) });
  });
  if (problems.length) return { doc: null, problems };
  const keyframes = value.keyframes && Object.keys(value.keyframes).length ? { keyframes: { ...value.keyframes } } : {};
  return { doc: { stage: { w: stage.w, h: stage.h }, tracks, ...keyframes, ...(value.colorLayers?.length ? { colorLayers: value.colorLayers } : {}) }, problems };
}

/**
 * A caption track's `<track>` as read (SPEC §1 Captions): its WebVTT file (`src`), `kind` captions or subtitles, and
 * optionally `srclang` and `label`. Null, with what is wrong said in `problems`, when it is not one.
 */
function readCaptions(raw, where, problems) {
  if (!isObject(raw)) { problems.push(`${where}: a caption track is a <track kind="captions" src="captions/….vtt">.`); return null; }
  const extra = Object.keys(raw).filter((k) => !CAPTION_FIELDS.includes(k));
  if (extra.length) { problems.push(`${where}: a caption track's <track> takes kind, src, srclang and label: ${extra.join(' · ')}`); return null; }
  if (typeof raw.src !== 'string' || !/\.vtt$/i.test(ADDRESS.test(raw.src) ? raw.src.split(/[?#]/, 1)[0] : raw.src)) { problems.push(`${where}: a caption track's src is a WebVTT file (captions/….vtt).`); return null; }
  const kind = raw.kind ?? 'captions';
  if (!CAPTION_KINDS.includes(kind)) { problems.push(`${where}: a caption track's kind is captions or subtitles.`); return null; }
  for (const k of ['srclang', 'label']) if (raw[k] !== undefined && typeof raw[k] !== 'string') { problems.push(`${where}: ${k} is text.`); return null; }
  return { src: raw.src, kind, ...(raw.srclang ? { srclang: raw.srclang } : {}), ...(raw.label ? { label: raw.label } : {}) };
}

/** The edit, or an Error that lists every problem in it. */
export function parseFilm(value) {
  const { doc, problems, whole } = readFilm(value);
  if (doc) return doc;
  throw new Error(whole ? problems[0] : `${FILM_FILE} has ${problems.length} problem${problems.length > 1 ? 's' : ''}:\n  ${problems.join('\n  ')}`);
}

/* ── timing ──────────────────────────────────────────────────────────────── */

/**
 * The rate a clip plays its source at: a video's, a sound's or a page's `speed` (a page's frame(t) asked for its
 * seconds that much faster, a film in the film heard so too); 1 for stills, which have no time of their own.
 */
export function clipSpeed(clip) {
  if (kindOf(clip) === 'still') return 1;
  const v = clip.speed;
  return isFinite(v) && v >= SPEED_MIN && v <= SPEED_MAX ? v : 1;
}

/** The frame grid of a clip split by the editor. Other clips retain their original timebase. */
export function frameCutRate(clip) {
  return validCutRate(clip.attrs?.['data-openfilm-frame-cut']);
}

function validCutRate(value) {
  const rate = Number(value);
  return Number.isFinite(rate) && rate >= 1 && rate <= 120 ? rate : 0;
}

// Generated Mac edits can spell 2/30 as 0.0666666667. At the exact seek time
// the old clip has ended, but the next one has yet to start. Recover only
// decimal spellings on the declared frame grid, including a truncated last digit.
const macFrameCuts = globalThis.process?.platform
  ? globalThis.process.platform === 'darwin' : /^Mac/.test(globalThis.navigator?.platform ?? '');

function markedTime(value, rate) {
  if (!Number.isFinite(value) || value <= 0) return value;
  const frame = Math.round(value * rate) / rate;
  if (frame === value || frame === 0 || !Number.isFinite(frame)) return value;
  return value === Number(frame.toFixed(9)) || value === Number(frame.toFixed(10)) ||
    value === Math.floor(frame * 1e10) / 1e10 ? frame : value;
}

/** Adding a trim to a nonzero source in point and subtracting it again can leave a frame boundary one ULP late. */
export function clipEnd(clip, length) {
  const at = clip.at ?? 0;
  const end = at + length;
  const rate = frameCutRate(clip);
  // An ordinary millisecond trim can also end on a display sample. Compute the
  // authored end in integer milliseconds so a one-frame gap stays blank.
  if (!rate && clip.time?.length === 2 && clipSpeed(clip) === 1) {
    const [from, to] = clip.time;
    if (length === to - from && [at, from, to].every((v) => Number.isSafeInteger(Math.round(v * 1000)) && Math.round(v * 1000) / 1000 === v)) {
      return (Math.round(at * 1000) + Math.round(to * 1000) - Math.round(from * 1000)) / 1000;
    }
  }
  if (!rate || !Number.isFinite(end)) return end;
  const frame = Math.round(end * rate) / rate;
  const sourceTime = Math.max(...(clip.time ?? [0])) / clipSpeed(clip);
  const tolerance = 4 * Number.EPSILON * Math.max(1, end, sourceTime);
  return Math.abs(frame - end) <= tolerance ? frame : end;
}

/** A clip starting after every selection needs no duration to rule it out. */
export function clipOutsideRanges(clip, ranges) {
  if (!ranges?.length) return false;
  const start = clip.at ?? 0;
  if (clip.time?.length !== 2) return ranges.every(([, to]) => start >= to);
  const end = clipEnd(clip, (clip.time[1] - clip.time[0]) / clipSpeed(clip));
  return ranges.every(([from, to]) => start >= to || end <= from);
}

/**
 * Which part of its source a clip plays and how long it lasts on the film.
 *
 * `native`: the source's own length in seconds: a video's or a sound's file length, a web page's duration. Not
 * needed for a still, whose `time` is its length (a still is a source of endless length, cut by `time`), and none
 * for a page without a duration, which has no end either: its `time` is its length too.
 *
 * Returns `{ from, to, speed, length }`: the source seconds [from, to) and the film seconds the clip takes,
 * `(to − from) / speed`. A page can hold its last frame. For small file duration discrepancies
 * `lastSeek` limits seeks without shortening the edit. A larger error names the clip.
 */
export function clipSpan(clip, native, where = 'clip') {
  const kind = kindOf(clip);
  const time = clip.time ?? [];
  const from = time[0] ?? 0;
  const still = kind === 'still';
  if (still) {
    if (!(time.length === 2 && time[1] > 0)) {
      throw new Error(`${where}: a still has no length of its own — say how long it stays with a media fragment, e.g. src="photo.png#t=0,4".`
        + '\n  On a video or a sound #t= is a trim into the file; on a picture there is nothing to trim,'
        + ' so those two numbers are the length.');
    }
    return { from, to: time[1], speed: 1, length: time[1] - from };
  }
  if (!(isFinite(native) && native > 0) && time.length !== 2) {
    if (kind === 'page') {
      throw new Error(`${where}: this page has no duration, so it has no end of its own — say how long it plays with a media fragment, e.g. src="title.html#t=0,4".`
        + '\n  A page with a duration plays all of it without #t=; a page without one is like a still.');
    }
    throw new Error(`${where}: no length to trim against.`);
  }
  const to = time[1] ?? native;
  if (from < -TRIM_EPS) throw new Error(`${where}: #t=${from},… starts below 0 (#t= is a part of the file, within [0, its length]).`);
  let lastSeek;
  if (kind !== 'page' && isFinite(native) && native > 0) {
    if (from >= native && !(from === to && from <= native + PAST_END_EPS)) throw Object.assign(new MediaTrimError(`${where}: #t=${from},${to} starts past the file's length of ${native} s (#t= is a part of the file, within [0, its length]).`), { filmTrimPastEndClip: clip.id });
    if (to > native + MEDIA_END_TOLERANCE) throw Object.assign(new MediaTrimError(`${where}: #t=${from},${to} ends past the file's length of ${native} s (#t= is a part of the file, within [0, its length]).`), { filmTrimPastEndClip: clip.id });
    if (to > native && from < native) lastSeek = lastMediaSeek(from, native);
  }
  if (to + TRIM_EPS < from) throw new Error(`${where}: #t=${from},${to} has to end after it starts.`);
  const speed = clipSpeed(clip);
  const clock = clip.speedCurve && to > from && CLIP_FIELDS[kind].includes('speedCurve') ? curveClock(clip.speedCurve, from, to, speed) : null;
  return { from, to, speed, length: (to - from) / speed, ...(clock ? { clock } : {}), ...(lastSeek != null ? { lastSeek } : {}) };
}

/** The mark of a page clip that goes round: past the page's own end it begins again, for as long as the clip shows. */
export const LOOP_ATTR = 'data-openfilm-loop';

/** The second of its file a clip shows `localSec` into its span, played forward or (`reverse`) backwards: at its speed, and by its curve when it has one. */
export const playedAt = (span, localSec, reverse) => (span.clock
  ? clockSource(span.clock, reverse ? span.length - localSec : localSec)
  : reverse ? span.to - localSec * span.speed : span.from + localSec * span.speed);

/** How far into its span on the film a clip shows second `sourceSec` of its file. */
export const filmSecondOf = (span, sourceSec, reverse = false) => {
  const speed = span.speed > 0 ? span.speed : 1;
  const forward = span.clock ? clockFilm(span.clock, sourceSec) : (sourceSec - span.from) / speed;
  return reverse ? (span.to - span.from) / speed - forward : forward;
};

/** The speed a clip plays at `localSec` into its span: its `speed`, or what its curve says there. */
export const speedAt = (span, localSec, reverse = false) => (span.clock ? clockSpeed(span.clock, reverse ? span.length - localSec : localSec) : span.speed ?? 1);

/**
 * The source second a clip shows `localSec` into the film's span of it. A web page past its own end holds its last
 * frame (`native` − 1 ms: the page's frame(t) takes t in [0, duration)), or begins again when its clip says so
 * (LOOP_ATTR).
 */
export function sourceAt(span, localSec, clip, native) {
  /* A backward seek starts just inside the previous frame. The host and seek retries can add up to 2 ms. */
  const t = clip.reverse ? Math.max(span.from, playedAt(span, localSec, true) - SEEK_MARGIN) : playedAt(span, localSec, false);
  if (span.lastSeek != null) return Math.min(t, span.lastSeek);
  if (kindOf(clip) !== 'page' || !isFinite(native)) return t;
  /* a time a hair short of the end is the end (a film's seconds are sums): the round begins, not its last frame again */
  const round = clip.attrs?.[LOOP_ATTR] !== undefined && native > 0 && t > native - 1e-6 ? Math.max(0, t - native * Math.floor((t + 1e-6) / native)) : t;
  return Math.max(0, Math.min(round, native - 1e-3));
}

/* ── fades ───────────────────────────────────────────────────────────────── */

/** A repair is a full-length WAV beside the original media. A nested film names its media from its own folder. */
export function isAudioRepair(value) {
  return isObject(value) && typeof value.src === 'string' && /\.wav$/i.test(value.src)
    && !/^[\/]|[\\:\x00-\x1f]/.test(value.src) && value.src.replace(/^(\.\.\/)+/, '').split('/').every((p) => p && !p.startsWith('.'))
    && typeof value.source === 'string' && value.source.length > 0 && value.source !== value.src
    && Number.isInteger(value.stream) && value.stream >= 1 && value.stream <= STREAMS_MAX
    && Object.keys(value).every((k) => ['src', 'source', 'stream', 'settings'].includes(k))
    && (value.settings === undefined || (isObject(value.settings) && Object.entries(value.settings).every(([k, v]) =>
      ['denoise', 'wind', 'room', 'declip'].includes(k) && isFinite(v) && v >= 0 && v <= 100)));
}

/** A different file or stream must never inherit the repaired samples of the previous one. */
export function audioRepairOf(clip) {
  const repair = Array.isArray(clip?.overrides) && clip.overrides.find(o => o && o.at === undefined)?.audioRepair;
  return isAudioRepair(repair) && repair.source === clip.src && repair.stream === (clip.stream ?? 1) ? repair : null;
}

/** Both paths in a repair follow the original when moving clips between timeline folders. */
export function mapClipSources(clip, move) {
  const src = move(clip.src);
  const repair = audioRepairOf(clip);
  if (!repair) return { ...clip, src };
  const overrides = clip.overrides.map(o => o.audioRepair === repair
    ? { ...o, audioRepair: { ...repair, src: move(repair.src), source: src } } : o);
  return { ...clip, src, overrides };
}

/** An explicit role wins. A repair inherits the original file's stem instead of that of the generated WAV. */
export function clipMix(clip) {
  const amount = clip.overrides?.find((o) => o.at === undefined)?.voiceClean;
  const label = clip.attrs?.['data-sound-role'];
  const role = label === 'ambience' ? 'sfx' : label === 'mixed' ? 'footage' : label;
  const fallback = audioRepairOf(clip) ? (clipKind(clip.src) === 'video' ? 'footage' : soundRole(clip.src))
    /* what gives way to speech is music, where its file does not say what it is */
    : clip.src && clipAudio(clip)?.duck && clipKind(clip.src) === 'sound' && !soundSays(clip.src) ? 'music' : undefined;
  return {
    ...(['music', 'voice', 'sfx', 'footage'].includes(role) ? { role } : fallback ? { role: fallback } : {}),
    ...(typeof amount === 'number' && amount > 0 && amount <= 1 ? { chain: [{ name: 'voice-clean', amount }] } : {}),
  };
}

/** A clip's fades, `[in, out]` in seconds (its overrides' entry without `at`), or null when it has none. */
export function clipFade(clip) {
  const own = Array.isArray(clip?.overrides) ? clip.overrides.find((o) => isObject(o) && o.at === undefined) : null;
  const fade = own?.fade;
  return pair(fade, (v) => isFinite(v) && v >= 0) && (fade[0] > 0 || fade[1] > 0) ? [fade[0], fade[1]] : null;
}

/**
 * A dissolve splits one shot across two tracks. Its CSS push and its component's exit still
 * belong to the whole shot. Match only a linked, fully fading-in head followed by a unique
 * continuation of the same source. Two uses of a photo or two ordinary cuts stay independent.
 * Computed once per edit, never in the frame loop.
 */
export function dissolveClocks(tracks, keyframes = {}) {
  const groups = new Map();
  for (const [index, track] of tracks.entries()) for (const clip of track.clips) {
    const link = clip.attrs?.['data-link'];
    if (!link || clip.time?.length !== 2 || clip.disabled || clip.speedCurve || clip.reverse) continue;
    const kind = kindOf(clip);
    if (!kind || kind === 'sound') continue;
    const speed = clipSpeed(clip);
    const length = (clip.time[1] - clip.time[0]) / speed;
    if (!(length > 0)) continue;
    const group = groups.get(link) ?? [];
    group.push({ clip, index, kind, speed, length });
    groups.set(link, group);
  }
  const clocks = new Map();
  const close = (a, b) => Math.abs(a - b) < 0.000501;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const pairs = new Map();
    for (const head of group) {
      const fade = clipFade(head.clip);
      if (!fade || fade[1] || !close(fade[0], head.length)) continue;
      const cut = (head.clip.at ?? 0) + head.length;
      const matches = group.filter(r => r.index > head.index && r.clip.src === head.clip.src
        && r.speed === head.speed && close(r.clip.at ?? 0, cut)
        && (head.kind === 'still' || close(head.clip.time[1], r.clip.time[0])));
      for (const rest of matches) pairs.set(rest, matches.length === 1 && !pairs.has(rest) ? head : null);
    }
    for (const [rest, head] of pairs) {
      if (!head || pairs.has(head)) continue;
      const offset = rest.clip.at - (head.clip.at ?? 0);
      const length = offset + rest.length;
      const pageEnd = rest.clip.time[1];
      clocks.set(head.clip.id, { length, offset: 0, pageEnd });
      // Old projects copied an entire Studio motion to the continuation. Only compensate
      // for identical curves with the identical duration. New edits already shift those keys.
      const copies = [];
      if (rest.clip.style?.includes(rest.clip.id + '--')) {
        for (const [entry, name] of rest.clip.style.matchAll(/([\w-]+--[\w-]+)\s+[\d.]+s linear both/g)) {
          if (!name.startsWith(rest.clip.id + '--') || !keyframes[name]) continue;
          const original = head.clip.id + name.slice(rest.clip.id.length);
          if (head.clip.style?.includes(original + entry.slice(name.length)) && keyframes[original] === keyframes[name]) copies.push(name);
        }
      }
      clocks.set(rest.clip.id, { length, offset, pageEnd, copies });
    }
  }
  return clocks;
}

/**
 * How much of a clip shows and is heard `local` seconds into its `length` on the film, 0 to 1: a straight ramp up
 * over its first `fade[0]` seconds and down over its last `fade[1]` (SPEC §1). Fades longer together than the clip
 * (its length not written in the file) are shortened alike to fit.
 */
export function fadeGain(local, length, fade) {
  if (!fade || !(length > 0)) return 1;
  const k = fade[0] + fade[1] > length ? length / (fade[0] + fade[1]) : 1;
  const fin = fade[0] * k, fout = fade[1] * k;
  let g = 1;
  if (fin > 0) g = Math.min(g, local / fin);
  if (fout > 0) g = Math.min(g, (length - local) / fout);
  return Math.max(0, Math.min(1, g));
}

/* ── easings ──────────────────────────────────────────────────────────────── */

/** The easings a keyframe offers, by name, as CSS (clip-motion.mjs; a volume point takes all but hold, VOLUME_EASES). */
export const EASES = {
  linear: 'linear',
  'ease-in': 'cubic-bezier(0.42, 0, 1, 1)',
  'ease-out': 'cubic-bezier(0, 0, 0.58, 1)',
  'ease-in-out': 'cubic-bezier(0.42, 0, 0.58, 1)',
  hold: 'steps(1, end)',
};

/** A cubic bezier easing at x (0–1). */
function bezier(/** @type {number[]} */ [x1, y1, x2, y2], /** @type {number} */ x) {
  const at = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ s) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (at(x1, x2, mid) < x) lo = mid; else hi = mid; }
  return at(y1, y2, (lo + hi) / 2);
}
/** How far an easing (a name of EASES, or CSS) has gone at x (0–1). */
export function eased(/** @type {string | undefined} */ ease, /** @type {number} */ x) {
  const name = ease && ease in EASES ? EASES[/** @type {keyof EASES} */ (ease)] : ease ?? 'linear';
  if (name === 'linear') return x;
  if (name.startsWith('steps')) return x < 1 ? 0 : 1;
  const args = bezierArgs(name);
  return args ? bezier(args.split(',').map(Number), x) : x;
}
/**
 * What the first `cubic-bezier(…)` with something in it says, as `/cubic-bezier\(([^)]+)\)/` finds it, in one pass
 * (null: none, or none closed).
 */
function bezierArgs(/** @type {string} */ name) {
  for (let at = name.indexOf('cubic-bezier('); at >= 0; at = name.indexOf('cubic-bezier(', at + 1)) {
    const from = at + 'cubic-bezier('.length, close = name.indexOf(')', from);
    if (close < 0) return null;
    if (close > from) return name.slice(from, close);
  }
  return null;
}

/* ── volume over time ────────────────────────────────────────────────────── */

/**
 * The curves a volume point's stretch to the next takes (SPEC §1), by name as EASES has them: linear (written as
 * nothing), ease-in (starts slow), ease-out (ends slow), ease-in-out (both).
 */
export const VOLUME_EASES = Object.freeze(/** @type {const} */ (['linear', 'ease-in', 'ease-out', 'ease-in-out']));
/** A curve heard backwards (a reversed clip plays its stretches from their end): slow start and slow end trade places. */
const BACKWARDS = /** @type {Record<string, string>} */ ({ 'ease-in': 'ease-out', 'ease-out': 'ease-in', 'ease-in-out': 'ease-in-out' });
export const backwardsEase = (/** @type {string | undefined} */ ease) => (ease ? BACKWARDS[ease] : undefined);
/** Shaped as a volume point: `[second, level]`, or `[second, level, curve]`. */
function volumeShaped(/** @type {unknown} */ p) {
  return Array.isArray(p) && (p.length === 2 || (p.length === 3 && VOLUME_EASES.includes(p[2]))) && isFinite(p[0]) && isFinite(p[1]);
}
/** A volume point as film.html writes it: shaped as one, each number 0 or more. */
function isVolumePoint(/** @type {unknown} */ p) {
  return volumeShaped(p) && p[0] >= 0 && p[1] >= 0;
}
/** A point with its curve when it has one (linear: none). */
const volumePoint = (/** @type {number} */ x, /** @type {number} */ v, /** @type {unknown} */ ease) => (
  /** @type {[number, number] | [number, number, string]} */ (typeof ease === 'string' && ease !== 'linear' && BACKWARDS[ease] ? [x, v, ease] : [x, v]));

/**
 * A video's or a sound's volume over its time (its overrides' entry without `at`, `volume`): its points, each
 * `[second of its file, level]` in order of time, and the curve of its stretch to the next as a third when it is not
 * linear, or null when it has none (SPEC §1).
 * @returns {([number, number] | [number, number, string])[] | null}
 */
export function clipVolumeKeys(clip) {
  const own = Array.isArray(clip?.overrides) ? clip.overrides.find((o) => isObject(o) && o.at === undefined) : null;
  const keys = own?.volume;
  if (!Array.isArray(keys) || !keys.length || !keys.every(isVolumePoint)) return null;
  return keys.map((p) => volumePoint(p[0], p[1], p[2]));
}

/**
 * The level of a line of points `[x, level, curve?]` (in order of x) at `x`: the first point's before it, the last
 * one's after it, and between two from one to the next with its cube root changing at a steady rate, as the volume
 * line is drawn (close to a steady change in decibels, and reaching silence); or, when the first of the two names a
 * curve (ease-in, ease-out, ease-in-out), at the rate that curve gives, as a keyframe's easing does. SPEC §1.
 * @param {readonly (readonly [number, number, string?])[] | null | undefined} points @param {number} x
 */
export function levelAt(points, x) {
  if (!points?.length) return 1;
  if (!(x > points[0][0])) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    if (x < points[i][0]) {
      const [a, va, ease] = points[i - 1], [b, vb] = points[i];
      const ca = Math.cbrt(va), cb = Math.cbrt(vb);
      if (ease && ease !== 'linear') return (ca + (cb - ca) * eased(ease, (x - a) / (b - a))) ** 3;
      return (ca + ((cb - ca) * (x - a)) / (b - a)) ** 3;
    }
  }
  return points[points.length - 1][1];
}

/**
 * Points of a volume over time within a part of the file, `time` a clip's `[start, end]` (`[start]` or none: to its
 * end), with a point at each edge the line goes on past: on the line there where it is straight, the point beyond the
 * edge where it curves (its curve is the stretch's whole, so the half hears what it heard).
 * @param {[number, number, string?][]} keys @param {unknown} time @returns {[number, number, string?][]}
 */
export function volumeKeysWithin(keys, time) {
  const part = Array.isArray(time) ? /** @type {number[]} */ (time) : [];
  const lo = Number(part[0] ?? 0), hi = part.length === 2 ? Number(part[1]) : Infinity;
  const eps = 1e-6;
  const out = keys.filter(([s]) => s >= lo - eps && s <= hi + eps);
  /* the last point before the part, and the first after it; the stretch going on past the end starts at the last
     point up to the end */
  const before = keys.filter(([s]) => s < lo - eps).at(-1);
  const after = Number.isFinite(hi) ? keys.find(([s]) => s > hi + eps) : undefined;
  const into = keys.filter(([s]) => s <= hi + eps).at(-1);
  if (before && !(out.length && Math.abs(out[0][0] - lo) <= eps)) out.unshift(before[2] ? before : [lo, levelAt(keys, lo)]);
  if (after && !(out.length && Math.abs(/** @type {[number, number]} */ (out.at(-1))[0] - hi) <= eps)) out.push(into?.[2] ? after : [hi, levelAt(keys, hi)]);
  return out;
}

/**
 * A clip's volume points as its sound plays them: `[seconds into the clip on the film, level, curve?]`, in order of
 * that time, from its file's seconds (`span` its clipSpan: from its `#t=` start, at its speed or by its speed curve,
 * backwards when reversed: then each stretch's curve is the one of the stretch it plays backwards, its slow start its
 * slow end).
 * Points outside the part it plays are kept: the line through its edges is theirs. Null without any.
 * @param {{ overrides?: readonly unknown[], reverse?: boolean } | null | undefined} clip
 * @param {{ from: number, to: number, speed: number, clock?: [number, number, number][] }} span
 * @returns {([number, number] | [number, number, string])[] | null}
 */
export function clipLevels(clip, span) {
  const keys = clipVolumeKeys(clip);
  if (!keys) return null;
  const u = (/** @type {number} */ s) => Math.round(filmSecondOf(span, s, Boolean(clip?.reverse)) * 1e6) / 1e6;
  if (!clip?.reverse) return keys.map(([s, v, ease]) => volumePoint(u(s), v, ease));
  const n = keys.length;
  return keys.map((_, j) => {
    const [s, v] = keys[n - 1 - j];
    return volumePoint(u(s), v, backwardsEase(keys[n - 2 - j]?.[2]));
  });
}

/** A clip's fades fitted to its `length` (see fadeGain), or null. @returns {[number, number] | null} */
export function fittedFade(fade, length) {
  if (!fade || !(length > 0)) return null;
  const k = fade[0] + fade[1] > length ? length / (fade[0] + fade[1]) : 1;
  return [fade[0] * k, fade[1] * k];
}

/* ── placement ───────────────────────────────────────────────────────────── */

/**
 * Where a clip's picture lands on the stage. `kind` is the clip's (see clipKind); `own` the picture's own size: a
 * page's width × height (when it sets none, its clip's `size`, else the stage's), a video's or still's pixels. The box's w and h, its own size
 * without them, and with only one of them the other follows the picture's proportions. A video or still is its box
 * (the stage without one), the picture inside it as CSS says; a page is fitted whole inside its box and centered (its
 * own size, centered, without one). Returns the rectangle drawn `{ x, y, w, h }` before it turns, and `r`: degrees clockwise
 * about its center, which is the box's.
 */
export function pictureRect(kind, own, stage, box) {
  const [ow, oh] = own?.w > 0 && own?.h > 0 ? [own.w, own.h] : [stage.w, stage.h];
  const b = box ?? (kind === 'page' ? { x: (stage.w - ow) / 2, y: (stage.h - oh) / 2 } : { x: 0, y: 0, w: stage.w, h: stage.h });
  const bw = b.w ?? (b.h != null ? (b.h * ow) / oh : ow);
  const bh = b.h ?? (b.w != null ? (b.w * oh) / ow : oh);
  /* a video or still is its box; how the picture sits in it is CSS (object-fit: contain, unless the film says) */
  if (kind !== 'page') return { x: b.x, y: b.y, w: bw, h: bh, r: b.r ?? 0 };
  const k = Math.min(bw / ow, bh / oh);
  const w = ow * k, h = oh * k;
  return { x: b.x + (bw - w) / 2, y: b.y + (bh - h) / 2, w, h, r: b.r ?? 0 };
}

/* ── film.html: the file ──────────────────────────────────────────────────── */

/*
 * A film is a web page. Its <head> is the page's own (styles, fonts, the stage's size as the viewport); its <body> is
 * the tracks, each a <section>, the first on top, and each track's clips: <iframe> a web page, <video>, <img> a still,
 * <audio> a sound. Which seconds of its source a clip plays is a media fragment on its src (`a.mp4#t=2,6`); where it
 * starts on the film, `at`; where its picture sits, `left`, `top`, `width`, `height` and `rotate` in its own style;
 * how it looks, any other CSS. The reader below takes no more than that, and says where anything else is.
 */

/** The element of each kind of clip, and back. */
const KIND_OF_TAG = { iframe: 'page', video: 'video', img: 'still', audio: 'sound' };
const TAG_OF_KIND = { page: 'iframe', video: 'video', still: 'img', sound: 'audio' };
/** Where a picture sits: these of its style, in stage px (rotate in degrees), and nothing else may move it. */
const BOX_OF_PROP = { left: 'x', top: 'y', width: 'w', height: 'h', rotate: 'r' };
/** What the film sets itself (BOX_OF_PROP does the placing): written in a clip's style, it would fight the film. */
const PLACING = new Set(['position', 'inset', 'right', 'bottom', 'margin', 'transform', 'translate', 'scale', 'z-index', 'visibility', 'display']);
export const TRACK_FLAGS = Object.freeze(['hidden', 'muted', 'locked']);
/** A CSS transition: its progress is history, so no frame of it is a function of t. */
const TRANSITION = /^transition(-|$)/;
const NO_TRANSITION = 'a transition\'s progress is history, so no frame of it is a function of t — move a clip with an animation (its time starts at its at): animation: rise .5s ease-out both, its @keyframes in the film\'s <style>.';
/** What keyframes may not change: what places a clip (it moves by translate, scale and rotate, on top of its box). */
const KEYFRAME_PLACING = new Set([...PLACING, 'left', 'top', 'width', 'height'].filter((p) => p !== 'translate' && p !== 'scale'));

/** CSS without its comments: each from its `/*` to the next `*\/` (to the end, unclosed), found in one pass. */
function withoutComments(/** @type {string} */ css) {
  let out = '';
  let at = 0;
  for (let open = css.indexOf('/*'); open !== -1; open = css.indexOf('/*', at)) {
    out += css.slice(at, open);
    const close = css.indexOf('*/', open + 2);
    if (close === -1) return out;
    at = close + 2;
  }
  return out + css.slice(at);
}

/**
 * What is wrong with the film's own CSS (its <style>): a transition, or keyframes that would place a clip rather than
 * move it on top of its box.
 * @param {string} css
 */
export function filmCssProblems(css) {
  const problems = [];
  const text = withoutComments(css);
  if (/(^|[;{\s])transition(-[a-z-]+)?\s*:/i.test(text)) problems.push(NO_TRANSITION);
  for (const m of text.matchAll(/@keyframes\s+([^\s{]+)\s*\{/gi)) {
    let depth = 1, i = m.index + m[0].length;
    const start = i;
    for (; i < text.length && depth > 0; i++) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; }
    const body = text.slice(start, i - 1);
    for (const d of body.matchAll(/([a-z-]+)\s*:/gi)) {
      const prop = d[1].toLowerCase();
      if (KEYFRAME_PLACING.has(prop)) {
        problems.push(`@keyframes ${m[1]}: ${prop} would place the clip — keyframes move a picture with translate (px, vw, vh), scale and rotate, on top of its box.`);
        break;
      }
    }
  }
  return problems;
}

/**
 * The `@keyframes` blocks of a film's CSS: each one's name, its body (what is between its braces) and where the whole
 * block is in `css`.
 * @param {string} css
 */
export function keyframeBlocks(css) {
  const out = [];
  for (const m of css.matchAll(/@keyframes\s+([^\s{]+)\s*\{/gi)) {
    let depth = 1, i = m.index + m[0].length;
    const open = i;
    for (; i < css.length && depth > 0; i++) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; }
    out.push({ name: m[1], body: css.slice(open, i - 1).trim(), start: m.index, end: i });
  }
  return out;
}
/** A keyframes block as the film writes it. */
const keyframesText = (/** @type {string} */ name, /** @type {string} */ body) => `@keyframes ${name} { ${body} }`;
/** A keyframes name: one CSS identifier. */
const KEYFRAMES_NAME = /^-?[A-Za-z_][\w-]*$/;
/** A clip's attributes, each with what it says. */
/** What a clip may say: SPEC.md §1 and the film skill (plugins/film/skills/film) name each, as tested (plugins/film/lib/film-skill.test.mjs). */
export const CLIP_ATTRIBUTES = new Set(['id', 'src', 'at', 'disabled', 'speed', 'speed-curve', 'reverse', 'volume', 'muted', 'size', 'class', 'style', 'overrides']);

/** What one kind of clip does not take, and why. */
const NO_SOUND = 'has no sound: a sound is a clip of its own, an <audio> (or a <video>\'s own sound)';
const PAGE_ONLY = 'size is the px a web page is laid out at: a file has its own size.';
const NOT_OF_KIND = {
  page: { volume: `a page ${NO_SOUND}.`, muted: `a page ${NO_SOUND}.`, 'speed-curve': 'a speed curve is for footage, a video or a sound: a page moves by its own frame(t), and takes one speed.' },
  video: { size: PAGE_ONLY },
  still: { volume: `a still ${NO_SOUND}.`, muted: `a still ${NO_SOUND}.`, speed: 'a still has no speed: it holds for as long as its #t=0,length.', 'speed-curve': 'a still has no speed: it holds for as long as its #t=0,length.', size: PAGE_ONLY },
  sound: { style: 'a sound has no look: it is heard, not seen.', size: PAGE_ONLY },
};

/**
 * What an agent writes from elsewhere (other editors' and video formats, web pages), answered with what it is here.
 */
const ATTRIBUTE_HINTS = {
  time: 'the part of the file goes on src as a media fragment: src="a.mp4#t=2,6" (its seconds 2 to 6)',
  start: 'at="…" (the film second it starts at)',
  'data-start': 'at="…" (the film second it starts at)',
  offset: 'at="…" (the film second it starts at)',
  duration: 'src="…#t=start,end" (which seconds of the file it plays; a still, or a page without a duration: #t=0,length)',
  'data-duration': 'src="…#t=start,end" (which seconds of the file it plays; a still, or a page without a duration: #t=0,length)',
  end: 'src="…#t=start,end" (which seconds of the file it plays)',
  'data-track-index': 'nothing: a clip\'s track is the <section> it is in (the first section is on top)',
  track: 'nothing: a clip\'s track is the <section> it is in (the first section is on top)',
  width: 'style="width: …px" (stage px)',
  height: 'style="height: …px" (stage px)',
  rate: 'speed="…"',
  playbackrate: 'speed="…"',
  'speed-ramp': 'speed-curve="2 1, 3.4 5, 6 1" (seconds of the file, and the speed at each)',
  gain: 'volume="…" (1 is the file\'s own level, 0 silent)',
  autoplay: 'nothing: the film plays its clips itself',
  controls: 'nothing: the film plays its clips itself',
  loop: 'nothing: the film plays its clips itself; a clip plays its part of the file once',
  playsinline: 'nothing: the film plays its clips itself',
  preload: 'nothing: the film loads its clips itself',
  loading: 'nothing: the film loads its clips itself',
  poster: 'nothing: a video shows its own frames',
  frameborder: 'nothing: a page clip has no border',
  scrolling: 'nothing: a page clip never scrolls',
  allow: 'nothing',
  allowfullscreen: 'nothing',
};

/** What a page's head holds; any other element begins the body. */
const HEAD_TAGS = new Set(['html', 'head', 'meta', 'link', 'style', 'title', 'base', 'script', 'noscript']);
const VOID_TAGS = new Set(['img', 'meta', 'link', 'br', 'hr', 'base', 'input', 'source', 'track', 'col', 'area', 'embed', 'param', 'wbr']);
/** Elements whose content is text up to their end tag, not markup. */
const RAW_TEXT = new Set(['script', 'style', 'iframe', 'textarea', 'title', 'xmp', 'noembed', 'noframes', 'noscript']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

/** A numeric reference as HTML reads it: 0, a surrogate or beyond 0x10FFFF is U+FFFD, never a throw. */
const codePoint = (e) => {
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\uFFFD';
};
const decode = (v) => v.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
  if (e[0] === '#') return codePoint(e);
  return ENTITIES[e.toLowerCase()] ?? all;
});
const escapeAttr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;');

/**
 * The markup of an HTML text, as a list: start tags (with their attributes, in order), end tags, comments and text,
 * each with where it is. The content of an element of RAW_TEXT is one text. Enough of HTML for a film's file: tags,
 * quoted and bare attribute values, comments, a doctype.
 */
function markup(text) {
  const out = [];
  let i = 0;
  const textUpTo = (end) => { if (end > i) out.push({ type: 'text', start: i, end, text: text.slice(i, end) }); i = end; };
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) { textUpTo(text.length); break; }
    textUpTo(lt);
    if (text.startsWith('<!--', i)) {
      const close = text.indexOf('-->', i + 4);
      const end = close < 0 ? text.length : close + 3;
      out.push({ type: 'comment', start: i, end });
      i = end;
      continue;
    }
    if (text[i + 1] === '!' || text[i + 1] === '?') {
      const end = text.indexOf('>', i) < 0 ? text.length : text.indexOf('>', i) + 1;
      out.push({ type: 'doctype', start: i, end });
      i = end;
      continue;
    }
    const tag = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)/.exec(text.slice(i, i + 64));
    if (!tag) { textUpTo(i + 1); continue; }
    const closing = tag[1] === '/';
    const name = tag[2].toLowerCase();
    let j = i + tag[0].length;
    const attrs = [];
    let selfClosing = false;
    for (;;) {
      while (j < text.length && /\s/.test(text[j])) j++;
      if (j >= text.length) break;
      if (text[j] === '>') { j++; break; }
      if (text.startsWith('/>', j)) { selfClosing = true; j += 2; break; }
      if (text[j] === '/') { j++; continue; }
      const at = /^[^\s"'>\/=]+/.exec(text.slice(j, j + 256));
      if (!at) { j++; continue; }
      const attr = { name: at[0].toLowerCase(), value: '', start: j, end: j + at[0].length, bare: true };
      j += at[0].length;
      let k = j;
      while (k < text.length && /\s/.test(text[k])) k++;
      if (text[k] === '=') {
        k++;
        while (k < text.length && /\s/.test(text[k])) k++;
        const q = text[k];
        if (q === '"' || q === "'") {
          const close = text.indexOf(q, k + 1);
          const stop = close < 0 ? text.length : close;
          attr.valueStart = k + 1;
          attr.valueEnd = stop;
          attr.value = decode(text.slice(k + 1, stop));
          j = Math.min(text.length, stop + 1);
        } else {
          const bare = /^[^\s>]*/.exec(text.slice(k))[0];
          attr.valueStart = k;
          attr.valueEnd = k + bare.length;
          attr.value = decode(bare);
          j = k + bare.length;
        }
        attr.bare = false;
        attr.end = j;
      }
      attrs.push(attr);
    }
    out.push({ type: closing ? 'close' : 'open', name, attrs, start: i, end: j, selfClosing });
    i = j;
    if (!closing && RAW_TEXT.has(name)) {
      const close = new RegExp(`</${name}\\s*>`, 'i').exec(text.slice(i));
      const end = close ? i + close.index : text.length;
      if (end > i) out.push({ type: 'text', start: i, end, text: text.slice(i, end), raw: true });
      i = end;
      if (close) { out.push({ type: 'close', name, attrs: [], start: end, end: end + close[0].length }); i = end + close[0].length; }
    }
  }
  return out;
}

/**
 * Rewrite the raw resource attributes and CSS of a film in document order. Preserve the rest byte for byte,
 * including timestamps, track labels and page overrides (whose URLs resolve against the embedded page).
 */
export function rewriteFilmResources(text, url, css) {
  const marks = markup(text);
  let out = '', cursor = 0;
  const replace = (start, end, edit) => {
    out += text.slice(cursor, start) + edit(text.slice(start, end));
    cursor = end;
  };
  for (const [i, mark] of marks.entries()) {
    if (mark.type !== 'open') continue;
    for (const attr of mark.attrs) {
      if (attr.bare) continue;
      if (attr.name === 'style') replace(attr.valueStart, attr.valueEnd, css);
      else if (['src', 'poster', 'href'].includes(attr.name)) replace(attr.valueStart, attr.valueEnd, url);
      else if (attr.name === 'overrides' && attr.value.includes('audioRepair')) {
        let overrides;
        try { overrides = JSON.parse(attr.value); } catch { continue; }
        const own = Array.isArray(overrides) && overrides.find(o => o?.at === undefined && isAudioRepair(o?.audioRepair));
        if (!own) continue;
        for (const k of ['src', 'source']) own.audioRepair[k] = srcPath(url(srcHref(own.audioRepair[k])));
        const json = JSON.stringify(overrides);
        replace(attr.valueStart, attr.valueEnd, () => text[attr.valueStart - 1] === '"'
          ? escapeAttr(json) : json.replace(/&/g, '&amp;').replace(/'/g, '&#39;'));
      }
    }
    const inner = marks[i + 1];
    if (mark.name === 'style' && inner?.raw) replace(inner.start, inner.end, css);
  }
  return out + text.slice(cursor);
}

/**
 * The line a place in `text` is on, from 1: the text's line breaks found once (on the first place asked), each place
 * looked up among them. Counted again from the start for each place, a film of hundreds of clips took seconds to read.
 */
function lineFinder(text) {
  /** @type {number[] | null} */
  let breaks = null;
  return (/** @type {number} */ at) => {
    if (!breaks) { breaks = []; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) breaks.push(i); }
    let lo = 0, hi = breaks.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (breaks[mid] < at) lo = mid + 1; else hi = mid; }
    return lo + 1;
  };
}

/** Seconds as a media fragment writes them: plain seconds, `mm:ss` or `hh:mm:ss`, each with a fraction. */
function fragmentSeconds(v) {
  const s = v.replace(/^npt:/, '').trim();
  if (s === '') return 0;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(s);
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
}

/** A style attribute's declarations, in order: `[property, value]`, the property in lower case. */
export function declarations(style) {
  const out = [];
  let depth = 0, quote = '', from = 0;
  const take = (to) => {
    const part = style.slice(from, to);
    const colon = part.indexOf(':');
    if (colon > 0) out.push([part.slice(0, colon).trim().toLowerCase(), part.slice(colon + 1).trim()]);
    else if (part.trim()) out.push([part.trim().toLowerCase(), '']);
  };
  for (let i = 0; i < style.length; i++) {
    const ch = style[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) { take(i); from = i + 1; }
  }
  take(style.length);
  return out;
}

/**
 * The LUT files a video clip's picture is graded by, in the order they apply: its style's `--of-lut`, one or more
 * `url(…)` naming color transform files (`.ctf`, `.clf`, `.cube`) from the film's folder, as written (SPEC.md). None for another kind of clip, or none
 * written. The host grades the picture before the clip's CSS (seekable.mjs); a browser alone shows it as it is.
 * @param {{ src?: unknown, sound?: unknown, style?: unknown } | null | undefined} clip @returns {string[]}
 */
export function lutsOf(clip) {
  return kindOf(clip) === 'video' ? lutUrls(clip?.style) : [];
}

/**
 * How a video clip is steadied (SPEC.md `--of-stabilize`): `strength`, 1–100, and `crop`, whether it is enlarged so no
 * edge moved in shows (its `--of-stabilize-crop`, `auto` unless `none`). Null when it is not, or for another kind of clip.
 * The host steadies its picture in the copy it grades (seekable.mjs); a browser alone shows it as it is.
 * @param {{ src?: unknown, sound?: unknown, style?: unknown } | null | undefined} clip @returns {{ strength: number, crop: boolean } | null}
 */
export function steadyOf(clip) {
  if (kindOf(clip) !== 'video' || typeof clip?.style !== 'string' || !clip.style.includes('--of-stabilize')) return null;
  const all = declarations(clip.style);
  const strength = Math.round(Number(all.findLast(([prop]) => prop === '--of-stabilize')?.[1]));
  if (!(strength >= 1)) return null;
  return { strength: Math.min(100, strength), crop: all.findLast(([prop]) => prop === '--of-stabilize-crop')?.[1]?.trim() !== 'none' };
}

/** A curve's own speeds, brought to the average the clip plays at (clipSpan); none for a clip of one speed.
 * @param {{ speed?: number, speedCurve?: [number, number][], time?: number[] }} clip @returns {[number, number][] | undefined} */
const curveSpeeds = (clip) => {
  const { time = [], speedCurve: points } = clip;
  const k = points && time.length === 2 && time[1] > time[0] ? clipSpeed(clip) / curveAverage(points, time[0], time[1]) : 1;
  return points?.map(([s, v]) => /** @type {[number, number]} */ ([s, Math.max(0.01, Number((v * k).toFixed(3)))]));
};

/**
 * What is done to a video clip's picture before its grade, in the copy the host makes of it (seekable.mjs, treat.mjs):
 * steadied (steadyOf), its noise taken out (`--of-denoise`, 1–100), a light that flickers evened out (`--of-deflicker:
 * on`), smeared by its motion as an open shutter would (`--of-motion-blur`, 1–100) and, where it plays slower than it
 * was shot, given the frames in between (`--of-slow-motion`: `flow`, worked out by the motion, or `blend`, one fading
 * into the next). How fast it plays is said with the last two, which go by it. Null when nothing is done to it, or for
 * another kind of clip; a browser alone shows the picture as it is.
 * @param {{ src?: unknown, sound?: unknown, style?: unknown, speed?: number, speedCurve?: [number, number][], time?: number[] } | null | undefined} clip
 * @returns {{ steady?: { strength: number, crop: boolean }, denoise?: number, deflicker?: boolean, blur?: number, slow?: 'flow' | 'blend', speed?: number, curve?: [number, number][] } | null}
 */
export function treatOf(clip) {
  if (kindOf(clip) !== 'video' || typeof clip?.style !== 'string' || !/--of-(?:stabilize|denoise|deflicker|motion-blur|slow-motion)\b/.test(clip.style)) return null;
  const all = declarations(clip.style), said = (/** @type {string} */ name) => all.findLast(([prop]) => prop === name)?.[1]?.trim().toLowerCase();
  const amount = (/** @type {string} */ name) => { const n = Math.round(Number(said(name))); return n >= 1 ? Math.min(100, n) : 0; };
  const steady = steadyOf(clip), denoise = amount('--of-denoise'), blur = amount('--of-motion-blur'), way = said('--of-slow-motion');
  const whole = clipSpeed(clip), curve = curveSpeeds(clip);
  const slow = (way === 'flow' || way === 'blend') && clipSlowed(clip) ? way : null;
  if (!steady && !denoise && !blur && !slow && said('--of-deflicker') !== 'on') return null;
  return {
    ...(steady ? { steady } : {}), ...(denoise ? { denoise } : {}), ...(said('--of-deflicker') === 'on' ? { deflicker: true } : {}), ...(blur ? { blur } : {}), ...(slow ? { slow } : {}),
    ...(!blur && !slow ? {} : curve ? { curve } : whole !== 1 ? { speed: whole } : {}),
  };
}

/**
 * Whether any part of a clip plays slower than it was shot, by its speed or by its curve: where frames in between
 * (SPEC.md `--of-slow-motion`) have a place. A hair under 1× is not slower.
 * @param {{ speed?: number, speedCurve?: [number, number][], time?: number[] }} clip
 */
export const clipSlowed = (clip) => (curveSpeeds(clip)?.map(([, v]) => v) ?? [clipSpeed(clip)]).some((v) => v < 0.98);

/** What is done to a picture (treatOf) as a page asks its host for the copy (`__film/graded`), and as the host reads it.
 * @param {ReturnType<typeof treatOf>} treat @returns {[string, string][]} */
export const treatAsk = (treat) => (!treat ? [] : /** @type {[string, string | undefined | false][]} */ ([
  ['steady', treat.steady && String(treat.steady.strength)], ['steady-crop', treat.steady && !treat.steady.crop && 'none'],
  ['denoise', treat.denoise && String(treat.denoise)], ['deflicker', treat.deflicker && 'on'], ['blur', treat.blur && String(treat.blur)], ['slow', treat.slow],
  ['speed', treat.speed && String(treat.speed)], ['curve', treat.curve && treat.curve.map((p) => p.join(' ')).join(',')],
]).filter(/** @returns {p is [string, string]} */ (p) => Boolean(p[1])));
/** @param {{ get(name: string): string | null } | null | undefined} query @returns {ReturnType<typeof treatOf>} */
export function treatAsked(query) {
  const amount = (/** @type {string} */ name) => { const n = Math.round(Number(query?.get(name) ?? 0)); return n >= 1 && n <= 100 ? n : 0; };
  const strength = amount('steady'), denoise = amount('denoise'), blur = amount('blur'), slow = query?.get('slow');
  const speed = Number(query?.get('speed') ?? 1);
  const curve = (query?.get('curve') ?? '').split(',').filter(Boolean).map((p) => /** @type {[number, number]} */ (p.split(' ').map(Number)));
  const drawn = curve.length > 1 && curve.length <= 60 && curve.every((p, i) => p.length === 2 && p.every(Number.isFinite) && p[1] > 0 && (i === 0 || p[0] > curve[i - 1][0]));
  const treat = {
    ...(strength ? { steady: { strength, crop: query?.get('steady-crop') !== 'none' } } : {}), ...(denoise ? { denoise } : {}),
    ...(query?.get('deflicker') === 'on' ? { deflicker: true } : {}), ...(blur ? { blur } : {}), ...(slow === 'flow' || slow === 'blend' ? { slow: /** @type {'flow' | 'blend'} */ (slow) } : {}),
  };
  if (!Object.keys(treat).length) return null;
  return { ...treat, ...(!treat.blur && !treat.slow ? {} : drawn ? { curve } : speed > 0 && speed <= SPEED_MAX && speed !== 1 ? { speed } : {}) };
}

/** The ways `--of-flip` says: across (`x`), down (`y`); null: neither. @param {string | undefined} value @returns {{ x: boolean, y: boolean } | null} */
export function flipWays(value) {
  const words = (value ?? '').trim().toLowerCase().split(/\s+/);
  const x = words.includes('x'), y = words.includes('y');
  return x || y ? { x, y } : null;
}
/** Whether a picture is turned over (SPEC.md `--of-flip`), and which ways; null when it is not. @param {unknown} style */
export function flipOf(style) {
  if (typeof style !== 'string' || !style.includes('--of-flip')) return null;
  return flipWays(declarations(style).findLast(([prop]) => prop === '--of-flip')?.[1]);
}

/**
 * What `--of-fill` says the stage behind a picture is filled with: the picture itself blurred, how strongly (0–100;
 * `blur` alone is 50), or a color, as written; null: nothing.
 * @param {string | undefined} value @returns {{ blur: number } | { color: string } | null}
 */
export function stageFill(value) {
  const v = (value ?? '').trim();
  if (!v || v === 'none') return null;
  const blur = /^blur(?:\s+(\d+(?:\.\d+)?|\.\d+))?$/i.exec(v);
  return blur ? { blur: Math.min(100, blur[1] == null ? 50 : Number(blur[1])) } : { color: v };
}

/**
 * The files a page or a still clip is graded by (SPEC.md `--of-lut`), in order as written; none for any other clip.
 * The browser draws its grade (color/page-grade.mjs). @param {{ src?: unknown, sound?: unknown, style?: unknown } | null | undefined} clip
 */
export function pictureLutsOf(clip) {
  const kind = kindOf(clip);
  return kind === 'page' || kind === 'still' ? lutUrls(clip?.style) : [];
}

/** The `url()`s of a style's `--of-lut`. @param {unknown} style @returns {string[]} */
function lutUrls(style) {
  if (typeof style !== 'string' || !style.includes('--of-lut')) return [];
  const value = declarations(style).findLast(([prop]) => prop === '--of-lut')?.[1] ?? '';
  return [...value.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]*))\s*\)/gi)].map((m) => (m[1] ?? m[2] ?? m[3]).trim()).filter(Boolean);
}

/** A number of `unit` (`56px`, `12deg`; a bare 0 too), or NaN. */
const amount = (v, unit) => { const m = new RegExp(`^(-?\\d+(?:\\.\\d+)?|-?\\.\\d+)${unit}$`).exec(v.trim()); return m ? Number(m[1]) : v.trim() === '0' ? 0 : NaN; };

/** How an element is called in a problem: its tag, with its id or its file. */
function named(tag) {
  const id = tag.attrs.find((a) => a.name === 'id')?.value;
  const src = tag.attrs.find((a) => a.name === 'src')?.value;
  return `<${tag.name}${id ? ` id="${id}"` : src ? ` src="${src}"` : ''}>`;
}

/** One clip's element as the value's clip (unchecked: readFilm checks it), or null with what is wrong said. */
function clipOfTag(tag, where, problems) {
  const kind = KIND_OF_TAG[tag.name];
  const raw = {};
  const attrs = {};
  const before = problems.length;
  let muted = false;
  for (const a of tag.attrs) {
    const { name, value } = a;
    /* a sound's class names it, nothing more: it has no look */
    if (kind === 'sound' && name === 'class') { if (value.trim()) attrs.class = value; continue; }
    if (NOT_OF_KIND[kind]?.[name]) { problems.push(`${where}: ${NOT_OF_KIND[kind][name]}`); continue; }
    if (!CLIP_ATTRIBUTES.has(name)) {
      const hint = ATTRIBUTE_HINTS[name];
      if (!hint && KEPT_ATTRIBUTE.test(name)) { attrs[name] = value; continue; }
      problems.push(`${where}: ${name} is not an attribute of a clip${hint ? ` → ${hint}` : ' (a clip takes id, src, at, speed, volume, muted, class and style)'}.`);
      continue;
    }
    if (name === 'id') { if (value) raw.id = value; }
    else if (name === 'src') {
      const hash = value.indexOf('#');
      raw.src = srcPath(hash < 0 ? value : value.slice(0, hash));
      if (hash >= 0) {
        /* Media Fragments, joined by &: `t=` which seconds of the file it plays, `track=` which of its sounds */
        const parts = value.slice(hash + 1).split('&');
        const time = parts.filter((p) => p.startsWith('t='));
        const track = parts.filter((p) => p.startsWith('track='));
        const m = time.length === 1 ? /^t=([^,]*)(?:,(.*))?$/.exec(time[0]) : null;
        // Fixed-scale decimal writers may serialize a zero in-point as 0E-10.
        const scaledZero = macFrameCuts && m && /^0(?:\.0+)?[eE]-\d+$/.test(m[1]) && (kind === 'video' || kind === 'sound')
          && validCutRate(tag.attrs.findLast((a) => a.name === 'data-openfilm-frame-cut')?.value);
        const from = scaledZero ? 0 : m ? fragmentSeconds(m[1]) : NaN;
        const to = m && m[2] !== undefined ? fragmentSeconds(m[2]) : undefined;
        const n = track.length === 1 ? /^track=(\d{1,3})$/.exec(track[0]) : null;
        const known = time.length + track.length === parts.length && time.length <= 1 && track.length <= 1;
        if (!known || (time.length && (!m || !Number.isFinite(from) || (to !== undefined && !Number.isFinite(to))))) {
          problems.push(`${where}: src's fragment says which seconds of the file it plays, like src="a.mp4#t=2,6" (2 s to 6 s) or "#t=2" (2 s to the end) — "${value.slice(hash)}" is not that.${m || n ? '' : ' A # in the file\'s name is written %23.'}`);
        } else if (track.length && (!n || Number(n[1]) < 1 || Number(n[1]) > STREAMS_MAX)) {
          problems.push(`${where}: #track= names which of the file's sounds it plays, by its number from 1 to ${STREAMS_MAX} (#track=2 its second) — "${track[0]}" is not that.`);
        } else if (track.length && kind !== 'sound') {
          problems.push(`${where}: a ${kind === 'page' ? 'web page' : kind}'s own sound is its file's first: another of its sounds is a clip of its own, <audio src="${srcHref(raw.src)}#${track[0]}">.`);
        } else {
          if (to !== undefined) raw.time = [from, to];
          else if (m && from > 0) raw.time = [from];
          if (n && Number(n[1]) > 1) raw.stream = Number(n[1]);
        }
      }
    } else if (name === 'class') { if (value.trim()) raw.class = value.trim().split(/\s+/).join(' '); }
    else if (name === 'size') {
      const m = /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/i.exec(value);
      if (!m) problems.push(`${where}: size is the px the page is laid out at, width x height, like size="1920x1080" — "${value}" is not.`);
      else raw.size = { w: Number(m[1]), h: Number(m[2]) };
    }
    else if (name === 'muted') muted = true;
    else if (name === 'disabled') raw.disabled = true;
    else if (name === 'reverse') {
      if (kind !== 'video' && kind !== 'sound') problems.push(`${where}: reverse applies to videos only.`);
      else if (value && value.toLowerCase() !== 'reverse') problems.push(`${where}: write reverse as a boolean attribute, or omit it.`);
      else raw.reverse = true;
    }
    else if (name === 'speed-curve') {
      const points = curveOfText(value);
      if (!points) problems.push(`${where}: speed-curve is points of a second of the file and the speed there, like speed-curve="2 1, 3.4 5, 6 1" — "${value}" is not.`);
      else raw.speedCurve = points;
    }
    else if (name === 'overrides') {
      try { raw.overrides = JSON.parse(value); }
      catch { problems.push(`${where}: overrides is Studio's list of the person's changes, as JSON — it does not read as JSON.`); }
    } else if (name === 'style') {
      const rest = [];
      for (const [prop, v] of declarations(value)) {
        if (BOX_OF_PROP[prop]) {
          const n = amount(v, prop === 'rotate' ? 'deg' : 'px');
          if (!Number.isFinite(n)) problems.push(`${where}: ${prop} is ${prop === 'rotate' ? 'degrees, like rotate: 8deg' : 'stage px, like ' + prop + ': 120px'} — "${v}" is not.`);
          else (raw.box ??= {})[BOX_OF_PROP[prop]] = n;
        } else if (PLACING.has(prop)) {
          const hint = prop === 'scale' || prop === 'translate'
            ? ` For motion, put ${prop} in @keyframes and reference it with animation on the clip.` : '';
          problems.push(`${where}: ${prop} would move the clip — a picture is placed by left, top, width, height and rotate in its style.${hint}`);
        } else if (TRANSITION.test(prop)) {
          problems.push(`${where}: ${NO_TRANSITION}`);
        } else rest.push(`${prop}: ${v}`);
      }
      if (rest.length) raw.style = rest.join('; ');
    } else {
      /* at, speed, volume: numbers */
      const n = value.trim() === '' ? NaN : Number(value);
      if (!Number.isFinite(n)) problems.push(`${where}: ${name} is a number${name === 'at' ? ' of seconds (the film second it starts at)' : ''} — "${value}" is not.`);
      else raw[name] = n;
    }
  }
  if (raw.box) raw.box = { x: raw.box.x ?? 0, y: raw.box.y ?? 0, ...raw.box };
  if (muted) raw.volume = 0;
  if (Object.keys(attrs).length) raw.attrs = attrs;
  /* an <audio> of a video file is that video's sound alone (its picture, if used, is a <video> clip of its own) */
  if (kind === 'sound' && clipKind(raw.src) === 'video') raw.sound = true;
  // Report this alongside other markup errors, even when those prevent readFilm from checking the value.
  else if (kind === 'sound' && raw.reverse && clipKind(raw.src) === 'sound') problems.push(`${where}: ${REVERSE_SOUND_HINT}`);
  if (typeof raw.src !== 'string' || !raw.src) problems.push(`${where}: a clip needs src, its file (relative to ${FILM_FILE}).`);
  else if (clipKind(raw.src) !== kind && !raw.sound) {
    const is = clipKind(raw.src);
    problems.push(`${where}: "${raw.src}" is ${is ? `a ${is === 'page' ? 'web page' : is}, a clip of <${TAG_OF_KIND[is]}>` : 'no clip a film plays (a web page, a video, a picture or a sound)'} — <${tag.name}> is for ${kind === 'page' ? 'a web page (.html)' : `a ${kind}`}.`);
  }
  return problems.length > before ? null : raw;
}

/**
 * Read a film.html: the value it says (clips named, see readFilm), checked, or every problem in it, each with the
 * line it is on. `layout` is where each part of the value is in the text, for filmHtml to write over.
 * @param {string} text @param {Map<string, number>} [sourceStarts] source trim starts as written, keyed by the validated clip IDs
 */
export function readFilmFile(text, sourceStarts) {
  const marks = markup(text);
  const problems = [];
  const lineAt = lineFinder(text);
  const at = (m) => `${FILM_FILE}:${lineAt(m.start)}`;
  let stage;
  let bodyStart = -1;
  let viewport = null;
  let colorTag = null, colorLayers, bodyTagStart;
  /* its CSS: where each <style>'s text is, the keyframes in it, where the head ends */
  const styles = [];
  /** @type {Record<string, string>} */
  const keyframes = {};
  /** @type {Record<string, { start: number, end: number }>} */
  const keyframesAt = {};
  let headEnd = -1;
  let i = 0;
  /* the head: anything a page's head holds, but no script (a film is not code: code is a page's), and the stage */
  for (; i < marks.length; i++) {
    const m = marks[i];
    if (m.type === 'close' && m.name === 'head') headEnd = m.start;
    if (m.type === 'open' && m.name === 'body') { bodyTagStart = m.start; bodyStart = m.end; i++; break; }
    /* an element of the body begins it, <body> written or not (as a browser reads it) */
    if (m.type === 'open' && !HEAD_TAGS.has(m.name)) { bodyStart = m.start; break; }
    if (m.type === 'text' && !m.raw && m.text.trim()) { bodyStart = m.start; break; }
    if (m.type !== 'open') continue;
    if (m.name === 'script') problems.push(`${at(m)}: a film runs no script — code goes in a web page of its own, a clip (<iframe src="title.html">); a clip moves by CSS animation.`);
    if (m.name === 'style') {
      const inner = marks[i + 1]?.raw ? marks[i + 1] : null;
      for (const p of filmCssProblems(inner ? inner.text : '')) problems.push(`${at(m)}: ${p}`);
      if (inner) {
        styles.push({ start: inner.start, end: inner.end });
        for (const k of keyframeBlocks(inner.text)) { keyframes[k.name] = k.body; keyframesAt[k.name] = { start: inner.start + k.start, end: inner.start + k.end }; }
      }
    }
    if (m.name === 'base') problems.push(`${at(m)}: a film has no <base>: its clips' files are relative to ${FILM_FILE}.`);
    if (m.name === 'meta' && m.attrs.find((a) => a.name === 'name')?.value.toLowerCase() === 'openfilm-color-layers') {
      if (colorTag) problems.push(`${at(m)}: only one openfilm-color-layers entry is allowed.`);
      colorTag = { start: m.start, end: m.end };
      try { colorLayers = JSON.parse(m.attrs.find((a) => a.name === 'content')?.value ?? ''); }
      catch { problems.push(`${at(m)}: openfilm-color-layers needs JSON.`); }
    }
    if (m.name === 'meta' && m.attrs.find((a) => a.name === 'name')?.value.toLowerCase() === 'viewport') {
      viewport = m;
      const content = m.attrs.find((a) => a.name === 'content')?.value ?? '';
      const w = Number(/(?:^|[,;\s])width\s*=\s*(\d+)/i.exec(content)?.[1]);
      const h = Number(/(?:^|[,;\s])height\s*=\s*(\d+)/i.exec(content)?.[1]);
      if (!(w > 0 && h > 0)) problems.push(`${at(m)}: the viewport is the film's frame, in px: <meta name="viewport" content="width=1920, height=1080">.`);
      else stage = { w, h };
    }
  }
  if (bodyStart < 0) bodyStart = text.length;
  /* the body: tracks, each a <section> of clips */
  const tracks = [];
  const lines = [];
  const layout = { bodyStart, bodyEnd: text.length, colorTag, colorAt: headEnd >= 0 ? headEnd : bodyTagStart ?? bodyStart, viewport: viewport ? { start: viewport.start, end: viewport.end } : null, styles, keyframesAt, headEnd, tracks: [], tail: [] };
  let track = null;
  let pending = [];
  /** Where an element that has no place here ends (said once: its content and end tag are passed over with it). */
  const past = (from) => {
    const m = marks[from];
    if (m.type !== 'open' || VOID_TAGS.has(m.name) || m.selfClosing) return from;
    for (let j = from + 1, depth = 1; j < marks.length; j++) {
      if (marks[j].name !== m.name) continue;
      depth += marks[j].type === 'open' ? 1 : marks[j].type === 'close' ? -1 : 0;
      if (!depth) return j;
    }
    return marks.length;
  };
  const stray = (m) => m.type === 'open' && m.name === 'script' ? 'a film runs no script — code goes in a web page of its own, a clip (<iframe src="title.html">); a clip moves by CSS animation.'
    : m.type === 'open' && (m.name === 'style' || m.name === 'link') ? 'styles go in <head>.'
      : `<${m.type === 'close' ? '/' : ''}${m.name}> — a film's body is its tracks, each a <section> of clips (<iframe>, <video>, <img>, <audio>); anything else on screen is a web page of its own, a clip.`;
  for (; i < marks.length; i++) {
    const m = marks[i];
    if (m.type === 'comment') { pending.push(m); continue; }
    if (m.type === 'text') {
      if (m.text.trim()) problems.push(`${at(m)}: text "${m.text.trim().slice(0, 40)}" is outside any clip — words on screen are a web page of their own, a clip (<iframe src="title.html">).`);
      continue;
    }
    if (m.type === 'close' && (m.name === 'body' || m.name === 'html')) { layout.bodyEnd = m.start; break; }
    if (!track) {
      if (m.type === 'open' && m.name === 'section') {
        const raw = { clips: [] };
        for (const a of m.attrs) {
          if (TRACK_FLAGS.includes(a.name)) raw[a.name] = true;
          else if (KEPT_TRACK_ATTRIBUTE.test(a.name)) (raw.attrs ??= {})[a.name] = a.value;
          else problems.push(`${at(m)}: ${a.name} is not an attribute of a track — a <section> takes hidden, muted and locked (and id, class, title, data-*, aria-*, which say nothing to the film).`);
        }
        track = { raw, open: m, lead: pending, clips: [] };
        pending = [];
        continue;
      }
      problems.push(m.type === 'open' && KIND_OF_TAG[m.name]
        ? `${at(m)}: ${named(m)} is outside any track — every clip is in a <section>, a track (the first section is on top).`
        : `${at(m)}: ${stray(m)}`);
      i = past(i);
      continue;
    }
    if (m.type === 'close' && m.name === 'section') {
      track.close = m;
      track.tail = pending;
      pending = [];
      tracks.push(track.raw);
      lines.push({ line: lineAt(track.open.start), clips: track.clips.map((c) => c.line) });
      layout.tracks.push({ open: track.open, close: m, lead: track.lead, tail: track.tail, clips: track.clips.map((c) => c.at) });
      track = null;
      continue;
    }
    if (m.type === 'open' && m.name === 'track') {
      /* a caption track: its one <track> (SPEC §1 Captions); readFilm says what is wrong with it */
      const raw = {};
      for (const a of m.attrs) raw[a.name] = a.name === 'src' ? srcPath(a.value) : a.value;
      if (track.raw.captions) problems.push(`${at(m)}: a caption track holds one <track>.`);
      else track.raw.captions = raw;
      pending = [];
      continue;
    }
    if (m.type === 'open' && KIND_OF_TAG[m.name]) {
      const where = `${at(m)}: ${named(m)}`;
      let end = m.end;
      if (!VOID_TAGS.has(m.name) && !m.selfClosing) {
        /* <video>, <audio>, <iframe>: nothing inside, up to their end tag */
        let j = i + 1;
        while (j < marks.length && !(marks[j].type === 'close' && marks[j].name === m.name)) j++;
        if (j >= marks.length) { problems.push(`${where} has no </${m.name}>.`); break; }
        const inside = marks.slice(i + 1, j).find((n) => n.type !== 'comment' && !(n.type === 'text' && !n.text.trim()));
        if (inside) {
          problems.push(`${at(inside)}: ${named(m)} holds nothing: ${inside.name === 'source' ? 'its file is its own src' : inside.name === 'track' ? 'its words are a WebVTT beside its file (a.mp4 → a.vtt)' : 'a clip is its file'}.`);
        }
        end = marks[j].end;
        i = j;
      } else if (m.name === 'img') {
        // An img is void. Tolerate one redundant end tag directly after it, outside the
        // clip's source range so the next edit writes the ordinary <img> spelling.
        let j = i + 1;
        if (marks[j]?.type === 'text' && !marks[j].text.trim()) j++;
        const close = marks[j];
        if (close?.type === 'close' && close.name === 'img' && /^<\/img\s*>$/i.test(text.slice(close.start, close.end))) i = j;
      }
      const raw = clipOfTag(m, where, problems);
      if (raw) {
        track.raw.clips.push(raw);
        track.clips.push({ line: lineAt(m.start), at: { start: m.start, end, lead: pending, named: Boolean(raw.id) } });
      }
      pending = [];
      continue;
    }
    if (m.type === 'close' && m.name === 'img') {
      problems.push(`${at(m)}: stray </img>. An <img> clip needs no closing tag.`);
      continue;
    }
    problems.push(`${at(m)}: ${m.type === 'open' && (m.name === 'script' || m.name === 'style') ? stray(m) : `<${m.type === 'close' ? '/' : ''}${m.name}> in a track — a track holds clips: <iframe> (a web page), <video>, <img> (a still) and <audio> (a sound).`}`);
    i = past(i);
  }
  if (track) problems.push(`${at(track.open)}: this <section> has no </section>.`);
  layout.tail = pending;
  const value = { stage: stage ?? { ...DEFAULT_STAGE }, tracks, ...(colorTag ? { colorLayers } : {}), ...(Object.keys(keyframes).length ? { keyframes } : {}) };
  if (problems.length) return { value: null, doc: null, problems, layout: null };
  // A physical media render can sample on the source clock before the editor rounds unmarked trims to milliseconds.
  const written = sourceStarts && tracks.flatMap((track) => track.clips.filter((clip) => clip.time?.length).map((clip) => [clip, clip.time[0]]));
  const read = readFilm(value);
  if (read.doc && written) for (const [clip, start] of written) sourceStarts.set(clip.id, start);
  /* the value's places (tracks[1].clips[0]) said as the file's lines */
  const said = read.problems.map((p) => p.replace(/\btracks\[(\d+)\](?:\.clips\[(\d+)\])?(?: "[^"]*")?/g, (all, t, c) => {
    const place = lines[Number(t)];
    if (!place) return all;
    return c === undefined ? `${FILM_FILE}:${place.line} <section>` : `${FILM_FILE}:${place.clips[Number(c)]}`;
  }));
  return { value: read.doc ? value : null, doc: read.doc, problems: said, layout: read.doc ? layout : null };
}

/** What a film.html in other letters than UTF-8 is refused with. */
export const NOT_UTF8 = `${FILM_FILE} is not in UTF-8: save it as UTF-8 to edit it`;

/**
 * Read film.html from raw bytes only when they are strict UTF-8 and parse as a film. Latin-1 / GBK / UTF-16 bytes are
 * refused with a problem to convert to UTF-8 (`utf8` false), never silently decoded into U+FFFD paths pointing at files
 * that are not there.
 * @param {Uint8Array} bytes
 */
export function readFilmUtf8(bytes) {
  /* ignoreBOM: true keeps a leading UTF-8 BOM in `text` (like fs.readFile 'utf8' always did), so `text` re-encodes to the exact disk bytes for replaceIfStill and revOf(text) matches revOf(bytes) */
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let text;
  try { text = decoder.decode(bytes); }
  catch {
    return { text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes), value: null, doc: null, problems: [NOT_UTF8], utf8: false };
  }
  if (!text.trim()) return { text, value: null, doc: null, problems: [`${FILM_FILE} is empty`], utf8: true };
  const { value, doc, problems } = readFilmFile(text);
  return { text, value: doc ? value : null, doc, problems, utf8: true };
}

/**
 * The part of a film.html that is not its tracks (its head: the stage, the styles, the fonts), as text: a player
 * changes the film in place when only the tracks changed, and loads it again when this did.
 */
export function filmHead(text) {
  const { layout } = readFilmFile(text);
  return layout ? text.slice(0, layout.bodyStart) + text.slice(layout.bodyEnd) : text;
}

/** A clip's element: its attributes in one order, its picture's place first in its style. */
export function clipTag(clip) {
  const kind = kindOf(clip);
  const tag = TAG_OF_KIND[kind];
  const t = clip.time;
  const num = (n) => frameCutRate(clip) ? String(n) : String(Number(n.toFixed(3)));
  const seconds = !frameCutRate(clip) && (kind === 'video' || kind === 'sound') ? (n) => String(explicitMediaFrame(n) ?? num(n)) : num;
  const fragment = [
    ...(t ? [t.length === 2 ? `t=${seconds(t[0])},${seconds(t[1])}` : `t=${seconds(t[0])}`] : []),
    ...(kind === 'sound' && clip.stream > 1 ? [`track=${clip.stream}`] : []),
  ];
  const src = srcHref(clip.src) + (fragment.length ? `#${fragment.join('&')}` : '');
  const parts = [];
  if (clip.id) parts.push(`id="${escapeAttr(clip.id)}"`);
  parts.push(`src="${escapeAttr(src)}"`);
  if (clip.at) parts.push(`at="${num(clip.at)}"`);
  if (clip.disabled) parts.push('disabled');
  if (clip.speed != null && clip.speed !== 1) parts.push(`speed="${clip.speed}"`);
  if (clip.speedCurve) parts.push(`speed-curve="${curveText(clip.speedCurve)}"`);
  if (clip.reverse) parts.push('reverse');
  if (clip.volume === 0) parts.push('muted');
  else if (clip.volume != null && clip.volume !== 1) parts.push(`volume="${clip.volume}"`);
  if (clip.size) parts.push(`size="${clip.size.w}x${clip.size.h}"`);
  if (clip.class) parts.push(`class="${escapeAttr(clip.class)}"`);
  const b = clip.box;
  const px = (v) => Number(v.toFixed(3));
  const style = [
    /* left and top always: a box at 0, 0 is still a box (without one, a picture has its own place) */
    ...(b ? [`left: ${px(b.x)}px`, `top: ${px(b.y)}px`] : []),
    ...(b?.w != null ? [`width: ${px(b.w)}px`] : []),
    ...(b?.h != null ? [`height: ${px(b.h)}px`] : []),
    ...(b?.r ? [`rotate: ${px(b.r)}deg`] : []),
    ...(clip.style ? [clip.style] : []),
  ];
  if (style.length) parts.push(`style="${escapeAttr(style.join('; '))}"`);
  if (clip.overrides?.length) parts.push(`overrides='${JSON.stringify(clip.overrides).replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'`);
  /* a value with double quotes in it (JSON, as Studio's data-props): in single quotes, as overrides are, so it reads as
     written */
  for (const [k, v] of Object.entries(clip.attrs ?? {})) {
    parts.push(v.includes('"') ? `${k}='${v.replace(/&/g, '&amp;').replace(/'/g, '&#39;')}'` : `${k}="${escapeAttr(v)}"`);
  }
  return `<${tag} ${parts.join(' ')}>${tag === 'img' ? '' : `</${tag}>`}`;
}

/** A caption track's `<track>`: kind, src, then its language and name. */
const captionsTag = (c) => `<track kind="${escapeAttr(c.kind ?? 'captions')}" src="${escapeAttr(srcHref(c.src))}"${c.srclang ? ` srclang="${escapeAttr(c.srclang)}"` : ''}${c.label ? ` label="${escapeAttr(c.label)}"` : ''}>`;
const sectionTag = (track) => `<section${Object.entries(track.attrs ?? {}).map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join('')}${TRACK_FLAGS.filter((f) => track[f]).map((f) => ` ${f}`).join('')}>`;
const viewportTag = (stage) => `<meta name="viewport" content="width=${stage.w}, height=${stage.h}">`;
/** Two values read alike: what a reader makes of them is the same. */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The film.html that says `value`, written over `before` (the file's text as it was): its head stays as it was but
 * for the stage, and in its body every track and clip that did not change keeps its own text and the comments before
 * it; what changed is written anew. The body is laid out one element a line, a track's clips indented.
 */
export function filmHtml(value, before = '') {
  const prev = before ? readFilmFile(before) : null;
  const old = prev?.doc && prev.layout ? { text: before, doc: prev.doc, layout: prev.layout } : null;
  const stage = value.stage ?? DEFAULT_STAGE;
  const piece = (m) => old.text.slice(m.start, m.end);
  const comments = (list, indent) => list.map((c) => `${indent}${piece(c)}\n`).join('');
  /* the old clips by id, with their text: an unchanged one is written as it was */
  const kept = new Map();
  if (old) {
    old.layout.tracks.forEach((t, ti) => t.clips.forEach((place, ci) => {
      const clip = old.doc.tracks[ti]?.clips[ci];
      /* one written without an id gets it written (a name, once given, stays put) */
      if (clip) kept.set(clip.id, { clip, place, named: place.named });
    }));
  }
  const checked = readFilm(structuredClone(value)).doc;
  let body = '\n';
  (value.tracks ?? []).forEach((track, ti) => {
    const was = old?.layout.tracks[ti];
    const wasTrack = old?.doc.tracks[ti];
    body += was ? comments(was.lead, '') : '';
    const sameTrack = wasTrack && TRACK_FLAGS.every((f) => Boolean(wasTrack[f]) === Boolean(track[f])) && same(wasTrack.attrs ?? {}, track.attrs ?? {});
    body += was && sameTrack ? piece(was.open) : sectionTag(track);
    body += '\n';
    if (track.captions) body += `  ${captionsTag(track.captions)}\n`;
    (track.clips ?? []).forEach((clip, ci) => {
      const now = checked?.tracks[ti]?.clips[ci] ?? clip;
      const k = kept.get(now.id);
      if (k) body += comments(k.place.lead, '  ');
      body += `  ${k && k.named && same(k.clip, now) ? old.text.slice(k.place.start, k.place.end) : clipTag(now)}\n`;
    });
    if (was) body += comments(was.tail, '  ');
    body += '</section>\n';
  });
  if (old) body += comments(old.layout.tail, '');
  const keyframes = Object.entries(value.keyframes ?? {});
  const colors = value.colorLayers?.length
    ? `<meta name="openfilm-color-layers" content="${escapeAttr(JSON.stringify(value.colorLayers)).replace(/</g, '&lt;').replace(/>/g, '&gt;')}">` : '';
  if (!old) {
    const css = keyframes.length ? `<style>\n${keyframes.map(([n, b]) => `  ${keyframesText(n, b)}\n`).join('')}</style>\n` : '';
    return `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n${viewportTag(stage)}\n${colors ? colors + '\n' : ''}${css}</head>\n<body>${body}</body>\n</html>\n`;
  }
  let head = old.text.slice(0, old.layout.bodyStart);
  /* what changes in the head, each a stretch of it and what goes there, written from the last back */
  const edits = [];
  if (!same(old.doc.colorLayers ?? [], value.colorLayers ?? [])) {
    const tag = old.layout.colorTag;
    if (tag) edits.push({ ...tag, end: !colors && head[tag.end] === '\n' ? tag.end + 1 : tag.end, text: colors });
    else {
      const at = old.layout.colorAt;
      edits.push({ start: at, end: at, text: `${colors}\n` });
    }
  }
  const sameStage = old.doc.stage.w === stage.w && old.doc.stage.h === stage.h;
  if (!sameStage) {
    const v = old.layout.viewport;
    if (v) edits.push({ start: v.start, end: v.end, text: viewportTag(stage) });
    else {
      const open = /<head\b[^>]*>/i.exec(head) ?? /^\s*<!doctype[^>]*>/i.exec(head);
      const at = open ? open.index + open[0].length : 0;
      edits.push({ start: at, end: at, text: `\n${viewportTag(stage)}` });
    }
  }
  /* the keyframes the value says (none said: the file's as they are): each changed one in its place, each gone taken
     out with its line, each new one at the end of the last <style> (a new one if there is none) */
  if (value.keyframes !== undefined) {
    const was = old.doc.keyframes ?? {};
    const now = value.keyframes ?? {};
    for (const [name, at] of Object.entries(old.layout.keyframesAt)) {
      if (!(name in was)) continue;
      if (!(name in now)) {
        const line = /\n[ \t]*$/.exec(head.slice(0, at.start));
        const end = head[at.end] === '\n' && line ? at.end + 1 : at.end;
        edits.push({ start: line ? line.index + 1 : at.start, end, text: '' });
      } else if (now[name] !== was[name]) edits.push({ start: at.start, end: at.end, text: keyframesText(name, now[name]) });
    }
    const added = Object.entries(now).filter(([name]) => !(name in was));
    if (added.length) {
      const last = old.layout.styles[old.layout.styles.length - 1];
      const lines = added.map(([n, b]) => `  ${keyframesText(n, b)}\n`).join('');
      if (last) {
        const tail = /\s*$/.exec(head.slice(last.start, last.end))?.[0].length ?? 0;
        edits.push({ start: last.end - tail, end: last.end - tail, text: `\n${lines.replace(/\n$/, '')}` });
      } else {
        const at = old.layout.headEnd >= 0 ? old.layout.headEnd : head.length;
        edits.push({ start: at, end: at, text: `<style>\n${lines}</style>\n` });
      }
    }
  }
  for (const e of edits.sort((a, b) => b.start - a.start)) head = head.slice(0, e.start) + e.text + head.slice(e.end);
  return head + body + old.text.slice(old.layout.bodyEnd);
}

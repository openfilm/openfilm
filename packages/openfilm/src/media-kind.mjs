// @ts-check
/**
 * What a media file is, from its name: a web page, a still picture, a video or a sound (`clipKind`, as a film's clips
 * are kinds of these), and a video file that is a sound alone once probing told so. The kernel's, for whatever lists,
 * imports, probes, shares or shows a project's files; the film reads its clips' kinds by the same, and film-doc.mjs
 * gives them as it did.
 */

const STILL_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif', 'gif', 'bmp', 'svg']);

function onMac() {
  const host = /** @type {{ process?: {platform?: string}, navigator?: {platform?: string} }} */ (globalThis);
  return host.process?.platform ? host.process.platform === 'darwin' : /^Mac/.test(host.navigator?.platform ?? '');
}
/** macOS can open the primary picture of these files with ImageIO. The desktop preview and export use its PNG. */
export function macHeic(/** @type {string} */ path) {
  if (!/\.hei[cf]$/i.test(path)) return false;
  return onMac();
}

/** A still picture (it has no length of its own: its clip's `time` is how long it stays). */
export function isStill(/** @type {string} */ src) {
  /* `> 0`: a name with no dot, or a dot file (`.jpg`), is not a picture */
  const dot = src.lastIndexOf('.');
  return dot > 0 && (STILL_EXTENSIONS.has(src.slice(dot + 1).toLowerCase()) || macHeic(src));
}

/** A web page: an .html file (a page clip of a film sets `window.film`, SPEC.md). */
export function isPage(/** @type {string} */ src) {
  return /\.html?$/i.test(src);
}

/* .qta: QuickTime Audio, what Voice Memos keeps a recording in since iOS 26; .caf: Core Audio's, as Apple's apps write */
const SOUND_EXTENSIONS = new Set(['mp3', 'm4a', 'qta', 'wav', 'aac', 'ogg', 'oga', 'opus', 'flac', 'aif', 'aiff', 'aifc', 'caf', 'weba']);
const MAC_CAMERA_EXTENSIONS = new Set(['mts', 'm2ts', 'm2t', 'dv', 'mpg', 'mpeg']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'ogv']);

/** A named audio file, including when the system supplies no MIME type for a drop. */
export function isSoundFile(/** @type {string} */ name) {
  const dot = name.lastIndexOf('.');
  return dot > 0 && SOUND_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/**
 * What a file is, from its name (a clip's `src`): a web page, a video, a still picture or a sound; null when it is none
 * of them.
 * @param {unknown} src @returns {'page' | 'video' | 'still' | 'sound' | null}
 */
export function clipKind(src) {
  if (typeof src !== 'string') return null;
  if (isPage(src)) return 'page';
  if (isStill(src)) return 'still';
  const ext = src.slice(src.lastIndexOf('.') + 1).toLowerCase();
  if (VIDEO_EXTENSIONS.has(ext) || (MAC_CAMERA_EXTENSIONS.has(ext) && onMac())) return 'video';
  if (SOUND_EXTENSIONS.has(ext)) return 'sound';
  return null;
}

/** A file that draws a picture (everything but a sound). @param {unknown} src */
export function hasPicture(src) {
  const kind = clipKind(src);
  return kind != null && kind !== 'sound';
}

/**
 * A video file that is a sound alone: a song kept as an .mp4 (a download that is AAC and nothing else). Its ending says
 * video; probing it found a sound and no picture (a cover picture kept in the file is not one). It is put in a film as
 * what it is, a sound (`sound: true`, an <audio> of the file), and a <video> of it is shown as one: it never draws.
 * `facts`: what probing found, Studio's (`width`) or the host's (`w`), and whether there is a sound (`audio`).
 * @param {unknown} src @param {{ width?: unknown, w?: unknown, audio?: unknown } | null | undefined} facts
 */
export function soundOnly(src, facts) {
  if (clipKind(src) !== 'video' || facts?.audio !== true) return false;
  return !(Number(facts.width ?? facts.w) > 0);
}

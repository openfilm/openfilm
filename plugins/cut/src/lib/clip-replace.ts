/**
 * Replace a clip: another file in its place. The clip keeps its id, its place, its length
 * and its look (box, class, style); the new file plays from its start for that long, at the clip's speed. A file
 * shorter than that makes the clip shorter (`shortMs` says by how much); a still or a page without an end lasts the
 * clip's length. A picture is replaced by a picture (a video, a still, a page), a sound by a sound (a sound file, or a
 * video's own sound).
 */
import { averageSpeed, curveSlid, filmSrcIsPage, filmSrcIsStill, filmSrcKind, localMsOf, type SpeedCurve } from '@openfilm/film/page';
import { type Clip, type PropValue } from '@openfilm/film/page';

export type ReplaceFile = { path: string; kind: string; durationMs?: number; endless?: boolean };

export type ReplacePlan =
  | { edits: { prop: string; value: PropValue }[]; shortMs: number }
  | { error: 'kind' | 'same' | 'short' };

export type ReplaceFamily = 'picture' | 'sound';

/** Less of a file than this is not a clip, ms. */
const SHORTEST_MS = 40;

const isSoundFile = (f: ReplaceFile) => f.kind === 'audio';
/** What can take a clip's place: a picture (a video, a still, a page) or a sound (a sound file, a video's sound). */
export const familyOfClip = (clip: Pick<Clip, 'src' | 'sound'>): ReplaceFamily => (clip.sound || /\.(mp3|m4a|qta|aac|wav|ogg|oga|opus|flac|aif|aiff|aifc|caf|weba)$/i.test(clip.src) ? 'sound' : 'picture');

/** Whether `file` can take the place of `clip`. */
export function canReplace(clip: Pick<Clip, 'src' | 'sound'>, file: ReplaceFile): boolean {
  if (file.path === clip.src) return false;
  if (familyOfClip(clip) === 'sound') return isSoundFile(file) || file.kind === 'video';
  return file.kind === 'video' || file.kind === 'image' || file.kind === 'page' || filmSrcIsPage(file.path);
}

/**
 * The edits that put `file` in `clip`'s place, `durMs` long on the film, played from `fromMs` of the file (the later
 * piece of a shot in pieces). A file that ends before that is too short.
 */
export function replaceClip(clip: Clip, durMs: number, file: ReplaceFile, fromMs = 0): ReplacePlan {
  if (file.path === clip.src) return { error: 'same' };
  if (!canReplace(clip, file)) return { error: 'kind' };
  const sound = familyOfClip(clip) === 'sound';
  const page = filmSrcIsPage(file.path);
  const endless = filmSrcIsStill(file.path) || file.kind === 'image' || (page && (file.endless || !(file.durationMs! > 0)));
  const edits: { prop: string; value: PropValue }[] = [{ prop: 'src', value: file.path }];
  const secs = (ms: number) => Math.round(ms) / 1000;
  let shortMs = 0;
  /* a still and a page have one speed at most */
  const curve = clip.speedCurve as SpeedCurve | undefined;
  if (curve && (endless || page)) edits.push({ prop: 'speedCurve', value: null });
  if (endless && !page) {
    /* a still has no length of its own: it lasts the clip's; it has no speed, and no sound */
    edits.push({ prop: 'time', value: [0, secs(durMs)] }, { prop: 'speed', value: null }, { prop: 'volume', value: null });
  } else if (endless) {
    /* a page without an end lasts the clip's length, at its speed (as many of its seconds as that takes); no sound */
    edits.push({ prop: 'time', value: [secs(fromMs), secs(fromMs + durMs * (clip.speed ?? 1))] }, { prop: 'volume', value: null });
  } else {
    const speed = clip.speed ?? 1;
    const wanted = durMs * speed;
    const has = file.durationMs && file.durationMs > 0 ? file.durationMs - fromMs : wanted;
    if (fromMs > 0 && has <= SHORTEST_MS) return { error: 'short' };
    const plays = Math.min(wanted, has);
    if (curve && !page) {
      /* its speed bends at the same moments of the clip: the curve's points go to where the new file plays them */
      const inMs = (clip.time?.[0] ?? 0) * 1000;
      edits.push({ prop: 'speedCurve', value: curveSlid(curve, fromMs - inMs) });
      if (plays < wanted) {
        const lasts = localMsOf({ startMs: 0, endMs: durMs, inMs, speed, curve }, inMs + plays);
        shortMs = Math.max(0, Math.round(durMs - lasts));
        edits.push({ prop: 'speed', value: averageSpeed(plays, lasts) });
      }
    } else shortMs = Math.max(0, Math.round((wanted - plays) / speed));
    edits.push({ prop: 'time', value: [secs(fromMs), secs(fromMs + plays)] });
    if (page) edits.push({ prop: 'volume', value: null });
  }
  /* a page's tweaks are of that page's elements: another file has none of them. Its fades (the entry without `at`) are
     the clip's own, and stay; its volume over its time and how its sound is changed go where there is no sound */
  if (clip.overrides) {
    const heard = !endless && !page;
    const own = (clip.overrides as readonly { at?: unknown; fade?: unknown }[]).filter((o) => o.at === undefined)
      .flatMap((o) => (heard ? [o] : o.fade ? [{ fade: o.fade }] : []));
    if (JSON.stringify(own) !== JSON.stringify(clip.overrides)) edits.push({ prop: 'overrides', value: own.length ? own as unknown as PropValue : null });
  }
  /* a video file is heard alone through `sound` (a song kept as an .mp4 too, though the pane calls it a sound) */
  if (sound) edits.push({ prop: 'sound', value: filmSrcKind(file.path) === 'video' ? true : null });
  if (clip.reverse && (filmSrcKind(file.path) !== 'video' || file.kind === 'audio')) {
    edits.push({ prop: 'reverse', value: null });
  }
  return { edits, shortMs };
}

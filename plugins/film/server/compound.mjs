// @ts-check
/**
 * Compound clips: clips of the film put into a film of their own (SPEC: a film can be a clip of another), placed
 * where they were as one clip; and one taken apart again, its clips back in the film where it plays them.
 *
 * The film of its own is `parts/<name>/film.html`: its clips' files named from there (`../../assets/a.mp4`), its
 * clips' own keyframes with them. What the film itself becomes is a list of edits (ops.mjs), so it is written, undone
 * and redone like any other edit; only the new film.html is written apart (server.mjs, POST films).
 *
 * Pure (no files, no DOM): Studio works its edits out with it, the server and tests run it as it is.
 */
import { clipIdFor, kindOf, mapClipSources, playedAt, SPEED_MAX, SPEED_MIN } from '../lib/film-doc.mjs';
import { curveClock } from '../lib/speed-curve.mjs';
import { animationsOf, retimedStyle, withAnimations } from '../lib/clip-motion.mjs';
import { beforeMark } from '../lib/text-scan.mjs';

/** @typedef {import('./ops.mjs').FilmValue} FilmValue */
/** @typedef {import('./ops.mjs').Clip} Clip */
/** @typedef {import('./ops.mjs').Op} Op */

/** Where the films of compound clips are kept. */
export const PARTS = 'parts';

/** Where a film's covers are kept (covers.mjs): films of one frame, opened as a compound clip's are. */
export const COVERS = 'covers';

/** Where the project's timelines other than the main one are kept (timelines.mjs): films opened as a compound clip's are. */
export const TIMELINES = 'timelines';

/**
 * Whether a clip's source is a film played in the film (its own folder's film.html, as the film's timeline reads it):
 * a compound clip's, or another timeline of the project (`timelines/<name>/film.html`, `../<name>/film.html`).
 */
export function nestedFilmSrc(/** @type {string | undefined} */ src) {
  const path = beforeMark(src ?? '', '#?');
  return /(^|\/)film\.html$/.test(path) && path.includes('/');
}

/** The editable folder named by a compound clip's source, or null for an ordinary page. */
export function compoundFolder(/** @type {string | undefined} */ src) {
  return /^(parts\/[^/]+)\/film\.html$/.exec(beforeMark(src ?? '', '#'))?.[1] ?? null;
}

/** The inner group, outside partner ID and its expected link. A copy has no partners in the original film.
 * @typedef {[string, string, string]} Peer */
export const COMPOUND_PEERS = 'data-openfilm-compound-peers';

/** An absent record belongs to an older project. Ignore malformed editor metadata.
 * @param {Clip} clip @returns {Peer[] | null} */
function peersOf(clip) {
  const raw = clip.attrs?.[COMPOUND_PEERS];
  if (raw == null) return null;
  try {
    const peers = JSON.parse(raw);
    if (Array.isArray(peers)) return peers.filter(p => Array.isArray(p) && p.length === 3 && p.every(v => typeof v === 'string'));
  } catch {}
  return [];
}

/** A file's path as written in a film, made relative to a film `up` folders below (none: as it is). */
const hasScheme = (/** @type {string} */ src) => /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('/') || src.startsWith('#');

/** `a/b/../c` → `a/c`; a path that climbs past its start keeps its leading `..`. */
function tidy(/** @type {string} */ path) {
  /** @type {string[]} */
  const out = [];
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..' && out.length && out[out.length - 1] !== '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

/** A src as the film in `folder` names it (`assets/a.mp4` → `../../assets/a.mp4`). */
export function srcInto(/** @type {string} */ src, /** @type {string} */ folder) {
  if (hasScheme(src)) return src;
  const up = folder.split('/').filter(Boolean).map(() => '..').join('/');
  return tidy(`${up}/${src}`);
}

/** A src of the film in `folder` as the film around it names it (`../../assets/a.mp4` → `assets/a.mp4`). */
export function srcOutOf(/** @type {string} */ src, /** @type {string} */ folder) {
  if (hasScheme(src)) return src;
  return tidy(`${folder}/${src}`);
}

/** `hidden` and `muted` where any of `tracks` is: what a new track for their clips has. */
const silencedBy = (/** @type {{ hidden?: boolean, muted?: boolean }[]} */ ...tracks) => ({
  ...(tracks.some((track) => track.hidden) ? { hidden: true } : {}),
  ...(tracks.some((track) => track.muted) ? { muted: true } : {}),
});

const animationName = (/** @type {string} */ entry) => entry.split(/\s+/, 1)[0];

/** The @keyframes a clip's style plays, by name. */
export const playedBy = (/** @type {Clip} */ clip) => animationsOf(typeof clip.style === 'string' ? clip.style : undefined)
  .map(animationName);

/**
 * The clips `ids` of the film made one compound clip, its film in `folder` (`parts/<name>`, the clip's id its name).
 * `ends`: where each clip of the film ends, in seconds (the editor knows; a file's own length is not in film.html).
 * Its film has a track for each track the clips were on, in their order, their times from the first one's start;
 * the clip stands on the first of those tracks where they were, on a new track above it when another clip there is in
 * the way, or when that track is hidden or muted and another of them is not. A hidden or muted track's clips stay so:
 * by the track the clip stands on, else by their own in its film. Null when none of them is in the film.
 * @param {FilmValue} value @param {readonly string[]} ids @param {Record<string, number>} ends @param {string} folder
 * @returns {{ film: FilmValue, ops: Op[], at: number, end: number } | null}
 */
export function compoundOf(value, ids, ends, folder) {
  const want = new Set(ids);
  /** @type {{ t: number, clip: Clip }[]} */
  const picked = [];
  value.tracks.forEach((track, t) => track.clips.forEach((clip) => { if (want.has(clip.id)) picked.push({ t, clip }); }));
  if (!picked.length) return null;
  const startOf = (/** @type {Clip} */ c) => (typeof c.at === 'number' ? c.at : 0);
  const at = Math.min(...picked.map((p) => startOf(p.clip)));
  const end = Math.max(...picked.map((p) => ends[p.clip.id] ?? startOf(p.clip)));
  const round = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;

  const tracks = [...new Set(picked.map((p) => p.t))].sort((a, b) => a - b);
  const first = tracks[0], under = value.tracks[first];
  const inTheWay = under.clips.some((c) => !want.has(c.id) && startOf(c) < end && (ends[c.id] ?? startOf(c)) > at);
  /* Keep a shared flag on the parent even when the other flag forces a new track.
     Hiding every inner track would leave the nested film with no visible duration. */
  const hidden = tracks.every((t) => value.tracks[t].hidden);
  const muted = tracks.every((t) => value.tracks[t].muted);
  const opened = inTheWay || (under.hidden && !hidden) || (under.muted && !muted);

  /* its film: the clips' tracks in their order, each clip moved to its time in it and named from its folder; hidden or
     muted as they were, unless the track the compound clip stands on is and says it for all of them */
  /** @type {Record<string, string>} */
  const keyframes = {};
  const film = {
    ...(value.stage ? { stage: { ...value.stage } } : {}),
    tracks: tracks.map((t) => ({
      clips: picked.filter((p) => p.t === t).map(({ clip }) => {
        const moved = mapClipSources(/** @type {Clip} */ (structuredClone(clip)), src => srcInto(src, folder));
        const when = round(startOf(clip) - at);
        if (when) moved.at = when; else delete moved.at;
        for (const name of playedBy(clip)) if (value.keyframes?.[name] != null) keyframes[name] = value.keyframes[name];
        return moved;
      }),
      ...silencedBy({ hidden: !hidden && value.tracks[t].hidden, muted: !muted && value.tracks[t].muted }),
    })),
    keyframes,
  };

  /** @type {Op[]} */
  const ops = picked.map(({ clip }) => ({ op: /** @type {const} */ ('remove'), clip: clip.id }));
  /* the clips' own keyframes go with them (a preset's, shared, stays for the clips still playing it) */
  const own = Object.keys(keyframes).filter((name) => picked.some((p) => name.startsWith(`${p.clip.id}--`)));
  if (own.length) ops.push({ op: 'keyframes', set: Object.fromEntries(own.map((name) => [name, null])) });
  const name = folder.split('/').pop() ?? 'compound';
  // Remember only links that cross this boundary, including those of a compound nested inside it.
  const links = new Set(picked.flatMap(({ clip }) => [clip.attrs?.['data-link'], ...(peersOf(clip) ?? []).map(p => p[2])]).filter(Boolean));
  const peers = links.size ? value.tracks.flatMap(t => t.clips.flatMap(c => {
    const link = c.attrs?.['data-link'];
    return link && links.has(link) && !want.has(c.id) ? [[link, c.id, link]] : [];
  })) : [];
  const clip = { src: `${folder}/film.html`, id: name, ...(links.size ? { attrs: { [COMPOUND_PEERS]: JSON.stringify(peers) } } : {}) };
  ops.push(opened
    ? { op: 'insert', clip, at, track: { insert: first, ...silencedBy({ hidden, muted }) } }
    : { op: 'insert', clip, at, track: first });
  return { film, ops, at, end };
}

/** A reverse trim, and one of a clip whose speed changes, count from the source out point. For a clip that plays to EOF
 * we need the file's length, but only if the compound's trim can cut into this clip. */
export function reverseTrimSource(/** @type {Clip} */ outer, /** @type {Clip} */ inner, /** @type {string} */ folder) {
  if (!(inner.reverse || inner.speedCurve) || (Array.isArray(inner.time) && inner.time.length === 2) || !Array.isArray(outer.time)) return null;
  const start = typeof inner.at === 'number' ? inner.at : 0;
  const [from = 0, to = Infinity] = outer.time;
  if (start >= to || (start >= from && to === Infinity)) return null;
  return srcOutOf(beforeMark(inner.src, '#?'), folder);
}

/**
 * A compound clip (`id`, its film `film` in `folder`) taken apart: its clips back in the film where it plays them,
 * on new tracks where it was (its film's first track on top), each cut to the part the clip plays; its clips' own
 * keyframes with them. A clip of its film whose name is taken here gets another, its keyframes renamed with it; so do
 * keyframes its clips share, when this film has others by that name.
 * What was hidden or muted, by its track there or by the one the clip is on, stays so.
 * At the clip's speed, its clips play as it played them: each video, sound and page that much faster (a still that much
 * shorter), placed, faded and moved in this film's seconds. Throws when a clip would be faster or slower than a clip
 * can be (SPEED_MIN to SPEED_MAX).
 * @param {FilmValue} value @param {string} id @param {FilmValue} film @param {string} folder
 * @param {ReadonlyMap<string, number>} [durations] Source seconds by path from reverseTrimSource.
 * @returns {Op[] | null}
 */
export function dissolvedOf(value, id, film, folder, durations) {
  const t = value.tracks.findIndex((track) => track.clips.some((c) => c.id === id));
  if (t < 0) return null;
  const outer = /** @type {Clip} */ (value.tracks[t].clips.find((c) => c.id === id));
  const at = typeof outer.at === 'number' ? outer.at : 0;
  const time = Array.isArray(outer.time) ? /** @type {number[]} */ (outer.time) : [];
  const from = time[0] ?? 0;
  const to = time[1] ?? Infinity;
  /* its film's seconds in one of this film's */
  const k = typeof outer.speed === 'number' && outer.speed > 0 ? outer.speed : 1;
  const round = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
  const remaining = new Map(value.tracks.flatMap((tr) => tr.clips.map((c) => [c.id, c.attrs?.['data-link']])));
  remaining.delete(id);
  const taken = [...remaining.keys()];
  // A pasted film.html can occupy the original IDs before the first copy is broken apart.
  // Only the original may rejoin a group left outside. Give other colliding groups fresh links.
  const peers = peersOf(outer);
  const outside = new Set(remaining.values());
  /** @type {Map<string, string | null>} A group with one member may have a partner in an older project. */
  const groups = new Map();
  for (const track of film.tracks) for (const clip of track.clips) {
    const link = clip.attrs?.['data-link'];
    if (link) groups.set(link, groups.has(link) ? null : clip.id);
  }
  const takenLinks = new Set([...outside, ...groups.keys()]);
  /** @type {Map<string, string>} */
  const renamedLinks = new Map();
  const joined = new Map();
  for (const [link, partner, expected] of peers ?? []) {
    if (remaining.get(partner) !== expected) continue;
    renamedLinks.set(link, expected);
    joined.set(partner, expected);
  }
  // Before partner records, the original was named for its folder and pasted copies for film.html.
  const legacyOriginal = peers == null && (id === folder.split('/').pop() || !/^film(?:-\d+)?$/.test(id));
  for (const [link, single] of groups) {
    if (!outside.has(link) || renamedLinks.has(link)) continue;
    if (legacyOriginal && single && remaining.get(single) !== link) continue;
    let n = 2;
    while (takenLinks.has(`${link}-${n}`)) n++;
    renamedLinks.set(link, `${link}-${n}`);
    takenLinks.add(`${link}-${n}`);
  }
  /** @type {Map<string, Clip>} */
  const inserted = new Map();

  /** @type {Op[]} */
  const ops = [{ op: 'remove', clip: id }];
  /** @type {Record<string, string>} */
  const keyframes = {};
  /** What shared keyframes are called here. @type {Map<string, string>} */
  const shared = new Map();
  const sharedName = (/** @type {string} */ played, /** @type {string} */ body) => {
    let free = shared.get(played);
    if (free == null) {
      free = played;
      /* Leave numbered names already used in the inner film available to their own animations. */
      for (let n = 2; (keyframes[free] ?? value.keyframes?.[free] ?? film.keyframes?.[free] ?? body) !== body; n++) free = `${played}-${n}`;
      shared.set(played, free);
    }
    return free;
  };
  let row = t;
  for (const track of film.tracks) {
    let placed = false;
    for (const inner of track.clips) {
      const start = typeof inner.at === 'number' ? inner.at : 0;
      const speed = typeof inner.speed === 'number' && inner.speed > 0 ? inner.speed : 1;
      const own = Array.isArray(inner.time) ? /** @type {number[]} */ (inner.time) : [];
      const source = reverseTrimSource(outer, inner, folder);
      const out = source == null ? own[1] : durations?.get(source);
      if (source != null && (out == null || !Number.isFinite(out) || out <= (own[0] ?? 0))) {
        throw new Error(`Cannot trim ${inner.reverse ? 'reversed clip' : 'clip'} "${inner.id}" without a valid duration for "${source}".`);
      }
      const end = out == null ? Infinity : start + (out - (own[0] ?? 0)) / speed;
      /* outside the part the clip plays: not in the film */
      if (start >= to || end <= from) continue;
      /** @type {Clip} */
      const clip = mapClipSources(/** @type {Clip} */ (structuredClone(inner)), src => srcOutOf(src, folder));
      if (clip.attrs?.['data-link']) {
        const link = clip.attrs['data-link'];
        clip.attrs['data-link'] = renamedLinks.get(link) ?? link;
      }
      /* cut where the clip's part starts and ends (in the file's own seconds) */
      const lo = Math.max(start, from);
      const hi = Math.min(end, to);
      const curve = /** @type {[number, number][] | undefined} */ (inner.speedCurve);
      const span = { from: own[0] ?? 0, to: /** @type {number} */ (out), speed, length: end - start, ...(curve && out != null ? { clock: curveClock(curve, own[0] ?? 0, out, speed) } : {}) };
      const shown = (/** @type {number} */ film) => round(playedAt(span, film - start, Boolean(inner.reverse)));
      if (inner.reverse && out != null) {
        /* A cut at the start moves the out point. Keep an untouched endpoint exactly as written,
           including an implicit end of file when only the tail was cut. */
        if (lo > start || hi < end) {
          const lower = hi < end ? shown(hi) : (own[0] ?? 0);
          const upper = lo > start ? shown(lo) : own[1];
          clip.time = upper == null ? [lower] : [lower, upper];
        }
      } else {
        if (lo > start) clip.time = [shown(lo), ...(own.length === 2 ? [own[1]] : [])];
        if (hi < end) {
          const head = Array.isArray(clip.time) ? /** @type {number[]} */ (clip.time)[0] : (own[0] ?? 0);
          clip.time = [head, shown(hi)];
        }
      }
      /* a part of a clip whose speed changes keeps its points, and has an average of its own */
      if (span.clock && (lo > start || hi < end)) {
        const [a = 0, b = /** @type {number} */ (out)] = /** @type {number[]} */ (clip.time);
        clip.speed = Math.round(((b - a) / (hi - lo)) * 1e6) / 1e6;
      }
      const when = round(at + (lo - from) / k);
      if (k !== 1) sped(clip, k);
      /* a name taken here: another, and its own keyframes renamed with it */
      const name = taken.includes(clip.id) ? clipIdFor(clip.src, taken) : clip.id;
      taken.push(name);
      if (typeof clip.style === 'string') {
        /* Resolve each original entry once, never a name just assigned to another animation. */
        const entries = animationsOf(clip.style);
        const next = entries.map((entry) => {
          const played = animationName(entry);
          const body = film.keyframes?.[played];
          const free = played.startsWith(`${inner.id}--`) ? name + played.slice(inner.id.length)
            : body == null ? played : sharedName(played, body);
          if (body != null) keyframes[free] = body;
          return free + entry.slice(played.length);
        });
        if (next.some((entry, i) => entry !== entries[i])) clip.style = withAnimations(clip.style, next);
      }
      clip.id = name;
      inserted.set(inner.id, clip);
      delete clip.at;
      ops.push(placed ? { op: 'insert', clip, at: when, track: row } : { op: 'insert', clip, at: when, track: { insert: row, ...silencedBy(value.tracks[t], track) } });
      placed = true;
    }
    if (placed) row++;
  }
  // Nested clips follow the partner actually inserted alongside them, even when its ID and link both changed.
  for (const clip of inserted.values()) {
    if (!compoundFolder(clip.src)) continue;
    const nested = peersOf(clip);
    if (!nested && legacyOriginal) continue;
    const kept = (nested ?? []).flatMap(([link, partner, expected]) => {
      const placed = inserted.get(partner);
      const next = placed?.attrs?.['data-link'];
      if (placed) return next && next === (renamedLinks.get(expected) ?? expected) ? [[link, placed.id, next]] : [];
      return legacyOriginal || joined.get(partner) === expected ? [[link, partner, expected]] : [];
    });
    (clip.attrs ??= {})[COMPOUND_PEERS] = JSON.stringify(kept);
  }
  if (Object.keys(keyframes).length) ops.push({ op: 'keyframes', set: keyframes });
  return ops;
}

/**
 * A clip of a compound clip's film as the compound clip at `k` played it (see dissolvedOf): its speed times `k` (what a
 * speed curve says is brought to it, so its points stay; a
 * still, which has none, its length divided by it), its fades and its own animation `k` times as fast. Its volume line
 * is in its file's seconds, and a page's tweaks on its own time: they stay.
 * @param {Clip} clip @param {number} k
 */
function sped(clip, k) {
  const r = (/** @type {number} */ n, /** @type {number} */ places) => Math.round(n * 10 ** places) / 10 ** places;
  const time = Array.isArray(clip.time) ? /** @type {number[]} */ (clip.time) : null;
  if (kindOf(/** @type {any} */ (clip)) === 'still') {
    if (time?.length === 2) clip.time = [r(time[0] / k, 3), r(time[1] / k, 3)];
  } else {
    const speed = r((typeof clip.speed === 'number' && clip.speed > 0 ? clip.speed : 1) * k, 6);
    if (speed < SPEED_MIN || speed > SPEED_MAX) {
      throw new Error(`"${clip.id}" would play at ${speed}×, and a clip plays at ${SPEED_MIN}× to ${SPEED_MAX}×: set the compound clip's speed nearer 1× to take it apart.`);
    }
    if (speed === 1) delete clip.speed; else clip.speed = speed;
  }
  const own = Array.isArray(clip.overrides) ? clip.overrides.find((o) => o && typeof o === 'object' && /** @type {any} */ (o).at === undefined) : undefined;
  const fade = /** @type {any} */ (own)?.fade;
  if (Array.isArray(fade)) /** @type {any} */ (own).fade = fade.map((v) => (typeof v === 'number' ? r(v / k, 3) : v));
  const style = typeof clip.style === 'string' ? retimedStyle(clip.style, k) : null;
  if (style != null) { if (style) clip.style = style; else delete clip.style; }
}

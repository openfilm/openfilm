/**
 * The library's things in a film: where a template's clips go on a picture (`placedGroup`, their `data-place`), the
 * cuts a thing goes on and the track cut for it (`cutsOf`, `cutTrack`, `onCut`), a look written into a clip's style
 * and read back (`withLook`, `lookOf`), whether a clip is one of the library's (`isLibraryClip`, `isTextClip`,
 * `isLibrarySticker`, `isLibraryEffect`, `isFilterLayer`) and a component's variables set (`withRootVars`). The Library
 * itself (its items, names and files) is the editor's (`openfilm/studio`).
 */
import { BUILT_IN, TEXT_COMPONENT, type LibraryItem } from 'openfilm/studio';
import { declared, withDeclarations } from './clip-look.ts';
import { gradeOf, withGrade } from './grade.ts';

/** Where a template's clip goes on any picture (its `data-place`): its middle, and its height of the picture's. */
export const PLACE_ATTR = 'data-place';
type GroupClip = { track: number; at: number; clip: Record<string, unknown> & { attrs?: Record<string, string> } };

/**
 * A template's clips (a group of the library) made for this picture: one with a place of its own (`data-place`,
 * `{"x":0.5,"y":0.82,"fit":0.18}` with its page's own `size`) gets a box there at that share of the picture's
 * height, at most as wide as the picture, so one template fits wide and tall films alike; the attribute goes.
 */
export function placedGroup<C extends GroupClip>(clips: readonly C[], stage: { w: number; h: number }): C[] {
  return clips.map((c) => {
    const raw = c.clip.attrs?.[PLACE_ATTR];
    const size = c.clip.size as { w: number; h: number } | undefined;
    if (!raw) return c;
    const { [PLACE_ATTR]: _place, ...attrs } = c.clip.attrs!;
    const clip: C['clip'] = { ...c.clip };
    if (Object.keys(attrs).length) clip.attrs = attrs; else delete clip.attrs;
    let place: { x?: number; y?: number; fit?: number };
    try { place = JSON.parse(raw); } catch { return { ...c, clip }; }
    if (!size?.w || !size.h) return { ...c, clip };
    let h = Math.round(stage.h * (place.fit ?? 0.3));
    let w = Math.round(h * (size.w / size.h));
    const most = Math.round(stage.w * 0.92);
    if (w > most) { w = most; h = Math.round(w * (size.h / size.w)); }
    const x = Math.round(stage.w * (place.x ?? 0.5) - w / 2), y = Math.round(stage.h * (place.y ?? 0.5) - h / 2);
    return { ...c, clip: { ...clip, box: { x: Math.max(0, Math.min(stage.w - w, x)), y: Math.max(0, Math.min(stage.h - h, y)), w, h }, size: { w, h } } };
  });
}

/** A transition page put down near a cut: its start moved so its middle is on the cut, when one is that near. */
export function onCut(atSec: number, durationMs: number, cutsSec: readonly number[], nearSec = 0.5): number {
  const half = durationMs / 2000;
  let best: number | null = null;
  for (const cut of cutsSec) {
    /* dropped with its start on the cut (it snaps to edges), or its middle near it */
    const off = Math.min(Math.abs(atSec - cut), Math.abs(atSec + half - cut));
    if (off <= nearSec && (best == null || off < Math.abs(Math.min(Math.abs(atSec - best), Math.abs(atSec + half - best))))) best = cut;
  }
  return best == null ? atSec : Math.max(0, Math.round((best - half) * 1000) / 1000);
}

/**
 * A clip's style with a look's filter in place of the look it has (null `filter`: taken off), its own adjustments
 * kept (lib/grade). Null: no style left.
 */
export function withLook(style: string | undefined, filter: string | null): string | null {
  const next = withDeclarations(style ?? '', { filter: withGrade(declared(style ?? '', 'filter'), filter) });
  return next || null;
}

/** The look a clip's style has, when it is one of the library's, and how strong (0–1). */
export function lookOf(style: string | undefined, items: readonly LibraryItem[]): { item: LibraryItem; amount: number } | null {
  const now = gradeOf(declared(style ?? '', 'filter'));
  const item = now && items.find((i) => i.kind === 'look' && i.id === now.id);
  return item && now ? { item, amount: now.amount } : null;
}

type Spans = readonly { docIndex?: number | null; blocks: readonly { clipId?: string | null; startMs: number; endMs: number }[] }[];

/** Every cut and edge of the clips on the timeline, in seconds: where a transition page may go. */
export function cutsOf(tracks: Spans): number[] {
  return [...new Set(tracks.flatMap((tr) => tr.blocks.flatMap((b) => (b.clipId ? [b.startMs / 1000, b.endMs / 1000] : []))))];
}

/**
 * The track a transition page goes on, dropped on `track` from `atSec` for `durationMs`: that track when it has room
 * there, else a new one just above it, so it never pushes or cuts what is under it.
 */
export function cutTrack(tracks: Spans, track: number | { insert: number } | undefined, atSec: number, durationMs: number): number | { insert: number } {
  if (track == null) return { insert: 0 };
  if (typeof track === 'object') return track;
  const start = atSec * 1000, end = start + durationMs;
  const lane = tracks.find((tr) => tr.docIndex === track);
  return lane?.blocks.some((b) => b.clipId && b.startMs < end - 1 && b.endMs > start + 1) ? { insert: track } : track;
}

/** Where a project keeps the library's text component once taken (server takeSaved: `saved/openfilm/<id as one name>/`). */
const TEXT_IN_PROJECT = `saved/${BUILT_IN}/${TEXT_COMPONENT.replace('/', '-')}/`;

/**
 * Whether a clip is a thing of the library (a sticker, an effect, a title, a line of words: taken into the project
 * under `saved/openfilm/`): one thing on the picture, picked and moved whole, never by the parts its page is made of.
 */
export const isLibraryClip = (src: string | undefined): boolean => Boolean(src?.split('#')[0]?.startsWith(`saved/${BUILT_IN}/`));
/**
 * Whether a clip is one of the library's stickers: drawn on the timeline by its picture. One of the Community's
 * (`saved/openfilm/community-v1-sticker-…`, every sticker since 0.5.0) as well as OpenFilm's own of before
 * (`saved/openfilm/stickers-…`): only those were, and a sticker on a cover was a "Layer".
 */
export const isLibrarySticker = (src: string | undefined): boolean => /^saved\/openfilm\/(?:stickers-|community-v\d+-sticker-)/.test(src?.split('#')[0] ?? '');

/**
 * A filter of the library on a track of its own: its see-through page, taken into the project under the filter's name
 * (`saved/openfilm/filters-warm-film/layer.html`, studio/server saved.mjs FILTER_LAYER), the clip's `backdrop-filter`
 * grading every layer under it while it is on.
 */
export const isFilterLayer = (src: string | undefined): boolean => /^saved\/openfilm\/filters-[^/]+\/layer\.html$/.test(src?.split('#')[0] ?? '');

/** An effect of the library (its page laid over the whole picture). */
export const isLibraryEffect = (src: string | undefined): boolean => Boolean(src?.split('#')[0]?.startsWith(`saved/${BUILT_IN}/effects-`));

/**
 * Whether a clip is the text component, which a text style or motion goes on: the project's copy, or one that came in
 * with a thing of Saved (a preset: `saved/<its place>/saved/openfilm/text-text/…`) or that a compound clip's film names
 * from its folder (`../../saved/…`).
 */
export const isTextClip = (src: string | undefined): boolean => {
  const path = src?.split('#')[0] ?? '';
  return path.startsWith(TEXT_IN_PROJECT) || path.includes(`/${TEXT_IN_PROJECT}`);
};

/** A clip's overrides with `vars` set in its `:root` entry (the page's CSS variables), the rest as they were. */
export function withRootVars(overrides: readonly unknown[] | undefined, vars: Record<string, string>): Record<string, unknown>[] {
  const list = (overrides ?? []).map((o) => ({ ...(o as Record<string, unknown>) }));
  const root = list.find((o) => o.at === ':root' && o.n === undefined);
  const style = { ...((root?.style as Record<string, string> | undefined) ?? {}), ...vars };
  if (root) root.style = style;
  else list.push({ at: ':root', style });
  return list;
}

/**
 * A film's tags, written where people write them on every other platform: in its description, each a # and its word
 * (River, 2026-12-27). Read out of it as the film is published, so that its search, its activities and an OpenFilm of
 * 0.6.0 have them as before (`tags` of what is sent); shown where they were written, each the way to the films with it.
 */

/** The most tags a film has, and the most characters one runs to (as the Community takes them). */
export const TAGS_MOST = 8;
const TAG_LENGTH = 24;

/** A stretch of words, or a # with its tag (`text` as it was written). */
export interface TagPart { text: string; tag?: string }

/* letters, digits and _ of any script; a point, a dash or a middle dot only between two of them ("GPT6.3", "Three.js") */
const TAG = /[#＃]([\p{L}\p{N}\p{M}_]+(?:[.\-·][\p{L}\p{N}\p{M}_]+)*)/gu;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const hasTag = (tags: readonly string[], tag: string): boolean => tags.some((one) => same(one, tag));

/**
 * A text in its parts. A # is a tag's at the start, after a space, a mark or a word of a script without spaces
 * ("真好看#科普"), and right after another ("#ai#video"); never in an address or a name ("page#top", "C#"), nor before
 * digits alone ("#1"). Past the most a film has, the rest are words.
 */
export function tagParts(text: string): TagPart[] {
  const parts: TagPart[] = [], tags: string[] = [];
  let at = 0, ended = -1;
  for (const found of text.matchAll(TAG)) {
    const from = found.index, tag = found[1]!;
    if (from !== ended && /[A-Za-z0-9_&/=?#＃]/.test(text[from - 1] ?? '')) continue;
    if (/^\p{N}+$/u.test(tag) || tag.length > TAG_LENGTH) continue;
    if (!hasTag(tags, tag)) { if (tags.length >= TAGS_MOST) continue; tags.push(tag); }
    if (from > at) parts.push({ text: text.slice(at, from) });
    parts.push({ text: found[0], tag });
    at = ended = from + found[0].length;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

/** The tags written in a text, each once, as it was written first. */
export function tagsIn(text: string): string[] {
  const tags: string[] = [];
  for (const { tag } of tagParts(text)) if (tag && !hasTag(tags, tag)) tags.push(tag);
  return tags;
}

// An activity entry keeps its tag even when the author replaces the whole description.
// Reserve a slot before applying the Community limit. Leave the author's words untouched.
export function entryTags(tags: string[], entry: string | null): string[] {
  if (!entry || hasTag(tags, entry)) return tags;
  return [entry, ...tags.slice(0, TAGS_MOST - 1)];
}

/** The text without the tags it begins and ends with: what is said in it. One in the middle of a sentence is a word of it. */
export function withoutTags(text: string): string {
  const parts = tagParts(text), idle = (part: TagPart | undefined) => Boolean(part && (part.tag || !part.text.trim()));
  while (idle(parts[0])) parts.shift();
  while (idle(parts[parts.length - 1])) parts.pop();
  return parts.map((part) => part.text).join('').trim();
}

/** The text with these tags in it as well: those it does not have after its words, on a line of their own (or on the tags' it ends with). */
export function withTags(text: string, tags: readonly string[]): string {
  const more = tags.filter((tag, i) => tag && !hasTag(tagsIn(text), tag) && !hasTag(tags.slice(0, i), tag)).map((tag) => `#${tag}`).join(' ');
  if (!more) return text;
  const said = text.trimEnd();
  /* nothing written yet: a space after them, to go on from */
  if (!said) return `${more} `;
  return `${said}${tagParts(said).at(-1)?.tag ? ' ' : '\n'}${more}`;
}

/** The tags of a film the Community lists: those it was sent with, and those in its description that were not (0.6.0 left them there). */
export function filmTags(film: { tags?: readonly string[] | undefined; description?: string | undefined }): string[] {
  const tags = [...(film.tags ?? [])];
  for (const tag of tagsIn(film.description ?? '')) if (!hasTag(tags, tag)) tags.push(tag);
  return tags;
}

/**
 * The parts of a film's description as it is shown, each tag the film's own: in a translation, whose tags are
 * translated too, the one in the same place of the original. One that is none of the film's is left as words.
 */
export function shownParts(text: string, original: string): TagPart[] {
  const shown = tagsIn(text), own = tagsIn(original);
  return tagParts(text).map((part) => {
    if (!part.tag) return part;
    const tag = own.find((one) => same(one, part.tag!)) ?? (shown.length === own.length ? own[shown.findIndex((one) => same(one, part.tag!))] : undefined);
    return tag ? { text: part.text, tag } : { text: part.text };
  });
}

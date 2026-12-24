/**
 * A link pasted into the message that is a video's: a tag with the video's title in place of a long address. The app
 * plays the video through for the agent meanwhile (Studio's lib/watching), and the tag tells the agent what is known of
 * it by then: the video itself and its shots, or where they will be and when.
 *
 * Pure, so `node --test` runs it (../../../src/watched-links.test.mjs).
 */
import type { Reference } from 'openfilm/studio-ui/lib/references.ts';
import { pageIn } from 'openfilm/studio-ui/lib/scenes.ts';
import { watchedReference, type Watching } from 'openfilm/studio-ui/lib/watching.ts';

/** Addresses that are a video's, or a post's that mostly is one; without `https://`. */
const VIDEO: readonly RegExp[] = [
  /^(www\.|m\.|music\.)?youtube\.com\/(watch\b|shorts\/|live\/)/, /^youtu\.be\/./,
  /^(www\.|m\.)?bilibili\.com\/(video|bangumi\/play)\/./,
  /^(www\.)?douyin\.com\/(video\/|.*[?&]modal_id=)/, /^www\.iesdouyin\.com\/share\/video\/./,
  /^(www\.|m\.)?tiktok\.com\/(@[^/]+\/video|t)\/./,
  /^(www\.)?(xiaohongshu|rednote)\.com\/(explore|discovery\/item)\/./,
  /^(www\.)?instagram\.com\/([^/]+\/)?(reels?|p|tv)\/./,
  /^(www\.|player\.)?vimeo\.com\/(video\/)?\d/,
];
/** Short ones, which an app shares with words of its own around them. */
const SHARED: readonly RegExp[] = [/^v\.douyin\.com\/./, /^(www\.)?xhslink\.com\/./, /^b23\.tv\/./, /^v[mt]\.tiktok\.com\/./];
/** A tag is known by its link, which is no longer than this (lib/references). */
const LONGEST = 512;

/** The link of a video, when that is all there is in what was pasted (or what an app shares of one); else ''. */
export function videoLinkOf(pasted: string): string {
  const text = pasted.trim(), link = pageIn(text).replace(/^http:/i, 'https:');
  if (!/^https:\/\/\S+$/i.test(link) || link.length > LONGEST) return '';
  const at = link.slice('https://'.length);
  return SHARED.some((one) => one.test(at)) || (text.replace(/^http:/i, 'https:') === link && VIDEO.some((one) => one.test(at))) ? link : '';
}

/** Those of a tag, in the person's language: its card's rows, and what the agent will have of it. */
export interface TagWords { site: string; by: string; length: string; shots: string; coming: string; here: string; none: string }

/** The tag stands beside the question that is left to answer (tag-asks), so its words are no longer than this; a wide character counts twice. */
const ROOM = 24;
function short(title: string): string {
  let room = ROOM, to = 0;
  for (const one of title) {
    room -= one.codePointAt(0)! > 0xff ? 2 : 1;
    if (room < 0) return `${title.slice(0, to).trimEnd()}…`;
    to += one.length;
  }
  return title;
}

const clock = (ms: number) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
/** For as long as this after a video is over it is taken apart, about; and an agent waits a while longer (s). */
const LEARNING = 15;
const LONGER = 60;
const picture = (at: string, page: string) => `/api/saved/web/picture?at=${encodeURIComponent(at)}&page=${encodeURIComponent(page)}`;
const UNUSED = 'It is only to learn from: neither it nor any picture, music or voice of it goes into the project or the film';
const WHY: Partial<Record<NonNullable<Watching['why']>, string>> = {
  none: 'no video was found on its page', locked: 'it is copy protected', endless: 'it is a livestream', stopped: 'it does not play there, perhaps only for who is signed in',
};

/** `it`: what is known of the video by now; null, nothing yet. `about`: the file it will be told of in, once that is known. */
export function videoTag(link: string, it: Watching | null, about: string, words: TagWords): Reference {
  const { seen, watched, state, why } = it ?? {};
  const title = (watched?.title || seen?.title || new URL(link).hostname.replace(/^www\./, '')).slice(0, 200);
  const site = watched?.site ?? seen?.site, by = watched?.by ?? seen?.by, length = watched?.length || seen?.length || it?.length;
  const rows: [string, string][] = [...(site ? [[words.site, site] as [string, string]] : []), ...(by ? [[words.by, by] as [string, string]] : []), ...(length ? [[words.length, clock(length)] as [string, string]] : []),
    ...(watched ? [[words.shots, `${watched.shots.length}`] as [string, string]] : [])];
  const tag = { id: link, link, owner: 'library', kind: 'watched', label: short(title), icon: 'clapperboard', shows: false, ...(seen?.cover ? { image: { src: picture(seen.cover, seen.url) } } : {}) };
  if (watched) return { ...tag, ...watchedReference(watched, rows), id: link, link, label: tag.label, card: { title, rows, text: [words.here] } };
  const which = `a video of the web to follow, ${JSON.stringify(title.slice(0, 120))}${site ? ` on ${site}` : ''}`;
  if (state === 'failed' && why !== 'left') {
    return { ...tag, card: { title, rows, text: [words.none] }, facts: `${which}. It could not be had for you${why && WHY[why] ? ` (${WHY[why]})` : ''}: go by its page as far as that helps, and ask the person for the file when you need the video itself. ${UNUSED}` };
  }
  const left = Math.ceil(Math.max(0, (length ?? 0) - (it?.at ?? 0)) / 1000) + LEARNING;
  return {
    ...tag, card: { title, rows, text: [words.coming] },
    facts: about ? `${which}. It is being played through once for you, out of sight, and is ready in about ${left} s. ${about} is written then, not before: it says where the video is (file), its shots (at and for, in ms) and its colours, with a picture of each shot beside it (0.jpg, 1.jpg, …). Wait for that file, looking every few seconds for at most ${left + LONGER} s, and do not download the video another way; if it does not come, the video could not be had: ask the person for the file. ${UNUSED}`
      : `${which}. ${UNUSED}`,
  };
}

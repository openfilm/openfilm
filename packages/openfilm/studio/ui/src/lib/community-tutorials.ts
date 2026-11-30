/**
 * The Community's posts, set out as Reddit's are: each in a board (a film shown, a tutorial, a question, a talk, people
 * sought to make one with, how a film was made, what someone learned, a comparison), sorted hot, new or top, the ones
 * OpenFilm pinned first. A post may be a title alone, words only, or a whole article with a cover. Every one is read
 * from the Community, OpenFilm's own as anyone's (published as @openfilm's); the app holds none. Kept by the
 * Community as a `tutorial`, so their entries are `tutorial:<owner>/<name>` and the API says tutorials.
 */
import * as React from 'react';
import { wordIn } from './community-words';

/** The boards a post goes in, in the order the Posts page offers them (the Community's COMMUNITY_ARTICLE_TYPES). */
export const ARTICLE_TYPES = ['showcase', 'tutorial', 'question', 'discussion', 'collab', 'making-of', 'lessons', 'review'] as const;
export type ArticleType = (typeof ARTICLE_TYPES)[number];
/** Each board's colour, as Reddit's flairs have theirs: the word on a card, the board's tint. */
export const BOARD_COLOR: Record<ArticleType, string> = {
  showcase: '#ff8a5c', tutorial: '#4cc9d6', question: '#6ea8ff', discussion: '#b9a3ff', collab: '#5fd39a', 'making-of': '#d39cff', lessons: '#8fd17a', review: '#f5c04a',
};

/**
 * An article the Community lists, as its index gives it (studio/server/examples.mjs readTutorials): its words, sort,
 * the languages its author wrote it in, licence, length and pictures, the film it goes with. Its cover is
 * `/api/community/tutorials/<owner>/<name>/cover`.
 */
export interface CommunityTutorial {
  owner: string; name: string; title: string; description: string; language: string; tags: string[]; license: string;
  version: number; length: number; pictures: number; film?: string;
  type: ArticleType; languages: string[];
  /** when it was first listed (older servers say nothing) */
  at?: string;
  /** its title and description in every language, as the Community translated them (lib/community-words) */
  words?: import('./community-words').Words;
  /** its cover's look once Studio keeps it (studio/server community-pictures.mjs): shown at once while the cover comes */
  look?: import('./film-pages').PictureLook;
  /** false for a post of words only (no cover); an older Studio says nothing, and every one had a cover then */
  cover?: boolean;
  /** its cover is one of OpenFilm's drawn ones (lib/article-covers), not a picture of its own */
  coverDrawn?: boolean;
}
/** An article opened: its Markdown (in the language asked for when its author wrote that one), where its cover and pictures are fetched for a while. */
export interface CommunityTutorialRead {
  owner: string; name: string; version: number; title: string; about: string; language: string; tags: string[]; license: string;
  body: string; cover: string; pictures: Array<{ path: string; url: string }>; film?: string; at: string;
  /** what sort of article it is, and the languages its author wrote it in (older servers say neither) */
  type?: ArticleType; languages?: string[];
  /** its blocks, when it was written in the article editor (in the language given) */
  doc?: import('./article-doc').ArticleDoc;
}
/** A tutorial to share: its Markdown names its pictures `pictures/<name>.jpg`, each kept here first (`keepPicture`). */
export interface TutorialRequest {
  language: string; agreed: true; name: string; title: string; about: string; body: string; tags: string[]; license: 'CC0-1.0' | 'CC-BY-4.0';
  /** its media, each kept here (`id`) and named as the article names it (`pictures/<id>.<ext>`); no cover: a post of words only */
  cover?: string; pictures: Array<{ id: string; as: string }>; film?: string; notes?: string;
  /** its cover is one of OpenFilm's drawn ones, not a picture of its own */
  coverDrawn?: boolean;
  /** what sort of article it is, and its blocks as the article editor wrote them (lib/article-doc) */
  type?: ArticleType; doc?: import('./article-doc').ArticleDoc;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/${path}`, init);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(String((body as { error?: unknown }).error ?? `Studio answered ${res.status}`));
  return body as T;
}

/* articles read lately, each kept two minutes from when it was asked for (a failed read is not kept) */
const kept = new Map<string, { at: number; read: Promise<CommunityTutorialRead> }>();
function readKept(owner: string, name: string, lang?: string): Promise<CommunityTutorialRead> {
  const key = `${owner}/${name}?${lang ?? ''}`;
  const had = kept.get(key);
  if (had && Date.now() - had.at < 120_000) return had.read;
  const read = call<{ tutorial: CommunityTutorialRead }>(`community/tutorials/${encodeURIComponent(owner)}/${encodeURIComponent(name)}${lang ? `?lang=${encodeURIComponent(lang)}` : ''}`).then((r) => r.tutorial);
  kept.set(key, { at: Date.now(), read });
  read.catch(() => { if (kept.get(key)?.read === read) kept.delete(key); });
  return read;
}

export const tutorialsApi = {
  list: () => call<{ tutorials: CommunityTutorial[] }>('community/tutorials').then((r) => r.tutorials),
  /** an article, read once and kept two minutes, so one read ahead (the pointer resting on its card) opens at once */
  read: (owner: string, name: string, lang?: string) => readKept(owner, name, lang),
  /** its cover as Studio keeps it: by its version when known, so it is fetched once and kept for good (else read again now and then) */
  cover: (t: { owner: string; name: string; version?: number | undefined }) => `/api/community/tutorials/${encodeURIComponent(t.owner)}/${encodeURIComponent(t.name)}/cover${t.version ? `?v=${t.version}` : ''}`,
  /** any picture, kept here as a JPEG until the tutorial is shared: → its id, and where to see it */
  keepPicture: (file: Blob) => call<{ id: string; bytes: number }>('community/tutorial-pictures', { method: 'PUT', body: file, headers: { 'content-type': 'application/octet-stream' } })
    .then((r) => ({ id: r.id, url: `/api/community/tutorial-pictures/${r.id}` })),
  pictureUrl: (id: string) => `/api/community/tutorial-pictures/${id}`,
  /** a clip or a sound, kept here as it is until the article is shared: → its id and kind (`mp4`, `mp3`…) */
  keepMedia: (file: File) => call<{ id: string; ext: string; bytes: number }>('community/tutorial-media', { method: 'PUT', body: file, headers: { 'content-type': file.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) } }),
  mediaUrl: (id: string, ext: string) => `/api/community/tutorial-media/${id}.${ext}`,
  /** a picture on the web, fetched by Studio and kept as any picture is */
  keepPictureFrom: (url: string) => call<{ id: string; bytes: number }>('community/tutorial-pictures/from', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) }),
  share: (request: TutorialRequest) => call<{ job: string }>('community/tutorials', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request) }),
};

/**
 * A film's notes being written, as their form keeps them: their pictures kept here by id, each named in their
 * Markdown; `film`, the film they are about (`@<owner>/<name>`, one of the person's own the Community lists).
 */
export interface TutorialDraft {
  name: string; title: string; about: string; body: string; tags: string; license: 'CC0-1.0' | 'CC-BY-4.0';
  cover: string | null; pictures: Array<{ id: string; as: string }>; film: string; notes: string;
}
/** One of the person's listed films' notes made a draft again (its pictures fetched and kept here), to share its next version. */
export const tutorialAgain = (owner: string, name: string) => call<{ draft: TutorialDraft }>(`community/tutorials/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/again`, { method: 'POST' }).then((r) => r.draft);

/**
 * One of the person's listed articles written in the article editor, made that editor's draft again (its media fetched
 * and kept here, named by where they are kept), to write and publish its next version (library/ArticleWritePage).
 */
export const articleAgain = (owner: string, name: string) => call<{ draft: Record<string, unknown> }>(`community/tutorials/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/article-again`, { method: 'POST' }).then((r) => r.draft);

/** Whether a post has a cover to show (one of words only has none). */
export const hasCover = (a: { cover?: boolean }) => a.cover !== false;
/** Whether its cover is a picture of its own (not one of OpenFilm's drawn ones): only such a cover is shown in the Posts. */
export const hasPicture = (a: { cover?: boolean; coverDrawn?: boolean }) => hasCover(a) && !a.coverDrawn;

/**
 * How a post shows, as Reddit's kinds of post do (a video, an image, a link, a text post):
 * - `film`: it goes with a film of the Community and has a picture: the picture large, a play mark on it;
 * - `image`: a film shown (作品分享) with a picture of its own: the picture large;
 * - `article`: a long one (600 characters or more): a few lines of it, its picture small at the right;
 * - `text`: the rest: its words, no picture.
 */
export type PostForm = 'film' | 'image' | 'article' | 'text';
export function postForm(a: CommunityTutorial): PostForm {
  if (a.film && hasPicture(a)) return 'film';
  if (a.type === 'showcase' && hasPicture(a)) return 'image';
  if (a.length >= 600) return 'article';
  return 'text';
}

/** How posts are put in order: hot (Reddit's: what people liked and said, against how long ago), new, or top over a while. */
export type PostSort = 'hot' | 'new' | 'top';
export type TopWithin = 'week' | 'month' | 'year' | 'all';
const WITHIN_DAYS: Record<TopWithin, number> = { week: 7, month: 30, year: 365, all: Infinity };
type Counts = Record<string, { likes?: number; comments?: number } | undefined>;
const atOf = (a: CommunityTutorial) => Date.parse(a.at ?? '') || 0;
/** A post's points: its likes and its comments. */
export const postPoints = (a: CommunityTutorial, counts: Counts) => (counts[articleEntry(a)]?.likes ?? 0) + (counts[articleEntry(a)]?.comments ?? 0);
/**
 * Reddit's hot: ten times the points buys 12.5 hours; so a new post has its hours at the top, and one people take to
 * stays there longer. Points of none count as one.
 */
export const hotOf = (a: CommunityTutorial, counts: Counts) => Math.log10(Math.max(1, postPoints(a, counts))) + atOf(a) / 45_000_000;

/** Posts in their order: the pinned first (in OpenFilm's order), then the rest hot, new or top (top: within a while). */
export function postsInOrder(list: readonly CommunityTutorial[], sort: PostSort, counts: Counts, pins: readonly string[] = [], within: TopWithin = 'week', now = Date.now()): CommunityTutorial[] {
  const pinAt = (a: CommunityTutorial) => pins.findIndex((p) => p.toLowerCase() === articleSub(a).toLowerCase());
  const pinned = list.filter((a) => pinAt(a) >= 0).sort((a, b) => pinAt(a) - pinAt(b));
  const since = now - WITHIN_DAYS[within] * 86_400_000;
  const rest = list.filter((a) => pinAt(a) < 0 && (sort !== 'top' || within === 'all' || atOf(a) >= since));
  rest.sort(sort === 'new' ? (a, b) => atOf(b) - atOf(a)
    : sort === 'top' ? (a, b) => postPoints(b, counts) - postPoints(a, counts) || atOf(b) - atOf(a)
      : (a, b) => hotOf(b, counts) - hotOf(a, counts));
  return [...pinned, ...rest];
}

/**
 * The posts the Community's first page puts forward: the pinned, then those people took to (three points or more in
 * the last thirty days, hot first). A post no one has answered yet is not one of them: it has the Posts page, and its
 * hours at the top there.
 */
export function postsForward(list: readonly CommunityTutorial[], counts: Counts, pins: readonly string[] = [], now = Date.now()): CommunityTutorial[] {
  const pinned = postsInOrder(list.filter((a) => pins.some((p) => p.toLowerCase() === articleSub(a).toLowerCase())), 'hot', counts, pins);
  const taken = list.filter((a) => !pinned.includes(a) && postPoints(a, counts) >= 3 && atOf(a) >= now - 30 * 86_400_000)
    .sort((a, b) => hotOf(b, counts) - hotOf(a, counts));
  return [...pinned, ...taken];
}

/** An article as the Community names it (its likes and comments are counted under it). */
export const articleEntry = (a: { owner: string; name: string }) => `tutorial:${a.owner}/${a.name}`.toLowerCase();
/** Its place in the window: the Articles line's sub-level. */
export const articleSub = (a: { owner: string; name: string }) => `${a.owner}/${a.name}`;

/** About how many minutes it takes to read so many characters: Chinese, Japanese and Korean slower per character. */
export function articleMinutes(length: number, language: string): number {
  const perMinute = /^(zh|ja|ko)/.test(language) ? 450 : 1000;
  return Math.max(1, Math.round(length / perMinute));
}

/** An article's address on openfilm.dev (lib/work-links workUrl) read back: its owner and name, else null. */
export function articleFromLink(href: string): { owner: string; name: string } | null {
  const m = /^https:\/\/openfilm\.dev\/tutorials\/([a-z0-9][\w-]{0,38})\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?(?:[?#].*)?$/i.exec(href.trim());
  return m ? { owner: m[1]!.toLowerCase(), name: m[2]! } : null;
}

/** Its title in this language: its author's, or the Community's translation. */
export const articleTitle = (a: CommunityTutorial, lang: string) => wordIn(a.words, 'title', lang, a.title);
/** Its line about it in this language. */
export const articleAbout = (a: CommunityTutorial, lang: string) => wordIn(a.words, 'description', lang, a.description);

/* the articles as last read, shared by every page that shows them; read again at most every two minutes */
let listed: CommunityTutorial[] | null = null;
let readAt = 0;
let reading: Promise<void> | null = null;
let failed = false;
const hearers = new Set<() => void>();
function readArticles(force = false) {
  if (reading || (!force && listed && Date.now() - readAt < 120_000)) return;
  reading = tutorialsApi.list().then((list) => { listed = list; failed = false; }, () => { failed = true; listed ??= null; })
    .finally(() => { reading = null; readAt = Date.now(); for (const hear of hearers) hear(); });
}

/**
 * The articles read again now: one was just published, and the Community, its maker's page and the article's own
 * show it at once (Studio forgets the index it read when a share ends, so this read asks OpenFilm's service). A read
 * already under way may hold what was listed before, so this one waits for it and then reads.
 */
export function refreshArticles() {
  if (reading) void reading.then(() => readArticles(true));
  else readArticles(true);
}

/** The articles the Community lists (null while they are first read), and whether reading them failed. */
export function useArticles(): { articles: CommunityTutorial[] | null; failed: boolean; retry: () => void } {
  const [, heard] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => { hearers.add(heard); readArticles(); return () => { hearers.delete(heard); }; }, []);
  return { articles: listed, failed: failed && !listed, retry: () => readArticles(true) };
}

/* the posts OpenFilm pinned, as the Community's shelves say them (read with them, kept as they are) */
let pinsRead: Promise<string[]> | null = null;
let pinsNow: string[] = [];
/** The posts pinned (`<owner>/<name>`, in OpenFilm's order): none until they are read. */
export function usePins(): string[] {
  const [pins, setPins] = React.useState<string[]>(pinsNow);
  React.useEffect(() => {
    let live = true;
    pinsRead ??= import('./project-sources').then(({ sourcesApi }) => sourcesApi.featured()).then((f) => (pinsNow = f.pins ?? []), () => { pinsRead = null; return pinsNow; });
    void pinsRead.then((p) => { if (live) setPins(p); });
    return () => { live = false; };
  }, []);
  return pins;
}

/** One listed article by its sub-level (`<owner>/<name>`), when the list has been read. */
export function useArticle(sub: string | null | undefined): CommunityTutorial | null {
  const { articles } = useArticles();
  return sub ? articles?.find((a) => articleSub(a).toLowerCase() === sub.toLowerCase()) ?? null : null;
}


/** Translating failed: its words, and `no-translator` when no agent or service is there to do it (Settings › Services). */
export class TranslateError extends Error {
  constructor(message: string, readonly code: string | null) { super(message); }
}

/**
 * Words of the Community put in the person's language, by the agent, model and thinking chosen in Settings › Services ›
 * Translate (else the chat's agent; studio/server community `translate`), a few dozen strings at a time so a long
 * post is not one long wait; `onDone` says how far it is. → the strings in the same order.
 */
export async function translateLines(lines: readonly string[], language: string, onDone?: (done: number, all: number) => void, signal?: AbortSignal): Promise<string[]> {
  const out: string[] = [];
  let at = 0;
  while (at < lines.length) {
    /* a batch: at most 60 strings, 12,000 characters (one longer string alone) */
    let end = at, size = 0;
    while (end < lines.length && end - at < 60 && (end === at || size + lines[end]!.length <= 12_000)) { size += lines[end]!.length; end += 1; }
    const res = await fetch('/api/community/translate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lines: lines.slice(at, end), language }), signal: signal ?? null });
    const body = await res.json().catch(() => ({})) as { lines?: unknown; error?: string; code?: string };
    if (!res.ok || !Array.isArray(body.lines)) throw new TranslateError(String(body.error ?? `Studio answered ${res.status}`), typeof body.code === 'string' ? body.code : null);
    out.push(...body.lines.map(String));
    at = end;
    onDone?.(at, lines.length);
  }
  return out;
}

/**
 * A post's Markdown in the pieces worth translating: its paragraphs, lists and headings, each a piece; its code, its
 * pictures alone on a line and its blank lines kept as they are. Put back together with `\n`.
 */
export function translatablePieces(markdown: string): Array<{ text: string; translate: boolean }> {
  const out: Array<{ text: string; translate: boolean }> = [];
  let buf: string[] = [];
  let fence = false;
  const flush = () => {
    if (!buf.length) return;
    const text = buf.join('\n');
    out.push({ text, translate: /\p{L}/u.test(text.replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\]\([^)]*\)/g, ']')) });
    buf = [];
  };
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      if (!fence) { flush(); fence = true; buf.push(line); }
      else { buf.push(line); out.push({ text: buf.join('\n'), translate: false }); buf = []; fence = false; }
      continue;
    }
    if (fence) { buf.push(line); continue; }
    if (!line.trim()) { flush(); out.push({ text: line, translate: false }); continue; }
    buf.push(line);
  }
  if (fence) { out.push({ text: buf.join('\n'), translate: false }); buf = []; } else flush();
  return out;
}

/**
 * The posts put forward as featured (the Posts page's Community highlights, the Community's first page): those OpenFilm
 * pinned, in its order; with none, the posts with a picture of their own that people took to most (likes and comments,
 * then the newest). Never empty while there is a post with a picture.
 */
export function postsFeatured(list: readonly CommunityTutorial[], counts: Parameters<typeof postPoints>[1], pins: readonly string[] = [], most = 6): CommunityTutorial[] {
  const pinned = pins.map((p) => list.find((a) => articleSub(a).toLowerCase() === p.toLowerCase())).filter((a): a is CommunityTutorial => Boolean(a));
  if (pinned.length) return pinned.slice(0, most);
  return list.filter((a) => hasPicture(a) && postForm(a) !== 'text')
    .sort((a, b) => postPoints(b, counts) - postPoints(a, counts) || (b.at ?? '').localeCompare(a.at ?? '')).slice(0, Math.min(most, 4));
}

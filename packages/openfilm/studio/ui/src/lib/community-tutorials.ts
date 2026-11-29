/**
 * The Community's articles: tutorials, how a film was made, what someone learned, comparisons. Every one is read
 * from the Community, OpenFilm's own as anyone's (published as @openfilm's); the app holds none. Kept by the
 * Community as a `tutorial`, so their entries are `tutorial:<owner>/<name>` and the API says tutorials.
 */
import * as React from 'react';
import { wordIn } from './community-words';

/** What an article is, in the order the Articles page offers them. */
export const ARTICLE_TYPES = ['tutorial', 'making-of', 'lessons', 'review'] as const;
export type ArticleType = (typeof ARTICLE_TYPES)[number];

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
  /** its media, each kept here (`id`) and named as the article names it (`pictures/<id>.<ext>`) */
  cover: string; pictures: Array<{ id: string; as: string }>; film?: string; notes?: string;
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

/** One listed article by its sub-level (`<owner>/<name>`), when the list has been read. */
export function useArticle(sub: string | null | undefined): CommunityTutorial | null {
  const { articles } = useArticles();
  return sub ? articles?.find((a) => articleSub(a).toLowerCase() === sub.toLowerCase()) ?? null : null;
}

